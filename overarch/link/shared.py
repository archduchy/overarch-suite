"""What belongs to no single app: guides, the list "use this app for", health, feedback, history, what is new, and jobs in the
background. They stand under the app id `overarch`, next to the pictures and the taste board."""
from __future__ import annotations

import json
import msvcrt
import os
import re
import threading
import time
from pathlib import Path
from types import SimpleNamespace

from . import folders, jobs
from .safe import Refused, choice, flag, hide, line, log, many, number, obj, text, when
from .tool import Tool

ME = "overarch"
USE = {  # the one list "use this app for ...": apps, the guides, use_for and Claude's instructions all take it from here
    ME: "comparing, checking and measuring pictures (game icons too) and packing them into one (atlas, sprite or icon sheet), 3D models and Roblox effects from files, a game's numbers, texts, references and settings, "
        "asking the owner's taste, a blind look by a fresh helper, guides, long jobs",
    "emboss": "designing screens, menus, icons, logos and vector art",
    "easel": "pixel art, animations and sprite sheets, and the owner's review notes on them",
    "armature": "animating Roblox R6 characters and 3D models, with sounds, into and out of Roblox Studio",
    "foley": "finding sounds, music, icons, textures and models on this PC, with their licence",
    "marquee": "where every Roblox game stands: status, next steps, problems, places",
    "airtime": "video posts: drafts, calendar, results (approving and posting stay with the owner)",
    "relay": "Claude's usage limits, sessions and messages, who works on which file, what the owner said and ordered, questions to him, a queue for Blender (answering stays with the owner)",
    "commons": "reading the shared whiteboards with places and drawings, pictures of them, new boards as files",
    "keystone": "novels: search, characters, plot threads, timeline (chapters are not changed from here)",
    "tether": "seeing this PC from the phone; from here it can be opened and closed, and `status` says whether its server is on",
}
NEEDS = {  # what an app's tools read or start: (path in its folder, what to do when it is gone)
    "easel": ((".pixelhub/feedback.json", "open Easel once, it makes it"),),
    "keystone": (("novel.py", "install Keystone again"),),
    "marquee": (("games.json", "install Checkpoint again"),),
    "foley": (("data/index.db", "open Foley once, it looks through the PC"),),
    "airtime": (("app/reader.py", "install Airtime again"),),
    "emboss": (("app/mcp.mjs", "install Emboss again"),),
}
SEARCH_SECONDS = 15  # for one app
FOUND = 8            # lines of one app
LOOKED = {"easel": " (only the names of its finished animations and its notes were looked at)"}
NODE = ("emboss", "commons", "relay")
HISTORY_CAP, FEEDBACK_CAP = 2_000_000, 5_000_000
PAGE = 30
TOPICS = ("effects", "models", "formats")  # guides/<name>.md about no single app: too long for overarch.md
PLAIN = frozenset("guide use_for health news feedback job_status job_cancel".split())  # our own words, not data from an app


# ---- two lists, one line an entry ------------------------------------------------------------------------------------------
def add(name: str, row: dict, cap: int) -> None:
    """One line at the end. Several sessions write at once, so each waits its turn. A full file becomes <name>.old.jsonl."""
    p = folders.store() / name
    p.parent.mkdir(parents=True, exist_ok=True)
    with open(p.with_name(p.name + ".lock"), "a+b") as turn:
        turn.seek(0)
        msvcrt.locking(turn.fileno(), msvcrt.LK_LOCK, 1)  # up to ten seconds
        try:
            if p.exists() and p.stat().st_size > cap:
                os.replace(p, p.with_name(p.stem + ".old.jsonl"))
            with open(p, "ab") as f:
                f.write(json.dumps(row, ensure_ascii=False).encode("utf-8", "replace") + b"\n")
        finally:
            turn.seek(0)
            msvcrt.locking(turn.fileno(), msvcrt.LK_UNLCK, 1)


def rows(name: str) -> list[dict]:
    """Newest first."""
    out = []
    p = folders.store() / name
    for f in (p.with_name(p.stem + ".old.jsonl"), p):
        try:
            for x in f.read_bytes().split(b"\n"):  # only this ends a line: a text may hold U+2028 and the like
                if not x.strip():
                    continue
                try:
                    d = json.loads(x.decode("utf-8", "replace"))
                except ValueError:
                    log(f"{f.name}: a damaged line is left out")
                    continue
                if isinstance(d, dict):
                    out.append(d)
        except FileNotFoundError:
            pass
        except OSError as e:
            raise Refused(f"{f.name} can't be read right now ({e.strerror or type(e).__name__}). Try again.") from None
    return out[::-1]


def page(every: list, a: dict, show) -> str:
    n, last = a.get("page", 1), max(1, -(-len(every) // PAGE))
    more = f"\nPage {n} of {last}, {len(every)} in all." if last > 1 else ""
    return "\n".join(map(show, every[(n - 1) * PAGE:n * PAGE])) + more


def bare(v, deep=0):
    """A call's inputs for the feedback list: short, and nothing that opens something."""
    if isinstance(v, dict):
        return {line(k, 60): bare(x, deep + 1) for k, x in list(v.items())[:40]} if deep < 5 else "..."
    if isinstance(v, list):
        return [bare(x, deep + 1) for x in v[:20]] + ([f"... {len(v)} in all"] if len(v) > 20 else []) if deep < 5 else "..."
    return line(hide(v), 300) if isinstance(v, str) else v


# ---- the tools -------------------------------------------------------------------------------------------------------------
def make(t) -> list[Tool]:
    """t: the Tools they belong to."""
    def known(a) -> str:
        return t.app(a["app"]).id if a.get("app") else ""

    def outside() -> dict:
        """Tools that are no app of the family: one guide each in guides/outside/, never put online. Name -> what it is for."""
        found = {}
        for f in sorted((Path(__file__).resolve().parent / "guides" / "outside").glob("*.md")):
            try:
                said = f.read_text(encoding="utf-8-sig").partition("**For:**")[2].partition("\n\n")[0]
            except OSError as e:
                log(f"{f.name}: {e}")
                continue
            found[f.stem] = line(said, 200) + f" Not an app of Overarch; its guide: guide {f.stem}"
        return found

    def use_for(app, a, cancel) -> str:
        words = a.get("find", "").lower().split()
        every = [(x.id, x.name, USE.get(x.id, x.about)) for x in t.every()] + [(k, k.capitalize(), u) for k, u in outside().items()]
        hits = {i: sum(w in f"{i} {n} {u}".lower() for w in words) for i, n, u in every}
        some, best = [e for e in every if hits[e[0]] == len(words)], max(hits.values(), default=0)
        head = "" if some else f"No app has all of these words: “{line(a['find'], 60)}”. " + ("The nearest:\n" if best else "All of them:\n")
        some = some or [e for e in every if best and hits[e[0]] == best]
        return head + "\n".join(f"- {i} ({n}): {u}" for i, n, u in some or every)

    def guide(app, a, cancel) -> str:
        other = str(a.get("app") or "").strip().lower()
        if other in outside():      # a name out of our own folder listing, so never a path
            return (Path(__file__).resolve().parent / "guides" / "outside" / f"{other}.md").read_text(encoding="utf-8-sig")
        x = SimpleNamespace(id=other, name=other, about="") if other in TOPICS else t.app(known(a) or ME)
        where = {str(i.id): Path(i.folder).as_posix() for i in t.every()}
        try:
            raw = (Path(__file__).resolve().parent / "guides" / f"{x.id}.md").read_text(encoding="utf-8-sig")
            return re.sub(r"\{folder:(\w+)\}", lambda m: where.get(m[1], f"(the folder of {m[1]}, which is not installed here)"), raw)
        except FileNotFoundError:
            pass
        try:
            tools = "\n".join(f"- {i['name']}: {line(i['description'], 160)}" for i in t.tools_of(x)[0]) or "none, it can only be opened and closed"
        except Refused as e:
            tools = str(e)
        return f"{x.name} has no guide of its own yet.\nUse it for {USE.get(x.id, x.about)}.\nTools:\n{tools}"

    def health(app, a, cancel) -> dict:
        want = known(a)
        found = [_look(t, x) for x in t.every() if want in ("", x.id)]
        bad = [d for d in found if d["installed"] and d["missing"]]
        lines = [f"- {d['app']} {d['version']}: " + ("not installed" if not d["installed"] else "; ".join(d["missing"]) or f"works, {d['tools']}")
                 for d in found]
        there = sum(d["installed"] for d in found)
        if t.behind:
            lines.append(t.behind)
        if not want:
            lines.append("Folders I may use: " + "; ".join(p.as_posix() for p in folders.allowed()))
        return {"text": f"{there - len(bad)} of {there} installed work.\n" + "\n".join(lines), "data": {"apps": found, "ok": not bad}}

    def feedback(app, a, cancel) -> str:
        about = known(a)
        last = t.failed.get(about) or {}
        row = {"at": time.time(), "session": t.session, "project": str(folders.project() or ""), "app": about, "kind": a["kind"],
               "text": hide(line(a["text"], 2000)), "version": t.app(about).version.read(), "call": last}
        if a.get("tool") and a["tool"] != last.get("tool"):
            row["call"] = {"tool": a["tool"]}
        for k in ("arguments", "error"):
            if a.get(k):
                row["call"] = {**row["call"], k: hide(line(a[k], 1500))}
        try:
            add("feedback.jsonl", row, FEEDBACK_CAP)
        except OSError as e:
            raise Refused(f"The list can't be written right now ({e.strerror or type(e).__name__}). Try again.") from None
        c = row["call"]
        return f"Noted for {about}: {a['kind']}. " + (f"The failed call of “{c['tool']}” is attached." if c.get("tool") else "No failed call is attached; name `tool` and `error` if there was one.")

    def _fault(r) -> str:
        c = r.get("call") or {}
        call = f"\n  call: {c.get('tool', '')} {json.dumps(c['arguments'], ensure_ascii=False) if c.get('arguments') else ''}\n  error: {c.get('error', '')}" if c else ""
        return f"- {when(r.get('at'))}, {r.get('app')} {r.get('version', '')}, {r.get('kind')}: {r.get('text')}{call}"

    def feedback_now(app, a, r) -> str:
        every = rows("feedback.jsonl")
        mine = next((x for x in every if x.get("session") == t.session and x.get("text") == hide(line(a["text"], 2000))), None)
        if mine is None:
            raise Refused("it is not on the list")
        return f"{len(every)} on the list, yours:\n{_fault(mine)}"

    def feedback_list(app, a, cancel) -> str:
        some = [r for r in rows("feedback.jsonl") if (not known(a) or r.get("app") == a["app"]) and a.get("kind", r.get("kind")) == r.get("kind")]
        return page(some, a, _fault) if some else "Nothing on the list."

    def history(app, a, cancel) -> str:
        here = str(folders.project() or "")
        some = [r for r in rows("history.jsonl") if (not known(a) or r.get("app") == a["app"]) and (not a.get("mine") or r.get("session") == t.session)
                and (a.get("all") or a.get("mine") or r.get("project") == here) and (not a.get("file") or any(a["file"].lower() in f.lower() for f in r.get("files", [])))]

        def show(r):
            files = r.get("files", [])
            wrote = f", wrote {', '.join(files[:5])}{f' and {len(files) - 5} more' if len(files) > 5 else ''}" if files else ""
            return f"- {when(r.get('at'))}, session {r.get('session') or '?'}, {r.get('app')} {r.get('tool')}, {'ok' if r.get('ok') else 'failed'}{wrote}" + \
                (f", in {r.get('project') or 'no project folder'}" if a.get("all") else "")
        return page(some, a, show) if some else "Nothing yet" + ("." if a.get("all") else " here. all: true shows the other projects too.")

    def search(app, a, cancel) -> str:
        want = [t.app(x).id for x in a.get("apps", [])]
        some = [x for x in t.every() if not want or x.id in want]
        flags, got, threads, many_ = {}, {}, [], {}

        def work(x, f):
            try:
                rows, all_ = _search(t, x, a["text"], f)
                got[x.id] = [line(s, 260) for s in rows if str(s).strip()]
                many_[x.id] = max(all_, len(got[x.id]))
            except Refused as e:
                got[x.id] = str(e)
            except Exception as e:
                got[x.id] = f"its search broke ({type(e).__name__}: {line(e, 160)})"
        for x in some:
            f = flags[x.id] = threading.Event()
            threads.append((x, threading.Thread(target=work, args=(x, f), daemon=True)))
            threads[-1][1].start()
        end = time.monotonic() + SEARCH_SECONDS
        while any(th.is_alive() for _, th in threads) and time.monotonic() < end and not (cancel is not None and cancel.is_set()):
            time.sleep(0.05)
        for f in flags.values():
            f.set()  # what still runs stops its helper
        done = dict(got)
        out, left = [], []
        for x in some:
            r = done.get(x.id, f"no answer within {SEARCH_SECONDS} seconds")
            if isinstance(r, str):
                left.append(f"{x.id} ({r.rstrip('.')})")
            elif r:
                out.append(f"{x.name} ({x.id})\n" + "\n".join("  " + s for s in r[:FOUND]) + (f"\n  ... {many_[x.id]} in all; its own tools give the rest" if len(r) > FOUND else ""))
        none = [x.id + LOOKED.get(x.id, "") for x in some if done.get(x.id) == []]
        return "\n".join(out or ["Nothing found."]) + (f"\nNothing in: {', '.join(none)}" if none and out else "") + (f"\nNot searched: {'; '.join(left)}" if left else "")

    def news(app, a, cancel) -> str:
        try:
            raw = (Path(__file__).resolve().parent / "guides" / "news.md").read_text(encoding="utf-8-sig")
        except FileNotFoundError:
            return "There is no list of news yet."
        want = t.app(known(a)).name.lower() if known(a) else ""
        parts = [p.strip() for p in re.split(r"(?m)^## ", raw)[1:]]  # "## Overarch 2.0.0, 2026-12-30"
        some = [p for p in parts if p.lower().startswith(want)]
        if a.get("since"):
            some = [p for p in some if (v := re.search(r"\b(\d+)\.(\d+)\.(\d+)\b", p.split("\n")[0])) and
                    tuple(map(int, v.groups())) > tuple(map(int, a["since"].split(".")))]
        return "\n\n".join(some[:5]) or "Nothing new."

    def job_of(a) -> dict:
        s = jobs.look(a["job"])
        if not s:
            raise Refused(f"There is no job {a['job']}. job_status lists yours. A result stays {jobs.DAYS} days.")
        return s

    def told(s: dict) -> str:
        now = s.get("ended") or time.time()
        return f"{s['job']}: {s.get('tool')} ({s.get('app')}), {s.get('state')}, {'started ' + when(s.get('started'))}, {max(0, now - s.get('started', now)):.0f} s" + \
            (f" of at most {s.get('limit')}" if s.get("state") == "running" else "") + (f", so far: {line(s['far'], 200)}" if s.get("far") else "") + \
            (f". {s['why']}" if s.get("why") else "")

    def job_status(app, a, cancel) -> str:
        if a.get("job"):
            job_of(a)
            return told(jobs.wait(a["job"], a.get("wait", 0), cancel))
        here = str(folders.project() or "")
        some = [s for s in jobs.every() if a.get("all") or s.get("session") == t.session or (here and s.get("project") == here)]
        return "\n".join(map(told, some[:PAGE])) or "No jobs here."

    def job_cancel(app, a, cancel) -> str:
        s = job_of(a)
        if s.get("session") != t.session and s.get("project") != str(folders.project() or "-"):
            raise Refused(f"Job {a['job']} belongs to another session in another project ({s.get('project') or 'none'}), so it was left alone.")
        if s["state"] != "running":
            return f"Job {a['job']} had ended already; nothing was stopped."
        jobs.cancel(a["job"])
        return f"Job {a['job']} was told to stop."

    def job_result(app, a, cancel):
        s = job_of(a)
        s = jobs.wait(a["job"], a.get("wait", 0), cancel) if s["state"] == "running" else s
        if s["state"] == "running":
            raise Refused(f"Not finished yet. {told(s)}")
        r = jobs.result(a["job"])
        if not r:
            raise Refused(told(s))
        return {**r, "text": f"{told(s)}\n{r.get('text', '')}"}

    app_ = text("the app's id, such as easel", 31)
    page_ = number("which page", 1, 1000)
    job = text("the job's number", 9, pattern=jobs.NUMBER)
    wait = number("wait up to this many seconds for it to finish", 0, 50)
    return [
        Tool("guide", "How to work with one app: what it is for, what it can't do, five examples, limits. Read it before the first use. Also `effects` and `models`, for Overarch's own tools for these, and `formats`: the files of the apps a script may write.",
             obj(app=text("the app's id, such as easel, or effects, models, formats", 31)), guide),
        Tool("use_for", "Which app is for what.", obj(find=text("words, such as: icon", 60)), use_for),
        Tool("search", "One search over all apps at once: assets, boards, books, animations, games. Says which apps were not searched.",
             obj(("text",), text=text("words to look for", 100), apps=many("only these apps", app_, 20)), search),
        Tool("health", "Does everything work: installed, version, tools, what is missing. Starts no app.", obj(app=app_), health),
        Tool("news", "What is new in each version, short.", obj(app=app_, since=text("only newer than this version", 14, pattern=r"\d{1,4}\.\d{1,4}\.\d{1,4}")), news),
        Tool("feedback", "Report a fault or a wish about an app. The last failed call of this session is attached by itself.",
             obj(("app", "kind", "text"), app=app_, kind=choice("what it is", "fault", "wish"), text=text("what happened, and what you expected", 2000),
                 tool=text("the tool it is about", 80), arguments=text("its inputs, if they matter", 1500), error=text("what it said", 1500)), feedback, changes=True, now=feedback_now),
        Tool("feedback_list", "The reported faults and wishes, newest first.", obj(app=app_, kind=choice("only these", "fault", "wish"), page=page_), feedback_list),
        Tool("history", "Which session did what in which app, and which files it wrote. Without `all`, only this project folder.",
             obj(app=app_, file=text("only calls that wrote a file with this in its path", 200), mine=flag("only this session"), all=flag("every project"), page=page_), history),
        Tool("job_status", "How far a job in the background is, or all of yours.", obj(job=job, wait=wait, all=flag("other sessions' too")), job_status),
        Tool("job_result", "What a finished job answered.", obj(("job",), job=job, wait=wait), job_result),
        Tool("job_cancel", "Stops a job.", obj(("job",), job=job), job_cancel, changes=True, now=lambda app, a, r: told(job_of(a))),
    ]


def _search(t, x, words: str, cancel) -> tuple[list, int]:
    """(the lines one app has for these words, how many there are in all as far as it says so), through its own tools. Refused
    says why it can't be searched."""
    if x.missing():
        raise Refused("not installed")
    own = {i.name: i for i in t.own(x.id)}

    def ask(name, **args) -> list[str]:
        r = own[name].fn(x, args, cancel)
        return (r if isinstance(r, str) else r.get("text", "")).splitlines()
    out, able = [], t.asks(x.id, "search")
    for _, f in able:
        out += f(x, words, cancel)
    if x.id in ("foley", "commons") and "search" in own:
        rows_ = ask("search", text=words)
        n = int(m[1]) if (m := re.match(r"(\d+)", rows_[0] if rows_ else "")) and x.id == "foley" else 0
        return out + (rows_[1:] if x.id == "foley" else [] if len(rows_) == 1 and rows_[0].lower().startswith(("no", "0 ")) else rows_), len(out) + n
    if x.id == "keystone" and "books" in own:
        for b in ask("books")[0].removeprefix("Books: ").split(", "):
            if re.fullmatch(r"[a-z0-9][a-z0-9-]*", b) and not cancel.is_set():
                out += [f"{b}: {s}" for s in ask("search", book=b, text=words, limit=20) if words.lower() in s.lower()]
        return out, 0
    if x.id == "easel" and "animations" in own:
        return out + [s for s in ask("animations", find=words) if s.startswith("- ")], 0
    if x.id == "marquee" and "games" in own:
        for s in ask("games")[1:]:
            g = s[2:].split(":")[0]
            hits = [r for r in ask("game", game=g) if words.lower() in r.lower()]
            out += [f"{g}: {r}" for r in hits] or ([s] if words.lower() in s.lower() else [])
        return out, 0
    if not able:
        raise Refused({"emboss": "it searches one open document: its find_nodes", "armature": "its list_animations",
                       "relay": "its sessions and messages are read one by one"}.get(x.id, "it has no search"))
    return out, 0


def _look(t, x) -> dict:
    """One app, from its files alone."""
    d = {"app": x.id, "name": x.name, "version": x.version.read(), "installed": not x.missing(), "tools": "", "missing": []}
    if not d["installed"]:
        return d
    for path, do in NEEDS.get(x.id, ()):
        if not (x.folder / path).is_file():
            d["missing"].append(f"{path} is not there: {do}")
    if x.id in NODE:
        from .small import _node
        try:
            _node(x)
        except Refused as e:
            d["missing"].append(str(e))
    own = t.own(x.id)
    d["missing"] += t.broken_of(x.id)
    d["tools"] = f"{len(own)} tools" if own else "opens and closes"
    if x.id in t.PASSED:
        d["tools"] = "its own tools" + (f", and {len(own)} here" if own else "")
    if x.id == ME:
        d["missing"] += folders.wrong()
    for name, ask in t.asks(x.id, "health"):
        got: list = []

        def work():
            try:
                got.append([line(s, 300) for s in ask(x)])
            except Exception as e:
                got.append([f"{name} can't check itself ({type(e).__name__}: {line(e, 200)})"])
        th = threading.Thread(target=work, daemon=True)
        th.start()
        th.join(10)
        d["missing"] += got[0] if got else [f"{name} did not answer in 10 seconds"]
    return d
