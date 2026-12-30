"""The child process of the shelf: one JSON request on stdin, one JSON answer on stdout. It writes only into the folder it is
told to. `sheet` draws with Pillow; `used` and `colours` search text files with the standard library alone."""
import hashlib
import json
import mmap
import os
import re
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "pics"))
from worker import plain  # noqa: E402  (this also makes Pillow and numpy known)

TEXTS = (".luau", ".lua", ".json", ".jsonl", ".rbxmx", ".rbxlx", ".md", ".txt", ".html", ".htm", ".css", ".scss", ".js", ".mjs", ".ts", ".tsx", ".jsx",
         ".py", ".toml", ".yaml", ".yml", ".csv", ".svg", ".xml")
PACKED = (".rbxl", ".rbxm")
SKIP = {"node_modules", "__pycache__", "project-shelf"}
FILE_BYTES, ALL_BYTES = 400_000_000, 4_000_000_000
MOST_FILES, HASH_BYTES = 60_000, 2_000_000_000
PLACES = 40    # kept for one thing
WINDOW, EDGE, MOST_HINTS = 1 << 20, 1000, 60
BREAK = "/\\\"'<>|*?:\r\n\t\0=([{,;`"
HEXES = re.compile(rb"#([0-9a-f]{6})(?:[0-9a-f]{2})?(?![0-9a-z_])|#([0-9a-f]{3})(?![0-9a-z_-])|(?<![0-9a-z_])0x([0-9a-f]{6})(?![0-9a-z_])|fromhex\(\s*[\"']([0-9a-f]{6})[\"']"
                   rb"|(?:fromrgb|rgba?)\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})", re.I)


def words(raw: bytes) -> str:
    return " ".join(re.sub(r"[\x00-\x1f\x7f-\x9f]", " ", raw.decode("utf-8", "replace")).split())[:140]


def scan(path: str, find, late, hints=()):
    """(match, its line, the text round it) for each place. hints: small letters, of which every match has one in it or just before
    it, so a window without any is passed by. TimeoutError: there was no time to finish."""
    with open(path, "rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as m:
        line, at = 1, 0
        for top in range(0, len(m), WINDOW):
            if late():
                raise TimeoutError
            end = top + WINDOW
            if hints:
                low = m[max(0, top - EDGE):end + EDGE].lower()
                if not any(h in low for h in hints):
                    continue
            for hit in find.finditer(m, top, min(end + EDGE, len(m))):
                if hit.start() >= end:   # the next window finds it
                    break
                if late():
                    raise TimeoutError
                while at < hit.start():
                    to = min(hit.start(), at + (1 << 20))
                    line += m[at:to].count(b"\n")
                    at = to
                a = max(m.rfind(b"\n", max(0, at - 60), at) + 1, at - 60, 0)
                b = m.find(b"\n", hit.end(), hit.end() + 60)
                yield hit, line, words(m[a:b if b >= 0 else hit.end() + 60])


def texts(a: dict, late, seen: dict, sizes=frozenset(), same=None):
    """(path below the project, full path) of each text file; files with one of the sizes go to same()."""
    from w_textures_list import walk
    every = TEXTS if not sizes else ""   # "": every ending
    for n, (rel, st) in enumerate(walk(a["root"], a["closed"], every, MOST_FILES, 24, SKIP, late), 1):
        seen["many"] = n == MOST_FILES
        full, low = os.path.join(a["root"], rel), rel.lower()
        if st.st_size in sizes and same:
            same(rel, full, st.st_size)
        if low.endswith(PACKED):
            seen["packed"] += 1
        if not low.endswith(TEXTS) or not st.st_size:
            continue
        if st.st_size > FILE_BYTES or seen["bytes"] + st.st_size > ALL_BYTES:
            seen["left"].append(rel)
            continue
        seen["files"] += 1
        seen["bytes"] += st.st_size
        yield rel, full


def start(a: dict):
    end = time.monotonic() + a["seconds"]
    return (lambda: time.monotonic() > end), {"files": 0, "bytes": 0, "packed": 0, "left": [], "unread": [], "stopped": False, "many": False}


def used(a: dict) -> dict:
    """names: {file name in small letters: [key]}, ids: {Roblox id: [key]}, copies: [{"size", "sha", "key"}]"""
    late, seen = start(a)
    names, ids, places, count = a["names"], a["ids"], {}, {}
    ends = sorted({os.path.splitext(n)[1].lstrip(".") for n in names} - {""})
    any_name = rb"|\.(?:" + "|".join(map(re.escape, ends)).encode() + rb")(?![0-9A-Za-z_])" if ends else b""
    find = re.compile(rb"(?<!\d)\d{5,20}(?!\d)" + any_name, re.I)
    longest = max((len(n.encode()) for n in names), default=0) * 3 + 10
    hints = [i.encode() for i in ids] + [n.rsplit(" ", 1)[-1].encode() for n in names]
    hints = [] if len(hints) > MOST_HINTS or any(not h.isascii() for h in hints) else hints   # lower() knows only ASCII letters in bytes
    hashes, hashed = {}, 0

    def note(key, **what):
        count[key] = count.get(key, 0) + 1
        if len(got := places.setdefault(key, [])) < PLACES:
            got.append(what)

    for c in a["copies"]:
        hashes.setdefault(c["size"], []).append(c)

    def same(rel, full, size):
        nonlocal hashed
        if hashed + size > HASH_BYTES or late():
            seen["left"].append(rel)
            return
        hashed += size
        h = hashlib.sha256()
        try:
            with open(full, "rb") as f:
                while part := f.read(1 << 20):
                    h.update(part)
        except OSError:
            seen["unread"].append(rel)
            return
        for c in hashes[size]:
            if c["sha"] == h.hexdigest():
                note(c["key"], file=rel, how="copy")

    try:
        for rel, full in texts(a, late, seen, set(hashes) or frozenset((-1,)), same):
            try:
                for hit, line, about in scan(full, find, late, hints):
                    if hit[0][:1] != b".":
                        for key in ids.get(hit[0].decode(), ()):
                            note(key, file=rel, line=line, how="id", about=about)
                        continue
                    before = hit.string[max(0, hit.start() - longest):hit.end()].decode("utf-8", "replace")
                    tail = re.split("[" + re.escape(BREAK) + "]", before)[-1].replace("%20", " ").casefold()
                    while tail:   # “see coin v2.png” holds the name behind some words
                        if tail in names:
                            for key in names[tail]:
                                note(key, file=rel, line=line, how="name", about=about)
                            break
                        tail = tail.partition(" ")[2]
            except (OSError, ValueError):
                seen["unread"].append(rel)
    except TimeoutError:
        seen["stopped"] = True
    seen["stopped"] = seen["stopped"] or late()
    return {"places": places, "count": count, "seen": seen}


def colours(a: dict) -> dict:
    """values: ["#rrggbb"]"""
    late, seen = start(a)
    want, places, count = set(a["values"]), {}, {}
    hints = [b"rgb(", b"rgba(", *(v[1:].encode() for v in want), *(f"#{v[1]}{v[3]}{v[5]}".encode() for v in want if v[1::2] == v[2::2])]
    hints = hints if len(hints) <= MOST_HINTS else []
    try:
        for rel, full in texts(a, late, seen):
            try:
                for hit, line, about in scan(full, HEXES, late, hints):
                    g = hit.groups()
                    v = next((x.decode().lower() for x in g[:4] if x), "")
                    v = "".join(c * 2 for c in v) if len(v) == 3 else v or "".join(f"{min(int(x), 255):02x}" for x in g[4:])
                    if (v := "#" + v) in want:
                        count[v] = count.get(v, 0) + 1
                        if len(got := places.setdefault(v, [])) < PLACES:
                            got.append({"file": rel, "line": line, "about": about})
            except (OSError, ValueError):
                seen["unread"].append(rel)
    except TimeoutError:
        seen["stopped"] = True
    seen["stopped"] = seen["stopped"] or late()
    return {"places": places, "count": count, "seen": seen}


def sheet(a: dict, staging: str) -> dict:
    from w_base import BAD, DIM, MARK, PAD, PAGE_W, PANEL, Bad, Out, Sheet, few_colours, fit, open_rgba
    cols = min(6, max(3, len(a["tiles"])))
    w = (PAGE_W - PAD * (cols + 1)) // cols if len(a["tiles"]) > 6 else 300
    ph, h = w * 3 // 4, w * 3 // 4 + 92
    rows = -(-len(a["tiles"]) // cols)
    s, problems = Sheet(PAD + cols * (w + PAD), Sheet.TOP + rows * (h + PAD) + PAD, a["title"], a["sub"]), []
    for i, t in enumerate(a["tiles"]):
        x, y = PAD + i % cols * (w + PAD), Sheet.TOP + i // cols * (h + PAD)
        s.d.rectangle((x, y, x + w - 1, y + h - 1), fill=PANEL)
        why = t["why"]
        if not why:
            try:
                im = open_rgba(t["path"])
                pixel = max(im.size) <= 256 and few_colours(im)
                s.put(fit(im, w - 16, ph - 16, pixel), x, y, w, ph, "checker")
            except Bad as e:
                why = "can't be opened"
                problems.append(str(e))
        if why:
            s.text(x + w // 2, y + ph // 2, why, 15, BAD, width=w - 20, anchor="mm")
        s.text(x + 10, y + ph + 8, f"{t['number']}  {t['name']}", 18, bold=True, width=w - 20)
        s.text(x + 10, y + ph + 36, t["below"], 14, DIM, width=w - 20)
        s.text(x + 10, y + ph + 60, t["licence"], 14, MARK if t["open"] else DIM, width=w - 20)
    out = Out(staging, not a.get("to"))
    out.page(s.done())
    return {"files": out.files, "problems": problems}


if __name__ == "__main__":
    req = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    done = sheet(req["args"], req["staging"]) if req["tool"] == "sheet" else {"used": used, "colours": colours}[req["tool"]](req["args"])
    sys.stdout.buffer.write(json.dumps(done, ensure_ascii=False, default=plain).encode("utf-8"))
