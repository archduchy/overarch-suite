"""Foley's tools for sessions, behind the three of small.py (`search`, `item`, `collections`): how a sound is, finding by how
it sounds, making new files from sounds, what is uploaded to Roblox, and which moments of a game still lack one.
Foley's own files and the sound library are only read. Measuring, drawing and mixing run in foley_worker.py."""
from __future__ import annotations

import os
import re
import time
from pathlib import Path

from .. import folders
from ..safe import Refused, choice, decimal, flag, line, many, number, obj, path, text
from ..tool import WRITTEN, Tool
from . import foley_store as st
from . import foley_words as fw

NOT_HEARD = "The words are derived from measured numbers; nobody listened."
QUICK, LONG = 100, 280
OUT = (".wav", ".ogg", ".mp3", ".flac")
RANGES = {"seconds": ("span", 0, 3600), "loudness": ("lufs_max", -90, 10), "pitch": ("pitch", 20, 5000), "brightness": ("bright", 20, 20000), "ring": ("ring", 0, 600)}


def health(app) -> list[str]:
    from ..pics import health as pics
    out = pics(app)
    try:
        out += st.shape(app)
        note = st.uploads(app)[1]
        out += [note] if note else []
    except Refused as e:
        out.append(str(e))
    return out


# ---- measuring -----------------------------------------------------------------------------------------------------------------
def _values(m: dict) -> str:
    if m.get("silent"):
        return f"length {fw.span(m['seconds'])}, silent"
    sides = "mono" if m["channels"] == 1 else "stereo, " + ("both sides the same" if m["width"] < 0.02 else f"width {m['width']:.2f} (0 the same, 1 independent, 2 opposite)")
    return (f"length {fw.span(m['seconds'])} (silence: {fw.span(m['lead'])} before, {fw.span(m['tail'])} after{_before(m)}){_when(m)}; attack {fw.span(m['attack'])}; ring {fw.span(m['ring'])}{' and then cut off' if m['ring_cut'] else ''}; "
            f"loudness {m['lufs']:.1f} LUFS, loudest moment {m['lufs_max']:.1f}, peak {m['peak']:.1f} dB, RMS {m['rms']:.1f} dB; brightness {m['bright'] or 0:,.0f} Hz; noise {m['noise'] or 0:.2f} (0 tones, 1 noise); "
            f"{f'''pitch {m['pitch']:.1f} Hz ({fw.note(m['pitch'])})''' if m['pitch'] else 'no clear pitch'}; {sides}; as a loop: {fw.seam(m)[1]}")


def _before(m: dict) -> str:
    return f"; what lies before {m['bed']:.2f} s is no silence but a quiet hum or hiss, {m['bed_db']:.0f} dB below the peak: trim cuts it too" if m.get("bed") else ""


def _when(m: dict) -> str:
    """When its hits begin: the numbers for `start` and `end`."""
    at = m.get("hit_at") or []
    if m["hits"] < 2:
        return ""
    if not at:
        return f"; {m['hits']} hits in its first 20 s, their times only in a piece of up to a minute (cut one with start and end)"
    return f"; its {m['hits']} hits begin at about " + ", ".join(f"{v:.2f}" for v in at[:24]) + " s" + (f" and {m['hits'] - 24} more (data: hit_at)" if m["hits"] > 24 else "")


def _brief(m: dict) -> str:
    return f"{fw.span(fw.value(m, 'span'))}, {m['lufs_max']:.0f} LUFS, {m['bright'] or 0:,.0f} Hz" + (f", {fw.note(m['pitch'])}" if m.get("pitch") else "")


def facts(app, a, cancel):
    some, problems = [], []
    for v in a["sounds"]:
        try:
            some.append(st.sound(app, v))
        except Refused as e:
            if len(a["sounds"]) == 1:
                raise
            problems.append(str(e))
    if not some:
        raise Refused("None of them can be read. " + " ".join(problems[:3]))
    pic = a.get("picture", True)
    place = st.picture_place(a, "sound") if pic else None
    r = st.work(app, "facts", {"sounds": [{"path": s["path"], "name": s["name"]} for s in some], "picture": pic, "loose": a.get("to") is None}, cancel, LONG, place)
    out, data = [], []
    own = []
    for i, (s, x) in enumerate(zip(some, r["rows"]), 1):
        if "error" in x:
            problems.append(x["error"])
            continue
        m = x["m"]
        own += [x] if s["foley"] else []
        out += [f"{i}. {s['name']}{' (' + str(s['id']) + ')' if s['id'] else ''}: {fw.words(m)}.", f"   {_values(m)}"
                + (". Longer than a minute: measured at the start, the middle and the end, 20 s each" if m["sampled"] else "") + f". May we use it: {s['may']}."]
        data.append({"id": s["id"], "file": Path(s["path"]).as_posix(), "words": fw.words(m), "may_be_used": s["may"], **m})
    if own:
        st.keep(own)
    if not out:
        raise Refused(" ".join(problems[:3]))
    return {"text": "\n".join([*out, NOT_HEARD]), "data": {"sounds": data}, "images": list(r["to"].values()), "problems": problems}


def _all(app, good_only=False) -> list:
    return [r for r in st.listed(app, every=True) if not good_only or r["grp"] in st.GOOD]


def _measure(app, rows: list, cancel, seconds: float, calm=False) -> int:
    """Measures files of Foley's list now, as many as fit in the time."""
    tops = st.sources(app)
    rows = [r for r in rows if st.under(r["path"], tops)]
    if not rows:
        return 0
    r = st.work(app, "measure", {"paths": [x["path"] for x in rows], "seconds": seconds, "calm": calm}, cancel, seconds + 90)
    st.keep(r["rows"])
    return len(r["rows"])


def _state(app) -> tuple[list, dict, list]:
    every, have = _all(app), st.known()
    return every, have, [r for r in every if not st.fresh(r, have)]


def _covered(every, todo) -> str:
    n = len(every) - len(todo)
    return f"Measured so far: {n:,} of {len(every):,} sounds" + ("." if not todo else "; the others can't be found by how they sound yet (sound_index measures them).")


def _index_now(app, a, r) -> str:
    every, _, todo = _state(app)
    return _covered(every, todo)


def coverage(app, a, cancel):
    every, have, todo = _state(app)
    bad = [st.label(r) for r in every if (k := st.fresh(r, have)) and k[3]]
    lock = st.hold()
    if lock:
        lock.close()
    good = sum(r["grp"] in st.GOOD for r in todo)
    return {"text": _covered(every, todo) + (f" Of those left, {good:,} may be used." if todo else "") + (f" {len(bad)} can't be read: {', '.join(bad[:5])}." if bad else "")
            + ("" if lock else " A session is measuring right now."), "data": {"all": len(every), "measured": len(every) - len(todo), "left": len(todo), "unreadable": len(bad), "running": not lock}}


def index(app, a, cancel):
    from .. import jobs
    minutes, back = a.get("minutes", 3), bool(jobs._mine)
    if minutes > 4 and not back:
        raise Refused("More than 4 minutes only in the background: give background: true as well. It can be stopped at any time and goes on where it was.")
    lock = st.hold()
    if not lock:
        raise Refused("Another session is measuring already. sound_coverage says how far it is.")
    try:
        every, have, todo = _state(app)
        if a.get("text"):
            hits = st.with_words(app, st.match(a["text"]))
            todo = [r for r in todo if r["id"] in hits]
        if a.get("usable_only"):
            todo = [r for r in todo if r["grp"] in st.GOOD]
        todo.sort(key=lambda r: (r["grp"] not in st.GOOD, (r["seconds"] or 0) > 60, r["ext"] != ".wav", r["id"]))
        n, begun, end = 0, time.monotonic(), time.monotonic() + minutes * 60
        while n < len(todo) and time.monotonic() < end and not cancel.is_set():
            t = time.monotonic()
            got = _measure(app, todo[n:n + 40], cancel, min(20, max(2, end - t)), True)
            n += got or 40
            jobs.say(f"{min(n, len(todo)):,} of {len(todo):,}")
            cancel.wait(min(6, (time.monotonic() - t) * 0.25))   # after every piece a pause of a quarter of its time
        n = min(n, len(todo))
        took = time.monotonic() - begun
        every, have, left = _state(app)
        per = took / n if n else 0
        return {"text": f"Measured {n:,} in {fw.span(took)}{f' ({per:.2f} s each, with the pauses)' if n else ''}."
                + (f" At this speed the rest takes about {max(1, round(len(left) * per / 60)):,} minutes." if left and n else "") + (" Stopped as asked." if cancel.is_set() else ""),
                "data": {"now": n, "left": len(left), "seconds_each": round(per, 3)}}
    finally:
        lock.close()


# ---- finding -----------------------------------------------------------------------------------------------------------------
def _row(r, m: dict | None, uses: dict, ids: dict, more="") -> str:
    grp = r["grp"] if r["grp"] in st.MAY else "unknown"
    out = f"- {r['id']}: {st.label(r)}{more}: " + (f"{fw.words(m)} ({_brief(m)})" if m and not m.get("silent") else "not measured yet" + (f", {r['seconds']:.1f} s" if r["seconds"] else "") if not m else "silent")
    out += f" | {line(r['source'], 40)}, {line(r['lic'], 50) or 'no licence known'}" + (", needs its credit line" if grp == "credit" else "") + (f" | MAY NOT BE USED: {st.MAY[grp][4:]}" if grp not in st.GOOD else "")
    if u := uses.get(r["id"]):
        out += " | used in: " + ", ".join(sorted({line(x["project"], 40) for x in u}))
    if i := ids.get(r["id"]):
        out += f" | Roblox id {i}"
    return out


def _roblox(app, rows: list, uses: dict) -> tuple[dict, str]:
    """({Foley's number: asset id} for files that are the uploaded one, by path or by content; what is missing from that)"""
    try:
        up, note = st.uploads(app)
    except Refused as e:
        return {}, f"{e} So no Roblox ids are shown."
    by_path, by_sum = {os.path.normcase(u["path"]): u["id"] for u in up if u["path"]}, {u["sha1"]: u["id"] for u in up if u["sha1"]}
    out = {}
    for r in rows:
        some = [os.path.normcase(r["path"]), *(os.path.normcase(x["path"] or "") for x in uses.get(r["id"], []))]
        if i := next((by_path[p] for p in some if p in by_path), None):
            out[r["id"]] = i
    if rows:
        sums = st.sums(app, [r["path"] for r in rows])
        for r in rows:
            if (h := sums.get(os.path.normcase(r["path"]))) in by_sum:
                out.setdefault(r["id"], by_sum[h])
    return out, note


def _wanted(a: dict) -> tuple[dict, list[str]]:
    """The ranges of a call: from its mood words and its numbers. The numbers win."""
    ranges, known, rest = fw.read(a["mood"]) if a.get("mood") else ({}, [], [])
    if rest:
        raise Refused(f"No mood word: {', '.join(rest)}. Put words from names into text. Mood words are: {', '.join(fw.MOODS)}, and many like them; “no” in front turns one round.")
    for k, (v, _, _) in RANGES.items():
        r = (a.get(f"{k}_min"), a.get(f"{k}_max"))
        if r != (None, None):
            if None not in r and r[0] > r[1]:
                raise Refused(f"{k}_min is above {k}_max.")
            old = ranges.get(v, (None, None))
            r = (r[0] if r[0] is not None else old[0], r[1] if r[1] is not None else old[1])
            ranges[v] = r if None in r or r[0] <= r[1] else (a.get(f"{k}_min"), a.get(f"{k}_max"))
    return ranges, known


def _pick(app, a, cancel, score, needs_values: bool) -> tuple[list, dict, list, list, int, int]:
    """The candidates of a search, best first: [(distance, row, values)]. Measures up to 40 unmeasured name matches on the way."""
    words = st.match(a["text"]) if a.get("text") else None
    if words == "":
        raise Refused("text needs at least one word.")
    rows = st.listed(app, a.get("kind", "any"), words)
    out = [r for r in rows if r["grp"] not in st.GOOD]
    if not a.get("all_licences"):
        rows = [r for r in rows if r["grp"] in st.GOOD]
    have, now = st.known(), 0
    # Foley knows the length already, so far too long files are not measured
    if needs_values and a.get("text") and a.get("measure", True):
        todo = [r for r in rows[:200] if not st.fresh(r, have) and not ((x := a.get("seconds_max")) and (r["seconds"] or 0) > x + 3)][:40]
        if todo:
            now = _measure(app, todo, cancel, 25)
            have = st.known()
    found = []
    for i, r in enumerate(rows):
        k = st.fresh(r, have)
        m = k[2] if k else None
        if needs_values and (not m or m.get("silent")):
            continue
        found.append((score(m, i), r, m))
    found.sort(key=lambda x: x[0])
    left = sum(not st.fresh(r, have) for r in rows)
    return found, have, rows, ([] if a.get("all_licences") else out), left, now


def _told(app, a, found, rows, left, out, now, head: str) -> dict:
    limit = a.get("limit", 12)
    some = found[a.get("skip", 0):][:limit]
    ids = [r["id"] for _, r, _ in some]
    uses = st.used(app, ids)
    up, note = _roblox(app, [r for _, r, _ in some], uses)
    lines = [head] + [_row(r, m, uses, up) for _, r, m in some]
    if left:
        lines.append(f"Only a part was looked at: {left:,} of {len(rows):,} sounds that could fit are not measured yet"
                     + (f" ({now} were measured just now)" if now else "") + ", so a fitting one may be missing here. sound_index measures them" + ("." if a.get("text") else "; or give text, then the best 40 name matches are measured at once."))
    if out:
        lines.append(f"Left out: {len(out):,} we may not use (all_licences: true shows them, marked).")
    if any(m for _, _, m in some):
        lines.append(NOT_HEARD)
    lines += [note] if note else []
    data = [{"id": r["id"], "file": Path(r["path"]).as_posix(), "name": st.label(r), "licence": r["lic"], "may_be_used": st.MAY.get(r["grp"], st.MAY["unknown"]), "used_in": uses.get(r["id"], []),
             "roblox_id": up.get(r["id"]), "values": m} for _, r, m in some]
    return {"text": "\n".join(lines), "data": {"found": len(found), "not_measured": left, "sounds": data}}


def find(app, a, cancel):
    ranges, known = _wanted(a)
    if not ranges and not a.get("text"):
        raise Refused("Give text (words from names), mood (how it should sound), or a range such as seconds_max.")
    near = a.get("near", False)
    found, have, rows, out, left, now = _pick(app, a, cancel, lambda m, i: (fw.outside(m, ranges), i) if ranges else (0, i), bool(ranges))
    exact = [x for x in found if x[0][0] == 0]
    asked = f"Asked for: {fw.told(ranges)}{' (' + ', '.join(known) + ')' if known else ''}. " if ranges else ""
    if exact or not found:
        shown, head = exact, f"{asked}{len(exact):,} fit{'s' if len(exact) == 1 else ''}."
    else:
        shown, head = found[:200], f"{asked}None fits exactly; these come nearest."
    if near and exact:
        shown = found
        head += " The nearest others follow."
    if not found and not left:
        return head
    return _told(app, a, shown, rows, left, out, now, head)


def like(app, a, cancel):
    if (a.get("sound") is None) == (a.get("description") is None):
        raise Refused("Give either sound (a number of Foley or a path) or description (words for how it sounds).")
    if a.get("description"):
        ranges, known, rest = fw.read(a["description"])
        if not ranges:
            raise Refused(f"None of these words stands for a sound: {', '.join(rest) or a['description']}. Words that do: {', '.join(fw.MOODS)}.")
        found, have, rows, out, left, now = _pick(app, a, cancel, lambda m, i: fw.outside(m, ranges), True)
        head = f"Read as: {fw.told(ranges)} ({', '.join(known)})." + (f" Not understood, so not counted: {', '.join(rest)}; words from names go into text." if rest else "")
        exact = sum(x[0] == 0 for x in found)
        head += f" {exact:,} fit; the nearest first."
        return _told(app, a, found[:200], rows, left, out, now, head)
    s = st.sound(app, a["sound"])
    r = st.work(app, "measure", {"paths": [s["path"]], "seconds": 60}, cancel, QUICK)["rows"][0]
    if "error" in r:
        raise Refused(r["error"])
    if s["foley"]:
        st.keep([r])
    m = r["m"]
    if m.get("silent"):
        raise Refused(f"{s['name']} is silent, so nothing is like it.")
    why: dict = {}

    def score(x, i):
        d, why[id(x)] = fw.apart(m, x)
        return d
    found, have, rows, out, left, now = _pick(app, a, cancel, score, True)
    same = st.key(s["path"])
    found = [x for x in found if st.key(x[1]["path"]) != same]
    r = _told(app, a, found[:200], rows, left, out, now, f"Like {s['name']} ({fw.words(m)}; {_brief(m)}), the nearest first:" if found else f"Nothing measured to compare {s['name']} with.")
    lines = r["text"].split("\n")
    for i, (d, row, x) in enumerate(found[a.get("skip", 0):][:a.get("limit", 12)], 1):
        lines[i] += f" | distance {d:.2f}" + (f", mostly {why[id(x)]}" if why.get(id(x)) else "")
        r["data"]["sounds"][i - 1]["distance"] = round(d, 3)
    lines.insert(1, "Distance: under 0.3 is close, over 1 is clearly another sound.") if found else None
    return {**r, "text": "\n".join(lines)}


def roblox(app, a, cancel):
    rows, note = st.uploads(app)
    tail = f"\n{note}" if note else ""
    if a.get("sound"):
        s = st.sound(app, a["sound"])
        h, p = st.sha1(s["path"]), os.path.normcase(s["path"])
        hit = [u for u in rows if u["sha1"] == h or os.path.normcase(u["path"]) == p]
        if hit:
            return {"text": f"{s['name']} is in Roblox already, don't upload it again:\n" + "\n".join(_up(u) for u in hit), "data": {"uploaded": hit}}
        if s["id"]:
            at = {os.path.normcase(x["path"]) for x in st.used(app, [s["id"]]).get(s["id"], []) if x["path"]}   # a game that is only named has no path
            hit = [y for y in rows if os.path.normcase(y["path"]) in at]
            if hit:
                return {"text": f"A copy of {s['name']} is in Roblox already:\n" + "\n".join(_up(u) for u in hit), "data": {"uploaded": hit}}
        words = {w for w in re.findall(r"[a-z]{3,}", re.sub(r"([a-z])([A-Z])", r"\1 \2", Path(s["path"]).stem + " " + s["name"]).lower())} - {"freesound", "wav", "ogg", "the", "sound"}

        def shared(u) -> int:
            """How many of its words the upload's name has too, "knocking" and "knock" as one."""
            other = set(re.findall(r"[a-z]{3,}", re.sub(r"([a-z])([A-Z])", r"\1 \2", u["name"]).lower()))
            return sum(any(w == o or min(len(w), len(o)) > 3 and (w.startswith(o) or o.startswith(w)) for o in other) for w in words)
        near = sorted((u for u in rows if 0 < shared(u) * 2 >= len(words)), key=lambda u: -shared(u))   # one word out of many says nothing
        return {"text": "This file was not uploaded: neither its content nor its place is in the list. A cut or converted copy can't be recognised by that"
                + (", so look at these with a similar name first:\n" + "\n".join(_up(u) for u in near[:8]) if near else "; no upload has a similar name.") + tail, "data": {"uploaded": [], "similar_name": near[:8]}}
    words = re.findall(r"[a-z0-9]+", (a.get("text") or "").lower())
    hit = [u for u in rows if all(w in f"{u['name']} {u['path']} {u['id']}".lower() for w in words)]
    if a.get("game"):
        hit = [u for u in hit if a["game"].lower() in f"{u['path']} {' '.join(u['games'])}".lower()]
    if a.get("state"):
        hit = [u for u in hit if u["state"] == a["state"]]
    hit.sort(key=lambda u: u["at"], reverse=True)
    skip, limit = a.get("skip", 0), a.get("limit", 40)
    return {"text": "\n".join([f"{len(hit)} of {len(rows)} uploaded sounds{', the newest first' if hit else ''}. Reuse the id instead of uploading again."] + [_up(u) for u in hit[skip:skip + limit]]) + tail,
            "data": {"found": len(hit), "sounds": hit[skip:skip + limit]}}


def _up(u: dict) -> str:
    where = u["path"].replace("\\", "/").split("/")
    return f"- {u['id']}: {u['name']}, {'approved' if u['state'] == 'approved' else 'state: ' + u['state']}, {u['at'][:10]}, group {u['group'] or '?'}, from {'/'.join(where[2:]) if len(where) > 3 else u['path']}"


def assets(app, a, cancel):
    m = st.match(a["text"])
    if not m:
        raise Refused("Give at least one word to look for.")
    kinds = [a["kind"]] if a.get("kind") else ["icon", "texture", "model", "effect"]
    limit, skip = a.get("limit", 18), a.get("skip", 0)
    n, rows, every = st.pictured(app, m, kinds, not a.get("all_licences"), limit, skip)
    out = every - n
    if not rows:
        return (f"Nothing found for “{line(a['text'], 80)}”." if not skip else "That was all.") + (f" {out} are there that we may not use (all_licences: true)." if out else "")
    uses, tops, items, lines, data = st.used(app, [r["id"] for r in rows]), st.sources(app), [], [], []
    for r in rows:
        own = r["path"] if r["ext"] in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tga") else None
        pic = next((p for p in (own, r["pic"], r["packpic"]) if p and st.under(p, tops) and os.path.isfile(p)), None)
        size = f", {r['width']}x{r['height']}" if r["width"] else ""
        bad, pack = r["grp"] not in st.GOOD, bool(pic) and pic != own and pic != r["pic"]
        items.append({"picture": pic, "name": f"{r['id']}  {st.label(r)}", "below": ("MAY NOT BE USED, " if bad else "") + f"{r['type']}{size}, {line(r['lic'], 30) or 'licence unknown'}" + (", its whole pack" if pack else "")})
        lines.append(f"- {r['id']}: {st.label(r)} ({r['type']}{size}, {r['ext'].lstrip('.')}), {line(r['source'], 40)}, {line(r['lic'], 50) or 'no licence known'}"
                     + (f" | MAY NOT BE USED: {st.MAY.get(r['grp'], st.MAY['unknown'])[4:]}" if bad else ", needs its credit line" if r["grp"] == "credit" else "")
                     + (f" | used in: {', '.join(sorted({line(u['project'], 40) for u in uses[r['id']]}))}" if r["id"] in uses else "") + (" | the picture shows its whole pack" if pack else ""))
        data.append({"id": r["id"], "file": Path(r["path"]).as_posix(), "name": st.label(r), "type": r["type"], "licence": r["lic"], "may_be_used": st.MAY.get(r["grp"], st.MAY["unknown"]), "used_in": uses.get(r["id"], [])})
    r = {"to": {}}
    if a.get("picture", True):
        r = st.work(app, "pictures", {"items": items, "title": f"“{line(a['text'], 60)}”", "note": f"{skip + 1} to {skip + len(rows)} of {n:,}", "loose": a.get("to") is None},
                    cancel, QUICK, st.picture_place(a, "assets"))
    head = f"{n:,} found, {skip + 1} to {skip + len(rows)} shown." + (f" {out:,} more we may not use are left out." if out and not a.get("all_licences") else "")
    return {"text": "\n".join([head, *lines]), "data": {"found": n, "assets": data}, "images": list(r["to"].values()), "problems": [f"No picture of {x}" for x in r.get("wrong", [])]}


# ---- making --------------------------------------------------------------------------------------------------------------------
def _source(app, a: dict, d: dict, keys: tuple) -> tuple[dict, dict]:
    s = st.sound(app, d["sound"], a.get("any_licence", False))
    return {"path": s["path"], **{k: d[k] for k in keys if k in d}}, s


TAKE = ("start", "end", "pitch", "keep_length", "speed", "low_cut", "high_cut", "fade_in", "fade_out", "trim")


def _from(some: list[dict]) -> list[dict]:
    out = []
    for s in some:
        out += [x for x in s["from"] if x not in out]
    return out


def _licence_line(some: list[dict]) -> str:
    rows = _from(some)
    bad = [str(x.get("name")) for x in rows if str(x.get("may_be_used", "")).startswith("no")]
    credit = [str(x.get("name")) for x in rows if "credit" in str(x.get("may_be_used", ""))]
    return ("MAY NOT BE USED in a game or video, because of: " + ", ".join(bad) + ". " if bad else "") + ("Needs the credit line of: " + ", ".join(credit) + ". " if credit else "")


def _how(d: dict) -> str:
    return ", ".join(f"{k} {'yes' if v is True else v}" for k, v in d.items() if k not in ("sound", "to", "layers", "overwrite", "any_licence", "path") and v is not False) or "only another format"


def edit(app, a, cancel):
    to = a.get("to")
    if to is not None:
        folders.write_path(to, a.get("overwrite", False), endings=OUT, dry=True)
    d, s = _source(app, a, a, TAKE)
    some = [s]
    d.update({k: a[k] for k in ("reverse", "mono", "gain_db", "loudness", "by") if k in a}, overwrite=a.get("overwrite", False), layers=[])
    for l in a.get("layers", []):
        x, y = _source(app, a, l, (*TAKE, "at", "gain_db"))
        d["layers"].append(x)
        some.append(y)
    d["ext"] = Path(to).suffix.lower() if to is not None else ".wav"
    r = st.work(app, "edit", d, cancel, LONG, lambda f: folders.write_path(to, a.get("overwrite", False), name=f"sound{d['ext']}", endings=OUT))
    p = Path(r["to"]["result"])
    how = _how({k: v for k, v in a.items()}) + ("; layers: " + "; ".join(f"{y['name']} ({_how(l)})" for l, y in zip(a.get("layers", []), some[1:])) if a.get("layers") else "")
    papers = st.note_sources(p.parent, {p.name: {"how": how, "from": _from(some)}})
    m = r["m"]
    return {"text": "\n".join(x for x in (f"Written: {p.as_posix()}: {fw.words(m)}.", _values(m) + ".", ("Note: " + "; ".join(r["notes"]) + ".") if r["notes"] else "", _licence_line(some) + f"Where it comes from is in {papers}.", NOT_HEARD) if x),
            "data": {"file": p.as_posix(), "sources": papers, "values": m}}


def match(app, a, cancel):
    some, problems = [], []
    for v in a["sounds"]:
        try:
            some.append(st.sound(app, v, a.get("any_licence", False)))
        except Refused as e:
            problems.append(str(e))
    if len(some) < (1 if "target" in a else 2):
        raise Refused("There is nothing to match: " + (" ".join(problems[:3]) or "give two or more sounds, or a target."))
    dry, by, to, over = a.get("dry_run", False), a.get("by", "loudest"), a.get("to"), a.get("overwrite", False)
    names, sounds = {}, []
    for s in some:
        ext = Path(s["path"]).suffix.lower() if a.get("format", "same") == "same" else "." + a["format"]
        ext = ext if ext in OUT else ".wav"
        stem, n = Path(s["path"]).stem, 1
        while (name := f"{stem}{f'-{n}' if n > 1 else ''}{ext}").lower() in names:
            n += 1
        names[name.lower()] = name
        sounds.append({"path": s["path"], "ext": ext, "name": name})
    top = None
    if not dry:
        if to is not None:
            top = folders.write_folder(to, dry=True)
            for x in sounds:
                if os.path.normcase(str(top / x["name"])) == os.path.normcase(x["path"]) and not over:
                    raise Refused(f"{x['name']} already lies in {top.as_posix()}. Name another folder in `to`, or give overwrite: true (the old ones are kept then).")
                folders.write_path(top / x["name"], over, dry=True)
        else:
            top = folders.write_folder(None, "loudness")
    r = st.work(app, "match", {"sounds": sounds, "by": by, "target": a.get("target"), "dry_run": dry, "overwrite": over, "mono": a.get("mono", False)}, cancel, LONG, lambda f: folders.write_path(top / sounds[int(f["key"])]["name"], over))
    lines, good = [], []
    for i, (s, x) in enumerate(zip(some, r["rows"])):
        if "error" in x:
            problems.append(x["error"])
            continue
        good.append(i)
        lines.append(f"- {s['name']}: {x['now']:.1f} → {x['then']:.1f} LUFS ({x['gain']:+.1f} dB)" + (f"; {x['short']:.1f} dB short of the target: louder than that its peaks would clip" if x["short"] >= 0.1 else "")
                     + (f"; {x['was_rate'] / 1000:g} kHz {'would become' if dry else 'became'} {x['rate'] / 1000:g} kHz, the most these tools write" if x["was_rate"] != x["rate"] else "")
                     + (f"; {x['was_channels']} channels {'would become' if dry else 'became'} {'one' if x['channels'] == 1 else 'two'}" if x["was_channels"] != x["channels"] else ""))
    if not lines:
        raise Refused(" ".join(problems[:3]))
    papers = "" if dry else st.note_sources(top, {sounds[i]["name"]: {"how": f"loudness {r['rows'][i]['gain']:+.1f} dB", "from": some[i]["from"]} for i in good if str(i) in r["to"]})
    short = [x for x in r["rows"] if x.get("short", 0) >= 0.1]
    reach = min((x["then"] for x in r["rows"] if "then" in x), default=0)
    two = sum(x.get("channels") == 2 for x in r["rows"])
    return {"text": "\n".join([f"{'Would bring' if dry else 'Brought'} {len(good)} sounds to {r['target']:.1f} LUFS, measured {'at the loudest 0.4 s of each' if by == 'loudest' else 'over the whole of each'}."
                               + ("" if dry else f" In {top.as_posix()}."), *lines]
                              + ([f"All of them reach {reach:.1f} LUFS: target {reach:.1f} would make the set even."] if short else [])
                              + ([f"{two} of them {'would stay' if dry else 'are'} stereo; mono: true makes one channel of each."] if two else [])
                              + ([_licence_line([some[i] for i in good]) + f"Where they come from is in {papers}."] if papers else [])),
            "data": {"target": r["target"], "sounds": [{**x, "to": r["to"].get(str(i))} for i, x in enumerate(r["rows"])]}, "problems": problems}


def variations(app, a, cancel):
    s = st.sound(app, a["sound"], a.get("any_licence", False))
    ext, over = "." + a.get("format", "wav"), a.get("overwrite", False)
    stem, count = Path(s["path"]).stem, a.get("count", 5)
    top = folders.write_folder(a["to"], dry=True) if a.get("to") is not None else folders.write_folder(None, "variations")
    name = {str(i): f"{stem}-v{i}{ext}" for i in range(1, count + 1)}
    for n in name.values():
        folders.write_path(top / n, over, dry=True)
    r = st.work(app, "vary", {"path": s["path"], "count": count, "strength": a.get("strength", "small"), "seed": a.get("seed", 1), "ext": ext, "picture": a.get("picture", True), "overwrite": over}, cancel, LONG,
                lambda f: folders.write_path(top / name[f["key"]], over) if f["key"] in name else folders.write_path(None, name="variations.png"))
    rows = [f"- {name[str(i)]}: pitch {x['pitch']:+.2f} semitones, {x['gain_db']:+.1f} dB, {'brighter' if x['tilt'] > 0 else 'darker'} by {abs(x['tilt']):.2f} dB per octave; now {_brief(x['m'])}"
            for i, x in enumerate(r["rows"], 1)]
    papers = st.note_sources(top, {name[str(i)]: {"how": f"variation {i}, seed {a.get('seed', 1)}: pitch {x['pitch']:+.2f} semitones, {x['gain_db']:+.1f} dB, tilt {x['tilt']:+.2f} dB per octave", "from": s["from"]} for i, x in enumerate(r["rows"], 1)})
    return {"text": "\n".join([f"{count} versions of {s['name']} in {top.as_posix()}. Pitch and length change together, as on a tape; the same seed makes the same set.", *rows, _licence_line([s]) + f"Where they come from is in {papers}."]),
            "data": {"files": [r["to"][str(i)] for i in range(1, count + 1)], "changes": [{k: x[k] for k in ("pitch", "gain_db", "tilt")} for x in r["rows"]]}, "images": [r["to"]["picture"]] if "picture" in r["to"] else []}


FILMS = (".mp4", ".mov", ".m4v")


def lay(app, a, cancel):
    film = folders.read_path(a["video"], FILMS) if a.get("video") else None
    ends = FILMS if film else OUT
    to, over, dry = a.get("to"), a.get("overwrite", False), a.get("dry_run", False)
    ext = Path(to).suffix.lower() if to is not None else film.suffix.lower() if film else ".wav"
    if to is not None:
        folders.write_path(to, over, endings=ends, dry=True)
    some, d = [], []
    for i, x in enumerate(a["sounds"], 1):
        if ("at" in x) == ("frame" in x):
            raise Refused(f"Sound {i} needs either at (seconds) or frame.")
        y, s = _source(app, a, x, ("at", "frame", "gain_db", "start", "end", "pitch", "speed", "fade_in", "fade_out"))
        d.append(y)
        some.append(s)
    r = st.work(app, "lay", {"film": str(film) if film else None, "sounds": d, "fps": a.get("fps"), "seconds": a.get("length"), "keep_sound": a.get("keep_sound", True), "film_gain_db": a.get("video_gain_db", 0),
                             "loudness": a.get("loudness"), "dry_run": dry, "ext": ext, "overwrite": over}, cancel, LONG,
                lambda f: folders.write_path(to, over, name=f"{film.stem if film else 'track'}-sound{ext}", endings=ends))
    rows = [f"- {x['at']:.2f}" + (f" to {x['to']:.2f}" if "to" in x else "") + f" s: {x['name']}" + (f" (its last {x['cut_off']:.2f} s fall off the end)" if x.get("cut_off", 0) > 0.02 else "") for x in r["rows"]]
    if dry:
        return {"text": "\n".join([f"Would lay {len(rows)} sounds on {r['seconds']:.2f} s. Nothing was written.", *rows]), "data": {"seconds": r["seconds"]}, "problems": r["late"]}
    p = Path(r["to"]["result"])
    papers = st.note_sources(p.parent, {p.name: {"how": "sounds laid at: " + ", ".join(f"{x['name']} {x['at']:.2f} s" for x in r["rows"]), "from": _from(some)}})
    gap = f" The longest quiet stretch is {r['gap'][1]:.1f} s, from {r['gap'][0]:.1f} s." if r["gap"][1] >= 0.5 else ""
    return {"text": "\n".join(x for x in (f"Written: {p.as_posix()}, {r['seconds']:.2f} s, {len(rows)} sounds, {r['lufs']:.1f} LUFS, peak {r['peak']:.1f} dB.{gap}" + (" The picture was copied unchanged." if film else ""), *rows,
                                          ("Note: " + "; ".join(r["notes"]) + ".") if r["notes"] else "", _licence_line(some) + f"Where the sounds come from is in {papers}.") if x),
            "data": {"file": p.as_posix(), "seconds": r["seconds"], "lufs": r["lufs"], "peak": r["peak"], "quiet": r["gap"]}, "problems": r["late"]}


# ---- moments of a game -----------------------------------------------------------------------------------------------------------
STATES = ("missing", "draft", "done", "none needed")


def _moment(k: str, x: dict) -> str:
    return f"- {line(k, 80)}: {x.get('state')}" + (f", {line(x['sound'], 120)}" if x.get("sound") else "") + (f" ({line(x['note'], 200)})" if x.get("note") else "")


def _gaps_now(app, a, r) -> str:
    d = st.gaps(a["game"])["moments"]
    ways, rows = {k.lower(): k for k in d}, []
    for m in dict.fromkeys(m["moment"].strip() for m in a["moments"]):
        k = ways.get(m.lower())
        rows.append(_moment(k, d[k]) if k else f"- {line(m, 80)}: not on the list")
    return "\n".join([f"{len(d)} moments, {sum(x.get('state') == 'missing' for x in d.values())} without a sound", *rows[:60], *([f"and {len(rows) - 60} more"] if len(rows) > 60 else [])])


def gaps(app, a, cancel):
    if not a.get("game"):
        rows = []
        for p in sorted((st.place() / "gaps").glob("*.json")):
            try:
                d = st.gaps(p.stem)
                m = d["moments"].values()
                rows.append(f"- {line(d.get('game', p.stem), 60)}: {len(m)} moments, {sum(x.get('state') == 'missing' for x in m)} without a sound")
            except Refused as e:
                rows.append(f"- {p.stem}: {e}")
        return "\n".join(rows) or "No game has a list yet. sound_gaps_note begins one."
    d = st.gaps(a["game"])
    if not d["moments"]:
        return f"There is no list for {line(a['game'], 60)} yet. sound_gaps_note begins one: name its moments, with or without a sound."
    order = {s: i for i, s in enumerate(STATES)}
    rows = sorted(d["moments"].items(), key=lambda x: (order.get(x[1].get("state"), 9), x[0]))
    n = {s: sum(x.get("state") == s for _, x in rows) for s in STATES}
    if a.get("only"):
        rows = [x for x in rows if x[1].get("state") == a["only"]]
    return {"text": "\n".join([f"{line(d.get('game'), 60)}: " + ", ".join(f"{n[s]} {s}" for s in STATES if n[s]) + ".", *(_moment(k, x) for k, x in rows)]),
            "data": {"game": d.get("game"), "moments": [{"moment": k, **x} for k, x in rows]}}


def gaps_note(app, a, cancel):
    p = st.gaps_file(a["game"])
    with st.Turn(p):
        d = st.gaps(a["game"])
        ways = {k.lower(): k for k in d["moments"]}
        new = changed = 0
        for m in a["moments"]:
            k = ways.setdefault(m["moment"].strip().lower(), m["moment"].strip())
            old = d["moments"].get(k)
            if m.get("remove"):
                changed += d["moments"].pop(k, None) is not None
                continue
            x = {**(old or {}), **{f: m[f] for f in ("sound", "note", "state") if f in m}, "at": time.strftime("%Y-%m-%d")}
            if "state" not in m and ("sound" in m or not old):
                x["state"] = "draft" if m.get("sound") else "missing"
            d["moments"][k] = x
            new, changed = new + (old is None), changed + (old is not None)
        if len(d["moments"]) > 2000:
            raise Refused("A game's list holds at most 2,000 moments.")
        st.write_own(p, d)
    left = [k for k, x in d["moments"].items() if x.get("state") == "missing"]
    return {"text": f"{line(d['game'], 60)}: {new} new, {changed} changed. {len(left)} of {len(d['moments'])} moments have no sound" + (": " + ", ".join(line(k, 60) for k in left[:12]) + (" …" if len(left) > 12 else "") if left else "") + ".",
            "data": {"moments": len(d["moments"]), "missing": len(left)}}


# ---- the list ------------------------------------------------------------------------------------------------------------------------
_sound = text("a sound: Foley's number for it (such as \"1234\"), or a path", 1000)
_to_file = path("the new file, ending in .wav, .ogg, .mp3 or .flac (without: a .wav in the results folder)")
_to_folder = path("the folder for the new files (without: one in the results folder)")
_over = flag("true: write over a file that is there; the old one is kept")
_any = flag("true: also sounds we may not use, for a draft; the result is marked")
_pic = path("where the picture goes, a new file ending in .png (without: the results folder)")
_part = {"start": decimal("take it from this second", 0, 36000), "end": decimal("to this second", 0, 36000), "pitch": decimal("semitones up or down; length changes with it, as on a tape", -36, 36),
         "speed": decimal("1.5 = half as fast again, at the same pitch", 0.25, 4), "fade_in": decimal("seconds", 0, 60), "fade_out": decimal("seconds", 0, 60)}
_gain = decimal("dB louder or quieter", -60, 40)
_loud = decimal("bring it to this loudness, LUFS", -60, -5)
_by = choice("loudness measured at the loudest 0.4 s (right for effects) or over the whole", "loudest", "whole")
_ask_for = {"kind": choice("only this kind", "sound", "music", "any"), "all_licences": flag("true: also those we may not use, marked"), "limit": number("how many", 1, 60), "skip": number("leave out the first ones")}

TOOLS = [
    Tool("sound_facts", "How sounds are, in numbers and in plain words: length, silence, when its hits begin, attack, ring, loudness, brightness, tone or noise, pitch, width, loop seam; with a picture of the wave and the spectrum.",
         obj(("sounds",), sounds=many("up to 12 sounds: Foley's numbers as text, or paths", _sound, 12), picture=flag("false: no picture"), to=_pic), facts, long=True),
    Tool("find_sounds", "Find sounds by words from their names, by how they should sound (mood words) and by ranges. Shows licence, where used, and the Roblox id. Leaves out what we may not use. Name matches nobody measured yet are measured first and saved in Overarch's own list; the sounds stay as they are.",
         obj(text=text("words from the name or tags, such as “door wood”"), mood=text("how it sounds: “short dark wooden no ring”, “soft whoosh”, “deep boom”"),
             **{f"{k}_{e}": decimal({"seconds": "length without its silence, s", "loudness": "its loudest 0.4 s, LUFS", "pitch": "Hz", "brightness": "middle of its spectrum, Hz", "ring": "s"}[k] + (", at least" if e == "min" else ", at most"), lo, hi)
                for k, (_, lo, hi) in RANGES.items() for e in ("min", "max")}, near=flag("true: show the nearest others after those that fit"), measure=flag("false: don't measure name matches that are not measured yet (without it, up to 40 are measured now)"), **_ask_for), find, long=True),
    Tool("sounds_like", "Sounds like this one, or like a description (“short dark wooden knock, no ring”), the nearest first, with what differs most.",
         obj(sound=_sound, description=text("how it should sound"), text=text("only those with these words in the name or tags"), **_ask_for), like, long=True),
    Tool("find_assets", "Find icons, textures, models and effects Foley knows, with a sheet of small pictures, licence and where used.",
         obj(("text",), text=text("words to look for"), kind=choice("only this kind", "icon", "texture", "model", "effect", "other"), all_licences=_ask_for["all_licences"], limit=number("how many", 1, 30), skip=_ask_for["skip"],
             picture=flag("false: no picture"), to=_pic), assets),
    Tool("roblox_sounds", "The sounds that are uploaded to Roblox already, with their ids; or whether one file is. Look here before any upload.",
         obj(text=text("words from the name"), sound=_sound, game=text("only uploads made from this game's folder", 60), state=choice("only these", "approved", "reviewing"), limit=number("how many", 1, 200), skip=_ask_for["skip"]), roblox),
    Tool("sound_coverage", "How many of Foley's sounds are measured, so can be found by how they sound.", obj(), coverage),
    Tool("sound_index", "Measure more of Foley's sounds, piece by piece and gently. Goes on where the last one stopped. For all of them: minutes 300 and background true.",
         obj(minutes=number("at most this long (without: 3)", 1, 350), text=text("only sounds with these words in the name or tags"), usable_only=flag("true: only those we may use")), index, changes=True, long=355 * 60, now=_index_now),
    Tool("sound_edit", "Make a new sound file from one or several: cut, trim silence, fade, pitch, speed, filter, layer, loudness, format. The licence and source are written beside it.",
         obj(("sound",), sound=_sound, to=_to_file, **_part, keep_length=flag("true: pitch without changing the length"), low_cut=number("take away what is below, Hz", 10, 20000), high_cut=number("take away what is above, Hz", 20, 20000),
             trim=flag("true: cut silence off both ends"), reverse=flag("true: backwards"), mono=flag("true: one channel"), gain_db=_gain, loudness=_loud, by=_by,
             layers=many("more sounds on top of it", obj(("sound",), sound=_sound, at=decimal("starts at this second", 0, 300), gain_db=_gain, **_part, keep_length=flag("true: pitch without changing the length"),
                                                         low_cut=number("Hz", 10, 20000), high_cut=number("Hz", 20, 20000), trim=flag("true: cut silence off both ends")), 16),
             overwrite=_over, any_licence=_any), edit, changes=True, long=True, now=WRITTEN),
    Tool("match_loudness", "Bring a set of sounds to the same loudness, as new files. dry_run first shows by how much each would change.",
         obj(("sounds",), sounds=many("Foley's numbers as text, or paths", _sound, 60), target=decimal("LUFS (without: the middle of the set)", -60, -5), by=_by, dry_run=flag("true: only say what would happen"), mono=flag("true: one channel"),
             to=_to_folder, format=choice("format of the new files", "same", "wav", "ogg", "mp3", "flac"), overwrite=_over, any_licence=_any), match, changes=True, long=True, now=WRITTEN),
    Tool("variations", "Several slightly different versions of one step or hit, so it doesn't sound the same every time.",
         obj(("sound",), sound=_sound, count=number("how many (without: 5)", 1, 20), strength=choice("how different", "small", "medium", "large"), seed=number("another number gives another set"), to=_to_folder,
             format=choice("format of the new files", "wav", "ogg", "mp3", "flac"), picture=flag("false: no picture"), overwrite=_over, any_licence=_any), variations, changes=True, long=True, now=WRITTEN),
    Tool("lay_sounds", "Lay sounds at their times under a video, or on a track of their own (for an animation: frame and fps), and write the result.",
         obj(("sounds",), video=path("the video (.mp4, .mov); without: only the sound track is written"), sounds=many("the sounds and when each starts", obj(("sound",), sound=_sound, at=decimal("starts at this second", 0, 300),
             frame=number("or: starts at this frame", 0, 100000), gain_db=_gain, **_part), 200), fps=decimal("frames a second, for frame (a video knows its own)", 1, 240), length=decimal("length of the track without a video, s", 0.05, 300),
             keep_sound=flag("false: drop the video's own sound"), video_gain_db=_gain, loudness=_loud, dry_run=flag("true: only check the times"), to=path("the new file: .mp4 or .mov with a video, else .wav, .ogg, .mp3 or .flac"),
             overwrite=_over, any_licence=_any), lay, changes=True, long=True, now=WRITTEN),
    Tool("sound_gaps", "A game's list of moments: which have a sound and which don't. Without a game: all lists.", obj(game=text("the game", 60), only=choice("only these", *STATES)), gaps),
    Tool("sound_gaps_note", "Write into a game's list of moments: new ones, the sound one has now, or a note.",
         obj(("game", "moments"), game=text("the game", 60), moments=many("the moments", obj(("moment",), moment=text("such as “sword hits stone”", 120), sound=text("the file, Foley's number or the Roblox id", 300), state=choice("how far it is", *STATES),
                                                                                                note=text("a note", 400), remove=flag("true: take it off the list")), 200)), gaps_note, changes=True, now=_gaps_now),
]
