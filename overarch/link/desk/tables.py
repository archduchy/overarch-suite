"""Tables of numbers and texts out of a Luau, JSON or CSV file, with the place of each value, and changes to single values that
leave the rest of the file as it is. The nodes are those of luau.py. Standard library only."""
from __future__ import annotations

import json
import math
import re
from json import scanner
from pathlib import Path

from ..safe import CONTROL, Refused, line
from . import luau

ENDINGS = (".luau", ".lua", ".json", ".csv", ".tsv")
CAP = 20_000_000
MOST_HITS = 2000      # values one change may touch
PLAIN = re.compile(r"[A-Za-z_][\w-]*|\d+")
PART = re.compile(r"""\[(?:"((?:\\.|[^"\\])*)"|(-?\d+(?:\.\d+)?))\]|([^.\[\]]+)""")
SPACE = re.compile(r"[ \t\r\n]*")
REST = re.compile(r"[ \t]*(?P<comma>[,;])?[ \t]*(?P<note>--[^\r\n]*)?")   # what follows an entry in its line


# ---- names ---------------------------------------------------------------------------------------------------------------------
def say(parts: list) -> str:
    """Maps.Map1.spots.3, with ["..."] round a part that holds a dot, a space or a bracket."""
    out = ""
    for p in parts:
        s = str(p)
        out += (f".{s}" if out else s) if PLAIN.fullmatch(s) or re.fullmatch(r"[^.\[\]\"\\]+", s) else "[" + json.dumps(s, ensure_ascii=False) + "]"
    return out


def split(path: str) -> list[str]:
    out, i = [], 0
    while i < len(path):
        if path[i] == "." and out:
            i += 1
        m = PART.match(path, i)
        if not m:
            raise Refused(f"“{line(path, 100)}” is no name of a value. It looks like Maps.Map1.castleHp or Towers.list.3.damage; a part with a dot in it: [\"a.b\"].")
        out.append(json.loads(f'"{m[1]}"') if m[1] is not None else m[2] or m[3].strip())
        i = m.end()
    return out


# ---- JSON and CSV as nodes -------------------------------------------------------------------------------------------------------
def _json(text: str, i=0, deep=0) -> tuple[dict, int]:
    def bad(at, what):
        return Refused(f"It is no proper JSON: line {text.count(chr(10), 0, at) + 1}, {what}.")
    i = SPACE.match(text, i).end()
    if deep > 100:
        raise bad(i, "nested too deep")
    c = text[i:i + 1]
    if c not in ("{", "["):
        try:
            v, j = scanner.py_make_scanner(json.JSONDecoder(strict=False))(text, i)
        except (StopIteration, ValueError):
            raise bad(i, "a value was expected") from None
        return {"is": "value", "a": i, "b": j, "value": v}, j
    node, j, end, n = {"is": "table", "a": i, "b": 0, "items": [], "list": c == "["}, i + 1, "}" if c == "{" else "]", 0
    j = SPACE.match(text, j).end()
    while text[j:j + 1] != end:
        a = j
        if c == "{":
            if text[j:j + 1] != '"':
                raise bad(j, "a name in quotes was expected")
            try:
                key, j = json.decoder.scanstring(text, j + 1, False)
            except ValueError:
                raise bad(a, "a name has no end") from None
            j = SPACE.match(text, j).end()
            if text[j:j + 1] != ":":
                raise bad(j, "a colon was expected")
            j += 1
        else:
            key = n = n + 1
        one, j = _json(text, j, deep + 1)
        node["items"].append({"key": key, "node": one, "a": a, "b": one["b"]})
        j = SPACE.match(text, j).end()
        if text[j:j + 1] == ",":
            j = SPACE.match(text, j + 1).end()
        elif text[j:j + 1] != end:
            raise bad(j, f"a comma or {end} was expected")
    node["b"] = j + 1
    return node, j + 1


def cells(text: str, by: str) -> list[list[tuple[int, int, str]]]:
    """Rows of (from, to, what it says) of a CSV file."""
    rows, row, i, n = [], [], 0, len(text)
    while i < n:
        a = i
        if text[i] == '"':
            j = i + 1
            while True:
                k = text.find('"', j)
                if k < 0:
                    raise Refused(f"A cell that begins in line {text.count(chr(10), 0, a) + 1} has a quote without its end.")
                if text[k + 1:k + 2] != '"':
                    break
                j = k + 2
            i, said = k + 1, text[a + 1:k].replace('""', '"')
            while i < n and text[i] not in by + "\r\n":
                said += text[i]
                i += 1
        else:
            while i < n and text[i] not in by + "\r\n":
                i += 1
            said = text[a:i]
        row.append((a, i, said))
        if i < n and text[i] == by:
            i += 1
            if i == n or text[i] in "\r\n":
                row.append((i, i, ""))
        if i >= n or text[i] in "\r\n":
            i += 2 if text[i:i + 2] == "\r\n" else 1
            rows.append(row)
            row = []
    return [r for r in rows if len(r) > 1 or r[0][2].strip()]


def guess(s: str):
    """What a CSV cell means: a number, true, false, or the text."""
    if re.fullmatch(r"-?(?:0|[1-9]\d{0,17})", s):
        return int(s)
    if re.fullmatch(r"-?(?:\d+\.\d*|\.\d+|\d+(?:\.\d+)?[eE][+-]?\d+)", s) and math.isfinite(float(s)):
        return float(s)
    return {"true": True, "false": False, "": None}.get(s.lower(), s)


def _csv(text: str, by: str) -> tuple[dict, dict]:
    rows = cells(text, by)
    if not rows:
        raise Refused("The file is empty.")
    heads = []
    for n, (_, _, s) in enumerate(rows[0], 1):
        s = s.strip() or f"column {n}"
        heads.append(s if s not in heads else f"{s} ({n})")
    names = [r[0][2].strip() for r in rows[1:]]
    own = len(set(names)) == len(names) and all(names)   # the first column tells the rows apart
    node = {"is": "table", "a": rows[0][0][0], "b": len(text), "items": []}
    for n, r in enumerate(rows[1:], 1):
        one = {"is": "table", "a": r[0][0], "b": r[-1][1], "items": [{"key": h, "a": a, "b": b, "node": {"is": "value", "a": a, "b": b, "value": guess(s), "said": s}} for h, (a, b, s) in zip(heads, r)]}
        node["items"].append({"key": names[n - 1] if own else n, "node": one, "a": one["a"], "b": one["b"]})
    return node, {"heads": heads, "own": own, "long": [n for n, r in enumerate(rows[1:], 2) if len(r) > len(heads)]}


# ---- a file ------------------------------------------------------------------------------------------------------------------------
class Doc:
    """text: the file as it stands. top: one table node over everything."""

    def __init__(self, raw: bytes, name: str):
        self.name, self.kind = name, Path(name).suffix.lower().lstrip(".").replace("lua", "luau").replace("luauu", "luau")
        self.mark = raw[:3] == b"\xef\xbb\xbf"
        try:
            self.text = raw[3 if self.mark else 0:].decode("utf-8")
        except UnicodeDecodeError as e:
            raise Refused(f"{name} is not UTF-8 text (byte {e.start + 1}), so it can't be read without spoiling it.") from None
        self.read()

    @classmethod
    def load(cls, p: Path) -> "Doc":
        if p.stat().st_size > CAP:
            raise Refused(f"{p.name} is larger than {CAP // 1_000_000} MB.")
        return cls(p.read_bytes(), p.name)

    def bytes(self) -> bytes:
        return (b"\xef\xbb\xbf" if self.mark else b"") + self.text.encode("utf-8")

    def read(self) -> None:
        self.more, self.twice, self.open = {}, set(), 0
        if self.kind == "luau":
            self.top = self._luau()
        elif self.kind == "json":
            self.top, end = _json(self.text)
            if self.text[end:].strip():
                raise Refused(f"{self.name}: there is something after the end of the JSON.")
            if self.top["is"] != "table":
                raise Refused(f"{self.name} holds a single value, no table.")
        else:
            self.by = "\t" if self.kind == "tsv" else max(",;\t", key=lambda c: self.text.partition("\n")[0].count(c))
            self.top, self.more = _csv(self.text, self.by)

    def _luau(self) -> dict:
        """The tables a file sets, hung into one: `Maps.Map1 = {...}` stands under Maps."""
        top = {"is": "table", "a": 0, "b": 0, "items": [], "made": True}
        for name, node in luau.Reader(self.text).roots():
            at = top
            for p in name[:-1]:
                one = next((x for x in at["items"] if str(x["key"]) == str(p)), None)
                if one is None or one["node"]["is"] != "table":
                    one = {"key": p, "node": {"is": "table", "a": 0, "b": 0, "items": [], "made": True}, "a": 0, "b": 0}
                    at["items"].append(one)
                at = one["node"]
            had = next((x for x in at["items"] if str(x["key"]) == str(name[-1])), None)
            if had is not None:
                self.twice.add(tuple(str(p) for p in name))
                at["items"].remove(had)
            at["items"].append({"key": name[-1], "node": node, "a": node["a"], "b": node["b"], "own": True})
        return top

    def line(self, a: int) -> int:
        return self.text.count("\n", 0, a) + 1

    def raw(self, node: dict) -> str:
        return self.text[node["a"]:node["b"]]

    # ---- finding ---------------------------------------------------------------------------------------------------------------
    def find(self, path: str | list, star=False) -> list[tuple[list, dict, dict]]:
        """[(its name's parts, its item, the table it stands in)]. `*` stands for every entry when star is set."""
        parts = split(path) if isinstance(path, str) else path
        got = [([], {"key": "", "node": self.top, "a": 0, "b": 0}, None)]
        for n, p in enumerate(parts):
            now = []
            for name, item, _ in got:
                node = item["node"]
                if node["is"] != "table":
                    continue
                for x in node["items"]:
                    if p == "*" and star or str(x["key"]) == str(p):
                        now.append(([*name, x["key"]], x, node))
            if not now:
                near = sorted({str(x["key"]) for _, item, _ in got for x in item["node"].get("items", [])})
                what = f"“{say(parts[:n])}” in {self.name}" if n else self.name
                raise Refused(f"There is no “{line(p, 60)}” in {what}." + (f" It has: {', '.join(near[:30])}{' ...' if len(near) > 30 else ''}." if near else
                              " That is a single value or code, no table."))
            got = now
        if len(got) > MOST_HITS:
            raise Refused(f"“{line(path, 80)}” fits {len(got):,} values; {MOST_HITS:,} is the most for one change.")
        return got

    def tables(self) -> list[dict]:
        """The tables somebody would look at: those with two or more rows or values, outermost first."""
        out = []

        def go(name, node, deep):
            items = node["items"]
            some = [x for x in items if x["node"]["is"] == "table"]
            if name and items:
                out.append({"name": say(name), "rows": len(items), "of": "rows" if len(some) * 2 >= len(items) else "values", "line": self.line(node["a"]) if not node.get("made") else 0})
            if deep < 2:
                for x in some:
                    go([*name, x["key"]], x["node"], deep + 1)
        go([], self.top, 0)
        return out

    def cell(self, node: dict):
        """A value for a table that is looked at: a table inside becomes {n}, code its own words."""
        if node["is"] == "value":
            return node["value"]
        if node["is"] == "code":
            return "=" + line(self.raw(node), 60)
        if len(node["items"]) <= 4 and all(x["node"]["is"] == "value" and type(x["key"]) is int for x in node["items"]):
            return "{" + ", ".join(show(x["node"]["value"]) for x in node["items"]) + "}"
        return "{" + f"{len(node['items'])} entries" + "}"

    def grid(self, node: dict) -> tuple[list[str], list[tuple[str, dict]]]:
        """(columns, [(row, {column: value})]). A small table inside a row gives columns of its own, such as path.width."""
        heads, rows = [], []
        for x in node["items"]:
            row, one = {}, x["node"]
            if one["is"] != "table":
                row["value"] = self.cell(one)
            else:
                for y in one["items"]:
                    sub = y["node"]
                    if sub["is"] == "table" and sub["items"] and len(sub["items"]) <= 12 and all(type(z["key"]) is not int and z["node"]["is"] != "table" for z in sub["items"]):
                        row.update({say([y["key"], z["key"]]): self.cell(z["node"]) for z in sub["items"]})
                    else:
                        row[say([y["key"]])] = self.cell(sub)
            heads += [k for k in row if k not in heads]
            rows.append((str(x["key"]), row))
        return heads, rows

    # ---- changing ----------------------------------------------------------------------------------------------------------------
    def written(self, v, node=None) -> str:
        """A value as this kind of file writes it."""
        if isinstance(v, str) and CONTROL.search(v.replace("\n", "").replace("\t", "")):
            raise Refused("The new text has a character in it that can't be used.")
        if isinstance(v, float) and not math.isfinite(v):
            raise Refused("The new number is no number.")
        if self.kind in ("csv", "tsv"):
            if isinstance(v, (dict, list)):
                raise Refused("A cell of a CSV file holds one value, no table.")
            s = "" if v is None else show(v)
            return '"' + s.replace('"', '""') + '"' if re.search(rf'[{re.escape(self.by)}"\r\n]', s) or s != s.strip() else s
        if self.kind == "json":
            return json.dumps(v, ensure_ascii=False)
        if isinstance(v, str):
            return luau.quote(v)
        if isinstance(v, list):
            return "{ " + ", ".join(self.written(x) for x in v) + " }" if v else "{}"
        if isinstance(v, dict):
            return "{ " + ", ".join((k if re.fullmatch(r"[A-Za-z_]\w*", k) and k not in luau.WORDS else f"[{luau.quote(k)}]") + " = " + self.written(x) for k, x in v.items()) + " }" if v else "{}"
        return "nil" if v is None else show(v)

    def put(self, spans: list[tuple[int, int, str]]) -> None:
        """New text in the place of [from, to), the last one first, and the file read again."""
        out = self.text
        for _, (a, b, s) in sorted(enumerate(spans), key=lambda x: (x[1][0], x[0]), reverse=True):   # at one place: in the order given
            out = out[:a] + s + out[b:]
        old, self.text = self.text, out
        try:
            self.read()
        except Refused as e:
            self.text = old
            self.read()
            raise Refused(f"The change would leave {self.name} unreadable ({e}), so it was not made.") from None

    def clear(self, name: list) -> None:
        for t in self.twice:
            if tuple(str(p) for p in name[:len(t)]) == t:
                raise Refused(f"{say(list(t))} is set more than once in {self.name}, so it is not clear which one counts. Change that by hand.")

    def change(self, c: dict) -> list[dict]:
        """One change; [{"at", "old", "new"}], read back from the new text."""
        ways = [k for k in ("value", "times", "plus", "add", "remove") if k in c]
        if len(ways) != 1 or ways == ["remove"] and c["remove"] is not True:
            raise Refused(f"{line(c['at'], 80)}: give exactly one of value, times, plus, add, or remove: true.")
        way = ways[0]
        if way == "add":
            return self._add(c)
        if way == "remove":
            return self._remove(c)
        try:
            hits = self.find(c["at"], True)
        except Refused:
            if way == "value" and c.get("new"):
                return self._new(c)
            raise
        spans, out = [], []
        for name, item, _ in hits:
            self.clear(name)
            node = item["node"]
            if node.get("made") or node["is"] == "table" and way != "value":
                raise Refused(f"{say(name)} is a table, no single value.")
            old = self.cell(node)
            if way == "value":
                new = c["value"]
            else:
                if type(old) not in (int, float):
                    if "*" in split(c["at"]) and node["is"] == "value":
                        continue
                    raise Refused(f"{say(name)} is {show(old)}, no number, so it can't be reckoned with. Give a `value`.")
                x = c[way]
                if type(x) not in (int, float) or not math.isfinite(x):
                    raise Refused(f"{way} has to be a number.")
                new = old * x if way == "times" else old + x
                new = round(new) if c.get("whole") else float(f"{new:.10g}")
                new = int(new) if new == int(new) and abs(new) < 1e15 else new
            spans.append((node["a"], node["b"], self.written(new)))
            out.append({"at": say(name), "old": old, "new": new, "parts": name})
        if not out:
            raise Refused(f"“{line(c['at'], 80)}” fits no number.")
        self.put(spans)
        for o in out:
            got = self.find(o.pop("parts"))[0][1]["node"]
            is_ = got["value"] if got["is"] == "value" else None
            if isinstance(o["new"], (dict, list)):
                o["new"] = self.cell(got)
            elif self.kind in ("csv", "tsv"):
                o["new"] = is_
            elif got["is"] != "value" or is_ != o["new"]:
                raise Refused(f"{o['at']} did not read back as {show(o['new'])}, so nothing was kept. That is a fault in this tool.")
        return out

    def _new(self, c: dict) -> list[dict]:
        """A field that is not there yet, in a table that is."""
        *up, key = split(c["at"])
        name, item, _ = self.find(up)[0]
        self.clear(name)
        node = item["node"]
        if node.get("made") or node.get("list") or self.kind in ("csv", "tsv"):
            raise Refused(f"A new field “{line(key, 60)}” can't be put there. In a list or a CSV file, add a row.")
        if self.kind == "json":
            s = json.dumps(key, ensure_ascii=False) + ": " + self.written(c["value"]) + (", " if node["items"] else "")
        else:
            s = " " + (key if re.fullmatch(r"[A-Za-z_]\w*", key) and key not in luau.WORDS else f"[{luau.quote(key)}]") + " = " + self.written(c["value"]) + ("," if node["items"] else " ")
        self.put([(node["a"] + 1, node["a"] + 1, s)])
        return [{"at": say([*name, key]), "old": None, "new": self.cell(self.find([*name, key])[0][1]["node"]), "added": True}]

    def _add(self, c: dict) -> list[dict]:
        name, item, _ = self.find(c["at"])[0] if c["at"] != "*" else ([], {"node": self.top}, None)
        self.clear(name)
        node, key, v = item["node"], c.get("key"), c["add"]
        if node["is"] != "table" or node.get("made"):
            raise Refused(f"{line(c['at'], 80)} is no table a row can be added to" + (": its entries are set one by one in the file. Add the new one by hand." if node.get("made") else "."))
        if key is not None and any(str(x["key"]) == str(key) for x in node["items"]):
            raise Refused(f"{say([*name, key])} is there already. Change it with `value`.")
        nl = "\r\n" if "\r\n" in self.text else "\n"
        if self.kind in ("csv", "tsv"):
            heads = self.more["heads"]
            if not isinstance(v, dict) or (strange := [k for k in v if k not in heads]):
                raise Refused("A row of a CSV file is given as {column: value}. Its columns: " + ", ".join(heads[:40]) + ".")
            s = self.by.join(self.written(v.get(h)) for h in heads)
            end = len(self.text.rstrip("\r\n"))
            self.put([(end, len(self.text), nl + s + nl)])
            last = self.top["items"][-1]
            return [{"at": say([last["key"]]), "old": None, "new": "{" + f"{len(v)} cells" + "}", "added": True}]
        keyed = [x for x in node["items"] if type(x["key"]) is not int] if not node.get("list") else []
        if key is None and keyed or key is not None and node["items"] and not keyed:
            raise Refused(f"{say(name) or 'The table'} {'names its entries: give the new one a `key`' if keyed else 'is a list: leave `key` out'}.")
        if self.kind == "json":
            s = (json.dumps(str(key), ensure_ascii=False) + ": " if key is not None else "") + self.written(v)
        else:
            s = ((key if re.fullmatch(r"[A-Za-z_]\w*", key) and key not in luau.WORDS else f"[{luau.quote(key)}]") + " = " if key is not None else "") + self.written(v)
        if node["items"]:
            last = node["items"][-1]
            lead = re.search(r"\n([ \t]*)$", self.text[:last["a"]])
            after = REST.match(self.text, last["b"])   # its comma and a note behind it stay with it
            spans = [] if after["comma"] else [(last["b"], last["b"], ",")]
            if lead:
                spans.append((after.end(), after.end(), nl + lead[1] + s + ("," if after["comma"] else "")))
            elif after["note"]:
                raise Refused(f"{say(name)}: a note stands behind the last entry in the same line. Add the new one by hand.")
            else:
                spans.append((after.end("comma") if after["comma"] else last["b"], after.end("comma") if after["comma"] else last["b"], " " + s))
            self.put(spans)
        else:
            self.put([(node["a"] + 1, node["a"] + 1, f" {s} " if self.kind == "luau" else s)])
        got = self.find(name)[0][1]["node"]["items"][-1] if name else self.top["items"][-1]
        return [{"at": say([*name, got["key"]]), "old": None, "new": self.cell(got["node"]), "added": True}]

    def _remove(self, c: dict) -> list[dict]:
        name, item, node = self.find(c["at"])[0]
        self.clear(name)
        if item.get("own") or item["node"].get("made"):
            raise Refused(f"{say(name)} is set by a line of its own in the file. Take that out by hand.")
        old, (a, b) = self.cell(item["node"]), (item["a"], item["b"])
        if self.kind in ("csv", "tsv"):
            if len(name) != 1:
                raise Refused("Only whole rows of a CSV file can be removed. Set a cell to an empty text instead.")
            b += len(re.match(r"\r?\n|", self.text[b:])[0])
        else:
            here = node["items"].index(item)
            last, after = here + 1 == len(node["items"]), REST.match(self.text, b)
            begins = self.text.rfind("\n", 0, a) + 1
            if not self.text[begins:a].strip() and self.text[after.end():after.end() + 1] in ("\r", "\n"):   # it has its lines to itself
                a, b = begins, self.text.index("\n", after.end()) + 1
            elif after["comma"]:
                b = after.end("comma")
                b += len(re.match(r"[ \t]*", self.text[b:])[0])
            if last and here and self.kind == "json":   # JSON bears no comma behind the last one
                before = node["items"][here - 1]["b"]
                comma = self.text.index(",", before, a)
                self.put([(a, b, ""), (comma, comma + 1, "")])
                return [{"at": say(name), "old": old, "new": None, "removed": True}]
        self.put([(a, b, "")])
        return [{"at": say(name), "old": old, "new": None, "removed": True}]


def show(v) -> str:
    if v is None:
        return "-"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, float):
        s = repr(v)
        return s[:-2] if s.endswith(".0") else s
    return str(v)


def text_table(heads: list[str], rows: list[list], most=40) -> str:
    """Columns under each other, numbers to the right."""
    said = [[line(show(c), most) for c in r] for r in rows]
    wide = [max([len(h), *(len(r[n]) for r in said)]) for n, h in enumerate(heads)]
    right = [bool(rows) and all(type(r[n]) in (int, float) or r[n] is None for r in rows) for n in range(len(heads))]

    def one(r):
        return "  ".join(c.rjust(w) if k else c.ljust(w) for c, w, k in zip(r, wide, right)).rstrip()
    return "\n".join([one(heads), *map(one, said)])
