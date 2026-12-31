"""What every model reader fills and every other part reads. Runs only in the child process (worker.py). Sizes in a file are
claims: each is held against the bytes that are there, or against a limit below, before anything is allocated."""
from __future__ import annotations

import os
from dataclasses import dataclass, field

import numpy as np

from w_base import Bad, name_of

MOST_FILE = 150_000_000
MOST_JSON = 24_000_000
MOST_TRIS = 1_000_000      # drawn, with every repeated use counted
MOST_POINTS = 3_000_000
MOST_PIECES = 40_000
MOST_NODES = 200_000
MOST_PICTURES = 48         # textures opened for one model
MOST_UNPACKED = 400_000_000


@dataclass
class Mesh:
    """Triangles in the piece's own space. uv has its zero at the picture's top left, as glTF has it."""
    name: str
    pos: np.ndarray                      # (P, 3) float64
    tri: np.ndarray                      # (T, 3) int64
    uv: np.ndarray | None = None         # (T, 3, 2) float32
    nor: np.ndarray | None = None        # (T, 3, 3) float32
    col: np.ndarray | None = None        # (T, 3, 4) float32, linear
    mat: np.ndarray | None = None        # (T,) int32, the model's materials; -1 is none
    bones: int = 0                       # the most bones on one point
    uv_sets: int = 0


@dataclass
class Piece:
    name: str
    mesh: Mesh
    m: np.ndarray                        # 4 x 4, to the world
    kind: str = "mesh"                   # mesh, part (a plain Roblox part), collision (drawn by its collision shape), box
    colour: tuple | None = None          # sRGB 0..1 with alpha; wins over the material
    picture: int = -1                    # a texture over the whole piece; wins over the material's
    ref: str = ""                        # the asset id its mesh points to
    size: tuple | None = None            # a Roblox part's Size
    solid: bool | None = None            # CanCollide
    double: bool | None = None           # DoubleSided
    fidelity: str = ""                   # CollisionFidelity
    hulls: list | None = None            # the collision shape: [(points, triangles)] in the part's own space, already at its size
    pivot: np.ndarray | None = None      # a Roblox part's own pivot in the world
    path: str = ""
    points: int = 0                      # points of a mesh that is not in the file, as the file tells it


@dataclass
class Material:
    name: str = ""
    colour: tuple = (0.8, 0.8, 0.8, 1.0)  # linear
    picture: int = -1
    mode: str = "OPAQUE"                 # OPAQUE, MASK, BLEND
    cutoff: float = 0.5
    double: bool = False
    shift: tuple | None = None           # (offset u, v, turn, scale u, v)


@dataclass
class Picture:
    name: str
    image: object = None                 # a PIL picture, made small enough to draw with
    size: tuple = (0, 0)                 # what the file has
    used: str = "colour"
    why: str = ""                        # why it could not be opened


@dataclass
class Model:
    name: str
    kind: str
    pieces: list = field(default_factory=list)
    materials: list = field(default_factory=list)
    pictures: list = field(default_factory=list)
    notes: list = field(default_factory=list)      # what was not looked at or is not in the file
    pivot: np.ndarray | None = None                # where the model's pivot is, in the world
    pivot_from: str = ""
    unit: str = ""
    hidden: int = 0                                # fully see-through parts, left out of the pictures
    parts: int = 0                                 # Roblox: every BasePart
    scale: float = 1.0

    def note(self, text: str) -> None:
        if text not in self.notes:
            self.notes.append(text)

    def triangles(self) -> int:
        return sum(len(p.mesh.tri) for p in self.pieces)


def read_file(path: str, most=MOST_FILE) -> bytes:
    size = os.path.getsize(path)
    if size > most:
        raise Bad(f"{name_of(path)} has {size / 1e6:.0f} MB; {most // 1_000_000} MB is the most.")
    with open(path, "rb") as f:
        return f.read()


def room(model: Model, tris: int, points: int = 0) -> None:
    """Asked before the arrays of one more piece are made."""
    if tris + model.triangles() > MOST_TRIS or points > MOST_POINTS:
        raise Bad(f"{model.name} has more than {MOST_TRIS:,} triangles (or {MOST_POINTS:,} points in one mesh). That is the most here. "
                  "Look at a part of it: export fewer objects, or a reduced copy.")
    if len(model.pieces) >= MOST_PIECES:
        raise Bad(f"{model.name} has more than {MOST_PIECES:,} pieces, the most for one call. Export a part of it.")


def checked(name: str, pos: np.ndarray, tri: np.ndarray) -> None:
    """A mesh whose numbers can't be right is refused, never repaired."""
    if len(tri) and (tri.min() < 0 or tri.max() >= len(pos)):
        raise Bad(f"The mesh “{name[:60]}” is damaged: a triangle names a point that is not there.")
    if not np.isfinite(pos).all() or (len(pos) and np.abs(pos).max() > 1e9):
        raise Bad(f"The mesh “{name[:60]}” is damaged: a point has no usable place.")


def move(m: np.ndarray, p: np.ndarray) -> np.ndarray:
    return p @ m[:3, :3].T + m[:3, 3]


def place(t=(0, 0, 0), r=None, s=(1, 1, 1)) -> np.ndarray:
    m = np.eye(4)
    m[:3, :3] = (np.eye(3) if r is None else r) * np.asarray(s, dtype=float)
    m[:3, 3] = t
    return m


def quaternion(q) -> np.ndarray:
    x, y, z, w = np.asarray(q, dtype=float) / max(float(np.linalg.norm(q)), 1e-12)
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


# ---- plain shapes, one stud large --------------------------------------------------------------------------------------------
def faces(points, polys) -> tuple[np.ndarray, np.ndarray]:
    return np.array(points, dtype=float), np.array([(p[0], p[i], p[i + 1]) for p in polys for i in range(1, len(p) - 1)], dtype=np.int64)


def block() -> tuple[np.ndarray, np.ndarray]:
    p = [(x, y, z) for x in (-.5, .5) for y in (-.5, .5) for z in (-.5, .5)]
    return faces(p, [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)])


def wedge() -> tuple[np.ndarray, np.ndarray]:
    """Roblox's wedge: its high edge is at the back (+Z)."""
    return faces([(-.5, -.5, -.5), (.5, -.5, -.5), (-.5, -.5, .5), (.5, -.5, .5), (-.5, .5, .5), (.5, .5, .5)],
                 [(0, 1, 3, 2), (2, 3, 5, 4), (0, 4, 5, 1), (0, 2, 4), (1, 5, 3)])


def corner_wedge() -> tuple[np.ndarray, np.ndarray]:
    """Its tip is over the corner +X, -Z."""
    return faces([(-.5, -.5, -.5), (.5, -.5, -.5), (-.5, -.5, .5), (.5, -.5, .5), (.5, .5, -.5)],
                 [(0, 1, 3, 2), (0, 4, 1), (1, 4, 3), (0, 2, 4), (2, 3, 4)])


def cylinder(n=20) -> tuple[np.ndarray, np.ndarray]:
    """Round about X, as Roblox has it."""
    a = np.arange(n) * 2 * np.pi / n
    ring = [(np.cos(t) / 2, np.sin(t) / 2) for t in a]
    p = [(-.5, y, z) for y, z in ring] + [(.5, y, z) for y, z in ring]
    return faces(p, [tuple(range(n))[::-1], tuple(range(n, 2 * n))] + [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)])


def ball(n=16, rows=9) -> tuple[np.ndarray, np.ndarray]:
    p = [(0, -.5, 0)]
    for r in range(1, rows):
        h = np.pi * r / rows
        p += [(np.sin(h) * np.cos(t) / 2, -np.cos(h) / 2, np.sin(h) * np.sin(t) / 2) for t in np.arange(n) * 2 * np.pi / n]
    p.append((0, .5, 0))
    f = [(0, 1 + i, 1 + (i + 1) % n) for i in range(n)]
    for r in range(rows - 2):
        a, b = 1 + r * n, 1 + (r + 1) * n
        f += [(a + i, b + i, b + (i + 1) % n, a + (i + 1) % n) for i in range(n)]
    top, last = len(p) - 1, 1 + (rows - 2) * n
    f += [(last + i, top, last + (i + 1) % n) for i in range(n)]
    return faces(p, f)


def outward(p: np.ndarray, t: np.ndarray) -> np.ndarray:
    """A closed convex shape's triangles, all facing out."""
    a, b, c = p[t[:, 0]], p[t[:, 1]], p[t[:, 2]]
    inside = ((np.cross(b - a, c - a) * (a - p.mean(0))).sum(1)) < 0
    t = t.copy()
    t[inside] = t[inside][:, ::-1]
    return t


# ---- polygons -------------------------------------------------------------------------------------------------------------
def cut_polygon(p: np.ndarray) -> list[tuple]:
    """A flat polygon as triangles of its corner numbers. Cuts ears, so a dent stays a dent."""
    n = len(p)
    if n == 3:
        return [(0, 1, 2)]
    q = np.roll(p, -1, 0)
    normal = np.array([((p[:, 1] - q[:, 1]) * (p[:, 2] + q[:, 2])).sum(), ((p[:, 2] - q[:, 2]) * (p[:, 0] + q[:, 0])).sum(),
                       ((p[:, 0] - q[:, 0]) * (p[:, 1] + q[:, 1])).sum()])
    k = int(np.abs(normal).argmax())
    a = np.delete(p, k, 1)
    if (normal[k] > 0) == (k == 1):
        a = a[:, ::-1]
    pts = [(float(x), float(y)) for x, y in a]

    def side(o, u, v):
        return (pts[u][0] - pts[o][0]) * (pts[v][1] - pts[o][1]) - (pts[u][1] - pts[o][1]) * (pts[v][0] - pts[o][0])
    left, out = list(range(n)), []
    if all(side(i, (i + 1) % n, (i + 2) % n) >= 0 for i in range(n)):
        return [(0, i, i + 1) for i in range(1, n - 1)]
    while len(left) > 3:
        for i in range(len(left)):
            u, v, w = left[i - 1], left[i], left[(i + 1) % len(left)]
            if side(u, v, w) <= 0:
                continue
            if any(side(u, v, x) >= 0 and side(v, w, x) >= 0 and side(w, u, x) >= 0 for x in left if x not in (u, v, w)):
                continue
            out.append((u, v, w))
            del left[i]
            break
        else:
            return out + [(left[0], left[i], left[i + 1]) for i in range(1, len(left) - 1)]
    return out + [tuple(left)]


def cut_polygons(starts: np.ndarray, counts: np.ndarray, pos: np.ndarray, corner: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """(corner numbers of every triangle, the polygon each comes from). Three and four corners go all at once."""
    out, own = [], []
    three = np.flatnonzero(counts == 3)
    if len(three):
        out.append(starts[three][:, None] + np.arange(3))
        own.append(three)
    four = np.flatnonzero(counts == 4)
    if len(four):
        s = starts[four]
        a, b, c, d = (pos[corner[s + i]] for i in range(4))
        n1, n2 = np.cross(b - a, c - a), np.cross(c - a, d - a)
        other = (n1 * n2).sum(1) < 0  # a dent: the other way across
        first = np.where(other[:, None], [0, 1, 3], [0, 1, 2])
        second = np.where(other[:, None], [1, 2, 3], [0, 2, 3])
        out += [s[:, None] + first, s[:, None] + second]
        own += [four, four]
    for i in np.flatnonzero(counts > 4):
        s, n = int(starts[i]), int(counts[i])
        if n > 400:
            raise Bad(f"One face has {n} corners; 400 is the most here. Split it into triangles in the modelling program.")
        t = np.array(cut_polygon(pos[corner[s:s + n]]), dtype=np.int64)
        out.append(s + t)
        own.append(np.full(len(t), i))
    if not out:
        return np.zeros((0, 3), np.int64), np.zeros(0, np.int64)
    t, o = np.concatenate(out), np.concatenate(own)
    k = np.argsort(o, kind="stable")
    return t[k], o[k]


def linear1(c: np.ndarray) -> np.ndarray:
    """sRGB 0..1 to linear 0..1."""
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, (np.maximum(c, 0) + 0.055) ** 2.4 / 1.055 ** 2.4)
