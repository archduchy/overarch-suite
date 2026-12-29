"""Bring in an existing novel (S30, batch H5): a DOCX, EPUB, TXT or MD file or pasted text becomes a NEW novel.

  bringin.pick                         the system's file dialog
  bringin.read                         read one file or text, find the chapters -> a list to look at (nothing is written)
  bringin.split, bringin.rows          the list again: by another rule, or after a join, a split, a new name, a part left out
  bringin.part                         the lines of one part, to pick where it is split
  bringin.make                         the last click: writes the novel into a hidden folder, checks it, gives it its name
  bringin.todo                         the ingest list of a novel that was brought in: which chapter is next

The file is somebody else's data. It is only read: no size it claims is believed, names inside it are never used as paths on
the disk, XML that defines entities is refused, links and pictures are not followed. Every line of the text is either in a
chapter, a chapter title, or a part the list shows as left out. Bold and italic are kept as Markdown.
"""
from __future__ import annotations

import bisect
import codecs
import html
import itertools
import os
import posixpath
import re
import shutil
import threading
import time
import uuid
import zipfile
import zlib
from collections import Counter, OrderedDict
from pathlib import Path
from urllib.parse import unquote
from xml.parsers import expat

import yaml

from . import action, bookops, extras, safety, store
from .publishing import _SCENE, inline_runs
from ..book import Book, count_words, split_frontmatter

MAX_FILE = 100 * 1024 * 1024      # the file itself (pictures count here, they are never read)
MAX_TEXT = 40 * 1024 * 1024       # a TXT or MD file, or pasted text
MAX_PART = 80 * 1024 * 1024       # one part of a DOCX or EPUB, unpacked
MAX_ALL = 120 * 1024 * 1024       # all parts that are read, unpacked
MAX_LINES = 600_000
MAX_CHAPTERS = 9_999
KINDS = {".docx": "docx", ".epub": "epub", ".txt": "txt", ".md": "md", ".markdown": "md"}
_STAGE = re.compile(r"\.new-[0-9a-f]{8}")
_OPEN: OrderedDict = OrderedDict()
_GUARD = threading.Lock()

# ---------------------------------------------------------------------------------------------- what a chapter line looks like
_ONES = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen"
_WORDNUM = rf"(?:{_ONES}|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|and)(?:[ -](?:{_ONES}|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|and))*"
_CHAPTER = re.compile(rf"(?:chapter|chapitre|kapitel|cap[ií]tulo|chap\.?|ch\.?|episode|ep\.?)\s*(?:no\.?\s*|#\s*)?"
                      rf"(?P<num>\d{{1,5}}(?:\.\d+)?|[ivxlcdm]{{1,9}}(?![a-z])|(?:{_WORDNUM})(?![a-z]))(?P<rest>.*)", re.I)
_CJK = re.compile(r"第\s*(?P<num>[0-9０-９一二三四五六七八九十百千零〇两]{1,9})\s*[章回话話节節](?P<rest>.*)")
_NAMED = re.compile(r"(?:prologue|epilogue|interlude|intermission|foreword|afterword|side story|bonus chapter|extra chapter|extra)"
                    r"(?:\s+(?:\d{1,4}|[ivxlc]{1,6}))?(?P<rest>(?:\s*[:.\-–—|].*)?)", re.I)
_ASIDE = re.compile(r"(?:table of )?contents|copyright.*|title ?page|cover|dedication|acknowledge?ments?|about the authors?.*|"
                    r"also by.*|other books.*|newsletter.*|more from.*|colophon|imprint", re.I)
_SEP = " \t:.-–—|~,)]：、"
_HEAD_MD = re.compile(r"\s{0,3}(#{1,6})(?=\s)")
_WORD = re.compile(r"[^\W_]+")
MAX_TITLE = 200


def _md_head(line: str) -> tuple[int, str] | None:
    """(level, text) of a Markdown heading. A # at its end only belongs to the marks after a space ("Learning C#" keeps its
    own)."""
    m = _HEAD_MD.match(line)
    if not m:
        return None
    text = line[m.end():].strip()
    bare = text.rstrip("#")
    return len(m.group(1)), bare.rstrip() if not bare or bare[-1].isspace() else text


def _bare(line: str) -> str:
    """The line without the marks around it: '**Chapter 1**' -> 'Chapter 1'."""
    return line.strip().strip("*_=~ \t#").strip()


def _name(line: str) -> str:
    """The text of a heading as a title: _bare, but "Learning C#" keeps its #."""
    s = line.strip()
    cut = s.rstrip("#")
    return _bare(line) + (s[len(cut):] if cut and cut[-1].isalnum() and s[0] != "#" else "")


def _too_long(line: str) -> bool:
    """Longer than any chapter line is: it may be a whole paragraph."""
    return len(line) > 160 or len(_bare(line)) > 140


def _chapter_line(line: str, long: bool = False):
    """(number as written, title) when the line announces a chapter, else None. `long`: also when it is too long to be sure."""
    if not long and _too_long(line):
        return None
    t = _bare(line)
    m = _CHAPTER.fullmatch(t) or _CJK.fullmatch(t)
    if m:
        rest = m.group("rest")
        clean = rest.strip()
        if clean and rest[0] not in _SEP:
            return None                                    # "Chapter 3rd", "Chapter 2b"
        if clean and clean[0] not in _SEP and (clean[0].islower() or (len(clean) > 60 and clean[-1] in ".,;")):
            return None                                    # "Chapter 3 of the old book was lost."
        return m.group("num"), clean.strip(_SEP).strip()
    m = _NAMED.fullmatch(t)
    if m:
        return "", t
    return None


# --------------------------------------------------------------------------------------------------- the text of one file
class Doc:
    """One text that was read: `lines` holds every line in order, `heads` {line: heading level}."""

    def __init__(self, kind: str, name: str):
        self.kind, self.name, self.title = kind, name, ""
        self.lines: list[str] = []
        self.heads: dict[int, int] = {}
        self.toc: set[int] = set()                          # lines of a list of contents
        self.files: list[tuple[int, str]] = []              # EPUB: (first line, the name in its contents list)
        self.blanks = 0
        self.notes: list[str] = []
        self.para = "line"                                  # "line": each line is a paragraph; "blank": an empty line ends one
        self.sums: list[int] = [0]
        self.found: dict[int, tuple[str, str]] = {}
        self.long: dict[int, tuple[str, str]] = {}          # long lines that begin like a chapter line, or are headings

    def add(self, text: str, level: int = 0) -> None:
        if len(self.lines) >= MAX_LINES:
            raise ValueError("That text has too many lines to bring in at once. Cut the file into parts first.")
        if level:
            self.heads[len(self.lines)] = level
        self.lines.append(text)

    def done(self) -> "Doc":
        if not any(x.strip() for x in self.lines):
            raise ValueError("There is no text in it." + (" It may hold only pictures." if self.kind in ("docx", "epub") else ""))
        self.sums = [0, *itertools.accumulate(count_words(x) for x in self.lines)]
        for i, x in enumerate(self.lines):
            if i in self.toc:
                continue
            if not _too_long(x):
                if r := _chapter_line(x):
                    self.found[i] = r
            elif r := _chapter_line(x, long=True):
                (self.found if i in self.heads else self.long)[i] = r
            elif i in self.heads:
                self.long[i] = "", _name(x)
        self._contents()
        return self

    def _contents(self) -> None:
        """A list of contents in the text itself: chapter lines right after each other that all come again later."""
        rows = sorted(self.found)
        last = {}
        for i in rows:
            last[_bare(self.lines[i]).lower()] = i
        empty = {i for i, j in zip(rows, rows[1:] + [len(self.lines)])
                 if last[_bare(self.lines[i]).lower()] != i and self.words(i + 1, j) == 0}
        run = [i for k, i in enumerate(rows) if last[_bare(self.lines[i]).lower()] != i
               and (i in empty or (k and rows[k - 1] in empty))] if len(empty) >= 2 else []
        for i in run:
            self.found.pop(i)
            self.heads.pop(i, None)
            self.toc.add(i)

    def words(self, a: int, b: int) -> int:
        return self.sums[max(a, b)] - self.sums[a]

    def text(self, a: int, b: int, para: str) -> str:
        """The lines as chapter text. The lines themselves are never changed."""
        rows = self.lines[a:b]
        if para == "line":
            return "\n\n".join(x for x in rows if x.strip())
        while rows and not rows[0].strip():
            rows = rows[1:]
        while rows and not rows[-1].strip():
            rows = rows[:-1]
        return "\n".join(rows)


# ------------------------------------------------------------------------------------------------------------ TXT and MD
def _plain(data: bytes) -> tuple[str, str]:
    """(text, a note about how it was read)."""
    if len(data) > MAX_TEXT:
        raise ValueError(f"That text is too big. The most is {MAX_TEXT // 1048576} MB.")
    for bom, enc in ((codecs.BOM_UTF8, "utf-8"), (codecs.BOM_UTF16_LE, "utf-16-le"), (codecs.BOM_UTF16_BE, "utf-16-be")):
        if data.startswith(bom):
            try:
                text = data[len(bom):].decode(enc)
            except UnicodeDecodeError:
                raise ValueError("That text file is damaged: some of its signs can't be read.") from None
            break
    else:
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            text = None
    if (text if text is not None else data.decode("latin-1")).count("\0"):
        raise ValueError("That is not a text file.")
    if text is not None:
        return text, ""
    try:
        text = data.decode("cp1252")
    except UnicodeDecodeError:
        raise ValueError("The signs in that text file can't be read for sure. Open it in Notepad and save it with the "
                         "encoding UTF-8, then try again.") from None
    return text, "The file is in an old Windows encoding. Look at a few names with accents to see that they came through."


def _from_text(text: str, kind: str, name: str) -> Doc:
    d = Doc(kind, name)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    links = pics = 0
    fence = False
    for line in text.split("\n"):
        level = 0
        if kind == "md":
            if line.lstrip().startswith("```"):
                fence = not fence
            if "](" in line and len(line) < 20_000:
                line, a = re.subn(r"!\[[^\[\]]*\]\([^()\s]*(?:\s+\"[^\"]*\")?\)", "", line)
                line, b = re.subn(r"\[([^\[\]]*)\]\((?:https?:|//|mailto:|www\.)[^()\s]*(?:\s+\"[^\"]*\")?\)", r"\1", line)
                pics, links = pics + a, links + b
            if not fence and (m := _md_head(line)):
                level, line = m
        d.add(line, level)
    if pics:
        d.notes.append(_n(pics, "picture") + " left out: only text is brought in.")
    if links:
        d.notes.append(_n(links, "link") + " turned into plain text.")
    full = [x.strip() for x in d.lines if x.strip()]
    empty = len(d.lines) - len(full)
    ends = sum(x[-1] in ".!?…\"'”’)]*:;—-」』。！？" for x in full)
    d.para = "line" if kind != "md" and len(full) >= 4 and empty < len(full) * 0.25 and (
        ends >= len(full) * 0.6 or sum(map(len, full)) > len(full) * 140) else "blank"
    return d.done()


def _n(k: int, word: str) -> str:
    return f"{k:,} {word}{'' if k == 1 else 's'}"


# ----------------------------------------------------------------------------------------------- reading parts of a zip
class Zip:
    """The parts of a DOCX or EPUB, read into memory by name. Nothing is ever unpacked onto the disk."""

    def __init__(self, path: Path, what: str):
        self.what, self.left = what, MAX_ALL
        try:
            self.zf = safety._open_zip(path)             # checks every name in it
        except ValueError as exc:
            if "not a zip" in str(exc):
                raise ValueError(f"That {what} can't be opened: it is damaged, or it is another kind of file.") from None
            raise
        self.names = {}
        for i in self.zf.infolist():
            self.names.setdefault(i.filename.replace("\\", "/"), i)

    def read(self, name: str, need: bool = True) -> bytes | None:
        info = self.names.get(name)
        if info is None:
            if need:
                raise ValueError(f"That {self.what} can't be read: a part of it is missing.")
            return None
        if info.flag_bits & 1:
            raise ValueError(f"That {self.what} is locked with a password.")
        try:
            with self.zf.open(info) as f:                # reads up to the limit, whatever size the file claims
                data = f.read(min(MAX_PART, self.left) + 1)
        except (zipfile.BadZipFile, zlib.error, OSError, EOFError, RuntimeError, NotImplementedError) as exc:
            raise ValueError(f"That {self.what} is damaged: a part of it can't be read ({type(exc).__name__}).") from None
        if len(data) > min(MAX_PART, self.left):
            raise ValueError(f"That {self.what} unpacks to far more than a novel needs, so it was not read.")
        self.left -= len(data)
        return data

    def close(self) -> None:
        self.zf.close()


def _parse(data: bytes, what: str, start, end=None, text=None, ns: bool = True, encoding: str | None = None) -> None:
    """Run the XML through expat. Nothing outside the data is ever loaded, and a file that defines entities is refused."""
    p = expat.ParserCreate(encoding, "}") if ns else expat.ParserCreate(encoding)
    p.buffer_text = True

    def refuse(*_):
        raise ValueError(f"That {what} holds XML entities, which a novel never needs, so it was not read.")
    p.EntityDeclHandler = refuse
    p.UnparsedEntityDeclHandler = refuse
    p.StartElementHandler = start
    if end:
        p.EndElementHandler = end
    if text:
        p.CharacterDataHandler = text
    try:
        p.Parse(data, True)
    except expat.ExpatError as exc:
        raise ValueError(f"That {what} can't be read: a part of it is damaged (line {exc.lineno}).") from None
    except (LookupError, UnicodeError):
        raise ValueError(f"That {what} uses signs that can't be read.") from None


# ------------------------------------------------------------------------------------------------- bold and italic as Markdown
def _flat(runs) -> list:
    return [(c, b, i) for t, b, i in runs for c in t if not c.isspace()]


def _mark(runs, esc: bool) -> str:
    out = []
    for t, b, i in runs:
        core = t.strip()
        if esc:
            core = re.sub(r"([\\*_])", r"\\\1", core)
        s = "***" if b and i else "**" if b else "*" if i else ""
        a = len(t) - len(t.lstrip())
        out.append(t if not core else t[:a] + s + core + s + t[len(t.rstrip()):])
    return "".join(out)


def _markdown(runs) -> tuple[str, bool]:
    """[(text, bold, italic)] -> (one line of Markdown, whether bold or italic was lost). What comes out is read back and
    compared, so a star that is only a star never turns into italic."""
    m = []
    for t, b, i in runs:
        if t.isspace() and m:
            b, i = m[-1][1:]                              # a space between two bold words does not end the bold
        if m and m[-1][1:] == (b, i):
            m[-1] = (m[-1][0] + t, b, i)
        elif t:
            m.append((t, b, i))
    text = "".join(t for t, _, _ in m)
    styled = any(b or i for _, b, i in m)
    if not styled and (not re.search(r"[*_\\]", text) or _SCENE.match(text[:200])):
        return text, False
    if len(text) > 12_000 or len(re.findall(r"[*_\\]", text)) > 300:
        return text, styled
    want = _flat(m)
    for esc in (False, True):
        s = _mark(m, esc)
        got = inline_runs(s)
        if _flat(got) == want and "".join(t for t, _, _ in got) == text:
            return s, False
    return text, styled


# ----------------------------------------------------------------------------------------------------------------- DOCX
_W = ("http://schemas.openxmlformats.org/wordprocessingml/", "http://purl.oclc.org/ooxml/wordprocessingml/")
_DOCX_SKIP = {"del", "moveFrom", "drawing", "pict", "object", "rPrChange", "pPrChange", "instrText", "delText", "sectPr"}


def _w(tag: str) -> str:
    uri, _, name = tag.rpartition("}")
    return name if uri.startswith(_W) else "?" + name


def _val(attrs: dict, key: str = "val"):
    return next((v for k, v in attrs.items() if k.rpartition("}")[2] == key), None)


def _on(attrs: dict) -> bool:
    return str(_val(attrs) if _val(attrs) is not None else "1").lower() not in ("0", "false", "off", "none")


def _styles(data: bytes | None) -> dict:
    """{style id: {name, b, i, level, num}} with what each style takes from the one it is based on."""
    raw, cur, deep = {}, [None], [0]
    if not data:
        return {}

    def start(tag, attrs):
        t = _w(tag)
        if t == "style":
            cur[0] = raw.setdefault(str(_val(attrs, "styleId")), {})
        s = cur[0]
        if s is None or deep[0]:
            if t in ("rPrChange", "pPrChange"):
                deep[0] += 1
            return
        if t in ("rPrChange", "pPrChange"):
            deep[0] += 1
        elif t == "name":
            s["name"] = str(_val(attrs) or "").lower()
        elif t == "basedOn":
            s["based"] = str(_val(attrs))
        elif t in ("b", "i"):
            s[t] = _on(attrs)
        elif t == "outlineLvl" and str(_val(attrs)).isdigit():
            s["level"] = int(_val(attrs)) + 1
        elif t == "numPr":
            s["num"] = True

    def end(tag):
        t = _w(tag)
        if t == "style":
            cur[0] = None
        elif t in ("rPrChange", "pPrChange"):
            deep[0] -= 1
    _parse(data, "Word file", start, end)
    out = {}
    for sid in raw:
        got, at, seen = {}, sid, set()
        while at in raw and at not in seen and len(seen) < 20:
            seen.add(at)
            for k, v in raw[at].items():
                got.setdefault(k, v)
            at = raw[at].get("based")
        got["name"] = raw[sid].get("name", "")
        if m := re.fullmatch(r"heading (\d)", got["name"]):
            got["level"] = int(m.group(1))
        out[sid] = got
    return out


def _from_docx(path: Path, name: str) -> Doc:
    z = Zip(path, "Word file")
    try:
        main = z.read("word/document.xml", False)
        if main is None:
            raise ValueError("That is not a Word file (DOCX). Save it as DOCX in your word processor and try again.")
        styles = _styles(z.read("word/styles.xml", False))
        core = z.read("docProps/core.xml", False)
    finally:
        z.close()
    d = Doc("docx", name)
    n = {"pics": 0, "notes": 0, "boxes": 0, "signs": 0, "changes": 0, "lost": 0, "auto": 0}
    st = {"skip": 0, "ppr": 0, "t": False}
    p: dict = {}
    r: dict = {}

    def fresh():
        p.clear()
        p.update(runs=[], style={}, level=None, num=False)
        r.clear()

    def put(t):
        base = p["style"] if p else {}
        b = r.get("b", r.get("style", {}).get("b", base.get("b", False)))
        i = r.get("i", r.get("style", {}).get("i", base.get("i", False)))
        p["runs"].append((t, bool(b), bool(i)))

    def flush(last: bool):
        runs, p["runs"] = p["runs"], []
        text = "".join(t for t, _, _ in runs)
        level = p["level"] if p["level"] is not None else p["style"].get("level", 0)
        level = level if 1 <= level <= 9 else 0
        if not text.strip():
            if last and level and (p["num"] or p["style"].get("num")):
                d.add("", level)                          # the title is only a number that Word itself makes
                n["auto"] += 1
            elif last:
                d.blanks += 1
            return
        if re.fullmatch(r"toc \d|toc heading|table of contents", p["style"].get("name", "")):
            d.toc.add(len(d.lines))
        if level:
            d.add(re.sub(r"\s+", " ", text).strip(), level)
            n["auto"] += bool(p["num"] or p["style"].get("num"))
            return
        line, lost = _markdown(runs)
        n["lost"] += lost
        d.add(line)

    def start(tag, attrs):
        t = _w(tag)
        if st["skip"]:
            if t in _DOCX_SKIP or tag.endswith("}Fallback"):
                st["skip"] += 1
            if t == "txbxContent":
                n["boxes"] += 1
            return
        if t in _DOCX_SKIP or tag.endswith("}Fallback"):
            st["skip"] = 1
            n["pics"] += t in ("drawing", "pict", "object")
            n["changes"] += t in ("del", "moveFrom")
        elif t == "p":
            fresh()
        elif not p:
            return
        elif t == "pPr":
            st["ppr"] += 1
        elif t == "pStyle":
            p["style"] = styles.get(str(_val(attrs)), {})
        elif t == "outlineLvl" and st["ppr"] and str(_val(attrs)).isdigit():
            p["level"] = int(_val(attrs)) + 1
        elif t == "numPr":
            p["num"] = True
        elif t == "r":
            r.clear()
        elif t == "rStyle" and not st["ppr"]:
            r["style"] = styles.get(str(_val(attrs)), {})
        elif t in ("b", "i") and not st["ppr"]:
            r[t] = _on(attrs)
        elif t == "t":
            st["t"] = True
        elif t in ("tab", "ptab") and not st["ppr"]:
            put("\t")
        elif t == "br" and _val(attrs, "type") not in ("page", "column") or t == "cr":
            flush(False)
        elif t == "noBreakHyphen":
            put("\u2011")
        elif t == "sym":
            n["signs"] += 1
        elif t in ("footnoteReference", "endnoteReference"):
            n["notes"] += 1

    def end(tag):
        t = _w(tag)
        if st["skip"]:
            if t in _DOCX_SKIP or tag.endswith("}Fallback"):
                st["skip"] -= 1
        elif t == "p" and p:
            flush(True)
            p.clear()
        elif t == "pPr":
            st["ppr"] = max(0, st["ppr"] - 1)
        elif t == "t":
            st["t"] = False

    def text(s):
        if st["t"] and not st["skip"] and p:
            put(re.sub(r"[\r\n]+", " ", s))              # a line end inside a run is a space, as Word shows it
    _parse(main, "Word file", start, end, text)
    if core:
        d.title = _tag_text(core, "title", "Word file")
    for key, say in (("pics", "picture"), ("boxes", "text box"), ("notes", "footnote"), ("signs", "special sign")):
        if n[key]:
            d.notes.append(_n(n[key], say) + (" left out: only the text itself is brought in." if key == "pics" else " left out."))
    if n["changes"]:
        d.notes.append("The file has tracked changes. Deleted text is left out, added text is kept.")
    if n["auto"]:
        d.notes.append("Word numbers the chapter titles by itself, so those numbers are not in the text. The order gives the numbers.")
    return _spaces(d, n["lost"])


def _spaces(d: Doc, lost: int) -> Doc:
    if lost:
        d.notes.append(f"Bold or italic could not be kept in {_n(lost, 'paragraph')}. The words are all there.")
    if d.blanks and d.blanks < len(d.lines) * 0.2:
        d.notes.append(f"{_n(d.blanks, 'empty line')} left out. If they marked a change of scene, put * * * there.")
    return d.done()


def _tag_text(data: bytes, want: str, what: str) -> str:
    got, on = [], [False]

    def start(tag, _):
        on[0] = tag.rpartition("}")[2] == want and not got

    def end(_):
        on[0] = False
    _parse(data, what, start, end, lambda s: got.append(s) if on[0] else None)
    return re.sub(r"\s+", " ", "".join(got)).strip()[:120]


# ----------------------------------------------------------------------------------------------------------------- EPUB
_BLOCK = {"p", "div", "li", "blockquote", "section", "article", "aside", "header", "footer", "main", "figure", "figcaption", "ul",
          "ol", "dl", "dt", "dd", "table", "tr", "td", "th", "caption", "pre", "body", "center", "address", "nav", "hr",
          "h1", "h2", "h3", "h4", "h5", "h6"}
_XSKIP = {"script", "style", "head", "svg", "audio", "video", "iframe", "object", "template"}
_XML_OWN = {"amp", "lt", "gt", "quot", "apos"}
_ENCODINGS = {"utf-8", "utf-16", "iso8859-1", "iso8859-15", "cp1250", "cp1251", "cp1252", "gb2312", "gbk", "gb18030", "big5",
              "shift_jis", "euc_jp", "euc_kr", "ascii", "koi8-r"}


def _page_text(data: bytes) -> bytes:
    """A page of an e-book as UTF-8 that expat can read: named signs such as &nbsp; are turned into the sign."""
    enc = "utf-8-sig"
    if data[:2] in (codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE):
        enc = "utf-16"
    elif m := re.match(rb"""\s*<\?xml[^>]{0,200}?encoding=["']([\w.-]{1,30})["']""", data[:400]):
        try:
            if (e := codecs.lookup(m.group(1).decode()).name) in _ENCODINGS and e != "utf-8":
                enc = e
        except LookupError:
            pass
    try:
        text = data.decode(enc)
    except UnicodeDecodeError:
        raise ValueError("That e-book holds signs that can't be read.") from None
    if re.search(r"<!ENTITY", text, re.I):
        raise ValueError("That e-book holds XML entities, which a novel never needs, so it was not read.")

    def sign(m):
        c = html.unescape(m.group(0))
        return m.group(0) if m.group(1) in _XML_OWN else html.escape(c) if c != m.group(0) else "&amp;" + m.group(0)[1:]
    return re.sub(r"&([A-Za-z][A-Za-z0-9]{1,31});", sign, text).encode("utf-8", "replace")


def _css(data: bytes) -> tuple[set, set]:
    """The class names that mean italic, and those that mean bold."""
    ital, bold = set(), set()
    for rule in data.decode("utf-8", "replace").split("}")[:20_000]:
        sel, _, body = rule.partition("{")
        i, b = re.search(r"font-style\s*:\s*(?:italic|oblique)", body), re.search(r"font-weight\s*:\s*(?:bold|[6-9]00)", body)
        if i or b:
            for s in sel.split(",")[:200]:
                if m := re.fullmatch(r"\s*[a-zA-Z0-9]*\.([\w-]{1,100})\s*", s[-200:]):
                    (ital if i else bold).add(m.group(1))
                    if i and b:
                        bold.add(m.group(1))
    return ital, bold


def _near(base: str, href: str) -> str:
    """A link inside the e-book as the name of the part it points at ("" when it points anywhere else)."""
    href = unquote(str(href or "").split("#")[0].split("?")[0]).replace("\\", "/")
    if not href or ":" in href or href.startswith("/"):
        return ""
    out = posixpath.normpath(posixpath.join(posixpath.dirname(base), href))
    return "" if out.startswith("..") else out


def _page(d: Doc, data: bytes, ital: set, bold: set, n: dict) -> None:
    runs, stack, st = [], [], {"skip": 0, "level": 0, "b": False, "i": False}

    def flush(empty: bool = False):
        text = re.sub(r"[ \t\r\n]+", " ", "".join(t for t, _, _ in runs)).strip(" ")
        if not text.strip():
            if empty and runs:
                d.blanks += 1
            runs.clear()
            return
        if st["level"]:
            d.add(re.sub(r"\s+", " ", text), st["level"])
        else:
            tidy, gap = [], True
            for t, b, i in runs:                          # spaces and line ends of the page's code are not text
                t = re.sub(r"[ \t\r\n]+", " ", t)
                t = t[1:] if gap and t.startswith(" ") else t
                if t:
                    gap = t.endswith(" ")
                    tidy.append((t, b, i))
            while tidy and not tidy[-1][0].rstrip(" "):
                tidy.pop()
            tidy[-1] = (tidy[-1][0].rstrip(" "), *tidy[-1][1:])
            line, lost = _markdown(tidy)
            n["lost"] += lost
            d.add(line)
        runs.clear()

    def start(tag, attrs):
        t = tag.rpartition(":")[2].lower()
        if st["skip"] or t in _XSKIP:
            st["skip"] += 1
            n["pics"] += t in ("svg", "image")
            return
        stack.append((st["b"], st["i"], st["level"]))
        if t in _BLOCK:
            flush()
        if t in ("br", "hr"):
            flush()
            if t == "hr":
                d.add("* * *")
        elif t == "img":
            n["pics"] += 1
        elif len(t) == 2 and t[0] == "h" and t[1] in "123456":
            st["level"] = int(t[1])
        cls = set(str(attrs.get("class") or "")[:500].split())
        css = str(attrs.get("style") or "")[:500].replace(" ", "").lower()
        if t in ("b", "strong") or cls & bold or "font-weight:bold" in css:
            st["b"] = True
        if t in ("i", "em", "cite", "dfn") or cls & ital or "font-style:italic" in css:
            st["i"] = True

    def end(tag):
        t = tag.rpartition(":")[2].lower()
        if st["skip"]:
            st["skip"] -= 1
            return
        if t in _BLOCK:
            flush(t == "p")
        st["b"], st["i"], st["level"] = stack.pop()

    def text(s):
        if not st["skip"]:
            runs.append((s, st["b"], st["i"]))
    _parse(_page_text(data), "e-book", start, end, text, ns=False, encoding="utf-8")
    flush()


def _contents_names(z: Zip, parts: dict, spine_toc: str) -> dict:
    """{part: its name in the e-book's own list of contents}."""
    out: dict = {}
    ncx = parts.get(spine_toc) or next((x for x in parts.values() if x["type"] == "application/x-dtbncx+xml"), None)
    nav = next((x for x in parts.values() if "nav" in x["props"]), None)
    if ncx and (data := z.read(ncx["name"], False)):
        st = {"on": False, "text": []}

        def start(tag, attrs):
            t = tag.rpartition(":")[2].lower()
            if t == "text":
                st.update(on=True, text=[])
            elif t == "content":
                out.setdefault(_near(ncx["name"], attrs.get("src")), "".join(st["text"]))

        def end(tag):
            if tag.rpartition(":")[2].lower() == "text":
                st["on"] = False
        _parse(_page_text(data), "e-book", start, end, lambda s: st["text"].append(s) if st["on"] else None, ns=False,
               encoding="utf-8")
    if not out and nav and (data := z.read(nav["name"], False)):
        st = {"href": None, "text": []}

        def start2(tag, attrs):
            if tag.lower() == "a":
                st.update(href=attrs.get("href"), text=[])

        def end2(tag):
            if tag.lower() == "a" and st["href"]:
                out.setdefault(_near(nav["name"], st["href"]), "".join(st["text"]))
                st["href"] = None
        _parse(_page_text(data), "e-book", start2, end2, lambda s: st["text"].append(s) if st["href"] else None, ns=False,
               encoding="utf-8")
    out.pop("", None)
    return {k: re.sub(r"\s+", " ", v).strip()[:200] for k, v in out.items()}


def _from_epub(path: Path, name: str) -> Doc:
    z = Zip(path, "e-book")
    d = Doc("epub", name)
    n = {"lost": 0, "pics": 0, "gone": 0}
    try:
        roots: list[str] = []
        box = z.read("META-INF/container.xml", False)
        if box is None:
            raise ValueError("That is not an e-book (EPUB).")
        _parse(box, "e-book", lambda t, a: roots.append(str(a.get("full-path") or "")) if t.rpartition("}")[2] == "rootfile" else None)
        opf = next((r for r in roots if r in z.names), None)
        if opf is None:
            raise ValueError("That e-book can't be read: its list of parts is missing.")
        parts, spine, toc, title, on = {}, [], [""], [], [False]

        def start(tag, a):
            t = tag.rpartition("}")[2]
            on[0] = t == "title" and not title
            if t == "item":
                parts[str(a.get("id"))] = {"name": _near(opf, a.get("href")), "type": str(a.get("media-type") or ""),
                                           "props": str(a.get("properties") or "").split()}
            elif t == "spine":
                toc[0] = str(a.get("toc") or "")
            elif t == "itemref":
                spine.append((str(a.get("idref")), str(a.get("linear") or "yes")))

        def end(_):
            on[0] = False
        _parse(z.read(opf), "e-book", start, end, lambda s: title.append(s) if on[0] else None)
        d.title = re.sub(r"\s+", " ", "".join(title)).strip()[:120]
        locked = z.read("META-INF/encryption.xml", False)
        ital, bold = set(), set()
        for x in parts.values():
            if x["type"] == "text/css" and (css := z.read(x["name"], False)) and len(css) < 2_000_000:
                i, b = _css(css)
                ital |= i
                bold |= b
        names = _contents_names(z, parts, toc[0])
        for ref, linear in spine:
            x = parts.get(ref)
            if x is None or "nav" in x["props"] or linear == "no" and x["name"] not in names:
                continue
            if "html" not in x["type"] and not re.search(r"\.x?html?$", x["name"], re.I):
                continue
            data = z.read(x["name"], False) if x["name"] else None
            if data is None:
                n["gone"] += 1
                continue
            if locked and posixpath.basename(x["name"]).encode() in locked:
                raise ValueError("That e-book is locked by the shop it comes from (DRM), so its text can't be read.")
            at = len(d.lines)
            _page(d, data, ital, bold, n)
            if len(d.lines) > at:
                d.files.append((at, names.get(x["name"], "") if names else None))
    finally:
        z.close()
    if n["pics"]:
        d.notes.append(_n(n["pics"], "picture") + " left out: only text is brought in.")
    if n["gone"]:
        d.notes.append(f"{_n(n['gone'], 'part')} of the e-book {'is' if n['gone'] == 1 else 'are'} missing in the file. Look whether a chapter is gone.")
    return _spaces(d, n["lost"])


# ---------------------------------------------------------------------------------------------------- finding the chapters
def _head(d: Doc, at: int, end: int, label: str = "") -> dict:
    """The part that starts at `at`: which lines are its title, and the title itself. A line "Chapter 4" with another heading
    right under it gives both lines to the title. A line too long for a title stays in the text, whole, and the title is its
    beginning."""
    first = next((i for i in range(at, min(end, at + 6)) if d.lines[i].strip() or i in d.heads), None)
    if first is None:
        return {"at": at, "body": at, "title": label, "own": ""}
    num, name, body = "", "", at
    if known := d.found.get(first) or d.long.get(first) or (first in d.heads and ("", _name(d.lines[first]))):
        num, name = known
        body = first if _too_long(d.lines[first]) else first + 1
    if body > at and not name and first in d.found:
        nxt = next((i for i in range(body, min(end, body + 4)) if d.lines[i].strip()), None)
        if nxt is not None and nxt in d.heads and nxt not in d.found:
            name, body = _name(d.lines[nxt]), nxt if _too_long(d.lines[nxt]) else nxt + 1
    if not name and label:
        r = _chapter_line(label)
        num, name = (num or r[0], r[1]) if r else (num, label)
    return {"at": at, "body": body, "title": _title(name), "own": num}


def _clean(v) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[\x00-\x1f\x7f-\x9f\u2028\u2029\ud800-\udfff\ufeff]", " ", str(v or ""))).strip()


def _title(v) -> str:
    """The text as a title. What is too long for one is cut after a word, with "…" to show it."""
    t = _clean(v)
    return t if len(t) <= MAX_TITLE else (t[:100].rsplit(" ", 1)[0] or t[:100]) + "…"


def _lost(d: Doc, r: dict) -> str:
    """The title line in the text when some of its words are not in the title the chapter gets ("" = nothing is lost).
    "Chapter 12" itself does not count: the new novel numbers its chapters."""
    lines, words = [i for i in range(r["at"], r["body"]) if d.lines[i].strip()], Counter()
    for i in lines:
        t = _bare(d.lines[i])
        m = (_CHAPTER.fullmatch(t) or _CJK.fullmatch(t)) if i in d.found else None
        words += Counter(_WORD.findall((m.group("rest") if m else t).casefold()))
    if not words - Counter(_WORD.findall(r["title"].casefold())):
        return ""
    if len(lines) > 2 or any(_too_long(d.lines[i]) for i in lines):
        raise ValueError(f"Some words of chapter {r['n']} would be in neither its title nor its text. Read the file again.")
    return " / ".join(_clean(d.lines[i]) for i in lines)


def _modes(d: Doc) -> list[dict]:
    """The ways this text can be cut, with how many parts each one gives."""
    out = []
    if d.files:
        whole = all(lab is None for _, lab in d.files)       # no list of contents: every file is a part
        s = [at for k, (at, lab) in enumerate(d.files)
             if not k or whole or lab or any(i in d.heads or i in d.found for i in range(at, min(at + 3, len(d.lines))))]
        out.append({"id": "files", "label": "The parts of the e-book", "starts": s})
    for lv in sorted(set(d.heads.values())):
        s = [i for i in sorted(d.heads) if d.heads[i] <= lv]
        # "Chapter 4" and its name as two headings are one start
        s = [i for k, i in enumerate(s) if not (k and s[k - 1] in d.found and not d.found[s[k - 1]][1] and i not in d.found
                                                and d.words(s[k - 1] + 1, i) == 0)]
        out.append({"id": f"h{lv}", "label": f"Headings, size {lv}", "starts": s})
    if d.found:
        out.append({"id": "lines", "label": "Lines like \"Chapter 12\"", "starts": sorted(d.found)})
    nums = [(i, int(_bare(x).rstrip("."))) for i, x in enumerate(d.lines)
            if len(x) < 12 and re.fullmatch(r"[0-9]{1,5}\.?", _bare(x))] if len(d.found) < 2 else []
    run = [r for k, r in enumerate(nums) if (k and nums[k - 1][1] + 1 == r[1]) or (k + 1 < len(nums) and nums[k + 1][1] == r[1] + 1)]
    if len(run) >= 3:
        out.append({"id": "numbers", "label": "Lines with only a number", "starts": [i for i, _ in run]})
    out.append({"id": "whole", "label": "Do not split", "starts": [0]})
    return out


def _best(d: Doc, modes: list[dict]) -> str:
    by = {m["id"]: m for m in modes}
    hits = sorted(d.found)

    def covers(starts, reach):
        s = sorted(starts)
        return sum(1 for i in hits if (k := bisect.bisect_right(s, i)) and i - s[k - 1] <= reach) >= 0.9 * len(hits)
    if len(hits) >= 2:
        if "files" in by and covers(by["files"]["starts"], 2):
            return "files"
        for m in modes:
            if m["id"][0] == "h" and covers(m["starts"], 0) and len(m["starts"]) <= 3 * len(hits):
                return m["id"]
        return "lines"
    if "files" in by and len(by["files"]["starts"]) > 1:
        return "files"
    heads = [m for m in modes if m["id"][0] == "h" and len(m["starts"]) > 1]
    if heads:
        return max(heads, key=lambda m: (sum(d.heads[i] == int(m["id"][1:]) for i in m["starts"]), -int(m["id"][1:])))["id"]
    return "numbers" if "numbers" in by else "whole"


def _cut(d: Doc, starts: list[int]) -> list[dict]:
    """The parts for these starts, with the first guess at what is not a chapter: no text, a list of contents, a copyright
    page, anything before the first chapter line."""
    starts = sorted(set(starts))
    if not starts or any(x.strip() for x in d.lines[:starts[0]]):
        starts.insert(0, 0)
    labels = {at: lab for at, lab in d.files if lab}
    marks = [_head(d, a, b, labels.get(a, "")) for a, b in zip(starts, starts[1:] + [len(d.lines)])]
    hits = [k for k, m in enumerate(marks) if m["own"] or any(i in d.found for i in range(m["at"], m["body"]))]
    for k, m in enumerate(marks):
        end = marks[k + 1]["at"] if k + 1 < len(marks) else len(d.lines)
        m["keep"] = not (d.words(m["body"], end) == 0 or _ASIDE.fullmatch(m["title"] or "-")
                         or (len(hits) >= 2 and k < hits[0]) or m["at"] in d.toc)
    if not any(m["keep"] for m in marks):
        for m in marks:
            m["keep"] = True
    return marks


def _rows(d: Doc, marks: list[dict]) -> list[dict]:
    out, k, long = [], 0, sorted(d.long)
    for i, m in enumerate(marks):
        end = marks[i + 1]["at"] if i + 1 < len(marks) else len(d.lines)
        first = next((x for x in itertools.islice(d.lines, m["body"], end) if x.strip()), "")
        # a long line that may begin a chapter of its own, but not where this part starts
        k0 = bisect.bisect_left(long, max(m["body"], next((x for x in range(m["at"], end) if d.lines[x].strip()), m["at"]) + 1))
        maybe = _clean(d.lines[long[k0]]) if k0 < len(long) and long[k0] < end else ""
        k += m["keep"]
        out.append({"at": m["at"], "body": m["body"], "end": end, "title": m["title"], "keep": m["keep"], "own": m["own"],
                    "n": k if m["keep"] else None, "words": d.words(m["body"], end), "first": first.strip()[:110],
                    "long": maybe if len(maybe) <= 80 else maybe[:80].rsplit(" ", 1)[0] + "…",
                    "head": " / ".join(x.strip() for x in d.lines[m["at"]:m["body"]] if x.strip())[:160]})
    return out


def _marks(d: Doc, marks) -> list[dict]:
    """The page's list, checked: parts in order that together cover every line of the text."""
    bad = ValueError("The list of chapters is not complete. Read the file again.")
    if not isinstance(marks, list) or not 1 <= len(marks) <= MAX_LINES:
        raise bad
    out = []
    for m in marks:
        if not isinstance(m, dict) or not all(type(m.get(k)) is int for k in ("at", "body")) or not isinstance(m.get("keep"), bool):
            raise bad
        out.append({"at": m["at"], "body": m["body"], "title": _title(m.get("title")), "keep": m["keep"],
                    "own": str(m.get("own") or "")[:12]})
    for m, nxt in zip(out, out[1:] + [{"at": len(d.lines)}]):
        if not 0 <= m["at"] <= m["body"] <= nxt["at"] or m["at"] >= len(d.lines) or m["at"] == nxt["at"]:
            raise bad
    if any(x.strip() for x in d.lines[:out[0]["at"]]):
        raise bad
    return out


# -------------------------------------------------------------------------------------------------------------- actions
def _doc(token) -> Doc:
    with _GUARD:
        d = _OPEN.get(str(token))
    if d is None:
        raise ValueError("That text is not open any more. Read the file again.")
    return d


def _answer(d: Doc, marks: list[dict]) -> dict:
    rows = _rows(d, marks)
    kept = [r for r in rows if r["keep"]]
    return {"rows": rows, "chapters": len(kept), "words": sum(r["words"] for r in kept), "out": len(rows) - len(kept),
            "outWords": sum(r["words"] for r in rows if not r["keep"])}


@action("bringin.pick")
def pick(ctx) -> dict:
    """The system's dialog for one file (never in tests). {file} is empty when cancelled."""
    if ctx.dry:
        return {"error": "The file dialog is off in self-tests. Type the file's path instead."}
    import webview
    if not webview.windows:
        return {"error": "No window to attach the dialog to. Type the file's path instead."}
    kind = webview.FileDialog.OPEN if hasattr(webview, "FileDialog") else webview.OPEN_DIALOG
    r = webview.windows[0].create_file_dialog(kind, file_types=("Novels (*.docx;*.epub;*.txt;*.md)",))
    return {"file": str(r[0]) if r else ""}


@action("bringin.read")
def read(ctx, path: str = "", text: str = "") -> dict:
    """Read one file, or pasted text, and find its chapters. Writes nothing."""
    if not isinstance(path, str) or not isinstance(text, str):
        raise ValueError("Pick a file or paste a text.")
    if text.strip():
        data = text.encode("utf-8", "replace")
        d = _from_text(_plain(data)[0].lstrip("\ufeff"), "txt", "")
        if len(d.heads) == 0 and sum(bool(re.match(r"#{1,3} \S", x)) for x in d.lines) >= 2:
            d = _from_text(_plain(data)[0].lstrip("\ufeff"), "md", "")
    else:
        path = path.strip().strip('"')
        if not path:
            raise ValueError("Pick a file or paste a text.")
        p = Path(path).expanduser()
        try:
            ok = p.is_absolute() and p.is_file()
            size = p.stat().st_size if ok else 0
        except (OSError, ValueError):
            ok = False
        if not ok:
            raise ValueError("There is no such file. Use Pick a file, or type its full path.")
        kind = KINDS.get(p.suffix.lower())
        if kind is None:
            raise ValueError("Only DOCX, EPUB, TXT and MD files can be brought in."
                             + (" Save the old Word file as DOCX first." if p.suffix.lower() in (".doc", ".rtf", ".odt") else ""))
        if size > MAX_FILE:
            raise ValueError(f"That file is too big. The most is {MAX_FILE // 1048576} MB.")
        if kind in ("docx", "epub"):
            with open(p, "rb") as f:
                if f.read(4) == b"\xd0\xcf\x11\xe0":
                    raise ValueError("That is an old Word file, or one with a password. Save it as DOCX without a password first.")
            d = (_from_docx if kind == "docx" else _from_epub)(p, p.name)
        else:
            with open(p, "rb") as f:
                body, note = _plain(f.read(MAX_TEXT + 1))
            d = _from_text(body, kind, p.name)
            if note:
                d.notes.insert(0, note)
    modes = _modes(d)
    best = _best(d, modes)
    marks = _cut(d, next(m for m in modes if m["id"] == best)["starts"])
    if not d.title and not marks[0]["keep"] and marks[0]["body"] == marks[0]["at"]:
        line = next((_bare(x) for x in d.lines[marks[0]["at"]:] if x.strip()), "")
        d.title = line if len(line) <= 100 and not re.search(r"[.!?]$", line) else ""
    token = uuid.uuid4().hex
    with _GUARD:
        _OPEN[token] = d
        while len(_OPEN) > 2:
            _OPEN.popitem(last=False)
    return {"token": token, "kind": d.kind, "name": d.name, "title": d.title or _title(re.sub(r"[_-]+", " ", Path(d.name).stem)),
            "notes": d.notes, "para": d.para, "canPara": d.kind == "txt", "mode": best,
            "modes": [{"id": m["id"], "label": m["label"], "count": len(m["starts"])} for m in modes], **_answer(d, marks)}


@action("bringin.split")
def split(ctx, token: str, mode: str = "", begin: str = "") -> dict:
    """The list by another rule: one of the ways `read` gave, or every line that begins with `begin`."""
    d = _doc(token)
    if begin:
        b = str(begin).strip().lower()
        if not 2 <= len(b) <= 60:
            raise ValueError("Type 2 to 60 signs that every chapter line begins with.")
        starts = [i for i, x in enumerate(d.lines) if _bare(x[:200]).lower().startswith(b) and i not in d.toc]
        if not starts:
            raise ValueError(f"No line begins with \"{str(begin).strip()}\".")
        if len(starts) > MAX_CHAPTERS:
            raise ValueError("Too many lines begin with that.")
        marks = _cut(d, starts)
        for m in marks:                                   # the line he named is the title, whatever it looks like
            if m["body"] == m["at"] and m["at"] in starts:
                m.update(body=m["at"] + (not _too_long(d.lines[m["at"]])), title=_title(_bare(d.lines[m["at"]])))
        return _answer(d, marks)
    m = next((m for m in _modes(d) if m["id"] == mode), None)
    if m is None:
        raise ValueError("Pick one of the ways to split.")
    return _answer(d, _cut(d, m["starts"]))


@action("bringin.rows")
def rows(ctx, token: str, marks: list) -> dict:
    d = _doc(token)
    return _answer(d, _marks(d, marks))


@action("bringin.part")
def part(ctx, token: str, at: int, end: int, start: int | None = None) -> dict:
    """The lines of one part, 300 at a time, to pick a place to split it."""
    d = _doc(token)
    if not all(type(x) is int for x in (at, end)) or not 0 <= at < end <= len(d.lines) or (start is not None and type(start) is not int):
        raise ValueError("That part is not in the list any more.")
    out, i = [], max(at, start if start is not None else at)
    while i < end and len(out) < 300:
        if d.lines[i].strip():
            h = _head(d, i, end)
            out.append({"i": i, "text": d.lines[i].strip()[:160], "body": h["body"], "title": h["title"], "own": h["own"]})
        i += 1
    return {"lines": out, "next": i if any(x.strip() for x in d.lines[i:end]) else None}


def _chapter_file(title: str, body: str) -> bytes:
    head = yaml.safe_dump({"title": title}, allow_unicode=True, width=10_000)
    return f"---\n{head}---\n\n{body}\n".encode("utf-8")


def _source_note(d: Doc, title: str, rows: list[dict], para: str) -> str:
    kept, out = [r for r in rows if r["keep"]], [r for r in rows if not r["keep"]]
    lines = [f"# Where the text of {title} comes from", "",
             f"Brought in on {time.strftime('%Y-%m-%d')} from {'the file ' + d.name if d.name else 'a pasted text'}.",
             f"{_n(len(kept), 'chapter')}, {_n(sum(r['words'] for r in kept), 'word')}. The words were not changed. "
             "Bold and italic were kept as Markdown."]
    if named := [r for r in kept if r.get("was")]:
        lines += ["", "Titles that were changed:"] + [f"- Chapter {r['n']} was called “{r['was']}”." for r in named]
    if out:
        lines += ["", "Left out:"] + [f"- {r['title'] or r['head'] or r['first'] or 'a part without a name'} ({_n(r['words'], 'word')})" for r in out[:200]]
        if len(out) > 200:
            lines.append(f"- and {len(out) - 200:,} more")
    if d.notes:
        lines += ["", "Good to know:"] + [f"- {x}" for x in d.notes]
    return "\n".join(lines) + "\n"


def _sweep(books: Path) -> None:
    """Remove what a cut-off import left behind (its hidden folder was never a novel)."""
    for p in books.iterdir() if books.is_dir() else ():
        try:
            if _STAGE.fullmatch(p.name) and p.is_dir() and not p.is_symlink() and time.time() - p.stat().st_mtime > 6 * 3600:
                shutil.rmtree(p, ignore_errors=True)
        except OSError:
            continue


def _name_it(src: Path, dest: Path) -> None:
    """os.rename, not replace: a folder that is there already is never touched."""
    for i in range(8):
        try:
            os.rename(src, dest)
            return
        except FileExistsError:
            raise ValueError("A book with that folder name already exists.") from None
        except PermissionError:
            if dest.exists():
                raise ValueError("A book with that folder name already exists.") from None
            if i == 7:
                raise
            time.sleep(0.05 * (i + 1))


@action("bringin.make")
def make(ctx, token: str, marks: list, slug: str, title: str, para: str = "", genre: str = "", pov: str = "", tense: str = "",
         words_per_chapter=None, tags=None) -> dict:
    """Make the new novel (the last click). It is built in a hidden folder, read back and compared, and only then named."""
    d = _doc(token)
    marks = _marks(d, marks)
    para = para or d.para
    if para not in ("line", "blank") or (para != d.para and d.kind != "txt"):
        raise ValueError("Pick how the paragraphs are marked.")
    form, probs = extras._clean_form({"slug": slug, "title": title, "genre": genre, "pov": pov, "tense": tense,
                                      "words_per_chapter": words_per_chapter}, Path(ctx.root))
    if probs:
        return {"error": " ".join(probs), "problems": probs}
    rows_ = _rows(d, marks)
    kept = [r for r in rows_ if r["keep"]]
    if not kept:
        raise ValueError("Keep at least one chapter.")
    if len(kept) > MAX_CHAPTERS:
        raise ValueError(f"A novel here can hold {MAX_CHAPTERS:,} chapters at most.")
    texts = [d.text(r["body"], r["end"], para) for r in kept]
    empty = [r["n"] for r, t in zip(kept, texts) if not t.strip()]
    if empty:
        raise ValueError(f"Chapter {empty[0]} has no text. Leave it out or join it with the one before it.")
    for r, t in zip(kept, texts):                            # no word may vanish: it is in the text, the title or the note
        if "".join(t.split()) != "".join("".join(d.lines[r["body"]:r["end"]]).split()):
            raise OSError(f"some words of chapter {r['n']} would be missing")
        r["was"] = _lost(d, r)
    files = {f"chapters/{r['n']:04d}.md": _chapter_file(r["title"], t) for r, t in zip(kept, texts)}
    files["outline/source.md"] = _source_note(d, form["title"], rows_, para).encode("utf-8")
    books = extras._books_dir()
    books.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(books).free < 3 * sum(map(len, files.values())) + 50_000_000:
        raise ValueError("There is not enough free space on the disk for this novel.")
    with extras._CREATE:
        if p := extras._slug_problem(form["slug"]):
            return {"error": p, "problems": [p]}
        _sweep(books)
        stage = books / f".new-{uuid.uuid4().hex[:8]}"       # the book list skips names that start with a dot
        try:
            stage.mkdir()
            at = extras._fill(stage, form, extras._tag_list(tags), None)
            store.check(at / "chapters")
            bookops._many(lambda x: bookops._write_new(at / x[0], x[1]), list(files.items()))
            store.write(at / "app" / "bringin.json", {"at": time.strftime("%Y-%m-%d %H:%M"), "file": d.name, "kind": d.kind,
                                                      "total": len(kept)})
            _compare(at, files, texts)
            dest = books / form["slug"]
            _name_it(at, dest)
        finally:
            shutil.rmtree(stage, ignore_errors=True)
    store.allow_root(dest)
    with _GUARD:
        _OPEN.pop(str(token), None)
    return {"ok": True, "path": str(dest), "slug": form["slug"], "chapters": len(kept), "words": sum(r["words"] for r in kept)}


def _compare(at: Path, files: dict, texts: list[str]) -> None:
    """Read the new novel back, as the app will read it."""
    bk = Book(at)
    if bk.chapter_numbers() != list(range(1, len(texts) + 1)):
        raise OSError("the new chapters could not be read back")
    for n, (text, (rel, data)) in enumerate(zip(texts, files.items()), 1):
        got = (at / rel).read_bytes()
        if got != data or split_frontmatter(got.decode("utf-8"), rel)[1].strip("\n") != text.strip("\n") or bk.chapter_body(n) != text.strip():
            raise OSError(f"chapter {n} could not be read back as it was written")


@action("bringin.todo")
def todo(ctx, book: str) -> dict:
    """The ingest list of a novel that was brought in. Nothing is started here."""
    bk = ctx.book(book)
    made = store.read(store.book_file(bk, "bringin"), None)
    if not isinstance(made, dict):
        return {"show": False}
    have = bk.facts()
    every = bk.chapter_numbers()
    left = [n for n in every if n not in have]
    if not left:
        return {"show": False}

    def name(n):
        t = ((bk.chapter_info(n) or {}).get("meta") or {}).get("title")
        return str(t).strip() if t is not None else ""
    return {"show": True, "total": len(every), "done": len(every) - len(left), "next": {"n": left[0], "title": name(left[0])},
            "after": [{"n": n, "title": name(n)} for n in left[1:7]], "more": max(0, len(left) - 7)}
