"""A scripted match: a plan as data becomes ready Luau and an ordered list of Studio calls; what comes back becomes a verdict per
check, numbers, errors and all photos in one picture, kept as a playtest of that save (playtests, before_publish).

A session runs the calls in its own playtest. No tool here talks to Studio. Plans and runs are in data/link/matches/<place id>.json."""
from __future__ import annotations

import json
import re
import secrets
import statistics
import time

from .. import folders, pics
from ..placekit import luau
from ..safe import Refused, check, choice, decimal, flag, line, many, number, obj, path, text, when
from ..tool import Tool
from .marquee_games import playtest_note
from .marquee_places import GAME, PLACE
from .marquee_store import Turn, full, listed, load, place_of, save, store, words
from .marquee_views import look

RUNS, OPEN = 200, 20
CALL_SECONDS = 45     # one execute_luau call; longer ones were cut off by the connection
ANSWER_CAP = 4_000_000
LUAU = ("wait", "until", "check", "run")
IS = ("==", "~=", ">=", "<=", ">", "<", "near", "has")
STILL = (".png", ".jpg", ".jpeg", ".webp", ".bmp")
PHOTOS = 40
NEEDS = {"wait": ("seconds",), "until": ("when",), "check": ("value",), "run": ("code",), "keys": ("keys",), "click": (), "go": (), "photo": ()}


# ---- the plan --------------------------------------------------------------------------------------------------------------------
def _plan(d) -> dict:
    """The plan, checked. Every fault is said with its step."""
    bad = []
    steps = []
    for n, s in enumerate(d["steps"], 1):
        do = s["do"]
        here = f"step {n} ({do})"
        s = {**s}
        bad += [f"{here} needs `{k}`" for k in NEEDS[do] if k not in s]
        if do == "until":
            s.setdefault("seconds", 20)
        if do in ("wait", "until") and s.get("seconds", 0) > CALL_SECONDS:
            bad.append(f"{here}: at most {CALL_SECONDS} seconds in one step; use two")
        if do == "check":
            if "want" in s and "want_text" in s:
                bad.append(f"{here}: give `want` or `want_text`, not both")
            if "want" not in s and "want_text" not in s and "is" in s:
                bad.append(f"{here}: `is` needs `want` (a number) or `want_text`")
            s.setdefault("is", "==")
            s["want"] = s.get("want", s.pop("want_text", True))
            if s["is"] in (">=", "<=", ">", "<", "near") and type(s["want"]) not in (int, float):
                bad.append(f"{here}: `{s['is']}` needs a number in `want`")
        if do == "click" and not ("target" in s or "x" in s and "y" in s):
            bad.append(f"{here} needs `target` (such as LocalPlayer.PlayerGui.Menu.Play) or `x` and `y`")
        if do == "go" and not ("target" in s or all(k in s for k in "xyz")):
            bad.append(f"{here} needs `target` or `x`, `y` and `z`")
        if do in LUAU:
            s.setdefault("side", "server")
        steps.append(s)
    names = [m["name"] for m in d.get("measures", [])]
    if len(set(names)) < len(names):
        bad.append("two measures have the same name")
    if not any(s["do"] in ("check", "until") for s in steps):
        bad.append("the plan checks nothing: add a `check` or an `until`")
    if (n := sum(s["do"] == "photo" for s in steps)) > PHOTOS:
        bad.append(f"{n} photos, at most {PHOTOS} in one plan")
    if bad:
        raise Refused("The plan can't be used: " + "; ".join(bad[:12]) + ".")
    return {"name": words(d["name"], 80), "steps": steps, "measures": [{"side": "server", "every": 1, **m} for m in d.get("measures", [])]}


def _what(s: dict) -> str:
    if s.get("about"):
        return line(s["about"], 100)
    do = s["do"]
    if do == "check":
        return line(f"{s['value']} {s['is']} {json.dumps(s['want'])}", 100)
    return line({"until": f"until {s.get('when')}", "wait": f"wait {s.get('seconds')} s", "run": "run " + " ".join(str(s.get("code")).split()), "photo": "photo"}.get(do, do + " " + str(s.get("target") or s.get("keys") or "")), 100)


# ---- the store -------------------------------------------------------------------------------------------------------------------------
def _file(p):
    return store("matches", f"{p['id']}.json")


def _book(p) -> dict:
    with Turn(store("matches")):
        d = load(_file(p))
    if d.get("damaged"):
        raise Refused(f"The list of matches was damaged and lies aside as {d['damaged']}. The playtests noted from it are still there (playtests).")
    return {"plans": {}, "open": {}, "runs": [], **d}


def _keep(p, change) -> None:
    with Turn(store("matches")):
        d = load(_file(p))
        if d.get("damaged"):
            raise Refused(f"The list of matches was damaged and lies aside as {d['damaged']}. Nothing was noted.")
        d = {"plans": {}, "open": {}, "runs": [], **d}
        change(d)
        save(_file(p), d)


# ---- starting ------------------------------------------------------------------------------------------------------------------------------
def _calls(plan: dict) -> list[tuple]:
    """The steps as calls: Luau steps of one side that follow each other are one call, up to CALL_SECONDS of waiting."""
    out: list[tuple] = []
    for n, s in enumerate(plan["steps"], 1):
        if s["do"] not in LUAU:
            out.append((s["do"], n, s))
            continue
        long = s.get("seconds", 0) if s["do"] in ("wait", "until") else 1
        if out and out[-1][0] == "luau" and out[-1][1] == s["side"] and out[-1][3] + long <= CALL_SECONDS:
            out[-1] = ("luau", s["side"], [*out[-1][2], (n, s)], out[-1][3] + long)
        else:
            out.append(("luau", s["side"], [(n, s)], long))
    return out


def match_start(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    who = words(a["who"], 80)
    if sum(k in a for k in ("plan", "file", "name")) != 1:
        raise Refused("Give one of: `plan`, `file` (the plan as a .json), or `name` (a plan this place has run before).")
    if "name" in a:
        had = _book(p)["plans"]
        d = had.get(a["name"].lower())
        if not d:
            raise Refused(f"No plan “{line(a['name'], 60)}” was used in {full(g, p)} yet." + (f" There are: {', '.join(x['name'] for x in had.values())}." if had else ""))
    else:
        d = a.get("plan")
        if "file" in a:
            real = folders.read_path(a["file"], (".json",))
            if real.stat().st_size > 300_000:
                raise Refused("That plan is larger than 300 KB.")
            try:
                d = json.loads(real.read_text("utf-8-sig"))
            except ValueError as e:
                raise Refused(f"{real.name} is no JSON that can be read ({line(e, 100)}).") from None
            check(PLAN, d, "plan")
        d = _plan(d)
    run = secrets.token_hex(3)
    sides = sorted({m["side"] for m in d["measures"]} | {s["side"] for s in d["steps"] if s["do"] in LUAU})
    top = folders.write_folder(a.get("to"), f"match-{p['id']}-{run}")
    steps, k, photos = [], 0, []

    def put(side, some, first=False, last=False):
        nonlocal k
        k += 1
        code = luau.match_call(run, k, side, some, [m for m in d["measures"] if m["side"] == side], first, last)
        folders.write(str(top / f"call-{k:02d}.luau"), code)
        steps.append(f"execute_luau ({side.capitalize()}) call-{k:02d}.luau; write its answer as it is to answer-{k:02d}.txt")

    steps.append('start_stop_play {"studio_id": "<id>", "is_start": true}, then wait until get_studio_state shows Client and Server')
    for side in sides:
        put(side, [], first=True)
    for c in _calls(d):
        if c[0] == "luau":
            put(c[1], c[2])
            continue
        do, n, s = c
        base = {"studio_id": "<id>", "datamodel_type": "Client"}
        if do == "photo":
            photos.append(n)
            steps.append(f"step {n}, {_what(s)}: screen_capture {json.dumps({**base, 'capture_id': f'step{n}'})}, alone in its message; copy the picture to step-{n}.jpg")
        elif do == "keys":
            steps.append(f"step {n}: user_keyboard_input {json.dumps({**base, 'actions': [_key(x) for x in s['keys']]}, ensure_ascii=False)}")
        elif do == "click":
            at = {"instance_path": s["target"]} if "target" in s else {"x": s["x"], "y": s["y"]}
            steps.append(f"step {n}: user_mouse_input {json.dumps({**base, 'actions': [{'action': 'moveTo', **at}, {'action': 'mouseButtonClick', 'mouse_button': 'left'}]}, ensure_ascii=False)}")
        else:
            at = {"instance_path": s["target"]} if "target" in s else {x: s[x] for x in "xyz"}
            steps.append(f"step {n}: character_navigation {json.dumps({**base, **at}, ensure_ascii=False)}")
    for side in sides:
        put(side, [], last=True)
    steps.append("get_console_output, before you stop: errors from before the first call are only there. a tool that mines playtest logs, if you have one, tells new errors from known ones")
    steps.append('start_stop_play {"studio_id": "<id>", "is_start": false}')
    steps.append("match_result " + json.dumps({"place": str(p["id"]), "run": run, "who": who, "answers": ["answer-01.txt", "..."], "pictures": [{"step": n, "path": f"step-{n}.jpg"} for n in photos]}))
    sheet = folders.write(str(top / "steps.txt"), "\n".join([f"The Luau files are in {top.as_posix()}", *(f"{i}. {x}" for i, x in enumerate(steps, 1))]) + "\n")["path"]

    def change(b):
        b["plans"][d["name"].lower()] = d
        b["open"][run] = {"plan": d, "at": time.time(), "who": who, "version": a.get("version"), "calls": k, "sides": sides}
        for old in sorted(b["open"], key=lambda r: b["open"][r]["at"])[:-OPEN]:
            del b["open"][old]
    _keep(p, change)
    return {"text": f"Match {run}, plan “{d['name']}” for {full(g, p)}: {len(d['steps'])} steps, {k} Luau calls, {len(photos)} pictures. Every call in order, with its exact input: {sheet}\n"
                    "Take the place's lock (play) first. A project with tools/studio_call.py runs a Luau file without retyping it. Go on after a check that failed; the result says which.",
            "data": {"run": run, "steps": sheet, "folder": top.as_posix(), "calls": k}}


def _key(s: str) -> dict:
    """W, W down, W up, wait 500, text hello"""
    m = re.fullmatch(r"wait (\d{1,5})", s)
    if m and int(m[1]) <= 10_000:
        return {"action": "wait", "wait_time_ms": int(m[1])}
    if s.startswith("text "):
        return {"action": "textInput", "text_inputs": s[5:]}
    m = re.fullmatch(r"([A-Za-z0-9]{1,20})( down| up)?", s)
    if not m:
        raise Refused(f"“{line(s, 60)}” is no key. Say E, W down, W up, wait 500 (thousandths of a second, 10000 at most) or text hello.")
    return {"action": {" down": "keyDown", " up": "keyUp"}.get(m[2], "keyPress"), "key_code": m[1]}


# ---- reading what came back -----------------------------------------------------------------------------------------------------------------
def _rows(paths: list[str], run: str) -> dict[int, list[dict]]:
    """{call: its rows}. An answer may be plain or quoted inside JSON."""
    out: dict[int, list[dict]] = {}
    for s in paths:
        real = folders.read_path(s, (".txt", ".json", ".log", ".md"))
        if real.stat().st_size > ANSWER_CAP:
            raise Refused(f"{real.name} is too large for an answer.")
        t = real.read_bytes().decode("utf-8", "replace")
        if "MATCH1 " in t and '{\\"' in t:
            m = re.search(r'"((?:[^"\\]|\\.)*MATCH1 (?:[^"\\]|\\.)*)"', t, re.S)
            if m:
                t = json.loads(f'"{m[1]}"', strict=False)
        found = 0
        for r, call, body in re.findall(r"MATCH1 ([0-9a-f]{6}) (\d+) ?(.*)", t):
            if r != run:
                raise Refused(f"{real.name} belongs to match {r}, not to {run}. Nothing was noted.")
            try:
                row = json.JSONDecoder().raw_decode(body)[0]
            except ValueError:
                raise Refused(f"A line in {real.name} was cut or changed, so it can't be read. Write the whole answer to the file. Nothing was noted.") from None
            out.setdefault(int(call), []).append(row)
            found += 1
        if not found:
            raise Refused(f"{real.name} has no line of a match in it" + (f"; it says: {line(t, 200)}" if t.strip() else "; it is empty") + ". When Studio gave an error for that call, leave the file out. Nothing was noted.")
    return out


def _holds(s: dict, v) -> bool:
    is_, want = s["is"], s["want"]
    if is_ == "has":
        return str(want).lower() in str(v).lower()
    if is_ in ("==", "~="):
        same = abs(v - want) < 1e-9 if type(v) in (int, float) and type(want) in (int, float) else type(v) is type(want) and v == want
        return same == (is_ == "==")
    if type(v) not in (int, float):
        return False
    if is_ == "near":
        return abs(v - want) <= s.get("within", 0.01 * abs(want))
    return {">=": v >= want, "<=": v <= want, ">": v > want, "<": v < want}[is_]


def _num(v) -> str:
    return f"{v:.4g}" if abs(v) < 10_000 else f"{v:.0f}"


def verdicts(plan: dict, rows: dict[int, list[dict]]) -> list[dict]:
    """[{step, what, state: ok, failed, error or not reached, said}] for every check, until and run."""
    by = {r["step"]: r for some in rows.values() for r in some if "step" in r}
    out = []
    for n, s in enumerate(plan["steps"], 1):
        if s["do"] not in ("check", "until", "run"):
            continue
        r, state, said = by.get(n), "ok", ""
        if not r:
            state, said = "not reached", "no answer for this step"
        elif s["do"] == "until":
            state = "ok" if r["came"] else "failed"
            said = f"after {r['took']:.1f} s" if r["came"] else f"not within {s['seconds']:g} s" + (f": {line(r['said'], 200)}" if r.get("said") else "")
        elif not r.get("ok", True):
            state, said = "error", line(r.get("said") or r.get("value"), 200)
        elif s["do"] == "check":
            state = "ok" if _holds(s, r.get("value")) else "failed"
            said = f"is {line(json.dumps(r.get('value'), ensure_ascii=False), 100)}"
        out.append({"step": n, "what": _what(s), "state": state, "said": said})
    return out


def _numbers(rows: dict[int, list[dict]]) -> dict[str, dict]:
    out = {}
    for r in (r for some in rows.values() for r in some if r["kind"] == "numbers"):
        seen = r["seen"] if isinstance(r["seen"], list) else []
        v = [x[1] for x in seen if type(x[1]) in (int, float)]
        out[r["name"]] = {"n": len(v), "missed": len(seen) - len(v), **({"low": min(v), "middle": statistics.median(v), "high": max(v), "last": v[-1]} if v else {})}
    return out


def match_result(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    b = _book(p)
    o = b["open"].get(a["run"])
    if not o:
        done = next((r for r in b["runs"] if r["run"] == a["run"]), None)
        raise Refused(f"Match {line(a['run'], 20)} is noted already (playtest {done['test']})." if done else f"There is no match {line(a['run'], 20)} waiting for {full(g, p)}.")
    plan, rows = o["plan"], _rows(a["answers"], a["run"])
    checks, nums = verdicts(plan, rows), _numbers(rows)
    log = [r for some in rows.values() for r in some if r["kind"] == "log"]
    errors = [r for r in log if r["what"] == "error"]
    ended = [r for some in rows.values() for r in some if r["kind"] == "ended"]
    notes = [f"No answer from call {', '.join(map(str, miss))}." for miss in [[n for n in range(1, o["calls"] + 1) if n not in rows]] if miss]
    silent = [s for s in o["sides"] if s not in {r["side"] for r in ended}]
    if silent:
        notes.append(f"The record of the {' and the '.join(silent)} is missing, so its errors and numbers are not known.")
    if lost := sum(r["lost"] for r in ended):
        notes.append(f"{lost} more messages came after 200 different ones and were only counted.")
    for some in rows.values():
        for r in some:
            if r["kind"] == "began" and r["place"] != p["id"]:
                raise Refused(f"This match ran in place {r['place']}, not in {p['id']}. Nothing was noted.")
    last = next((r for r in b["runs"][::-1] if r["plan"].lower() == plan["name"].lower()), None)
    bad = [c for c in checks if c["state"] != "ok"]
    result = "works" if not bad and not errors and not silent else "broken" if not any(c["state"] == "ok" for c in checks) else "partly"
    said = [f"{c['state']:11} step {c['step']}, {c['what']}" + (f": {c['said']}" if c["said"] else "") for c in sorted(checks, key=lambda c: c["state"] == "ok")]
    for name, x in nums.items():
        was = (last or {}).get("numbers", {}).get(name, {})
        said.append(f"number      {name}: " + (f"{_num(x['low'])} to {_num(x['high'])}, middle {_num(x['middle'])}" if x["n"] else "nothing was measured") + (f" (last time {_num(was['middle'])})" if x["n"] and was.get("n") else "")
                    + (f"; {x['missed']} of {x['n'] + x['missed']} gave no number" if x["missed"] else ""))
    said += [f"{r['what']:11} {r['n']} times, {r['side']}, first after {r['at']:.0f} s: {line(r['text'], 200)}" for r in sorted(log, key=lambda r: (r["what"] != "error", -r["n"]))]
    images, shots = [], sorted(a.get("pictures", []), key=lambda x: x["step"])
    wanted = {n for n, s in enumerate(plan["steps"], 1) if s["do"] == "photo"}
    if odd := [x["step"] for x in shots if x["step"] not in wanted]:
        raise Refused(f"Step {odd[0]} is no photo in this plan. Nothing was noted.")
    if gone := sorted(wanted - {x["step"] for x in shots}):
        notes.append(f"No picture for step {', '.join(map(str, gone))}.")
    head = f"Match {a['run']}, plan “{plan['name']}”, {full(g, p)}" + (f" version {v}" if (v := a.get("version") or o.get("version")) else "") + \
           f": {result}. {sum(c['state'] == 'ok' for c in checks)} of {len(checks)} checks ok, {sum(r['n'] for r in errors)} errors ({len(errors)} kinds)."
    data = {"run": a["run"], "result": result, "checks": checks, "numbers": nums, "errors": errors[:50]}
    if a.get("dry_run"):
        return {"text": "\n".join([head + " Nothing was noted.", listed(said, a, 25), *notes]), "data": data}
    if shots:
        named = [{"path": x["path"], "label": f"{x['step']}: {_what(plan['steps'][x['step'] - 1])}"[:60]} for x in shots]
        strip = pics.compare(app, {"pictures": named, "large": 420, "sizes": [], "backgrounds": ["dark"], "title": f"{plan['name']}, photos by step"}, cancel)
        notes += strip["problems"]
        images = strip["images"]
        for x, y, r in zip(shots, shots[1:], look(app, [{"path": str(folders.read_path(x["path"], STILL))} for x in shots], [], p["id"], cancel)[1:]):
            if r["as_before"] < 0.4:
                notes.append(f"The picture of step {y['step']} is the same as the one of step {x['step']}: either nothing moved, or the picture is an old one.")
    whole = folders.write(a.get("to"), "\n".join([head, *said, *notes]) + "\n", name=f"match-{a['run']}.txt", endings=(".txt", ".md"))["path"]
    numbers = "; ".join(f"{k} {_num(x['middle'])}" for k, x in nums.items() if x["n"])
    text_ = f"{sum(c['state'] == 'ok' for c in checks)} of {len(checks)} checks ok, {len(errors)} kinds of errors. " + "; ".join(f"step {c['step']} {c['state']}: {c['what']}" for c in bad)
    noted = playtest_note(app, {"game": g["id"], "place": str(p["id"]), "version": v, "test": f"match: {plan['name']}", "result": result, "text": text_[:1400], "numbers": numbers[:580], "who": a["who"], "pictures": images[:6]}, cancel)

    def change(d):
        d["open"].pop(a["run"], None)
        d["runs"] = [*d["runs"], {"run": a["run"], "plan": plan["name"], "version": v, "at": time.time(), "who": words(a["who"], 80), "result": result, "ok": sum(c["state"] == "ok" for c in checks), "of": len(checks),
                                  "errors": len(errors), "numbers": nums, "bad": bad[:30], "test": noted["data"]["n"], "strip": noted["data"]["pictures"][:6]}][-RUNS:]
    _keep(p, change)
    return {"text": "\n".join([head, listed(said, a, 25), *notes, f"Noted as playtest {noted['data']['n']}. All of it: {whole}"]), "images": images, "data": {**data, "file": whole, "playtest": noted["data"]["n"]}}


def _run_row(r: dict) -> str:
    return (f"{r['run']} “{r['plan']}”" + (f", version {r['version']}" if r.get("version") else "") + f", {when(r['at'])}: {r['result']}, {r['ok']} of {r['of']} checks, {r['errors']} kinds of errors"
            + ("; " + "; ".join(f"{k} {_num(x['middle'])}" for k, x in r["numbers"].items() if x["n"]) if r["numbers"] else ""))


def _open_row(run: str, o: dict) -> str:
    return f"{run} “{o['plan']['name']}”, begun {when(o['at'])} by {o['who']}: no result yet"


def _match_now(app, a, r) -> str:
    if a.get("dry_run"):
        return ""
    b, run = _book(place_of(app, a["place"], a.get("game"))[1]), r["data"]["run"]
    done = next((x for x in b["runs"] if x["run"] == run), None)
    if not done and run not in b["open"]:
        raise Refused(f"match {run} is not on the list")
    return f"match {_run_row(done) if done else _open_row(run, b['open'][run])}. {len(b['open'])} matches of this place wait for a result."


def matches(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    b = _book(p)
    runs = [r for r in b["runs"][::-1] if not a.get("name") or r["plan"].lower() == a["name"].lower()]
    if not runs and not b["open"]:
        return {"text": f"No match was run in {full(g, p)} yet" + (f" with a plan “{line(a['name'], 60)}”" if a.get("name") else "") + ".", "data": {"runs": []}}
    rows, wait = [_run_row(r) for r in runs], [_open_row(k, o) for k, o in b["open"].items()]
    return {"text": f"{full(g, p)}:\n" + listed([*wait, *rows], a), "data": {"runs": runs[:50], "plans": [x["name"] for x in b["plans"].values()]}}


SIDE = choice("where it runs (server)", "server", "client")
STEP = obj(("do",), do=choice("wait (seconds) | until (when, seconds) | check (value, is, want) | run (code) | keys | click (target or x, y) | go (target or x, y, z) | photo", *NEEDS),
           side=SIDE, seconds=decimal("wait: how long; until: at most (20)", 0, 600), when=text("until: a Luau expression", 2000), value=text("check: a Luau expression", 2000),
           **{"is": choice("check: how it compares (==)", *IS)}, want=decimal("check: the number it should be; without want and want_text the value itself has to be true", -1e15, 1e15), want_text=text("check: the text it should be", 500), within=decimal("near: how far off is fine (1 %)", 0, 1e9),
           code=text("run: Luau", 20_000), keys=many("E, W down, W up, wait 500, text hello", text("a key", 200), 100), target=text("such as LocalPlayer.PlayerGui.Menu.Play or game.Workspace.Shop", 300),
           x=decimal("x", -200_000, 200_000), y=decimal("y", -200_000, 200_000), z=decimal("z", -200_000, 200_000), about=text("what it is about, for the result", 100))
PLAN = obj(("name", "steps"), name=text("the plan's name", 80), steps=many("in order. In every Luau text: player, character, human, root, game, workspace", STEP, 200, 1),
           measures=many("numbers read again and again during the match", obj(("name", "value"), name=text("its name", 60), value=text("a Luau expression that gives a number", 2000), side=SIDE,
                                                                             every=decimal("seconds between two readings (1)", 0.1, 60)), 20))
PAGE = number("which part of a long answer", 1, 10_000)
WHO = text("your session's name", 80)
TOOLS = [
    Tool("match_start", "Turn a plan (steps, inputs, waits, checks, photos, measures) into ready Luau files and the ordered list of Studio calls for your own playtest. The plan is remembered by its name, so the next save gets the same match.",
         obj(("place", "who"), place=PLACE, game=GAME, who=WHO, plan=PLAN, file=path("or the plan as a .json"), name=text("or the name of a plan this place has run", 80), version=number("the version number of this save", 1, 10_000_000), to=path("a new folder")),
         match_start, changes=True, now=_match_now),
    Tool("match_result", "Read the answers and pictures of a match: a verdict for every check, numbers against the last run, errors and all photos in one picture, noted as a playtest of that save.",
         obj(("place", "run", "who", "answers"), place=PLACE, game=GAME, run=text("the match's id", 6, pattern=r"[0-9a-f]{6}"), who=WHO, answers=many("the files with the answers", path("a file"), 400),
             pictures=many("the photos", obj(("step", "path"), step=number("which step", 1, 200), path=path("the picture")), PHOTOS), version=number("the version number of this save", 1, 10_000_000),
             dry_run=flag("true: only read, note nothing"), to=path("a new .txt with all of it"), page=PAGE), match_result, changes=True, long=280, now=_match_now),
    Tool("matches", "The matches run in a place, newest first, with their numbers side by side.", obj(("place",), place=PLACE, game=GAME, name=text("only this plan", 80), page=PAGE), matches),
]
