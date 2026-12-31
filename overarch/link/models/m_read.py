"""Opens a model file of any kind that is read here, and lays all its triangles out in the world, in studs."""
from __future__ import annotations

import os
from dataclasses import dataclass

import numpy as np

import m_fbx
import m_gltf
import m_obj
import m_rbx
from m_base import Mesh, Model, move
from w_base import Bad, name_of

READERS = {".glb": m_gltf, ".gltf": m_gltf, ".obj": m_obj, ".fbx": m_fbx}


def open_model(spec: dict) -> Model:
    """spec: {"path", "files": {name: path}, "up", "studs_per_unit", "only"}."""
    path = spec["path"]
    end = os.path.splitext(path)[1].lower()
    model = Model(name_of(path), end[1:])
    files = spec.get("files") or {}
    if end in (".rbxm", ".rbxmx"):
        m_rbx.read(path, model, files, lambda p: one_mesh(p, files))
    else:
        READERS[end].read(path, model, files)
    k = float(spec.get("studs_per_unit") or 1)
    turn = np.eye(4)
    if spec.get("up") == "z":
        turn[:3, :3] = [[1, 0, 0], [0, 0, 1], [0, -1, 0]]
    turn[:3, :3] *= k
    model.scale = k
    if spec.get("up") == "z" or k != 1:
        for p in model.pieces:
            p.m = turn @ p.m
            p.pivot = move(turn, p.pivot) if p.pivot is not None else None
            p.hulls = [(move(turn, q), t) for q, t in p.hulls] if p.hulls else p.hulls
            p.size = tuple(x * k for x in p.size) if p.size else None
        model.pivot = move(turn, model.pivot) if model.pivot is not None else None
    if spec.get("only"):
        want = [w.lower() for w in spec["only"]]
        every = len(model.pieces)
        names = [p.name for p in model.pieces]
        model.pieces = [p for p in model.pieces if any(w in p.name.lower() or w in p.path.lower() for w in want)]
        if not model.pieces:
            raise Bad(f"{model.name} has no piece like {', '.join(spec['only'])[:80]}. It has: {', '.join(dict.fromkeys(names[:30]))[:400]}.")
        model.note(f"Only {len(model.pieces)} of {every} pieces are looked at (`only`).")
    if not model.triangles():
        raise Bad(f"{model.name} has no triangles in it.")
    return model


def one_mesh(path: str, files: dict) -> Mesh:
    """A whole file as one mesh in its own axes, for a MeshPart that points to it."""
    m = open_model({"path": path, "files": files})
    if m.kind.startswith("rbx"):
        raise Bad(f"{m.name} is no mesh.")
    s = soup(m)
    n = len(s.p)
    return Mesh(m.name, s.p.reshape(-1, 3).astype(float) + s.zero, np.arange(3 * n).reshape(n, 3), s.uv, s.nor)


@dataclass
class Soup:
    """Every triangle by itself, in the world, near zero."""
    p: np.ndarray            # (T, 3, 3) float32, less `zero`
    zero: np.ndarray
    piece: np.ndarray        # (T,)
    mat: np.ndarray          # (T,) the model's materials, -1 none
    uv: np.ndarray | None
    nor: np.ndarray | None
    col: np.ndarray | None
    welded: np.ndarray       # (T, 3) numbers of the points as the file shares them


def soup(model: Model) -> Soup:
    n = model.triangles()
    low = np.min([move(p.m, box(p.mesh)).min(0) for p in model.pieces if len(p.mesh.tri)], 0)
    high = np.max([move(p.m, box(p.mesh)).max(0) for p in model.pieces if len(p.mesh.tri)], 0)
    zero = (low + high) / 2
    any_uv, any_nor, any_col = (any(getattr(p.mesh, k) is not None for p in model.pieces) for k in ("uv", "nor", "col"))
    out = Soup(np.empty((n, 3, 3), np.float32), zero, np.empty(n, np.int32), np.full(n, -1, np.int32), np.zeros((n, 3, 2), np.float32) if any_uv else None,
               np.zeros((n, 3, 3), np.float32) if any_nor else None, np.ones((n, 3, 4), np.float32) if any_col else None, np.empty((n, 3), np.int64))
    at = base = 0
    for i, p in enumerate(model.pieces):
        t, g = len(p.mesh.tri), p.mesh
        if not t:
            continue
        way = slice(None) if np.linalg.det(p.m[:3, :3]) >= 0 else slice(None, None, -1)  # a mirrored piece turns its faces round
        k = slice(at, at + t)
        out.p[k] = (move(p.m, g.pos) - zero)[g.tri][:, way]
        out.welded[k] = g.tri[:, way] + base
        out.piece[k] = i
        if g.mat is not None:
            out.mat[k] = g.mat
        if g.uv is not None:
            out.uv[k] = np.nan_to_num(g.uv, posinf=0, neginf=0)[:, way]
        if g.col is not None:
            out.col[k] = np.nan_to_num(g.col)[:, way]
        if g.nor is not None:
            back = np.linalg.pinv(p.m[:3, :3])
            v = np.nan_to_num(g.nor) @ back
            out.nor[k] = (v / np.maximum(np.linalg.norm(v, axis=2, keepdims=True), 1e-12))[:, way]
        at, base = at + t, base + len(g.pos)
    return out


def box(g: Mesh) -> np.ndarray:
    """The points of a mesh that a face uses."""
    return g.pos[np.unique(g.tri)]
