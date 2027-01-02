"""Reads .obj with its .mtl."""
from __future__ import annotations

import numpy as np

import m_pictures
from m_base import MOST_POINTS, MOST_TRIS, Material, Mesh, Model, Piece, checked, cut_polygons, linear1, read_file, room
from w_base import Bad

MOST_OBJ = 80_000_000


def words(raw: bytes):
    """Lines without comments; a backslash at the end joins the next one."""
    for line in raw.replace(b"\\\r\n", b" ").replace(b"\\\n", b" ").splitlines():
        line = line.split(b"#", 1)[0].strip()
        if line:
            yield line


def read_mtl(path: str, model: Model, files: dict, by_name: dict, curved: bool) -> None:
    cur = None
    for line in words(read_file(path, 5_000_000)):
        key, _, rest = line.partition(b" ")
        rest = rest.strip().decode("utf-8", "replace")
        key = key.lower()
        if key == b"newmtl":
            cur = Material(rest)
            by_name[rest] = len(model.materials)
            model.materials.append(cur)
        elif cur is None:
            continue
        elif key == b"kd":
            v = [float(x) for x in rest.split()[:3]]
            if len(v) == 3:
                cur.colour = (*(np.array(v) if curved else linear1(np.array(v))), cur.colour[3])
        elif key in (b"d", b"tr"):
            v = float(rest.split()[-1])
            v = v if key == b"d" else 1 - v
            cur.colour, cur.mode = (*cur.colour[:3], v), "BLEND" if v < 0.999 else cur.mode
        elif key == b"map_kd":
            name = rest.split(" -")[-1] if not rest.startswith("-") else rest.split()[-1]
            cur.picture = m_pictures.add(model, name, m_pictures.beside(files, name))
            cur.colour = (1.0, 1.0, 1.0, cur.colour[3])
        elif key == b"map_d" and cur.mode == "OPAQUE":
            cur.mode = "MASK"


def read(path: str, model: Model, files: dict) -> None:
    raw = read_file(path, MOST_OBJ)
    if b"\0" in raw[:4096]:
        raise Bad(f"{model.name} is no text, so it is no .obj file.")
    blender = b"Blender" in raw[:200]
    v, vt, vn, col = [], [], [], []
    corner, counts, mats, groups = [], [], [], []   # corner: point, uv, normal for every corner, one after the other
    by_name: dict = {}
    names, group, mat, tris = ["object"], 0, -1, 0
    try:
        for line in words(raw):
            key, _, rest = line.partition(b" ")
            if key == b"v":
                x = rest.split()
                v.append((float(x[0]), float(x[1]), float(x[2])))
                if len(x) >= 6:
                    col.append((float(x[3]), float(x[4]), float(x[5])))
                if len(v) > MOST_POINTS:
                    raise Bad(f"{model.name} has more than {MOST_POINTS:,} points, the most here.")
            elif key == b"vt":
                x = rest.split()
                vt.append((float(x[0]), 1 - float(x[1]) if len(x) > 1 else 0.0))
            elif key == b"vn":
                x = rest.split()
                vn.append((float(x[0]), float(x[1]), float(x[2])))
            elif key == b"f":
                x = rest.split()
                if len(x) < 3:
                    continue
                for c in x:
                    p = c.split(b"/")
                    a = int(p[0])
                    b = int(p[1]) if len(p) > 1 and p[1] else 0
                    n = int(p[2]) if len(p) > 2 and p[2] else 0
                    corner.append((a - 1 if a > 0 else len(v) + a, b - 1 if b > 0 else len(vt) + b if b else -1, n - 1 if n > 0 else len(vn) + n if n else -1))
                counts.append(len(x))
                mats.append(mat)
                groups.append(group)
                tris += len(x) - 2
                if tris > MOST_TRIS:
                    raise Bad(f"{model.name} has more than {MOST_TRIS:,} triangles, the most here.")
            elif key in (b"o", b"g"):
                names.append(rest.strip().decode("utf-8", "replace") or f"object {len(names)}")
                group = len(names) - 1
            elif key == b"usemtl":
                name = rest.strip().decode("utf-8", "replace")
                if name not in by_name:
                    by_name[name] = len(model.materials)
                    model.materials.append(Material(name))
                    model.note(f"The material “{name[:40]}” is not in an .mtl file beside the model, so it is drawn grey.")
                mat = by_name[name]
            elif key == b"mtllib":
                name = rest.strip().decode("utf-8", "replace")
                found = m_pictures.beside(files, name)
                if found:
                    read_mtl(found, model, files, by_name, blender)
                else:
                    model.note(f"{name[:80]} (colours and textures) is not beside the model.")
            elif key in (b"l", b"p"):
                model.note("The file also has loose lines or points; they are not drawn.")
    except (ValueError, IndexError):
        raise Bad(f"{model.name} is damaged: the line “{line[:60].decode('utf-8', 'replace')}” can't be read.") from None
    if not counts:
        raise Bad(f"{model.name} has no faces.")
    pos, c = np.array(v, dtype=float).reshape(-1, 3), np.array(corner, dtype=np.int64)
    counts = np.array(counts)
    if c[:, 0].min() < 0 or c[:, 0].max() >= len(pos) or c[:, 1].max() >= len(vt) or c[:, 2].max() >= len(vn) or c[:, 1:].min() < -1:
        raise Bad(f"{model.name} is damaged: a face names a point that is not there.")
    room(model, tris, len(pos))
    starts = np.concatenate([[0], np.cumsum(counts)[:-1]])
    tri, face = cut_polygons(starts, counts, pos, c[:, 0])
    uv = np.array(vt + [(0, 0)], np.float32)[c[tri, 1]] if vt else None
    nor = np.array(vn, np.float32)[c[tri, 2]] if vn and c[:, 2].min() >= 0 else None
    colours = np.concatenate([linear1(np.array(col)), np.ones((len(col), 1))], 1).astype(np.float32) if len(col) == len(pos) else None
    own, mt = np.array(groups)[face], np.array(mats, np.int32)[face]
    checked(model.name, pos, c[tri, 0])
    for g in np.unique(own):
        k = own == g
        t = c[tri[k], 0]
        used, small = np.unique(t, return_inverse=True)
        model.pieces.append(Piece(names[g], Mesh(names[g], pos[used], small.reshape(-1, 3), uv[k] if uv is not None else None, nor[k] if nor is not None else None,
                                                 colours[t] if colours is not None else None, mt[k], 0, 1 if vt else 0), np.eye(4), path=names[g]))
    model.pivot, model.pivot_from = np.zeros(3), "the file's zero point"
    model.unit = "OBJ files name no unit and no upward axis"
