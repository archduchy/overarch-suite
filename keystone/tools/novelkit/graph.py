"""The story web for the Graph view: nodes for every card, thread, secret, arc and chapter, and the edges between them.

Everything is built once from the replayed story at its last chapter. Each node and edge says from which chapter
it exists, so the page can show the web as of any chapter without asking Python again:
  - node `ch`: first chapter it exists (0 = from the start)
  - edge `ch`: first chapter the link exists; plus, when present,
      `iv`  [[from, to], ...] chapters it holds (to is exclusive, null = still holds): locations
      `chs` the sorted chapters it happened in, so its weight at chapter n = how many are <= n
      `vals` [[ch, text], ...] labels over time (relationship kind, thread opened/touched/closed)
Big books stay usable: chapters are grouped into chunk nodes past CHAPTER_NODES chapters, and only the MAX_CO
strongest co-appearance pairs are kept.
"""
from __future__ import annotations

import math
from collections import defaultdict

from .book import Book, as_list
from .model import Story

CHAPTER_NODES = 80   # more chapters than this: group them into chunk nodes
CHUNK = 25           # smallest chunk size (matches the chunk rollups)
MAX_CHUNKS = 48      # never more chunk nodes than this
MAX_CO = 600         # strongest co-appearance pairs kept
ARC_TOP = 6          # entities linked to each arc, by appearances inside it

GROUPS = {"character": "character", "place": "place"}  # other card types share the "thing" group


class _Graph:
    def __init__(self):
        self.nodes: list[dict] = []
        self.index: dict[str, int] = {}
        self.edges: dict[tuple, dict] = {}

    def node(self, key: str, label: str, group: str, ch: int, **extra) -> int:
        i = self.index.get(key)
        if i is None:
            i = self.index[key] = len(self.nodes)
            self.nodes.append({"id": key, "label": label, "group": group, "ch": ch, **extra})
        return i

    def edge(self, s: int | None, t: int | None, k: str, ch: int, *, at: int | None = None,
             label: str | None = None) -> dict | None:
        if s is None or t is None or s == t:
            return None
        if k in ("rel", "co") and s > t:
            s, t = t, s
        e = self.edges.get((s, t, k))
        if e is None:
            e = self.edges[(s, t, k)] = {"s": s, "t": t, "k": k, "ch": ch}
        else:
            e["ch"] = min(e["ch"], ch)
        if at is not None:
            e.setdefault("chs", []).append(at)
        if label:
            e.setdefault("vals", []).append([ch, label])
        return e


def graph_data(book: Book, story: Story, chapter_numbers: list[int] | None = None) -> dict:
    g = _Graph()
    chapters = sorted(set(story.chapters) | set(chapter_numbers if chapter_numbers is not None
                                                 else book.chapter_numbers()))
    last = chapters[-1] if chapters else 0
    size = 1 if len(chapters) <= CHAPTER_NODES else max(CHUNK, math.ceil(last / MAX_CHUNKS))

    def ent(eid) -> int | None:
        e = story.entities.get(eid) if isinstance(eid, str) else None
        if e is None:
            return None
        return g.node("e:" + eid, e["name"], GROUPS.get(e["type"], "thing"), e["first"] or 0,
                      ref=eid, type=e["type"])

    def chap(n: int) -> int:
        if size == 1:
            ch = story.chapters.get(n, {})
            return g.node(f"c:{n}", f"Ch {n}", "chapter", n, ref=n, title=ch.get("title") or "")
        a = (n - 1) // size * size + 1
        b = min(a + size - 1, last)
        return g.node(f"c:{a}", f"Ch {a}–{b}", "chapter", a, ref=a, span=[a, b])

    for eid in story.entities:
        ent(eid)
    for n in chapters:
        chap(n)

    # relationships (both sides share one entry list, so walk each pair once)
    for eid, e in story.entities.items():
        for other, entries in e["relationships"].items():
            if other < eid and other in story.entities:
                continue
            for r in entries:
                g.edge(ent(eid), ent(other), "rel", r["ch"], label=str(r.get("value") or "related"))

    # where each entity is: one interval per stay
    for eid, e in story.entities.items():
        cur, start = e["initial"].get("location"), 0
        stays = []
        for h in e["history"]:
            if h["field"] == "location":
                stays.append((cur, start, h["ch"]))
                cur, start = h["new"], h["ch"]
        stays.append((cur, start, None))
        for place, a, b in stays:
            if isinstance(place, str) and place in story.entities and (b is None or b > a):
                ed = g.edge(ent(eid), ent(place), "loc", a)
                if ed is not None:
                    ed.setdefault("iv", []).append([a, b])

    # chapters: who is on the page, where it happens, who shares the page
    pairs: dict[tuple, list[int]] = defaultdict(list)
    for n in sorted(story.chapters):
        ch = story.chapters[n]
        here = [p for p in dict.fromkeys(ch.get("present", [])) if p in story.entities]
        for p in here:
            ed = g.edge(ent(p), chap(n), "appears", n, at=n)
            if ed is not None and ch.get("pov") == p:
                ed.setdefault("pov", []).append(n)
        if isinstance(ch.get("location"), str) and ch["location"] in story.entities:
            g.edge(chap(n), ent(ch["location"]), "loc", n, at=n)
        for i, a in enumerate(here):
            for b in here[i + 1:]:
                pairs[tuple(sorted((a, b)))].append(n)
    strongest = sorted(pairs.items(), key=lambda kv: (-len(kv[1]), kv[1][0], kv[0]))[:MAX_CO]
    for (a, b), chs in strongest:
        ed = g.edge(ent(a), ent(b), "co", chs[0])
        if ed is not None:
            ed["chs"] = list(chs)

    # threads
    for tid, t in story.threads.items():
        ti = g.node("t:" + tid, t["title"], "thread", t["planted"], ref=tid)
        for a in t["about"]:
            g.edge(ti, ent(a), "thread", t["planted"])
        g.edge(ti, chap(t["planted"]), "thread", t["planted"], at=t["planted"], label="opened")
        for x in t["touches"]:
            g.edge(ti, chap(x["ch"]), "thread", x["ch"], at=x["ch"], label="touched")
        for c in t.get("closures") or []:
            g.edge(ti, chap(c["ch"]), "thread", c["ch"], at=c["ch"], label="closed (%s)" % c.get("outcome", ""))

    # secrets
    for sid, s in story.secrets.items():
        text = s["text"] if len(s["text"]) <= 60 else s["text"][:57] + "..."
        si = g.node("s:" + sid, text, "secret", s["created"], ref=sid)
        for who, since in s["known_by"].items():
            g.edge(si, ent(who), "secret", since, label="knows")
        for a in s["about"]:
            g.edge(si, ent(a), "secret", s["created"], label="about")

    # arcs: their chapters, their planned cast and who carries them
    for arc in book.outline()["arcs"]:
        a, b = arc["chapters"]
        ai = g.node("a:" + arc["id"], str(arc.get("title") or arc["id"]), "arc", a, ref=arc["id"])
        for n in chapters:
            if a <= n <= b:
                g.edge(ai, chap(n), "arc", a, at=n)
        for eid in as_list(arc.get("cast")):
            g.edge(ai, ent(eid), "arc", a, label="cast")
        counts = []
        for eid, e in story.entities.items():
            inside = [n for n in e["appearances"] if a <= n <= b]
            if inside:
                counts.append((-len(inside), inside[0], eid))
        for _, first, eid in sorted(counts)[:ARC_TOP]:
            g.edge(ai, ent(eid), "arc", first)

    edges = []
    for e in g.edges.values():
        if "chs" in e:
            e["chs"] = sorted(set(e["chs"]))
        if "vals" in e:
            e["vals"] = sorted({(c, v) for c, v in e["vals"]}, key=lambda x: (x[0], x[1]))
            e["vals"] = [list(x) for x in e["vals"]]
        if "pov" in e:
            e["pov"] = sorted(set(e["pov"]))
        edges.append(e)
    return {"nodes": g.nodes, "edges": edges, "chunk": size}
