#!/usr/bin/env python3
"""pixelextra.py - Easel's request, search and overview features (see pixelmore.py for the files they use).

Server: what a request card can say beyond its text (tries, why a drawing was rejected, priority), what a build wrote
beside its export, files to the clipboard or into exports/, the history of old requests, sizes, one file out of a backup.
Page (CSS and JS below): search, sort, pins, archive, compact cards; the Overview window (waiting on you, activity, the
set, storage); the request helpers; the Stage (animations together or one after another, joins, a background); the command
list (Ctrl+Shift+K), the shortcut list (?), what a card remembers, sound and taskbar signal.

A drawing dropped on a request goes into source/ after the check (drop()). Nothing
else here writes there, and nothing at all to prompts/, layers/ or output/. New files go to exports/, never over another.
"""
import base64
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import time
import zipfile
from pathlib import Path

import pixelmore as pm

VID = (".mp4", ".webm", ".mov")
PIC = (".png", ".webp", ".jpg", ".jpeg", ".gif")
GEMINI = "https://gemini.google.com/app"
BASE = {}


# ---------------------------------------------------------------- at every scan
def setup(root, hub):
    'Before a scan:'
    BASE.setdefault("chars", list(hub.CHARACTERS))
    own = [(c["name"], list(c["folders"])) for c in pm.load(root)["chars"]]
    names = {n for n, _ in own}
    hub.CHARACTERS = own + [c for c in BASE["chars"] if c[0] not in names]


def _why(stem, base):
    """The reason in the name of a rejected drawing: wave-arm-4-p54-sleeve-shifted-left -> "sleeve shifted left"."""
    rest = stem[len(base):].strip("-_")
    rest = re.sub(r"^p\d+-?", "", rest)
    rest = re.sub(r"^\d{8}-\d{6}-?", "", rest)
    return "" if re.fullmatch(r"(alt)?\d*", rest) else rest.replace("-", " ").replace("_", " ")


def requests(root, hub, s, files):
    """{request id: {"prio", "blocks", "retry", "tries": [picture, newest first], "saved": [picture]}}."""
    reqs = [r for g in s["groups"] for r in g["requests"]] + s["fixes"]
    REQS[str(root)] = {r["id"]: r for r in reqs}
    stems = {Path(x["name"]).stem.lower() for r in reqs for x in r["results"]}
    src, by = Path(root) / "source", {}

    def pictures(d):
        """The pictures and videos in d with their stats, by name; one that can't be read is named and left out."""
        out = []
        for e in hub._ls(d):
            p = Path(e.path)
            if p.suffix.lower() in PIC + VID:
                try:
                    if e.is_file():
                        out.append((p, e.stat()))
                except FileNotFoundError:
                    continue
                except OSError as err:
                    hub._left(p, err)
        return out

    def pic(p, st):
        i = hub.fid(p)
        files[i] = p
        return {"id": i, "v": hub._tag(st), "name": p.name, "t": time.strftime("%Y-%m-%d %H:%M", time.localtime(st.st_mtime)), "m": st.st_mtime,
                "video": p.suffix.lower() in VID}
    for p, st in pictures(src / "rejected"):
        low = p.stem.lower()
        own = max((x for x in stems if low == x or low.startswith(x + "-")), key=len, default=None)
        if own:
            by.setdefault(own, []).append(dict(pic(p, st), why=_why(low, own)))
    good = {p.stem.lower(): (p, st) for p, st in pictures(src)}
    text = {}
    for md in (Path(root) / "prompts").glob("*.md"):
        try:
            for sec in hub._sections(md.read_text(encoding="utf-8-sig", errors="replace")):
                body = re.search(r"(?ms)^[ \t]*```[^\r\n`]*\r?\n(.*?)\r?\n[ \t]*```", sec)
                if body:
                    text.setdefault((md.stem, body.group(1)), sec)
        except FileNotFoundError:
            continue
        except OSError as e:
            pm.said(root, f"{md} can't be read: {e!r}")
    out = {}
    for r in reqs:
        sec = text.get((r["id"].rpartition(":")[0], r["prompt"]), "")
        tries = sorted((t for x in r["results"] for t in by.get(Path(x["name"]).stem.lower(), [])), key=lambda t: -t["m"])
        have = [pic(*good[k]) for x in r["results"] if (k := Path(x["name"]).stem.lower()) in good]
        e = {"prio": hub._line(sec, "Priority").strip("` *").lower()[:40], "blocks": hub._line(sec, "Blocks").strip("` ")[:120],
             "retry": (hub._line(sec, "Retry") or hub._line(sec, "Redo line")).strip()[:4000], "tries": tries, "saved": have}
        if any(e.values()):
            out[r["id"]] = e
    return out


# ---------------------------------------------------------------- Gemini's drawings dropped on a request
REQS = {}                                            # root -> {request id: request} of the last scan
COPY = 0.004                                         # share of changed pixels: accepted drawings differ from what they were made from by 0.019 or more
GREEN = 0.35                                         # least green background: accepted cut-outs have 0.62 or more


_CC = {}


def _checker(root):
    """tools/checkcut.py, the project's own check. A project without it does not take drawings."""
    p = Path(root) / "tools" / "checkcut.py"
    if not p.is_file():
        raise ValueError("this project has no tools/checkcut.py, so drawings cannot be checked")
    key = (str(p), p.stat().st_mtime_ns)
    if key in _CC:
        return _CC[key]
    import importlib.util
    spec = importlib.util.spec_from_file_location("checkcut", p)
    m = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(m)
    except ImportError as e:
        raise ValueError(f"the drawing check cannot run: {e}")
    _CC[key] = m
    return m


def _measure(root, hub, r, name, p):
    """(what is wrong, what to note) for one picture. The fourteen cards of all-cutouts.md have their own measures in
    checkcut; every other card gets shape, background and copies. Green in the sheer tee is only a note there.
    Nobody judges the pose here."""
    cc = _checker(root)
    card, _, n = r["id"].rpartition(":")
    if card == "all-cutouts" and n.isdigit() and int(n) in cc.KIND:
        n, sheet = int(n), None
        master, _ = cc.part_mask(cc.rgb(cc.MASTER, (cc.W, cc.H))[0])
        if cc.KIND[n] == "sheet":
            from PIL import Image
            sheet, _ = cc.part_mask(cc.np.asarray(Image.open(cc.SHEET_OF[n]).convert("RGB")).astype(int), False)
        bad, note, _, _ = cc.check_one(n, p, master, sheet)
        return bad, note
    bad, note, np = [], [], cc.np
    a, _ = cc.rgb(p)
    h_, w = a.shape[:2]
    sizes = [x["size"] for x in r["attach"] if x["size"]]
    if sizes and not any(abs(w / h_ - s[0] / s[1]) <= 0.01 for s in sizes):
        bad.append(f"the picture is {w} x {h_}; the attached ones are {' or '.join(sorted({f'{s[0]} x {s[1]}' for s in sizes}))}")
    pm_, _ = cc.part_mask(a)
    if pm_.sum() < pm_.size * 0.0005:
        bad.append("almost nothing but green in the picture")
    if "green" in r["prompt"].lower():
        if 1 - pm_.mean() < GREEN:
            bad.append("no green background")
        rr, g, b = a[..., 0], a[..., 1], a[..., 2]
        inside = int((cc.ndi.binary_erosion(pm_, iterations=3) & (g > rr + 25) & (g > b + 25)).sum())
        if inside > cc.GREEN_INSIDE_MAX:
            note.append(f"{inside} px of green inside the part (normal for the sheer tee)")
    others = [(x["name"], hub.STATE["files"].get(x["id"])) for x in r["attach"] if x["id"]]
    others += [("the drawing already in source/", q) for q in _same_stem(Path(root) / "source", name)]
    for what, q in others:
        if q and Path(q).is_file() and Path(q).suffix.lower() in PIC:
            o, _ = cc.rgb(q)
            if o.shape == a.shape and (np.abs(a - o).max(2) > 48).sum() < COPY * max(1, pm_.sum()):
                bad.append(f"the same picture as {what}")
                break
    return bad, note


def _same_stem(folder, name):
    stem = Path(name).stem.lower()
    return [p for p in (folder.iterdir() if folder.is_dir() else []) if p.is_file() and p.stem.lower() == stem and p.suffix.lower() in PIC]


def drop(root, hub, b):
    'One dropped picture for one result of one request:'
    from PIL import Image
    r = REQS.get(str(root), {}).get(b.get("id"))
    name = b.get("name")
    if not r or name not in [x["name"] for x in r["results"]]:
        raise ValueError("that request is gone or changed: press Refresh")
    ext = Path(name).suffix.lower()
    if ext not in (".png", ".webp", ".jpg", ".jpeg") or re.search(r'[<>:"/\\|?*\x00-\x1f]', name):
        raise ValueError("only pictures can be dropped here")
    try:
        raw = base64.b64decode(b.get("data") or "", validate=True)
        with Image.open(io.BytesIO(raw)) as im:
            kind, size = im.format, im.size
            if kind not in ("PNG", "WEBP", "JPEG") or size[0] * size[1] > 40_000_000:
                raise ValueError
            im.load()
            whole = im.copy()
    except Exception:
        raise ValueError("this file is not a PNG, WebP or JPG picture")
    src = Path(root) / "source"
    if not src.is_dir():
        raise ValueError("this project has no source/ folder")
    tmp = src / f".{Path(name).stem}-{os.getpid()}-{time.time_ns()}.part"      # no picture ending: the hub does not see it
    try:
        if {"PNG": ".png", "WEBP": ".webp", "JPEG": ".jpg"}[kind] == ext.replace(".jpeg", ".jpg"):
            tmp.write_bytes(raw)                     # as Gemini gave it
        elif ext == ".png":
            whole.save(tmp, "PNG")
        elif ext == ".webp":
            whole.save(tmp, "WEBP", lossless=True, exact=True)
        else:
            whole.convert("RGB").save(tmp, "JPEG", quality=95)
        bad, note = _measure(root, hub, r, name, tmp)
        if bad and b.get("force") is not True and b.get("reject") is not True:
            return {"filed": False, "held": True, "bad": bad, "note": note, "name": name}
        ok, stamp = not bad or b.get("force") is True, time.strftime("%Y%m%d-%H%M%S")
        with pm.LOCK(root):
            d = pm.load(root)                        # before any file moves: when the notes can't be read, nothing is filed
            to = src if ok else src / "rejected"
            away, moved = src / "replaced" if ok else to, []
            to.mkdir(exist_ok=True)
            for old in _same_stem(to, name):
                away.mkdir(exist_ok=True)
                q, k = away / f"{old.stem}-{stamp}{old.suffix}", 1
                while q.exists():
                    k += 1
                    q = away / f"{old.stem}-{stamp}-{k}{old.suffix}"
                os.replace(old, q)
                moved.append((old, q))
            os.replace(tmp, to / name)
            os.utime(to / name)
            e = {"t": pm.now(), "card": r["id"].replace(":", " "), "name": name, "ok": ok, "text": "; ".join(bad + note)[:300], "forced": bool(ok and bad),
                 "v": hub._tag((to / name).stat()), **({"pasted": True} if b.get("pasted") is True else {})}
            was = d["drops"]
            d["drops"] = [x for x in d["drops"] if x["name"] != name][-39:] + [e]
            pm.save(root, d)
            pm.remember(root, {"what": f"{name} is out of source/{'' if ok else 'rejected/'} again and kept in source/replaced/" + (", the older one is back" if moved else ""),
                               "drop": {"file": to / name, "v": e["v"], "moved": moved, "was": was, "now": d["drops"]}})
        return {"filed": ok, "bad": bad, "note": note, "name": name, "more": pm.public(root, d)}
    finally:
        tmp.unlink(missing_ok=True)


def drop_undo(root, hub, d, s):
    """Take a dropped or pasted picture back: it goes to source/replaced/, nothing is deleted, and what it pushed away returns."""
    f = s["file"]
    if not f.is_file() or hub._tag(f.stat()) != s["v"] or any(not q.is_file() or (old != f and old.exists()) for old, q in s["moved"]):
        raise ValueError(f"{f.name} was changed since, so nothing was taken back.")
    away = Path(root) / "source" / "replaced"
    away.mkdir(exist_ok=True)
    stamp, k = time.strftime("%Y%m%d-%H%M%S"), 1
    q = away / f"{f.stem}-{stamp}{f.suffix}"
    while q.exists():
        k += 1
        q = away / f"{f.stem}-{stamp}-{k}{f.suffix}"
    os.replace(f, q)
    for old, at in s["moved"]:
        os.replace(at, old)
    if d["drops"] == s["now"]:
        d["drops"] = s["was"]
    else:
        d["drops"] = [x for x in d["drops"] if x["name"] != f.name] + [x for x in s["was"] if x["name"] == f.name]


def cards(root, hub, anims, files):
    """What a build wrote beside an export, short enough for its card."""
    out = {}
    for a in anims:
        p = files.get(a["id"])
        if not p or not {e.name.lower() for e in hub._ls(p.parent)} & {"round.json", "checks.json"}:
            continue
        i = pm.beside(root, p)
        bad = [c for c in i["checks"] if not c["ok"]]
        out[pm.akey(a)] = {"checks": len(i["checks"]), "bad": len(bad), "first": bad[0]["name"] if bad else "", "stale": i["stale"], "changed": i["changed"][:3]}
    return out


# ---------------------------------------------------------------- what the page saves
def sent(root, d, b):
    i, on = str(b.get("id") or "")[:200], bool(b.get("on"))
    if not i:
        raise ValueError("unknown request")
    if on:
        d["sent"][i] = {"h": str(b.get("h") or "")[:40], "t": pm.now()}
    else:
        d["sent"].pop(i, None)


def chain_set(root, d, b):
    name, items = str(b.get("name") or "").strip()[:60], b.get("items")
    if not name or not isinstance(items, list) or not items:
        raise ValueError("a chain needs a name and animations")
    items = [pm.akey(pm._anim(root, k)) for k in items[:30]]
    d["chains"] = [c for c in d["chains"] if c["name"] != name] + [{"name": name, "items": items}]


def chain_del(root, d, b):
    d["chains"] = [c for c in d["chains"] if c["name"] != b.get("name")]


def chars(root, d, b):
    rows = b.get("list")
    if not isinstance(rows, list):
        raise ValueError("a list of characters")
    out = []
    for c in rows[:40]:
        n = str((c or {}).get("name") or "").strip()[:40] if isinstance(c, dict) else ""
        f = [str(x).strip()[:80] for x in c.get("folders") or [] if str(x).strip()][:20] if n else []
        if n and f and n not in [x["name"] for x in out]:
            out.append({"name": n, "folders": f})
    d["chars"] = out


# ---------------------------------------------------------------- what the page asks for
def _file(hub, i):
    with hub.LOCK:
        p = hub.STATE["files"].get(i) if isinstance(i, str) else None
    if not p or not Path(p).is_file():
        raise ValueError("that file is gone: press Refresh")
    return Path(p)


def copy_files(root, hub, b):
    p = _file(hub, b.get("id"))
    hub.copy_files([p])
    return {"name": p.name}


def copy_frame(root, hub, b):
    """One frame on the clipboard as a picture, from the export itself (a canvas would round half-clear pixels)."""
    p = _file(hub, b.get("id"))
    if b.get("v") != hub._tag(p.stat()):
        raise ValueError("this animation was just built again: try once more")
    _, fr = _art(root, hub, b.get("id"))
    im, k = fr[pm._int(b.get("f"), 0, len(fr) - 1)][0], pm._int(b.get("zoom"), 1, 64)
    if im.width * im.height * k * k > 60_000_000:
        raise ValueError("too large to copy: zoom out first")
    im = _zoom(im, k)
    hub.copy_picture(im)
    return {"w": im.width, "h": im.height}


def copy_text(root, hub, b):
    t = str(b.get("text") or "")[:20000]
    if not t:
        raise ValueError("nothing to copy")
    hub.copy_text(t)
    return {"chars": len(t)}


def show(root, hub, b):
    if "exported" in b:
        import pixeldraw
        p = pixeldraw.exported(b["exported"])
    else:
        p = _file(hub, b.get("id")) if b.get("id") else pm.shots(root)
    subprocess.Popen(f'explorer /select,"{p}"' if p.is_file() else f'explorer "{p}"')
    return {"name": p.name}


def gemini(root, hub, b):
    hub.webbrowser.open(GEMINI)                      # this address only; nothing is sent


def frames(p):
    """[(RGBA picture, ms)] of an export."""
    from PIL import Image, ImageSequence
    with Image.open(p) as im:
        return [(f.convert("RGBA").copy(), int(f.info.get("duration") or 83)) for f in ImageSequence.Iterator(im)]


CLIPS = {}                                           # id -> file of the reference clips and backgrounds shown


def _art(root, hub, i):
    """(file, frames at the size they were drawn): most exports are saved larger, always by a whole number."""
    from PIL import Image
    p, fr = _file(hub, i), None
    es = [e for a in pm.LAST.get(str(root)) or [] for r in [a] + (a.get("versions") or []) + (a.get("variants") or []) for e in [r] + (r.get("parts") or [])]
    e = next((e for e in es if e.get("id") == i), None) or next((e for e in es if any(l["id"] == i for l in e.get("links") or [])), None)
    fr = frames(p)
    if not fr:
        raise ValueError("no frames in this file")
    (w, h_), W, H = fr[0][0].size, (e or {}).get("w"), (e or {}).get("h")
    if W and H and (w, h_) != (W, H):
        if w % W or h_ % H or w // W != h_ // H:
            raise ValueError(f"This file is {w} x {h_}, not a whole number of times {W} x {H}.")
        fr = [(f.resize((W, H), Image.NEAREST), t) for f, t in fr]
    return p, fr


def _keep(p, make):
    """Write an export; a failed one leaves no empty file behind."""
    try:
        make()
    except BaseException:
        p.unlink(missing_ok=True)
        raise


def _zoom(im, k):
    from PIL import Image
    return im if k == 1 else im.resize((im.width * k, im.height * k), Image.NEAREST)


def _save_anim(p, fr):
    """Pixels exactly as drawn. A gif gets its own exact palette, at most 255 colours and one clear one."""
    from PIL import Image
    ims, ms = [f for f, _ in fr], [t for _, t in fr]
    if p.suffix == ".webp":
        ims[0].save(p, save_all=True, append_images=ims[1:], duration=ms, loop=0, lossless=True, exact=True)
        return
    try:
        import numpy as np
    except ImportError:
        raise ValueError("a gif needs numpy; webp works without it")
    arr = [np.asarray(i) for i in ims]
    if any(((x[..., 3] != 0) & (x[..., 3] != 255)).any() for x in arr):
        raise ValueError("This export has half-clear pixels, which a gif cannot show. Use webp.")
    code = [np.where(x[..., 3] == 255, (x[..., 0].astype(np.uint32) << 16) | (x[..., 1].astype(np.uint32) << 8) | x[..., 2], 1 << 24) for x in arr]
    cols = np.unique(np.concatenate([np.unique(c) for c in code]))
    cols = cols[cols < 1 << 24]
    if len(cols) > 255:
        raise ValueError("This export has more than 255 colours, too many for a gif. Use webp.")
    pal = [v for c in cols for v in (int(c) >> 16, int(c) >> 8 & 255, int(c) & 255)]
    pal += [0] * (768 - len(pal))
    out = []
    for c in code:
        im = Image.fromarray(np.where(c == 1 << 24, 255, np.searchsorted(cols, c)).astype(np.uint8), "P")
        im.putpalette(pal)
        out.append(im)
    out[0].save(p, save_all=True, append_images=out[1:], duration=ms, loop=0, transparency=255, disposal=2, optimize=False)


def _new(root, stem, *ext):
    return pm.free_name(pm.shots(root), stem, *ext)


def share(root, hub, b):
    """A copy to send to somebody: zoomed by a whole number, webp or gif."""
    k, kind = pm._int(b.get("zoom", 1), 1, 8), b.get("kind")
    if kind not in ("webp", "gif"):
        raise ValueError("webp or gif")
    p, fr = _art(root, hub, b.get("id"))
    if fr[0][0].width * k > 4096 or fr[0][0].height * k > 4096:
        raise ValueError("That would be larger than 4096 pixels. Pick a smaller zoom.")
    out = _new(root, f"{hub._group_name(p.stem)}-{k}x", "." + kind)
    _keep(out, lambda: _save_anim(out, [(_zoom(f, k), t) for f, t in fr]))
    if b.get("copy"):
        hub.copy_files([out])
    return {"file": out.name, "folder": "exports", "bytes": out.stat().st_size}


def clip(root, hub, b):
    """Before and after in one clip: the older round left, this one right, both on the same clock and floor line."""
    from PIL import Image
    k, (_, fa), (c, fc) = pm._int(b.get("zoom", 1), 1, 8), _art(root, hub, b.get("old")), _art(root, hub, b.get("id"))
    at = []
    for fr in (fa, fc):
        t, l = 0, []
        for _, d in fr:
            l.append(t)
            t += d
        at.append((l, t))
    end = max(at[0][1], at[1][1])
    cuts = sorted({t for l, _ in at for t in l} | {end})
    wa, wc, H = fa[0][0].width, fc[0][0].width, max(fa[0][0].height, fc[0][0].height)
    gap = 8
    if (wa + wc + gap) * k > 8192 or H * k > 8192:
        raise ValueError("That would be too large. Pick a smaller zoom.")
    pick = lambda fr, l, t: fr[max(i for i, x in enumerate(l) if x <= t)][0]
    out = []
    for t0, t1 in zip(cuts, cuts[1:]):
        im = Image.new("RGBA", (wa + gap + wc, H), (0, 0, 0, 0))
        l, r = pick(fa, at[0][0], t0), pick(fc, at[1][0], t0)
        im.paste(l, (0, H - l.height))
        im.paste(r, (wa + gap, H - r.height))
        out.append((_zoom(im, k), t1 - t0))
    p = _new(root, f"{hub._group_name(c.stem)}-before-after", ".webp")
    _keep(p, lambda: _save_anim(p, out))
    return {"file": p.name, "folder": "exports", "bytes": p.stat().st_size}


def sheet(root, hub, b):
    """Every frame in one PNG, eight in a row, with a small text file of the sizes and times (for a game engine)."""
    from PIL import Image
    p, fr = _art(root, hub, b.get("id"))
    w, h_ = fr[0][0].size
    cols = min(8, len(fr))
    im = Image.new("RGBA", (cols * w, -(-len(fr) // cols) * h_), (0, 0, 0, 0))
    for i, (f, _) in enumerate(fr):
        im.paste(f, (i % cols * w, i // cols * h_))
    out = _new(root, f"{hub._group_name(p.stem)}-sheet", ".png", ".json")
    _keep(out, lambda: im.save(out))
    out.with_suffix(".json").write_text(json.dumps({"image": out.name, "frame_w": w, "frame_h": h_, "columns": cols, "frames": len(fr),
                                                    "duration_ms": [t for _, t in fr]}, indent=1), encoding="utf-8")
    return {"file": out.name, "folder": "exports", "bytes": out.stat().st_size}


def final(root, hub, b):
    """Copies of every animation whose current round is approved, in one new folder."""
    d, n = pm.load(root), 0
    out = pm.shots(root) / f"final-{time.strftime('%Y%m%d-%H%M%S')}"
    names = []
    for a in pm.LAST.get(str(root)) or []:
        if (d["marks"].get(pm.akey(a), {}).get(a["v"]) or {}).get("mark") != "approved":
            continue
        for l in a["links"]:
            if hub._tag(_file(hub, l["id"]).stat()) != l["v"]:
                raise ValueError(f"{a['name']} has a newer render than the one approved. Press Refresh and look again.")
        to = out / a["where"].replace("/", "-")
        to.mkdir(parents=True, exist_ok=True)
        for l in a["links"]:
            p = _file(hub, l["id"])
            shutil.copy2(p, to / p.name)
            n += 1
        names.append(a["name"])
    if not names:
        raise ValueError("No current render is approved yet. Mark one with A in Review.")
    return {"folder": f"exports/{out.name}", "names": names, "files": n}


def history(root, hub, b):
    out, have = [], hub._stems(Path(root) / "source")
    for md in sorted((Path(root) / "prompts" / "done").glob("*.md"), key=lambda p: -p.stat().st_mtime):
        for sec in hub._sections(md.read_text(encoding="utf-8-sig", errors="replace")):
            head = re.match(r"(\d+)\. ([^\r\n]+)", sec)
            body = re.search(r"(?ms)^[ \t]*```[^\r\n`]*\r?\n(.*?)\r?\n[ \t]*```", sec)
            if head and body:
                sl = hub._line(sec, "Save as")
                names = re.findall(r"`([^`]+)`", sl)
                out.append({"file": md.name, "n": int(head.group(1)), "title": head.group(2).strip()[:200], "names": names, "prompt": body.group(1)[:20000],
                            "saved": bool(names) and all(Path(x).stem.lower() in have for x in names)})
    return {"items": out[:2000]}


def _size(root, d):
    n = b = 0
    missed = lambda e: pm.said(root, f"not counted in the sizes: {e!r}")
    for r, _, fs in os.walk(d, onerror=missed):
        for f in fs:
            try:
                b += os.stat(os.path.join(r, f)).st_size
                n += 1
            except FileNotFoundError:
                pass
            except OSError as e:
                missed(e)
    return n, b


def storage(root, hub, b):
    """How much room each folder takes. Only looks."""
    root, rows = Path(root), []
    for d in sorted(p for p in root.iterdir() if p.is_dir()):
        n, by = _size(root, d)
        rows.append({"name": d.name + "/", "files": n, "bytes": by})
    old = [p for p in (root / "output").rglob("prev*") if p.is_dir() and re.fullmatch(r"prev\d*", p.name)] if (root / "output").is_dir() else []
    o = [_size(root, p) for p in old]
    return {"rows": sorted(rows, key=lambda r: -r["bytes"]), "rounds": {"n": len(old), "bytes": sum(x for _, x in o)}, "free": shutil.disk_usage(root).free}


def _zip(root, name):
    zs = {z.name: z for z in (Path(root) / "backups").rglob("*.zip")}
    if name not in zs:
        raise ValueError("that backup is gone")
    return zs[name]


def backup_list(root, hub, b):
    zs = sorted((Path(root) / "backups").rglob("*.zip"), key=lambda p: -p.stat().st_mtime)
    return {"zips": [{"name": z.name, "bytes": z.stat().st_size} for z in zs[:60]]}


def backup_files(root, hub, b):
    q = str(b.get("q") or "").lower().split()
    with zipfile.ZipFile(_zip(root, b.get("zip"))) as z:
        names = [i for i in z.infolist() if not i.is_dir() and all(w in i.filename.lower() for w in q)]
    return {"files": [{"name": i.filename, "bytes": i.file_size, "date": "%04d-%02d-%02d %02d:%02d" % i.date_time[:5]} for i in names[:200]], "n": len(names)}


def backup_get(root, hub, b):
    """One file out of a backup, as a copy in exports/restored/. The file in the project stays as it is."""
    with zipfile.ZipFile(_zip(root, b.get("zip"))) as z:
        try:
            data = z.read(z.getinfo(str(b.get("name"))))
        except KeyError:
            raise ValueError("that file is not in this backup")
    d = pm.shots(root) / "restored"
    d.mkdir(exist_ok=True)
    f = Path(str(b["name"]).replace("\\", "/"))
    p = pm.free_name(d, f.stem, re.sub(r"[^\w.]", "", f.suffix))
    p.write_bytes(data)
    return {"file": p.name, "folder": "exports/restored"}


def clips(root, hub, b):
    """Reference clips and sheets, and pictures for a background: docs/motion-reference/ and scenes/."""
    out = {"refs": [], "scenes": []}
    for key, d, ext in (("refs", Path(root) / "docs" / "motion-reference", VID + PIC), ("scenes", Path(root) / "scenes", PIC)):
        for p in sorted(d.rglob("*"))[:3000] if d.is_dir() else []:
            if p.is_file() and p.suffix.lower() in ext and len(out[key]) < 300:
                i = hub.fid(p)
                CLIPS[i] = p
                with hub.LOCK:
                    hub.STATE["files"][i] = p
                out[key].append({"id": i, "v": hub._tag(p.stat()), "name": p.relative_to(d).as_posix(), "video": p.suffix.lower() in VID})
    return out


def flash(root, hub, b):
    """The taskbar button blinks until the window is looked at; nothing when it is already in front."""
    import ctypes
    h_, u = hub._CHROME["hwnd"], ctypes.windll.user32
    if not h_ or u.GetForegroundWindow() == h_:
        return {"done": False}

    class F(ctypes.Structure):
        _fields_ = [("size", ctypes.c_uint), ("hwnd", ctypes.c_void_p), ("flags", ctypes.c_uint), ("count", ctypes.c_uint), ("timeout", ctypes.c_uint)]
    u.FlashWindowEx(ctypes.byref(F(ctypes.sizeof(F), h_, 2 | 12, 4, 0)))
    return {"done": True}


CHANGES = {"sent": sent, "chain.set": chain_set, "chain.del": chain_del, "chars": chars}
ASKS = {"copy-file": copy_files, "copy-text": copy_text, "copy-frame": copy_frame, "show": show, "gemini": gemini, "share": share, "clip": clip, "sheet": sheet, "final": final,
        "history": history, "storage": storage, "backup-list": backup_list, "backup-files": backup_files, "backup-get": backup_get, "clips": clips, "flash": flash, "drop": drop}

CSS = r'''
.ctrls input.oafind{width:150px;min-height:31px;box-sizing:border-box;border:0;border-radius:99px;padding:6px 13px;font:13px var(--sans);color:var(--ink);background-color:var(--ctl);box-shadow:var(--ctlsh);min-width:0}
.ctrls input.oafind.on{box-shadow:0 0 0 1.5px var(--blue)}
.ctrls.stay+.titlerow{padding-right:var(--ctlw,560px)}
@media (max-width:1200px){#upd{display:none}}
@media (max-width:960px){#charlab{max-width:92px;overflow:hidden;text-overflow:ellipsis}.top{gap:8px;padding-left:12px;padding-right:12px}.tleft .brand{display:none}}
@media (max-width:900px){#tabs .n{font-size:0;width:6px;height:6px;border-radius:50%;background:var(--mute);display:inline-block;vertical-align:middle;margin-left:5px}#tabs .n:is(.none,:empty),#charlab,#charbtn .chev{display:none}#charbtn.one svg{stroke:var(--blue)}}
@media (max-width:1180px){.ctrls input.oafind{width:104px}.ctrls.stay>.cmp{display:none}.ctrls.stay+.titlerow{padding-right:var(--ctlw,460px)}.ctrls.stay+.titlerow .cmp{display:none}}
#oatodo{background-color:var(--lgf);-webkit-backdrop-filter:var(--lgb);backdrop-filter:var(--lgb);box-shadow:var(--lgsh),var(--lgdrop)}#oatodo:hover{background-color:rgba(255,255,255,.12)}:root.light #oatodo:hover{background-color:rgba(255,255,255,.7)}
@media (prefers-reduced-transparency:reduce){#oatodo{-webkit-backdrop-filter:none!important;backdrop-filter:none!important;background:var(--card)!important}}
#oatodo .n{margin-left:6px;font-variant-numeric:tabular-nums;color:var(--mute)}#oatodo.hot .n{color:var(--ink);font-weight:700}
.compact .anims{gap:10px}.mrow .tag{order:2}.compact .card.anim{padding:10px 12px}.compact .card.anim :is(.tags,.files,.ctl),.compact .card.anim .picks{display:none}.compact .card.anim .chead h3{font-size:14px}.compact .card.anim .mrow{margin:2px 0 6px}
.card.anim.pinned .chead h3::before{content:'';display:inline-block;width:9px;height:9px;margin-right:7px;border-radius:50% 50% 50% 0;rotate:-45deg;background:var(--blue)}
.card.anim.stored{opacity:.62}
.oaplay{position:fixed;left:50%;bottom:18px;translate:-50% 0;z-index:90;display:flex;align-items:center;gap:8px;padding:7px 8px 7px 16px;border-radius:99px;background:linear-gradient(var(--pop),var(--pop)) var(--card);box-shadow:var(--shadow),0 0 0 .5px var(--line);font-size:13px;white-space:nowrap}.oaplay[hidden],#oajudge[hidden]{display:none}
.card.req.xdrop{box-shadow:0 0 0 2px var(--blue)}.xdrows{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;max-height:max(130px,min(56vh,calc(82vh - 250px)));overflow:auto}.oampanel>.chead{flex-wrap:nowrap;align-items:flex-start}.oampanel>.chead h3{min-width:0;overflow-wrap:anywhere}.oampanel>.chead .pbtn{flex:none}.xdrow{display:flex;gap:14px;align-items:flex-start}.xdrow img{width:84px;height:104px;object-fit:contain;flex:none;border-radius:10px;background:var(--fill)}.xdrow>div{flex:1;min-width:0}.xdrow small{display:block;color:var(--mute);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-bottom:6px}.xdrow select.oain{margin-bottom:6px}.xsay{font-size:13px;color:var(--mute);overflow-wrap:anywhere}.xsay.ok b{color:var(--okfg)}.xsay.bad b{color:var(--badfg)}
.xrow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:10px}.xrow:empty{display:none}.xrow .sent{margin:0 6px 0 4px}
.xpics{display:flex;flex-wrap:wrap;gap:10px;margin-top:10px}.xpics figure{margin:0;width:92px;font-size:11.5px;color:var(--mute)}.xpics button{display:block;width:92px;height:112px;padding:0;border:0;border-radius:10px;overflow:hidden;background:var(--soft);cursor:pointer;box-shadow:inset 0 0 0 1px var(--line)}
.xpics button.bad{box-shadow:inset 0 0 0 2px var(--badfg)}.xpics button.ok{box-shadow:inset 0 0 0 2px var(--okfg)}.xpics img,.xpics video{width:100%;height:100%;object-fit:contain;display:block}.xpics figcaption{margin-top:4px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}
.req.here{outline:2px solid var(--blue);outline-offset:3px}
.xbig{display:flex;gap:14px;flex-wrap:wrap;justify-content:center}.xbig figure{margin:0;flex:1 1 260px;max-width:520px;min-width:0;text-align:center;font-size:12.5px;color:var(--mute)}.xbig :is(img,video){max-width:100%;max-height:64vh;border-radius:10px;background:var(--soft)}
:root:not(.light) .ovtab td>a{color:#7f9dff}
input::placeholder,textarea::placeholder{color:var(--mute);opacity:1}
.ovtabs{margin-bottom:14px;width:max-content;max-width:100%}
.ovrow{display:flex;align-items:center;gap:12px;width:100%;box-sizing:border-box;text-align:left;padding:11px 8px;border:0;border-radius:12px;background:none;color:var(--ink);font:500 13.5px var(--sans)}
button.ovrow{cursor:pointer}button.ovrow:hover,button.ovrow:focus-visible{background:var(--soft)}.ovrow.sel:not(#_){background:var(--fill)}.ovrow .t{flex:1;min-width:0;overflow-wrap:anywhere}.ovrow small{display:block;color:var(--mute);font-weight:400;margin-top:1px}.ovrow .d{width:9px;height:9px;border-radius:50%;flex:none;background:var(--tagline)}
.ovrow .d.hot{background:var(--blue)}.ovrow .d.bad{background:var(--badfg)}.ovrow .d.ok{background:var(--okfg)}.ovrow .d.warn{background:var(--warnfg)}.ovrow kbd{margin-left:4px}
.ovtab{width:100%;border-collapse:separate;border-spacing:0;font-size:13.5px}.ovtab th{text-align:left;color:var(--mute);font-size:12px;font-weight:500;padding:13px 16px;white-space:nowrap;background:var(--soft)}.ovtab th:first-child{border-radius:12px 0 0 0}.ovtab th:last-child{border-radius:0 12px 0 0}.ovtab td{padding:12px 16px;border-top:1px solid var(--line);vertical-align:top}.ovtab .r{text-align:right;font-variant-numeric:tabular-nums}.ovtab a{color:var(--link,var(--blue));cursor:pointer}
.ovbar{height:6px;border-radius:9px;background:var(--fill);overflow:hidden;min-width:90px}.ovbar i{display:block;height:100%;background:var(--blue);border-radius:9px}
.oain{width:100%;box-sizing:border-box;min-height:31px;border:0;border-radius:99px;padding:6px 13px;font:13px var(--sans);color:var(--ink);background-color:var(--ctl);box-shadow:var(--ctlsh);margin-bottom:10px}
select.oain{-webkit-appearance:none;appearance:none;height:31px;padding:0 28px 0 13px;cursor:pointer;background-image:var(--ic-updown),var(--lgsheen);background-position:right 9px center,0 0;background-size:14px 14px,100% 100%;background-repeat:no-repeat;text-overflow:ellipsis}select.oain:hover{background-color:var(--ctlh)}
.oalist{max-height:52vh;overflow:auto}
.oakeys{columns:2 300px;column-gap:28px}.oakeys div{break-inside:avoid;display:flex;justify-content:space-between;gap:14px;padding:5px 0;font-size:13px}.oakeys b{display:block;margin:10px 0 2px;break-after:avoid}
#st{position:fixed;inset:0;z-index:120;background:var(--canvas);display:flex;flex-direction:column;gap:10px;padding:10px 16px 12px;color:var(--ink)}#st[hidden]{display:none}#st[hidden].closing{display:flex;pointer-events:none}#st .rvstage{outline:0}[data-tab=set]>.sect:first-child{margin-top:4px}body.chrome #st{top:42px}
#st .rvstage{flex:1}#st .list{display:flex;flex-wrap:wrap;gap:6px;align-items:center}#st canvas.main{cursor:default}
.rvref{position:absolute;left:10px;top:10px;width:min(34%,300px);border-radius:12px;overflow:hidden;background:var(--card);box-shadow:var(--shadow);z-index:2}.rvref :is(img,video){width:100%;display:block}
#rvpick{position:fixed;z-index:310;width:min(430px,calc(100vw - 16px));display:flex;flex-direction:column;box-sizing:border-box;padding:12px 8px 8px 12px;border-radius:13px;background:var(--menu);-webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%);box-shadow:var(--menush);color:var(--ink)}@media (prefers-reduced-transparency:reduce){#rvpick{-webkit-backdrop-filter:none;backdrop-filter:none;background:var(--card)}}
#rvpick .oain{margin:0 4px 0 0;width:auto}#rvpick .oalist{max-height:none;flex:1;min-height:0;overscroll-behavior:contain;padding-right:4px}#rvpick .ovrow{padding:7px 10px;scroll-margin:34px 0 4px}#rvpick .sect{margin:10px 2px 4px}#rvpick .sect.path{text-transform:none;letter-spacing:0}#rvpick .oalist>p{margin:8px 10px}
.pkrow{display:flex;align-items:center;gap:8px;margin:10px 4px 6px 0}.pkrow>.vbtn{margin-left:auto}.pkrow .n{margin-left:6px;color:var(--mute);font-variant-numeric:tabular-nums}
.chrow{display:flex;gap:8px;margin-bottom:8px}.chrow .oain{margin:0}.chrow .oain:first-child{flex:0 0 34%}
'''

JS = r'''
/* ================= pixelextra.py: lists, overview, requests, stage, commands ================= */
const XS={q:'',sort:store.get('sort','new'),compact:store.get('compact','0')==='1',arch:false,picks:[],sound:store.get('sound','0')==='1',flash:store.get('flash','0')==='1'};
const xreq=r=>(MORE.s.req||{})[r.id]||{},xcard=a=>(MORE.s.cards||{})[akey(a)],plural=(n,w)=>`${n} ${w}${n===1?'':'s'}`,words=q=>q.toLowerCase().split(/\s+/).filter(Boolean),hitAll=(t,q)=>{t=t.toLowerCase();return words(q).every(w=>t.includes(w))};
const allReqs=()=>last?reqsOfAll(last).concat(last.fixes||[]):[],buildOf=a=>(MORE.s.builds||[]).find(b=>!b.old&&b.state!=='done'&&(b.anim===a.name||b.anim===akey(a)));MORE.build=buildOf;
/* ---- which cards a view shows, and in what order. Pinned ones first; put away ones only when asked for */
MORE.list=(kind,arr,q)=>{if(q==null)q=XS.q;const pins=MORE.s.pins,away=MORE.s.archive;let x=arr.filter(a=>(XS.arch||!away.includes(akey(a)))&&(!q||hitAll([a.name,a.folder,a.where,a.char].join(' '),q)));
 const rank={name:(a,b)=>a.name.localeCompare(b.name),len:(a,b)=>(b.ms||0)-(a.ms||0),judge:(a,b)=>(markOf(a)?1:0)-(markOf(b)?1:0)}[XS.sort];if(rank)x=x.slice().sort(rank);
 return kind==='anims'?x.filter(a=>pins.includes(akey(a))).concat(x.filter(a=>!pins.includes(akey(a)))):x};
MORE.hit=r=>!XS.q||hitAll([r.title,r.anim,r.id,r.prompt,...r.results.map(x=>x.name)].join(' '),XS.q);
MORE.none=()=>XS.q?`Nothing here matches \u201c${XS.q}\u201d. Esc in the search box shows everything again.`:!XS.arch&&MORE.s.archive.length&&view==='anims'?'Every animation here is put away. View \u203a Show put away brings them back.':'';
const FINDS=[];let findT=0;
function setFind(q){XS.q=q.trim();for(const f of FINDS){if(f.value.trim()!==XS.q)f.value=q;f.classList.toggle('on',!!XS.q)}clearTimeout(findT);findT=setTimeout(()=>{if(last&&!MO)render(last);else if(last)setTimeout(()=>render(last),450)},90)}
function findBox(){const f=h('input',{class:'oafind',type:'search',placeholder:'Search','aria-label':'Search the cards',title:'Search the cards (Ctrl+F or /)'});f.addEventListener('input',()=>setFind(f.value));f.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(f.value)setFind('');else f.blur()}});FINDS.push(f);return f}
const SORTS=[['new','Newest first'],['name','By name'],['len','Longest first'],['judge','Not judged first']];
MORE.order=()=>SORTS.find(x=>x[0]===XS.sort)[1].toLowerCase();
/* the order and the put away ones: one choice, for the menus and for the Review screen's list */
const sortIts=()=>SORTS.map(([k,l])=>({k:'s:'+k,label:l,on:XS.sort===k})),awayIt=()=>({k:'arch',label:'Show put away',on:XS.arch,n:MORE.s.archive.length||null});
function listDo(k){if(k==='arch')XS.arch=!XS.arch;else{XS.sort=k.slice(2);store.set('sort',XS.sort)}relist()}
function viewMenu(btn){popMenu(btn,[...sortIts(),'-',{k:'compact',label:'Small cards',on:XS.compact},awayIt(),'-',{k:'hold',label:allHeld()?'Play all':'Pause all'},{k:'stage',label:'Play together'}],k=>{
 if(k.startsWith('s:')||k==='arch')listDo(k);else if(k==='compact')setCompact(!XS.compact);else if(k==='hold')holdAll();else if(k==='stage')openStage(XS.picks.length?XS.picks:defaultSet())})}
function setCompact(on){const set=()=>{XS.compact=on;store.set('compact',on?'1':'0');document.documentElement.classList.toggle('compact',on);setZp();fitCards()};last?morph(set):set()}
const allHeld=()=>{const p=[...PLAYERS].filter(p=>p.live);return p.length>0&&p.every(p=>pst(p.id).held)};
function holdAll(){const on=!allHeld();for(const p of PLAYERS)if(p.live)hold(p,on);toast(on?'All paused':'All playing',['Shift+Space does the same.'],'ok')}
for(const s of['#v-anims','#v-tests']){const c=$(s+' .ctrls.stay'),b=h('button',{class:'vbtn','aria-haspopup':'menu','aria-expanded':'false',title:'Order, small cards, put away ones, pause all'},h('span',{class:'k'},'View'));b.insertAdjacentHTML('beforeend',CHEV);b.onclick=()=>viewMenu(b);c.prepend(findBox(),b)}
const judgeBtn=h('button',{class:'pbtn pri',id:'oajudge',type:'button',hidden:'',title:'Go through the animations without a mark, one after the other',onclick:()=>reviewQueue()});$('#v-anims .ctrls.stay').prepend(judgeBtn);
/* the title row ends where the buttons beside it begin, however wide they are */
{const see=new ResizeObserver(all=>{for(const{target:c}of all)if(c.offsetWidth)c.nextElementSibling.style.setProperty('--ctlw',c.offsetWidth+14+'px')});for(const c of document.querySelectorAll('.ctrls.stay'))see.observe(c)}
const RC=$('#v-reqs .ctrls');RC.prepend(findBox(),h('button',{class:'pbtn',title:'Show the next drawing to ask for (needed now first)',onclick:()=>nextReq()},'Next request'),h('button',{class:'pbtn',title:'Old requests, from prompts/done/',onclick:()=>histOpen()},'History'));
document.documentElement.classList.toggle('compact',XS.compact);setZp();
/* ---- a card's own menu and signs */
MORE.extra=a=>{const c=xcard(a),b=buildOf(a),out=[],tag=(k,cls,t,title,on)=>out.push({sig:k+t+(title||''),el:h(on?'button':'span',{class:on?'mbtn':'tag '+cls,title:title||null,onclick:on||null},t)});
 if(b)tag('b',b.state==='failed'?'bad':'warn',b.state==='failed'?'build failed':'building\u2026',[b.text,ampm(b.since)].filter(Boolean).join(' \u00b7 '));
 if(c&&c.bad)tag('c','bad',plural(c.bad,'check')+' failed',c.first);else if(c&&c.checks)tag('c','ok','Checks fine',`${plural(c.checks,'check')} of the build, nothing wrong`);
 if(c&&c.stale.length)tag('s','warn','old render','Changed after this render: '+c.stale.join(', '));
 const more=h('button',{class:'mbtn dots','aria-haspopup':'menu','aria-expanded':'false','aria-label':'More for this animation',title:'Approve, reject, share, copy, pin (also with a right click)'},icon('more'));more.onclick=e=>{e.stopPropagation();popMenu(more,cardIts(a),k=>cardAct(k,more.closest('.card.anim')))};out.push({sig:'m'+XS.picks.includes(akey(a)),el:more});return out};
const linkOf=a=>(a.links.find(l=>/\.webp$/i.test(l.name))||a.links.find(l=>/\.gif$/i.test(l.name))||a.links[0]||{}).id;
const saved=r=>r&&toast('Exported',`${r.folder}/${r.file} \u00b7 ${kb(r.bytes)}`,'ok',inFolder);
async function cardDo(x,a,v){const k=akey(a),L=v&&(v.links||[]).length?v:a;if(x==='pin'||x==='away'){const kind=x==='pin'?'pins':'archive',on=!MORE.s[kind].includes(k);if(await tryDo(()=>moreApi('flag',{kind,anim:k,on}),'Not saved'))morph(()=>render(last))}
 else if(x==='pick'){XS.picks=XS.picks.includes(k)?XS.picks.filter(y=>y!==k):XS.picks.concat(k).slice(-12);paintPicks();MORE.paint()}
 else if(x==='copy'){const r=await tryDo(()=>api('/api/more/copy-file',{id:linkOf(L)}),'Not copied');if(r)toast('File on the clipboard',[`${r.name}. Paste it into a chat or a folder.`],'ok')}
 else if(x==='show')tryDo(()=>api('/api/more/show',{id:linkOf(L)}),'Not opened');
 else if(x==='sheet')saved(await tryDo(()=>api('/api/more/sheet',{id:(v||a).id}),'Not exported'));
 else if(x==='clip')saved(await tryDo(()=>api('/api/more/clip',{id:a.id,old:a.versions[0].id,zoom:1}),'Not exported'));
 else if(x==='share')shareAsk(a.name,v||a);else if(x==='draw')drCard(a)}
function shareAsk(name,a){let k=2,kind='webp';const seg=(l,cur,on)=>{const s=h('div',{class:'seg2'},h('i',{class:'lens'}),...l.map(([v,t])=>h('button',{'data-v':v,onclick:()=>{on(v);lens(s,s.querySelector(`[data-v="${v}"]`),true);say()}},t)));requestAnimationFrame(()=>lens(s,s.querySelector(`[data-v="${cur}"]`)));return s},
 p=h('p',{class:'mute'}),say=()=>p.textContent=`${a.w*k} \u00d7 ${a.h*k} pixels, every pixel exactly ${k}\u00d7${k}. Goes to exports/ in the project.`,go=async(b,copy)=>{b.disabled=true;const r=await tryDo(()=>api('/api/more/share',{id:a.id,zoom:k,kind,copy}),'Not exported');b.disabled=false;if(r){m.close();saved(r)}};
 const m=modal([h('div',{class:'xrow',style:'margin:0 0 10px'},seg([1,2,3,4,6,8].map(z=>[z,z+'\u00d7']),k,v=>k=+v),seg([['webp','webp'],['gif','gif']],kind,v=>kind=v)),p,h('div',{class:'oabtns'},h('button',{class:'pbtn',onclick:e=>go(e.currentTarget,true)},'Export and copy'),h('button',{class:'pbtn pri oaprimary',onclick:e=>go(e.currentTarget)},'Export'))],{title:'A copy of '+name+' to share'});say()}
MORE.on.paint.push(()=>{for(const e of document.querySelectorAll('.card.anim')){const k=e._a&&akey(e._a);e.classList.toggle('pinned',MORE.s.pins.includes(k));e.classList.toggle('stored',MORE.s.archive.includes(k))}});
/* ---- the Review screen's list under the animation's name: the same cards as in the menus, in the same order, of the same character, with a search of its own */
let PK=null;
MORE.unpick=focus=>{if(!PK)return;const b=PK.btn;if(focus!=='now')foldInto(PK.root,rectOf(b));if(PK.root._end)PK.root._end();PK.root.remove();PK=null;if($('#pickmenu'))closePick();b.setAttribute('aria-expanded',false);if(focus===true)b.focus({preventScroll:true})};
MORE.pick=btn=>{if(PK){MORE.unpick(true);return}if(!last)return;closePick();closeCharMenu();
 const q=h('input',{class:'oain',type:'search',placeholder:'Search','aria-label':'Search the animations','aria-controls':'rvplist'}),seg=h('div',{class:'seg2'},h('i',{class:'lens'}),...[['anims','Animations'],['tests','Testing']].map(([k,l])=>h('button',{type:'button','data-v':k,onclick:()=>{p.kind=k;p.cur=0;p.paint(true);q.focus()}},l,h('span',{class:'n'})))),
  vb=h('button',{class:'vbtn',type:'button','aria-haspopup':'menu','aria-expanded':'false',title:'Order, put away ones: the same choice as in the menus'},h('span',{class:'k'},'View')),box=h('div',{class:'oalist',id:'rvplist',role:'listbox','aria-label':'Animations'}),
  root=h('div',{id:'rvpick',role:'dialog','aria-label':'Pick an animation'},q,h('div',{class:'pkrow'},seg,vb),box),p=PK={root,btn,box,q,kind:RW.a.test?'tests':'anims',cur:-1,hits:[],paint:null};
 vb.insertAdjacentHTML('beforeend',CHEV);vb.onclick=()=>popMenu(vb,[...sortIts(),'-',awayIt()],listDo);
 const take=a=>{MORE.unpick(true);MORE.choose(a)},mark=()=>p.hits.forEach((x,i)=>{x.el.classList.toggle('sel',i===p.cur);x.el.setAttribute('aria-selected',i===p.cur)}),
  show=()=>{const x=p.hits[p.cur];if(x)x.el.scrollIntoView({block:'nearest'})},
  line=(a,d,s,end)=>{const el=ovRow(d,a.name||a.key,s,()=>take(a),end);el.tabIndex=-1;el.setAttribute('role','option');if(a.where)el.title=`output/${a.where}/`;p.hits.push({a,el});return el},
  card=a=>{const m=markOf(a),b=buildOf(a),n=(a.versions||[]).length+1;return line(a,m?DOTS[m][0]:isNew(a)?'hot':'',[m||(isNew(a)?'new, not judged':'not judged'),plural(n,'round'),ampm(a.date),playable(a)?'':'only a video',MORE.s.archive.includes(akey(a))?'put away':''].filter(Boolean).join(' \u00b7 '),
   a.id===RW.a.id?h('span',{class:'tag'},'open now'):b?h('span',{class:'tag '+(b.state==='failed'?'bad':'warn')},b.state==='failed'?'build failed':'building\u2026'):null)};
 p.paint=glide=>{const Q=q.value.trim(),an=animsOf(last,Q),tg=testsOf(last,Q),nt=tg.reduce((n,g)=>n+g.items.length,0),top=box.scrollTop,was=p.hits[p.cur]&&p.hits[p.cur].a;p.hits=[];
  seg.querySelectorAll('button').forEach(b=>{b.querySelector('.n').textContent=b.dataset.v==='anims'?an.length:nt});lens(seg,seg.querySelector(`[data-v="${p.kind}"]`),glide===true);const out=[];
  if(p.kind==='anims'){out.push(...an.map(card));const ok=t=>!Q||hitAll(t,Q),know=b=>MORE.all.some(a=>a.name===b.anim||akey(a)===b.anim),bs=(MORE.s.builds||[]).filter(b=>!b.old&&b.state!=='done'&&!know(b)&&ok(b.anim)),br=(last.broken||[]).filter(n=>ok(n)&&!MORE.all.some(a=>akey(a)===n));
   if(!an.length&&(Q||!bs.length&&!br.length))out.push(h('p',{class:'mute'},Q?`No animation here matches \u201c${Q}\u201d.`+(nt?` ${plural(nt,'match').replace('matchs','matches')} in Testing.`:''):allAway()?`Every animation${ch?' of '+ch:''} is put away. View \u203a Show put away brings them back.`:ch?`No finished animation of ${ch} yet.`:'No finished animation yet.'));
   if(bs.length||br.length)out.push(h('div',{class:'sect'},'Nothing to show yet'),...bs.map(b=>line(ghost(b.state,b.anim,{text:b.text}),b.state==='failed'?'bad':'warn',b.state==='failed'?'the build failed, no finished round':'being built, no finished round')),...br.map(n=>line(ghost('broken',n,{key:n}),'bad','cannot be read: broken, or still being written')))}
  else{for(const g of tg)out.push(h('div',{class:'sect path'},`output/${g.folder}/`),...g.items.map(card));if(!nt)out.push(h('p',{class:'mute'},Q?`No test matches \u201c${Q}\u201d.`+(an.length?` ${plural(an.length,'match').replace('matchs','matches')} in Animations.`:''):ch?`No test of ${ch}.`:'No tests.'))}
  box.replaceChildren(...out);if(was){const i=p.hits.findIndex(x=>x.a.id===was.id&&x.a.name===was.name);p.cur=i<0?0:i}p.cur=Math.max(0,Math.min(p.cur,p.hits.length-1));mark();box.scrollTop=top};
 q.oninput=()=>{p.cur=0;p.hits=[];p.paint();box.scrollTop=0};
 root.addEventListener('keydown',e=>{const n=p.hits.length,d={ArrowDown:1,ArrowUp:-1,PageDown:8,PageUp:-8}[e.key],use=()=>{e.preventDefault();e.stopPropagation()};if(d){use();if(n){p.cur=Math.abs(d)===1?(p.cur+d+n)%n:clampv(p.cur+d,0,n-1);mark();show()}}
  else if(e.key==='Enter'&&e.target===q){use();if(!e.repeat&&p.hits[p.cur])take(p.hits[p.cur].a)}else if(e.key==='Escape'){use();if(q.value&&e.target===q){q.value='';q.oninput()}else MORE.unpick(true)}
  else if(e.key==='Tab'){use();const f=[q,...seg.querySelectorAll('button'),vb],i=f.indexOf(document.activeElement);f[(i+(e.shiftKey?-1:1)+f.length)%f.length].focus()}});
 document.body.append(root);btn.setAttribute('aria-expanded',true);const r=btn.getBoundingClientRect(),y=Math.round(r.bottom+4);root.style.top=y+'px';root.style.left=Math.max(8,Math.min(Math.round(r.left),innerWidth-8-root.offsetWidth))+'px';root.style.maxHeight=Math.max(220,Math.min(620,innerHeight-y-12))+'px';
 p.paint();p.cur=Math.max(0,p.hits.findIndex(x=>x.a.id===RW.a.id));mark();const x=p.hits[p.cur];if(x)box.scrollTop=x.el.offsetTop-box.offsetTop-box.clientHeight/2;q.focus({preventScroll:true});openOut(root,rectOf(btn))};
MORE.on.paint.push(()=>{if(PK)PK.paint()});addEventListener('resize',()=>MORE.unpick('now'));
addEventListener('mousedown',e=>{if(PK&&!e.target.closest('#rvpick,.rvname,#pickmenu,#charmenu,.charbtn'))MORE.unpick()},true);
/* ---- the overview: waiting on you, activity, the set, storage */
const todoBtn=h('button',{class:'pbtn',id:'oatodo',title:'What needs you, and what happened (W)',onclick:()=>overview('wait')},'Needs you',h('span',{class:'n'},'0'));$('#oagear').before(todoBtn);
function jumpNote(n){const a=MORE.all.find(x=>akey(x)===n.anim);if(!a)return;rvOpen(a,{cur:true});RW.tab='notes';const t=setInterval(()=>{if(!RW.on||RW.a.id!==a.id||RW.ver||RW.msg)return clearInterval(t);if(RW.A){clearInterval(t);const f=frameAt(RW.A,n.ms0+1);rvGo(f);rvHead();rvPane()}},40)}
function goReqs(r){XS.q&&setFind('');if(r.id.startsWith('fix-requests:'))setView('fixes');else{ra='a:'+r.anim;store.set('anim',ra);setView('reqs')}setTimeout(()=>{if(last)render(last);const e=document.querySelector(`.view.on .card.req[data-id="${CSS.escape(r.id)}"]`);if(e){document.querySelectorAll('.req.here').forEach(x=>x.classList.remove('here'));e.classList.add('here');e.scrollIntoView({block:'center',behavior:off()?'auto':'smooth'});setTimeout(()=>e.classList.remove('here'),6000)}},view==='reqs'?30:520)}
const prioOf=r=>/now|high|urgent/.test(xreq(r).prio||'')?0:/optional|low|later/.test(xreq(r).prio||'')?2:1;
function todoReqs(){return allReqs().filter(r=>(!ch||r.char===ch)&&(r.id.startsWith('fix-requests:')?!r.done:!counts(r).all)&&!handed(r))}

function dropOf(r,x){const d=(MORE.s.drops||{})[x.name];return d&&d.ok&&(xreq(r).saved||[]).some(p=>p.name===x.name&&p.v===d.v)?d:null}
function handed(r){return r.results.length>0&&r.results.every(x=>x.state==='saved'||dropOf(r,x))&&r.results.some(x=>dropOf(r,x))}
function waiting(){const out=[],push=(d,t,s,go,btn)=>out.push({d,t,s,go,btn}),as=MORE.all.filter(a=>(!ch||a.char===ch)&&!MORE.s.archive.includes(akey(a)));
 const jl=queueOf().map(k=>MORE.all.find(a=>akey(a)===k)).filter(Boolean),nw=jl.filter(isNew);if(jl.length)push(nw.length?'hot':'warn',`${plural(jl.length,'animation')} to judge`,(nw.length?nw.length+' new \u00b7 ':'')+few([...nw,...jl.filter(a=>!nw.includes(a))].map(a=>a.name)),()=>reviewQueue(),'Judge');
 for(const n of MORE.s.notes)if(n.status==='open'&&n.answer&&as.some(a=>akey(a)===n.anim)){const st=n.answer.state,nm=n.anim.split('/').pop();push(st==='question'?'hot':st==='fixed'?'ok':'warn',st==='question'?`${nm}: a question about ${n.id}`:st==='fixed'?`${nm}: ${n.id} says fixed, look and close it`:`${nm}: ${n.id} was not done`,n.answer.text,()=>jumpNote(n))}
 for(const b of MORE.s.builds)if(!b.old&&b.state==='failed')push('bad',`The build of ${b.anim} failed`,b.text||ampm(b.since),null);
 for(const a of as){const c=xcard(a);if(c&&c.bad&&markOf(a)!=='approved')push('bad',`${a.name}: ${plural(c.bad,'check')} failed`,c.first,()=>{rvOpen(a);RW.tab='checks'})}
 const by=new Map();for(const r of todoReqs()){const k=r.id.startsWith('fix-requests:')?'Fixes':r.anim;by.set(k,(by.get(k)||[]).concat(r))}
 for(const[k,rs]of[...by].sort((x,y)=>Math.min(...x[1].map(prioOf))-Math.min(...y[1].map(prioOf)))){const now=rs.filter(r=>prioOf(r)===0).length,ordered=rs.slice().sort((x,y)=>prioOf(x)-prioOf(y));push(now?'hot':'',k==='Fixes'?`${plural(rs.length,'fix')} to paste in Gemini`.replace('fixs','fixes'):`${k}: ${plural(rs.length,'drawing')} to ask for`,(now?now+' needed now \u00b7 ':'')+few(ordered.map(r=>r.title)),()=>goReqs(ordered[0]))}
 return out}
MORE.on.after.push(()=>paintTodo());MORE.on.paint.push(()=>paintTodo());
function paintTodo(){if(!last)return;const w=waiting();todoBtn.querySelector('.n').textContent=w.length;todoBtn.classList.toggle('hot',w.some(x=>x.d==='hot'));const n=queueOf().length;judgeBtn.hidden=!n;judgeBtn.textContent='Judge '+n;
 for(const q of['#na','#nt','#nr','#nf']){const e=$(q);e.classList.toggle('none',e.textContent==='0')}}
const ovRow=(d,t,s,go,end)=>h(go?'button':'div',{class:'ovrow',onclick:go||null},h('span',{class:'d '+d}),h('span',{class:'t'},t,s?h('small',{},s):null),end||null);
let ovm=null;
function overview(tab){if(ovm)ovm.close();const box=h('div',{}),seg=h('div',{class:'seg2 ovtabs'},h('i',{class:'lens'}),...[['wait','Needs you'],['log','Activity'],['set','The set'],['room','Storage']].map(([k,l])=>h('button',{'data-v':k,onclick:()=>paint(k,true)},l)));
 const m=ovm=modal([seg,box],{title:'Needs you',wide:true});m.done.then(()=>{if(ovm===m)ovm=null});const go=f=>f&&(()=>{m.close();f()});
 const paint=(k,glide)=>{lens(seg,seg.querySelector(`[data-v="${k}"]`),glide);seg.querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.v===k));box.dataset.tab=k;
  if(k==='wait'){const w=waiting(),run=MORE.s.builds.filter(b=>b.state==='building'&&!b.old);box.replaceChildren(...(w.length?w.map(x=>ovRow(x.d,x.t,x.s,go(x.go),x.btn&&h('span',{class:'mbtn on'},x.btn))):[h('p',{class:'mute'},'Nothing needs you now.')]),...run.map(b=>ovRow('warn',`${b.anim} is being built`,[b.text,b.since&&'since '+ampm(b.since)].filter(Boolean).join(' \u00b7 '))))}
  else if(k==='log'){const L=MORE.s.log.slice().reverse(),dot={render:'hot',rejected:'bad',saved:'ok',mark:'ok'};let day='';box.replaceChildren(...(L.length?L.flatMap(e=>{const d=e.t.slice(0,10),a=e.anim&&MORE.all.find(x=>akey(x)===e.anim),r=ovRow(dot[e.k]||'',e.text,null,a?go(()=>rvOpen(a)):null,h('span',{class:'mute'},ampm(e.t.slice(11))));const o=d!==day?[h('div',{class:'sect'},d),r]:[r];day=d;return o}):[h('p',{class:'mute'},'Nothing happened yet. New renders, drawings and marks show up here.')]))}
  else if(k==='set'){const names=(last.chars||[]).filter(c=>!ch||c===ch),out=[];for(const c of names){const as=last.animations.filter(a=>a.char===c),rq=reqsOfAll(last).filter(r=>r.char===c),res=rq.flatMap(r=>r.results),ok=res.filter(x=>x.state==='saved').length;if(!as.length&&!rq.length)continue;
    out.push(h('div',{class:'sect'},c),h('div',{class:'mute',style:'margin:0 0 8px'},[plural(as.length,'animation'),as.length?`${as.filter(a=>markOf(a)==='approved').length} approved`:'',res.length?`${ok} of ${res.length} drawings saved`:'',as.length?(as.reduce((n,a)=>n+(a.ms||0),0)/1000).toFixed(1)+' s in all':''].filter(Boolean).join(' \u00b7 ')));
    if(as.length)out.push(h('table',{class:'ovtab'},h('tr',{},...['Animation','Rounds','Length','Judged','Open notes','Checks'].map((t,i)=>h('th',{class:i===1||i===2||i===4?'r':''},t))),...as.map(a=>{const x=xcard(a);return h('tr',{},h('td',{},h('a',{role:'button',tabindex:0,onclick:go(()=>rvOpen(a))},a.name),h('div',{class:'mute'},ampm(a.date))),h('td',{class:'r'},(a.versions||[]).length+1),h('td',{class:'r'},((a.ms||0)/1000).toFixed(1)+' s'),h('td',{},markOf(a)||'not yet'),h('td',{class:'r'},notesOf(a).length||''),h('td',{},x&&x.checks?x.bad?plural(x.bad,'check')+' failed':x.checks+' ok':'\u2013'))})))}
   out.push(h('div',{class:'oabtns'},h('button',{class:'pbtn',onclick:go(()=>openStage(last.animations.filter(a=>!ch||a.char===ch).map(akey)))},'Play them together'),h('button',{class:'pbtn',onclick:async e=>{const r=await tryDo(()=>api('/api/more/final',{}),'No final set');if(r)toast('Final set copied',`${r.names.join(', ')} \u2192 ${r.folder}`,'ok',inFolder)}},'Copy the approved ones as a final set')));box.replaceChildren(...out)}
  else{box.replaceChildren(h('p',{class:'mute'},'Measuring the folders\u2026'));api('/api/more/storage',{}).then(r=>{if(box.dataset.tab!=='room')return;const mx=Math.max(1,...r.rows.map(x=>x.bytes));box.replaceChildren(h('p',{class:'mute'},`${plural(r.rounds.n,'old round')} in output/ take ${kb(r.rounds.bytes)}. ${kb(r.free)} free on this drive. This only shows sizes; it deletes nothing.`),h('table',{class:'ovtab'},...r.rows.map(x=>h('tr',{},h('td',{},x.name),h('td',{style:'width:45%'},h('div',{class:'ovbar'},h('i',{style:`width:${Math.max(1,x.bytes/mx*100)}%`}))),h('td',{class:'r'},plural(x.files,'file')),h('td',{class:'r'},kb(x.bytes))))))}).catch(e=>box.replaceChildren(h('p',{class:'mute'},e.message)))}};
 requestAnimationFrame(()=>paint(tab||'wait'));m.paint=paint;return m}
/* ---- request cards */
const hashOf=r=>{let x=5381;for(const c of r.prompt+'|'+r.attach.map(a=>a.name).join())x=(x*33^c.charCodeAt(0))>>>0;return x.toString(36)},chatName=r=>{const m=/^\s*NAME THIS SESSION:\s*(.+?)\s*(?:\.\s*That is only|$)/m.exec(r.prompt);return m?m[1]:''};
const copyText=async(t,what)=>{const r=await tryDo(()=>api('/api/more/copy-text',{text:t}),'Not copied');if(r)toast(what,t.length>90?t.slice(0,90)+'\u2026':t,'ok')};
MORE.req=(el,r,box)=>{el._r=r;const was=MORE.s.sent[r.id];if(was)box.checked=true;box.addEventListener('change',()=>tryDo(()=>moreApi('sent',{id:r.id,on:box.checked,h:hashOf(r)}),'Not saved'));
 el.querySelectorAll('.thumb').forEach((f,i)=>{const a=r.attach[i];if(!a||!a.ok)return;f.style.cursor='pointer';f.title='Copy only this image';f.tabIndex=0;f.setAttribute('role','button');const go=async()=>{const x=await tryDo(()=>api('/api/more/copy-file',{id:a.id}),'Not copied');if(x)toast('1 image on the clipboard',[`${x.name}. Click in Gemini and press Ctrl+V.`],'ok')};f.onclick=go;f.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();go()}}});
 el._sent=box.closest('.sent');el.querySelector('.actions').after(h('div',{class:'xrow'}));el.querySelector('.chips').after(h('div',{class:'xpics'}));paintReq(el)};
function paintReq(el){const r=el._r;if(!r)return;const x=xreq(r),s=MORE.s.sent[r.id],D=r.results.map(q=>(MORE.s.drops||{})[q.name]),sig=JSON.stringify([x,s,counts(r).all,D]);if(el.dataset.x===sig)return;el.dataset.x=sig;const row=el.querySelector('.xrow'),t=x.tries||[],cn=chatName(r),tg=el.querySelector('.tags');
 el.querySelectorAll('.xp').forEach(e=>e.remove());const done=r.id.startsWith('fix-requests:')?r.done:counts(r).all;
 if(!done&&handed(r))tg.prepend(h('span',{class:'tag ok xp',title:'Filed in source/ after the check. A build session looks at the drawing itself.'},'dropped in, to be looked at'));
 if(D.some((d,i)=>d&&d.pasted&&dropOf(r,r.results[i])))tg.prepend(h('span',{class:'tag warn xp',title:'It came from the clipboard as a picture. Its pixels may differ from the saved file: drop the file for exact work.'},'pasted, not exact'));
 if(x.prio&&!done)tg.prepend(h('span',{class:'tag xp'+(prioOf(r)===0?' bad':'')},x.prio));
 if(s&&s.h&&s.h!==hashOf(r)&&!done)tg.prepend(h('span',{class:'tag warn xp',title:'Marked as sent '+ampm(s.t)+'. The text or the images are different now.'},'changed since you sent it'));
 const at=row.contains(document.activeElement)?document.activeElement:null;
 row.replaceChildren(...[cn?h('button',{class:'mbtn',title:cn,onclick:()=>copyText(cn,'Chat title on the clipboard')},'Copy chat title'):null,x.retry&&t.length&&!done?h('button',{class:'mbtn',title:x.retry,onclick:()=>copyText(x.retry,'Retry message on the clipboard')},'Copy retry message'):null,
  h('button',{class:'mbtn',title:'gemini.google.com in your browser',onclick:()=>tryDo(()=>api('/api/more/gemini',{}),'Not opened')},'Open Gemini'),el._sent,
  t.length?h('span',{class:'mute'},`try ${t.length+1}`+(t[0].why?` \u00b7 last one rejected: ${t[0].why}`:` \u00b7 last one rejected ${ampm(t[0].t)}`)):null,x.blocks&&!done?h('span',{class:'mute'},'needed for '+x.blocks):null,...(done?[]:D.filter(d=>d&&!d.ok&&d.text&&d.card===r.id.replace(':',' '))).map(d=>h('span',{class:'mute'},`${d.name} was sent back: ${d.text}`))].filter(Boolean));if(at&&at.isConnected)at.focus({preventScroll:true});
 const pic=(p,cls,cap)=>h('figure',{},h('button',{class:cls,title:p.name,onclick:()=>bigPics(r,p,cls)},p.video?h('video',{src:`/f/${p.id}?v=${p.v}`,muted:'',preload:'metadata'}):h('img',{src:`/f/${p.id}?v=${p.v}`,alt:p.name,loading:'lazy'})),h('figcaption',{title:p.name},cap));
 el.querySelector('.xpics').replaceChildren(...(x.saved||[]).slice(0,8).map(p=>pic(p,'ok','saved')),...(done?[]:t.slice(0,3)).map(p=>pic(p,'bad',p.why||'rejected')))}
MORE.on.paint.push(()=>{document.querySelectorAll('.card.req').forEach(paintReq);for(const e of document.querySelectorAll('.todrop'))e.hidden=!MORE.s.check});
/* Gemini's pictures dropped on a request: which is which, then checked and filed one by one */
let dropOn=null;const dropMark=el=>{if(dropOn!==el){if(dropOn)dropOn.classList.remove('xdrop');if(el)el.classList.add('xdrop');dropOn=el}};
const hasFiles=e=>!!e.dataTransfer&&[...e.dataTransfer.types].includes('Files'),reqAt=e=>e.target.closest&&!MODALS.length&&MORE.s&&MORE.s.check?e.target.closest('.card.req'):null;
document.addEventListener('dragover',e=>{if(!hasFiles(e))return;e.preventDefault();const c=reqAt(e);e.dataTransfer.dropEffect=c?'copy':'none';dropMark(c)});
document.addEventListener('dragleave',e=>{if(!e.relatedTarget)dropMark(null)});
document.addEventListener('drop',e=>{if(!hasFiles(e))return;e.preventDefault();const c=reqAt(e);dropMark(null);if(MODALS.length||view==='draw'||!MORE.s||!MORE.s.check)return;
 if(!c)return toast('Drop Gemini\'s pictures on the card they were made for.');dropAsk(c._r,[...e.dataTransfer.files])});
/* Ctrl+V: the picture on the clipboard, onto the card under the pointer (or the one with the focus), the same way as a dropped file.
   A copied file is that file. A copied picture has been through another program and has no name of its own ("image.png"): it is marked. */
document.addEventListener('paste',e=>{const t=e.target,fs=[...(e.clipboardData&&e.clipboardData.files||[])];if(!fs.length||t&&t.matches&&t.matches('textarea,input')||MODALS.length||view==='draw'||$('#pickmenu,#charmenu')||!MORE.s)return;e.preventDefault();
 const c=RW.on?null:document.querySelector('.view.on .card.req:hover')||document.activeElement&&document.activeElement.closest('.card.req');
 if(!c)return toast('No request card under the pointer.',['Put the pointer on the card the picture was made for, then press Ctrl+V.'],'error');
 if(!MORE.s.check)return toast('This project has no check for drawings.',['So no picture can be put on a request here.'],'error');
 if(fs.length>1)return toast(`${fs.length} pictures were copied.`,['Copy one picture, then press Ctrl+V on its card.'],'error');
 dropAsk(c._r,fs,fs[0].name==='image.png')});
const b64=f=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]||'');r.onerror=()=>no(Error('the file could not be read'));r.readAsDataURL(f)});
function dropAsk(r,files,pasted){const pics=files.filter(f=>/^image\/(png|webp|jpeg)$/.test(f.type)),names=r.results.map(x=>x.name).filter(n=>/\.(png|webp|jpe?g)$/i.test(n));
 if(!names.length)return toast('This request does not ask for pictures.','','error');
 if(!pics.length)return toast('Only PNG, WebP and JPG files can go on a card.','','error');
 const stem=n=>n.replace(/\.[^.]+$/,'').toLowerCase(),left=names.filter(n=>{const x=r.results.find(q=>q.name===n);return x.state!=='saved'&&!dropOf(r,x)}),pool=left.length?left:names.slice();
 const rows=pics.map(f=>({f,name:!pasted&&names.find(n=>stem(n)===stem(f.name))||''}));for(const w of rows)if(!w.name)w.name=pool.find(n=>!rows.some(q=>q.name===n))||'';
 const url=rows.map(w=>URL.createObjectURL(w.f)),say=h('p',{class:'mute'}),btn=h('button',{class:'pbtn pri'},'Check and file');let busy=false;
 rows.forEach((w,i)=>{w.sel=h('select',{class:'oain','aria-label':'Which drawing is '+w.f.name},...names.map(n=>h('option',{value:n},n)),h('option',{value:''},'leave out'));w.sel.value=w.name;w.sel.onchange=()=>{w.name=w.sel.value;look()};w.out=h('div',{class:'xsay'});
  w.el=h('div',{class:'xdrow'},h('img',{src:url[i],alt:w.f.name}),h('div',{},h('small',{title:w.f.name},pasted?'Picture from the clipboard':w.f.name),w.sel,w.out))});
 const look=()=>{const go=rows.filter(w=>w.name&&!w.done),twice=go.find(w=>rows.some(q=>q!==w&&q.name===w.name));btn.disabled=busy||!go.length||!!twice;
  say.textContent=twice?`Two pictures are set to ${twice.name}.`:go.some(w=>r.results.some(x=>x.name===w.name&&/saved|redo/.test(x.state)))?'A drawing with that name is there already: it is kept in source/replaced/.':'The check measures shape, background and copies. The pose is looked at later by a build session.';if(pasted)say.append(' ',h('b',{},'Pasted, not exact:'),' another program may have changed its pixels. For exact pixels save it as a file and drop that.')};
 const done=()=>{if(!btn.isConnected)say.textContent=rows.some(w=>w.held)?'Not saved yet: send it back (then the card shows why), or file it all the same.':'Done.'};
 const send=async(w,how)=>{const force=how==='force';w.sel.disabled=true;w.out.className='xsay';w.out.textContent='Checking\u2026';
  try{const j=await api('/api/more/drop',{id:r.id,name:w.name,data:await b64(w.f),force,reject:how==='reject',pasted:!!pasted});if(j.more){MORE.s=j.more;last.more=j.more}w.done=true;w.held=!!j.held;w.out.className='xsay '+(j.filed?'ok':'bad');
   w.out.replaceChildren(h('b',{},j.filed?'Filed in source/':j.held?'Not saved':'Sent back, kept in source/rejected/'),[...(j.filed&&force?[]:j.bad),...j.note].length?': '+[...(j.filed&&force?[]:j.bad),...j.note].join('; '):'');
   if(j.held)w.out.append(h('div',{class:'xrow',style:'margin-top:8px'},...[['reject','Send it back'],['force','File it anyway']].map(([k,t])=>h('button',{class:'mbtn',onclick:()=>send(w,k).then(()=>{done();return refresh(true)})},t))))}
  catch(e){w.sel.disabled=false;w.out.className='xsay bad';w.out.textContent=e.message}};
 btn.onclick=async()=>{busy=true;look();for(const w of rows)if(w.name&&!w.done)await send(w);busy=false;look();if(rows.every(w=>w.done||!w.name)){btn.remove();done()}await refresh(true)};
 look();const m=modal([h('div',{class:'xdrows'},rows.map(w=>w.el)),say,h('div',{class:'oabtns'},btn)],{title:`${r.n}. ${r.title}`});m.done.then(()=>url.forEach(u=>URL.revokeObjectURL(u)));btn.focus()}
function bigPics(r,p,cls){const f=(q,cap)=>h('figure',{},q.video?h('video',{src:`/f/${q.id}?v=${q.v}`,controls:'',loop:'',autoplay:'',muted:''}):h('img',{src:`/f/${q.id}?v=${q.v}`,alt:q.name}),h('figcaption',{},cap));
 modal(h('div',{class:'xbig'},f(p,(cls==='ok'?'Saved: ':'Rejected: ')+p.name+(p.why?` (${p.why})`:'')+' \u00b7 '+ampm(p.t)),...r.attach.filter(a=>a.ok).slice(-1).map(a=>f(a,'Attached to the request: '+a.name))),{title:`${r.n}. ${r.title}`,wide:true})}
let lastNext='';
function nextReq(){let L=todoReqs().filter(r=>!MORE.s.sent[r.id]||(xreq(r).tries||[]).some(t=>t.t>=MORE.s.sent[r.id].t));if(!L.length)L=todoReqs();if(!L.length)return toast('Nothing to ask for. Every request has its drawings.','','ok');L=L.map((r,i)=>[r,i]).sort((x,y)=>prioOf(x[0])-prioOf(y[0])||x[1]-y[1]).map(x=>x[0]);const i=L.findIndex(r=>r.id===lastNext),r=L[(i+1)%L.length];lastNext=r.id;goReqs(r)}
MORE.on.after.push(s=>{const R=reqTabs(s).cur;if(R&&R.t){const res=[...R.t.files.values()].flat().flatMap(r=>r.results);if(res.length)$('#rcmp').textContent+=` \u00b7 ${R.t.name}: ${res.filter(x=>x.state==='saved').length} of ${res.length} drawings saved`}});
async function histOpen(){const r=await tryDo(()=>api('/api/more/history',{}),'History not read');if(!r)return;const q=h('input',{class:'oain',type:'search',placeholder:'Search title, file name or prompt','aria-label':'Search old requests'}),box=h('div',{class:'oalist'}),paint=()=>{const L=r.items.filter(x=>hitAll([x.title,x.file,x.names.join(' '),x.prompt].join(' '),q.value));box.replaceChildren(h('p',{class:'mute'},`${plural(L.length,'old request')}`),...L.slice(0,120).map(x=>h('details',{class:'fold'},h('summary',{},`${x.title} \u00b7 ${x.names.join(', ')||x.file}`),h('div',{class:'mute'},`prompts/done/${x.file} \u00b7 request ${x.n}`+(x.saved?' \u00b7 its drawings are in source/':'')),h('button',{class:'mbtn',style:'margin:6px 0',onclick:()=>copyText(x.prompt,'Old prompt on the clipboard')},'Copy prompt'),h('pre',{},x.prompt))))};q.oninput=paint;paint();modal([q,box],{title:'Old requests',wide:true});q.focus()}
/* ---- the command list and the shortcut list */
function commands(){const go=v=>()=>setView(v),L=[['Needs you','what to judge, to answer or to ask for',()=>overview('wait')],['Activity','what happened',()=>overview('log')],['The set','every animation in one table',()=>overview('set')],['Storage','folder sizes',()=>overview('room')],['Review','any animation, large',()=>rvEnter()],['Judge '+(queueOf().length||''),'the animations without a mark',()=>reviewQueue()],['Next request','the next drawing to ask for',nextReq],['Old requests','prompts/done',histOpen],['Pause or play all','Shift+Space',holdAll],['Small cards','on or off',()=>setCompact(!XS.compact)],['Play together','the stage',()=>openStage(XS.picks.length?XS.picks:defaultSet())],['Play one after another','chains and joins',()=>openStage(XS.picks.length?XS.picks:defaultSet(),'chain')],['Get one file from a backup','a copy in exports/restored',backupAsk],['Open the exports folder','',()=>tryDo(()=>api('/api/more/show',{}))],['Take back the last mark or note','Ctrl+Z',undoLast],['Keyboard shortcuts','?',keysHelp],['Animations','view',go('anims')],['Testing','view',go('tests')],['Gemini requests','view',go('reqs')],['Fixes','view',go('fixes')],['Draw','view',go('draw')],['New drawing','Ctrl+N',drNew],['Settings','view',go('set')],['Refresh','F5',()=>refresh(false)]].map(([t,s,f])=>({t,s,f}));
 for(const a of MORE.all)L.push({t:a.name,s:'review \u00b7 output/'+a.where,f:()=>rvOpen(a)});for(const r of allReqs())L.push({t:`${r.n}. ${r.title}`,s:'request \u00b7 '+r.anim,f:()=>goReqs(r)});return L}
function palette(){if(MODALS.length)return;const L=commands(),q=h('input',{class:'oain',type:'search',placeholder:'Type what you want: an animation, a request, a command','aria-label':'Command'}),box=h('div',{class:'oalist',role:'listbox'});let cur=0,hits=[];
 const paint=()=>{hits=L.filter(x=>hitAll(x.t+' '+x.s,q.value));const w=q.value.toLowerCase().trim();if(w)hits.sort((x,y)=>(y.t.toLowerCase().startsWith(w)?1:0)-(x.t.toLowerCase().startsWith(w)?1:0));hits=hits.slice(0,40);cur=Math.min(cur,Math.max(0,hits.length-1));box.replaceChildren(...(hits.length?hits.map((x,i)=>{const e=ovRow('',x.t,x.s,()=>{m.close();drFree(x.f)});e.classList.toggle('sel',i===cur);e.setAttribute('role','option');return e}):[h('p',{class:'mute'},'Nothing with that name.')]))};
 q.oninput=()=>{cur=0;paint()};q.onkeydown=e=>{const d=e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0;if(d&&hits.length){e.preventDefault();cur=(cur+d+hits.length)%hits.length;paint();box.children[cur].scrollIntoView({block:'nearest'})}else if(e.key==='Enter'&&hits[cur]){e.preventDefault();e.stopPropagation();const f=hits[cur].f;m.close();drFree(f)}};
 const m=modal([q,box],{title:'Go to or do'});paint();q.focus();return m}
const KEYS=[['Everywhere'],['Ctrl+Shift+K','Go to or do anything'],['?','This list'],['Right click, Shift+F10','In a text field: cut, copy, paste'],['Ctrl+F or /','Search the cards'],['W','Needs you'],['Ctrl+Z','Take back the last mark, closed or deleted note, or picture put on a request'],['Ctrl+V','Put the copied picture on the request card under the pointer'],['Alt+1 to 4','The four views'],['Alt+5','Review, where you were last'],['Alt+6','Draw'],['Ctrl+N','New drawing'],['Ctrl+,','Settings'],['F5','Refresh'],['Shift+Space','Pause or play all'],['On a card (mouse over it, or focused)'],['Space','Pause or play'],['\u2190 \u2192 or , .','One frame back or on (hold to go on)'],['1 2 3 4','Speed 0.25, 0.5, 1, 2'],['Enter','Open Review'],['Right click, Shift+F10','Menu'],['Ctrl+click, Shift+click','Choose several cards, then one mark for all'],['Review'],['Space, \u2190 \u2192, comma, full stop, 1 to 4','The same as on a card'],['Shift+\u2190 \u2192','Five frames'],['Home, End','First and last frame'],['I, O, L','Range from here, to here, whole loop'],['P','Play once and hold the last frame'],['D','Forwards, backwards, there and back'],['N, X','New note, draw a box'],['\u2191 \u2193','Note before and after, when the notes are open'],['A, R','Approve, reject (twice when you are only looking)'],['[ ], Page Up, Page Down','Animation before and after'],['/','Pick an animation'],['C, hold B','Compare mode, show the other round'],['+ \u2212 0','Zoom, fit'],['Shift and drag','Measure in art pixels'],['Drag from the left or top edge','A line that stays; a double click takes it away'],['K M S G F','Onion skin, mirror, silhouette, grid, frame row'],['Ctrl+C','Copy the frame, every pixel exact'],['Ctrl+Shift+C','Copy it as large as on screen'],['Esc','Close']];
function keysHelp(){if(MODALS.length)return;const row=k=>k.length===1?h('b',{},k[0]):h('div',{},h('span',{},k[1]),h('kbd',{},k[0])),draw=()=>[['Draw'],...DR.keys].map(row),box=h('div',{class:'oakeys'},...(drOn()?draw():[]),...KEYS.map(row));
 modal(box,{title:'Keyboard shortcuts',wide:true});if(!drOn())drLoad().then(()=>box.append(...draw()),e=>oaNote('the keys of Draw',e))}
addEventListener('keydown',e=>{if(e.defaultPrevented)return;const t=e.target,typing=t&&t.matches&&t.matches('textarea,input:not([type=checkbox]),select'),k=e.key.toLowerCase(),c=e.ctrlKey||e.metaKey;if(c&&e.shiftKey&&!e.altKey&&k==='k'){e.preventDefault();palette();return}
 if(c&&!e.shiftKey&&!e.altKey&&k===','&&!MODALS.length){e.preventDefault();MORE.leave();setView('set');return}
 if(MODALS.length||typing||e.altKey)return;if(e.key==='?'){e.preventDefault();keysHelp();return}if(drOn())return;if(SG.on){stageKey(e,k);return}if(RW.on)return;
 if(c&&!e.shiftKey&&k==='f'||!c&&k==='/'){const f=document.querySelector('.view.on .oafind');if(f){e.preventDefault();f.focus();f.select()}}
 else if(k===' '&&e.shiftKey&&!c){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)holdAll()}else if(k==='w'&&!c&&!e.shiftKey){e.preventDefault();overview('wait')}},true);
/* ---- what a card remembers: the version, part and speed picked on it, also after a restart */
function keepCards(){const o={};for(const a of MORE.all){const c=CHOICE.get(a.id),p=PST.get(a.id),e={};if(c&&Object.values(c).some(Boolean))e.c=c;if(p&&p.sp!==1)e.sp=p.sp;if(p&&p.held)e.h=1;if(Object.keys(e).length)o[akey(a)]=e}const s=JSON.stringify(o);if(s!==store.get('cards','{}'))store.set('cards',s)}
let kept=false;MORE.on.before.push(()=>{if(kept)return;kept=true;let o={};try{o=JSON.parse(store.get('cards','{}'))}catch(e){oaNote('what the cards remember',e)}for(const a of MORE.all){const e=o[akey(a)];if(!e)continue;if(e.c){const vs=(a.versions||[]).map(v=>v.key);if(!e.c.ver||vs.includes(e.c.ver))CHOICE.set(a.id,e.c)}if(e.sp&&[.25,.5,1,2].includes(e.sp))pst(a.id).sp=e.sp;if(e.h)pst(a.id).held=true}});
let keepT=0;for(const ev of['click','keyup'])addEventListener(ev,()=>{clearTimeout(keepT);keepT=setTimeout(()=>{if(kept)keepCards()},400)});for(const ev of['pagehide','easel-leave'])addEventListener(ev,()=>{if(kept)keepCards()});   /* easel-leave: the app's window is closing */

let AC=null,heard=null;
function chime(){try{AC=AC||new AudioContext();AC.resume();[[660,0],[880,.11]].forEach(([f,t])=>{const o=AC.createOscillator(),g=AC.createGain(),at=AC.currentTime+t;o.type='sine';o.frequency.value=f;g.gain.setValueAtTime(0,at);g.gain.linearRampToValueAtTime(.05,at+.02);g.gain.exponentialRampToValueAtTime(.0001,at+.35);o.connect(g).connect(AC.destination);o.start(at);o.stop(at+.4)})}catch(e){oaNote('the sound',e)}}
MORE.on.after.push(()=>{const now=MORE.s.log.filter(e=>['render','saved','rejected'].includes(e.k)).map(e=>e.t+e.text),n=heard?now.filter(x=>!heard.has(x)).length:0;heard=new Set(now);if(!n)return;MORE.arrived=(MORE.arrived||0)+1;if(XS.sound)chime();if(XS.flash)api('/api/more/flash',{}).catch(e=>oaNote('the blinking taskbar button',e))});
/* ---- the stage: several animations on one floor line, together or one after another */
const SG={on:false,mode:'mix',M:[],keys:[],z:0,play:true,sp:1,t:0,last:0,scene:null,scn:store.get('scene',''),i:0,joins:[],rnd:false,raf:0};let SE=null;MORE.keep=new Set();
const defaultSet=()=>{const a=(last?last.animations:[]).filter(a=>(!ch||a.char===ch)&&playable(a)&&!MORE.s.archive.includes(akey(a)));return a.slice(0,4).map(akey)};
const pickBar=h('div',{class:'oaplay',hidden:''});document.body.append(pickBar);
function paintPicks(){const n=XS.picks.length;pickBar.hidden=!n;if(n)pickBar.replaceChildren(h('span',{},`${n} picked`),h('button',{class:'pbtn pri',onclick:()=>openStage(XS.picks)},'Play together'),h('button',{class:'mbtn',onclick:()=>openStage(XS.picks,'chain')},'One after another'),h('button',{class:'mbtn',onclick:()=>{XS.picks=[];paintPicks();MORE.paint()}},'Clear'))}
function stageBuild(){if(SE)return;SE={cv:h('canvas',{class:'main'}),list:h('div',{class:'list'}),hint:h('div',{class:'hint'}),st:null};const b=(k,t,title)=>h('button',{class:'mbtn','data-st':k,title},t),scn=h('button',{class:'vbtn','data-st':'scene','aria-haspopup':'menu','aria-expanded':'false'},'Background',icon('updown')),ch_=h('button',{class:'vbtn','data-st':'chains','aria-haspopup':'menu','aria-expanded':'false'},'Chains',icon('updown'));
 SE.st=h('div',{class:'rvstage'},SE.cv,SE.hint);SE.root=h('div',{id:'st',role:'dialog','aria-label':'Stage',hidden:''},h('div',{class:'rvtop'},h('h2',{},'Stage'),h('div',{class:'seg2',id:'stmode'},h('i',{class:'lens'}),h('button',{'data-m':'mix'},'Together'),h('button',{'data-m':'chain'},'One after another')),h('span',{class:'sp'}),b('zout',icon('minus'),'Smaller (-)'),b('fit','Fit','Fit (0)'),b('zin',icon('plus'),'Larger (+)'),scn,ch_,b('rnd','Shuffle','Idle in between, the others in a random order'),b('play','Pause','Space'),h('button',{class:'pbtn','data-st':'close'},'Close')),SE.st,SE.list);
 document.body.append(SE.root);
 let grab=null;SE.st.addEventListener('pointerdown',e=>{if(e.button||!SE.st.style.cursor)return;grab=[e.clientX,e.clientY,SG.px||0,SG.py||0];SE.st.setPointerCapture(e.pointerId)});SE.st.addEventListener('pointermove',e=>{if(!grab)return;const d=dpr();SG.px=Math.round(grab[2]+(e.clientX-grab[0])*d);SG.py=Math.round(grab[3]+(e.clientY-grab[1])*d);stageDraw()});for(const t of['pointerup','pointercancel'])SE.st.addEventListener(t,()=>{grab=null});
 SE.root.addEventListener('click',e=>{const m=e.target.closest('[data-m]'),x=e.target.closest('[data-st]');if(m){SG.mode=m.dataset.m;stageLay();stageHead(true)}else if(x)stageDo(x.dataset.st,x)});new ResizeObserver(()=>{if(SG.on){toastAt(SE.root,SE.st);stageFit()}}).observe(SE.st)}
function stageDo(k,b){if(k==='close')stageClose(true);else if(k==='play'){SG.play=!SG.play;SG.last=0;stageHead();stageKick()}else if(k==='zin'||k==='zout'){SG.z=Math.max(1,Math.min(16,SG.z+(k==='zin'?1:-1)));SG.auto=false;stageKick()}else if(k==='fit'){SG.auto=true;stageFit()}else if(k==='rnd'){SG.rnd=!SG.rnd;SG.mode='chain';stageLay();stageHead(true)}
 else if(k==='scene')api('/api/more/clips',{}).catch(e=>{toast('The backgrounds could not be read',e.message,'error');return{scenes:[]}}).then(r=>{SG.scenes=r.scenes;popMenu(b,[...BGS.map(([k,l])=>({k:'c:'+k,label:l,on:SG.scn==='c:'+k||!SG.scn&&k==='theme'})),...(r.scenes.length?['-',...r.scenes.slice(0,14).map(s=>({k:'p:'+s.name,label:s.name,on:SG.scn==='p:'+s.name}))]:[])],k=>setScene(k))})
 else if(k==='chains'){const c=MORE.s.chains;popMenu(b,[{k:'+',label:'Save this order\u2026'},...(c.length?['-',...c.map(x=>({k:'o:'+x.name,label:x.name,n:x.items.length})),'-',...c.map(x=>({k:'d:'+x.name,label:'Forget '+x.name}))]:[])],async k=>{if(k==='+'){const i=h('input',{class:'oain',placeholder:'A name for this chain','aria-label':'Name'}),go=async()=>{if(await tryDo(()=>moreApi('chain.set',{name:i.value,items:SG.keys}),'Not saved')){m.close();toast('Chain saved',i.value,'ok')}},m=modal([i,h('div',{class:'oabtns'},h('button',{class:'pbtn pri',onclick:go},'Save'))],{title:'Save this chain'});i.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();go()}};i.focus()}else if(k[0]==='o')openStage(c.find(x=>x.name===k.slice(2)).items,'chain');else if(await confirm_(`Forget the chain ${k.slice(2)}? It can't be brought back. Its animations stay.`,{ok:'Forget',danger:true})&&await tryDo(()=>moreApi('chain.del',{name:k.slice(2)}),'Not removed'))toast('Chain forgotten',k.slice(2),'ok')})}}
async function setScene(k){SG.scn=k;store.set('scene',k);SG.scene=null;if(k.startsWith('p:')){const s=(SG.scenes||[]).find(x=>x.name===k.slice(2));if(s){const i=new Image();i.src=`/f/${s.id}?v=${s.v}`;try{await i.decode();SG.scene=i}catch(e){toast('This background could not be shown',s.name,'error')}}}stageKick()}
/* it grows out of the button that opened it and squeezes back into it; the bar of picks is made anew on closing, so there its button is known by its place */
async function openStage(keys,mode){const was=SG.on,from=document.activeElement,src=from&&from.tagName==='BUTTON'?rectOf(from):null;keys=keys.filter(k=>MORE.all.some(a=>akey(a)===k&&playable(a))).slice(0,12);if(!keys.length)return toast('Nothing to play. Pick animations with the \u22ef menu on their cards.','','error');MORE.leave();stageBuild();closePick();const tok=SG.tok=(SG.tok||0)+1;Object.assign(SG,{on:true,keys,mode:mode||'mix',M:[],t:0,last:0,play:true,i:0,rnd:false,auto:true});MORE.quiet=true;for(const v of document.querySelectorAll('.card video'))v.pause();MORE.keep.clear();if(!was){SG.from=from;SG.nth=[...pickBar.children].indexOf(from)}if(SE.root._fold)SE.root._fold();SE.root.hidden=false;pickBar.hidden=true;stageHead();SE.hint.textContent='Loading\u2026';SE.st.tabIndex=-1;SE.st.focus({preventScroll:true});if(!was)openOut(SE.root,src);
 const got=[];for(const k of keys){const a=MORE.all.find(x=>akey(x)===k);try{const M=await loadMedia(shownOf(a).ver?a:a);if(SG.tok!==tok)return;MORE.keep.add(M);got.push({a,M})}catch(e){toast(a.name+' left out',e.message,'error')}}if(SG.tok!==tok||!SG.on)return;SG.M=got;SG.keys=got.map(x=>akey(x.a));if(SG.scn.startsWith('p:')&&!SG.scene){const r=await api('/api/more/clips',{}).catch(e=>{toast('The backgrounds could not be read',e.message,'error');return{scenes:[]}});SG.scenes=r.scenes;await setScene(SG.scn)}stageLay();stageFit();stageHead()}
/* the order they play in, and how well one runs into the next */
function stageLay(){const n=SG.M.length;SG.t=0;SG.i=0;let o=SG.M.map((_,i)=>i);if(SG.rnd&&n>1){const idle=Math.max(0,SG.M.findIndex(x=>/idle/i.test(x.a.name))),rest=o.filter(i=>i!==idle);for(let i=rest.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[rest[i],rest[j]]=[rest[j],rest[i]]}o=rest.flatMap(i=>[idle,i])}SG.order=o;
 SG.joins=SG.mode==='chain'?o.map((x,i)=>{const A=SG.M[x].M,B=SG.M[o[(i+1)%o.length]].M,W=Math.max(A.w,B.w),H=Math.max(A.h,B.h),last_=differ(pixels(A,A.n-1,W,H),pixels(B,0,W,H),W).n;let mv=0;if(A.n>1)mv=differ(pixels(A,A.n-2,W,H),pixels(A,A.n-1,W,H),W).n;if(B.n>1)mv=Math.max(mv,differ(pixels(B,0,W,H),pixels(B,1,W,H),W).n);return{n:last_,step:mv,jump:last_>Math.max(40,mv*2.5)}}):[];stageList();stageKick()}
function stageList(){const seq=SG.mode==='chain'?SG.order:SG.M.map((_,i)=>i),out=[];seq.forEach((x,i)=>{const e=SG.M[x];if(!e)return;out.push(h('span',{class:'tag','data-i':i},`${e.a.name} \u00b7 ${(e.M.total/1000).toFixed(1)} s`+(SG.mode==='mix'?` \u00b7 ${e.a.w}\u00d7${e.a.h}`:'')));const j=SG.joins[i];if(SG.mode==='chain'&&j)out.push(h('span',{class:'tag '+(j.jump?'bad':'ok'),title:`${j.n} pixels change here; the largest step beside it is ${j.step}`},j.n===0?'same frame':j.jump?`jumps, ${j.n} px`:`runs on, ${j.n} px`))});SE.list.replaceChildren(...out)}
function stageHead(glide){const s=SE.root.querySelector('#stmode');s.querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.m===SG.mode));lens(s,s.querySelector(`[data-m="${SG.mode}"]`),glide);SE.root.querySelector('[data-st="play"]').textContent=SG.play?'Pause':'Play';SE.root.querySelector('[data-st="rnd"]').classList.toggle('on',SG.rnd)}
/* side by side, in as many rows as the width asks for: {rows, w, h} at this zoom */
function stageRows(z){if(SG.mode!=='mix'){const M=SG.M[(SG.order||[0])[SG.i]||0].M,all=SG.M.map(e=>e.M);return{rows:[[M]],w:Math.max(...all.map(m=>m.w))*z,h:Math.max(...all.map(m=>m.h))*z}}
 const W=SE.cv.width-20,rows=[[]];let x=0;for(const{M}of SG.M){if(x&&x+M.w*z>W){rows.push([]);x=0}rows[rows.length-1].push(M);x+=(M.w+8)*z}
 const rh=Math.max(...SG.M.map(e=>e.M.h))*z;return{rows,rh,w:Math.max(...rows.map(r=>r.reduce((n,M)=>n+(M.w+8)*z,-8*z))),h:rows.length*rh+(rows.length-1)*8*z}}
function stageFit(){const r=SE.st.getBoundingClientRect(),d=dpr();SE.cv.width=Math.max(1,Math.round(r.width*d));SE.cv.height=Math.max(1,Math.round(r.height*d));if(SG.auto&&SG.M.length){SG.px=SG.py=0;SG.z=1;for(let z=8;z>1;z--){const b=stageRows(z);if(b.w<=SE.cv.width-20&&b.h<=SE.cv.height-40){SG.z=z;break}}SG.py=1e6}   /* too tall even at 1x: from the top, the first row whole */stageKick()}
function stageKick(){if(SG.on&&!SG.raf)SG.raf=requestAnimationFrame(stageTick)}
function stageTick(ts){SG.raf=0;if(!SG.on)return;if(SG.play&&SG.M.length){if(SG.last)SG.t+=Math.min(250,ts-SG.last)*SG.sp;SG.last=ts}const seq=SG.order||[];if(SG.mode==='chain'&&seq.length){let M=SG.M[seq[SG.i]].M;while(SG.t>=M.total){SG.t-=M.total;SG.i=(SG.i+1)%seq.length;if(SG.i===0&&SG.rnd){const t=SG.t;stageLay();SG.t=t}M=SG.M[SG.order[SG.i]].M}}stageDraw();if(SG.play)stageKick()}
function stageDraw(){const c=SE.cv,x=c.getContext('2d'),z=SG.z||1,W=c.width,H=c.height;x.imageSmoothingEnabled=false;x.clearRect(0,0,W,H);const bg=SG.scn.startsWith('c:')?SG.scn.slice(2):'theme';if(SG.scene&&SG.scn.startsWith('p:')){const s=Math.ceil(Math.max(W/SG.scene.naturalWidth,H/SG.scene.naturalHeight));x.drawImage(SG.scene,Math.round((W-SG.scene.naturalWidth*s)/2),H-SG.scene.naturalHeight*s,SG.scene.naturalWidth*s,SG.scene.naturalHeight*s)}else if(bg[0]==='#'){x.fillStyle=bg;x.fillRect(0,0,W,H)}else if(bg==='check'){for(let i=0;i<W/16;i++)for(let j=0;j<H/16;j++){x.fillStyle=(i+j)%2?'#8a8a92':'#a4a4ac';x.fillRect(i*16,j*16,16,16)}}
 if(!SG.M.length)return;const put=(M,f,X,Y)=>{const i=M.map[f];x.drawImage(M.bm,(i%M.cols)*M.w,Math.floor(i/M.cols)*M.h,M.w,M.h,X,Y,M.w*z,M.h*z)},B=stageRows(z),lim=(v,o)=>Math.max(-o,Math.min(o,v)),px=SG.px=lim(SG.px||0,Math.max(0,Math.ceil((B.w-W)/2))),py=SG.py=lim(SG.py||0,Math.max(0,Math.ceil((B.h-H)/2))),floor=(B.h>H?Math.round((H+B.h)/2):H-Math.max(H-B.h>32?16:0,Math.round((H-B.h)/2)))+py;SE.st.style.cursor=B.w>W||B.h>H?'grab':'';
 if(SG.mode==='mix'){SG.fr=[];B.rows.forEach((row,i)=>{const tw=row.reduce((n,M)=>n+(M.w+8)*z,-8*z),base=floor-(B.rows.length-1-i)*(B.rh+8*z);let X=Math.round((W-tw)/2)+px;for(const M of row){const f=frameAt(M,SG.t%M.total);put(M,f,X,base-M.h*z);X+=(M.w+8)*z;SG.fr.push(f)}});SE.hint.textContent=`${SG.M.length} together \u00b7 ${z}\u00d7`}
 else{const e=SG.M[SG.order[SG.i]],f=frameAt(e.M,SG.t);SG.fr=[f];put(e.M,f,Math.round((W-e.M.w*z)/2)+px,floor-e.M.h*z);SE.hint.textContent=`${e.a.name} \u00b7 frame ${f+1} / ${e.M.n} \u00b7 ${z}\u00d7`;SE.list.querySelectorAll('[data-i]').forEach(t=>t.style.outline=+t.dataset.i===SG.i?'2px solid var(--blue)':'')}}
function stageClose(fold){if(!SG.on)return;SG.on=false;SG.tok++;SE.root.hidden=true;SG.M=[];MORE.keep.clear();closePick();MORE.quiet=false;for(const v of document.querySelectorAll('.card video'))applyVis(v);kick();paintPicks();const t=fold!==true?null:SG.nth<0?SG.from:pickBar.hidden?null:pickBar.children[SG.nth];if(t&&t.isConnected&&t.tagName==='BUTTON')t.focus({preventScroll:true});foldScreen(SE.root,rectOf(t),fold!==true)}
function stageKey(e,k){if($('#pickmenu')||e.ctrlKey||e.metaKey||(k===' '||k==='enter')&&e.target.closest&&e.target.closest('button'))return;const f={escape:'close',' ':'play','+':'zin','=':'zin','-':'zout','0':'fit'}[k];if(f){e.preventDefault();stageDo(f)}else if('1234'.includes(k)){SG.sp=[.25,.5,1,2][+k-1]}else if((k==='arrowleft'||k==='arrowright')&&SG.M.length){e.preventDefault();SG.play=false;const M=(SG.mode==='chain'?SG.M[SG.order[SG.i]]:SG.M[0]).M,f=frameAt(M,SG.mode==='chain'?SG.t:SG.t%M.total),g=(f+(k==='arrowleft'?-1:1)+M.n)%M.n;SG.t=M.at[g]+.01;stageHead();stageDraw()}}
MORE.on.leave.push(stageClose);
/* ---- Review: beats on the time line and a reference clip beside the art */
MORE.beats=i=>{const A=RW.A;RW.beats=(i.beats||[]).map(b=>{const f=Math.max(0,Math.min(A.n-1,b.frame-1));return{frame:f,ms:A.at[f]+.01,name:b.name}})};
const refs=()=>{try{return JSON.parse(store.get('refs','{}'))}catch(e){oaNote('the chosen references',e);return{}}};
MORE.roundExtra=()=>{const c=refs()[akey(RW.a)];return[h('div',{class:'xrow',style:'margin:0'},h('button',{class:'mbtn',onclick:refAsk},c?'Another reference':'Reference beside it\u2026'),c?h('button',{class:'mbtn',onclick:()=>{const o=refs();delete o[akey(RW.a)];store.set('refs',JSON.stringify(o));refPaint();rvPane()}},'Hide it'):null,...(RW.beats||[]).slice(0,20).map(b=>h('button',{class:'mbtn',onclick:()=>rvGo(Math.min(RW.A.n-1,b.frame))},`${b.name||'beat'} \u00b7 ${b.frame+1}`)))]};
async function refAsk(){const r=await tryDo(()=>api('/api/more/clips',{}),'Not read');if(!r)return;if(!r.refs.length)return toast('No reference yet. Put clips or sheets in docs/motion-reference/.','','error');const q=h('input',{class:'oain',type:'search',placeholder:'Search','aria-label':'Search references'}),box=h('div',{class:'oalist'}),m=modal([q,box],{title:'Reference beside '+RW.a.name}),paint=()=>box.replaceChildren(...r.refs.filter(x=>hitAll(x.name,q.value)).slice(0,100).map(x=>ovRow(x.video?'hot':'',x.name,x.video?'clip, runs with the animation':'picture',()=>{const o=refs();o[akey(RW.a)]=x.name;store.set('refs',JSON.stringify(o));m.close();refPaint(r);rvPane()})));q.oninput=paint;paint();q.focus()}
let REF=null,refT=0;MORE.on.close.push(()=>{cancelAnimationFrame(refT);if(REF)REF.el.remove();REF=null});
async function refPaint(r){const n=RW.on&&refs()[akey(RW.a)];if(REF&&(!n||REF.n!==n)){REF.el.remove();REF=null}if(!n||REF)return;r=r||await api('/api/more/clips',{}).catch(e=>{oaNote('the reference beside the animation',e);return null});const x=r&&r.refs.find(y=>y.name===n);if(!x||!RW.on||refs()[akey(RW.a)]!==n||REF)return;const u=`/f/${x.id}?v=${x.v}`,v=x.video?h('video',{src:u,preload:'auto'}):h('img',{src:u,alt:n});if(x.video)v.muted=true;REF={n,v,video:x.video,el:h('div',{class:'rvref',title:n},v)};RVE.stage.append(REF.el);refRun()}
function refRun(){if(!REF||!RW.on)return;if(REF.video&&RW.A&&REF.v.duration&&!REF.v.seeking){const t=RW.A.at[RW.f]/RW.A.total*REF.v.duration;if(Math.abs(REF.v.currentTime-t)>.02)REF.v.currentTime=t}cancelAnimationFrame(refT);refT=requestAnimationFrame(refRun)}
{const o=rvOpen;rvOpen=function(a,p){if(SG.on)stageClose();const r=o(a,p);refPaint();return r}}
/* ---- Settings: signals, characters, one file from a backup */
function setCard(){const row=(k,t,s)=>{const b=h('button',{class:'gsw2',role:'switch',title:t});const p=()=>{b.classList.toggle('on',XS[k]);b.setAttribute('aria-checked',XS[k])};p();b.onclick=()=>{XS[k]=!XS[k];store.set(k,XS[k]?'1':'0');p();if(k==='sound'&&XS[k])chime()};return h('div',{class:'srow'},h('div',{},h('div',{class:'slab'},t),h('div',{class:'mute shint'},s)),h('div',{class:'sctl'},b))};
 const ask=(t,s,l,f)=>h('div',{class:'srow'},h('div',{},h('div',{class:'slab'},t),h('div',{class:'mute shint'},s)),h('div',{class:'sctl'},h('button',{class:'pbtn',onclick:f},l)));
 $('#vcard').before(h('section',{class:'card',id:'xcard'},h('div',{class:'chead'},h('h3',{},'Signals')),row('sound','Soft sound','When a new render or drawing arrives.'),row('flash','Blink in the taskbar','When something arrives and this window is not in front.')),
  h('section',{class:'card',id:'xcard2'},h('div',{class:'chead'},h('h3',{},'Your set')),ask('Characters','Which output folders belong to whom.','Change\u2026',charsAsk),ask('One file from a backup','Exports a copy; the project stays as it is.','Look\u2026',backupAsk),ask('Keyboard shortcuts','Also with the ? key.','Show',keysHelp)))}
setCard();
function charsAsk(){const box=h('div',{}),add=c=>box.append(h('div',{class:'chrow'},h('input',{class:'oain',placeholder:'Name','aria-label':'Name',value:c?c.name:''}),h('input',{class:'oain',placeholder:'Folders in output/, like walk, idle*','aria-label':'Folders',value:c?c.folders.join(', '):''})));(MORE.s.chars||[]).forEach(add);add();
 const m=modal([h('p',{class:'mute'},'Folders of output/, with * for anything. Empty rows are left out; whoever is not listed here stays as before.'),box,h('div',{class:'oabtns'},h('button',{class:'pbtn',onclick:()=>add()},'One more'),h('button',{class:'pbtn pri',onclick:async()=>{const list=[...box.children].map(r=>{const[n,f]=r.querySelectorAll('input');return{name:n.value,folders:f.value.split(',').map(x=>x.trim()).filter(Boolean)}});if(await tryDo(()=>moreApi('chars',{list}),'Not saved')){m.close();refresh(false)}}},'Save'))],{title:'Characters'})}
async function backupAsk(){const r=await tryDo(()=>api('/api/more/backup-list',{}),'Backups not read');if(!r)return;if(!r.zips.length)return toast('No backup yet. Settings, Backups makes one.','','error');let z=r.zips[0].name;const pick=h('button',{class:'vbtn','aria-haspopup':'menu','aria-expanded':'false'}),q=h('input',{class:'oain',type:'search',placeholder:'Part of a file name','aria-label':'File name'}),box=h('div',{class:'oalist'});let tok=0;
 const paint=async()=>{pick.replaceChildren(h('span',{},z),icon('updown'));const t=++tok,f=await tryDo(()=>api('/api/more/backup-files',{zip:z,q:q.value}),'Not read');if(!f||t!==tok)return;box.replaceChildren(h('p',{class:'mute'},plural(f.n,'file')+(f.n>f.files.length?', the first '+f.files.length:'')),...f.files.map(x=>ovRow('',x.name,`${ampm(x.date)} \u00b7 ${kb(x.bytes)}`,async()=>{const g=await tryDo(()=>api('/api/more/backup-get',{zip:z,name:x.name}),'Not exported');if(g)toast('Exported',`${g.folder}/${g.file}`,'ok',inFolder)})))};
 pick.onclick=()=>popMenu(pick,r.zips.slice(0,20).map(x=>({k:x.name,label:x.name,on:x.name===z})),k=>{z=k;paint()});q.oninput=paint;modal([h('div',{style:'margin-bottom:10px'},pick),q,box],{title:'One file from a backup',wide:true});paint();q.focus()}
'''
