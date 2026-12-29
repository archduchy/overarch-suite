"""Exact-text edits on the bundles in app/. Usage in a script: from edits import R, M, both; R(old, new); M(old, new).
Each old text must occur exactly once, else nothing in that file is written."""
import atexit, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent / "app" / "out"
FILES = {"R": ROOT / "renderer/assets/index-BarETlm1.js", "M": ROOT / "main/index.js"}
_text, _bad = {}, []
def _edit(which, old, new, count=1):
    if which not in _text: _text[which] = FILES[which].read_bytes().decode("utf8")
    n = _text[which].count(old)
    if n != count: _bad.append(f"{which}: {n}x instead of {count}x: {old[:90]!r}"); return
    _text[which] = _text[which].replace(old, new)
def R(old, new, count=1): _edit("R", old, new, count)
def M(old, new, count=1): _edit("M", old, new, count)
def both(old, new): R(old, new); M(old, new)
@atexit.register
def _save():
    if _bad: print("NOTHING WRITTEN\n" + "\n".join(_bad)); return
    for k, t in _text.items(): FILES[k].write_bytes(t.encode("utf8"))
    print("written:", ", ".join(_text) or "nothing")
