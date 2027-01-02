"""Reads the tables in a Luau file without running it, and remembers where each value stands, so one value can be changed and
everything else, comments too, stays as it is. Standard library only.

A node: {"is": "table", "a", "b", "items": [{"key", "node", "a", "b"}]}   a, b: from where to where in the text
        {"is": "value", "a", "b", "value"}                               a number, text, true, false or nil (None)
        {"is": "code", "a", "b"}                                         anything else: it is shown, never worked out
Only what stands at the top level is read: a table that a function fills is not in here."""
from __future__ import annotations

import re

from ..safe import Refused

MOST = 4_000_000   # characters; Roblox itself takes 200,000 in a script
# Only how a long comment or text begins: tokens() looks for its end once, so a file with a hundred open ones takes no longer.
TOKEN = re.compile(r"""(?P<skip>\s+|--(?!\[=*\[)[^\n]*)
    |(?P<long>(?:--)?\[(?P<eq>=*)\[)
    |(?P<string>"(?:\\(?:\r\n|.)|[^"\\\n])*"|'(?:\\(?:\r\n|.)|[^'\\\n])*'|`(?:\\.|[^`\\])*`)
    |(?P<open>["'`])
    |(?P<number>0[xX][0-9a-fA-F_]+|0[bB][01_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)
    |(?P<name>[A-Za-z_]\w*)
    |(?P<op>\.\.\.|\.\.=|::|->|//=|[.]{2}|==|~=|<=|>=|\+=|-=|\*=|/=|%=|\^=|//|.)""", re.S | re.X)
WORDS = frozenset("and break do else elseif end false for function if in local nil not or repeat return then true until while continue export type".split())
ESCAPES = {"n": "\n", "t": "\t", "r": "\r", "a": "\a", "b": "\b", "f": "\f", "v": "\v", "\n": "\n", "\r\n": "\n"}
DEEPEST = 60


class Tok:
    __slots__ = ("kind", "text", "a", "b")

    def __init__(self, kind, text, a, b):
        self.kind, self.text, self.a, self.b = kind, text, a, b


def tokens(text: str) -> list[Tok]:
    if len(text) > MOST:
        raise Refused(f"This Luau text has {len(text):,} characters; {MOST:,} is the most.")
    out, at = [], 0
    while at < len(text):
        m = TOKEN.match(text, at)
        a, at = at, m.end()
        if m["skip"] is not None:
            continue
        k = next(x for x in ("long", "string", "open", "number", "name", "op") if m[x] is not None)
        if k == "long":
            close = f"]{m['eq']}]"
            end = text.find(close, at)
            at = end + len(close)
        if k == "open" or k == "long" and end < 0:
            what = "text" if k == "open" or text[a] == "[" else "comment"
            raise Refused(f"The {what} that begins in line {text.count(chr(10), 0, a) + 1} has no end.")
        if text[a:a + 2] != "--":
            out.append(Tok("string" if k == "long" else k, text[a:at], a, at))
    return out


def unquote(s: str) -> str | None:
    """The text of a string as it is written, or None for one with {parts} the game works out."""
    if s[0] == "[":
        n = s.index("[", 1) + 1
        return re.sub(r"^\r?\n", "", s[n:-n])
    if s[0] == "`" and re.search(r"(?<!\\)\{", s):
        return None

    def one(m):
        x = m[1]
        if x[0] == "x":
            return chr(int(x[1:], 16))
        if x[0] == "u":
            n = int(x[2:-1], 16)
            return chr(n) if n < 0x110000 else "\ufffd"
        if x[0].isdigit():
            return chr(min(int(x), 255))
        return "" if x[0] == "z" else ESCAPES.get(x, x)
    return re.sub(r"\\(x[0-9a-fA-F]{2}|u\{[0-9a-fA-F]+\}|\d{1,3}|z\s*|\r\n|.)", one, s[1:-1], flags=re.S)


def quote(s: str) -> str:
    out = s.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n").replace("\r", "\\r").replace("\t", "\\t")
    return '"' + re.sub(r"[\x00-\x1f\x7f]", lambda m: f"\\{ord(m[0]):03d}", out) + '"'


def number(s: str):
    s = s.replace("_", "")
    if s[:2].lower() in ("0x", "0b"):
        return int(s, 0)
    v = float(s)
    return int(s) if s.isdigit() else v


class Reader:
    def __init__(self, text: str):
        self.text, self.toks = text, tokens(text)

    def at(self, i: int) -> str:
        return self.toks[i].text if 0 <= i < len(self.toks) else ""

    # ---- one value -------------------------------------------------------------------------------------------------------
    def skip(self, i: int, inside: bool) -> int:
        """The first token after an expression. inside: in a table, where a comma or the bracket ends it."""
        deep = blocks = 0
        begun = i
        while i < len(self.toks):
            t = self.toks[i]
            s = t.text if t.kind in ("op", "name") else ""
            if deep == blocks == 0:
                if s in (",", ";", "}", ")", "]"):
                    return i
                if not inside and i > begun and self.new_line(i):
                    return i
            if s in ("(", "[", "{"):
                deep += 1
            elif s in (")", "]", "}"):
                deep -= 1
            elif s in ("function", "do", "repeat") or s == "if" and not self.is_value_if(i):
                blocks += 1
            elif s in ("end", "until") and blocks:
                blocks -= 1
            i += 1
        return i

    def is_value_if(self, i: int) -> bool:
        """`x = if a then b else c` has no `end`."""
        p = self.toks[i - 1] if i else None
        return p is not None and (p.kind == "op" and p.text not in (")", "]", "}", ";") or p.text in ("return", "and", "or", "not"))

    def new_line(self, i: int) -> bool:
        """Does a new statement begin here? After a finished value, a name or a word that starts one."""
        t, p = self.toks[i], self.toks[i - 1]
        if t.kind != "name" or t.text in ("and", "or", "then", "else", "elseif"):
            return False
        ended = p.kind in ("string", "number") or p.kind == "name" and (p.text not in WORDS or p.text in ("end", "true", "false", "nil")) or p.text in (")", "}", "]", "...")
        return ended or t.text in ("local", "return", "for", "while", "export")

    def value(self, i: int, inside: bool, deep=0) -> tuple[dict, int]:
        if deep > DEEPEST:
            raise Refused("A table in this file is nested too deep to be read.")
        t = self.toks[i]
        if t.text == "{" and t.kind == "op":
            node, j = self.table(i, deep)
            if self.ends(j, inside):
                return node, j
            if self.at(j) == "::":   # a type behind it changes nothing in the table
                return node, self.skip(j + 1, inside)
            j = self.skip(j, inside)
            return {"is": "code", "a": t.a, "b": self.toks[j - 1].b}, j
        minus = t.text == "-" and i + 1 < len(self.toks) and self.toks[i + 1].kind == "number"
        n = self.toks[i + 1] if minus else t
        j = i + 2 if minus else i + 1
        if self.ends(j, inside):
            if n.kind == "number":
                return {"is": "value", "a": t.a, "b": n.b, "value": -number(n.text) if minus else number(n.text)}, j
            if n.kind == "string" and (s := unquote(n.text)) is not None:
                return {"is": "value", "a": t.a, "b": n.b, "value": s}, j
            if n.text in ("true", "false", "nil"):
                return {"is": "value", "a": t.a, "b": n.b, "value": {"true": True, "false": False}.get(n.text)}, j
        k = i   # table.freeze({ ... }) and the like: the table within
        while self.toks[k].kind == "name" and self.toks[k].text not in WORDS and self.at(k + 1) == ".":
            k += 2
        if self.toks[k].kind == "name" and self.toks[k].text not in WORDS and self.at(k + 1) == "(" and self.at(k + 2) == "{":
            node, j = self.table(k + 2, deep)
            if self.at(j) == ")" and self.ends(j + 1, inside):
                return node, j + 1
        elif t.text == "(" and self.at(i + 1) == "{":
            node, j = self.table(i + 1, deep)
            if self.at(j) == "::":
                j = self.skip(j + 1, True)
            if self.at(j) == ")" and self.ends(j + 1, inside):
                return node, j + 1
        j = max(self.skip(i, inside), i + 1)
        return {"is": "code", "a": t.a, "b": self.toks[j - 1].b}, j

    def ends(self, j: int, inside: bool) -> bool:
        if j >= len(self.toks):
            return True
        return self.at(j) in (",", ";", "}") if inside else self.at(j) == ";" or self.new_line(j)

    def table(self, i: int, deep: int) -> tuple[dict, int]:
        node, n = {"is": "table", "a": self.toks[i].a, "b": 0, "items": []}, 0
        i += 1
        while True:
            if i >= len(self.toks):
                raise Refused(f"The table that begins in line {self.line(node['a'])} has no end.")
            t = self.toks[i]
            if t.text == "}" and t.kind == "op":
                node["b"] = t.b
                return node, i + 1
            if t.text in (",", ";") and t.kind == "op":
                i += 1
                continue
            if t.kind == "name" and t.text not in WORDS and self.at(i + 1) == "=":
                key, j = t.text, i + 2
            elif t.text == "[" and t.kind == "op":
                k, j = self.value_key(i + 1)
                if self.at(j) != "]" or self.at(j + 1) != "=":
                    raise Refused(f"Line {self.line(t.a)} can't be read as a part of a table.")
                key, j = k, j + 2
            else:
                n += 1
                key, j = n, i
            if j >= len(self.toks):
                raise Refused(f"The table that begins in line {self.line(node['a'])} has no end.")
            one, j = self.value(j, True, deep + 1)
            if self.at(j) not in (",", ";", "}"):
                raise Refused(f"Line {self.line(self.toks[min(j, len(self.toks) - 1)].a)} can't be read as a part of a table.")
            node["items"].append({"key": key, "node": one, "a": t.a, "b": one["b"]})
            i = j

    def value_key(self, i: int):
        j = i
        deep = 0
        while j < len(self.toks) and (deep or self.at(j) != "]"):
            deep += {"[": 1, "(": 1, "{": 1, "]": -1, ")": -1, "}": -1}.get(self.at(j), 0) if self.toks[j].kind == "op" else 0
            j += 1
        if j == i + 1 and self.toks[i].kind in ("string", "number"):
            t = self.toks[i]
            v = unquote(t.text) if t.kind == "string" else number(t.text)
            if v is not None:
                return v, j
        return self.text[self.toks[i].a:self.toks[j - 1].b] if j > i else "", j   # [Enum.Rarity.Rare]: its own words are its name

    def line(self, a: int) -> int:
        return self.text.count("\n", 0, a) + 1

    # ---- the whole file ----------------------------------------------------------------------------------------------------
    def roots(self) -> list[tuple[list, dict]]:
        """[(the parts of its name, node)] of everything that is set at the top level. `return {...}` is called "return"."""
        out, i, blocks, deep = [], 0, 0, 0
        while i < len(self.toks):
            t = self.toks[i]
            s = t.text if t.kind in ("op", "name") else ""
            if s in ("function", "do", "repeat") or s == "if" and not self.is_value_if(i):
                blocks += 1
            elif s in ("end", "until"):
                blocks = max(0, blocks - 1)
            elif s in ("(", "[", "{"):
                deep += 1
            elif s in (")", "]", "}"):
                deep = max(0, deep - 1)
            elif not blocks and not deep:
                if s == "return" and self.at(i + 1) == "{":
                    node, i = self.value(i + 1, False)
                    out.append((["return"], node))
                    continue
                if t.kind == "name" and s not in WORDS and self.at(i - 1) not in (".", ":", "::", "function", "type", ","):
                    name, j = self.name(i)
                    if self.at(j) == ":" and self.at(i - 1) == "local":   # local x: {number} = ...
                        while j < len(self.toks) and self.at(j) != "=" and self.toks[j].text not in ("local", "return", "function"):
                            j += 1
                    if name and self.at(j) == "=" and j + 1 < len(self.toks):
                        node, i = self.value(j + 1, False)
                        out.append((name, node))
                        continue
            i += 1
        return out

    def name(self, i: int) -> tuple[list, int]:
        parts, j = [self.at(i)], i + 1
        while True:
            if self.at(j) == "." and j + 1 < len(self.toks) and self.toks[j + 1].kind == "name":
                parts.append(self.at(j + 1))
                j += 2
            elif self.at(j) == "[" and self.at(j + 2) == "]" and self.toks[j + 1].kind in ("string", "number"):
                t = self.toks[j + 1]
                parts.append(unquote(t.text) if t.kind == "string" else number(t.text))
                j += 3
            else:
                return parts, j
