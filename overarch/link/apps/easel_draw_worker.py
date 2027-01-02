"The child process of Easel's drawing tools:"
import json
import os
import sys
import time
from datetime import datetime
from math import isqrt

sys.dont_write_bytecode = True
if sys.argv[1:] and sys.argv[1] not in sys.path:
    sys.path.append(sys.argv[1])
import numpy as np  # noqa: E402

MOST, AREA, QUIET, LIST = 65_536, 8192, 10, 256      # pixels a call, pixels read at once, seconds, colours shown
BUSY = "The owner is drawing in it. Make a copy or wait."


class Bad(Exception):
    pass


def many(n, one, more=None):
    return f"{n:,} {one if n == 1 else more or one + 's'}"


def when(t):
    d = datetime.fromtimestamp(t)
    return f"{d:%Y-%m-%d} {d.hour % 12 or 12}:{d:%M} {'AM' if d.hour < 12 else 'PM'}"


def hexed(c):
    return "#" + "".join(f"{v:02x}" for v in (c if c[3] < 255 else c[:3]))


def rgba(s):
    c = [int(s[k:k + 2], 16) for k in range(1, len(s), 2)]
    return c if len(c) == 4 else [*c, 255]


def place(v, count, what):
    """A position from 1 as one from 0."""
    if not 1 <= v <= count:
        raise Bad(f"There is no {what} {v}: this drawing has {many(count, what)}.")
    return v - 1


def listed(numbers):
    """Colour numbers with spaces between, two from 1,000 on: the link's look for secrets takes a row of groups of four, one space apart, for one."""
    return ("  " if max(numbers, default=0) > 999 else " ").join(map(str, numbers))


def each(a, takes, do):
    """Runs the entries of `do` in their order. takes: {op: (fields it needs, fields it may have)}."""
    said = []
    for n, x in enumerate(a["do"], 1):
        needs, may = takes[x["op"]]
        try:
            if gone := [k for k in needs if k not in x]:
                raise Bad(f"“{x['op']}” needs {' and '.join(gone)}.")
            if odd := [k for k in x if k not in (*needs, *may, "op")]:
                raise Bad(f"“{x['op']}” takes no {' and no '.join(odd)}.")
            said.append(do(x))
        except Bad as e:
            raise Bad(f"do, entry {n}: {e} Nothing was changed.") from None
    return said


# ---- finding and saving --------------------------------------------------------------------------------------------------
class Desk:
    def __init__(self, folder):
        from easeldraw import doc, exports, store
        self.doc, self.exports, self.root = doc, exports, folder
        self.store = store.Store(folder)

    def find(self, v):
        """The card of the drawing with this id or name."""
        every = self.store.list()
        hit = [x for x in every if x.get("id") == v] or [x for x in every if x["name"].casefold() == v.strip().casefold()]
        if not hit:
            near = ", ".join(f"“{x['name']}”" for x in every[:8])
            raise Bad(f"Easel has no drawing “{v}”. " + (f"The newest are: {near}." if near else "There are no drawings yet."))
        if len(hit) > 1:
            raise Bad(f"{many(len(hit), 'drawing')} go by “{v}”: {', '.join(x['path'] for x in hit[:4])}. Take the id, or let the owner rename one.")
        if "broken" in hit[0]:
            raise Bad(f"“{hit[0]['name']}” can't be opened: {hit[0]['broken']}")
        return hit[0]

    def read(self, v):
        x = self.find(v)
        return x, self.doc.read(x["path"])

    def busy(self, x, d, now):
        'Details left out.'
        if any(u["id"] == d.id for u in self.store.unsaved()):
            return f"{BUSY} It has changes that are not saved yet."
        kept = self.store.own / "unsaved" / d.id / "state.json"       # there while the drawing is open in Easel, also when all is saved
        note = d.extra.get("claude")
        ours = isinstance(note, dict) and note.get("at") == d.saved_at
        last = max(kept.stat().st_mtime if kept.is_file() else 0, 0 if ours else x["mtime"])
        return f"{BUSY} It was changed a moment ago." if abs(now - last) < QUIET else ""

    def keep(self, d, path, did, now, new=False):
        """replace: the file before is then always kept as an earlier version, whatever is in it."""
        self.store.clock = lambda: now
        d.extra["claude"] = {"at": datetime.fromtimestamp(now).astimezone().isoformat(timespec="seconds"), "did": did[:80]}
        return self.store.save(d, path, replace=not new)

    def change(self, a, edit):
        """edit(drawing) -> (what was done, in a few words for the undo list; the same for the answer)."""
        with self.store.lock():
            x, d = self.read(a["drawing"])
            now = time.time()
            if why := self.busy(x, d, now):
                raise Bad(why)
            if d.damaged:
                raise Bad(f"{many(len(d.damaged), 'picture')} in “{x['name']}” are damaged. The owner has to open it in Easel first.")
            before = self.doc.read(x["path"])
            did, text = edit(d)
            if self.doc.same(before, d):
                return {"text": f"“{x['name']}” was like that already, so nothing was written.", "data": {"id": d.id, "changed": False}}
            self.keep(d, x["path"], did, now)
        return {"text": f"“{x['name']}”: {text} The version before is kept.", "data": {"id": d.id, "changed": True}}

    def animation(self, a):
        return self.exports.copy_of(self.store, self.root, a["animation"], a.get("round"), name=a.get("name"))

    # ---- draw_new ----
    def new(self, a):
        doc, src = self.doc, a.get("copy_of")
        empty = [k for k in ("width", "height", "frames", "colours", "colours_of") if k in a]
        if src is not None:
            if empty:
                raise Bad(f"A copy brings its own size, frames and colours, so {' and '.join(empty)} can't be given with copy_of.")
            if ("drawing" in src) == ("animation" in src) or "drawing" in src and len(src) > 1:
                raise Bad("copy_of takes either drawing, or animation with round and name.")
            if "drawing" in src:
                x, d = self.read(src["drawing"])
                d.id, was = doc.new_id(), f"a copy of “{x['name']}”" + (" as it was last saved" if x["unsaved"] else "")
                if d.damaged:
                    was += f" ({many(len(d.damaged), 'picture')} in it are damaged and partly empty)"
            else:
                d = self.animation(src)
                was = "a copy of output/" + "/".join(filter(None, (src["animation"], src.get("round"))))
        else:
            if "width" not in a or "height" not in a:
                raise Bad("An empty drawing needs width and height.")
            if "colours" in a and "colours_of" in a:
                raise Bad("Give colours or colours_of, not both.")
            if "colours_of" in a:
                like = self.animation(a["colours_of"])
                colours = [like.colours[n] for n in like.palette if n]
            else:
                colours = [rgba(c) for c in dict.fromkeys(c.lower() for c in a.get("colours", []))]
                colours = list({tuple(c): c for c in colours}.values())
                if any(not c[3] for c in colours):
                    raise Bad("Number 0 is transparent in every drawing, so a colour needs some alpha.")
            d, was = doc.new_drawing(a["width"], a["height"], colours, a.get("frames", 1)), "empty"
        with self.store.lock():
            name = self.store.free_name(a["name"], 0)
            self.keep(d, self.store.path_for(name), "New drawing", time.time(), new=True)
        return {"text": f"“{name}” is made, {was}. Its id: {d.id}." + "".join(f" {n}" for n in d.notes), "data": {"id": d.id, "name": name}}

    # ---- draw_open ----
    def open(self, a):
        if "drawing" not in a:
            if "pixels" in a:
                raise Bad("pixels needs the drawing as well.")
            every = [x for x in self.store.list() if a.get("find", "").casefold() in x["name"].casefold()]
            rows = [f"“{x['name']}”: {x['broken']}" if "broken" in x else
                    f"“{x['name']}”, {x['w']} x {x['h']}, {many(x['frames'], 'frame')}, {many(x['layers'], 'layer')}, {when(x['mtime'])}{', has changes that are not saved yet' if x['unsaved'] else ''}, id {x['id']}"
                    for x in every[:a.get("limit", 40)]]
            left = len(every) - len(rows)
            return {"text": "\n".join([f"{many(len(every), 'drawing')}{', newest first' * (len(every) > 1)}.", *rows] + [f"{left} more: raise limit, or look for a name."] * (left > 0)),
                    "data": {"drawings": [{k: x[k] for k in ("id", "name", "w", "h", "frames", "layers", "unsaved", "broken") if k in x} for x in every[:len(rows)]]}}
        if odd := [k for k in ("find", "limit") if k in a]:
            raise Bad(f"{' and '.join(odd)} belongs to the list, without drawing.")
        x, d = self.read(a["drawing"])
        ms = [f["ms"] for f in d.frames]
        used = self.used(d)
        show = [n for n in d.palette if n]
        also = sorted(used - set(show) - {0})
        out = [self.line(x, d)]
        if why := self.busy(x, d, time.time()):
            out.append(f"{why} Changes are refused for now, and what you see here is the last saved state.")
        out.append("Layers, the lowest first: " + ", ".join(f"{k} “{la['name']}”" + "".join(f" ({w})" for w, on in (("hidden", not la["show"]), ("locked", la["lock"]), ("transparent pixels locked", la["lockAlpha"])) if on)
                                                           for k, la in enumerate(d.layers, 1)))
        out.append("Frames in ms: " + (f"{len(ms)} times {ms[0]}" if len(set(ms)) == 1 else " ".join(map(str, ms))))
        if d.tags:
            out.append("Tags: " + ", ".join(f"“{t['name']}” {t['from'] + 1} to {t['to'] + 1}, {t['play']}" for t in d.tags))
        out.append("Palette: 0 transparent" + self.colours(d, show))
        if also:
            out.append("Also used: " + self.colours(d, also)[2:])
        if d.ramps:
            out.append("Ramps: " + "; ".join(map(listed, d.ramps)))
        if d.copied_from:
            out.append("Copied from output/" + "/".join(filter(None, (d.copied_from["folder"], d.copied_from["round"]))))
        if soft := self.doc.half_transparent(d):
            out.append(f"{many(soft, 'pixel')} half transparent: Review takes none.")
        out += d.notes
        if d.damaged:
            out.append("Damaged and partly empty: " + ", ".join(f"“{x['layer']}” frame {x['frame']}" for x in d.damaged[:20]))
        data = {"id": d.id, "name": x["name"], "path": x["path"], "w": d.w, "h": d.h, "colours": len(d.colours), "durations": ms}
        if "pixels" in a:
            out += self.area(d, a["pixels"])
        return {"text": "\n".join(out), "data": data}

    @staticmethod
    def used(d):
        """The numbers that some pixel has."""
        return set(np.flatnonzero(np.bincount(d.tiles.ravel(), minlength=1)).tolist()) if len(d.tiles) else set()

    @staticmethod
    def colours(d, numbers):
        return "".join(f", {n} {hexed(d.colours[n])}" for n in numbers[:LIST]) + (f" and {len(numbers) - LIST} more" if len(numbers) > LIST else "")

    @staticmethod
    def line(x, d):
        return f"“{x['name']}”, {d.w} x {d.h}, {many(len(d.layers), 'layer')}, {many(len(d.frames), 'frame')}, {many(len(d.colours) - 1, 'colour')}, saved {when(x['mtime'])}, id {d.id}"

    def area(self, d, p):
        k, f = place(p["layer"], len(d.layers), "layer"), place(p["frame"], len(d.frames), "frame")
        x, y = p.get("x", 0), p.get("y", 0)
        if x >= d.w or y >= d.h:
            raise Bad(f"{x}, {y} is outside: the drawing is {d.w} x {d.h}.")
        w, h = min(p.get("width", d.w), d.w - x), min(p.get("height", d.h), d.h - y)
        if w * h > AREA:
            raise Bad(f"{w} x {h} is {w * h:,} pixels. Take an area of at most {AREA:,} with x, y, width and height.")
        rows = [listed(r) for r in self.doc.cel(d, k, f)[y:y + h, x:x + w].tolist()]
        return [f"Layer {k + 1}, frame {f + 1}, from {x}, {y}, {w} x {h}, a line for each row:", *rows]

    def stands(self, a):
        x, d = self.read(a["drawing"])
        n = len(self.store.copies(d.id))
        return {"text": f"{self.line(x, d)}, {many(n, 'earlier version')}."}

    # ---- draw_pixels ----
    def colour(self, d, s):
        'Details left out.'
        if s[0] != "#":
            if int(s) >= len(d.colours):
                raise Bad(f"There is no colour {s}: the numbers go to {len(d.colours) - 1}. A new one is given as #rrggbb.")
            return int(s)
        c = rgba(s)
        if not c[3]:
            return 0
        if c not in d.colours:
            if len(d.colours) >= self.doc.MAX_COLOURS:
                raise Bad(f"A drawing holds {self.doc.MAX_COLOURS:,} colours.")
            d.colours.append(c)
        return d.colours.index(c)

    def pixels(self, a):
        takes = {"pixels": (("at", "colour"), ()), "rows": (("x", "y", "rows"), ()), "line": (("from", "to", "colour"), ()),
                 "rect": (("from", "to"), ("colour", "inside")), "ellipse": (("from", "to"), ("colour", "inside")), "fill": (("at", "colour"), ())}

        def edit(d):
            k, f = place(a["layer"], len(d.layers), "layer"), place(a["frame"], len(d.frames), "frame")
            la = d.layers[k]
            if la["lock"]:
                raise Bad(f"Layer {k + 1}, “{la['name']}”, is locked. Take another layer, or ask the owner.")
            now = self.doc.cel(d, k, f).astype(np.int64)
            put = Put(now, la["lockAlpha"])
            each(a, takes, lambda x: put.do(x, lambda s: self.colour(d, s)))
            self.doc.set_cels(d, [(k, f, now)])
            words = {"rect": "rectangle"}
            kinds = list(dict.fromkeys(words.get(x["op"], x["op"]) for x in a["do"]))
            return (", ".join(kinds).capitalize() if len(kinds) < 4 else "Pixels"), f"{many(put.count, 'pixel')} put on layer {k + 1}, frame {f + 1}."
        return self.change(a, edit)

    # ---- draw_palette ----
    def palette(self, a):
        takes = {"add": (("colours",), ()), "change": (("number", "colour"), ()), "order": (("numbers",), ()), "replace": (("from", "to"), ("frames",)), "ramp": (("numbers",), ("steps",))}

        def number(d, n):
            if n >= len(d.colours):
                raise Bad(f"There is no colour {n}: the numbers go to {len(d.colours) - 1}.")
            return n

        def known(d, numbers):
            if len(set(numbers)) != len(numbers):
                raise Bad("A number stands there twice.")
            return [number(d, n) for n in numbers]

        def into(d, n):
            if n not in d.palette:
                d.palette.append(n)
            return n

        def one(d, x):
            if x["op"] == "add":
                new = [self.colour(d, c) for c in x["colours"]]
                if 0 in new:
                    raise Bad("Number 0 is transparent in every drawing, so a colour needs some alpha.")
                return "Add colours", "in the palette: " + ", ".join(f"{into(d, n)} {hexed(d.colours[n])}" for n in dict.fromkeys(new))
            if x["op"] == "change":
                n, c = number(d, x["number"]), rgba(x["colour"])
                if not c[3]:
                    raise Bad("A colour can't become fully transparent. Replace it by 0 instead.")
                was, d.colours[n] = hexed(d.colours[n]), c
                return "Change a colour", f"{n} is {hexed(c)} now and was {was}"
            if x["op"] == "order":
                new = known(d, x["numbers"])
                if set(new) != set(d.palette) - {0}:
                    raise Bad(f"The palette has the numbers {listed([n for n in d.palette if n])}. Each of them has to be in the new order, and no other.")
                d.palette = [0, *new]
                return "Order the palette", "the palette has its new order"
            if x["op"] == "replace":
                if x["from"][0] == "#" and rgba(x["from"])[3] and rgba(x["from"]) not in d.colours:
                    raise Bad(f"This drawing has no colour {x['from']}.")
                a_, b = self.colour(d, x["from"]), self.colour(d, x["to"])
                if not a_:
                    raise Bad("Transparent can't be replaced. Use draw_pixels with fill.")
                frames = [place(f, len(d.frames), "frame") for f in x.get("frames", range(1, len(d.frames) + 1))]
                new, count, left = [], 0, [k for k, la in enumerate(d.layers) if la["lock"] or not b and la["lockAlpha"]]
                for k in range(len(d.layers)):
                    for f in frames if k not in left else ():
                        cel = self.doc.cel(d, k, f)
                        hit = cel == a_
                        if a_ != b and hit.any():
                            count += int(hit.sum())
                            cel[hit] = b
                            new.append((k, f, cel))
                self.doc.set_cels(d, new)
                return "Replace a colour", f"{a_} became {b} in {many(count, 'pixel')}" + (f", without the locked layer{'s' * (len(left) > 1)} {' and '.join(str(k + 1) for k in left)}" if left else "")
            ends, all_ = known(d, x["numbers"]), []
            for p, q in zip(ends, ends[1:]):
                n, (c, e) = x.get("steps", 0), (d.colours[p], d.colours[q])
                mid = [[(2 * c[k] * (n + 1) + 2 * (e[k] - c[k]) * (i + 1) + n + 1) // (2 * (n + 1)) for k in range(3)] + [255] for i in range(n)]
                all_ += [p, *(into(d, self.colour(d, hexed(m))) for m in mid)]
            ramp = sorted(dict.fromkeys([*all_, ends[-1]]), key=lambda n: np.dot(d.colours[n][:3], (299, 587, 114)))
            if not 2 <= len(ramp) <= self.doc.MAX_RAMP or len(d.ramps) >= self.doc.MAX_RAMPS:
                raise Bad(f"A ramp has 2 to {self.doc.MAX_RAMP} different colours, and a drawing {self.doc.MAX_RAMPS} ramps.")
            if ramp not in d.ramps:
                d.ramps.append(ramp)
            return "Make a ramp", "a ramp from dark to bright: " + listed(ramp)

        def edit(d):
            said = each(a, takes, lambda x: one(d, x))
            return said[0][0] if len({s[0] for s in said}) == 1 else "Change the colours", "; ".join(s[1] for s in said) + "."
        return self.change(a, edit)

    # ---- draw_frames ----
    def frames(self, a):
        takes = {"add": (("after",), ("copy",)), "duplicate": (("frames",), ()), "remove": (("frames",), ()), "move": (("frames", "before"), ()), "duration": ((), ("ms", "per_second", "frames")),
                 "tag": (("name",), ("from", "to", "play", "colour")), "untag": (("name",), ()), "layer_add": ((), ("name", "above")), "layer_duplicate": (("layer",), ()),
                 "layer_remove": (("layer",), ()), "layer_move": (("layer", "to"), ()), "layer_set": (("layer",), ("name", "show"))}

        def edit(d):
            said = each(a, takes, lambda x: Row(self.doc, d).do(x))
            return said[0][0] if len({s[0] for s in said}) == 1 else "Change frames and layers", "; ".join(s[1] for s in said) + "."
        return self.change(a, edit)

    # ---- draw_export ----
    def export(self, a, staging):
        x, d = self.read(a["drawing"])
        kind, more = a["kind"], {k: a[k] for k in ("scale", "tag", "layout", "columns", "trim", "padding") if k in a}
        for k, kinds in (("frame", ("png",)), ("tag", ("frames", "sheet", "gif", "webp")), ("layout", ("sheet",)), ("columns", ("sheet",))):
            if k in a and kind not in kinds:
                raise Bad(f"“{kind}” takes no {k}.")
        if "tag" in a and not any(t["name"] == a["tag"] for t in d.tags):
            raise Bad(f"There is no tag “{a['tag']}”. " + (f"There are: {', '.join(t['name'] for t in d.tags)}." if d.tags else "This drawing has none."))
        if "layer" in a:
            more["layer"] = place(a["layer"], len(d.layers), "layer")
        if kind == "png":
            more["frame"] = place(a.get("frame", 1), len(d.frames), "frame")
        made = self.exports.export(self.store, d, kind, os.path.join(staging, "x" + {"gif": ".gif", "webp": ".webp"}.get(kind, ".png")), **more)
        late = " The owner has changes in it that are not saved yet; they are not in this." if x["unsaved"] else ""
        return {"text": f"“{x['name']}” exported as {kind}: {many(len(made), 'file')}.{late}", "data": {"id": d.id, "name": x["name"]},
                "files": [{"staged": str(p), "end": os.path.basename(p)[1:]} for p in made]}

    def review(self, a):
        with self.store.lock():
            x, d = self.read(a["drawing"])
            if why := self.busy(x, d, time.time()):
                raise Bad(why)
            if d.damaged:
                raise Bad(f"{many(len(d.damaged), 'picture')} in “{x['name']}” are damaged. The owner has to open it in Easel first.")
            r = self.exports.send_to_review(self.store, d, x["name"])
        return {"text": f"“{x['name']}” is among the animations to judge, in output/{r['folder']}. " + (f"The round before is in {r['before']} now. " if r["before"] else "") + "Nothing is approved by this; the owner judges it.",
                "data": {"id": d.id, **r}}

    def sent(self, a):
        """What lies in the folder in output/ now, and whose it is."""
        at = self.store.root / "output" / a["folder"]
        mine = self.store.sent().get(a["folder"]) == a["drawing"]
        now, rounds = [p for p in at.iterdir() if p.is_file() and p.name != "made-by.json"], [p for p in at.iterdir() if p.is_dir() and p.name.startswith("prev")]
        return {"text": f"output/{a['folder']} {'belongs to this drawing' if mine else 'is not in the list of this drawing'} and holds {many(len(now), 'file')} in the current round, with {many(len(rounds), 'earlier round')}."}


# ---- pixels --------------------------------------------------------------------------------------------------------------
def line_points(x0, y0, x1, y1):
    """The pixels of a straight line, the same ones as linePoints() in Easel's page/strokes.js."""
    dx, dy, sx, sy = abs(x1 - x0), abs(y1 - y0), np.sign(x1 - x0), np.sign(y1 - y0)
    n = max(dx, dy)
    i = np.arange(n + 1)
    return x0 + sx * ((2 * i * dx + n) // max(1, 2 * n)), y0 + sy * ((2 * i * dy + n) // max(1, 2 * n))


def ellipse_rows(w, h):
    """How many pixels each row of an ellipse leaves free at either side, as ellipseRows() in page/strokes.js."""
    out = []
    for j in range(h):
        y, x, most = 2 * j - h + 1, w - 1, w * w * h * h - 2 * w * h
        if abs(y) > 1:
            x = min(x, isqrt(max(0, most - y * y * w * w)) // h + 2)            # a little too far out; from there inwards
            x -= (w - 1 - x) % 2
            while x > 1 and x * x * h * h + y * y * w * w > most:
                x -= 2
        out.append((w - 1 - x) // 2)
    return out


class Put:
    """Draws into the numbers of one cel and counts."""

    def __init__(self, now, keep_clear):
        self.now, self.keep_clear, self.count = now, keep_clear, 0
        self.h, self.w = now.shape

    def more(self, n):
        self.count += n
        if self.count > MOST:
            raise Bad(f"One call draws up to {MOST:,} pixels. Split it.")

    def do(self, x, colour):
        was = self.now.copy()
        getattr(self, x["op"])(x, colour)
        if self.keep_clear:
            stays = (was == 0) | (self.now == 0)
            self.now[stays] = was[stays]

    def dots(self, xs, ys, n):
        xs, ys = np.asarray(xs), np.asarray(ys)
        self.more(len(xs))
        ok = (xs >= 0) & (ys >= 0) & (xs < self.w) & (ys < self.h)
        self.now[ys[ok], xs[ok]] = n

    def span(self, y, x0, x1, n):
        if x1 >= x0:
            self.more(x1 - x0 + 1)
            if 0 <= y < self.h:
                self.now[y, max(0, x0):max(0, x1 + 1)] = n

    def inside(self, x, y):
        if not (0 <= x < self.w and 0 <= y < self.h):
            raise Bad(f"{x}, {y} is outside: the drawing is {self.w} x {self.h}, counted from 0.")

    def pixels(self, x, colour):
        for p in x["at"]:
            self.inside(*p)
        self.dots(*zip(*x["at"]), colour(x["colour"]))

    def rows(self, x, colour):
        for j, r in enumerate(x["rows"]):
            cells = r.split()
            if not cells:
                continue
            self.inside(x["x"] + len(cells) - 1, x["y"] + j)
            if odd := next((c for c in cells if c != "." and not (c.isascii() and c.isdecimal() and len(c) < 6)), None):
                raise Bad(f"Row {j + 1} has “{odd[:20]}” in it. A row is made of colour numbers and dots, with spaces between.")
            on = [i for i, c in enumerate(cells) if c != "."]
            for c in {cells[i] for i in on}:
                colour(c)
            self.more(len(on))
            self.now[x["y"] + j, [x["x"] + i for i in on]] = [int(cells[i]) for i in on]

    def line(self, x, colour):
        self.dots(*line_points(*x["from"], *x["to"]), colour(x["colour"]))

    def rect(self, x, colour):
        self.shape(x, colour, lambda w, h: [0] * h)

    def ellipse(self, x, colour):
        self.shape(x, colour, ellipse_rows)

    def shape(self, x, colour, rows):
        if "colour" not in x and "inside" not in x:
            raise Bad(f"“{x['op']}” needs colour for the outline, inside, or both.")
        (x0, y0), (x1, y1) = x["from"], x["to"]
        x0, x1, y0, y1 = min(x0, x1), max(x0, x1), min(y0, y1), max(y0, y1)
        h = y1 - y0 + 1
        free = rows(x1 - x0 + 1, h)
        edge = colour(x["colour"]) if "colour" in x else None
        inner = colour(x["inside"]) if "inside" in x else None
        for j, f in enumerate(free):
            y, a, b = y0 + j, x0 + f, x1 - f
            out = j - 1 if j < h / 2 else j + 1                       # the row further out: where it is narrower, the edge shows
            e = max(f, free[out] - 1) - f if 0 <= out < h else b - a
            if edge is None:
                e = -1                                                # no outline: the inside reaches to the edge
            elif 2 * e + 2 > b - a:
                self.span(y, a, b, edge)
                continue
            else:
                self.span(y, a, a + e, edge)
                self.span(y, b - e, b, edge)
            if inner is not None:
                self.span(y, a + e + 1, b - e - 1, inner)

    def fill(self, x, colour):
        n = colour(x["colour"])
        for px, py in x["at"]:
            self.inside(px, py)
            old = self.now[py, px]
            if old == n:
                continue
            free = (self.now == old).tolist()
            todo, xs, ys = [(px, py)], [], []
            free[py][px] = False
            while todo:
                i, j = todo.pop()
                xs.append(i)
                ys.append(j)
                if len(xs) > MOST:
                    self.more(len(xs))
                for p, q in ((i + 1, j), (i - 1, j), (i, j + 1), (i, j - 1)):
                    if 0 <= p < self.w and 0 <= q < self.h and free[q][p]:
                        free[q][p] = False
                        todo.append((p, q))
            self.dots(xs, ys, n)


# ---- frames, layers, tags ------------------------------------------------------------------------------------------------
class Row:
    """One change to the frames, layers and tags of a drawing, by the rules of Easel's page/model.js."""

    def __init__(self, doc, d):
        self.doc, self.d = doc, d

    def do(self, x):
        return getattr(self, x["op"])(x)

    def chosen(self, x):
        return sorted({place(f, len(self.d.frames), "frame") for f in x["frames"]})

    def text(self, v, what):
        v = " ".join(v.split())
        if not v:
            raise Bad(f"{what} needs a name.")
        return self.doc.text(v, what)

    @staticmethod
    def next_id(every, letter):
        return f"{letter}{1 + max((int(x['id'][1:]) for x in every if x['id'][:1].isalpha() and x['id'][1:].isascii() and x['id'][1:].isdecimal()), default=0)}"

    def put_in(self, to, src):
        """New frames at position to; src: the frame each is a copy of, or None."""
        d, doc = self.d, self.doc
        if len(d.frames) + len(src) > doc.MAX_FRAMES:
            raise Bad(f"A drawing holds up to {doc.MAX_FRAMES} frames.")
        pattern, was = all(f["ms"] in (80, 90) for f in d.frames), list(d.frames)
        for k, s in enumerate(src):
            like = was[max(0, to - 1) if s is None else s]
            new = {**(like if s is not None else {}), "id": self.next_id(d.frames, "f"), "ms": doc.PATTERN[(to + k) % 3] if pattern else like["ms"]}
            d.frames.insert(to + k, new)
            for row in d.cels.values() if s is not None else ():
                if (cel := row.get(like["id"])) is not None:
                    row[new["id"]] = cel.copy()
        for t in d.tags:
            if to <= t["from"]:
                t["from"] += len(src)
            if to <= t["to"]:
                t["to"] += len(src)

    def add(self, x):
        n = len(self.d.frames)
        if x["after"] > n:
            raise Bad(f"There is no frame {x['after']}: this drawing has {many(n, 'frame')}.")
        if x.get("copy") and not x["after"]:
            raise Bad("There is no frame before the beginning to copy. Use duplicate and move.")
        self.put_in(x["after"], [x["after"] - 1 if x.get("copy") else None])
        return "New frame", f"frame {x['after'] + 1} is new"

    def duplicate(self, x):
        c = self.chosen(x)
        self.put_in(c[-1] + 1, c)
        return "Duplicate frames", f"{many(len(c), 'copy', 'copies')} from frame {c[-1] + 2} on"

    def remove(self, x):
        d, out = self.d, set(self.chosen(x))
        left = [k for k in range(len(d.frames)) if k not in out]
        if not left:
            raise Bad("A drawing needs at least one frame.")
        tags = []
        for t in d.tags:
            if mine := [n for n, k in enumerate(left) if t["from"] <= k <= t["to"]]:
                tags.append({**t, "from": mine[0], "to": mine[-1]})
        for k in out:
            for row in d.cels.values():
                row.pop(d.frames[k]["id"], None)
        d.tags, d.frames = tags, [d.frames[k] for k in left]
        return "Remove frames", f"{many(len(out), 'frame')} taken out"

    def move(self, x):
        d, mine = self.d, self.chosen(x)
        to = x["before"] - 1
        if to > len(d.frames):
            raise Bad(f"before is at most {len(d.frames) + 1}, which is the end.")
        rest = [k for k in range(len(d.frames)) if k not in mine]
        new = [k for k in rest if k < to] + mine + [k for k in rest if k >= to]
        at = {k: n for n, k in enumerate(new)}
        tags = []
        for t in d.tags:
            every = range(t["from"], t["to"] + 1)
            places = [at[k] for k in every if k not in mine] or [at[k] for k in every]
            a, b = min(places), max(places)
            while a and new[a - 1] in every:
                a -= 1
            while b + 1 < len(new) and new[b + 1] in every:
                b += 1
            tags.append({**t, "from": a, "to": b})
        self.tagged(tags)
        d.frames = [d.frames[k] for k in new]
        return "Move frames", f"{many(len(mine), 'frame')} moved"

    def duration(self, x):
        if ("ms" in x) == ("per_second" in x):
            raise Bad("“duration” needs either ms or per_second.")
        mine = self.chosen(x) if "frames" in x else list(range(len(self.d.frames)))
        if "ms" in x and x["ms"] % 10:
            raise Bad("Durations go in steps of 10 ms.")
        for k, f in enumerate(mine):
            fps = x.get("per_second")
            self.d.frames[f]["ms"] = x["ms"] if fps is None else max(10, ((k + 1) * 100 // fps - k * 100 // fps) * 10)
        return "Duration", f"{many(len(mine), 'frame')} with a new duration"

    def tagged(self, tags):
        tags.sort(key=lambda t: t["from"])
        for t, u in zip(tags, tags[1:]):
            if u["from"] <= t["to"]:
                raise Bad(f"The tags “{t['name']}” and “{u['name']}” would overlap.")
        self.d.tags = tags

    def named(self, name):
        hit = [k for k, t in enumerate(self.d.tags) if t["name"] == name]
        if len(hit) > 1:
            raise Bad(f"{len(hit)} tags are called “{name}”. The owner has to rename one.")
        return hit[0] if hit else None

    def tag(self, x):
        name = self.text(x["name"], "A tag")
        k, n = self.named(name), len(self.d.frames)
        if k is None and ("from" not in x or "to" not in x):
            raise Bad(f"There is no tag “{name}” yet, and a new one needs from and to.")
        old = {"colour": 0, "play": "forward"} if k is None else self.d.tags[k]
        new = {**old, "name": name, **{q: x[q] for q in ("play", "colour") if q in x}, **{q: place(x[q], n, "frame") for q in ("from", "to") if q in x}}
        if new["to"] < new["from"]:
            raise Bad("A tag ends before it begins.")
        self.tagged([t for i, t in enumerate(self.d.tags) if i != k] + [new])
        return "Tag", f"“{name}” is frame {new['from'] + 1} to {new['to'] + 1}, {new['play']}"

    def untag(self, x):
        k = self.named(x["name"])
        if k is None:
            raise Bad(f"There is no tag “{x['name']}”.")
        del self.d.tags[k]
        return "Remove a tag", f"the tag “{x['name']}” is gone, its frames stay"

    def new_layer(self, at, name, like=None):
        d = self.d
        if len(d.layers) >= self.doc.MAX_LAYERS:
            raise Bad(f"A drawing holds up to {self.doc.MAX_LAYERS} layers.")
        i = self.next_id(d.layers, "l")
        d.layers.insert(at, {**(like or {"show": True, "lock": False, "lockAlpha": False}), "id": i, "name": self.text(name or f"Layer {i[1:]}", "A layer")})
        if like:
            d.cels[i] = {f: c.copy() for f, c in d.cels.get(like["id"], {}).items()}
        return f"layer {at + 1}, “{d.layers[at]['name']}”, is new"

    def layer(self, x, free=False):
        k = place(x["layer"], len(self.d.layers), "layer")
        if free and self.d.layers[k]["lock"]:
            raise Bad(f"Layer {k + 1}, “{self.d.layers[k]['name']}”, is locked. Ask the owner.")
        return k

    def layer_add(self, x):
        n = len(self.d.layers)
        above = x.get("above", n)
        if above > n:
            raise Bad(f"There is no layer {above}: this drawing has {many(n, 'layer')}.")
        return "New layer", self.new_layer(above, x.get("name"))

    def layer_duplicate(self, x):
        k = self.layer(x)
        return "Duplicate a layer", self.new_layer(k + 1, f"{self.d.layers[k]['name'][:70]} copy", self.d.layers[k])

    def layer_remove(self, x):
        k = self.layer(x, True)
        if len(self.d.layers) < 2:
            raise Bad("A drawing needs at least one layer.")
        la = self.d.layers.pop(k)
        self.d.cels.pop(la["id"], None)
        return "Remove a layer", f"the layer “{la['name']}” is taken out"

    def layer_move(self, x):
        k, to = self.layer(x), place(x["to"], len(self.d.layers), "layer")
        self.d.layers.insert(to, self.d.layers.pop(k))
        return "Move a layer", f"“{self.d.layers[to]['name']}” is layer {to + 1} now"

    def layer_set(self, x):
        if "name" not in x and "show" not in x:
            raise Bad("“layer_set” needs name, show, or both.")
        la = self.d.layers[self.layer(x, True)]
        if "name" in x:
            la["name"] = self.text(x["name"], "A layer")
        if "show" in x:
            la["show"] = x["show"]
        return "Change a layer", f"“{la['name']}” is {'shown' if la['show'] else 'hidden'}"


# ---- the process ---------------------------------------------------------------------------------------------------------
def answer(req: dict) -> dict:
    code = os.path.join(req["easel"], "tools", "pipeline")
    if code not in sys.path:
        sys.path.append(code)                   # at the end: nothing in there may stand in for a module of Python
    desk = Desk(req["easel"])
    tools = {"new": desk.new, "open": desk.open, "pixels": desk.pixels, "palette": desk.palette, "frames": desk.frames, "stands": desk.stands, "review": desk.review, "sent": desk.sent,
             "export": lambda a: desk.export(a, req["staging"])}
    try:
        return tools[req["tool"]](req["args"])
    except Bad as e:
        return {"refused": str(e)}
    except desk.doc.Refused as e:
        return {"refused": e.message}
    except MemoryError:
        return {"refused": "That needs more memory than this PC has free right now."}


def plain(v):
    """numpy's numbers as plain ones."""
    return v.item() if hasattr(v, "item") else str(v)


if __name__ == "__main__":
    sys.stdout.buffer.write(json.dumps(answer(json.loads(sys.stdin.buffer.read().decode("utf-8"))), ensure_ascii=False, default=plain).encode("utf-8"))
