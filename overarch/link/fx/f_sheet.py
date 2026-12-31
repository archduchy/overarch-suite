"""effect_sheet: an effect from several sides over time, on a ground with a figure, by day, at night and at low graphics."""
from __future__ import annotations

import numpy as np
from PIL import Image

import f_open
import f_sim
from w_base import Bad, DIM, INK, LINE, PAD, Sheet, many, num
from w_clips import Film

WORDS = {"day": "by day", "night": "at night", "low": "low graphics"}
MOST_CARDS = 60_000


def effect_sheet(a: dict, out) -> dict:
    notes, problems = [], []
    fx = f_open.effect_of(a, notes, problems)
    if not fx.shown():
        raise Bad("Nothing in it ever switches on: everything has Enabled off and no EmitCount or EmitDuration above 0 (or VfxOff). A script may start it in the game; to see it here, set those attributes with effect_write.")
    looks, sides = a.get("looks") or ["day"], []
    for s in a.get("sides") or ["front", "around", "side", "above"]:
        yaw, pitch = f_sim.SIDES[s] if isinstance(s, str) else (s["yaw"], s.get("pitch", 10))
        sides.append({"name": s if isinstance(s, str) else f"{num(yaw)}° / {num(pitch)}°", "yaw": yaw, "pitch": pitch})
    if a.get("screenshot"):
        looks = [x for x in looks if x != "night"] or ["day"]
    seconds, steady = fx.length(a["milliseconds"] / 1000 if a.get("milliseconds") else None)
    seed, level = a.get("seed", 1), a.get("quality", 3)
    figures = [f_sim.Boxes(a.get("figure_at") or (0, 0, 0))] if a.get("figure", not a.get("screenshot")) else []
    fx.begin(seconds, steady, seed)
    n = len(a["moments"]) if a.get("moments") else a.get("count", 7)
    times = [m / 1000 for m in a["moments"]] if a.get("moments") else f_sim.moments(fx, seconds, steady, n)
    rows = [(looks[0], s) for s in sides] + [(k, sides[0]) for k in looks[1:]]
    w = max(130, min(300, (1900 - 2 * PAD - 110) // n - 8))
    h = round(w * a.get("shape", 1.0))
    if a.get("camera"):
        c = a["camera"]
        look, dist = np.array(c.get("look_at") or fx.middle, dtype=float), c.get("distance", 20)
        cams = [f_sim.Camera(look, dist, s["pitch"], s["yaw"], w, h) for s in sides]
    else:
        cams, dist, look = f_sim.cameras(fx, np.linspace(0, seconds, 16), sides, w, h, None, a.get("distance"), figures)
    alive = [sum(0 if (s := e.now(t)) is None else len(s["p"]) for e in fx.emitters) for t in times]
    if sum(alive) * len(rows) > MOST_CARDS:
        raise Bad(f"That is too much to draw: about {sum(alive) * len(rows)} particles over all pictures. Take fewer sides or moments, or one part with `only`.")
    s = Sheet(110 + n * (w + 8) - 8 + 2 * PAD, Sheet.TOP + 22 + len(rows) * (h + 10) + 14, a.get("title") or f"{fx.nodes[0]['name']}, from {many(len(sides), 'side')}",
              f"{num(seconds, 2)} s, camera {num(dist)} studs away{', figure 5 studs high' if figures else ''}. A preview, not Roblox itself.")
    for i, t in enumerate(times):
        s.text(PAD + 110 + i * (w + 8), Sheet.TOP, f"{t:.2f} s, {alive[i]} live", 13, DIM, width=w)
    data, quality = [], None
    for r, (look_, side) in enumerate(rows):
        want = (level / 10, True) if look_ == "low" else (1.0, False)
        if want != quality:
            fx.begin(seconds, steady, seed, *want)
            quality = want
        y = Sheet.TOP + 22 + r * (h + 10)
        cam = cams[sides.index(side)]
        stage = f_sim.Stage(cam, look_, figures, a.get("screenshot"))
        brush, cells = f_sim.Brush(stage), []
        for i, t in enumerate(times):
            c, st = brush.frame(fx, t)
            s.put(f_sim.picture(c), PAD + 110 + i * (w + 8), y)
            s.frame(PAD + 110 + i * (w + 8), y, w, h, LINE)
            bare = stage.lit(fx.lamps, t)
            seen = np.abs(np.clip(c, 0, 1) - np.clip(bare, 0, 1)).max(axis=2) > 0.03
            cells.append({"at": round(t, 3), "live": st["live"], "covers": round(100 * float(seen.mean()), 1),
                          "white": round(100 * float((c.min(axis=2) >= 0.985)[seen].mean())) if seen.any() else 0, "layers": round(float(st["layers"][seen].mean()), 1) if seen.any() else 0})
        s.text(PAD, y + h // 2 - 20, side["name"], 15, INK, True, 104)
        s.text(PAD, y + h // 2, f"low ({level} of 10)" if look_ == "low" else WORDS[look_], 13, DIM, width=104)
        data.append({"side": side["name"], "look": look_, "moments": cells})
    out.page(s.done())
    lines = []
    for d in data:
        top = max(d["moments"], key=lambda q: q["covers"])
        lines.append(f"- {d['side']}, {WORDS[d['look']]}: up to {max(q['live'] for q in d['moments'])} particles, covers {num(top['covers'])} % of the view at {num(top['at'], 2)} s, about {num(top['layers'])} layers there"
                     + (f"; {max(q['white'] for q in d['moments'])} % of it is pure white" if max(q["white"] for q in d["moments"]) >= 10 else "") + ".")
    if a.get("video", "none") != "none":
        lines.append(film(a, fx, cams[0], rows[0][0], figures, seconds, steady, seed, out))
    if "low" in looks:
        lines.append(f_open.THIN + ". Bursts (EmitCount) are left whole, because users disagree about those.")
    found = {k: v for k, v in fx.found.items() if v}
    head = f"{fx.nodes[0]['name']}: {f_open.count(fx)}, {num(seconds, 2)} s{' of an effect that never stops' if steady else ''}, {num(dist)} studs away, seed {seed}. {len(found)} of {len(fx.found)} pictures found on the disk."
    never = [x.name for x in fx.items if x not in fx.shown()]
    if never:
        lines.append(f"Never switched on (Enabled off, no EmitCount or EmitDuration): {', '.join(never[:6])}{f' and {len(never) - 6} more' if len(never) > 6 else ''}.")
    text = [head, *lines, *f_open.told(notes, a.get("detail", False), 5, 700), *f_open.cannot(fx, a.get("detail", False))]
    return {"text": "\n".join(text), "problems": problems, "data": {"seconds": seconds, "steady": steady, "distance": dist, "look_at": [round(float(x), 2) for x in look], "rows": data, "pictures": found, "stand_ins": f_open.missing(fx),
                                                                      "notes": notes}}


def film(a, fx, cam, look, figures, seconds, steady, seed, out) -> str:
    fx.begin(seconds, steady, seed, *((a.get("quality", 3) / 10, True) if look == "low" else (1.0, False)))
    w, h, fps = cam.w // 2 * 4, cam.h // 2 * 4, 30
    big = f_sim.Camera(cam.eye, 0, 0, 0, w, h)
    big.eye, big.right, big.up, big.ahead = cam.eye, cam.right, cam.up, cam.ahead
    n = max(2, round(seconds * fps))
    alive = [sum(0 if (s := e.now(t)) is None else len(s["p"]) for e in fx.emitters) for t in np.linspace(0, seconds, 12)]
    if np.mean(alive) * n > MOST_CARDS:
        fps = max(8, int(fps * MOST_CARDS / (np.mean(alive) * n)))
        n = max(2, round(seconds * fps))
    brush = f_sim.Brush(f_sim.Stage(big, look, figures, a.get("screenshot")))
    kind = a["video"]
    f, again = Film(out.path("", kind, False), w, h, fps, kind), max(1, min(4, round(3 / seconds)))
    try:
        frames = [f_sim.picture(brush.frame(fx, m / fps)[0]) for m in range(n)]
        for _ in range(again):
            for x in frames:
                f.add(x)
    finally:
        f.close()
    return f"Film from the first side: {num(seconds, 2)} s at {fps} frames a second{f', {again} times over' if again > 1 else ''}."


__all__ = ["effect_sheet", "Image"]
