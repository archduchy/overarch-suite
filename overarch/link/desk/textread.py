"""Finds the texts of a game: in saved places and models (.rbxlx, .rbxmx), localization tables (CSV, JSON) and Luau files.
A row: {"id", "text", "where", "kind", "langs": {code: text}, "box": what is known of the label it stands in}. Files are read as
a stream and never run. Standard library only."""
from __future__ import annotations

import json
import re
from pathlib import Path

from .. import rbxfile as rbx
from ..safe import Refused, line
from . import luau
from .tables import CAP, cells, say

ENDINGS = (".rbxlx", ".rbxmx", ".csv", ".tsv", ".json", ".luau", ".lua")
XML_CAP = 400_000_000
MOST = 40_000
LOCALE = re.compile(r"[a-z]{2,3}(?:[-_][a-z]{2,4})?", re.I)
HEADS = ("key", "source", "context", "example")
SHOWN = {"TextLabel": ("Text",), "TextButton": ("Text",), "TextBox": ("Text", "PlaceholderText"), "ProximityPrompt": ("ActionText", "ObjectText"), "Tool": ("ToolTip",),
         "Dialog": ("InitialPrompt", "GoodbyeDialog"), "DialogChoice": ("UserDialog", "ResponseDialog", "GoodbyeDialog"), "Humanoid": ("DisplayName",)}
GUI = {"Frame", "TextLabel", "TextButton", "TextBox", "ImageLabel", "ImageButton", "ScrollingFrame", "CanvasGroup", "ViewportFrame", "VideoFrame"}
FIELDS = {"Name", "Size", "TextSize", "FontSize", "Font", "FontFace", "TextScaled", "TextWrapped", "RichText", "AutomaticSize", "AutoLocalize", "Contents", "SourceLocaleId", "Source", "Value"} | {p for v in SHOWN.values() for p in v}
NAMED = re.compile(r"(?:^|_)(?:name|title|text|desc|description|label|hint|tip|message|header|caption|prompt|body|line|says?|button|toast)s?\d*$|(?:Name|Title|Text|Desc|Description|Label|Hint|Tip|Message|Header|Caption|Prompt|Body)s?\d*$", re.I)
NOT_TEXT = re.compile(r"(?:rbx\w*|https?|roblox)[:/].*|#[0-9a-fA-F]{3,8}|[\w.-]+/[\w./-]*|[\W\d_]*|[a-z]\w*|[A-Z0-9]*_[A-Z0-9_]*|\w+(?:\.\w+)+|(?:[A-Z][a-z0-9]+){2,}", re.S)


def human(s: str, key="") -> str:
    """"yes", "no", or "unsure": a single word that may be a name in the code as well."""
    s = s.strip()
    if not s or not re.search(r"[^\W\d_]", s):
        return "no"
    if NAMED.search(key) and not re.match(r"(?:rbx\w*|https?):|#[0-9a-f]{6}$", s, re.I):
        return "yes"
    if NOT_TEXT.fullmatch(s):
        return "no"
    return "yes" if re.search(r"\w\s+\S*\w", s) or re.search(r"[!?…]$", s) and len(s) > 2 else "unsure"


class Found:
    def __init__(self):
        self.rows, self.left, self.notes, self.sources = [], {}, [], set()   # sources: the source texts that localization tables hold

    def add(self, **r) -> None:
        if len(self.rows) >= MOST:
            raise Refused(f"More than {MOST:,} texts. Name fewer files.")
        self.rows.append({"langs": {}, "box": None, **r})

    def leave(self, why: str, n=1) -> None:
        self.left[why] = self.left.get(why, 0) + n


def read(p: Path, found: Found, everything=False, scripts=False, screen=(1280, 720)) -> None:
    kind = p.suffix.lower()
    if kind in (".rbxlx", ".rbxmx"):
        _place(p, found, everything, scripts, screen)
    elif kind in (".csv", ".tsv"):
        _csv(p, found)
    elif kind == ".json":
        _json(p, found, everything)
    else:
        _luau(_text(p), p.name, p.stem.removesuffix(".ModuleScript"), found, everything)


def _text(p: Path) -> str:
    if p.stat().st_size > CAP:
        raise Refused(f"{p.name} is larger than {CAP // 1_000_000} MB.")
    try:
        return p.read_bytes().decode("utf-8-sig")
    except UnicodeDecodeError:
        raise Refused(f"{p.name} is not UTF-8 text.") from None


# ---- localization tables -------------------------------------------------------------------------------------------------------------
def _csv(p: Path, found: Found) -> None:
    raw = _text(p)
    head = raw.partition("\n")[0]
    rows = cells(raw, "\t" if p.suffix.lower() == ".tsv" else max(",;\t", key=head.count))
    heads = [c[2].strip() for c in rows[0]] if rows else []
    low = [h.lower() for h in heads]
    langs = {n: h.lower().replace("_", "-") for n, h in enumerate(heads) if h.lower() not in HEADS and LOCALE.fullmatch(h)}
    if "source" not in low and not langs:
        raise Refused(f"{p.name}: its first row names no language and no Source, so it is no localization table. Its columns: {line(', '.join(heads), 200)}.")
    at = {h: low.index(h) for h in HEADS if h in low}
    for n, r in enumerate(rows[1:], 2):
        got = [c[2] for c in r] + [""] * (len(heads) - len(r))
        key, source = (got[at[k]] if k in at else "" for k in ("key", "source"))
        found.add(id=key or line(source, 60) or f"row {n}", text=source or next((got[i] for i in langs if got[i]), ""), where=f"{p.name}, row {n}", kind="table",
                  langs={c: got[i] for i, c in langs.items()}, note=got[at["context"]] if "context" in at else "")
        found.sources.add(source)


def _entries(every: list, where: str, found: Found) -> None:
    """What a LocalizationTable holds: [{"key", "source", "context", "values": {"es": ...}}]"""
    codes = sorted({c.lower().replace("_", "-") for e in every for c in e.get("values") or {}})
    for n, e in enumerate(every, 1):
        have = {c.lower().replace("_", "-"): v for c, v in (e.get("values") or {}).items() if isinstance(v, str)}
        source = str(e.get("source") or "")
        found.add(id=str(e.get("key") or "") or line(source, 60) or f"entry {n}", text=source or next(iter(have.values()), ""), where=f"{where}, entry {n}", kind="table",
                  langs={c: have.get(c, "") for c in codes}, note=str(e.get("context") or ""))
        found.sources.add(source)


def _is_entries(v) -> bool:
    return isinstance(v, list) and bool(v) and all(isinstance(e, dict) and ("source" in e or "key" in e) and isinstance(e.get("values", {}), dict) for e in v)


def _json(p: Path, found: Found, everything: bool) -> None:
    raw = _text(p)
    try:
        d = json.loads(raw)
    except (ValueError, RecursionError) as e:
        raise Refused(f"{p.name} is no proper JSON: {line(e, 120)}.") from None
    if _is_entries(d):
        return _entries(d, p.name, found)

    def leaves(v, name, deep=0):
        if deep > 60:
            raise Refused(f"{p.name} is nested too deep.")
        if isinstance(v, str):
            yield name, v
        elif isinstance(v, (dict, list)):
            for k, x in v.items() if isinstance(v, dict) else enumerate(v, 1):
                yield from leaves(x, [*name, k], deep + 1)
    if isinstance(d, dict) and len(d) > 1 and all(LOCALE.fullmatch(k) and isinstance(v, dict) for k, v in d.items()):   # {"en": {...}, "de": {...}}
        by = {c.lower().replace("_", "-"): {say(k): t for k, t in leaves(v, [])} for c, v in d.items()}
        first = next((c for c in by if c.partition("-")[0] == "en"), next(iter(by)))
        for k in dict.fromkeys(k for v in by.values() for k in v):
            found.add(id=k, text=by[first].get(k) or next(v[k] for v in by.values() if k in v), where=p.name, kind="table", langs={c: v.get(k, "") for c, v in by.items()})
        return
    for name, s in leaves(d, []):
        _maybe(found, s, say(name), str(next((x for x in reversed(name) if isinstance(x, str)), "")), p.name, "data", everything)


def _maybe(found: Found, s: str, id: str, key: str, where: str, kind: str, everything: bool) -> None:
    h = human(s, key)
    if h == "yes" or everything and h == "unsure":
        found.add(id=id, text=s, where=where, kind=kind)
    elif h == "unsure":
        found.leave("single words that may be names in the code (everything: true shows them)")


# ---- Luau ------------------------------------------------------------------------------------------------------------------------------
def _luau(text: str, name: str, short: str, found: Found, everything: bool, kind="code") -> None:
    r = luau.Reader(text)
    seen = {}

    def go(parts, node):
        if node["is"] == "table":
            for x in node["items"]:
                go([*parts, x["key"]], x["node"])
        elif node["is"] == "value" and isinstance(node["value"], str):
            seen[node["a"]] = parts
    try:
        for parts, node in r.roots():
            go(parts, node)
    except Refused as e:
        found.notes.append(f"{name}: {e} Its texts are listed by their line.")
    at, n = 0, 1
    for i, t in enumerate(r.toks):
        if t.kind != "string":
            continue
        n, at = n + text.count("\n", at, t.a), t.a
        if (s := luau.unquote(t.text)) is None:
            found.leave("texts with {parts} the game fills in")
            s = re.sub(r"(?<!\\)\{[^}]*\}", "{}", t.text[1:-1])
            if not everything:
                continue
        parts = seen.get(t.a)
        if parts is None:
            if r.at(i - 1) in ("[", "require", "GetService", "WaitForChild", "FindFirstChild") or r.at(i - 1) == "(" and r.at(i - 2) in (
                    "GetService", "WaitForChild", "FindFirstChild", "FindFirstChildOfClass", "FindFirstChildWhichIsA", "IsA", "new", "GetAttribute", "SetAttribute", "GetAttributeChangedSignal",
                    "GetPropertyChangedSignal", "error", "warn", "print", "assert", "require", "find", "match", "gsub", "gmatch", "HasTag", "AddTag", "GetTagged") or r.at(i + 1) == "]":
                found.leave("words of the code itself (names, messages for the console)")
                continue
        key = next((str(x) for x in reversed(parts or []) if isinstance(x, str)), r.at(i - 2) if r.at(i - 1) == "=" else "")
        _maybe(found, s, f"{short}: {say(parts)}" if parts else f"{short}: line {n}", key, f"{name}, line {n}", kind, everything)


# ---- saved places and models ------------------------------------------------------------------------------------------------------------
def _place(p: Path, found: Found, everything: bool, scripts: bool, screen) -> None:
    if p.stat().st_size > XML_CAP:
        raise Refused(f"{p.name} is larger than {XML_CAP // 1_000_000} MB.")
    items = []
    with open(p, "rb") as f:
        if f.read(8) == b"<roblox!":
            raise Refused(f"{p.name} is a binary place with a wrong ending. Save it from Studio as .rbxlx.")
        try:
            for what, a, _ in rbx.walk(f):
                if what == "open":
                    items.append({"class": a, "p": {}, "kids": [], "waits": []})
                elif what == "props":
                    it = items[-1]
                    for k, el in a.items():
                        if k in FIELDS and (k != "Source" or scripts) and (k != "Value" or it["class"] == "StringValue") and (v := rbx.xml_value(el)):
                            it["p"][k] = v[1].decode("utf-8", "replace") if isinstance(v[1], bytes) else v[1]
                elif what == "close":
                    _item(items.pop(), items, found, p.name, everything, scripts, screen)
        except rbx.TooBig as e:
            raise Refused(f"{p.name} {e}.") from None
        except rbx.Damaged as e:
            raise Refused(f"{p.name}: {e}. {'What stood before it was read.' if found.rows else 'Nothing was read.'}") from None


def _item(it: dict, over: list, found: Found, name: str, everything: bool, scripts: bool, screen) -> None:
    c, p = it["class"], it["p"]
    where = "/".join([str(o["p"].get("Name") or o["class"]) for o in over][-6:] + [str(p.get("Name") or c)])
    if over:
        over[-1]["kids"].append(c)
    if c in SHOWN:
        for f in SHOWN[c]:
            s = p.get(f)
            if isinstance(s, str) and re.search(r"[^\W\d_]", s):
                if c == "Humanoid" and s == "Humanoid":
                    continue
                r = {"id": where + ("" if f == "Text" else f".{f}"), "text": s, "where": name, "kind": "screen", "langs": {}, "box": None}
                if c.startswith("Text"):
                    font, weight, _ = p.get("FontFace") or ("", 400, "")
                    r["box"] = {"text": p.get("TextSize", 14.0), "font": font, "weight": weight, "scaled": p.get("TextScaled", False), "wrap": p.get("TextWrapped", False),
                                "rich": p.get("RichText", False), "auto": p.get("AutomaticSize", 0) != 0}
                    it["waits"].append((r, [it]))
                else:
                    found.add(**r)
            elif isinstance(s, str) and s.strip():
                found.leave("labels without a letter")
    elif c == "LocalizationTable" and isinstance(p.get("Contents"), str):
        try:
            every = json.loads(p["Contents"] or "[]")
        except ValueError:
            found.notes.append(f"{where}: this LocalizationTable can't be read.")
            every = []
        if _is_entries(every):
            _entries(every, where, found)
    elif c == "StringValue" and isinstance(p.get("Value"), str):
        _maybe(found, p["Value"], where, "", name, "value", everything)
    elif c in ("Script", "LocalScript", "ModuleScript"):
        if scripts and isinstance(p.get("Source"), str):
            try:
                _luau(p["Source"], where, str(p.get("Name") or c), found, everything, "code")
            except Refused as e:
                found.notes.append(f"{where}: {e} Its texts are not listed.")
        else:
            found.leave("scripts (scripts: true reads the texts in them)")
    if it["waits"] and (c in ("ScreenGui", "BillboardGui", "SurfaceGui") or not over):   # a label waits until what stands round it is known
        for r, chain in it["waits"]:
            r["box"]["px"], r["box"]["why"] = _pixels(chain, screen)
            found.add(**r)
    elif it["waits"]:
        for _, chain in it["waits"]:
            chain.append(over[-1])
        over[-1]["waits"] += it["waits"]
    it["waits"] = []


def _pixels(chain: list, screen) -> tuple[list | None, str]:
    """([width, height] of the label, "") or (None, why it is not known). chain: the label, what it lies in, and so on."""
    def one(n: int, axis: str):
        it = chain[n]
        if it["class"] in ("ScreenGui", "SurfaceGui") or it["class"] not in GUI and it["class"] != "BillboardGui":
            if it["class"] != "ScreenGui":
                raise Unknown("its size depends on " + ("a SurfaceGui" if it["class"] == "SurfaceGui" else "what it is put into"))
            return screen["XY".index(axis)]
        size = it["p"].get("Size")
        if size is None:
            raise Unknown("no size was saved")
        part, fixed = size[:2] if axis == "X" else size[2:]
        kids, over = it["kids"], chain[n + 1] if n + 1 < len(chain) else None
        if set(kids) & {"UIAspectRatioConstraint", "UISizeConstraint", "UIFlexItem"} or n == 0 and "UIPadding" in kids:
            raise Unknown("a constraint, padding or flex changes its size")
        if over and set(over["kids"]) & {"UIGridLayout", "UITableLayout", "UIPageLayout"}:
            raise Unknown("a grid or page layout sets its size")
        if not part:
            return fixed
        if it["class"] == "BillboardGui" or over is None:
            raise Unknown("its size depends on " + ("the distance to the camera" if it["class"] == "BillboardGui" else "what it is put into"))
        if over["class"] == "ScrollingFrame" or "UIPadding" in over["kids"] or over["p"].get("AutomaticSize", 0):
            raise Unknown("padding, a scrolling frame or an automatic size round it changes its size")
        return one(n + 1, axis) * part + fixed
    try:
        return [round(one(0, "X"), 1), round(one(0, "Y"), 1)], ""
    except Unknown as e:
        return None, str(e)


class Unknown(Exception):
    """A size that can't be told from the file."""
