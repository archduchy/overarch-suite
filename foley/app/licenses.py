"""What the manifests, info files, catalogues and license files on this PC say about a file. Nothing is guessed: a file
no source speaks of stays without a license. Every catalogue is only read."""
from __future__ import annotations

import csv
import json
import os
import re

from .config import norm

VERSION = 7  # raise when the reading changes, so the next scan reads the catalogues again
MANIFESTS = {"_manifest.csv", "manifest.csv", "_index.csv"}
PRIVATE = re.compile(r"credential|secret|token|passw|cookie|api.?key|^auth|^config", re.I)  # never opened, whatever they are
LICENSE_FILE = re.compile(r"^(licen[cs]e|copying|unlicense)[^\\/]*$", re.I)
TEXT_CAP = 200_000
NOT = r"\b(?:not|no|isn.?t|never)\s+(?:(?:under|in|the|a|released|licen[cs]ed|available|as|really)\s+){0,3}"


def is_paper(name: str) -> bool:
    n = name.lower()
    return not PRIVATE.search(n) and (n in MANIFESTS or n in ("licenses.md", "readme.txt", "info.json", "index.json") or bool(LICENSE_FILE.match(n))
            or n.endswith(".json") and not n.startswith(("state", "package")))


def kind(text: str, url: str = "") -> tuple[str, str]:
    """(name shown, group) of a license as a source writes it; ("", "unknown") when it says nothing known."""
    raw = " ".join(re.sub(r"[*`_]", "", str(text or "")).split())
    t = (raw + " " + str(url or "")).lower()
    if not t.strip() or raw.lower() in ("unknown", "none", "?", "n/a"):
        return "", "unknown"
    if raw.lower() in ("terms:own", "own", "mine"):
        return "Your own work", "own"
    if "sonniss" in t:
        return "Sonniss GDC, royalty-free", "free"
    if re.match(r"cc[- ]?0\b|creative commons (zero|0)\b", raw.lower()):  # said first: what follows is a remark ("changed from CC BY")
        return "CC0, public domain", "cc0"
    words = re.sub(r"[^a-z0-9.]+", "-", t)
    by = re.search(r"\bcc-by|licenses-by|attribution-(sharealike|share-alike|non-?commercial|no-?deriv|[0-9])|creative-commons-attribution", words)
    if re.search(r"\bby-(nc|nd|sa)\b|non-?commercial|no-?deriv|share-?alike|licenses-sampling|sampling-?plus", words) or "personal use only" in t:
        m = re.search(r"\bby-(?:nc|nd|sa)(?:-(?:nc|nd|sa))*\b", words)
        v = re.search(r"licenses/[a-z-]+/([0-9.]+)", t)
        return ("CC " + m.group().upper() + (" " + v.group(1) if v else "") if m else raw[:80]), "limited"
    if by:
        v = re.search(r"licenses/by/([0-9.]+)", t) or re.search(r"by[- ]?([1-4]\.0)", t)
        return "CC BY" + (" " + v.group(1).rstrip(".") if v else ""), "credit"
    if not re.search(NOT + r"(?:cc[- ]?0|creative commons zero|public[- ]domain)", t):
        if "publicdomain/mark" in t or "public domain mark" in t:
            return "Public domain mark", "other"  # says that somebody believes it to be free, not that its maker gave it
        if re.search(r"\bcc-?0\b|creative-commons-(zero|0)|publicdomain|public-domain", words):
            return "CC0, public domain", "cc0"
    if "mixkit" in t:
        return "Mixkit free license", "free"
    if "royalty-free" in t:
        return ("Royalty-free" if len(raw) > 60 else raw[:80]), "free"
    return raw[:80], "other"


def read_text(path: str) -> str:
    with open(path, "rb") as f:
        b = f.read(TEXT_CAP)
    if b[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return b.decode("utf-16", "replace")
    try:
        return b.decode("utf-8-sig")
    except UnicodeDecodeError:
        return b.decode("cp1252", "replace")


def license_text(text: str, name: str) -> tuple[str, str]:
    """A license file's own words. Known license names only; anything else is "see the file"."""
    flat = " ".join(text.split())
    low = flat.lower()
    named = re.search(r"([A-Z][\w']+(?: [A-Z][\w']+){0,3} License(?: \([A-Z]+\))? v[0-9.]+)", flat)
    if named:
        return named.group(1).rstrip("."), "other"
    if re.search(r"attribution-?\s?(noncommercial|sharealike|noderiv)", low):
        return kind(re.search(r"attribution-?\s?[a-z]+(-[a-z]+)?", low).group())
    # The legal text of every Creative Commons license says that this text itself is CC0; that is not about the files.
    low = re.sub(r"[^.]*public licenses (?:is|are) dedicated[^.]*\.", " ", low)
    zero = re.search(r"\bcc[- ]?0\b|creative commons zero|publicdomain/zero", low) and not re.search(NOT + r"(?:cc[- ]?0|creative commons zero)", low)
    said = {kind(m.group().replace("creative commons attribution", "cc by")) for m in re.finditer(
        r"creativecommons\.org/licenses/[a-z-]+/[0-9.]+|\bcc[- ]by(?:-[a-z]{2})*\b(?: [0-9.]+)?|creative commons attribution(?: [0-9.]+)?", low)}
    if len({tuple(n.split(" ")[:2]) for n, _ in said}) > 1 or zero and said:
        return f"Several licenses, see {name}", "other"
    if zero:
        return kind("cc0")
    if said:
        return max(said, key=lambda x: len(x[0]))  # the one that names its version
    return f"Own terms, see {name}", "other"


def rows(path: str):
    csv.field_size_limit(10_000_000)
    with open(path, encoding="utf-8-sig", errors="replace", newline="") as f:
        for r in csv.DictReader(f):
            yield {k.strip().lower(): (v or "").strip() for k, v in r.items() if k and isinstance(v, (str, type(None)))}


def number(v):
    try:
        n = float(v)
        return n if 0 < n < 1e7 else None
    except (TypeError, ValueError):
        return None


def tags(v) -> list[str]:
    """Tags as a list, or as the words of one text (Freesound joins them with spaces, others with commas)."""
    if isinstance(v, list):
        items = [str(x) for x in v]
    else:
        v = str(v or "")
        items = re.split(r"[,;|]", v) if re.search(r"[,;|]", v) else v.split()
    out = []
    for x in items:
        x = " ".join(x.replace("|", " ").split()).lower()[:40]
        if x and x not in out:
            out.append(x)
    return out[:40]


def sound_format(rate, channels, bits) -> str:
    r, c, b = number(rate), number(channels), number(bits)
    parts = [f"{r / 1000:g} kHz"] if r else []
    if c:
        parts.append({1: "mono", 2: "stereo"}.get(int(c), f"{int(c)} channels"))
    if b:
        parts.append(f"{int(b)}-bit")
    return ", ".join(parts)


class Papers:
    """Collects claims per file. claims(path) gives them best first; each is a dict with any of title, author, url, tags,
    seconds, audio, lic, note, from, sheet."""

    def __init__(self, papers: list[str], catalogues: dict, log=lambda t: None):
        self.by_file: dict[str, list] = {}    # rank, claim
        self.by_folder: dict[str, list] = {}
        self.by_number: dict[str, dict] = {}  # folder of an _index.csv -> number in front of the file name -> claim
        self.games: dict[str, list] = {}
        self.problems: list[str] = []
        self.log = log
        for p in papers:
            n = os.path.basename(p).lower()
            if n in MANIFESTS:
                self._try(self._manifest, p)
            elif n == "licenses.md":
                self._try(self._ledger, p)
            elif n == "readme.txt":
                self._try(self._readme, p)
            elif n.endswith(".json"):
                self._try(self._info, p)
            elif LICENSE_FILE.match(n):
                self._try(self._license, p)
        self._try(self._registry, catalogues.get("registry"))
        self._try(self._scraper, catalogues.get("sound_scraper"))
        self.root = catalogues.get("sound_catalogue_root", "")
        self._try(self._sounds, catalogues.get("sound_catalogue"))

    def _try(self, fn, path) -> None:
        if not path:
            return
        try:
            fn(path)
        except FileNotFoundError:
            self.problems.append(f"Not found: {path}.")
        except Exception as e:
            self.problems.append(f"Not readable: {path}.")
            self.log(f"{path}: {type(e).__name__}: {e}")

    def _file(self, path: str, rank: int, claim: dict) -> None:
        self.by_file.setdefault(norm(path), []).append((rank, {k: v for k, v in claim.items() if v}))

    def _folder(self, path: str, rank: int, claim: dict) -> None:
        self.by_folder.setdefault(norm(path), []).append((rank, {k: v for k, v in claim.items() if v}))

    # ---- beside the files --------------------------------------------------------------------------------------------
    def _manifest(self, p: str) -> None:
        here = os.path.dirname(p)
        if os.path.basename(p).lower() == "_index.csv":
            got = {}
            for r in rows(p):
                by = re.match(r"(?i)by (.{1,80})$", r.get("description", ""))
                got[r.get("id", "")] = {"title": r.get("title"), "author": by.group(1) if by else "",
                                        "url": r.get("website_url") or "", "tags": tags(r.get("tags")) + tags([r.get("category", "")])}
            self.by_number[norm(here)] = got
            return
        for r in rows(p):
            f = r.get("file")
            if not f or os.path.isabs(f) or ".." in f.replace("\\", "/").split("/"):
                continue
            raw = r.get("license") or r.get("licence") or ""
            self._file(os.path.join(here, f), 0, {
                "title": r.get("name") or r.get("title"), "author": r.get("username") or r.get("author"),
                "url": r.get("url") or r.get("source_url"), "tags": tags(r.get("tags")) + tags(r.get("query", "")) + tags(r.get("slot", "")),
                "seconds": number(r.get("duration") or r.get("seconds")), "lic": raw if raw else r.get("license_short", ""),
                "audio": sound_format(r.get("samplerate") or r.get("rate"), r.get("channels"), r.get("bitdepth")), "from": p})

    def _info(self, p: str) -> None:
        """Info files of the toolkit (license, author, page, sheet layout) and the sound pack's index.json."""
        if os.path.getsize(p) > 20_000_000:
            self.problems.append(f"Too large, not read: {p}.")
            return
        name = os.path.basename(p).lower()
        with open(p, encoding="utf-8-sig") as f:
            d = json.load(f)
        if not isinstance(d, dict):
            return
        here = os.path.dirname(p)
        if name == "index.json" and isinstance(d.get("categories"), dict):
            packs = {}
            ledger = os.path.join(here, "LICENSES.md")
            if os.path.isfile(ledger):
                packs = self._pack_table(ledger)
            for cat, items in d["categories"].items():
                for it in items if isinstance(items, list) else []:
                    if not isinstance(it, dict) or not isinstance(it.get("file"), str) or os.path.isabs(it["file"]):
                        continue
                    self._file(os.path.join(here, it["file"]), 0, {
                        **packs.get(it.get("pack"), {}), "tags": tags([cat, it.get("tag", ""), it.get("pack", "")]),
                        "seconds": number(it.get("seconds"))})
            return
        if not (isinstance(d.get("license"), str) and ("source" in d or "page" in d)):
            return
        base = {"title": d.get("title"), "author": d.get("author"), "url": d.get("page"), "lic": d["license"],
                "lurl": d.get("license_url"), "tags": tags(d.get("tags") or []) + tags([str(d.get("effect") or "")]), "from": p}
        base = {k: v if isinstance(v, (str, list)) else "" for k, v in base.items()}
        if name != "info.json":
            for ext in (".png", ".jpg", ".webp", ".svg"):
                self._file(p[:-5] + ext, 1, base)
            return
        self._folder(here, 1, base)
        rb = d.get("roblox") if isinstance(d.get("roblox"), dict) else {}
        own = sheet(d.get("rows"), d.get("cols"), d.get("frames"), rb.get("FlipbookFramerate"))
        if own and isinstance(rb.get("Texture"), str):
            self._file(os.path.join(here, os.path.basename(rb["Texture"])), 1, {**base, "sheet": own})
        det = d.get("detected") if isinstance(d.get("detected"), dict) else {}
        first = sheet(det.get("rows"), det.get("cols"), d.get("source_frames"), None)
        if first:
            self._file(os.path.join(here, "original.png"), 1, {**base, "sheet": first})

    def _license(self, p: str) -> None:
        if p.lower().endswith((".pdf", ".png", ".jpg", ".docx")):
            lic = (f"Own terms, see {os.path.basename(p)}", "other")
            rank = 6
        else:
            lic, rank = license_text(read_text(p), os.path.basename(p)), 2
        self._folder(os.path.dirname(p), rank, {"known": lic, "from": p})

    def _readme(self, p: str) -> None:
        low = read_text(p).lower()
        if "#gameaudiogdc" in low and "royalty" in low:
            self._folder(os.path.dirname(p), 5, {"lic": "Sonniss GDC", "from": p,
                                                 "note": "The bundle's own text allows personal and commercial use without credit. The raw files are not to be passed on."})

    @staticmethod
    def _cells(line: str) -> list[str]:
        return [c.strip() for c in line.strip().strip("|").split("|")]

    def _pack_table(self, p: str) -> dict:
        out = {}
        for line in read_text(p).splitlines():
            c = self._cells(line)
            if line.startswith("|") and len(c) >= 5 and re.fullmatch(r"[a-z0-9-]+", c[0]):
                url = re.search(r"https?://[^\s|)]+", c[1])
                note = re.sub(r"[*`]", "", c[3])
                out[c[0]] = {"author": c[2], "url": url.group().rstrip(",.") if url else "", "from": p,
                             "lic": "Royalty-free" if re.search(r"royalty-free", note, re.I) else note[:80], "note": note if len(note) > 20 else ""}
        return out

    def _ledger(self, p: str) -> None:
        """Tables under headings such as "## Kenney - 49 packs, CC0" whose first cell names a folder or file."""
        here, lic, who = os.path.dirname(p), "", ""
        for line in read_text(p).splitlines():
            if line.startswith("#"):
                parts = re.split(r"\s[\u2014\u2013-]\s", line.lstrip("# "), maxsplit=1)
                lic = parts[1] if len(parts) > 1 and kind(parts[1])[1] == "cc0" else ""
                who = re.sub(r"\s*\(.*\)", "", parts[0]).strip()
            elif line.startswith("|") and lic:
                c = self._cells(line)
                m = re.fullmatch(r"`([^`]+)`", c[0])
                if m and len(c) > 1 and ".." not in m.group(1):
                    url = re.search(r"https?://[^\s|)]+", c[1])
                    self._folder(os.path.join(here, m.group(1)), 4, {"lic": "cc0", "author": who, "url": url.group() if url else "", "from": p})

    # ---- catalogues of other tools -----------------------------------------------------------------------------------
    def _lines(self, p: str):
        unread = []
        with open(p, encoding="utf-8", errors="replace") as f:
            for n, line in enumerate(f, 1):
                try:
                    d = json.loads(line)
                except ValueError:
                    if line.strip():
                        unread.append(n)
                    continue
                if isinstance(d, dict):
                    yield d
        if unread:
            left = "1 line is" if len(unread) == 1 else f"{len(unread):,} lines are"
            self.problems.append(f"Partly readable: {p} ({left} left out).")
            self.log(f"{p}: lines left out: {unread[:50]}")

    def _registry(self, p: str) -> None:
        for d in self._lines(p):
            for q in [d.get("path")] + (d["also"] if isinstance(d.get("also"), list) else []):
                if isinstance(q, dict):
                    q = q.get("path")
                if not isinstance(q, str) or not q:
                    continue
                s = lambda k: d[k] if isinstance(d.get(k), str) else ""
                self._file(q, 3, {"title": s("title"), "author": s("author"), "url": s("page"), "tags": tags(d.get("tags") or []),
                                  "lic": s("license"), "lurl": s("license_url"), "from": p})
                if isinstance(d.get("games"), list) and d["games"]:
                    self.games.setdefault(norm(q), []).extend(str(g) for g in d["games"])

    def _scraper(self, p: str) -> None:
        for d in self._lines(p):
            if isinstance(d.get("file"), str):
                self._file(d["file"], 3, {"title": d.get("title"), "tags": tags(d.get("tags") or ""), "lic": d.get("license"),
                                          "seconds": number(d.get("seconds")), "from": p})

    def _sounds(self, p: str) -> None:
        for r in rows(p):
            if not r.get("path") or not self.root:
                continue
            about = [x.strip() for x in r.get("description", "").split("|")]
            url = about[2] if len(about) == 3 and about[2].startswith("http") else ""
            self._file(os.path.join(self.root, r["path"]), 4, {
                "author": about[1] if url else "", "url": url, "tags": tags(r.get("tags")) + (tags([about[0]]) if url else []),
                "lic": r.get("licence"), "seconds": number(r.get("seconds")),
                "audio": sound_format(r.get("rate"), r.get("channels"), r.get("bits")), "from": p})

    # ---- answers -----------------------------------------------------------------------------------------------------
    def claims(self, path: str, root: str) -> list[dict]:
        key, top = norm(path), norm(root)
        got = [(r, 0, c) for r, c in self.by_file.get(key, ())]
        folder, depth = os.path.dirname(key), 1
        while folder.startswith(top):
            got += [(r, depth, c) for r, c in self.by_folder.get(folder, ())]
            num = self.by_number.get(folder)
            if num:
                m = re.match(r"(\d+)_", os.path.basename(key))
                if m and m.group(1).lstrip("0") in num:
                    got.append((0, depth, num[m.group(1).lstrip("0")]))
            if folder == top:
                break
            folder, depth = os.path.dirname(folder), depth + 1
        return [c for _, _, c in sorted(got, key=lambda x: (x[0], x[1]))]

    def answer(self, path: str, root: str) -> dict:
        out = {"title": "", "author": "", "url": "", "tags": [], "seconds": None, "audio": "", "lic": "", "grp": "unknown",
               "from": "", "note": "", "others": [], "sheet": ""}
        heads = set()
        for c in self.claims(path, root):
            for k in ("title", "author", "url", "seconds", "audio", "sheet"):
                if k == "title" and not any(x.isalnum() for x in str(c.get(k) or "")):
                    continue  # "?" is no name: the next catalogue's title, else the file's own name
                if not out[k] and c.get(k):
                    out[k] = " ".join(c[k].split())[:300] if isinstance(c[k], str) else c[k]
            out["tags"] += [t for t in c.get("tags", ()) if t not in out["tags"]]
            name, grp = c["known"] if "known" in c else kind(c.get("lic", ""), c.get("lurl", ""))
            if not name:
                continue
            if not out["lic"]:
                out.update({"lic": name, "grp": grp, "from": c.get("from", ""), "note": c.get("note", "")})
                heads.add(grp)
            elif grp not in heads:
                heads.add(grp)
                out["others"].append(f"{name} ({c.get('from', '')})")
        if not out["url"].startswith(("http://", "https://")):
            out["url"] = ""
        return out


def sheet(r, c, n, fps) -> str:
    """"rows,cols,frames,fps" of a flipbook, or ""."""
    if all(type(x) is int and 1 <= x <= 64 for x in (r, c)) and r * c > 1:
        n = n if type(n) is int and 1 < n <= r * c else r * c
        fps = fps if type(fps) in (int, float) and 1 <= fps <= 60 else 24
        return f"{r},{c},{n},{fps:g}"
    return ""
