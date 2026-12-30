"""Where a texture's id stands in a project's files. Runs only in the child process; standard library only. It reads in pieces,
follows no link, and stops at a time and a size."""
from __future__ import annotations

import os
import re
import time

from w_textures_list import clean, walk

XML = (".rbxmx", ".rbxlx")
READ = XML + (".json", ".luau", ".lua")
SHUT = (".rbxm", ".rbxl")   # Roblox's packed files
SKIP = ("node_modules", "__pycache__", ".venv", "venv")
SECONDS, ALL_BYTES, FILE_BYTES, PIECE, TAIL, MOST_HITS = 45, 4_000_000_000, 400_000_000, 4_000_000, 64, 2000


def _hits(path: str, find, size: int, late):
    """(id, line, the text round it, the name of what holds it) for each place. Raises TimeoutError when it has to stop inside."""
    low = path.lower()
    named = (re.compile(rb'name="Name">(?:<!\[CDATA\[)?([^<\]]{1,120})') if low.endswith(XML) else
             re.compile(rb'"[Nn]ame"\s*:\s*"([^"\\]{1,120})"') if low.endswith(".json") else None)
    with open(path, "rb") as f:
        buf, line, first, left = b"", 1, True, size
        while True:
            piece = f.read(PIECE)
            left -= len(piece)
            end = not piece or left <= 0
            buf += piece
            cut = len(buf) if end else max(1, len(buf) - TAIL)   # what begins behind the cut is looked at with the next piece
            at = 0
            for m in find.finditer(buf):
                if m.start() >= cut:
                    break
                if m.start() == 0 and not first:   # looked at with the last piece
                    continue
                line += buf.count(b"\n", at, m.start())
                at = m.start()
                a = max(buf.rfind(b"\n", max(0, at - 60), at) + 1, at - 60, 0)
                b = buf.find(b"\n", at, at + 80)
                before = named.findall(buf, max(0, at - 6000), at) if named else []
                yield (m[0].decode(), line, clean(buf[a:b if b >= 0 else at + 80].decode("utf-8", "replace")),
                       clean(before[-1].decode("utf-8", "replace"), 60) if before else "")
            if end:
                return
            if late():
                raise TimeoutError
            line += buf.count(b"\n", at, cut - 1)
            buf, first = buf[cut - 1:], False


def texture_used(a: dict) -> dict:
    ids, seconds = list(dict.fromkeys(a["ids"])), a.get("seconds", SECONDS)
    find = re.compile(rb"(?<!\d)(?:" + "|".join(ids).encode() + rb")(?!\d)")
    began = time.monotonic()
    stopped, files, total, packed, large, shut, hits = "", 0, 0, 0, [], [], []

    def late():
        return time.monotonic() > began + seconds

    every, half = [], seconds / 2
    for top in a["folders"]:
        for rel, st in walk(top, a["closed"], READ + SHUT, 400_000, 30, SKIP, lambda: time.monotonic() > began + half, shut):
            p = f"{top}/{rel}".replace("\\", "/").replace("//", "/")
            if rel.lower().endswith(SHUT):
                packed += 1
            elif st.st_size > FILE_BYTES:
                large.append(p)
            else:
                every.append((st.st_size, p))
    if time.monotonic() > began + half:
        stopped = "looking through the folders"
    every.sort()   # small ones first: that is the code, and a stop then costs only the big exports
    for size, p in every:
        if late() or total + size > ALL_BYTES:
            stopped = f"after {seconds} seconds" if late() else f"after {total / 1e9:.1f} GB"
            break
        files, total = files + 1, total + size
        try:
            for id, line, text, who in _hits(p, find, size, late):
                hits.append({"id": id, "file": p, "line": line, "in": who, "text": text})
                if len(hits) >= MOST_HITS:
                    break
        except TimeoutError:
            files, total, stopped = files - 1, total - size, f"after {seconds} seconds"
            break
        except OSError:
            shut.append(p)
        if len(hits) >= MOST_HITS:
            stopped = f"at {MOST_HITS} places"
            break
    rows, share = [], max(3, (200 if a.get("detail") else 20) // len(ids))
    for id in ids:
        mine, nth = [h for h in hits if h["id"] == id], {}
        for h in mine:
            nth[h["file"]] = h["nth"] = nth.get(h["file"], 0) + 1
        mine.sort(key=lambda h: (h.pop("nth"), h["file"].count("/"), h["file"], h["line"]))   # each file once first, copies deep down last
        n = len({h["file"] for h in mine})
        rows.append(f"{id}: " + (f"{len(mine)} place{'s' * (len(mine) != 1)} in {n} file{'s' * (n != 1)}" if mine else "not found so far" if stopped else "not found"))
        rows += [f"- {h['file']}:{h['line']}" + (f" (in {h['in']})" if h["in"] else f": {h['text']}") for h in mine[:share]]
        if len(mine) > share:
            rows.append(f"  ... and {len(mine) - share} more ({'in data' if a.get('detail') else 'detail: true'}).")
    foot = [f"Read: {files:,} files, {total / 1e6:,.0f} MB, in {time.monotonic() - began:.1f} s."]
    if stopped:
        foot.append(f"Stopped {stopped}, so this is NOT everything" + (f": {len(every) - files:,} files of {every[files][0] / 1e3:,.0f} KB and more were not read" if files < len(every) else "") + ". Name a smaller folder.")
    if packed:
        foot.append(f"Not searched: {packed:,} packed Roblox file{'s' * (packed != 1)} (.rbxm, .rbxl); only Studio reads those.")
    for what, which in (("Not searched, too large", large), ("Could not be opened", shut)):
        if which:
            foot.append(f"{what}: {', '.join(which[:3])}{f' and {len(which) - 3} more' if len(which) > 3 else ''}.")
    return {"text": "\n".join(rows + foot), "data": {"places": hits, "files_read": files, "bytes_read": total, "packed": packed, "complete": not (stopped or large or shut)}, "problems": []}
