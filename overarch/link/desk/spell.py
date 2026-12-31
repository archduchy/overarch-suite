"""Spelling against the Hunspell word lists that are already on this PC (Photoshop brings about 45 languages). Read in place,
never copied. It knows roots, endings, beginnings and simple compounds; when a rule is too special for it, it lets the word pass,
so it misses some mistakes rather than inventing them. Standard library only."""
from __future__ import annotations

import os
import re
from pathlib import Path

from ..safe import Refused, log

NO_SPACES = ("zh", "ja", "th", "km", "lo", "my")   # written without spaces between words, so there is nothing to look up
MOST_PARTS = 4
COND = re.compile(r"\[(\^?)([^\]]*)\]|(.)", re.S)
_loaded: dict = {}


def places() -> list[Path]:
    out = []
    for base in {os.environ.get("ProgramFiles", r"C:\Program Files"), os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")}:
        for app in ("Adobe", "LibreOffice"):
            top = Path(base) / app
            if app == "Adobe":
                out += sorted(top.glob("*/Required/Linguistics/Providers/Plugins2/AdobeHunspellPlugin/Dictionaries"), reverse=True)
            else:
                out += sorted(top.glob("share/extensions/dict-*"))
    return [p for p in out if p.is_dir()]


def lists() -> dict:
    """{"en_US": its .dic file}"""
    out: dict = {}
    for p in places():
        for dic in [*p.glob("*/*.dic"), *p.glob("*.dic")]:
            if re.fullmatch(r"[a-z]{2,3}(?:_[A-Z]{2})?", dic.stem) and dic.with_suffix(".aff").is_file():
                out.setdefault(dic.stem, dic)
    return out


def choose(code: str, have: dict) -> str:
    """en-us, en_US and en all mean a list that is there; "" when none is."""
    a, _, b = code.replace("-", "_").partition("_")
    a, b = a.lower(), b.upper()
    if f"{a}_{b}" in have:
        return f"{a}_{b}"
    a = {"no": "nb"}.get(a, a)
    best = {"en": "en_US", "pt": "pt_BR", "de": "de_DE", "fr": "fr_FR", "es": "es_ES"}.get(a)
    return best if best in have else next((k for k in sorted(have) if k.partition("_")[0] == a), "")


class Words:
    def __init__(self, dic: Path):
        aff = dic.with_suffix(".aff").read_bytes()
        m = re.search(rb"^\s*SET\s+(\S+)", aff, re.M)
        code = (m[1].decode("ascii") if m else "ISO8859-1").replace("ISO8859", "iso-8859").replace("microsoft-", "")
        try:
            rows = aff.decode(code, "replace").splitlines()
            words = dic.read_bytes().decode(code, "replace").splitlines()
        except LookupError:
            raise Refused(f"The word list {dic.name} uses the letters {code}, which can't be read here.") from None
        self.kind, self.alias, self.rep, self.letters, self.min = "short", [], [], "", 3
        self.roles, self.ends, self.starts, cross = {}, {}, {}, {}
        for r in rows:
            f = r.split()
            if not f:
                continue
            if f[0] == "FLAG" and len(f) > 1:
                self.kind = f[1]
            elif f[0] == "AF" and len(f) > 1:
                self.alias.append(None if not self.alias else self._flags(f[1], True))
            elif f[0] in ("NEEDAFFIX", "FORBIDDENWORD", "ONLYINCOMPOUND", "COMPOUNDFLAG", "COMPOUNDBEGIN", "COMPOUNDMIDDLE", "COMPOUNDEND") and len(f) > 1:
                self.roles[f[0]] = f[1]
            elif f[0] == "COMPOUNDMIN" and len(f) > 1 and f[1].isdigit():
                self.min = max(2, int(f[1]))
            elif f[0] == "TRY" and len(f) > 1:
                self.letters = "".join(dict.fromkeys(f[1].lower()))
            elif f[0] == "REP" and len(f) > 2:
                self.rep.append((f[1].strip("^$").replace("_", " "), f[2].replace("_", " ")))
            elif f[0] in ("SFX", "PFX"):
                if len(f) == 4 and f[3].isdigit() and (f[0], f[1]) not in cross:
                    cross[f[0], f[1]] = f[2] == "Y"
                elif len(f) >= 4:
                    add, _, more = f[3].partition("/")
                    add, cond = "" if add == "0" else add, f[4] if len(f) > 4 else "."
                    rule = (f[1], "" if f[2] == "0" else f[2], self._cond(cond), self._flags(more), cross.get((f[0], f[1]), False))
                    (self.ends if f[0] == "SFX" else self.starts).setdefault(add, []).append(rule)
        self.long_end, self.long_start = max(map(len, self.ends), default=0), max(map(len, self.starts), default=0)
        self.roots: dict = {}
        for w in words[1:]:
            w = re.split(r"\t| (?=\w\w:)", w, maxsplit=1)[0].strip()
            if not w:
                continue
            w, _, flags = w.replace("\\/", "\x01").partition("/")
            w = w.replace("\x01", "/").replace("’", "'")
            self.roots[w] = self.roots.get(w, frozenset()) | self._flags(flags)
        self.may_join = any(k.startswith("COMPOUND") for k in self.roles)

    def _flags(self, s: str, raw=False) -> frozenset:
        if not s:
            return frozenset()
        if self.alias and not raw:
            return self.alias[int(s)] or frozenset() if s.isdigit() and int(s) < len(self.alias) else frozenset()
        return frozenset(s.split(",") if self.kind == "num" else re.findall("..", s) if self.kind == "long" else s)

    @staticmethod
    def _cond(s: str) -> list:
        return [] if s == "." else [(m[2] if m[3] is None else None if m[3] == "." else m[3], bool(m[1])) for m in COND.finditer(s)]

    @staticmethod
    def _fits(cond: list, w: str, end: bool) -> bool:
        if len(w) < len(cond):
            return False
        part = w[len(w) - len(cond):] if end else w[:len(cond)]
        return all(c is None or (x in c) != no for x, (c, no) in zip(part, cond))

    # ---- one word --------------------------------------------------------------------------------------------------------------
    def _forms(self, w: str):
        """The flags of each way to read w: a root, or a root with an ending, a second ending and a beginning."""
        if w in self.roots:
            f = self.roots[w]
            if self.roles.get("NEEDAFFIX") not in f:
                yield f
        for root, flag, more, both in self._ends(w):
            f = self.roots.get(root)
            if f is not None and flag in f:
                yield f | more if more else f - {self.roles.get("ONLYINCOMPOUND")}
            for r2, flag2, more2, _ in self._ends(root):
                f = self.roots.get(r2)
                if f is not None and flag2 in f and flag in more2:
                    yield f | more
        for n in range(0, min(self.long_start, len(w)) + 1):
            for flag, strip, cond, more, both in self.starts.get(w[:n], ()):
                rest = strip + w[n:]
                if not rest or not self._fits(cond, rest, False):
                    continue
                f = self.roots.get(rest)
                if f is not None and flag in f:
                    yield f | more
                if both:
                    for root, flag2, more2, both2 in self._ends(rest):
                        f = self.roots.get(root)
                        if f is not None and both2 and flag2 in f and (flag in f or flag in more2):
                            yield f | more2

    def _ends(self, w: str):
        for n in range(0, min(self.long_end, len(w)) + 1):
            for flag, strip, cond, more, both in self.ends.get(w[len(w) - n:], ()):
                root = w[:len(w) - n] + strip
                if root and self._fits(cond, root, True):
                    yield root, flag, more, both

    def _is(self, w: str) -> bool:
        no, only = self.roles.get("FORBIDDENWORD"), self.roles.get("ONLYINCOMPOUND")
        if no is not None and no in self.roots.get(w, ()):
            return False
        return any(only is None or only not in f for f in self._forms(w))

    def _part(self, w: str, roles: tuple) -> bool:
        any_ = self.roles.get("COMPOUNDFLAG")
        want = {x for x in (any_, *(self.roles.get(r) for r in roles)) if x}
        return any(want & f for v in {w, w.capitalize()} for f in self._forms(v))

    def _joined(self, w: str, left=MOST_PARTS, first=True) -> bool:
        for n in range(self.min, len(w) - self.min + 1):
            if self._part(w[:n], ("COMPOUNDBEGIN",) if first else ("COMPOUNDMIDDLE",)):
                rest = w[n:]
                if self._part(rest, ("COMPOUNDEND",)) or left > 2 and self._joined(rest, left - 1, False):
                    return True
        return False

    def good(self, w: str) -> bool:
        w = w.replace("’", "'").strip("'")
        ways = [w] + ([w.lower()] if w != w.lower() else []) + ([w.capitalize()] if w.isupper() else [])
        if not w or any(self._is(x) for x in ways):
            return True
        if self.may_join and len(w) <= 60 and self._joined(w.lower()):
            return True
        if not self.may_join and w.isalpha():   # shockwave, reroll: whole words written as one
            x = w.lower()
            if any(self._is(x[:n]) and self._is(x[n:]) for n in range(4, len(x) - 3)) or x[:2] == "re" and len(x) > 5 and self._is(x[2:]):
                return True
        return "'" in w and all(len(x) <= 2 or self.good(x) for x in w.split("'"))   # l'amour, players'

    def near(self, w: str, most=3) -> list[str]:
        """What was probably meant: one letter more, fewer, swapped or another."""
        low, got = w.lower().replace("’", "'"), []
        ways = [low.replace(a, b, 1) for a, b in self.rep if a and a in low]
        ways += [low[:i] + low[i + 1] + low[i] + low[i + 2:] for i in range(len(low) - 1)]
        letters = self.letters or "abcdefghijklmnopqrstuvwxyz"
        ways += [low[:i] + c + low[i:] for i in range(len(low) + 1) for c in letters]
        ways += [low[:i] + low[i + 1:] for i in range(len(low))]
        ways += [low[:i] + c + low[i + 1:] for i in range(len(low)) for c in letters]
        for x in dict.fromkeys(ways):
            hit = x if x != low and x and " " not in x and self._is(x) else x.capitalize() if x and " " not in x and self._is(x.capitalize()) else ""
            if hit and hit.lower() != low and hit.strip("-'") == hit:
                got.append(hit.capitalize() if w[0].isupper() else hit)
                if len(got) == most:
                    break
        return got


def load(code: str) -> tuple[Words | None, str]:
    """(the list, its name), or (None, why there is none)."""
    if code.replace("_", "-").partition("-")[0].lower() in NO_SPACES:
        return None, "written without spaces between words, so it can't be looked up word by word"
    have = lists()
    name = choose(code, have)
    if not name:
        return None, "no word list on this PC"
    if name not in _loaded:
        try:
            _loaded[name] = Words(have[name])
        except (OSError, ValueError, IndexError) as e:
            log(f"word list {name}: {e!r}")
            return None, f"its word list can't be read ({type(e).__name__})"
    return _loaded[name], name
