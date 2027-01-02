"""Reads .glb and .gltf (version 2). What a file asks for that is not read here is said, never guessed."""
from __future__ import annotations

import base64
import binascii
import json
import struct
from urllib.parse import unquote

import numpy as np

import m_pictures
from m_base import MOST_JSON, MOST_NODES, MOST_POINTS, Material, Mesh, Model, Piece, checked, move, place, quaternion, read_file, room
from w_base import Bad, name_of

KINDS = {5120: ("<i1", 127), 5121: ("<u1", 255), 5122: ("<i2", 32767), 5123: ("<u2", 65535), 5125: ("<u4", 4294967295), 5126: ("<f4", 1)}
WIDE = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT2": 4, "MAT3": 9, "MAT4": 16}
PACKED = {"KHR_draco_mesh_compression": "Draco", "EXT_meshopt_compression": "meshopt"}


class File:
    def __init__(self, path: str, files: dict):
        self.name, self.files = name_of(path), files
        raw = read_file(path)
        self.blob = None
        if raw[:4] == b"glTF":
            if len(raw) < 20 or struct.unpack_from("<I", raw, 4)[0] != 2:
                raise Bad(f"{self.name} is damaged or an old kind of glTF file (only version 2 is read). Export it again.")
            at, js = 12, None
            while at + 8 <= len(raw):
                n, kind = struct.unpack_from("<II", raw, at)
                if n > len(raw) - at - 8:
                    raise Bad(f"{self.name} is cut off: it names {n:,} bytes that are not there.")
                part = memoryview(raw)[at + 8:at + 8 + n]
                if kind == 0x4E4F534A and js is None:
                    js = part
                elif kind == 0x004E4942 and self.blob is None:
                    self.blob = part
                at += 8 + n + (-n % 4)
        else:
            js = raw
        if js is None or len(js) > MOST_JSON:
            raise Bad(f"{self.name} has no description part, or one over {MOST_JSON // 1_000_000} MB.")
        try:
            self.d = json.loads(bytes(js).decode("utf-8-sig"))
        except (ValueError, RecursionError):
            raise Bad(f"{self.name} is damaged: its description can't be read.") from None
        if not isinstance(self.d, dict) or not isinstance(self.d.get("asset"), dict):
            raise Bad(f"{self.name} is no glTF file.")
        self.buffers: dict = {}

    def list(self, key: str) -> list:
        v = self.d.get(key, [])
        return v if isinstance(v, list) else []

    def item(self, key: str, n) -> dict:
        v = self.list(key)
        if type(n) is not int or not 0 <= n < len(v) or not isinstance(v[n], dict):
            raise Bad(f"{self.name} is damaged: it names an entry of “{key}” that is not there.")
        return v[n]

    def uri(self, uri, what: str):
        """Bytes of a data: address, or of a file beside the model."""
        if not isinstance(uri, str):
            raise Bad(f"{self.name} is damaged: {what} has no address.")
        if uri.startswith("data:"):
            try:
                return base64.b64decode(uri.partition(",")[2], validate=False)
            except (ValueError, binascii.Error):
                raise Bad(f"{self.name} is damaged: {what} can't be unpacked.") from None
        found = m_pictures.beside(self.files, unquote(uri))
        return read_file(found) if found else None

    def buffer(self, n) -> memoryview:
        if n not in self.buffers:
            b = self.item("buffers", n)
            raw = self.blob if "uri" not in b and n == 0 else self.uri(b.get("uri"), f"buffer {n}")
            if raw is None:
                raise Bad(f"{self.name} needs {str(b.get('uri'))[:80]}, which is not beside it (its folder and the folders in it are looked at).")
            self.buffers[n] = memoryview(raw)
        return self.buffers[n]

    def view(self, n) -> tuple[memoryview, int]:
        v = self.item("bufferViews", n)
        if any(x in (v.get("extensions") or {}) for x in PACKED):
            raise Bad(f"{self.name} is packed with meshopt, which is not read here. Export it without compression.")
        buf, at, size = self.buffer(v.get("buffer")), v.get("byteOffset", 0), v.get("byteLength", 0)
        if type(at) is not int or type(size) is not int or at < 0 or size < 0 or at + size > len(buf):
            raise Bad(f"{self.name} is damaged: a part of its data lies outside the file.")
        step = v.get("byteStride", 0)
        return buf[at:at + size], step if type(step) is int and 0 <= step <= 252 else 0

    def numbers(self, view, at, kind, wide: int, count: int, step: int = 0) -> np.ndarray:
        if kind not in KINDS or type(at) is not int or at < 0:
            raise Bad(f"{self.name} is damaged: a list of numbers has an unknown form.")
        t = np.dtype(KINDS[kind][0])
        row = t.itemsize * wide
        step = step or row
        if step < row or (count and at + step * (count - 1) + row > len(view)):
            raise Bad(f"{self.name} is damaged: a list of {count:,} entries is longer than its data.")
        if not count:
            return np.zeros((0, wide), t)
        if step == row:
            return np.frombuffer(view, t, count * wide, at).reshape(count, wide)
        b = np.frombuffer(view, np.uint8, step * (count - 1) + row, at)
        return np.lib.stride_tricks.as_strided(b, (count, row), (step, 1)).copy().view(t).reshape(count, wide)

    def accessor(self, n, plain=False) -> np.ndarray:
        """plain: whole numbers as they are (indices, joints)."""
        a = self.item("accessors", n)
        count, wide, kind = a.get("count"), WIDE.get(a.get("type")), a.get("componentType")
        if type(count) is not int or count < 0 or not wide or kind not in KINDS:
            raise Bad(f"{self.name} is damaged: a list of numbers has an unknown form.")
        if count > 3 * MOST_POINTS:
            raise Bad(f"{self.name} has a list of {count:,} entries, more than is read here.")
        if "bufferView" in a:
            view, step = self.view(a["bufferView"])
            v = self.numbers(view, a.get("byteOffset", 0), kind, wide, count, step)
        else:
            v = np.zeros((count, wide), KINDS[kind][0])
        s = a.get("sparse")
        if isinstance(s, dict):
            many, i, x = s.get("count"), s.get("indices") or {}, s.get("values") or {}
            if type(many) is not int or not 0 <= many <= count:
                raise Bad(f"{self.name} is damaged: a sparse list is longer than the list it changes.")
            at = self.numbers(self.view(i.get("bufferView"))[0], i.get("byteOffset", 0), i.get("componentType"), 1, many)[:, 0]
            if many and at.max() >= count:
                raise Bad(f"{self.name} is damaged: a sparse list points outside its list.")
            v = v.copy()
            v[at] = self.numbers(self.view(x.get("bufferView"))[0], x.get("byteOffset", 0), kind, wide, many)
        if plain:
            return v
        out = v.astype(np.float64)
        return np.maximum(out / KINDS[kind][1], -1) if a.get("normalized") else out


def floats(v, n: int, other):
    """n plain numbers, or what the format names when there are none."""
    if isinstance(v, list) and len(v) == n and all(type(x) in (int, float) for x in v):
        return tuple(float(x) for x in v)
    return other


def materials(f: File, model: Model) -> None:
    known: dict = {}

    def picture(t, used: str) -> int:
        if not isinstance(t, dict) or type(t.get("index")) is not int:
            return -1
        tex = f.item("textures", t["index"])
        n = tex.get("source", ((tex.get("extensions") or {}).get("EXT_texture_webp") or {}).get("source"))
        if (n, used) in known:
            return known[n, used]
        if n is None:
            model.note("A texture is in a form that is not read here (KTX2), so it is not drawn.")
            return -1
        im = f.item("images", n)
        name = str(im.get("name") or im.get("uri") or f"picture {n}")
        raw = bytes(f.view(im["bufferView"])[0]) if "bufferView" in im else f.uri(im.get("uri"), "a picture")
        known[n, used] = m_pictures.add(model, name if not name.startswith("data:") else f"picture {n}", raw, used)
        return known[n, used]
    for m in f.list("materials"):
        m = m if isinstance(m, dict) else {}
        p = m.get("pbrMetallicRoughness") or {}
        t = p.get("baseColorTexture")
        move_uv = ((t or {}).get("extensions") or {}).get("KHR_texture_transform")
        shift = None
        if isinstance(move_uv, dict):
            turn = move_uv.get("rotation", 0)
            shift = (*floats(move_uv.get("offset"), 2, (0.0, 0.0)), float(turn) if type(turn) in (int, float) else 0.0, *floats(move_uv.get("scale"), 2, (1.0, 1.0)))
        if (t or {}).get("texCoord", 0):
            model.note(f"The material “{str(m.get('name'))[:40]}” uses a second UV set; the first one is drawn.")
        cut = m.get("alphaCutoff", 0.5)
        model.materials.append(Material(str(m.get("name") or ""), floats(p.get("baseColorFactor"), 4, (1.0, 1.0, 1.0, 1.0)), picture(t, "colour"),
                                        m.get("alphaMode") if m.get("alphaMode") in ("MASK", "BLEND") else "OPAQUE",
                                        float(cut) if type(cut) in (int, float) else 0.5, bool(m.get("doubleSided")), shift))
        for t, used in ((m.get("normalTexture"), "normal"), (p.get("metallicRoughnessTexture"), "roughness and metal"), (m.get("emissiveTexture"), "glow"),
                        (m.get("occlusionTexture"), "shade")):
            picture(t, used)
    if any(p.used != "colour" for p in model.pictures):
        model.note("Only colour textures are drawn; normal, roughness, metal and glow maps are only measured.")


def primitive(f: File, model: Model, p: dict, name: str) -> Mesh | None:
    if any(x in (p.get("extensions") or {}) for x in PACKED):
        raise Bad(f"{model.name} is packed with Draco, which is not read here. Export it without compression.")
    mode = p.get("mode", 4)
    if mode not in (4, 5, 6):
        model.note("The file also has loose lines or points; they are not drawn.")
        return None
    at = p.get("attributes") or {}
    if "POSITION" not in at:
        return None
    pos = f.accessor(at["POSITION"])
    if pos.shape[1] != 3:
        raise Bad(f"The mesh “{name[:60]}” is damaged: its points have no three numbers.")
    i = f.accessor(p["indices"], True).reshape(-1).astype(np.int64) if "indices" in p else np.arange(len(pos))
    if mode == 4:
        tri = i[:len(i) // 3 * 3].reshape(-1, 3)
    elif len(i) < 3:
        tri = np.zeros((0, 3), np.int64)
    elif mode == 5:
        tri = np.stack([i[:-2], i[1:-1], i[2:]], 1)
        tri[1::2] = tri[1::2][:, [1, 0, 2]]
    else:
        tri = np.stack([np.full(len(i) - 2, i[0]), i[1:-1], i[2:]], 1)
    checked(name, pos, tri)
    room(model, len(tri), len(pos))

    def corners(key: str, wide: tuple):
        if key not in at:
            return None
        v = f.accessor(at[key])
        if len(v) != len(pos) or v.shape[1] not in wide:
            raise Bad(f"The mesh “{name[:60]}” is damaged: {key} does not fit its points.")
        return v.astype(np.float32)[tri]
    uv, nor, col = corners("TEXCOORD_0", (2,)), corners("NORMAL", (3,)), corners("COLOR_0", (3, 4))
    if col is not None and col.shape[2] == 3:
        col = np.concatenate([col, np.ones((*col.shape[:2], 1), np.float32)], 2)
    m = p.get("material")
    if m is not None:
        f.item("materials", m)
    bones = 0
    for k in range(4):
        if f"WEIGHTS_{k}" in at:
            w = f.accessor(at[f"WEIGHTS_{k}"])
            if len(w) == len(pos):
                bones = bones + (w > 1e-4).sum(1)
    if p.get("targets"):
        model.note("Shape keys are in the file; the model is drawn in its rest shape.")
    return Mesh(name, pos, tri, uv, nor, col, np.full(len(tri), -1 if m is None else m, np.int32), int(np.max(bones)), sum(k.startswith("TEXCOORD_") for k in at))


def read(path: str, model: Model, files: dict) -> None:
    f = File(path, files)
    packed = [PACKED[x] for x in f.list("extensionsRequired") if x in PACKED]
    if packed:
        raise Bad(f"{model.name} is packed with {packed[0]}, which is not read here. Export it without compression.")
    materials(f, model)
    nodes = f.list("nodes")
    if len(nodes) > MOST_NODES:
        raise Bad(f"{model.name} has {len(nodes):,} objects; {MOST_NODES:,} is the most.")
    scenes = f.list("scenes")
    roots = f.item("scenes", f.d.get("scene", 0)).get("nodes", []) if scenes else [i for i in range(len(nodes)) if not any(i in (n.get("children") or []) for n in nodes)]
    world: dict = {}
    todo = [(r, np.eye(4), ()) for r in roots][::-1]
    order = []
    while todo:
        n, above, path_ = todo.pop()
        d = f.item("nodes", n)
        if n in world:
            raise Bad(f"{model.name} is damaged: an object is its own parent, or has two.")
        m = floats(d.get("matrix"), 16, None)
        own = np.array(m).reshape(4, 4).T if m else place(floats(d.get("translation"), 3, (0, 0, 0)), quaternion(floats(d.get("rotation"), 4, (0, 0, 0, 1))), floats(d.get("scale"), 3, (1, 1, 1)))
        world[n] = above @ own
        name = str(d.get("name") or f"object {n}")
        order.append((n, d, name, "/".join((*path_, name))[-200:]))
        todo += [(c, world[n], (*path_, name)[-6:]) for c in (d.get("children") or [])[::-1]]
    made: dict = {}
    for n, d, name, where in order:
        if "mesh" not in d:
            continue
        g = f.item("meshes", d["mesh"])
        if d["mesh"] not in made:
            made[d["mesh"]] = [(m, p) for p in g.get("primitives") or [] if isinstance(p, dict) and (m := primitive(f, model, p, str(g.get("name") or name))) and len(m.tri)]
        group = made[d["mesh"]]
        for k, (mesh, p) in enumerate(group):
            room(model, len(mesh.tri))
            m = world[n]
            if "skin" in d and "JOINTS_0" in (p.get("attributes") or {}):
                mesh, m = posed(f, mesh, p["attributes"], f.item("skins", d["skin"]), world), np.eye(4)
                model.note("The model has bones; it is drawn in the pose the file was saved in, without its animations.")
            model.pieces.append(Piece(name if len(group) == 1 else f"{name} ({k + 1})", mesh, m, path=where))
    if f.list("animations"):
        model.note(f"{len(f.list('animations'))} animation(s) in the file were not looked at.")
    model.pivot, model.pivot_from = np.zeros(3), "the file's zero point"
    model.unit = "glTF counts in metres"


def posed(f: File, mesh: Mesh, at: dict, skin: dict, world: dict) -> Mesh:
    """The points where the bones hold them. The object's own place does not count then (glTF 2, Skins)."""
    joints = skin.get("joints") or []
    if any(j not in world for j in joints):
        raise Bad(f"The mesh “{mesh.name[:60]}” hangs on a bone that is not in the scene.")
    inv = f.accessor(skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1) if "inverseBindMatrices" in skin else np.tile(np.eye(4), (len(joints), 1, 1))
    if len(inv) < len(joints) or not joints:
        raise Bad(f"The mesh “{mesh.name[:60]}” is damaged: bones are missing.")
    each = np.array([world[j] @ inv[i] for i, j in enumerate(joints)])
    pos, total = np.zeros_like(mesh.pos), np.zeros(len(mesh.pos))
    for k in range(4):
        if f"JOINTS_{k}" not in at or f"WEIGHTS_{k}" not in at:
            continue
        j, w = f.accessor(at[f"JOINTS_{k}"], True).astype(np.int64), f.accessor(at[f"WEIGHTS_{k}"])
        if len(j) != len(pos) or len(w) != len(pos) or j.shape[1] != 4 or w.shape[1] != 4 or (j.size and j.max() >= len(joints)):
            raise Bad(f"The mesh “{mesh.name[:60]}” is damaged: its bone weights do not fit.")
        for c in range(4):
            m = each[j[:, c]]
            pos += w[:, c, None] * (np.einsum("nij,nj->ni", m[:, :3, :3], mesh.pos) + m[:, :3, 3])
            total += w[:, c]
    pos = np.where(total[:, None] > 1e-6, pos / np.maximum(total, 1e-6)[:, None], move(each[0], mesh.pos))
    return Mesh(mesh.name, pos, mesh.tri, mesh.uv, None, mesh.col, mesh.mat, mesh.bones, mesh.uv_sets)
