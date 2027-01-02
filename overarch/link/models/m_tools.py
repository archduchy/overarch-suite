"""The three tools: model_look draws, model_measure counts, model_check holds a model against Roblox's limits (m_limits.py)."""
from __future__ import annotations

import fnmatch
import json
import math
import os
import time
from dataclasses import replace
from pathlib import Path

import numpy as np
from PIL import Image

import m_facts
import m_fit
from m_base import Model, move
from m_draw import SEEN, Scene, eye, figure
from m_limits import LIMITS
from m_read import box, open_model, soup
from w_base import DIM, INK, LINE, PAD, PAGE_W, Bad, Out, Sheet, ground, listed, many, name_of

ENOUGH = 200      # seconds; models after that are named as not looked at
STYLES = {"look": "", "clay": "plain", "wire": "triangles", "pieces": "one colour for each piece", "faults": "faults"}
HOW = {"mesh": "", "part": "part", "collision": "drawn by its collision shape", "box": "drawn as its box"}


def studs(v: float) -> str:
    return f"{v:,.0f}" if abs(v) >= 1000 else f"{v:.3g}"


def by(size) -> str:
    return " x ".join(studs(float(x)) for x in size)


def nice(v: float) -> float:
    """The largest of 1, 2, 5, 10, 20 ... that is not above v."""
    k = 10 ** math.floor(math.log10(v))
    return max(x * k for x in (1, 2, 5) if x * k <= v * 1.0001)


def box_of(s) -> tuple[np.ndarray, np.ndarray]:
    return s.p.min((0, 1)).astype(float), s.p.max((0, 1)).astype(float)


def head(m: Model, s) -> str:
    low, high = box_of(s)
    stood_in = sum(p.kind in ("collision", "box") for p in m.pieces)
    tris = sum(len(p.mesh.tri) for p in m.pieces if p.kind in ("mesh", "part"))
    out = f"{m.name}: {by(high - low)} studs (width x height x depth), "
    out += f"{many(len(m.pieces), 'piece')}, {stood_in} of them only asset numbers whose triangles are not known" if stood_in else f"{tris:,} triangles, {many(len(m.pieces), 'piece')}"
    if m.materials:
        out += f", {many(len(m.materials), 'material')}"
    colour = [p for p in m.pictures if p.size[0]]
    if colour:
        out += f", {many(len(colour), 'texture')} ({', '.join(dict.fromkeys(f'{p.size[0]}x{p.size[1]}' for p in colour))})"
    return out + "."


def unit(m: Model) -> str:
    if m.kind.startswith("rbx"):
        return ""
    return f"Sizes: one unit of the file is taken as {studs(m.scale)} stud{'' if m.scale == 1 else 's'} ({m.unit}; Studio's importer also starts with Studs)."


def notes(m: Model, more=()) -> list[str]:
    out = list(m.notes) + list(more)
    if m.hidden:
        out.append(f"{many(m.hidden, 'part')} wholly see-through, not drawn.")
    return ["Not looked at or good to know: " + " ".join(out)] if out else []


def room(x: np.ndarray, n: int) -> float:
    """Pixels for a stud, so that what lies between x[0] and x[1] fits with space for the ruler below it."""
    w, h = (x[1] - x[0])[:2]
    return min((n - 24) / max(float(w), 1e-9), (n - 56) / max(float(h), 1e-9))


def centre(x: np.ndarray, k: float) -> np.ndarray:
    return (x[0] + x[1])[:2] / 2 + (0, 16 / k)


# ---- model_look ------------------------------------------------------------------------------------------------------------
def nearest(m: Model, s) -> tuple[Model, str]:
    """The model, or where its pieces are small and lie far apart, the group with the most of them."""
    if not 1 < len(m.pieces) <= 3000:
        return m, ""
    ends = np.array([[q.min(0), q.max(0)] for q in (move(p.m, box(p.mesh)) if len(p.mesh.tri) else p.m[None, :3, 3] for p in m.pieces)])
    size, mid = np.linalg.norm(ends[:, 1] - ends[:, 0], axis=1), ends.mean(1)
    low, high = box_of(s)
    if size.max() >= 0.04 * float(np.linalg.norm(high - low)):
        return m, ""
    group = np.full(len(mid), -1)
    for i in range(len(mid)):
        if group[i] >= 0:
            continue
        group[i], todo = i, [i]
        while todo:
            j = todo.pop()
            near = np.nonzero((group < 0) & (np.linalg.norm(mid - mid[j], axis=1) < 1.5 * (size + size[j])))[0]
            group[near] = i
            todo += near.tolist()
    which, n = np.unique(group, return_counts=True)
    best = which[n.argmax()]
    if len(which) == 1:
        return m, ""
    others = names(["/".join((m.pieces[i].path or m.pieces[i].name).split("/")[-2:]) for i in which if i != best], 6)
    part = replace(m, pieces=[p for p, g in zip(m.pieces, group) if g == best])
    return part, (f"The pieces lie far apart, in {len(which)} groups. Drawn is only the largest, {many(len(part.pieces), 'piece')} at {', '.join(studs(v) for v in mid[group == best].mean(0))}. "
                  f"For the others name pieces in `only`, such as {others}.")


def model_look(a: dict, out: Out) -> dict:
    whole = open_model(a["model"])
    m, apart = nearest(whole, soup(whole))
    s = soup(m)
    styles = a.get("styles")
    turn = a.get("turn")
    views = [("", 360 * i / turn, float(a.get("height", 15))) for i in range(turn)] if turn else [(v, None, 0) for v in a.get("views") or ()]
    if not views:
        views = [(v, None, 0) for v in (("three_quarter", "front", "right", "back") if styles else ("three_quarter", "front", "right", "back", "left", "top"))]
    panels = [(st, v) for st in styles or ["look"] for v in views]
    if not styles and not turn and not a.get("views"):
        panels.append(("wire", ("three_quarter", None, 0)))
    if len(panels) > 24:
        raise Bad(f"That would be {len(panels)} pictures on one sheet; 24 is the most. Take fewer views or styles.")
    need = any(st in ("faults", "pieces") for st, _ in panels)
    facts = m_facts.look(m, s, float(a.get("flicker_gap", m_facts.GAP))) if need else None
    scene = Scene(m, s, facts)
    if not len(scene.solid) and not len(scene.clear):
        raise Bad(f"Every part of {m.name} is wholly see-through, so there is nothing to draw.")
    player = a.get("player", True)
    total = len(panels) + bool(player)
    cols = min(total, len(views) if styles and 2 < len(views) <= 6 and len(styles) > 1 else 4 if total <= 12 else 6)
    n = min(int(a.get("size") or 440), (PAGE_W - PAD) // cols - 12)
    ground_ = a.get("background") or "#30343d"
    eyes = [eye(*v) for _, v in panels]
    ext = [scene.extent(e) for e in eyes]
    scale = min(room(x, n) for x in ext)
    legend = need and any(st == "faults" for st, _ in panels)
    rows = math.ceil(total / cols)
    top = Sheet.TOP + (26 if legend else 0)
    low, high = box_of(s)
    sheet = Sheet(PAD * 2 + cols * (n + 12) - 12, top + rows * (n + 34) + PAD, a.get("title") or m.name,
                  f"{by(high - low)} studs, {m.triangles():,} triangles drawn, {many(len(m.pieces), 'piece')}. No perspective; all sides at one scale.")
    if legend:
        x = PAD
        for c, t in (("#ff1a14", "open edge"), ("#ff6b00", "triangle that flickers"), ("#ffd91a", "face is there twice"), ("#b82ef2", "back of a face")):
            sheet.d.rectangle((x, Sheet.TOP - 4, x + 14, Sheet.TOP + 10), fill=c)
            sheet.text(x + 20, Sheet.TOP - 8, t, 15)
            x += 220
    coarse, violet = 1.0, False

    def place(i: int) -> tuple[int, int]:
        return PAD + i % cols * (n + 12), top + i // cols * (n + 34)

    def put(i: int, picture: np.ndarray, label: str, k: float) -> None:
        x, y = place(i)
        im = ground(ground_, n, n)
        im.alpha_composite(Image.fromarray(picture))
        sheet.im.paste(im, (x, y + 24))
        sheet.text(x, y, label, 15, width=n)
        bar = nice(n * 0.3 / k)
        w = bar * k
        sheet.d.line((x + 10, y + n + 12, x + 10 + w, y + n + 12), fill="#000000", width=5)
        sheet.d.line((x + 10, y + n + 12, x + 10 + w, y + n + 12), fill=INK, width=3)
        sheet.d.text((x + 10, y + n - 10), f"{studs(bar)} stud{'' if bar == 1 else 's'}", font=_font(13), fill=INK, stroke_width=2, stroke_fill="#000000")
        sheet.frame(x, y + 24, n, n, LINE)
    for i, ((st, v), e, x) in enumerate(zip(panels, eyes, ext)):
        im, k = scene.draw(e, scale, n, n, centre(x, scale), st)
        coarse = max(coarse, k)
        violet |= st == "look" and bool((np.abs(im[..., :3].astype(int) - (184, 46, 242)).max(2) < 60)[im[..., 3] > 200].mean() > 0.002)
        name = f"turned {v[1]:.0f}°" if turn else f"{v[0].replace('_', ' ')} {f'({SEEN[v[0]]})' if v[0] in SEEN else ''}".strip()
        put(i, im, " · ".join(t for t in (name, STYLES[st]) if t), scale)
    if player:
        e = eye("", 20, 8)
        size = float((high - low).max())
        side = np.array([low[0] - 2.6 - min(0.06 * size, 3), low[1], (low[2] + high[2]) / 2 if high[2] - low[2] < 12 else low[2]])
        tri, col = figure(side)
        x = np.stack([scene.extent(e), (lambda q: np.stack([q.min(0), q.max(0)]))(e.flat(tri.reshape(-1, 3)))])
        x = np.stack([x[:, 0].min(0), x[:, 1].max(0)])
        k = room(x, n)
        im, c = scene.draw(e, k, n, n, centre(x, k), "look", (tri, col))
        coarse = max(coarse, c)
        put(len(panels), im, "next to a player (5 studs)", k)
        if 5 * k < 12:
            m.note("The model is so large that the player beside it can hardly be seen.")
        elif size * k < 12:
            m.note("The model is so small that it can hardly be seen beside the player; check `studs_per_unit`.")
    out.page(sheet.done())
    if coarse > 1:
        m.note(f"It was drawn {coarse:.0f} times coarser than usual, because so many surfaces lie over each other.")
    text = [head(whole, soup(whole) if apart else s), apart, unit(m)]
    if legend:
        text.append(faults(m, facts))
    gone = [p for p in m.pictures if p.why and p.used == "colour"]
    if gone and m.kind[:3] != "rbx":
        text.append(f"{many(len(gone), 'colour texture')} could not be drawn, such as {gone[0].name[:60]}: {gone[0].why}.")
    if violet:
        text.append("Violet is the back of a face: Roblox does not draw it unless DoubleSided is on.")
    text += notes(m, facts.notes if legend else ())
    kinds = {k: sum(p.kind == k for p in m.pieces) for k in HOW}
    data = {"model": m.name, "size": [round(float(x), 4) for x in high - low], "triangles": m.triangles(), "pieces": len(m.pieces), "drawn_as": {k: v for k, v in kinds.items() if v},
            "pivot": None if m.pivot is None else [round(float(x), 4) for x in m.pivot], "notes": m.notes}
    return {"text": "\n".join(t for t in text if t), "data": data, "problems": []}


def _font(size: int):
    from w_base import font
    return font(size, True)


# ---- model_measure -----------------------------------------------------------------------------------------------------------
def faults(m: Model, f: m_facts.Facts) -> str:
    t, out = f.total, []
    known = sum(p.kind in ("mesh", "part") for p in m.pieces)
    if not known:
        return "Faults: can't be told, the meshes are not in the file."
    among = "" if known == len(m.pieces) else f" (only in the {many(known, 'piece')} whose shape is in the file)"
    if t["open_edges"]:
        out.append(f"{many(t['open_edges'], 'open edge')} round {many(t['holes'], 'hole or rim', 'holes or rims')}")
    if t["doubled"]:
        out.append(f"{many(t['doubled'], 'face')} there twice")
    if t["two_sided"]:
        out.append(f"{many(t['two_sided'], 'face')} with a second one back to back")
    if t["flipped"]:
        out.append(f"{many(t['flipped'], 'flipped face')}")
    if t["backs_seen"] > 0.002:
        out.append(f"{t['backs_seen'] * 100:.1f} % of what is seen from outside is a back")
    seen = [p for p in f.pairs if p["area_seen"] > 0]
    if seen:
        out.append(f"flicker in {many(len(seen), 'place')}, {studs(sum(p['area_seen'] for p in seen))} square studs, most at {' and '.join(seen[0]['pieces'])[:90]} (gap {seen[0]['gap']:.2g})")
    if t["edges_of_three"]:
        out.append(f"{many(t['edges_of_three'], 'edge')} with more than two faces")
    if t["no_area"]:
        out.append(f"{many(t['no_area'], 'triangle')} without area")
    return f"Faults{among}: " + ("; ".join(out) if out else "none found") + "."


def each(a: dict, do) -> tuple[list[str], list[dict], list[str]]:
    """Runs do(model) for each; one that can't be read is a problem, the rest go on."""
    text, data, bad, end = [], [], [], time.monotonic() + ENOUGH
    for i, spec in enumerate(a["models"]):
        if time.monotonic() > end:
            bad.append(f"Not looked at, there was no time left: {', '.join(name_of(x['path']) for x in a['models'][i:])[:400]}.")
            break
        try:
            t, d = do(open_model(spec), spec)
        except Bad as e:
            bad.append(str(e))
            continue
        text.append(t)
        data.append(d)
    if not data:
        raise Bad(" ".join(bad)[:900])
    return text, data, bad


def model_measure(a: dict, out: Out) -> dict:
    gap, detail = float(a.get("flicker_gap", m_facts.GAP)), a.get("detail", False)
    alone = len(a["models"]) == 1

    def do(m: Model, spec: dict):
        s = soup(m)
        f = m_facts.look(m, s, gap)
        rows = []
        if alone or detail:
            order = sorted(f.rows, key=lambda r: -r["triangles"])
            for r in order if len(order) > 1 else ():
                more = [HOW[r["kind"]]] + [f"{r[k]} {w}" for k, w in (("open_edges", "open edges"), ("doubled", "twice"), ("flipped", "flipped"), ("loose", "loose parts")) if r[k] > (k == "loose")]
                rows.append(f"  {r['name'][:60]}: {r['triangles']:,} triangles, {by(r['size'])}" + "".join(f", {x}" for x in more if x))
        text = [head(m, s), faults(m, f)]
        if alone:
            text += [unit(m), pivot(m, s)[1]]
        text += listed(rows, detail, 10, 800) + (notes(m, f.notes) if alone or detail else [])
        low, high = box_of(s)
        return "\n".join(t for t in text if t), {
            "model": m.name, "size": [round(float(x), 4) for x in high - low], "middle": [round(float(x), 4) for x in s.zero], **f.total, "pieces": len(m.pieces),
            "materials": [x.name for x in m.materials][:100], "textures": [{"name": p.name, "size": p.size, "used": p.used, "problem": p.why} for p in m.pictures],
            "pivot": None if m.pivot is None else [round(float(x), 4) for x in m.pivot], "flicker": f.pairs[:200], "rows": f.rows[:1000], "notes": m.notes + f.notes}
    text, data, bad = each(a, do)
    return {"text": "\n".join(text if detail or alone else listed(text, False, 12, 1700)), "data": {"models": data}, "problems": bad}


# ---- model_check -------------------------------------------------------------------------------------------------------------
def pivot(m: Model, s) -> tuple[str, str]:
    """(state, words): where the pivot lies in the model's box."""
    if m.pivot is None:
        return "unknown", "Pivot: the file names none for the whole model."
    low, high = box_of(s)
    size = np.maximum(high - low, 1e-9)
    r = (m.pivot - s.zero - low) / size
    where = [("bottom", "middle height", "top")[int(np.digitize(r[1], (0.1, 0.9)))]]
    x, z = ("left", "middle", "right")[int(np.digitize(r[0], (0.1, 0.9)))], ("front", "middle", "back")[int(np.digitize(r[2], (0.1, 0.9)))]
    where.append("in the middle" if x == z == "middle" else " and ".join(t for t in (x, z) if t != "middle"))
    off = np.maximum(np.maximum(-r, r - 1), 0) * size
    text = f"Pivot: {m.pivot_from}, "
    if (off > 0.02 * size.max()).any():
        return "look", text + f"{studs(float(np.linalg.norm(off)))} studs outside the model."
    return "ok", text + f"at the model's {where[0]}, {where[1]}."


def closest(p: np.ndarray, tri: np.ndarray) -> tuple[str, dict, dict | None]:
    """The simplest CollisionFidelity that follows a mesh well enough: (name, how Box fits, how Hull fits)."""
    seen = p[tri]
    b = m_fit.compare(seen, (lambda q: q[0][q[1]])(m_fit.box(p[np.unique(tri)])))
    if m_fit.close(b):
        return "Box", b, None
    h = m_fit.hull(p[np.unique(tri)])
    r = m_fit.compare(seen, h[0][h[1]]) if h else None
    return ("Hull" if m_fit.close(r) else "Default"), b, r


def collision(m: Model, spec: dict, a: dict) -> list[tuple[str, str, str]]:
    want = a.get("collision")
    world = lambda p: move(p.m, p.mesh.pos)[p.mesh.tri]  # noqa: E731
    if want:
        if isinstance(want, dict):
            hit, seen, name = open_model(want).pieces, m.pieces, name_of(want["path"])
        else:
            w = want.lower() if any(c in want for c in "*?[") else f"*{want.lower()}*"
            hit = [p for p in m.pieces if fnmatch.fnmatchcase(p.name.lower(), w)]
            seen, name = [p for p in m.pieces if p not in hit], f"the {len(hit)} pieces like “{want[:40]}”"
            if not hit or not seen:
                raise Bad(f"{m.name}: {'no' if not hit else 'every'} piece is called like “{want[:40]}”, so there is nothing to compare.")
        r = m_fit.compare(np.concatenate([world(p) for p in seen]), np.concatenate([world(p) for p in hit]))
        return [("collision", "ok" if m_fit.close(r) else "look", f"Collision by {name}: {m_fit.told(r)}.")]
    if m.kind.startswith("rbx"):
        known = [p for p in m.pieces if p.kind == "mesh" and p.hulls and p.solid]
        blind = [p for p in m.pieces if p.kind in ("collision", "box") and p.solid]
        kinds: dict = {}
        for p in m.pieces:
            if p.fidelity and p.kind != "part":
                kinds[p.fidelity] = kinds.get(p.fidelity, 0) + 1
        out = []
        n = sum(p.solid is not False for p in m.pieces)
        out.append(("collision", "ok", f"Collision: {n:,} of {len(m.pieces):,} parts collide" + ("; CollisionFidelity " + ", ".join(f"{v} {k}" for k, v in sorted(kinds.items(), key=lambda x: -x[1])) if kinds else "") + "."))
        for p in sorted(known, key=lambda p: -len(p.mesh.tri))[:12]:
            r = m_fit.compare(world(p), np.concatenate([q[t] for q, t in p.hulls]))
            out.append(("collision", "ok" if m_fit.close(r) else "look", f"Collision of {p.name[:50]} ({p.fidelity or 'as stored'}): {m_fit.told(r)}."))
        if len(known) > 12:
            out.append(("collision", "unknown", f"{len(known) - 12} more meshes were not compared with their collision."))
        if blind:
            out.append(("collision", "unknown", f"{many(len(blind), 'mesh', 'meshes')} can't be compared with their collision: the mesh itself is not in the file (name a folder in `assets_from`)."))
        return out
    best: dict = {}
    rows = sorted(m.pieces, key=lambda p: -float(np.prod(np.ptp(move(p.m, p.mesh.pos[p.mesh.tri[:3000].reshape(-1)]), 0) + 1e-6)))
    for p in rows[:16]:
        q = move(p.m, p.mesh.pos)
        kind, b, h = closest(q, p.mesh.tri)
        best.setdefault(kind, []).append((p.name, b, h))
    out = []
    for kind in ("Box", "Hull"):
        if kind in best:
            out.append(("collision", "ok", f"Collision: {kind} is close enough for {', '.join(x[0][:40] for x in best[kind][:6])}{' ...' if len(best[kind]) > 6 else ''}."))
    if "Default" in best:
        n, _, h = best["Default"][0]
        out.append(("collision", "look", f"Collision: neither Box nor Hull follows {', '.join(x[0][:40] for x in best['Default'][:6])}{' ...' if len(best['Default']) > 6 else ''}. With Hull on {n[:40]}: {m_fit.told(h)}. "
                    "Take Default or PreciseConvexDecomposition, or simple parts of your own; Studio makes those shapes, so they were not looked at."))
    if len(rows) > 16:
        out.append(("collision", "unknown", f"Collision: only the 16 largest of {len(rows)} pieces were looked at."))
    return out


def model_check(a: dict, out: Out) -> dict:
    detail = a.get("detail", False)
    budget, tex, gap = int(a.get("triangles", LIMITS["mesh_budget"]["most"])), int(a.get("texture", LIMITS["texture_budget"]["most"])), float(a.get("flicker_gap", LIMITS["flicker_gap"]["most"]))

    def do(m: Model, spec: dict):
        s = soup(m)
        f = m_facts.look(m, s, gap)
        got = check(m, s, f, spec, a, budget, tex)
        bad = [x for x in got if x[1] == "bad"]
        look = [x for x in got if x[1] == "look"]
        dark = [x for x in got if x[1] == "unknown"]
        open_ = {k for k, state, _ in got if state != "ok"}
        fine = [x for x in got if x[1] == "ok" and (detail or x[0] not in open_)]
        rows = [f"  {w} {t}" for g, w in ((bad, "TOO MUCH:"), (look, "look at:"), (dark, "not known:")) for _, _, t in g]
        rows = listed(rows, detail, 9, 1500) if len(a["models"]) == 1 else listed(rows, detail, 5, 600)
        rows += [f"  fine: {t}" for _, _, t in fine] if detail else [f"  fine: {', '.join(dict.fromkeys(k for k, _, _ in fine))}."] if fine else []
        if len(a["models"]) == 1 or detail:
            rows += notes(m, f.notes)
        word = f"{many(len(bad), 'thing')} over a Roblox limit" if bad else "within Roblox's limits, as far as it can be told"
        return "\n".join([f"{head(m, s)} {word[0].upper()}{word[1:]}; {many(len(look), 'thing')} to look at."] + rows), {
            "model": m.name, "over": len(bad), "look": len(look), "items": [{"what": k, "state": st, "text": t, "source": source(k)} for k, st, t in got], "notes": m.notes + f.notes}
    text, data, bad = each(a, do)
    used = ("mesh_triangles", "mesh_budget", "texture_side", "texture_budget", "flicker_gap")
    tail = f"Limits looked up {LIMITS['looked_up']}: " + "; ".join(LIMITS[k]["words"] for k in used) + ". Sources are in data."
    return {"text": "\n".join([*(text if detail or len(text) == 1 else listed(text, False, 8, 2000)), tail]), "data": {"models": data, "limits": LIMITS}, "problems": bad}


def source(what: str) -> str:
    key = {"triangles": "mesh_triangles", "file": "file_bytes", "textures": "texture_side", "materials": "materials", "UVs": "uv", "bones": "bones", "holes": "closed", "backs": "closed",
           "flicker": "flicker_gap", "pivot": "pivot", "collision": "collision", "parts": "parts"}.get(what)
    return LIMITS[key]["source"] if key else ""


def names(rows: list[str], most=4) -> str:
    rows = list(dict.fromkeys(rows))
    return ", ".join(r[:50] for r in rows[:most]) + (f" and {len(rows) - most} more" if len(rows) > most else "")


def check(m: Model, s, f, spec: dict, a: dict, budget: int, tex: int) -> list[tuple[str, str, str]]:
    """[(what, ok | look | bad | unknown, words)]"""
    out: list = []
    say = lambda what, state, text: out.append((what, state, text))  # noqa: E731
    rbx = m.kind.startswith("rbx")
    meshes = [(p, r) for p, r in zip(m.pieces, f.rows) if p.kind == "mesh"]
    most = LIMITS["mesh_triangles"]["most"]
    over = sorted([(r["triangles"], p.name) for p, r in meshes if r["triangles"] > most], reverse=True)
    high = sorted([(r["triangles"], p.name) for p, r in meshes if budget < r["triangles"] <= most], reverse=True)
    if over:
        say("triangles", "bad", f"More than {most:,} triangles in one mesh: {names([f'{n} ({t:,})' for t, n in over])}.")
    if high:
        say("triangles", "look", f"Over the budget of {budget:,} triangles in one mesh: {names([f'{n} ({t:,})' for t, n in high])}.")
    if meshes and not over and not high:
        say("triangles", "ok", f"Triangles: the largest mesh has {max(r['triangles'] for _, r in meshes):,}.")
    blind = [p for p in m.pieces if p.kind in ("collision", "box")]
    if blind:
        pts = [p for p in blind if p.points]
        more = f" The file names their points: the most has {max(pts, key=lambda p: p.points).name[:40]} with {max(p.points for p in pts):,}." if pts else ""
        say("triangles", "unknown", f"Triangles of {many(len(blind), 'mesh', 'meshes')}, holes and flipped faces: only asset numbers are in the file.{more}")

    size = os.path.getsize(spec["path"])
    if not rbx:
        limit = LIMITS["file_bytes"]["most"]
        say("file", "bad" if size > limit else "ok", f"File: {size / 1048576:.1f} MB{' of 20 MB allowed for an upload' if size > limit else ''}.")
        if m.kind == "obj":
            say("file", "look", "An .obj can only be brought in by Studio's importer, not by the upload tool (fbx, glb, gltf).")

    box = {i: max(r["size"]) for i, r in enumerate(f.rows)}
    used: dict = {}
    mats = m.materials
    for i, p in enumerate(m.pieces):
        for k in {p.picture} if p.picture >= 0 else {mats[x].picture for x in np.unique(p.mesh.mat) if x >= 0} if p.mesh.mat is not None else ():
            used.setdefault(k, []).append(i)
    fine = True
    for i, pic in enumerate(m.pictures):
        if not pic.size[0]:
            continue
        side, limit = max(pic.size), LIMITS["texture_side"]["most"]
        name = f"{pic.name[:50]} ({pic.used}, {pic.size[0]} x {pic.size[1]})"
        if side > limit:
            say("textures", "bad", f"Texture {name} is larger than {limit}.")
        elif side > tex:
            say("textures", "look", f"Texture {name} is over the budget of {tex} px.")
        elif i in used:
            wide = max(box[j] for j in used[i])
            advised = next((px for st, px in LIMITS["texture_for_size"]["most"] if wide <= st), LIMITS["texture_for_size"]["most"][-1][1])
            if side > 2 * advised:
                say("textures", "look", f"Texture {name} is on something {studs(wide)} studs large; Roblox advises about {advised} px there.")
            else:
                continue
        else:
            continue
        fine = False
    gone = [p for p in m.pictures if p.why]
    if gone and rbx:
        say("textures", "unknown", f"Sizes of {many(len(gone), 'texture')}: only asset numbers are in the file.")
    elif gone:
        say("textures", "unknown", f"{many(len(gone), 'texture')} could not be measured, such as {gone[0].name[:50]}: {gone[0].why}.")
    if any(p.size[0] for p in m.pictures) and fine:
        say("textures", "ok", f"Textures: {names([f'{p.size[0]} x {p.size[1]}' for p in m.pictures if p.size[0]])}.")

    if not rbx:
        groups: dict = {}
        for p in m.pieces:
            groups.setdefault(p.path, set()).update(np.unique(p.mesh.mat).tolist() if p.mesh.mat is not None else ())
        multi = [f"{k.rsplit('/', 1)[-1]} ({len(v)})" for k, v in groups.items() if len(v) > 1]
        say("materials", "look" if multi else "ok", f"More than one material on a mesh: {names(multi)}. Roblox takes one for each mesh." if multi else "Materials: one for each mesh.")
        out_, none, sets = [], [], []
        for p in m.pieces:
            pic = p.mesh.mat is not None and any(x >= 0 and mats[x].picture >= 0 for x in np.unique(p.mesh.mat))
            if p.mesh.uv is None or not p.mesh.uv_sets:
                none += [p.name] if pic else []
            elif pic and (np.nanmin(p.mesh.uv) < -0.002 or np.nanmax(p.mesh.uv) > 1.002):
                out_.append(p.name)
            if p.mesh.uv_sets > 1:
                sets.append(p.name)
        for rows, words in ((none, "A texture but no UVs"), (out_, "UVs outside 0 to 1"), (sets, "More than one UV set")):
            if rows:
                say("UVs", "look", f"{words}: {names(rows)}.")
        if not (none or out_ or sets):
            say("UVs", "ok", "UVs: as Roblox wants them.")
        bones = max(p.mesh.bones for p in m.pieces)
        if bones:
            say("bones", "bad" if bones > LIMITS["bones"]["most"] else "ok", f"Bones: up to {bones} on one point{'; Roblox takes 4' if bones > 4 else ''}.")

    t = f.total
    if meshes:
        open_ = sorted([(r["open_edges"], r["name"]) for r in f.rows if r["open_edges"]], reverse=True)
        say("holes", "look" if open_ else "ok", f"Not closed: {many(t['open_edges'], 'open edge')} at {names([n for _, n in open_])}. Fine for a surface that is never seen from behind." if open_ else "Holes: none.")
        if t["backs_seen"] > 0.002:
            say("backs", "look", f"{t['backs_seen'] * 100:.1f} % of what is seen from outside is the back of a face, which Roblox does not draw without DoubleSided"
                + (f"; {t['flipped']} faces are flipped at {names([r['name'] for r in f.rows if r['flipped']])}." if t["flipped"] else "."))
        elif t["flipped"]:
            say("backs", "look", f"{many(t['flipped'], 'flipped face')}, hardly seen from outside: {names([r['name'] for r in f.rows if r['flipped']])}.")
        else:
            say("backs", "ok", "Backs: none seen from outside.")
        if t["doubled"]:
            say("doubled faces", "look", f"{many(t['doubled'], 'face')} there twice: {names([r['name'] for r in f.rows if r['doubled']])}.")
        else:
            say("doubled faces", "ok", "Doubled faces: none.")
    known = len(m.pieces) - len(blind)
    if known:
        seen = [p for p in f.pairs if p["area_seen"] > 0]
        if seen:
            rows = [f"{' and '.join(p['pieces'])[:80]} ({studs(p['area_seen'])} square studs, gap {p['gap']:.2g})" for p in seen]
            say("flicker", "look", f"Will flicker in {many(len(seen), 'place')}: " + "; ".join(rows[:3]) + ("; ..." if len(rows) > 3 else "") + ".")
        elif blind:
            say("flicker", "unknown", f"Flicker: none in the {many(known, 'piece')} whose shape is in the file; the {len(blind)} others were not compared.")
        else:
            say("flicker", "ok", "Flicker: no surfaces too near each other.")
    say("pivot", *pivot(m, s))
    for x in collision(m, spec, a):
        out.append(x)
    n = m.parts or len(m.pieces)
    phone, pc = LIMITS["parts"]["most"]
    say("parts", "look" if n > phone * 0.1 else "ok", f"{'Parts' if rbx else 'Pieces, each a part in Roblox'}: {n:,}, {n / phone * 100:.0f} % of what a whole place should have on phones ({phone:,}; rule of thumb).")
    return out
