"""Reads binary .fbx (6.1 to 7.7): meshes, places, materials, textures inside it or beside it."""
from __future__ import annotations

import struct
import zlib

import numpy as np

import m_pictures
from m_base import MOST_NODES, MOST_UNPACKED, Material, Mesh, Model, Piece, checked, cut_polygons, linear1, place, read_file, room
from w_base import Bad

HEAD = b"Kaydara FBX Binary  \x00"
LISTS = {b"f": "<f4", b"d": "<f8", b"i": "<i4", b"l": "<i8", b"b": "u1", b"c": "u1"}
PLAIN = {b"Y": "<h", b"C": "<B", b"B": "<B", b"I": "<i", b"F": "<f", b"D": "<d", b"L": "<q"}
SKIP = {b"Takes", b"AnimationCurve", b"AnimationCurveNode", b"AnimationLayer", b"AnimationStack", b"Documents", b"References", b"Definitions", b"Thumbnail"}


class Node:
    __slots__ = ("name", "values", "kids")

    def __init__(self, name, values):
        self.name, self.values, self.kids = name, values, []

    def get(self, name: bytes):
        return next((k for k in self.kids if k.name == name), None)

    def all(self, name: bytes) -> list:
        return [k for k in self.kids if k.name == name]

    def value(self, name: bytes, n=0, other=None):
        k = self.get(name)
        return k.values[n] if k and len(k.values) > n else other


class Reader:
    def __init__(self, raw: bytes, name: str):
        self.raw, self.name = raw, name
        self.wide = struct.unpack_from("<I", raw, 23)[0] >= 7500
        self.head = struct.Struct("<QQQB" if self.wide else "<IIIB")
        self.unpacked = self.count = 0

    def damaged(self, what: str) -> Bad:
        return Bad(f"{self.name} is damaged: {what}.")

    def nodes(self, at: int, end: int, depth: int) -> list:
        if depth > 40:
            raise self.damaged("it is nested too deep")
        out = []
        while at + self.head.size <= end:
            stop, many, size, n = self.head.unpack_from(self.raw, at)
            if not stop:
                break
            at += self.head.size
            if stop > end or stop < at + n + size:
                raise self.damaged("a part reaches past its end")
            self.count += 1
            if self.count > 10 * MOST_NODES:
                raise Bad(f"{self.name} has too many entries to be read here.")
            name = self.raw[at:at + n]
            if name in SKIP:
                out.append(Node(name, []))
            else:
                node = Node(name, self.values(at + n, at + n + size, many))
                node.kids = self.nodes(at + n + size, stop, depth + 1)
                out.append(node)
            at = stop
        return out

    def values(self, at: int, end: int, many: int) -> list:
        out = []
        for _ in range(many):
            if at >= end:
                raise self.damaged("a value is missing")
            kind = self.raw[at:at + 1]
            at += 1
            if kind in PLAIN:
                s = struct.calcsize(PLAIN[kind])
                if at + s > end:
                    raise self.damaged("a value is cut off")
                out.append(struct.unpack_from(PLAIN[kind], self.raw, at)[0])
                at += s
            elif kind in (b"S", b"R"):
                n = struct.unpack_from("<I", self.raw, at)[0] if at + 4 <= end else end
                if at + 4 + n > end:
                    raise self.damaged("a text is cut off")
                out.append(self.raw[at + 4:at + 4 + n])
                at += 4 + n
            elif kind in LISTS:
                if at + 12 > end:
                    raise self.damaged("a list is cut off")
                n, packed, size = struct.unpack_from("<III", self.raw, at)
                at += 12
                t = np.dtype(LISTS[kind])
                need = n * t.itemsize
                if at + size > end or packed > 1 or (not packed and size != need):
                    raise self.damaged("a list is cut off")
                self.unpacked += need
                if self.unpacked > MOST_UNPACKED:
                    raise Bad(f"{self.name} unpacks to more than {MOST_UNPACKED // 1_000_000} MB, the most here.")
                data = self.raw[at:at + size]
                if packed:
                    try:
                        data = zlib.decompressobj().decompress(data, need + 1)
                    except zlib.error:
                        raise self.damaged("a list can't be unpacked") from None
                if len(data) != need:
                    raise self.damaged("a list does not have the length it names")
                out.append(np.frombuffer(data, t))
                at += size
            else:
                raise self.damaged("a value has an unknown form")
        return out


def text(v) -> str:
    return v.split(b"\0", 1)[0].decode("utf-8", "replace") if isinstance(v, bytes) else str(v)


def props(node: Node) -> dict:
    out = {}
    for block, first in ((b"Properties70", 4), (b"Properties60", 3)):
        p = node.get(block)
        for x in p.kids if p else ():
            if x.values and isinstance(x.values[0], bytes):
                out[text(x.values[0])] = x.values[first:]
    return out


def three(p: dict, key: str, other=(0.0, 0.0, 0.0)) -> np.ndarray:
    v = p.get(key) or []
    return np.array(v[:3], float) if len(v) >= 3 and all(isinstance(x, (int, float)) for x in v[:3]) else np.array(other, float)


def turn(deg: np.ndarray, order=0) -> np.ndarray:
    """Euler angles; order 0 is XYZ: about X first."""
    out = np.eye(3)
    for k in ("XYZ", "XZY", "YZX", "YXZ", "ZXY", "ZYX")[order if order in range(6) else 0]:
        i = "XYZ".index(k)
        c, s = np.cos(np.radians(deg[i])), np.sin(np.radians(deg[i]))
        m = np.eye(3)
        a, b = (i + 1) % 3, (i + 2) % 3
        m[a, a] = m[b, b] = c
        m[a, b], m[b, a] = -s, s
        out = m @ out
    return out


def own_place(p: dict) -> np.ndarray:
    order = p.get("RotationOrder", [0])[0]
    t, one = place, np.eye(3)
    pr, ps = three(p, "RotationPivot"), three(p, "ScalingPivot")
    return (t(three(p, "Lcl Translation")) @ t(three(p, "RotationOffset")) @ t(pr) @ t(r=turn(three(p, "PreRotation"))) @ t(r=turn(three(p, "Lcl Rotation"), order))
            @ t(r=turn(three(p, "PostRotation")).T) @ t(-pr) @ t(three(p, "ScalingOffset")) @ t(ps) @ t(r=one, s=three(p, "Lcl Scaling", (1, 1, 1))) @ t(-ps))


def layer(geo: Node, block: bytes, data: bytes, index: bytes, wide: int, corner_point: np.ndarray, corner_face: np.ndarray, faces: int):
    """One value for each corner, or None. (values, notes)"""
    el = geo.get(block)
    if el is None:
        return None
    v = el.value(data)
    if not isinstance(v, np.ndarray) or len(v) % wide:
        return None
    v = v.reshape(-1, wide)
    way, ref = text(el.value(b"MappingInformationType", 0, b"")), text(el.value(b"ReferenceInformationType", 0, b""))
    n = len(corner_point)
    at = {"ByPolygonVertex": np.arange(n), "ByVertice": corner_point, "ByVertex": corner_point, "ByPolygon": corner_face, "AllSame": np.zeros(n, np.int64)}.get(way)
    if at is None:
        return None
    if ref != "Direct":
        i = el.value(index)
        if isinstance(i, np.ndarray):
            if not len(i) or at.max() >= len(i):
                return None
            at = i.astype(np.int64)[at]
    v = np.concatenate([v, np.zeros((1, wide), v.dtype)])  # -1 is "none"
    return v[at] if at.min() >= -1 and at.max() < len(v) - 1 else None


def geometry(geo: Node, name: str, model: Model) -> Mesh | None:
    pos, idx = geo.value(b"Vertices"), geo.value(b"PolygonVertexIndex")
    if not isinstance(pos, np.ndarray) or not isinstance(idx, np.ndarray) or not len(idx):
        return None
    pos, idx = pos.astype(float)[:len(pos) // 3 * 3].reshape(-1, 3), idx.astype(np.int64)
    room(model, 0, len(pos))
    ends = np.flatnonzero(idx < 0)
    if not len(ends) or ends[-1] != len(idx) - 1:
        raise Bad(f"The mesh “{name[:60]}” is damaged: its last face has no end.")
    corner = np.where(idx < 0, -idx - 1, idx)
    checked(name, pos, corner[:, None])
    starts = np.concatenate([[0], ends[:-1] + 1])
    counts = ends - starts + 1
    room(model, int(np.maximum(counts - 2, 0).sum()), len(pos))
    tri, face = cut_polygons(starts, counts, pos, corner)
    of = np.repeat(np.arange(len(counts)), counts)
    uv = layer(geo, b"LayerElementUV", b"UV", b"UVIndex", 2, corner, of, len(counts))
    nor = layer(geo, b"LayerElementNormal", b"Normals", b"NormalsIndex", 3, corner, of, len(counts))
    col = layer(geo, b"LayerElementColor", b"Colors", b"ColorIndex", 4, corner, of, len(counts))
    mat = layer(geo, b"LayerElementMaterial", b"Materials", b"", 1, corner, of, len(counts))
    if uv is not None:
        uv = np.stack([uv[tri, 0], 1 - uv[tri, 1]], 2).astype(np.float32)
    return Mesh(name, pos, corner[tri], uv, nor[tri].astype(np.float32) if nor is not None else None, col[tri].astype(np.float32) if col is not None else None,
                mat[starts[face], 0].astype(np.int32) if mat is not None else np.zeros(len(tri), np.int32), 0, len(geo.all(b"LayerElementUV")))


def read(path: str, model: Model, files: dict) -> None:
    raw = read_file(path)
    if raw[:21] != HEAD:
        raise Bad(f"{model.name} is " + ("an FBX file written as text. Only binary ones are read: choose “binary” when you export it." if b"FBXHeaderExtension" in raw[:4000] else "no FBX file."))
    if len(raw) < 40:
        raise Bad(f"{model.name} is cut off.")
    r = Reader(raw, model.name)
    top = Node(b"", [])
    top.kids = r.nodes(27, len(raw), 0)
    objects, links = top.get(b"Objects"), top.get(b"Connections")
    if not objects or not links:
        raise Bad(f"{model.name} has no objects in it.")
    by_id, by_name = {}, {}
    for o in objects.kids:
        if o.values:
            key = o.values[0]
            by_id[key] = o
            by_name[id(o)] = text(o.values[1]) if len(o.values) > 2 else text(o.values[0]).split("::")[-1]
    kids: dict = {}
    for c in links.kids:
        if len(c.values) >= 3:
            kids.setdefault(c.values[2], []).append((c.values[1], text(c.values[3]) if len(c.values) > 3 else ""))
    up = props(top.get(b"GlobalSettings")) if top.get(b"GlobalSettings") else {}

    def setting(key: str, other):
        v = up.get(key) or [other]
        return v[0] if isinstance(v[0], (int, float)) else other
    axes = np.zeros((3, 3))
    for row, (key, other) in enumerate((("CoordAxis", 0), ("UpAxis", 1), ("FrontAxis", 2))):
        k = int(setting(key, other))
        axes[row, k if k in (0, 1, 2) else other] = 1 if setting(f"{key}Sign", 1) >= 0 else -1
    if abs(abs(np.linalg.det(axes)) - 1) > 1e-6:
        raise Bad(f"{model.name} is damaged: two of its axes are the same.")
    blender = b"Blender" in raw[:6000]
    mats, pics = {}, {}

    def picture(key, used: str) -> int:
        o = by_id[key]
        video = next((by_id[k] for k, _ in kids.get(key, []) if k in by_id and by_id[k].name == b"Video"), None)
        names = [text(x.value(n, 0, b"")) for x in (o, video) if x for n in (b"RelativeFilename", b"FileName", b"Filename")]
        inside = video.value(b"Content") if video else None
        src = inside if isinstance(inside, bytes) and len(inside) > 16 else next((f for n in names if n and (f := m_pictures.beside(files, n))), None)
        shown = next((n.replace("\\", "/").rsplit("/", 1)[-1] for n in names if n), "a texture")
        return m_pictures.add(model, shown, src, used)

    def material(key) -> int:
        if key in mats:
            return mats[key]
        o = by_id[key]
        p = props(o)
        c = three(p, "DiffuseColor", three(p, "Diffuse", (0.8, 0.8, 0.8)))
        m = Material(by_name[id(o)], (*(c if blender else linear1(c)), 1.0))
        op = p.get("Opacity") or []
        if op and isinstance(op[0], (int, float)) and op[0] < 0.999:
            m.colour, m.mode = (*m.colour[:3], float(op[0])), "BLEND"
        for k, how in kids.get(key, []):
            if k in by_id and by_id[k].name == b"Texture":
                used = {"DiffuseColor": "colour", "NormalMap": "normal", "Bump": "normal", "TransparentColor": "see-through"}.get(how, "other")
                if (k, used) not in pics:
                    pics[k, used] = picture(k, used)
                if used == "colour":
                    m.picture, m.colour = pics[k, used], (1.0, 1.0, 1.0, m.colour[3])
                elif used == "see-through" and m.mode == "OPAQUE":
                    m.mode = "MASK"
        model.materials.append(m)
        mats[key] = len(model.materials) - 1
        return mats[key]
    made: dict = {}
    todo = [(k, np.eye(4), ()) for k, _ in kids.get(0, kids.get(b"Model::Scene", []))][::-1]
    seen = 0
    while todo:
        key, above, where = todo.pop()
        o = by_id.get(key)
        if o is None or o.name != b"Model":
            continue
        seen += 1
        if seen > MOST_NODES or len(where) > 200:
            raise Bad(f"{model.name} is damaged: its objects hang on each other in a ring.")
        p, name = props(o), by_name[id(o)]
        world = above @ own_place(p)
        below = kids.get(key, [])
        slots = [material(k) for k, _ in below if k in by_id and by_id[k].name == b"Material"]
        for k, _ in below:
            g = by_id.get(k)
            if g is None or g.name != b"Geometry":
                continue
            if k not in made:
                made[k] = geometry(g, name, model)
                if made[k]:
                    made[k].bones = bones(kids, by_id, k, len(made[k].pos))
            mesh = made[k]
            if mesh is None or not len(mesh.tri):
                continue
            room(model, len(mesh.tri))
            table = np.array(slots + [-1], np.int32)
            own = Mesh(mesh.name, mesh.pos, mesh.tri, mesh.uv, mesh.nor, mesh.col, table[np.where((mesh.mat >= 0) & (mesh.mat < len(slots)), mesh.mat, len(slots))], mesh.bones, mesh.uv_sets)
            if mesh.bones:
                model.note("The model has bones; it is drawn in the pose the file was saved in, without its animations.")
            geo = place(three(p, "GeometricTranslation"), turn(three(p, "GeometricRotation")), three(p, "GeometricScaling", (1, 1, 1)))
            m = world @ geo
            model.pieces.append(Piece(name, own, place(r=axes) @ m, path="/".join((*where, name))[-200:], pivot=axes @ world[:3, 3]))
        todo += [(k, world, (*where, name)) for k, _ in below[::-1]]
    if any(x.used != "colour" for x in model.pictures):
        model.note("Only colour textures are drawn; other maps are only measured.")
    if len(model.materials) > 1 and len({m.colour for m in model.materials}) == 1 and all(m.picture < 0 for m in model.materials):
        model.note(f"All {len(model.materials)} materials have the same plain colour in this file, so no colours can be shown.")
    model.pivot, model.pivot_from = np.zeros(3), "the file's zero point"
    unit = setting("UnitScaleFactor", 1.0)
    model.unit = f"the file says one unit is {unit:g} cm"


def bones(kids: dict, by_id: dict, geo, points: int) -> int:
    """The most bones that hold one point."""
    n = np.zeros(points, np.int64)
    for k, _ in kids.get(geo, []):
        for c, _ in kids.get(k, []) if k in by_id and by_id[k].name == b"Deformer" else ():
            o = by_id.get(c)
            i, w = (o.value(b"Indexes"), o.value(b"Weights")) if o is not None and o.name == b"Deformer" else (None, None)
            if isinstance(i, np.ndarray) and isinstance(w, np.ndarray) and len(i) == len(w) and len(i) and i.min() >= 0 and i.max() < points:
                n += np.bincount(i[w > 1e-4], minlength=points)
    return int(n.max()) if points else 0
