"""Every text of a game in one table, and what is wrong with it: too long, misspelled, missing in a language, doubled (N7)."""
from __future__ import annotations

import csv
import difflib
import fnmatch
import io
import json
import os
import re
import sys
from collections import Counter
from pathlib import Path

from .. import folders, pics
from ..safe import FILE_MEMORY, MEDIA_MEMORY, Refused, choice, flag, line, log, many, number, obj, path, run, text
from ..tool import WRITTEN, Tool
from . import settings, spell, textread as tr

MOST_FILES = 400
WORD = re.compile(r"[^\W\d_]+(?:['’][^\W\d_]+)*")
TAG = re.compile(r"</?(?:b|i|u|s|br|font|stroke|uc|uppercase|sc|smallcaps|mark|comment|!--)\b[^<>]*/?>", re.I)
HOLE = re.compile(r"\{[^{}]*\}|%%|%(?:\d{1,3}\$)?[-+#0]{0,5}\d{0,9}(?:\.\d{1,9})?[a-zA-Z](?![a-zA-Z])|https?://\S+|rbxasset\w*://\S+|&\w+;")
BROKEN = re.compile("[\u00c3\u00c2\u00e2][\u0080-\u00bf\u20ac\u2122\u0153\u201a-\u203a]|\ufffd")   # UTF-8 read as something else: Ã¤, â€™
CHECKS = ("width", "spelling", "languages", "doubled")
PAIRS = 400_000


def spoken_words(s: str) -> list[str]:
    """The words of a text, without tags, places for numbers, and what is glued to digits or _ (player names, ids)."""
    return [w for t in re.findall(r"[\w'’]+", HOLE.sub(" ", TAG.sub(" ", s))) if not re.search(r"[\d_]", t) for w in WORD.findall(t)]


def _files(asked: list) -> list[Path]:
    out = []
    for f in asked:
        real = folders._find(f, False)
        if os.path.isdir(real):
            top, got = folders.read_folder(f), []
            for at, dirs, names in os.walk(top):
                dirs[:] = sorted(d for d in dirs if d.lower() not in folders.CLOSED_DIRS and d not in ("node_modules", "project-shelf"))
                got += [str(Path(at) / n) for n in sorted(names) if n.lower().endswith(tr.ENDINGS)]
            if not got:
                raise Refused(f"{top.as_posix()} holds no file with texts. I read {', '.join(tr.ENDINGS)}.")
            out += [folders.read_path(p, tr.ENDINGS) for p in got[:MOST_FILES + 1]]
        else:
            out.append(folders.read_path(f, tr.ENDINGS))
    out = list(dict.fromkeys(out))
    if len(out) > MOST_FILES:
        raise Refused(f"More than {MOST_FILES} files. Name fewer, or a folder further in.")
    return out


def _gather(a: dict, cancel) -> tuple[tr.Found, list[Path], list[str]]:
    found, files = tr.Found(), _files(a["files"])
    said = json.loads(run([sys.executable, "-I", "-B", str(Path(__file__).with_name("reader.py"))], folders.store(), 240, json.dumps({
        "files": [str(p) for p in files], "everything": a.get("everything", False), "scripts": a.get("scripts", False), "screen": a.get("screen") or (1280, 720)}), cancel, memory=FILE_MEMORY))
    if len(files) == 1 and said["problems"]:
        raise Refused(said["problems"][0])
    found.rows, found.left, found.notes, found.sources = said["rows"], said["left"], said["notes"], set(said["sources"])
    return found, files, said["problems"]


def _langs(found: tr.Found) -> list[str]:
    return list(dict.fromkeys(c for r in found.rows for c in r["langs"]))


def _left(found: tr.Found) -> list[str]:
    out = [f"Not listed: {n:,} {why}" for why, n in found.left.items()]
    return [*out, *found.notes[:10], "Not seen: texts the game puts together while it runs."]


# ---- the table -------------------------------------------------------------------------------------------------------------------------
def texts_list(app, a, cancel):
    found, files, problems = _gather(a, cancel)
    rows, langs = found.rows, _langs(found)
    if w := a.get("words", "").casefold():
        rows = [r for r in rows if w in (r["id"] + "\n" + r["text"]).casefold() or any(w in t.casefold() for t in r["langs"].values())]
    size, page = 200 if a.get("detail") else 40, a.get("page", 1)
    part = rows[(page - 1) * size:page * size]
    out = [f"- {line(r['id'], 90)}: {line(r['text'], 160)}" + "".join(f"\n    {c}: {line(t, 160) or '(missing)'}" for c, t in list(r["langs"].items())[:20 if a.get("detail") else 3]) for r in part]
    kinds = Counter({"screen": "on labels and buttons", "table": "in a localization table", "code": "in code", "data": "in data", "value": "in values"}[r["kind"]] for r in rows)
    head = f"{len(rows):,} texts from {len(files)} file{'s' * (len(files) != 1)} ({', '.join(f'{n} {k}' for k, n in kinds.most_common())}), page {page} of {max(1, -(-len(rows) // size))}." + (f" Languages: {', '.join(langs)}." if langs else "")
    data = {"all": len(rows), "languages": langs, "rows": [{k: v for k, v in r.items() if k != "box"} for r in part]}
    if a.get("to"):
        to = a["to"]
        data["file"] = f = folders.write(to, _table(rows, langs, Path(to).suffix.lower()), bool(a.get("overwrite")), endings=(".csv", ".json", ".md"))
        head += f"\nAll of them: {f['path']}"
        if Path(to).suffix.lower() == ".csv" and any(str(x)[:1] in ("=", "+", "-", "@") and str(x)[:1] for r in rows for x in (r["id"], r["text"], *r["langs"].values())):
            head += "\nSome texts begin with = + - or @. They are written exactly as they are, so bring the file into Excel as text; opened with a double click it works them out as formulas."
    return {"text": "\n".join([head, *out, *_left(found)]), "data": data, "problems": problems}


def _table(rows: list, langs: list, kind: str) -> str:
    if kind == ".json":
        return json.dumps([{k: v for k, v in r.items() if k != "box"} for r in rows], ensure_ascii=False, indent=1)
    heads = ["Key", "Source", "Where", "Kind", *langs]
    every = [[r["id"], r["text"], r["where"], r["kind"], *[r["langs"].get(c, "") for c in langs]] for r in rows]
    if kind == ".md":
        esc = lambda s: line(s, 400).replace("\\", "\\\\").replace("|", "\\|")
        return "\n".join("| " + " | ".join(map(esc, r)) + " |" for r in [heads, ["---"] * len(heads), *every]) + "\n"
    s = io.StringIO()
    csv.writer(s).writerows([heads, *every])
    return "\ufeff" + s.getvalue()


# ---- width -----------------------------------------------------------------------------------------------------------------------------
def fonts() -> tuple[Path | None, dict]:
    """(Roblox's own fonts folder on this PC, {family file name in small letters: what it says})"""
    base = Path(os.environ.get("LOCALAPPDATA", r"C:\nowhere")) / "Roblox/Versions"
    tops = sorted((p for p in base.glob("version-*/content/fonts") if (p / "families").is_dir()), key=lambda p: p.stat().st_mtime, reverse=True)
    if not tops:
        return None, {}
    out = {}
    for f in (tops[0] / "families").glob("*.json"):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
            faces = [x for x in d["faces"] if x.get("assetId", "").startswith("rbxasset://fonts/")]
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
            log(f"font family {f.name}: {e!r}")
            continue
        if faces:
            out[f.stem.lower()] = {"name": str(d.get("name", f.stem)), "faces": faces}
    return tops[0], out


def face(top: Path, every: dict, asked: str, weight=400) -> tuple[str, str]:
    """(the font's file, "") or ("", why not). asked: a family's file name, its shown name, or the address a place saves."""
    if re.match(r"rbxassetid:|https?:", asked):
        return "", "its font lies online"
    k = Path(asked).stem.lower() if asked else "legacyarial"
    d = every.get(k) or next((v for n, v in every.items() if re.sub(r"\W", "", v["name"].lower()) == re.sub(r"\W", "", asked.lower())), None)
    if d is None:
        return "", f"the font {line(asked, 60)} is not on this PC"
    best = min(d["faces"], key=lambda f: (f.get("style", "normal") != "normal", abs(int(f.get("weight", 400)) - weight)))
    p = top / best["assetId"][len("rbxasset://fonts/"):]
    return (str(p), "") if p.is_file() and folders._under(str(p.resolve()), str(top.resolve())) else ("", f"the font {line(asked, 60)} is not on this PC")


def measure(app, jobs: list, cancel) -> list:
    """[{"width", "lines", "word"}]: how wide a text is, how many lines it takes in a width, and its widest word."""
    exe, libs = pics._exe(app)
    d = json.loads(run([exe, "-I", "-B", str(Path(__file__).with_name("worker.py")), libs], folders.store(), 120, json.dumps({"do": "measure", "jobs": jobs}), cancel, memory=MEDIA_MEMORY))
    return d["got"]


def _width(app, a: dict, rows: list, cancel) -> tuple[list, list]:
    top, every = fonts()
    out, notes, jobs, held, skipped = [], [], [], [], Counter()
    for lim in a.get("limits", []):
        if "width" not in lim and "letters" not in lim:
            raise Refused("A limit needs `width` (pixels) or `letters`.")
        hit = [r for r in rows if fnmatch.fnmatchcase(r["id"].casefold(), lim["texts"].casefold())]
        if not hit:
            notes.append(f"The limit “{line(lim['texts'], 60)}” fits no text.")
        for r in hit:
            for code, s in [("", r["text"]), *r["langs"].items()]:
                if "letters" in lim and (n := len(TAG.sub("", s))) > lim["letters"]:
                    out.append({"id": r["id"], "language": code, "text": s, "wrong": f"{n} letters, {lim['letters']} fit"})
            if "width" in lim:
                file, why = face(top, every, lim.get("font", ""), 400) if top else ("", "Roblox's fonts are not on this PC")
                if why:
                    raise Refused(f"The widths can't be measured: {why}." + (f" There are: {', '.join(sorted(v['name'] for v in every.values()))}." if every else ""))
                for code, s in {c: s for c, s in [("", r["text"]), *r["langs"].items()] if s}.items():
                    jobs.append({"text": TAG.sub("", s), "font": file, "size": lim.get("size", 14), "width": lim["width"], "wrap": lim.get("lines", 1) > 1})
                    held.append((r, code, s, lim["width"], lim.get("lines", 1)))
    for r in rows:
        b = r["box"]
        if not b:
            continue
        why = "label shrinks its text by itself (TextScaled)" if b["scaled"] else "label grows with its text" if b["auto"] else f"label: {b['why']}" if b["px"] is None else ""
        file = ""
        if not why:
            file, why = face(top, every, b["font"], b["weight"]) if top else ("", "Roblox's fonts are not on this PC")
        if why:
            skipped[why] += 1
            continue
        lines = max(1, int(b["px"][1] / b["text"])) if b["wrap"] else 1
        jobs.append({"text": TAG.sub("", r["text"]) if b["rich"] else r["text"], "font": file, "size": b["text"], "width": b["px"][0], "wrap": b["wrap"]})
        held.append((r, "", r["text"], b["px"][0], lines))
    strange = 0
    for (r, code, s, wide, lines), m in zip(held, measure(app, jobs, cancel) if jobs else []):
        strange += m["strange"]
        rows_, said = s.count("\n") + 1, ""
        if m["word"] > wide * 1.02:
            said = f"{m['word']:.0f} px wide, {wide:.0f} fit"
        elif m["lines"] > max(lines, rows_ if not lines > 1 else 1):
            said = f"takes {m['lines']} lines, {lines} fit"
        elif m["word"] > wide * 0.95:
            said = f"{m['word']:.0f} of {wide:.0f} px: almost too wide"
        if said:
            out.append({"id": r["id"], "language": code, "text": s, "wrong": said})
    if jobs:
        notes.append(f"{len(jobs)} texts measured with Roblox's own fonts from this PC; Studio may differ by a few percent." + (f" {strange} hold letters their font lacks; those were counted as wide as the text is high." if strange else ""))
    elif not a.get("limits"):
        notes.append("No text stands in a label of known size. Give `limits` to check others.")
    notes += [f"Width not checked: {n} times, {why}." for why, n in skipped.most_common(8)]
    return out, notes


# ---- spelling ----------------------------------------------------------------------------------------------------------------------------
def _spelling(a: dict, rows: list, source: str, own: set) -> tuple[list, list]:
    out, notes = [], []
    langs = list(dict.fromkeys([source, *(c for r in rows for c in r["langs"])]))
    for code in langs:
        first = code == source
        book, name = spell.load(code)
        every = [(r, r["langs"].get(code) or (r["text"] if first else "")) for r in rows if first or r["langs"].get(code) != r["text"]]   # the same as the source: said under languages
        every = [(r, s) for r, s in every if s]
        if not every:
            continue
        if book is None:
            notes.append(f"Spelling of {code} not checked: {name}.")
            continue
        other = spell.load("en-gb" if name == "en_US" else "en-us") if name in ("en_US", "en_GB") else (None, "")
        count, where, spoken = Counter(), {}, set()
        for r, s in every:
            if BROKEN.search(s):   # named already, and its words are torn
                continue
            for w in spoken_words(s):
                if len(w) < 3 or w.casefold() in own or w.isupper() and len(w) <= 5:
                    continue
                spoken.add(w)
                count[w] += 1
                where.setdefault(w, []).append(r)
        wrong = {w for w in spoken if not book.good(w)}
        if len(spoken) >= 20 and len(wrong) > len(spoken) * 0.35:
            notes.append(f"Spelling of {code} not judged: {len(wrong)} of {len(spoken)} different words are not in {name}, so the list doesn't fit these texts (another language, or word forms it doesn't know).")
            continue
        names = Counter()
        for w in wrong:
            names[w.casefold()] += count[w]
        kept = 0
        for w in sorted(wrong, key=lambda w: (-count[w], w)):
            r = where[w][0]
            row = {"id": r["id"], "language": "" if first else code, "word": w, "times": count[w], "text": (r["langs"].get(code) or r["text"]), "near": book.near(w) if kept < 300 else []}
            if other[0] is not None and other[0].good(w.lower()):
                row["sort"] = "other English"
            elif w[0].isupper() and (count[w] >= 2 or not row["near"] or re.search(r"(?:name|title)\d*$", r["id"], re.I)) or names[w.casefold()] >= 4:
                row["sort"] = "own name?"
            else:
                row["sort"] = "wrong?"
                kept += 1
            out.append(row)
        notes.append(f"Spelling of {code}: {len(spoken):,} different words looked up in {name}.")
    return out, notes


# ---- languages ---------------------------------------------------------------------------------------------------------------------------
def _holes(s: str) -> Counter:
    return Counter(h for h in HOLE.findall(s) if h[0] in "{%" and h != "%%")


def _languages(a: dict, found: tr.Found, want: list) -> tuple[list, list, dict]:
    rows, out, notes = [r for r in found.rows if r["kind"] == "table"], [], []
    if not rows:
        return [], ["No localization table is among the files, so what is missing per language was not checked."], {}
    langs, miss = list(dict.fromkeys([*_langs(found), *want])), {}
    for code in langs:
        lack = [r for r in rows if not r["langs"].get(code, "").strip() and not (code.partition("-")[0] == "en" and r["text"])]
        miss[code] = len(lack)
        out += [{"id": r["id"], "language": code, "text": r["text"], "wrong": "missing"} for r in lack]
        for r in rows:
            s = r["langs"].get(code, "")
            if not s or not r["text"]:
                continue
            if _holes(s) != _holes(r["text"]):
                a_, b_ = _holes(r["text"]), _holes(s)
                out.append({"id": r["id"], "language": code, "text": s, "wrong": "placeholders differ: " + "; ".join(x for x in (f"lacks {' '.join((a_ - b_).elements())}" if a_ - b_ else "", f"has {' '.join((b_ - a_).elements())} too many" if b_ - a_ else "") if x)})
            if s == r["text"] and len(WORD.findall(s)) > 1 and code.partition("-")[0] != "en":
                out.append({"id": r["id"], "language": code, "text": s, "wrong": "the same as the source, so probably not translated"})
    known = {s.strip() for s in found.sources}
    loose = [r for r in found.rows if r["kind"] == "screen" and r["text"].strip() not in known]
    out += [{"id": r["id"], "language": "", "text": r["text"], "wrong": "on the screen, but in no localization table"} for r in loose]
    return out, notes, miss


# ---- doubled -----------------------------------------------------------------------------------------------------------------------------
def _doubled(rows: list) -> tuple[list, list]:
    by: dict = {}
    for r in rows:
        s = TAG.sub(" ", r["text"]).casefold()
        if WORD.search(s):
            by.setdefault(" ".join(WORD.findall(s)) + "|" + " ".join(re.findall(r"\d+", s)), []).append(r)
    out = []
    for k, same in by.items():
        ways = list(dict.fromkeys(r["text"] for r in same))
        if len(same) > 1:
            sort = "same" if len(ways) == 1 else "differs only in spaces at the ends" if len({w.strip() for w in ways}) == 1 else "differs only in signs, capitals or tags"
            out.append({"sort": sort, "texts": ways[:6], "ids": [r["id"] for r in same][:12], "times": len(same)})
    keys = [k for k in by if len(k) >= 14]
    seen: dict = {}
    for n, k in enumerate(keys):
        for w in set(k.partition("|")[0].split()):
            seen.setdefault(w, []).append(n)
    tried, cut_ = set(), False
    for n, k in enumerate(keys):
        rare = sorted(set(k.partition("|")[0].split()), key=lambda w: len(seen[w]))[:4]
        for m in {m for w in rare for m in seen[w] if m > n}:
            if len(tried) >= PAIRS:
                cut_ = True
                break
            tried.add((n, m))
            x, y = k.partition("|")[0], keys[m].partition("|")[0]
            if x == y or min(len(x), len(y)) / max(len(x), len(y)) < 0.8:
                continue
            u, v = x.split(), y.split()
            if len(u) == len(v) and all(len(g) == len(h) == 1 for g, h in zip(u, v) if g != h):   # class A, class B
                continue
            d = difflib.SequenceMatcher(None, x, y, False)
            if d.real_quick_ratio() >= 0.9 and d.quick_ratio() >= 0.9 and d.ratio() >= 0.9:
                r, q = by[k][0], by[keys[m]][0]
                out.append({"sort": "almost the same", "texts": [r["text"], q["text"]], "ids": [r["id"], q["id"]], "times": 2})
    return out, ["Not all pairs were compared for likeness; name fewer files for that."] if cut_ else []


# ---- all checks --------------------------------------------------------------------------------------------------------------------------
def texts_check(app, a, cancel):
    found, files, problems = _gather(a, cancel)
    if not found.rows:
        return {"text": "\n".join(["No text was found.", *_left(found)]), "data": {}, "problems": problems}
    project = settings.of(a.get("project"))
    source, want = a.get("source_language") or project.get("source_language") or "en", a.get("languages") or project.get("languages") or []
    own = {w.casefold() for s in [*a.get("own_words", []), *project.get("words", [])] for w in [s, *WORD.findall(s)]}
    checks, size, page = a.get("checks") or list(CHECKS), 200 if a.get("detail") else 15, a.get("page", 1)
    out, data, tail = [f"{len(found.rows):,} texts from {len(files)} file{'s' * (len(files) != 1)}."], {"all": len(found.rows)}, []

    def give(title: str, rows: list, say_) -> None:
        part = rows[(page - 1) * size:page * size]
        out.extend(["", f"{title}: {len(rows) or 'nothing found'}", *map(say_, part)])
        if len(rows) > page * size:
            out.append(f"  and {len(rows) - page * size} more (page {page + 1}, or detail: true)")
    tag = lambda r: f"  - {line(r['id'], 80)}" + (f" [{r['language']}]" if r.get("language") else "")
    broken = [{"id": r["id"], "language": c, "text": s} for r in found.rows for c, s in [("", r["text"]), *r["langs"].items()] if BROKEN.search(s)]
    if broken:
        data["broken"] = broken[:500]
        give("Broken letters (text saved in one encoding and read in another)", broken, lambda r: f"{tag(r)}: {line(r['text'], 120)}")
    if "width" in checks:
        rows, notes = _width(app, a, found.rows, cancel)
        data["width"], tail = rows[:500], tail + notes
        give("Too long", rows, lambda r: f"{tag(r)}: {r['wrong']}: {line(r['text'], 100)}")
    if "spelling" in checks:
        rows, notes = _spelling(a, found.rows, source, own)
        data["spelling"], tail = rows[:500], tail + notes
        say_ = lambda r: f"{tag(r)}: {r['word']}" + (f" ({r['times']} times)" if r["times"] > 1 else "") + (f", meant: {' or '.join(r['near'])}?" if r["near"] else "") + f"  in: {line(r['text'], 80)}"
        give("Spelling", [r for r in rows if r["sort"] == "wrong?"], say_)
        if some := [r for r in rows if r["sort"] == "other English"]:
            give("British and American spelling mixed", some, say_)
        if names := [r["word"] for r in rows if r["sort"] == "own name?"]:
            out += ["", f"Not in the word list, probably the game's own names ({len(names)}): {', '.join(names[:400 if a.get('detail') else 40])}{' ...' if len(names) > 40 and not a.get('detail') else ''}",
                    "  Put the right ones into `words` with project_set; they are not asked about again."]
    if "languages" in checks:
        rows, notes, miss = _languages(a, found, [w.lower().replace("_", "-") for w in want])
        data["languages"], data["missing"], tail = rows[:500], miss, tail + notes
        if miss:
            give("Languages (" + ", ".join(f"{c}: {n} missing" for c, n in miss.items()) + ")", rows, lambda r: f"{tag(r)}: {r['wrong']}: {line(r['text'], 100)}")
    if "doubled" in checks:
        rows, notes = _doubled(found.rows)
        data["doubled"], tail = rows[:500], tail + notes
        rows.sort(key=lambda r: ("almost the same", "differs only in spaces at the ends", "differs only in signs, capitals or tags", "same").index(r["sort"]))
        give("Doubled", rows, lambda r: f"  - {r['sort']}, {r['times']} times: " + " | ".join(line(t, 80) for t in r["texts"]) + f"  ({', '.join(line(i, 50) for i in r['ids'][:3])})")
    return {"text": "\n".join([*out, "", *tail, *_left(found)]), "data": data, "problems": problems}


FILES = many("files or folders: .rbxlx or .rbxmx saved from Studio, a localization .csv or .json, .luau files", path("a file or folder"), 60)
EVERY, SCRIPTS = flag("true: also single words that may be names in the code"), flag("true: also the texts inside the scripts of a saved place")
SCREEN = many("the screen the sizes are worked out for, in pixels (default 1280, 720)", number("pixels", 100, 8000), 2, 2)
CODE = text("a language such as de or es-es", 10, pattern=r"[A-Za-z]{2,3}(?:[-_][A-Za-z]{2,4})?")
TOOLS = [
    Tool("texts_list", "Every text of a game in one table, with its place and its translations: from saved places, localization tables, Luau and JSON. `to` writes the whole table as .csv, .json or .md.",
         obj(("files",), files=FILES, words=text("only texts with these words", 200), everything=EVERY, scripts=SCRIPTS, page=number("which page", 1, 10_000), to=path("also write all of it here (.csv, .json, .md)"),
             overwrite=flag("true: replace that file"), detail=flag("true: longer pages, all languages")), texts_list, changes=True, now=WRITTEN),
    Tool("texts_check", "What is wrong with a game's texts: too long for their label or a width you give, misspelled (word lists on this PC), missing or broken per language, doubled or nearly the same. Changes nothing.",
         obj(("files",), files=FILES, checks=many("only these", choice("a check", *CHECKS), 4), everything=EVERY, scripts=SCRIPTS, screen=SCREEN,
             limits=many("widths that must hold", obj(("texts",), texts=text("which texts: part of the id with *, for example *Towers.*.name*", 200), width=number("pixels", 1, 8000), letters=number("or: at most so many letters", 1, 10_000),
                                                      font=text("Roblox font, for example Fredoka One (default Arial)", 80), size=number("TextSize (default 14)", 1, 300), lines=number("lines that fit (default 1)", 1, 100)), 40),
             languages=many("the languages the game should have (default: the project's)", CODE, 60), source_language={**CODE, "description": "the language the game is written in (default: the project's, or en)"},
             own_words=many("words that are right in this game", text("a word or name", 80), 1000), project=text("whose settings count, when not the folder you work in", 1000), page=number("which page", 1, 10_000),
             detail=flag("true: up to 200 of each")), texts_check, long=600),
]
