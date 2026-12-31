"""effect_align: what of an effect comes too early or too late for an attack, and the same effect with its delays moved."""
from __future__ import annotations

import re

import numpy as np

import f_effect
import f_open
import f_text
from w_base import Bad, listed, many, name_of, num

HIT = re.compile(r"hit|impact|explo|boom|burst|slash|splash|land|debris|crack|scorch|shock", re.I)
MUZZLE = re.compile(r"muzzle|shot|shoot|launch|flash|barrel|jet|cast|charge|fire_?start", re.I)


def moment(m, fps: float, what: str) -> float:
    """Milliseconds from {"ms"} or {"frame"} (frame 0 begins at 0)."""
    if ("ms" in m) == ("frame" in m):
        raise Bad(f"`{what}` needs either ms or frame.")
    return float(m["ms"]) if "ms" in m else m["frame"] * 1000 / fps


STEP = 1 / 240


def seen_at(x, seconds: float):
    """(first moment it can be seen in seconds, how much of it is there every STEP)"""
    def much(t):
        if x.kind == "Light":
            return 1.0 if x.on(t) and x.bright > 0 else 0.0
        if x.kind == "ParticleEmitter":
            s = x.now(t)
            return 0.0 if s is None else float(np.where(s["alpha"] > 0.1, s["alpha"] * s["wide"] * s["tall"], 0).sum())
        s = x.strip(t, np.array((0, 5.0, 30.0)))
        return 0.0 if s is None or s["alpha"].max() <= 0.1 else float((s["alpha"] * s["wide"]).sum())
    curve = [much(i * STEP) for i in range(int(seconds / STEP) + 2)]
    first = next((i for i, v in enumerate(curve) if v > 1e-6), None)
    if first is None:
        return None
    lo, hi = max(0, first - 1) * STEP, first * STEP
    if first:
        for _ in range(5):
            mid = (lo + hi) / 2
            lo, hi = (lo, mid) if much(mid) > 1e-6 else (mid, hi)
    return hi if first else 0.0, np.array(curve)


def effect_align(a: dict, out) -> dict:
    notes, problems = [], []
    nodes, d = f_open.nodes_of(a, notes)
    kind = f_text.way_out(a, d)
    fx = f_open.effect_of(a, notes, problems)
    fps = a.get("fps", 60)
    target = {k: moment(a[k], fps, k) for k in ("hit", "muzzle") if k in a}
    if not target:
        raise Bad("Give `hit`, `muzzle` or both: when they happen in the attack, as ms or as a frame.")
    starts = a.get("starts_milliseconds", 0)
    seconds, steady = fx.length(None)
    fx.begin(seconds, steady, a.get("seed", 1))
    parts = {}
    for x in fx.items:
        if x.ends() <= 0:
            continue
        s = seen_at(x, seconds)
        if s:
            parts[x.name] = {"x": x, "first": s[0] * 1000 + starts, "curve": s[1]}
    if not parts:
        raise Bad("Nothing in it is ever seen by itself, so there is nothing to line up: no EmitCount, no EmitDuration, nothing Enabled.")
    guessed, cues = not a.get("cues"), []
    if guessed:
        named = {"hit": [], "muzzle": []}
        for n in parts:
            for k, words in (("muzzle", MUZZLE), ("hit", HIT)):
                if k in target and words.search(n):
                    named[k].append(n)
                    break
        if len(target) == 1:
            k = next(iter(target))
            named[k] = list(parts)
        elif not named["hit"] and named["muzzle"] and len(named["muzzle"]) < len(parts):
            named["hit"] = [n for n in parts if n not in named["muzzle"]]
        elif not named["muzzle"] and named["hit"] and len(named["hit"]) < len(parts):
            named["muzzle"] = [n for n in parts if n not in named["hit"]]
        cues = [{"to": k, "names": v, "peak": False} for k, v in named.items() if v]
        if len(cues) < len(target):
            raise Bad(f"I can't tell from the names which parts belong to the muzzle and which to the hit. Say it in `cues`. There are: {', '.join(list(parts)[:16])}{' ...' if len(parts) > 16 else ''}.")
    else:
        taken: set[str] = set()
        for c in a["cues"]:
            if c["to"] not in target:
                raise Bad(f"A cue points to the {c['to']}, but `{c['to']}` has no time.")
            hits = {n["id"] for n in f_effect.found(nodes, c["match"])}
            hits |= {n["id"] for n in nodes if n["parent"] in hits}
            names = [n for n, p in parts.items() if p["x"].node["id"] in hits and n not in taken]
            if not names:
                raise Bad(f"Nothing that is ever seen matches “{c['match']}”. There are: {', '.join(list(parts)[:16])}{' ...' if len(parts) > 16 else ''}.")
            taken |= set(names)
            cues.append({"to": c["to"], "names": names, "peak": c.get("peak", False)})
    # move[id]: by how many ms each part's delay changes
    frame, move, rows = 1000 / fps, {}, []
    for c in cues:
        want = target[c["to"]]
        lead = min(c["names"], key=lambda n: parts[n]["first"])
        is_ = parts[lead]["first"]
        if c["peak"]:
            drawn = [n for n in c["names"] if parts[n]["x"].kind != "Light"] or c["names"]
            top = int(sum(parts[n]["curve"] for n in drawn).argmax())
            lead, is_ = max(drawn, key=lambda n: parts[n]["curve"][top]), top * STEP * 1000 + starts
        off = is_ - want
        rows.append({"to": c["to"], "wanted_ms": round(want, 1), "is_ms": round(is_, 1), "late_ms": round(off, 1), "late_frames": round(off / frame, 2), "leads": lead, "peak": c["peak"], "parts": c["names"]})
        for n in c["names"]:
            move[n] = -off if abs(off) > a.get("tolerance_milliseconds", frame / 2) else 0.0
    lines = [f"{name_of(a['file'])}: {f_open.count(fx)}, {num(fps)} frames a second ({num(frame, 1)} ms each), the effect starts {num(starts)} ms into the attack."]
    for r in rows:
        x = abs(r["late_ms"])
        word = "on time" if not move[r["parts"][0]] else f"{num(x, 1)} ms ({num(abs(r['late_frames']), 1)} frames) too {'late' if r['late_ms'] > 0 else 'early'}"
        when = f"all of it is biggest at {num(r['is_ms'], 1)} ms, mostly {r['leads']}" if r["peak"] else f"{r['leads']} is first seen at {num(r['is_ms'], 1)} ms"
        lines.append(f"- {r['to'].capitalize()} at {num(r['wanted_ms'], 1)} ms: {word}; {when} ({many(len(r['parts']), 'part')}: {', '.join(r['parts'][:5])}{' ...' if len(r['parts']) > 5 else ''}).")
    if guessed:
        lines.append("Which part belongs to what is guessed from the names" + (" (only one moment given, so all of it)" if len(target) == 1 else "") + "; say it in `cues` if that is wrong.")
    rest = [n for n in parts if n not in move]
    if rest:
        lines.append(f"Belongs to neither and keeps its time: {', '.join(rest[:6])}{f' and {len(rest) - 6} more' if len(rest) > 6 else ''}.")
    if a.get("muzzle", {}).get("place"):
        spot = np.array(a["muzzle"]["place"], dtype=float)
        near = [r for r in rows if r["to"] == "muzzle"]
        for r in near:
            pos = {n: np.array(fx.world.get(parts[n]["x"].node["parent"], {"position": fx.middle})["position"]) - fx.middle for n in r["parts"]}
            gaps = {n: p - spot for n, p in pos.items()}
            far = max(gaps, key=lambda n: np.linalg.norm(gaps[n]))
            g = gaps[far]
            r["place_off"] = {n: [round(float(q), 3) for q in v] for n, v in gaps.items()}
            lines.append(f"- Muzzle place: {far} starts {num(float(np.linalg.norm(g)), 2)} studs away from it ({', '.join(num(float(q), 2) for q in g)}){', the farthest of its parts' if len(gaps) > 1 else ''}. Places are not changed; effect_write can add to an Attachment's Position.")
    # new delays; when one would have to start before the effect does, everything waits longer and the game starts the effect earlier
    old = {n: max(0.0, f_effect.number(p["x"].node, "EmitDelay", 0)) * 1000 for n, p in parts.items()}
    lead_in = max(0.0, -min((old[n] + move.get(n, 0.0) for n in parts), default=0.0))
    if lead_in < 0.5:
        lead_in = 0.0
    changes, loose = [], []
    for n, p in parts.items():
        new = max(0.0, old[n] + move.get(n, 0.0) + lead_in) / 1000
        if abs(new * 1000 - old[n]) < 0.05:
            continue
        x = p["x"]
        if x.kind != "Light" and x.steady and f_effect.number(x.node, "EmitDelay") is None:
            loose.append(n)
            continue
        changes.append((x.node["id"], n, old[n], round(new, 5)))
    if lead_in:
        lines.append(f"It can't start early enough by its delays alone: the game has to start the effect {num(lead_in, 1)} ms earlier ({num(starts - lead_in, 1)} ms into the attack); every other part then waits that much longer.")
    if loose:
        lines.append(f"Always on, so no delay moves them: {', '.join(loose[:6])}.")
    lines += listed([f"- {n}: EmitDelay {num(o, 1)} -> {num(w * 1000, 1)} ms" for _, n, o, w in changes], a.get("detail", False), 10, 800)
    if not changes:
        lines.append("Nothing has to move.")
    elif not a.get("to"):
        lines.append("Nothing is written: give `to` for a file with these delays.")
    data = {"cues": rows, "changes": [{"part": n, "from_ms": round(o, 2), "to_ms": round(w * 1000, 2)} for _, n, o, w in changes], "start_effect_ms": round(starts - lead_in, 1), "guessed": guessed, "always_on": loose}
    if a.get("to"):
        after, by = [dict(n, attributes=dict(n["attributes"])) for n in nodes], {i: w for i, _, _, w in changes}
        for n in after:
            if n["id"] in by:
                n["attributes"]["EmitDelay"] = by[n["id"]]
        more, _ = f_text.written(a, d, kind, nodes, after, notes, out)
        lines += more
    lines.append("Counted from the first moment something is at least a tenth opaque. A Tween_ movement, a script that starts parts later and the time a texture needs to load are not in the file."
                 if any(k.startswith("movements") for k in fx.drawn_not) or not a.get("to") else "Counted from the first moment something is at least a tenth opaque.")
    return {"text": "\n".join(lines), "problems": problems, "data": data}


__all__ = ["effect_align"]
