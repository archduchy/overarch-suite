"""Places of a game that should be the same: which scripts and settings differ between them, from the kept copies, so no place has to
be open. What may differ is a list per game, with a reason for each line, in data/link/copies/may-differ-<game>.json."""
from __future__ import annotations

import fnmatch
import time
from collections import Counter

from .. import folders
from ..safe import Refused, choice, flag, line, many, number, obj, path, text, when
from ..tool import Tool
from .marquee_copies import Copy, db, diff, looked, pick, stop, value
from .marquee_games import _next
from .marquee_places import GAME, PLACE
from .marquee_store import Turn, game_of, listed, load, place_of, save, store, words

RULES = 300


def _file(g):
    return store("copies", f"may-differ-{g['id']}.json")


def _rules(g) -> list[dict]:
    with Turn(store("copies")):
        d = load(_file(g))
    if d.get("damaged"):
        raise Refused(f"The list of what may differ was damaged and lies aside as {d['damaged']}. Write it again with same_rule, or compare after that.")
    return [r for r in d.get("rules", []) if isinstance(r, dict) and not r.get("done")]


def _said(r: dict) -> str:
    where = f" (only in {', '.join(map(str, r['places']))})" if r.get("places") else ""
    return f"[{r['n']}] {r['kind']} {r['pattern']}{where}: {r['why']} ({r['who']}, {when(r['at'])})"


def may_differ(rules: list[dict], kind: str, name: str, odd: set[int]) -> dict | None:
    """The rule that allows it. A rule for some places only counts when no other place is the odd one."""
    for r in rules:
        if r["kind"] == kind and fnmatch.fnmatchcase(name.lower(), r["pattern"].lower()) and (not r.get("places") or odd <= set(r["places"])):
            return r
    return None


def _odd(have: dict) -> tuple[object, set]:
    """(what most places have, the places that have something else). have: {place: value}"""
    n = Counter(have.values())
    most = max(n, key=lambda v: (n[v], v is not None, str(v)))
    return most, {p for p, v in have.items() if v != most}


def same_check(app, a, cancel) -> dict:
    g = game_of(app, a["game"])
    given = "places" in a
    places = [place_of(app, x, g["id"])[1] for x in a["places"]] if given else [p for p in g["places"] if not p["spare"]]
    places = list({p["id"]: p for p in places}.values())
    names = {p["id"]: p["name"] or str(p["id"]) for p in places}
    rules, notes = _rules(g), []
    with db() as c:
        every: dict[int, Copy] = {}
        none = []
        for p in places:
            try:
                every[p["id"]] = pick(c, g, p, a.get("copy", "newest"))
            except Refused as e:
                if given:
                    raise
                none.append(p["name"])
                if a.get("copy", "newest") != "newest":
                    notes.append(line(e, 200))
        if len(every) < 2:
            raise Refused(f"At least two places need a copy. There is {'one' if every else 'none'} for {g['name']}" + (f"; without one: {', '.join(none[:12])}" if none else "") + ". copy_keep makes them.")
        ref = place_of(app, a["like"], g["id"])[1]["id"] if a.get("like") else None
        if ref and ref not in every:
            raise Refused("`like` has to be one of the compared places, with a copy.")
        what, find = a.get("what", "both"), a.get("find", "*").lower()
        find = find if any(x in find for x in "*?[") else f"*{find}*"
        rows, allowed, same, skipped = [], Counter(), Counter(), 0
        differ: list[tuple[str, dict, object, set]] = []

        def judge(kind, name, have, show):
            most, odd = (have[ref], {p for p, v in have.items() if v != have[ref]}) if ref else _odd(have)
            if not odd:
                same[kind] += 1
            elif r := may_differ(rules, kind, name, odd):
                allowed[r["n"]] += 1
            else:
                rows.append((kind, name, most, odd, show(name, have, most, odd)))
                if kind == "script":
                    differ.append((name, have, most, odd))

        def who(ids) -> str:
            ids = sorted(ids, key=list(names).index)
            return ", ".join(names[i] for i in ids[:4]) + (f" and {len(ids) - 4} more" if len(ids) > 4 else "")

        def show_script(name, have, most, odd):
            if any(v is None for v in have.values()):
                got = [p for p, v in have.items() if v is not None]
                n = len({v for v in have.values() if v is not None})
                return f"only in {who(got)}" if len(got) <= len(have) / 2 else f"missing in {who([p for p, v in have.items() if v is None])}" + (f", and {n} kinds of it elsewhere" if n > 1 else "")
            n = len(set(have.values()))
            switch = "" if len({v[3] for v in have.values()}) > 1 else ", same text but another kind or switched off"
            return f"{'another one' if n == 2 else f'{n - 1} others'} in {who(odd)}{switch}"

        def show_setting(name, have, most, odd):
            n = Counter(have.values())
            return "; ".join(f"{value(v)} in {'the others' if v == most and len(have) - len(odd) > 1 else who([p for p, x in have.items() if x == v])}" for v, _ in n.most_common(5)) + (" ..." if len(n) > 5 else "")

        if what != "settings":
            for name in sorted({k for x in every.values() for k in x.scripts}):
                if fnmatch.fnmatchcase(name.lower(), find):
                    judge("script", name, {p: x.scripts.get(name) for p, x in every.items() if x.has(name)}, show_script)
        if what != "scripts":
            whole = {p: x for p, x in every.items() if x.settings}
            mixed = len({x.kind for x in whole.values()}) > 1
            for way in sorted({k for x in whole.values() for k in x.settings}) if len(whole) > 1 else ():
                got = {p: x.settings.get(way) for p, x in whole.items()}
                if None in got.values():
                    if "/" in way and fnmatch.fnmatchcase(way.lower(), find):
                        judge("setting", way, {p: "there" if v else None for p, v in got.items()}, show_setting)
                    got = {p: v for p, v in got.items() if v}
                for key in sorted({k for v in got.values() for k in v[1]}):
                    name = f"{way}.{key}"
                    if not fnmatch.fnmatchcase(name.lower(), find):
                        continue
                    seen = {p: v[1].get(key) for p, v in got.items() if looked(whole[p], way, key, mixed)}
                    if len(seen) < len(got):
                        skipped += 1
                    if len(seen) > 1 and (not ref or ref in seen):
                        judge("setting", name, seen, show_setting)
            if len(whole) < len(every):
                notes.append(f"No settings in the copies of {who(set(every) - set(whole))}.")
        stop(cancel)
        # many scripts that only some places have, in one folder, are one line
        folded, out = Counter(), []
        for kind, name, _, odd, said in rows:
            if kind == "script" and said.startswith(("only in", "missing in")) and not a.get("all"):
                folded[(name.rsplit("/", 1)[0], said)] += 1
        for kind, name, _, odd, said in rows:
            k = (name.rsplit("/", 1)[0], said)
            if folded.get(k, 0) > 3:
                if folded[k] > 0:
                    out.append(f"{kind:8}{k[0]}/* ({folded[k]} scripts): {said}")
                    folded[k] = -1
            elif folded.get(k) != -1:
                out.append(line(f"{kind:8}{name}: {said}", 260))
        data = {"places": {p: {"copy": x.n, "version": x.version} for p, x in every.items()}, "same": dict(same), "different": Counter(k for k, *_ in rows),
                "allowed": sum(allowed.values()), "not_compared": skipped}
        if a.get("lines"):
            texts = []
            for name, have, most, odd in differ:
                base = next(p for p, v in have.items() if v == most)
                for v in {v for p, v in have.items() if v and v != most and most}:
                    texts += [*diff(c, every[base], every[next(p for p in have if have[p] == v)], name)[0], ""]
                if len(texts) > 200_000:
                    raise Refused("That is too much for one file of lines. Name fewer scripts with `find`.")
            if texts:
                f = folders.write(a.get("to"), "\n".join(texts), name=f"places-{g['id']}.diff", endings=(".diff", ".txt", ".patch"))
                data["file"] = f["path"]
                notes.append(f"Line by line, against what most places have: {f['path']}")
    of = ", ".join(f"{names[p]} {x.version or 'copy ' + str(x.n)}" for p, x in list(every.items())[:12])
    head = f"{g['name']}, {len(every)} places ({of}): " \
           f"{same['script']} scripts and {same['setting']} settings are the same" + (f", {sum(allowed.values())} differ as they may" if allowed else "") + \
           (f", {len(rows)} differ:" if rows else ". Nothing else differs.")
    if none:
        notes.append(f"Not compared, no copy: {', '.join(none[:12])}{' ...' if len(none) > 12 else ''}.")
    if skipped:
        notes.append(f"{skipped} settings were not compared everywhere: one of the copies doesn't have them.")
    return {"text": "\n".join([head, *([listed(out, a, 20)] if out else []), *notes]), "data": data}


def same_rules(app, a, cancel) -> dict:
    g = game_of(app, a["game"])
    rules = _rules(g)
    return {"text": f"What may differ between the places of {g['name']}:\n" + listed([_said(r) for r in rules], a) if rules else f"Nothing is written down yet that may differ between the places of {g['name']}.",
            "data": {"rules": rules}}


def same_rule(app, a, cancel) -> dict:
    g = game_of(app, a["game"])
    who = words(a["who"], 80)
    if bool(a.get("done")) == bool(a.get("pattern")):
        raise Refused("Give `kind`, `pattern` and `why` for a new line, or `done` with the number of one that no longer counts.")
    with Turn(store("copies")):
        d = load(_file(g))
        lost = d.pop("damaged", None)
        rules = d.setdefault("rules", [])
        if a.get("done"):
            r = next((r for r in rules if r["n"] == a["done"] and not r.get("done")), None)
            if not r:
                raise Refused(f"There is no line {a['done']} in this list.")
            r["done"] = {"who": who, "at": time.time()}
        else:
            if not (a.get("kind") and a.get("why")):
                raise Refused("A new line needs `kind`, `pattern` and `why`.")
            if a["pattern"].strip("*/ ") == "":
                raise Refused("That pattern allows everything. Name what may differ.")
            if sum(not r.get("done") for r in rules) >= RULES:
                raise Refused(f"There are {RULES} lines already. Join some with a pattern.")
            d["n"] = d.get("n", 0)
            r = {"n": _next(d), "kind": a["kind"], "pattern": words(a["pattern"], 300), "why": words(a["why"], 300), "who": who, "at": time.time()}
            if a.get("places"):
                r["places"] = [place_of(app, x, g["id"])[1]["id"] for x in a["places"]]
            rules.append(r)
        save(_file(g), d)
    return {"text": (f"Line {r['n']} of {g['name']} no longer counts." if a.get("done") else f"Written down for {g['name']} as line {r['n']}.") + (f"\nThe list before was damaged and lies aside as {lost}." if lost else ""), "data": {"n": r["n"]}}


def _rule_now(app, a, r) -> str:
    g = game_of(app, a["game"])
    rules, n = _rules(g), r["data"]["n"]
    x = next((x for x in rules if x["n"] == n), None)
    return (_said(x) if x else f"line {n} is not among those that count") + f". {len(rules)} lines count for {g['name']}."


PAGE = number("which part of a long answer", 1, 10_000)
TOOLS = [
    Tool("same_check", "Do the places of a game that should be the same have the same scripts and settings? Works from the kept copies, so no place has to be open. What may differ (same_rules) is left out and counted.",
         obj(("game",), game=GAME, places=many("only these places; all with a copy if left out", PLACE, 40, 2), like=PLACE, copy=text("newest, or live for the live versions", 30),
             what=choice("only one of them", "both", "scripts", "settings"), find=text("only scripts and settings whose path fits, such as *Shared/Config* or Lighting", 200),
             all=flag("true: every script on its own line"), lines=flag("true: also a .diff file"), to=path("a new .diff"), page=PAGE), same_check, long=100),
    Tool("same_rules", "What may differ between the places of a game, and why.", obj(("game",), game=GAME, page=PAGE), same_rules),
    Tool("same_rule", "Write down that something may differ between the places of a game, or (`done`) that a line no longer counts.",
         obj(("game", "who"), game=GAME, who=text("your session's name", 80), kind=choice("a script's path, or a setting such as Lighting.ClockTime", "script", "setting"),
             pattern=text("the path, * stands for anything: ServerStorage/Map*, Lighting.*", 300), why=text("the reason", 300), places=many("only these places may differ", PLACE, 40),
             done=number("the number of a line that no longer counts", 1, 100_000)), same_rule, changes=True, now=_rule_now),
]
