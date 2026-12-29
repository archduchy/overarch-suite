#!/usr/bin/env python3
'Details left out.'
import base64
import copy
import json
import os
import re
import threading
import time
from pathlib import Path

class _Lock:
    """One writer of the store at a time: between the threads of this app, and between the app and its beta (a locked
    byte in .pixelhub/feedback.lock, which Windows frees by itself when a program ends)."""
    def __init__(self):
        self.r, self.n, self.f = threading.RLock(), 0, None

    def __call__(self, root):
        self.root = root
        return self

    def __enter__(self):
        self.r.acquire()
        self.n += 1
        if self.n == 1:
            try:
                import msvcrt
                self.f = open(ddir(self.root) / "feedback.lock", "a+b")
                for _ in range(100):
                    try:
                        self.f.seek(0)
                        msvcrt.locking(self.f.fileno(), msvcrt.LK_NBLCK, 1)
                        break
                    except OSError:
                        time.sleep(0.03)
            except (ImportError, OSError):
                pass

    def __exit__(self, *a):
        self.n -= 1
        if not self.n and self.f:
            try:
                import msvcrt
                self.f.seek(0)
                msvcrt.locking(self.f.fileno(), msvcrt.LK_UNLCK, 1)
            except (ImportError, OSError):
                pass
            self.f.close()
            self.f = None
        self.r.release()


LOCK = _Lock()
LAST = {}                                            # str(root) -> the last scan, to name rounds
MORE = {}                                            # str(root) -> {"req", "cards"} of the last scan (pixelextra)
REASONS = ["gap", "warp", "face distorts", "cut off", "too fast", "too slow", "too much", "too little", "jumps",
           "wrong pixels"]
MARKS = ("approved", "rejected")
LOG_KEEP = 400
ANSWER = re.compile(r"^\s*(?:[-*]\s*)?(n\d+)\s*[:=]\s*(fixed|done|not done|not fixed|question)\b[\s:,-]*(.*)$", re.I)


def now():
    return time.strftime("%Y-%m-%d %H:%M")


def ddir(root):
    d = Path(root) / ".pixelhub"
    d.mkdir(exist_ok=True)
    return d


def akey(a):
    """An animation's name in the store: its folder under output/ and its export name."""
    return f"{a['where']}/{a['name']}"


# ---------------------------------------------------------------- the store
def _blank():
    return {"v": 1, "next": 1, "notes": [], "marks": {}, "seen": None, "pins": [], "archive": [], "chains": [],
            "sent": {}, "chars": [], "known": None, "log": [], "drops": []}


def load(root):
    """The store; a damaged file is kept beside it under another name, never overwritten."""
    p, d = ddir(root) / "feedback.json", _blank()
    try:
        got = json.loads(p.read_text(encoding="utf-8"))
        if not isinstance(got, dict):
            raise ValueError("not a store")
    except FileNotFoundError:
        return d
    except ValueError:
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
            os.replace(p, p.with_name(f"feedback.broken-{time.strftime('%Y%m%d-%H%M%S')}.json"))
        except OSError:
            text = ""
        got = _json(p.with_name("feedback.bak.json"))      # the state before the last change
        for n in ("answers.md", "REVIEW.md"):
            try:
                text += p.with_name(n).read_text(encoding="utf-8", errors="replace")
            except OSError:
                pass
        d["next"] = 1 + max([0] + [int(x) for x in re.findall(r"\bn(\d{1,6})\b", text)])   # an old answer never fits a new note
        if isinstance(got, dict) and got:
            nx = d["next"]
            for k, v in _blank().items():
                if k in got and (v is None or isinstance(got[k], type(v))):
                    d[k] = got[k]
            d["next"] = max(nx, d["next"])
        event(d, "note", "The notes file was damaged. " + ("The copy from just before the last change is in use." if got else "It was set aside; the notes start empty."))
        save(root, d)
        return d
    for k, v in d.items():
        if k in got and (v is None or isinstance(got[k], type(v))):
            d[k] = got[k]
    return d


def _write(p, text):
    tmp = p.with_name(p.name + f".{os.getpid()}.tmp")
    tmp.write_text(text, encoding="utf-8")
    for i in range(20):                              # a session may be reading the old one
        try:
            return os.replace(tmp, p)
        except PermissionError:
            time.sleep(0.05)
    os.replace(tmp, p)


def save(root, d):
    d["log"] = d["log"][-LOG_KEEP:]
    p = ddir(root) / "feedback.json"
    try:
        if p.is_file():
            _write(p.with_name("feedback.bak.json"), p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    _write(p, json.dumps(d, ensure_ascii=False, indent=1))
    _write(ddir(root) / "REVIEW.md", review_text(root, d))


def event(d, kind, text, **more):
    d["log"].append({"t": now(), "k": kind, "text": text, **more})


def answers(root):
    """{note id: {"state": "fixed" | "not done" | "question", "text"}} from answers.md; the last line of a note wins."""
    out = {}
    try:
        lines = (ddir(root) / "answers.md").read_text(encoding="utf-8-sig", errors="replace").splitlines()
    except OSError:
        return out
    for x in lines:
        m = ANSWER.match(x)
        if m:
            st = m.group(2).lower()
            st = {"done": "fixed", "not fixed": "not done"}.get(st, st)
            out[m.group(1).lower()] = {"state": st, "text": m.group(3).strip()[:600]}
    return out


def builds(root):
    out = []
    for p in sorted((ddir(root) / "builds").glob("*.json")):
        try:
            b = json.loads(p.read_text(encoding="utf-8-sig"))
            st = str(b.get("state", "")).lower()
            if st in ("building", "done", "failed"):
                out.append({"name": p.stem, "anim": str(b.get("anim") or p.stem)[:80], "state": st,
                            "since": str(b.get("since") or "")[:20], "text": str(b.get("text") or "")[:300],
                            "old": time.time() - p.stat().st_mtime > 6 * 3600})
        except (OSError, ValueError, AttributeError):
            continue
    return out


# ---------------------------------------------------------------- rounds and the file the sessions read
def rounds(root):
    """{animation key: [{"key": "" (current) or "prev3", "v", "date", "frames", "ms", "where"}]} of the last scan."""
    out = {}
    for a in LAST.get(str(root)) or []:
        out[akey(a)] = [{"key": k, "v": e["v"], "date": e["date"], "frames": e.get("frames"), "ms": e.get("ms"), "where": e["where"]}
                        for k, e in [("", a)] + [(v["key"], v) for v in a.get("versions") or []] + [(v["suffix"], v) for v in a.get("variants") or []]]
    return out


def _round_name(rs, v, date=""):
    r = next((r for r in rs or [] if r["v"] == v), None)
    if not r:
        return f"a round that is gone ({date})" if date else "a round that is gone"
    return f"the current round ({r['date']})" if not r["key"] else f"{r['key']} ({r['date']})"


def note_line(n, rs, ans):
    a, b = n["a"] + 1, n["b"] + 1
    s = f"- **{n['id']}** " + (f"frame {a}" if a == b else f"frames {a}-{b}")
    s += f" ({n['ms0'] / 1000:.2f}" + (f"-{n['ms1'] / 1000:.2f}" if a != b else "") + " s)"
    if n.get("part"):
        s += f", part {n['part']}"
    if n.get("box"):
        x, y, w, h = n["box"]
        s += f", box x {x}-{x + w - 1} y {y}-{y + h - 1} (art pixels)"
    s += f", seen in {_round_name(rs, n['v'], n.get('date', ''))}"
    what = "; ".join([x for x in [", ".join(n.get("reasons") or []), " ".join((n.get("text") or "").split())] if x])
    s += f": {what or 'look at this'}"
    r = ans.get(n["id"])
    if r:
        s += f"\n  - answered: {r['state']}" + (f" - {r['text']}" if r["text"] else "")
    return s


def anim_text(root, d, key, ans=None, rs=None):
    """The open notes and the mark of one animation, as text."""
    ans, rs = answers(root) if ans is None else ans, rounds(root) if rs is None else rs
    mine = rs.get(key) or []
    folder, _, name = key.rpartition("/")
    out = [f"## {name} (output/{folder}/)"]
    marks = d["marks"].get(key) or {}
    cur = marks.get(mine[0]["v"]) if mine else None
    if cur:
        out.append(f"The current round is **{cur['mark']}** by the owner ({cur['t']}).")
    elif mine:
        old = [(r, marks[r["v"]]) for r in mine[1:] if r["v"] in marks]
        out.append("The current round is not judged yet." + (f" Last judged: {old[0][0]['key']}, {old[0][1]['mark']}." if old else ""))
    ns = [n for n in d["notes"] if n["anim"] == key and n["status"] == "open"]
    out += [note_line(n, mine, ans) for n in ns] or ["No open notes."]
    return "\n".join(out)


def review_text(root, d):
    ans, rs = answers(root), rounds(root)
    keys = {n["anim"] for n in d["notes"] if n["status"] == "open"} | {k for k, m in d["marks"].items() if m}
    keys = sorted(keys, key=lambda k: (not any(n["anim"] == k and n["status"] == "open" for n in d["notes"]), k))
    head = f"""# Review by the owner

Written by Easel ({now()}); do not edit, it is written new after every change. Read it before you build.
Frames are counted from 1, as the hub shows them. Times are from the start of the animation. Boxes are in art pixels,
from the top left of the canvas.

Answer in `.pixelhub/answers.md`, one line per note; only the owner closes a note:
`n12: fixed in prev21 - what was done`   `n13: not done - why`   `n14: question - what`
"""
    if d["drops"]:
        head += "\n## Drawings dropped in the app\nMeasured only (shape, background, copies). Look at each one before you use it, then close or redo its card.\n"
        head += "".join(f"- {x['t']} `{x['name']}` ({x['card']}): {'filed in source/' if x['ok'] else 'sent back to source/rejected/'}"
                        f"{', although the check said no' if x.get('forced') else ''}"
                        f"{', PASTED, NOT EXACT: its pixels may differ from the saved picture, so do not measure or cut from it before the owner gives the file' if x.get('pasted') else ''}{'. ' + x['text'] if x['text'] else ''}\n" for x in d["drops"][-20:][::-1])
    return head + "\n" + ("\n\n".join(anim_text(root, d, k, ans, rs) for k in keys) or "Nothing marked and no open notes.") + "\n"


# ---------------------------------------------------------------- the hub's hooks
def stamp(root):
    """What the sessions write for the page, for the hub's fingerprint (names, sizes and dates)."""
    out, d = [], Path(root) / ".pixelhub"
    for p in [d / "answers.md", *sorted((d / "builds").glob("*.json")), *sorted((Path(root) / "output").glob("*/round.json")),
              *sorted((Path(root) / "output").glob("*/checks.json"))]:
        try:
            st = p.stat()
            out.append(f"{p.parent.name}/{p.name}|{st.st_mtime_ns}|{st.st_size}")
        except OSError:
            pass
    return "\n".join(out)


def _news(d, s):
    """Write into the activity list what this scan found that the last one did not. True: the store changed."""
    anims = [a for a in s["animations"] + s["tests"]]
    know = {"r": {akey(a): a["v"] for a in anims},
            "g": {x["name"]: x["state"] for g in s["groups"] + [{"requests": s["fixes"]}] for r in g["requests"] for x in r["results"]}}
    was = d["known"]
    if d["seen"] is None:                            # the first start with this version: nothing counts as new
        d["seen"] = dict(know["r"])
    if was == know:
        return False
    if isinstance(was, dict):
        for a in anims:
            if was.get("r", {}).get(akey(a)) != a["v"]:
                event(d, "render", f"{a['name']}: new render ({a['date']})", anim=akey(a))
        for n, st in know["g"].items():
            if st != was.get("g", {}).get(n) and st in ("saved", "rejected"):
                event(d, st, f"{n}: " + ("saved in source/" if st == "saved" else "failed the check"))
    d["known"] = know
    return True


def public(root, d):
    ans = answers(root)
    return {"notes": [dict(n, answer=ans.get(n["id"])) for n in d["notes"]], "marks": d["marks"], "seen": d["seen"] or {},
            "pins": d["pins"], "archive": d["archive"], "chains": d["chains"], "sent": d["sent"], "reasons": REASONS,
            "builds": builds(root), "log": d["log"][-200:], "chars": d["chars"], "drops": {x["name"]: x for x in d["drops"]},
            "check": (Path(root) / "tools" / "checkcut.py").is_file(), **MORE.get(str(root), {})}


def _extra():
    try:
        import pixelextra
        return pixelextra
    except ImportError:
        return None


def setup(root, hub):
    """Called before every scan."""
    x = _extra()
    if x:
        with LOCK(root):
            x.setup(root, hub)


def state(root, s, files=None, hub=None):
    """Called at the end of every scan with what the page will get; returns its "more" part."""
    x = _extra()
    if x and hub:
        MORE[str(root)] = {"req": x.requests(root, hub, s, files), "cards": x.cards(root, hub, s["animations"] + s["tests"], files)}
        if files is not None:
            files.update(x.CLIPS)                    # reference clips that are open keep working after a scan
    with LOCK(root):
        LAST[str(root)] = s["animations"] + s["tests"]
        d = load(root)
        first = not (ddir(root) / "REVIEW.md").is_file()
        if _news(d, s) or first:
            save(root, d)
        else:                                        # a new answer, or a round that moved to prev<n>
            f, text = ddir(root) / "REVIEW.md", review_text(root, d)
            body = lambda t: re.sub(r"\d{4}-\d\d-\d\d \d\d:\d\d", "", "\n".join(t.splitlines()[:6])) + "\n".join(t.splitlines()[6:])
            if body(f.read_text(encoding="utf-8", errors="replace")) != body(text):
                _write(f, text)
        return public(root, d)


# ---------------------------------------------------------------- what the page asks for
def _anim(root, key):
    a = next((a for a in LAST.get(str(root)) or [] if akey(a) == key), None) if isinstance(key, str) else None
    if not a:
        raise ValueError("unknown animation")
    return a


def _int(v, lo, hi):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not lo <= v <= hi:
        raise ValueError("a number is out of range")
    return int(v)


def _reasons(v):
    return [str(x)[:40] for x in v][:12] if isinstance(v, list) else []


def note_add(root, d, b):
    a = _anim(root, b.get("anim"))
    f0, f1 = _int(b.get("a"), 0, 99999), _int(b.get("b"), 0, 99999)
    m0, m1 = _int(b.get("ms0"), 0, 1e8), _int(b.get("ms1"), 0, 1e8)
    box = b.get("box")
    if box is not None:
        if not isinstance(box, list) or len(box) != 4:
            raise ValueError("a box has four numbers")
        box = [_int(x, 0, 8192) for x in box]
        if not (box[2] and box[3]):
            raise ValueError("the box is empty")
    n = {"id": f"n{d['next']}", "anim": akey(a), "v": str(b.get("v") or a["v"])[:60], "date": str(b.get("date") or a["date"])[:20],
         "a": min(f0, f1), "b": max(f0, f1), "ms0": min(m0, m1), "ms1": max(m0, m1), "part": str(b.get("part") or "")[:60],
         "box": box, "reasons": _reasons(b.get("reasons")), "text": str(b.get("text") or "").strip()[:2000], "t": now(), "status": "open"}
    d["next"] += 1
    d["notes"].append(n)
    event(d, "note", f"{a['name']}: note {n['id']}", anim=akey(a))
    return {"id": n["id"]}


def note_set(root, d, b):
    n = next((n for n in d["notes"] if n["id"] == b.get("id")), None)
    if not n:
        raise ValueError("unknown note")
    if "status" in b:
        if b["status"] not in ("open", "closed"):
            raise ValueError("open or closed")
        n["status"] = b["status"]
        n["closed"] = now() if b["status"] == "closed" else ""
    if "text" in b:
        n["text"] = str(b["text"]).strip()[:2000]
    if "reasons" in b:
        n["reasons"] = _reasons(b["reasons"])


def note_del(root, d, b):
    if not any(n["id"] == b.get("id") for n in d["notes"]):
        raise ValueError("unknown note")
    d["notes"] = [n for n in d["notes"] if n["id"] != b["id"]]


def mark(root, d, b):
    a, m, v = _anim(root, b.get("anim")), b.get("mark"), b.get("v")
    if m not in MARKS and m != "":
        raise ValueError("approved, rejected or nothing")
    if not any(e["v"] == v for e in [a] + (a.get("versions") or []) + (a.get("variants") or [])):
        raise ValueError("that round is gone")
    ms = d["marks"].setdefault(akey(a), {})
    if m:
        ms[v] = {"mark": m, "t": now()}
        event(d, "mark", f"{a['name']}: {m}", anim=akey(a))
    else:
        ms.pop(v, None)
    (d["seen"] or {}).update({akey(a): a["v"]} if v == a["v"] else {})


def marks(root, d, b):
    """One mark for several animations: all of them or none (an error on the way saves nothing)."""
    its = b.get("items")
    if not isinstance(its, list) or not 0 < len(its) <= 500 or not all(isinstance(i, dict) for i in its):
        raise ValueError("nothing chosen")
    for i in its:
        mark(root, d, {"anim": i.get("anim"), "v": i.get("v"), "mark": b.get("mark")})


def seen(root, d, b):
    d["seen"] = d["seen"] or {}
    for k in (b.get("anims") if isinstance(b.get("anims"), list) else [b.get("anim")])[:500]:
        a = _anim(root, k)
        d["seen"][akey(a)] = a["v"]


def flag(root, d, b):
    k, a = b.get("kind"), _anim(root, b.get("anim"))
    if k not in ("pins", "archive"):
        raise ValueError("pins or archive")
    d[k] = [x for x in d[k] if x != akey(a)] + ([akey(a)] if b.get("on") else [])


def _json(p):
    try:
        x = json.loads(p.read_text(encoding="utf-8-sig"))
        return x if isinstance(x, dict) else {}
    except (OSError, ValueError):
        return {}


def _cols(v):
    return [[int(c) & 255 for c in x[:3]] for x in v if isinstance(x, list) and len(x) >= 3][:4096] if isinstance(v, list) else []


def info(root, hub, b):
    """What a build wrote beside an export: its palette, round.json and checks.json. b["id"]: a file id of the scan."""
    with hub.LOCK:
        p = hub.STATE["files"].get(b.get("id")) if isinstance(b.get("id"), str) else None
    if not p:
        raise ValueError("unknown export")
    sheet = _json(p.parent / f"{hub._group_name(p.stem)}_sheet.json")
    base = _json(Path(root) / "layers" / "shared" / "palette.json").get("palette")
    return {"palette": _cols(sheet.get("palette")), "base": _cols(base), **beside(root, p)}


def beside(root, p):
    """round.json and checks.json of the export p."""
    d = p.parent
    rd, ck = _json(d / "round.json"), _json(d / "checks.json")
    rows = []
    for c in ck.get("checks") if isinstance(ck.get("checks"), list) else []:
        if isinstance(c, dict) and c.get("name"):
            box = c.get("box")
            rows.append({"name": str(c["name"])[:80], "ok": bool(c.get("ok")), "text": str(c.get("text") or "")[:300],
                         "frame": c["frame"] if isinstance(c.get("frame"), int) else None,
                         "box": box if isinstance(box, list) and len(box) == 4 and all(isinstance(x, int) for x in box) else None})
    lst = lambda v: [str(x)[:300] for x in v][:20] if isinstance(v, list) else [v[:300]] if isinstance(v, str) else []
    stale = []
    for x in lst(rd.get("inputs")):                  # a drawing or script changed after this render
        q = (Path(root) / x).resolve()
        try:
            if Path(root).resolve() in q.parents and q.stat().st_mtime > p.stat().st_mtime + 2:
                stale.append(x)
        except OSError:
            continue
    beats = [{"frame": x["frame"], "name": str(x.get("name") or "")[:40]} for x in rd.get("beats") or [] if isinstance(x, dict) and isinstance(x.get("frame"), int)] \
        if isinstance(rd.get("beats"), list) else []
    return {"changed": lst(rd.get("changed")), "answers": lst(rd.get("answers")), "beats": beats, "stale": stale, "checks": rows, "hasChecks": bool(ck)}


def shots(root):
    d = Path(root) / "exports"
    d.mkdir(exist_ok=True)
    return d


def free_name(d, stem, *exts):
    """A file name in d that is not taken (with none of the endings), taken at once: nothing is ever written over."""
    ext = exts[0]
    stem = re.sub(r"[^\w.-]+", "-", str(stem)).strip("-.")[:90] or "frame"
    p, k = d / f"{stem}{ext}", 1
    while True:
        try:
            if not any(p.with_name(p.name[:len(p.name) - len(ext)] + e).exists() for e in exts):
                open(p, "x").close()
                return p
        except FileExistsError:
            pass
        k += 1
        p = d / f"{stem}-{k}{ext}"


def save_png(root, hub, b):
    """A picture the page made (one frame, a contact sheet): into exports/, and with copy also on the clipboard."""
    raw = base64.b64decode(str(b.get("png") or "").partition(",")[2], validate=True)
    if raw[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a PNG")
    p = free_name(shots(root), b.get("name"), ".png")
    p.write_bytes(raw)
    if b.get("copy"):
        hub.copy_files([p])
    return {"file": p.name, "folder": "exports"}


# ---------------------------------------------------------------- taking back (Ctrl+Z): marks, notes, pictures put on a request
UNDO = {}                                            # str(root) -> the last steps, oldest first; gone when Easel is closed
UNDO_KEEP = 20
UNDOABLE = ("mark", "marks", "note.set", "note.del")


def remember(root, step):
    UNDO[str(root)] = UNDO.get(str(root), [])[-(UNDO_KEEP - 1):] + [step]


def _step(root, path, old, d):
    """What one change made different, exactly: enough to put it back, and to see whether something else touched it since."""
    its, seen = [], []
    for k in {**old["marks"], **d["marks"]}:
        p, q = old["marks"].get(k) or {}, d["marks"].get(k) or {}
        its += [{"mark": (k, v), "was": p.get(v), "now": q.get(v), "had": k in old["marks"]} for v in {**p, **q} if p.get(v) != q.get(v)]
        a, c = (old["seen"] or {}).get(k), (d["seen"] or {}).get(k)
        if a != c:
            seen.append((k, a, c))
    now_, ans = {n["id"]: n for n in d["notes"]}, answers(root)
    its += [{"note": n["id"], "was": n, "now": now_.get(n["id"]), "ans": ans.get(n["id"])} for n in old["notes"] if now_.get(n["id"]) != n]
    if not its:
        return None
    names = {akey(a): a["name"] for a in LAST.get(str(root)) or []}
    if path in ("mark", "marks"):
        i = its[0]
        say = lambda e: e["mark"] if e else "no mark"
        what = f"{names.get(i['mark'][0], i['mark'][0])}: {say(i['was'])} again, not {say(i['now'])}" if len(its) == 1 else f"The marks of {len(its)} animations are as before"
    else:
        n = its[0]["was"]
        what = f"Note {n['id']} of {names.get(n['anim'], n['anim'])} is {'back' if path == 'note.del' else n['status'] + ' again'}"
    return copy.deepcopy({"what": what, "items": its, "seen": seen, "log": d["log"][len(old["log"]):]})


def undo(root, hub, d):
    """Take the last step back, all of it or nothing: when a session or another window changed the same thing since, it says so
    and changes nothing."""
    steps = UNDO.get(str(root)) or []
    if not steps:
        return {"none": True}
    s = steps.pop()
    if "drop" in s:
        _extra().drop_undo(root, hub, d, s["drop"])
        return {"undone": s["what"], "files": True}
    ans, notes = answers(root), {n["id"]: n for n in d["notes"]}
    for i in s["items"]:
        if "mark" in i:
            if (d["marks"].get(i["mark"][0]) or {}).get(i["mark"][1]) != i["now"]:
                raise ValueError("That mark was changed since, so nothing was taken back.")
        elif notes.get(i["note"]) != i["now"] or ans.get(i["note"]) != i["ans"]:
            raise ValueError(f"Note {i['note']} was changed since, so nothing was taken back.")
    for i in s["items"]:
        if "mark" in i:
            k, v = i["mark"]
            ms = d["marks"].setdefault(k, {})
            if i["was"]:
                ms[v] = i["was"]
            else:
                ms.pop(v, None)
            if not ms and not i["had"]:
                del d["marks"][k]
        else:
            num = lambda n: int(n["id"][1:])
            d["notes"] = sorted([n for n in d["notes"] if n["id"] != i["note"]] + [i["was"]], key=num)
    for k, was, was_now in s["seen"]:
        if (d["seen"] or {}).get(k) == was_now:
            d["seen"] = {**(d["seen"] or {}), k: was}
            if was is None:
                del d["seen"][k]
    for e in s["log"]:
        if e in d["log"]:
            d["log"].remove(e)
    return {"undone": s["what"]}


CHANGES = {"note.add": note_add, "note.set": note_set, "note.del": note_del, "mark": mark, "marks": marks, "seen": seen, "flag": flag}
ASKS = {"info": info, "png": save_png}


def handle(path, body, root, hub):
    """One POST to /api/more/<path>. Returns (status, answer)."""
    if not isinstance(body, dict):
        return 400, {"error": "bad request"}
    x = _extra()
    changes, asks = {**CHANGES, **(x.CHANGES if x else {})}, {**ASKS, **(x.ASKS if x else {})}
    try:
        if path in changes:
            with LOCK(root):
                d = load(root)
                old = copy.deepcopy(d) if path in UNDOABLE else None
                r = changes[path](root, d, body) or {}
                save(root, d)
                step = old and _step(root, path, old, d)
                if step:
                    remember(root, step)
                return 200, {"ok": True, **r, "more": public(root, d)}
        if path == "undo":
            with LOCK(root):
                d = load(root)
                r = undo(root, hub, d)
                if not r.get("none"):
                    save(root, d)
                return 200, {"ok": True, **r, "more": public(root, d)}
        if path == "copy-feedback":
            with LOCK(root):
                text = anim_text(root, load(root), akey(_anim(root, body.get("anim"))))
            hub.copy_text(text)
            return 200, {"ok": True, "chars": len(text), "text": text}
        if path in asks:
            return 200, {"ok": True, **(asks[path](root, hub, body) or {})}
    except (ValueError, OSError) as e:
        return 400, {"error": str(e)}
    return 404, {"error": "not found"}


def page_parts():
    """(css, js) for the hub's page."""
    css, js = [], []
    for name in ("pixelreview", "pixelextra"):
        try:
            m = __import__(name)
        except ImportError:
            if name == "pixelreview":                # it declares MORE: without it the page runs without all of this
                raise
            continue
        css.append(m.CSS)
        js.append(m.JS)
    return "\n".join(css), "\n".join(js)
