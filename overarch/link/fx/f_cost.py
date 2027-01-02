"""effect_cost: what an effect asks of a phone. Counted from the simulation; every assumption is named in the answer."""
from __future__ import annotations


import numpy as np

import f_open
import f_sim
from w_base import Bad, many, name_of, num, opened

PHONE = (844, 390)                     # points on the screen of a common phone, held sideways
MB = 1024 * 1024


def effect_cost(a: dict, out) -> dict:
    notes, problems = [], []
    fx = f_open.effect_of(a, notes, problems)
    if not fx.shown():
        raise Bad("Nothing in it ever switches on, so it costs nothing: everything has Enabled off and no EmitCount or EmitDuration above 0 (or VfxOff). A script may start it in the game; to see it here, set those attributes with effect_write.")
    seconds, steady = fx.length(a["milliseconds"] / 1000 if a.get("milliseconds") else None)
    copies, dist, seed = a.get("copies", 1), a.get("distance", 25), a.get("seed", 1)
    times = np.linspace(0, seconds, 121)
    alive = {}
    for phone in (False, True):
        fx.begin(seconds, steady, seed, 1.0, phone)
        alive[phone] = np.array([[0 if (s := e.now(t)) is None else int((s["alpha"] > 0.004).sum()) for e in fx.emitters] or [0] for t in times])
    whole = {k: v.sum(axis=1) for k, v in alive.items()}
    peak = int(whole[True].argmax())
    # fill: drawn at half the phone's size from the front, at the fullest moments; the emitters are as a phone plays them
    w, h = PHONE[0] // 2, PHONE[1] // 2
    cam = f_sim.Camera(np.array(fx.middle), dist, 12, 0, w, h)
    brush = f_sim.Brush(f_sim.Stage(cam, "day", [], None))
    picks = sorted({peak, *(int(i) for i in np.linspace(0, 120, 9)), *(int(i) for i in np.argsort(-whole[True])[:3])})
    fill, best = 0.0, None
    for i in picks:
        layers = brush.frame(fx, times[i])[1]["layers"]
        if layers.sum() / (w * h) >= fill:
            fill, best = float(layers.sum() / (w * h)), (float(times[i]), float(layers.max()), float((layers > 0).mean()), float(layers[layers > 0].mean()) if layers.any() else 0.0)
    at, most, covered, mean = best
    share = []
    for x in [*fx.emitters, *fx.bands]:
        layers = brush.frame(fx, at, only=[x])[1]["layers"]
        share.append((float(layers.sum()) / (w * h), x))
    share.sort(key=lambda s: -s[0])
    files, unknown = {}, []
    for x in fx.items:
        if x.kind == "Light":
            continue
        tex = str(x.node["props"].get("Texture") or x.name)
        got = fx.found.get(x.name)
        if got:
            files.setdefault(got[0], tex)
        elif tex not in unknown:
            unknown.append(tex)
    paths = {name_of(p): p for p in [*(a.get("picture_files") or []), *(c["path"] for c in a.get("textures") or [])]}
    sizes, pixels = [], 0
    for f in files:
        with opened(paths[f]) as im:
            W, H = im.size
        k = min(1.0, 1024 / max(W, H))
        pixels += W * k * H * k
        sizes.append((round(W * k) * round(H * k), f"{f} {W} x {H}{' (counted as 1024)' if k < 1 else ''}"))
    sizes.sort(key=lambda s: -s[0])
    big = pixels + len(unknown) * 1024 * 1024
    lights = [x for x in fx.lamps]
    top = [f"{x.name} {num(100 * s / max(fill, 1e-9))} %" for s, x in share[:5] if s > 0]
    fullest = np.argsort(-alive[False].max(axis=0))[:3]
    lines = [
        f"{fx.nodes[0]['name']}: {f_open.count(fx)}, {num(seconds, 2)} s{' of an effect that never stops' if steady else ''}{f', {copies} at the same time' if copies > 1 else ''}.",
        f"- Particles at the peak: {int(whole[False].max()) * copies} on a computer ({num(float(times[int(whole[False].argmax())]), 2)} s), {int(whole[True].max()) * copies} on a phone. Most: "
        + ", ".join(f"{fx.emitters[i].name} {int(alive[False].max(axis=0)[i])}" for i in fullest if fx.emitters and alive[False].max(axis=0)[i]) + ".",
        f"- Overdraw on a phone from {num(dist)} studs, fullest at {num(at, 2)} s: covers {num(100 * covered)} % of the screen, {num(mean)} layers there on average, {num(most)} at the thickest spot; in all {num(fill * copies, 2)} screens full of see-through pixels per frame"
        + (f" ({copies} copies, none hidden behind another)" if copies > 1 else "") + ".",
        f"- That fill comes from: {', '.join(top)}." if top else "- Nothing of it is big enough to be seen from there.",
        f"- Textures: {many(len(files) + len(unknown), 'picture')}, about {num(pixels * 4 / 3 / MB, 1)} MB compressed or {num(pixels * 4 * 4 / 3 / MB, 1)} MB uncompressed for the {len(files)} found on the disk"
        + (f"; {len(unknown)} not found, so at most {num(big * 4 / 3 / MB, 1)} or {num(big * 16 / 3 / MB, 1)} MB in all if each is 1024 x 1024" if unknown else "") + f". Largest: {', '.join(s for _, s in sizes[:3]) or 'not known'}.",
        f"- Drawn separately: at least {many(sum(x.kind != 'Light' and x.ends() > 0 for x in fx.items) * copies, 'emitter, beam or trail', 'emitters, beams and trails')}"
        + (f"; {many(len(lights) * copies, 'light')}{', ' + str(sum(bool(x.node['props'].get('Shadows')) for x in lights)) + ' with Shadows' if any(x.node['props'].get('Shadows') for x in lights) else ''}" if lights else "") + ".",
    ]
    over = [e.name for e in fx.emitters if e.rate > f_sim.PHONE_CAP]
    if over:
        lines.append(f"- Phones cap these at 100 particles a second, so they look thinner there: {', '.join(over[:6])}{' ...' if len(over) > 6 else ''}.")
    cut = [e.name for e in fx.emitters if getattr(e, "cut", False)]
    if cut:
        lines.append(f"- Counted only up to the preview's limit of particles: {', '.join(cut[:5])}.")
    lines += f_open.told([x for x in notes if "phones get" not in x], a.get("detail", False), 4, 500)
    lines.append(f"Assumed: a {PHONE[0]} x {PHONE[1]} phone screen, field of view 70, seen from the front, every picture's see-through parts counted only where they are not empty (Roblox pays for the whole card, so the real fill is higher), "
                 "1 byte a pixel compressed and 4 uncompressed plus a third for the smaller copies, textures cut to 1024. No frame rate can be told from a file: measure on a real phone.")
    if f_open.missing(fx):
        lines.append(f"{many(len(f_open.missing(fx)), 'part')} without a picture on the disk count as a soft round spot.")
    data = {"seconds": seconds, "steady": steady, "peak": {"computer": int(whole[False].max()) * copies, "phone": int(whole[True].max()) * copies}, "per_emitter": {e.name: int(alive[False].max(axis=0)[i]) for i, e in enumerate(fx.emitters)},
            "overdraw": {"at": round(at, 3), "covered": round(covered, 4), "layers_mean": round(mean, 2), "layers_most": most, "screens": round(fill * copies, 3), "share": {x.name: round(s, 4) for s, x in share}},
            "textures": {"found": list(files), "unknown": unknown, "bytes_compressed": round(pixels * 4 / 3), "bytes_raw": round(pixels * 16 / 3)}, "lights": len(lights), "curve": [int(x) for x in whole[False][::4]], "notes": notes}
    return {"text": "\n".join(x for x in lines if x), "problems": problems, "data": data}


__all__ = ["effect_cost"]
