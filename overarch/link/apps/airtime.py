"Airtime's tools for sessions, behind the four of small.py (`drafts`, `video`, `calendar`, `results`):"
from __future__ import annotations

import json
import re
import statistics
import threading
import time
from collections import Counter
from pathlib import Path

from .. import folders, small
from ..safe import Refused, choice, decimal, flag, line, log, many, number, obj, path, text
from ..tool import WRITTEN, Tool
from . import airtime_store as at
from . import foley_store as fs
from .airtime_zones import ZONES, covered

MOST = 180   # seconds of a film from a cut list
METRICS = {"views": "views", "likes": "likes", "comments": "comments", "shares": "shares", "saves": "saves", "follows": "new followers", "avg_watch_seconds": "watched on average, s",
           "avg_pct_watched": "watched on average, %", "completion_pct": "watched to the end, %", "hook_hold_pct": "stayed after the first seconds, %"}
WHO = {"tiktok": "TikTok", "youtube": "YouTube", "instagram": "Instagram"}


def health(app) -> list[str]:
    from ..pics import health as pics
    out = pics(app)
    try:
        out += at.shape(app, threading.Event())
    except Refused as e:
        out.append(str(e))
    if at.foley(app) is None:
        out.append("Foley isn't beside Airtime, so sounds go by path only, without licence")
    return out


def _verdict_lines(v: dict, most=4) -> list[str]:
    some = [x for x in v.get("history") or [] if isinstance(x, dict)] or [v["decision"]] if v.get("decision") or v.get("history") else []
    if not some:
        return ["the owner's verdict: none yet"]
    out = ["the owner's verdict: " + at.said(some[-1], v.get("export_stamp"))]
    if len(some) > 1:
        out += ["before that: " + at.said(x) for x in some[-most:-1][::-1]]
    return out


def video(app, a, cancel):
    v = next((v for v in at.videos(at.read(app, cancel)) if v["id"] == a["id"]), None)
    if not v:
        raise Refused(f"Airtime has no video “{line(a['id'], 60)}”.")
    out = [f"{k}: {json.dumps(v[k], ensure_ascii=False)[:1500]}" for k in small.AIR_SAFE if v.get(k) not in (None, "", [], {})]
    if v.get("captions"):
        out.append("captions: " + json.dumps(v["captions"], ensure_ascii=False)[:6000])
    return "\n".join([*out, *_verdict_lines(v)])


def drafts(app, a, cancel):
    vids = [v for v in at.videos(at.read(app, cancel)) if not a.get("brand") or v.get("brand") == a["brand"]]
    open_ = [v for v in vids if v.get("file") and not v.get("posted_on") and not v.get("never_post")]
    wait, changes, fine = [], [], []
    for v in open_:
        d = v.get("decision") if isinstance(v.get("decision"), dict) else None
        old = d and v.get("export_stamp") and d.get("artifact_stamp") and d["artifact_stamp"] != v["export_stamp"]
        (wait if not d or old else fine if d.get("decision") == "approve" else changes).append(v)

    def rows(some):
        return [x for v in some for x in (small._video(v), *([f"  {_verdict_lines(v, 1)[0]}"] if v.get("decision") else []))]
    out = [f"{len(wait)} drafts wait for the owner's OK (of {len(vids)} videos):", *rows(wait[:100])]
    if changes:
        out += [f"{len(changes)} he sent back:", *rows(changes[:100])]
    if fine:
        out += [f"{len(fine)} he said OK to and that are not posted yet:", *rows(fine[:100])]
    return {"text": "\n".join(out), "data": {"waiting": [v["id"] for v in wait], "sent_back": [v["id"] for v in changes], "ok": [v["id"] for v in fine]}}


# Of two tools with one name the one in small.py counts, so `video` and `drafts` there get the functions above.
for _t in small.AIRTIME:
    if _t.name in ("video", "drafts"):
        _t.fn = {"video": video, "drafts": drafts}[_t.name]
        _t.about = {"video": "One video: status, what holds it up, captions, and the owner's verdicts with his notes.",
                    "drafts": "Finished videos: which wait for the owner's OK, which he sent back and why, which he said OK to. Only the owner decides, in Airtime."}[_t.name]


# ---- figures ------------------------------------------------------------------------------------------------------------------
def _n(x) -> str:
    return "?" if x is None else f"{x:,.0f}" if abs(x) >= 100 or x == int(x) else f"{x:.1f}"


def _latest(readings: list, hours=None) -> dict:
    """{(video, platform): {metric: value, "age": h, "at": day}}: for every metric the newest reading that has it, or the one nearest to an age."""
    out: dict = {}
    for r in sorted((r for r in readings if isinstance(r, dict) and isinstance(r.get("m"), dict)), key=lambda r: str(r.get("snapshot_at"))):
        age = r.get("age_hours")
        if hours is not None and (age is None or not hours * 0.75 <= age <= hours * 1.5):
            continue
        d = out.setdefault((r.get("video_id"), r.get("platform")), {"_far": {}})
        for k, v in r["m"].items():
            if v is None or k not in METRICS:
                continue
            far = abs(age - hours) if hours is not None else 0
            if hours is None or far < d["_far"].get(k, 1e9):
                d[k], d["_far"][k] = v, far
                if k == "views":
                    d["age"], d["at"] = age, str(r.get("snapshot_at"))[:10]
    return {k: {x: y for x, y in v.items() if x != "_far"} for k, v in out.items()}


def _traits(v: dict) -> dict:
    f = v.get("features") if isinstance(v.get("features"), dict) else {}
    s = v.get("duration") or 0
    return {**{k: x for k, x in f.items() if isinstance(x, str) and k not in ("trend_id", "replicates")}, "voice": v.get("voice"), "world": v.get("world"), "brand": v.get("brand"),
            "length": f"{int(s // 30) * 30} to {int(s // 30) * 30 + 30} s" if s else None}


def figures(app, a, cancel):
    d = at.read(app, cancel)
    readings = [r for r in ((d.get("analytics") or {}).get("readings") or []) if isinstance(r, dict) and (not a.get("platform") or r.get("platform") == a["platform"])]
    vids = {v["id"]: v for v in at.videos(d)}
    if a.get("id"):
        at.video_id(a["id"])
        return _one(vids.get(a["id"]), a["id"], [r for r in readings if r.get("video_id") == a["id"]])
    last = _latest(readings, a.get("hours"))
    by, metric = {}, a.get("by", "views")
    for (vid, plat), m in last.items():
        v = vids.get(vid) or {}
        if (a.get("brand") and v.get("brand") != a["brand"]) or m.get(metric) is None:
            continue
        by.setdefault(vid, {})[plat] = m
    if not by:
        return f"No stored figures for that ({METRICS[metric]}). Airtime only knows what was stored on this PC; nothing is fetched."
    total = metric in ("views", "likes", "comments", "shares", "saves", "follows")
    score = {vid: (sum if total else statistics.fmean)([m[metric] for m in p.values()]) for vid, p in by.items()}
    order = sorted(score, key=lambda x: -score[x])
    ages = [m["age"] for p in by.values() for m in p.values() if m.get("age")]
    thin = Counter(k for p in by.values() for m in p.values() for k in METRICS if m.get(k) is not None)
    out = [f"{len(order)} videos by {METRICS[metric]}{' over all platforms' if total and not a.get('platform') else ''}, "
           + (f"about {a['hours']} hours after posting" if a.get("hours") else f"newest stored figures{f' ({min(ages) / 24:.0f} to {max(ages) / 24:.0f} days after posting)' if ages else ''}") + ":"]

    def row(vid):
        v = vids.get(vid) or {}
        cells = []
        for plat, m in sorted(by[vid].items()):
            bits = [f"{_n(m.get('views'))} views"] + ([f"{_n(m['avg_watch_seconds'])} s watched" + (f" of {v['duration']:.0f}" if v.get("duration") else "")] if m.get("avg_watch_seconds") else []) \
                + ([f"{m['hook_hold_pct']:.0f} % stayed"] if m.get("hook_hold_pct") is not None else []) + ([f"{m['completion_pct']:.0f} % to the end"] if m.get("completion_pct") is not None else []) \
                + ([f"{_n(m[metric])} {METRICS[metric]}"] if metric not in ("views", "avg_watch_seconds", "hook_hold_pct", "completion_pct") else [])
            cells.append(f"{WHO.get(plat, plat)} {', '.join(bits)}")
        return f"- {_n(score[vid])}: {vid} ({'; '.join(cells)})"
    limit = a.get("limit", 10)
    out += [row(x) for x in order[:limit]]
    if len(order) > limit:
        out.append(f"… {len(order) - limit} more, down to {_n(score[order[-1]])} ({order[-1]})")
    common = []
    k = len(order) // 3
    if k >= 3:
        best, worst = order[:k], order[-k:]
        mid = lambda some, key: statistics.median(x) if (x := [y for y in (key(s) for s in some) if y is not None]) else None  # noqa: E731
        out.append(f"The best {k} against the worst {k} (middle value): {_n(mid(best, score.get))} against {_n(mid(worst, score.get))} {METRICS[metric]}; "
                   f"length {_n(mid(best, lambda x: (vids.get(x) or {}).get('duration')))} against {_n(mid(worst, lambda x: (vids.get(x) or {}).get('duration')))} s.")
        tb, tw = ([_traits(vids.get(x) or {}) for x in s] for s in (best, worst))
        groups: dict = {}   # traits that the very same videos have are one finding, not several
        for key in sorted({k_ for t in tb + tw for k_ in t}):
            for val in {t.get(key) for t in tb + tw if t.get(key)}:
                has = tuple(t.get(key) == val for t in tb + tw)
                if abs(sum(has[:k]) - sum(has[k:])) >= max(2, k * 0.3):
                    groups.setdefault(has, []).append(f"{key} {line(val, 60)}")
        common = sorted(([-abs(sum(h[:k]) - sum(h[k:])), " = ".join(sorted(g)), sum(h[:k]), sum(h[k:])] for h, g in groups.items()))
        out += [f"- {g}: {b} of the best {k}, {w} of the worst {k}" for _, g, b, w in common[:10]] or ["- no trait is clearly more frequent among the best or the worst"]
        if any(" = " in c[1] for c in common):
            out.append("Traits joined by = belong to the very same videos, so it can't be told which of them counts.")
        out.append(f"These are counts of {k} videos each, no proof: with so few, chance alone makes such gaps.")
    else:
        out.append("Fewer than 9 videos: too few to compare the best with the worst.")
    out.append("Stored readings: " + ", ".join(f"{METRICS[m]} for {thin[m]}" for m in ("views", "avg_watch_seconds", "hook_hold_pct", "completion_pct")) + " posts. Where exactly people leave is not stored anywhere.")
    return {"text": "\n".join(out), "data": {"by": metric, "videos": [{"id": x, "score": score[x], "platforms": by[x], "traits": _traits(vids.get(x) or {})} for x in order],
                                             "more_often": [{"traits": c[1].split(" = "), "best": c[2], "worst": c[3], "of": k} for c in common]}}


def _one(v, id: str, readings: list):
    if not readings:
        raise Refused(f"There are no stored figures for {line(id, 80)}{'' if v else ', and Airtime has no such video'}.")
    last, out = _latest(readings), [f"{id}{': ' + line(v.get('title'), 100) if v else ''}{', ' + format(v['duration'], '.0f') + ' s' if v and v.get('duration') else ''}"]
    for (_, plat), m in sorted(last.items(), key=lambda x: str(x[0][1])):
        out.append(f"- {WHO.get(plat, plat)} ({m.get('at', '?')}, {(m.get('age') or 0) / 24:.0f} days after posting): " + ", ".join(f"{_n(m[k])} {w}" for k, w in METRICS.items() if m.get(k) is not None))
        way = [(h, _latest(readings, h).get((id, plat), {}).get("views")) for h in (24, 48, 168)]
        if any(x is not None for _, x in way):
            out.append("  views after " + ", ".join(f"{'a day' if h == 24 else 'two days' if h == 48 else 'a week'}: {_n(x)}" for h, x in way if x is not None))
    if v:
        out.append("traits: " + ", ".join(f"{k} {line(x, 60)}" for k, x in _traits(v).items() if x))
        out += _verdict_lines(v)
    return {"text": "\n".join(out), "data": {"id": id, "platforms": {str(p): m for (_, p), m in last.items()}, "traits": _traits(v) if v else {}}}


def ideas(app, a, cancel):
    some = [i for i in ((at.read(app, cancel).get("ideas") or {}).get("ideas") or []) if isinstance(i, dict) and (not a.get("brand") or i.get("brand") == a["brand"])]
    n = a.get("limit", 20)
    return {"text": "\n".join([f"{len(some)} ideas in the owner's idea bank, the best rated first:"] + [f"- {line(i.get('id'), 40)} ({line(i.get('brand'), 30)}, {_n(i.get('score') or 0)}): {line(i.get('title'), 80)}: {line(i.get('text'), 400)}"
                              + (f" [{line('; '.join(map(str, i.get('why') or [])), 160)}]" if i.get("why") else "") for i in some[:n]]), "data": {"ideas": some[:n]}}


def _missing(why: str) -> str:
    return f"Not counted: {why}"


# ---- what was used before --------------------------------------------------------------------------------------------------
def _plain(s: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", s.lower()))


def used_before(app, a, cancel):
    kind, words = a.get("kind", "any"), _plain(a.get("text") or "").split()
    found: dict = {}
    wrong: list = []

    def add(what, name, where, more=""):
        if words and not all(w in _plain(f"{name} {more}").split() or any(x.startswith(w) for x in _plain(f"{name} {more}").split()) for w in words):
            return
        x = found.setdefault((what, name), {"kind": what, "name": name, "times": 0, "in": []})
        x["times"] += 1
        if where not in x["in"]:
            x["in"].append(where)
    want = lambda k: kind in ("any", k)  # noqa: E731
    if want("effect") or want("hook"):
        made, wrong = at.made_of(app)
        for v in made:
            if a.get("video") and v["id"] != a["video"]:
                continue
            for e in v["effects"] if want("effect") else []:
                add("effect", e["name"], v["id"], e["cue"])
            if want("hook") and (v["hook"] or v["first"]):
                add("hook", v["first"] or v["hook"], v["id"], v["hook"])
    if want("music"):
        for u in (at.read(app, cancel).get("sounds") or {}).get("uses") or []:
            if isinstance(u, dict) and (not a.get("video") or u.get("video_id") == a["video"]):
                add("music", f"{u.get('title') or u.get('sound_id')}{' by ' + u['artist'] if u.get('artist') else ''}", f"{u.get('video_id')} on {WHO.get(u.get('platform'), u.get('platform'))}")
    for c in at.cuts():
        name = Path(c["to"]).name
        if a.get("video") and a["video"] not in (name, Path(name).stem):
            continue
        for x in c.get("clips", []) if want("clip") else []:
            add("clip", f"{Path(x['file']).name}, {x['start']:g} to {x['end']:g} s", name, x["file"])
        for x in c.get("sounds", []) if want("effect") else []:
            add("effect", x["file"], name, x["name"])
        if want("music") and c.get("music"):
            add("music", c["music"]["name"], name, c["music"]["file"])
    rows = sorted(found.values(), key=lambda x: (-x["times"], x["kind"], x["name"]))
    asked = f" with “{line(a['text'], 60)}”" if words else ""
    if not rows:
        return "\n".join([f"Nothing{asked} was used before, as far as the videos' folders and the cut lists made here say.", *map(_missing, wrong)])
    n = a.get("limit", 25)
    count = Counter(x["kind"] for x in rows)
    out = [f"Used before{asked}: " + ", ".join(f"{count[k]} different {w}" for k, w in (("effect", "sound effects"), ("music", "pieces of music"), ("hook", "hooks"), ("clip", "clips")) if count[k]) + ". The most used first:"]
    for x in rows[:n]:
        name = x["name"] if x["kind"] == "hook" else "/".join(x["name"].split("/")[-2:])
        more = f" and {len(x['in']) - 4} more" if len(x["in"]) > 4 else ""
        out.append(f"- {x['kind']}, {'once' if x['times'] == 1 else str(x['times']) + ' times'}: {line(name, 200)} (in {', '.join(x['in'][:4])}{more})")
    out += map(_missing, wrong)
    return {"text": "\n".join(out), "data": {"found": len(rows), "used": rows[:n]}}


# ---- raw clips ---------------------------------------------------------------------------------------------------------------
FIELDS = ("game", "place", "save", "words", "note")


def clip_note(app, a, cancel):
    todo, problems, numbers = [], [], []
    for k, c in enumerate(a["clips"], 1):
        try:
            if c.get("remove"):
                if "number" not in c:
                    raise Refused("remove needs the clip's number")
            elif "number" not in c:
                if not c.get("file"):
                    raise Refused("it needs its file")
                if not any(c.get(f) for f in FIELDS):
                    raise Refused("say at least its place or what is in it (words)")
            if c.get("file"):
                p = folders.read_path(c["file"], at.VIDEO)
                st = p.stat()
                c = {**c, "file": p.as_posix(), "made": time.strftime("%Y-%m-%d", time.localtime(st.st_mtime)), "bytes": st.st_size}
            if c.get("start") is not None and c.get("end") is not None and c["end"] <= c["start"]:
                raise Refused("end has to be after start")
            todo.append(c)
        except Refused as e:
            problems.append(f"Clip {k}: {e}")
    if not todo:
        raise Refused("Nothing was noted. " + " ".join(problems[:5]))

    def how(d):
        some, done = d["clips"], []
        top = max([int(d.get("last") or 0), *(c["number"] for c in some)], default=0)
        for c in todo:
            if "number" in c:
                old = next((x for x in some if x["number"] == c["number"]), None)
                if old is None:
                    problems.append(f"There is no clip {c['number']}.")
                    continue
                if c.get("remove"):
                    some.remove(old)
                    done.append(f"{c['number']} taken off the list (the file stays)")
                    numbers.append(c["number"])
                    continue
            else:
                old = next((x for x in some if at.same(x["file"], c["file"]) and (x.get("start"), x.get("end")) == (c.get("start"), c.get("end"))), None)
                if old is None:
                    top += 1
                    old = {"number": top}
                    some.append(old)
            old.update({k: v for k, v in c.items() if k not in ("number", "remove")}, noted=time.strftime("%Y-%m-%d"))
            done.append(f"{old['number']}: {Path(old['file']).name}")
            numbers.append(old["number"])
        d["last"] = top
        if len(some) > 20000:
            raise Refused("The list holds at most 20,000 clips.")
        return done
    done = at.change("clips", {"clips": []}, how)
    if not done:
        raise Refused(" ".join(problems[:5]))
    return {"text": f"Noted {len(done)}: " + "; ".join(done[:30]) + ".", "data": {"clips": done, "numbers": numbers}, "problems": problems}


def _clips_now(app, a, r) -> str:
    have = {c["number"]: c for c in at.clips()}
    rows = [_clip_row(have[n] if _open(have[n]["file"]) else {**have[n], "file": "", "used": []}, {}) if n in have else f"- {n}: not on the list" for n in dict.fromkeys(r["data"]["numbers"])]
    return "\n".join([f"{len(have)} clips on the list", *rows[:30], *([f"and {len(rows) - 30} more"] if len(rows) > 30 else [])])


CLOSED = "its video is in a folder this session may not use"


def _open(p: str) -> bool:
    try:
        folders.read_path(p, at.VIDEO)
        return True
    except Refused:
        return not Path(p).exists()   # a video that is gone shows nothing; the row says so


def _clip_row(c: dict, used: dict) -> str:
    part = f", {c.get('start') or 0:g} to {c['end']:g} s" if c.get("end") is not None else f", from {c['start']:g} s" if c.get("start") else ""
    gone = " | THE FILE IS GONE" if c["file"] and not Path(c["file"]).is_file() else ""
    u = c.get("used") or used.get(c["file"].lower(), [])
    return f"- {c['number']}: {line(c.get('place') or Path(c['file']).stem or 'a clip', 80)}" + (f", save {c['save']}" if c.get("save") is not None else "") + (f", {line(c['game'], 40)}" if c.get("game") else "") + (f": {line(c['words'], 200)}" if c.get("words") else "") \
        + (f" ({line(c['note'], 160)})" if c.get("note") else "") + f" | {c['file'] or CLOSED}{part}" + (f" | used in {', '.join(u[:3])}" if u else "") + gone


def clips(app, a, cancel):
    every = at.clips()
    if not every:
        return "No clip is noted yet. clip_note notes them: file, place, save number and words for what is in it."
    words = _plain(a.get("text") or "").split()
    hit = [c for c in every if all(any(x.startswith(w) for x in _plain(" ".join(str(c.get(f) or "") for f in FIELDS) + " " + Path(c["file"]).stem).split()) for w in words)
           and (not a.get("game") or _plain(a["game"]) in _plain(c.get("game") or "")) and (not a.get("place") or _plain(a["place"]) in _plain(c.get("place") or "")) and (a.get("save") is None or c.get("save") == a["save"])]
    used: dict = {}
    for c in at.cuts():
        for x in c.get("clips", []):
            u = used.setdefault(x["file"].lower(), [])
            if Path(c["to"]).name not in u:
                u.append(Path(c["to"]).name)
    if a.get("unused"):
        hit = [c for c in hit if c["file"].lower() not in used]
    hit.sort(key=lambda c: -c["number"])
    some = hit[a.get("skip", 0):][:a.get("limit", 15)]
    some = [c if _open(c["file"]) else {**c, "file": "", "used": used.get(c["file"].lower(), [])} for c in some]
    images, wrong = [], []
    shown = [c for c in some if c["file"] and Path(c["file"]).is_file()]
    if a.get("picture", True) and shown:
        r = fs.work(app, "frames", {"title": f"{len(shown)} clip{'s' if len(shown) > 1 else ''}", "note": "One frame from the middle of each.", "items": [{"path": c["file"], "at": ((c.get("start") or 0) + c["end"]) / 2 if c.get("end") else (c.get("start") or 0) + 1.0, "name": f"{c['number']}  {line(c.get('place') or Path(c['file']).stem, 60)}",
                    "below": line(c.get("words") or c.get("game") or "", 80)} for c in shown[:15]]}, cancel, 200, fs.picture_place({}, "clips"), "airtime_worker.py")
        images, wrong = list(r["to"].values()), [f"No picture of {x}" for x in r["wrong"]]
    return {"text": "\n".join([f"{len(hit)} of {len(every)} noted clips{', the newest first' if hit else ' fit'}:" if hit else f"None of the {len(every)} noted clips fits."] + [_clip_row(c, used) for c in some]), "data": {"found": len(hit), "clips": some}, "images": images, "problems": wrong}


# ---- versions side by side ----------------------------------------------------------------------------------------------------
def draft_versions(app, a, cancel):
    if (a.get("id") is None) == (a.get("files") is None):
        raise Refused("Give either id (a video of Airtime) or files (2 to 6 videos).")
    some = []
    if a.get("id"):
        id = at.video_id(a["id"])
        said, note = at.verdicts(app)
        said = said.get(id, [])
        found = at.exports(app, id)
        if not found:
            raise Refused(f"There is no finished video {id} in the content folder.")
        for k, v in enumerate(found[-6:], 1):
            mine = [x for x in said if x["stamp"] == v["stamp"]]
            some.append({"path": v["path"], "name": f"{k}. {'now' if v['where'] == 'exports' else 'older'}", "notes": [f"made {time.strftime('%Y-%m-%d, %I:%M %p', time.localtime(v['mtime'])).replace(', 0', ', ')}", v["where"], *(["Owner: " + at.said(x) for x in mine[-1:]] or ["Owner: nothing said about this file"])]})
        title = id
        lost = [x for x in said if x["stamp"] and x["stamp"] not in {v["stamp"] for v in found}]
    else:
        title, lost, note = "Versions side by side", [], ""
        for k, f in enumerate(a["files"], 1):
            p = folders.read_path(f, at.VIDEO)
            some.append({"path": str(p), "name": f"{k}. {p.name}", "notes": [f"made {time.strftime('%Y-%m-%d, %I:%M %p', time.localtime(p.stat().st_mtime)).replace(', 0', ', ')}"]})
        if len(some) < 2:
            raise Refused("Side by side needs at least two files.")
    r = fs.work(app, "versions", {"versions": some, "columns": a.get("columns", 8), "times": a.get("times"), "title": title}, cancel, 280, fs.picture_place(a, "versions"), "airtime_worker.py")
    out = [f"{len(some)} version{'s' if len(some) > 1 else ''} of {title}:" if a.get("id") else f"{len(some)} versions:"]
    for v, x in zip(some, r["rows"]):
        c = x["changed"]
        out.append(f"- {v['name']}: {x['seconds']:.1f} s, {x['w']} x {x['h']}, {'; '.join(v['notes'])}" + ("" if c is None else "; looks like the one above at all shown moments" if not c else f"; looks different from the one above at {', '.join(f'{t:.1f}' for t in c)} s"))
    if lost:
        out.append(f"He also spoke about {len(lost)} file{'s' if len(lost) > 1 else ''} no longer kept: " + "; ".join(at.said(x) for x in lost[-4:]))
    out += [note] if note else []
    out.append("Differences come from small grey pictures: fine changes and sound are not seen. `compare` and `anim_compare` of overarch look closer.")
    return {"text": "\n".join(out), "data": {"versions": [{"file": Path(v["path"]).as_posix(), **x} for v, x in zip(some, r["rows"])], "times": r["times"]}, "images": list(r["to"].values())}


# ---- a film from a cut list -----------------------------------------------------------------------------------------------------
SIZES = {"9:16": (1080, 1920), "1:1": (1080, 1080), "4:5": (1080, 1350), "16:9": (1920, 1080)}


def cut_list(app, a, cancel):
    to, over, dry = a.get("to"), a.get("overwrite", False), a.get("dry_run", False)
    if to is not None:
        folders.write_path(to, over, endings=(".mp4", ".mov"), dry=True)
    ext = Path(to).suffix.lower() if to is not None else ".mp4"
    w, h = SIZES[a.get("shape", "9:16")]
    if a.get("half_size"):
        w, h = w // 2, h // 2
    noted, wrong, clips_ = {c["number"]: c for c in at.clips()}, [], []
    for k, c in enumerate(a["clips"], 1):
        try:
            c = dict(c)
            if ("file" in c) == ("number" in c):
                raise Refused("it needs either file or number (from `clips`)")
            if "number" in c:
                n = noted.get(c["number"])
                if not n:
                    raise Refused(f"no clip has the number {c['number']}")
                c["file"] = n["file"]
                c.setdefault("start", n.get("start") or 0)
                if n.get("end") is not None and "seconds" not in c:
                    c.setdefault("end", n["end"])
            if "end" in c and "seconds" in c:
                raise Refused("give end or seconds, not both")
            if c.get("end") is not None and c["end"] <= c.get("start", 0):
                raise Refused("end has to be after start")
            c["path"] = str(folders.read_path(c.pop("file"), at.VIDEO + at.STILL))
            clips_.append(c)
        except Refused as e:
            wrong.append(f"Clip {k}: {e}")
    sounds, papers, music = [], [], None
    for k, s in enumerate(a.get("sounds") or [], 1):
        try:
            x = at.sound(app, s["sound"], a.get("any_licence", False))
            sounds.append({**{f: v for f, v in s.items() if f != "sound"}, "path": x["path"], "name": x["name"]})
            papers += x["from"]
        except Refused as e:
            wrong.append(f"Sound {k}: {e}")
    if a.get("music"):
        try:
            x = at.sound(app, a["music"]["sound"], a.get("any_licence", False))
            music = {**{f: v for f, v in a["music"].items() if f != "sound"}, "path": x["path"], "name": x["name"]}
            papers += x["from"]
        except Refused as e:
            wrong.append(f"Music: {e}")
    if wrong:
        raise Refused("Nothing was made. " + " ".join(wrong[:12]))
    texts = [dict(t) for t in a.get("texts") or []]
    r = fs.work(app, "cut", {"clips": clips_, "texts": texts, "sounds": sounds, "music": music, "w": w, "h": h, "fps": a.get("fps", 30), "loudness": a.get("loudness", -14), "dry_run": dry, "ext": ext, "most": MOST, "overwrite": over}, cancel,
                200 if dry else 1750, lambda f: folders.write_path(to, over, name=f"film{ext}", endings=(".mp4", ".mov")), "airtime_worker.py")
    rows = [f"- {x['at']:.2f} s: {x['name']} from {x['from']:g} s, {x['seconds']:.2f} s long" + (" (small picture, blown up: it will look soft)" if x["small"] else "") for x in r["clips"]]
    for t in r["texts"]:
        hit = sorted({f"{ZONES[p]['name']}: {b[0]}" for p in ZONES for b in covered(t["box"], p)}) if a.get("shape", "9:16") == "9:16" else []
        rows.append(f"- {t['at']:.2f} to {t['to']:.2f} s: “{line(t['text'], 60)}”" + (f" LIES UNDER {'; '.join(hit)}" if hit else ""))
    notes = [*r["over"], *r["notes"]]
    if dry:
        return {"text": "\n".join([f"Would make {r['seconds']:.2f} s, {len(r['clips'])} clips. Nothing was written.", *rows, *([f"Note: {'; '.join(notes)}."] if notes else [])]), "data": {k: r[k] for k in ("seconds", "clips", "texts")}}
    p = Path(r["to"]["film"])
    kept, every = "", list({x["file"]: x for x in papers}.values())
    if every:
        kept = fs.note_sources(p.parent, {p.name: {"how": "sounds and music under a film from a cut list", "from": every}})
    # the boxes are kept, so platform_preview knows exactly where the texts stand
    at.note_cut({"to": p.as_posix(), "bytes": p.stat().st_size, "seconds": r["seconds"], "clips": [{"file": Path(c["path"]).as_posix(), "start": x["from"], "end": round(x["from"] + x["seconds"] * (c.get("speed") or 1), 2)} for c, x in zip(clips_, r["clips"])],
                 "sounds": [{"file": Path(s["path"]).as_posix(), "name": s["name"], "at": s["at"]} for s in sounds], "music": {"file": Path(music["path"]).as_posix(), "name": music["name"]} if music else None, "texts": r["texts"]})
    out = [f"Written: {p.as_posix()}, {r['seconds']:.2f} s, {w} x {h}, {len(r['clips'])} clips" + (f", {r['lufs']:.1f} LUFS, peak {r['peak']:.1f} dB." if r["lufs"] is not None else ". It has no sound."), *rows]
    if music:
        out.append("The music runs through without a gap." if r["music_quiet"][1] < 0.5 else f"THE MUSIC HAS A GAP of {r['music_quiet'][1]:.1f} s at {r['music_quiet'][0]:.1f} s: the piece itself is quiet there. Take another start or another piece.")
    elif r["lufs"] is not None:
        out.append("No music under it." + (f" The longest quiet stretch is {r['quiet'][1]:.1f} s, from {r['quiet'][0]:.1f} s." if r["quiet"][1] >= 0.5 else ""))
    bad = [x for x in every if str(x.get("may_be_used", "")).startswith("no")]
    need = [x["name"] for x in every if "credit" in str(x.get("may_be_used", ""))]
    out += [f"MAY NOT BE POSTED: {', '.join(x['name'] for x in bad)} may not be used."] if bad else []
    out += [f"Needs the credit line of: {', '.join(need)}."] if need else []
    out += [f"Note: {'; '.join(notes)}."] if notes else []
    out += [f"Where the sounds come from is in {kept}."] if kept else []
    out.append("Next: overarch's video_check, then platform_preview. Posting is the owner's.")
    return {"text": "\n".join(out), "data": {"file": p.as_posix(), **{k: r[k] for k in ("seconds", "clips", "texts", "lufs", "peak", "quiet", "music_quiet")}}}


# ---- how it looks in the app ----------------------------------------------------------------------------------------------------
def platform_preview(app, a, cancel):
    if (a.get("file") is None) == (a.get("id") is None):
        raise Refused("Give either file (a video or a picture) or id (a video of Airtime).")
    if a.get("id"):
        p = next((Path(v["path"]) for v in at.exports(app, at.video_id(a["id"])) if v["where"] == "exports"), None)
        if p is None:
            raise Refused(f"There is no finished video {line(a['id'], 80)}.")
    else:
        p = folders.read_path(a["file"], at.VIDEO + at.STILL)
    which = [a["platform"]] if a.get("platform", "all") != "all" else list(ZONES)
    if a.get("film") and (len(which) > 1 or p.suffix.lower() not in at.VIDEO):
        raise Refused("A film needs one platform and a video.")
    boxes, how = None, ""
    if a.get("texts"):
        boxes, how = [{"at": 0, "to": 1e9, "text": t.get("text", ""), "box": [t["left"], t["top"], t["right"], t["bottom"]]} for t in a["texts"]], "with the places you gave"
        if any(b["box"][0] >= b["box"][2] or b["box"][1] >= b["box"][3] for b in boxes):
            raise Refused("A text needs left under right and top under bottom, in percent of the picture.")
    else:
        c = next((c for c in reversed(at.cuts()) if at.same(c["to"], str(p)) and c.get("bytes") == p.stat().st_size), None)
        if c:
            boxes, how = c["texts"], "exact: cut_list knows where its texts stand"
    r = fs.work(app, "preview", {"path": str(p), "platforms": which, "at": a.get("at"), "boxes": boxes, "title": p.stem, **{k: a.get(k) for k in ("caption", "name", "sound", "film", "start")}, "seconds": a.get("seconds", 8)}, cancel, 280,
                lambda f: folders.write_path(a.get("to"), False, endings=(".png",)) if a.get("to") and f["key"] == "sheet" else folders.write_path(None, name=f"{'preview' if f['key'] == 'sheet' else 'preview-film'}{Path(f['staged']).suffix}"), "airtime_worker.py")
    out = [f"{p.name}" + (f" at {r['at']:.1f} s" if p.suffix.lower() in at.VIDEO else "") + ": checked " + (how or f"by guessing where text stands ({r['looked']} moments): look at the picture") + "."]
    for x in which:
        hits = r["rows"][x]
        out.append(f"- {ZONES[x]['name']}: " + ("nothing lies under its buttons or texts" if not hits else "; ".join((f"“{line(h['text'], 40)}”" if h["text"] else "maybe text") + f" ({h['at']:.1f}" + (f" to {h['to']:.1f}" if h["to"] < 1e8 and h["to"] != h["at"] else "") + " s) under " + " and ".join(
            b[0] + (f" ({b[1]} %)" if b[1] else "") for b in h["by"]) for h in hits[:6])) + ".")
    size = r["size"]
    if size and size[0] >= size[1]:
        out.append(f"The video is {size[0]} x {size[1]}: these apps show it with black above and below.")
    out.append("The places are rough: phones and app versions differ by some percent. The film has no sound." if a.get("film") else "The places are rough: phones and app versions differ by some percent.")
    return {"text": "\n".join(out), "data": {"platforms": r["rows"], "exact": r["known"], **({"film": r["to"]["film"]} if "film" in r["to"] else {})}, "images": [r["to"]["sheet"]]}


# ---- the search over all apps ---------------------------------------------------------------------------------------------------
def search(app, words: str, cancel) -> list[str]:
    w = _plain(words).split()
    if not w:
        return []

    def hit(*some) -> bool:
        x = _plain(" ".join(str(s) for s in some if s)).split()
        return all(any(y.startswith(k) for y in x) for k in w)
    d = at.read(app, cancel)
    out = [small._video(v) for v in at.videos(d) if hit(v["id"], v.get("title"), v.get("promise"), v.get("brand"), *(x.get("note") for x in v.get("history") or [] if isinstance(x, dict)))]
    out += [f"- idea {line(i.get('id'), 40)}: {line(i.get('title'), 80)}: {line(i.get('text'), 200)}" for i in (d.get("ideas") or {}).get("ideas") or [] if isinstance(i, dict) and hit(i.get("title"), i.get("text"))]
    made, wrong = at.made_of(app)
    out += [f"- hook of {v['id']}: {line(v['first'] or v['hook'], 200)}" for v in made if hit(v["hook"], v["first"])]
    for x in wrong:
        log(_missing(x))
    return out + [f"- clip {c['number']}: {line(c.get('place'), 60)}, {line(c.get('words'), 120)}, {c['file']}" for c in at.clips() if hit(*(c.get(f) for f in FIELDS), Path(c["file"]).stem)]


# ---- the list -----------------------------------------------------------------------------------------------------------------------
_brand = small.BRAND
_id = text("a video's id, from drafts or figures", 120)
_colour = text("such as #ffffff", 9, pattern=r"#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?")
_sound = text("a sound: Foley's number for it (such as \"1234\"), or a path", 1000)
_gain = decimal("dB louder or quieter", -60, 40)
_when = {"start": decimal("take it from this second", 0, 36000), "end": decimal("to this second", 0, 36000)}
_pic = path("where the picture goes, ending in .png (without: the results folder)")

TOOLS = [
    Tool("figures", "Views, watch time, how many stay after the first seconds, per video and platform; the best against the worst and which traits are more frequent there. With id: one video in full.",
         obj(id=_id, brand=_brand, platform=choice("only this one", "tiktok", "youtube", "instagram"), by=choice("ranked by (without: views)", *METRICS), hours=number("figures about this many hours after posting, such as 48, so old and new videos compare fairly", 6, 720),
             limit=number("how many", 1, 60)), figures),
    Tool("ideas", "The owner's idea bank, the best rated first.", obj(brand=_brand, limit=number("how many", 1, 100)), ideas),
    Tool("used_before", "Which sound effects, music, hooks and clips were used in earlier videos, how often and where.",
         obj(text=text("words from the name, file or hook"), kind=choice("only this kind", "any", "effect", "music", "hook", "clip"), video=text("only this video's", 120), limit=number("how many", 1, 200)), used_before),
    Tool("clips", "Find raw game clips by place, save number and what is in them (“Harbor night boss”), with a frame of each and where they were used.",
         obj(text=text("words from place, content, note or file name"), game=text("only this game", 60), place=text("only this place", 80), save=number("only this save number"), unused=flag("true: only clips no cut list used"),
             picture=flag("false: no picture"), limit=number("how many", 1, 60), skip=number("leave out the first ones")), clips),
    Tool("clip_note", "Note raw clips: file, place, save number, words for what is in it. With a number: change or remove one. The files stay where they are.",
         obj(("clips",), clips=many("the clips", obj(number=number("the clip's number, to change it", 1), file=path("the video"), **_when, game=text("the game", 60), place=text("the place, such as Harbor", 80), save=number("save number"), words=text("what is in it: “night, boss, 3 towers fall”", 400),
                                                     note=text("a note", 400), remove=flag("true: take it off the list")), 200)), clip_note, changes=True, now=_clips_now),
    Tool("draft_versions", "Versions of one video side by side: the same moments in columns, what looks different, and what the owner said about each. By id of a draft, or your own files.",
         obj(id=_id, files=many("or 2 to 6 videos, the oldest first", path("a video"), 6, 2), columns=number("how many moments (without: 8)", 3, 12), times=many("or exactly these seconds", decimal("second", 0, 3600), 12), to=_pic), draft_versions, long=True),
    Tool("cut_list", "Make a film from a list: clips with in and out, texts with times, sounds with times, and music that runs through. dry_run checks everything first. Takes minutes: use background.",
         obj(("clips",), clips=many("in the order they are shown", obj(file=path("a video or picture"), number=number("or a clip's number from `clips`", 1), **_when, seconds=decimal("or: this long in the film (pictures need it)", 0.05, 180), speed=decimal("2 = twice as fast", 0.25, 8),
                                                                       fit=choice("cover fills the picture (cuts off), blur or bars show all of it", "cover", "blur", "bars"), zoom=decimal("closer: 1 to 4", 1, 4), focus_x=decimal("what stays in view when cut off: 0 left, 100 right", 0, 100),
                                                                       focus_y=decimal("0 top, 100 bottom", 0, 100), gain_db=_gain, mute=flag("true: without its own sound")), 80),
             texts=many("texts over the film", obj(("text", "at"), text=text("the words; a line break is kept", 200), at=decimal("from this second", 0, MOST), to=decimal("to this second (without: the end)", 0, MOST), place=choice("where (without: low)", "top", "middle", "low"),
                                                   y=decimal("or the middle of the text, in percent from the top", 3, 97), size=decimal("height of the letters, percent of the width (without: 7)", 2, 20), width=decimal("at most this wide, percent (without: 74)", 20, 96), colour=_colour,
                                                   style=choice("outline, or a box behind it", "outline", "box"), ground=_colour), 80),
             sounds=many("sounds at their times", obj(("sound", "at"), sound=_sound, at=decimal("starts at this second", 0, MOST), gain_db=_gain, **_when, pitch=decimal("semitones", -36, 36), speed=decimal("tempo", 0.25, 4), fade_in=decimal("seconds", 0, 30), fade_out=decimal("seconds", 0, 30)), 200),
             music=obj(("sound",), sound=_sound, start=decimal("begin the piece at this second", 0, 3600), gain_db=decimal("dB against the rest (without: -10)", -60, 20), fade_in=decimal("seconds", 0, 30), fade_out=decimal("seconds (without: 1)", 0, 30)),
             shape=choice("without: 9:16", *SIZES), fps=number("frames a second (without: 30)", 12, 60), half_size=flag("true: half the size, for a quick look"), loudness=decimal("LUFS over the whole film (without: -14)", -40, -8), dry_run=flag("true: only check"),
             to=path("the new film, .mp4 or .mov (without: the results folder)"), overwrite=flag("true: write over a file that is there; the old one is kept"), any_licence=flag("true: also sounds we may not use, for a draft; the result is marked")), cut_list, changes=True, long=1800, now=WRITTEN),
    Tool("platform_preview", "How a video looks in TikTok, YouTube Shorts and Instagram Reels: their buttons and caption drawn on top, and which texts lie under them. A picture, or a short film without sound.",
         obj(file=path("a video or picture"), id=_id, platform=choice("without: all three", "all", *ZONES), at=decimal("the moment, s", 0, 3600), caption=text("the caption of the post", 2200), name=text("the account's name", 40), sound=text("the name of the music", 80),
             texts=many("where texts stand, in percent of the picture (without: known from cut_list, else guessed)", obj(("left", "top", "right", "bottom"), text=text("the words", 200), left=decimal("%", 0, 100), top=decimal("%", 0, 100), right=decimal("%", 0, 100), bottom=decimal("%", 0, 100)), 40),
             film=flag("true: also a short film with the buttons on top (one platform)"), start=decimal("the film begins here, s", 0, 3600), seconds=decimal("length of the film (without: 8)", 1, 15), to=_pic), platform_preview, long=True),
]
