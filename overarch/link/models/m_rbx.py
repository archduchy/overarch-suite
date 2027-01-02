"""Reads .rbxm and .rbxmx: every part with its shape, size, place, colour and collision shape. A mesh itself is never in such a
file, only the number of an asset, so a MeshPart is drawn from a file in the caller's folder, else by its collision shape, else as
its box. Nothing in the file is run."""
from __future__ import annotations

import io
import re
import struct

import numpy as np

import m_pictures
from m_base import (MOST_PIECES, MOST_TRIS, Mesh, Model, Piece, ball, block, checked, corner_wedge, cylinder, move, outward, place, read_file, room,
                    wedge)
from link import rbxfile as rbx
from w_base import Bad

PARTS = {"Part", "MeshPart", "WedgePart", "CornerWedgePart", "TrussPart", "UnionOperation", "NegateOperation", "IntersectOperation", "PartOperation", "Seat", "VehicleSeat",
         "SpawnLocation", "SkateboardPlatform", "FlagStand"}
SHAPERS = {"SpecialMesh", "BlockMesh", "CylinderMesh"}
HOLDERS = {"Model", "Actor", "WorldModel", "Tool", "Accessory"}
KEEP = {"CFrame", "size", "Size", "Color3uint8", "Color", "Transparency", "shape", "Shape", "CanCollide", "CollisionFidelity", "DoubleSided", "MeshContent", "MeshId", "MeshID", "TextureContent",
        "TextureID", "TextureId", "PhysicalConfigData", "PhysicsData", "InitialSize", "PivotOffset", "PrimaryPart", "WorldPivotData", "MeshType", "Scale", "Offset", "ColorMapContent", "ColorMap",
        "AlphaMode", "VertexCount"}
FIDELITY = {0: "Default", 1: "Hull", 2: "Box", 3: "PreciseConvexDecomposition", 4: "Tunable"}


def needed(cls: str, prop: str) -> bool:
    return prop in KEEP and (cls in PARTS or cls in SHAPERS or cls in HOLDERS or cls == "SurfaceAppearance")


def frame_of(v):
    return v and place(v[0], np.array(v[1]).reshape(3, 3))


FORM = {**dict.fromkeys((0x0C, 0x0E, 0x1A), np.array), 0x10: frame_of, 0x1E: frame_of, 0x22: lambda v: v or b""}


# ---- the collision shape Studio stores with a mesh -----------------------------------------------------------------------------
def collision(b: bytes):
    """"box", or [(points, triangles)] in the mesh's first size, or None when the form is not known. Convex pieces are stored with the
    way their triangles were peeled off (Edgebreaker); flat pieces as plain triangles before them."""
    if b[:6] != b"CSGPHS" or len(b) < 10:
        return None
    if b[6:15] == b"\0\0\0\0BLOCK":
        return "box"
    if b[6:10] != b"\x08\0\0\0" or b[12:16] != rbx.zstd.MAGIC:
        return None
    b = rbx.zstd.decompress(b[12:], 40_000_000)
    r = rbx.At(b)
    n, points, tris, _, _, flat, bits, size, room_ = (r.u32() for _ in range(9))
    r.take(24)
    if points * 12 != room_ or bits > 8 * size or tris > MOST_TRIS or n > points:
        raise ValueError("the numbers of a collision shape do not fit each other")
    out = []
    if flat:
        f = rbx.At(r.take(flat))
        starts = [f.u32() for _ in range(f.u32())] if flat < 40_000_000 else []
        idx = np.frombuffer(f.take(4 * starts[-1]), "<u4").astype(np.int64)
        ends = [f.u32() for _ in range(f.u32())]
        xyz = np.frombuffer(f.take(4 * ends[-1]), "<f4").astype(float)
        for i in range(len(starts) - 1):
            p, t = xyz[ends[i]:ends[i + 1]].reshape(-1, 3), idx[starts[i]:starts[i + 1]].reshape(-1, 3)
            checked("collision shape", p, t)
            out.append((p, t))
    w = np.unpackbits(np.frombuffer(r.take(size), "<u4").astype(">u4").view(np.uint8))
    whole = bits // 32 * 32
    code = np.concatenate([w[:whole], w[whole + 32 - bits % 32:whole + 32] if bits % 32 else w[:0]]).tolist()
    p = np.frombuffer(r.take(room_), "<f4").astype(float).reshape(-1, 3)
    at = used = 0
    for _ in range(n):
        t, at = unpeel(code, at)
        most = max(max(x) for x in t) + 1
        if used + most > len(p):
            raise ValueError("a collision shape has too few points")
        q = p[used:used + most]
        out.append((q, outward(q, np.array(t, dtype=np.int64))))
        used += most
    if used != points or at != bits:
        raise ValueError("a collision shape does not come out even")
    return out


def unpeel(code: list, at: int) -> tuple[list, int]:
    """The triangles of one closed piece from its string of steps: 0 C, 100 S, 101 R, 110 L, 111 E."""
    ops, open_, n = [], 1, len(code)
    while open_:
        if at >= n:
            raise ValueError("a collision shape is cut off")
        if not code[at]:
            ops.append("C")
            at += 1
            continue
        if at + 2 >= n:
            raise ValueError("a collision shape is cut off")
        k = "SRLE"[code[at + 1] * 2 + code[at + 2]]
        open_ += (k == "S") - (k == "E")
        ops.append(k)
        at += 3
    far, waiting, e = {}, [], 0      # for each S: how many edges on lies the point it reaches
    for i, k in enumerate(ops):
        if k == "S":
            e -= 1
            waiting.append((i, e))
        elif k == "E":
            e += 3
            if waiting:
                m, s = waiting.pop()
                far[m] = e - s - 2
        else:
            e += -1 if k == "C" else 1
    a, b, nxt, prv = [1, 0, 2], [0, 2, 1], [1, 2, 0], [2, 0, 1]   # the open edge, from a to b, with its neighbours
    tris, points, gate, later = [(0, 1, 2)], 3, 1, []

    def edge(p: int, q: int, before: int, after: int) -> int:
        a.append(p)
        b.append(q)
        prv.append(before)
        nxt.append(after)
        nxt[before] = prv[after] = len(a) - 1
        return len(a) - 1
    for i, k in enumerate(ops):
        p, q, left, right = a[gate], b[gate], prv[gate], nxt[gate]
        if k == "C":
            v, points = points, points + 1
            gate = edge(v, q, edge(p, v, left, right), right)
        elif k == "R":
            v = b[right]
            gate = edge(p, v, left, nxt[right])
        elif k == "L":
            v = a[left]
            gate = edge(v, q, prv[left], right)
        elif k == "S":
            x = right
            if not 0 <= far.get(i, -1) < len(a):
                raise ValueError("a collision shape is damaged")
            for _ in range(far[i]):
                x = nxt[x]
            v, y = b[x], nxt[x]
            later.append(edge(p, v, left, y))
            gate = edge(v, q, x, right)
        else:
            v = b[right]
            gate = later.pop() if later else -1
        tris.append((p, q, v))
    return tris, at


# ---- parts to pieces ---------------------------------------------------------------------------------------------------------
def asset(v) -> str:
    """The number in rbxassetid://123, or the address itself."""
    s = v.decode("utf-8", "replace") if isinstance(v, bytes) else ""
    m = re.search(r"(\d{4,})", s)
    return m[1] if m else s[:80]


def read(path: str, model: Model, files: dict, load) -> None:
    """load(path): another model file as one mesh, for a MeshPart."""
    raw = read_file(path)
    try:
        build(rbx.tree(io.BytesIO(raw), needed, FORM), model, files, load)
    except rbx.TooBig as e:
        raise Bad(f"{model.name} {e}.") from None
    except (ValueError, struct.error, IndexError, KeyError, RecursionError) as e:
        raise Bad(f"{model.name} is damaged or in a form that is not known ({str(e)[:120] or type(e).__name__}).") from None


def build(tree: rbx.Tree, model: Model, files: dict, load) -> None:
    classes, parents, kids, none = tree.classes, tree.parents, {}, {}
    for i in classes:
        kids.setdefault(parents.get(i, -1), []).append(i)

    def name(i) -> str:
        return tree.names.get(i, b"").decode("utf-8", "replace") or classes[i]

    def where(i) -> str:
        out, n = [], 0
        while i in classes and n < 60:
            out.append(name(i))
            i, n = parents.get(i, -1), n + 1
        return "/".join(out[::-1])[-200:]
    parts = [i for i, c in classes.items() if c in PARTS]
    model.parts = len(parts)
    if not parts:
        raise Bad(f"{model.name} has no parts in it: {len(classes)} instances, " + ", ".join(sorted(set(classes.values()))[:8]) + ".")
    if len(parts) > MOST_PIECES:
        raise Bad(f"{model.name} has {len(parts):,} parts; {MOST_PIECES:,} is the most for one call. Export a part of it.")
    shapes = {"block": block(), "ball": ball(), "cylinder": cylinder(), "wedge": wedge(), "corner": corner_wedge()}
    loaded, bodies, pics, told = {}, {}, {}, {"collision": 0, "box": 0, "odd": 0}

    def picture(ref: str) -> int:
        if ref and ref not in pics:
            pics[ref] = m_pictures.add(model, ref, m_pictures.beside(files, ref))
        return pics.get(ref, -1)
    for i in parts:
        cls, p = classes[i], tree.props.get(i, none)
        size, frame = p.get("size", p.get("Size")), p.get("CFrame")
        if size is None or frame is None or not np.isfinite(size).all() or not np.isfinite(frame).all():
            raise ValueError("a part has no size or place")
        size = np.abs(np.asarray(size, float))
        clear = float(p.get("Transparency", 0) or 0)
        colour = p.get("Color3uint8", p.get("Color"))
        colour = tuple(float(x) for x in colour) if colour is not None else (0.64, 0.64, 0.65)
        shape = {0: "ball", 2: "cylinder", 3: "wedge", 4: "corner"}.get(p.get("shape", p.get("Shape", 1)), "block") if cls == "Part" else {"WedgePart": "wedge", "CornerWedgePart": "corner"}.get(cls, "block")
        ref = asset(p.get("MeshContent") or p.get("MeshId") or p.get("MeshID")) if cls == "MeshPart" else ""
        tex = asset(p.get("TextureContent") or p.get("TextureID")) if cls == "MeshPart" else ""
        kind, grid, scale, off = "part", None, size, np.zeros(3)
        if shape == "ball":
            scale = np.full(3, size.min())
        elif shape == "cylinder":
            scale = np.array([size[0], min(size[1:]), min(size[1:])])
        for k in kids.get(i, []):
            c, q = classes[k], tree.props.get(k, none)
            if c == "SurfaceAppearance":
                tex = asset(q.get("ColorMapContent") or q.get("ColorMap")) or tex
            elif c in SHAPERS:
                by = np.asarray(q.get("Scale", (1, 1, 1)), float)
                off = np.asarray(q.get("Offset", (0, 0, 0)), float)
                way = q.get("MeshType", 6) if c == "SpecialMesh" else {"BlockMesh": 6, "CylinderMesh": 4}[c]
                scale = size * by
                shape = {2: "wedge", 3: "ball", 4: "cylinder", 0: "head"}.get(way, "block")
                if way == 5:
                    ref, tex = asset(q.get("MeshContent") or q.get("MeshId")), asset(q.get("TextureContent") or q.get("TextureId")) or tex
                    shape = "file"
                    own = found_mesh(ref, "", files, load, loaded)
                    if own is not None:
                        grid, kind, scale = own, "mesh", by
        config = p.get("PhysicalConfigData") or p.get("PhysicsData") or b""
        body = None
        if cls not in ("Part", "WedgePart", "CornerWedgePart") and config:
            if config not in bodies:
                bodies[config] = collision(config)
            body = bodies[config]
            told["odd"] += body is None
        first = p.get("InitialSize")
        first = np.abs(np.asarray(first, float)) if first is not None else size
        grow = size / np.where(first > 1e-6, first, 1)
        hulls = [(q * grow, t) for q, t in body] if isinstance(body, list) else None
        if body == "box":
            b = shapes["block"]
            hulls = [(b[0] * size, b[1])]
        elif cls == "Part" or cls in ("WedgePart", "CornerWedgePart"):
            base = {0: "ball", 2: "cylinder", 3: "wedge", 4: "corner"}.get(p.get("shape", p.get("Shape", 1)), "block") if cls == "Part" else {"WedgePart": "wedge"}.get(cls, "corner")
            b = shapes[base]
            hulls = [(b[0] * (scale if base in ("ball", "cylinder") and shape == base else size), b[1])]
        if cls == "MeshPart":
            grid = found_mesh(ref, name(i), files, load, loaded)
            if grid is not None:
                kind = "mesh"
                low, high = grid.pos.min(0), grid.pos.max(0)
                scale = size / np.where(high - low > 1e-9, high - low, 1)
                off = -(low + high) / 2 * scale
                wide = (high - low) / max((high - low).max(), 1e-9) - size / max(size.max(), 1e-9)
                if np.abs(wide).max() > 0.15 and p.get("InitialSize") is not None and np.abs((high - low) / max((high - low).max(), 1e-9) - first / max(first.max(), 1e-9)).max() > 0.15:
                    model.note(f"The mesh taken for “{name(i)[:40]}” has other proportions than the part had at first; it may be the wrong file.")
        if grid is None and cls not in ("Part", "WedgePart", "CornerWedgePart", "Seat", "VehicleSeat", "SpawnLocation", "SkateboardPlatform", "FlagStand") or shape == "file" and grid is None:
            if isinstance(body, list) and hulls and shape != "file":
                kind, points, tris = "collision", [], []
                for q, t in hulls:
                    tris.append(t + sum(len(x) for x in points))
                    points.append(q)
                grid, scale = Mesh(name(i), np.concatenate(points), np.concatenate(tris)), np.ones(3)
                told["collision"] += 1
            else:
                kind, shape = "box", "block"
                told["box"] += 1
        if grid is None:
            shape_ = "cylinder" if shape == "head" else shape
            q, t = shapes[shape_]
            if shape_ == "cylinder" and shape == "head" or cls != "Part" and shape == "cylinder":
                q = q[:, [1, 0, 2]] * (1, -1, 1)
            grid = Mesh(name(i), q, t)
        room(model, len(grid.tri))
        m = frame @ place(off, None, scale)
        piece = Piece(name(i), grid, m, kind, (*colour, 1 - min(max(clear, 0), 1)), picture(tex) if tex else -1, ref, tuple(size), p.get("CanCollide", True), p.get("DoubleSided"),
                      FIDELITY.get(p.get("CollisionFidelity"), ""), None if hulls is None else [(move(frame, q), t) for q, t in hulls], pivot=(frame @ p["PivotOffset"])[:3, 3] if p.get("PivotOffset") is not None else frame[:3, 3], path=where(i), points=int(p.get("VertexCount", 0) or 0))
        model.pieces.append(piece)
        model.hidden += clear >= 0.999
    if told["collision"]:
        model.note(f"{told['collision']} mesh(es) are only asset numbers here; they are drawn by the collision shape stored with them, not as they look. "
                   "For the real look name a folder in `assets_from` with files called like the asset number or the part.")
    if told["box"]:
        model.note(f"{told['box']} mesh(es) or unions are only asset numbers here and have no stored shape; their box is drawn. "
                   "For the real look name a folder in `assets_from` with files called like the asset number or the part.")
    if told["odd"]:
        model.note(f"{told['odd']} collision shape(s) are in a form that is not known here.")
    missing = [x.name for x in model.pictures if x.why]
    if missing:
        model.note(f"{len(missing)} texture(s) are only asset numbers here ({', '.join(missing[:4])}{' ...' if len(missing) > 4 else ''}); the part's colour is drawn.")
    others = sum(c in ("Decal", "Texture") for c in classes.values())
    if others:
        model.note(f"{others} decal(s) are not drawn.")
    model.unit = "Roblox counts in studs"
    tops = [i for i in kids.get(-1, []) if classes[i] in HOLDERS] or [i for i in kids.get(-1, []) if classes[i] in PARTS]
    if len(tops) == 1:
        c, p = classes[tops[0]], tree.props.get(tops[0], none)
        first = tops[0] if c in PARTS else p.get("PrimaryPart")
        q = tree.props.get(first, none)
        if (f := q.get("CFrame")) is not None:
            model.pivot = (f @ q["PivotOffset"])[:3, 3] if q.get("PivotOffset") is not None else f[:3, 3]
            model.pivot_from = "the part itself" if c in PARTS else f"the PrimaryPart “{tree.names.get(first, b'').decode('utf-8', 'replace')[:40]}”"
        elif p.get("WorldPivotData") is not None:
            model.pivot, model.pivot_from = p["WorldPivotData"][:3, 3], "the model's own pivot"


def found_mesh(ref: str, name: str, files: dict, load, loaded: dict):
    """A mesh file called like the asset number, or like the part."""
    for key in (ref, name):
        if not key:
            continue
        for end in (".glb", ".gltf", ".fbx", ".obj"):
            p = files.get(f"{key}{end}".lower())
            if p:
                if p not in loaded:
                    loaded[p] = load(p)
                return loaded[p]
    return None
