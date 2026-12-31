"""People, things, places and time (batch H2): the family and faction trees, the item and debt ledger, the travel check,
the story calendar with ages, and the power plan beside the power the chapters gave.

Everything is read from cards and fact files as of the slider's chapter `n`. Canon and prose are never written: what the
user fills in here goes to app/families.json, app/travel.json, app/calendar-story.json and app/power-plan.json.
Where a text can be read two ways these checks stay silent: a missed slip costs less than a wrong warning."""
from __future__ import annotations

import hashlib
import heapq
import math
import re
import time

from ..book import as_list
from ..model import READER, Story, is_number
from . import action, bad_note, log_unless_gone, loose_chapter, store
from .world import _kind, _story_at

_CURLY = str.maketrans({"‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-"})


# ---- shared ----------------------------------------------------------------------------------------------------------
def _plain(v) -> str:
    return " ".join(str(v).translate(_CURLY).split())


def _name(st: Story, eid) -> str:
    e = st.entities.get(eid) if isinstance(eid, str) else None
    return e["name"] if e else str(eid)


def _people(st: Story) -> list[dict]:
    return [e for e in st.entities.values() if e["type"] == "character" and e["id"] != READER]


def _seen(e: dict) -> bool:
    """On the page, talked about or changed by the story's chapter (a card alone is not shown yet)."""
    return e["first"] is not None or bool(e["history"] or e["facts"] or e["relationships"])


def _by_name(st: Story, kinds: set[str] | None = None) -> dict[str, str]:
    """{lowercase id, name or alias: id}; a name two entities share is left out."""
    out: dict[str, str | None] = {}
    for e in st.entities.values():
        if e["id"] == READER or (kinds and e["type"] not in kinds):
            continue
        for x in {str(e["id"]).lower(), *(_plain(y).lower() for y in (e["name"], *e["aliases"]) if y)}:
            out[x] = e["id"] if out.get(x, e["id"]) == e["id"] else None
    return {k: v for k, v in out.items() if v}


def _refs(v, names: dict[str, str]) -> list[str]:
    """The entity ids a field's value names: an id, a name, or a list of them."""
    out = []
    for x in (v if isinstance(v, (list, tuple)) else [v]):
        eid = names.get(_plain(x).lower()) if isinstance(x, str) else None
        if eid and eid not in out:
            out.append(eid)
    return out


def _load(book, name: str) -> dict:
    d = store.read(store.book_file(book, name), {})
    return d if isinstance(d, dict) else {}


def _save(book, name: str, fn) -> None:
    def change(cur):
        cur = dict(cur) if isinstance(cur, dict) else {}
        fn(cur)
        return cur
    store.update(store.book_file(book, name), change, {})


def _whole(v, what: str, lo: int, hi: int) -> int:
    if isinstance(v, bool) or v is None or (isinstance(v, float) and not v.is_integer()):
        raise ValueError(f"{what} must be a whole number")
    try:
        out = int(v)
    except (TypeError, ValueError, OverflowError):
        raise ValueError(f"{what} must be a whole number") from None
    if not lo <= out <= hi:
        raise ValueError(f"{what} must be between {lo} and {hi}")
    return out


def _short_text(v, what: str, cap: int = 60) -> str:
    if not isinstance(v, str):
        raise ValueError(f"{what} must be text")
    out = " ".join(v.split())
    if not out:
        raise ValueError(f"Write {what} first")
    if len(out) > cap:
        raise ValueError(f"{what} is too long (the limit is {cap} characters)")
    return out


# ---- 1 family and faction trees ----------------------------------------------------------------------------------------
# One place for the words. Each word: (kind of tie, how many rows above the other person the holder of this word stands).
KIN = {w: (kind, up) for kind, up, words in (
    ("parent", 1, "parent mother father mum mom mama mommy mummy dad papa daddy"),
    ("parent", -1, "child son daughter kid"),
    ("grandparent", 2, "grandparent grandmother grandfather grandma grandpa granny"),
    ("grandparent", -2, "grandchild grandson granddaughter"),
    ("uncle", 1, "uncle aunt auntie"), ("uncle", -1, "nephew niece"),
    ("sibling", 0, "sibling brother sister twin"), ("cousin", 0, "cousin"),
    ("spouse", 0, "spouse husband wife partner-in-marriage married widow widower divorced fiance fiancee betrothed"),
) for w in words.split()}
TIES = {w: (kind, up) for kind, up, words in (
    ("master", 1, "master teacher mentor shifu"),
    ("master", -1, "disciple apprentice student pupil"),
    ("leader", 1, "leader head chief captain commander founder patriarch matriarch ruler boss lord liege"),
    ("leader", -1, "member elder follower subordinate soldier vassal retainer servant recruit guard bodyguard deputy"),
) for w in words.split()}
KIN_EXTRA = r"(?:adopted|adoptive|foster|step|half|older|elder|younger|big|little|twin|eldest|oldest|youngest|only|late|" \
            r"estranged|long-lost|secret|biological|birth|true|real|blood|first|second|new|beloved)"
TIE_EXTRA = r"(?:sect|guild|clan|outer|inner|core|personal|direct|senior|junior|head|former|chief|grand|honou?rary|" \
            r"founding|loyal|secret|new|true|only|first|last|old|sworn)"
PLURAL = {"children": "child", "wives": "wife", "twins": "twin"}
KIN_FIELDS = {"father", "mother", "parent", "parents", "son", "daughter", "child", "children", "sons", "daughters", "wife",
              "husband", "spouse", "brother", "sister", "sibling", "siblings", "brothers", "sisters", "twin"}
FACTION_FIELDS = {"faction", "sect", "clan", "guild", "order", "school", "organization", "organisation", "army", "company",
                  "crew", "gang", "tribe"}
LEAD_FIELDS = {"leader", "head", "master", "founder", "ruler", "chief"}
UNDER_FIELDS = {"parent", "part_of", "under", "faction", "belongs_to"}
_ENDED = re.compile(r"\b(?:no longer|former(?:ly)?|once|ex)\b|\bex-|\bused to be\b")
_NOT = re.compile(r"\b(?:not|never|like|almost|as if|pretend(?:s|ing)?|fake|claims?|enem(?:y|ies)|rivals?|killed|killer)\b")
_CLAUSE = re.compile(r"[;,.()!?:]|\s-\s|\b(?:but|who|whom|until|then|yet|because|since|after|before|when|while|now that)\b")
_FILL = re.compile(r"^(?:(?:now|still|secretly|officially|openly|really|again|is|are|was|were|be|become|became|they|as|"
                   r"the|a|an|both|close|only|once|no longer|former|formerly|used to be)\s+)+")
_TAIL = re.compile(r"\s+(?:by blood|by marriage|by adoption|in name only|in name|again|once|now|at last|for life|"
                   r"in secret)$")
_POSS = re.compile(r"^(?:his|her|their)\s+")


def _singular(w: str) -> str:
    return PLURAL.get(w) or (w[:-1] if w.endswith("s") and len(w) > 3 and not w.endswith("ss") else w)


def _word(part: str, table: dict, extra: str) -> str | None:
    """The tie word of a short phrase ("the adopted son" -> "son"), or None when anything else stands in it."""
    part = re.sub(rf"^(?:the|a|an)\s+", "", part.strip())
    part = re.sub(r"^(?:step|half|foster)-?(?=[a-z]{3})", "", part)
    while True:
        cut = re.sub(rf"^{extra}[\s-]+(?=\S)", "", part)
        if cut == part:
            break
        part = re.sub(r"^(?:step|half|foster)-?(?=[a-z]{3})", "", cut)
    w = _singular(part)
    return w if w in table else None


def _clause(text: str, table: dict, extra: str) -> tuple[str, int, bool] | None:
    """(kind, how many rows a stands above b, clear) for one clause with @a and @b in place of the names."""
    text = _TAIL.sub("", _FILL.sub("", re.sub(r"\b(half|step|foster)-", r"\1", text.strip()))).strip()
    both = re.fullmatch(r"@([ab]) and @([ab])(?: are)? (.+)", text)
    if both:
        text = both[3]
    swap = 1
    m = re.fullmatch(r"@([ab]) (?:is|was|became|becomes) (.+)", text)
    subject = m[1] if m else None
    if m:
        text = re.sub(r"^(?:now|still|secretly|really|once) ", "", m[2])
    m = re.fullmatch(r"@([ab])'s? (.+)", text)
    if m:                                                      # "@b's daughter": the other one is the daughter
        w = _word(m[2], table, extra)
        if not w or subject == m[1]:
            return None
        return (*table[w][:1], table[w][1] * (1 if m[1] == "b" else -1), True)
    m = re.fullmatch(r"(.+?) (?:of|to|under|for)(?: @([ab]))?", text)
    if m:                                                      # "father of" (a is), "son of @a" (b is)
        w = _word(m[1], table, extra)
        if not w or (m[2] and m[2] == subject):
            return None
        if (m[2] == "a") or subject == "b":
            swap = -1
        return table[w][0], table[w][1] * swap, True
    m = re.fullmatch(r"(.+?) (?:and|&) (.+)", text) or re.fullmatch(r"(\w+)\s*[/-]\s*(\w+)", text)
    if m:                                                      # "father and daughter": the text does not say which is which
        x, y = _word(m[1], table, extra), _word(m[2], table, extra)
        if not x or not y or table[x][0] != table[y][0] or table[x][1] != -table[y][1]:
            return None
        return table[x][0], abs(table[x][1]), table[x][1] == 0
    whose = _POSS.sub("", text)
    w = _word(whose, table, extra)
    if not w:
        return None
    kind, up = table[w]
    if subject and whose == text:
        return kind, up * (1 if subject == "a" else -1), True
    return kind, abs(up), up == 0


def read_tie(value, a: list[str], b: list[str]) -> dict | None:
    """What a relationship's text says, or None: {tree, kind, up, clear, ended}. `up` = rows a stands above b."""
    if not isinstance(value, str) or not value.strip():
        return None
    text = _plain(value).lower().replace("é", "e")
    for mark, names in (("@a", a), ("@b", b)):
        for nm in sorted({_plain(x).lower() for x in names if x}, key=len, reverse=True):
            text = re.sub(rf"(?<![\w@]){re.escape(nm)}(?!\w)", mark, text)
    for part in _CLAUSE.split(text):
        part = part.strip()
        if not part or _NOT.search(part):
            continue
        over = bool(_ENDED.search(part))
        part = re.sub(r"\bex-", "", part)
        if re.search(r"\w+-in-law\b", part):
            if re.fullmatch(r"(?:@[ab]'s |his |her |the |a )?[\w]+-in-law(?: (?:of|to))?(?: @[ab])?", part):
                return {"tree": "family", "kind": "in-law", "up": 0, "clear": True, "ended": over}
            continue
        if re.fullmatch(r"(?:now |still )?sworn (?:brothers?|sisters?|siblings)(?: and (?:brothers?|sisters?))?(?: (?:of|to))?"
                        r"(?: @[ab])?", part):
            return {"tree": "faction", "kind": "sworn", "up": 0, "clear": True, "ended": over}
        m = re.fullmatch(r"(?:@([ab]) (?:is|has|was) )?sworn (?:to|to serve|to protect)(?: @([ab]))?", part)
        if m:
            return {"tree": "faction", "kind": "leader", "up": 1 if m[1] == "b" or m[2] == "a" else -1, "clear": True,
                    "ended": over}
        if re.fullmatch(r"(?:@([ab]) (?:is|was) )?adopted by(?: @([ab]))?", part):
            up = 1 if part.startswith("@b") or part.endswith("@a") else -1
            return {"tree": "family", "kind": "parent", "up": up, "clear": True, "ended": False}
        got = _clause(part, KIN, KIN_EXTRA)
        if got:
            over = got[0] == "spouse" and (over or bool(re.search(r"\b(?:divorced|widow|widower)\b", part)))
            return {"tree": "family", "kind": got[0], "up": got[1], "clear": got[2], "ended": over}
        got = _clause(part, TIES, TIE_EXTRA)
        if got:
            return {"tree": "faction", "kind": got[0], "up": got[1], "clear": got[2], "ended": over}
        if re.fullmatch(r"(?:they are )?(?:family|kin|relatives|related|blood relatives)", part):
            return {"tree": "family", "kind": "kin", "up": 0, "clear": True, "ended": False}
    return None


def _faction_word(value) -> str | None:
    """ "leader" or "member" for a person's tie to a faction, from any clause that is only a tie word."""
    for part in _CLAUSE.split(_plain(value).lower()):
        part = _FILL.sub("", part.strip())
        if _NOT.search(part):
            continue
        part = re.sub(r" (?:of|in|to)(?: .*)?$", "", part)
        w = _word(part, TIES, TIE_EXTRA)
        if w:
            return "leader" if TIES[w][1] > 0 else "member"
        if part in ("joined", "sworn", "belongs"):
            return "member"
    return None


def _ties(st: Story) -> tuple[dict, dict, set]:
    """({pair: tie}, {pair: tie}, pairs in neither) for the family tree and the faction tree, as of the story's chapter.
    A tie: {a, b, kind, up, clear, ended, ch, label, now}. Newer entries win; blood ties stay when a later note is
    about something else, other ties are then marked as earlier ones."""
    trees: dict[str, dict] = {"family": {}, "faction": {}}
    pairs, seen = {}, set()
    for e in st.entities.values():
        for other, lst in e["relationships"].items():
            if other != e["id"] and READER not in (other, e["id"]):
                pairs.setdefault(tuple(sorted((e["id"], other))), lst)

    def put(tree, a, b, kind, up, clear, ended, ch, label, now=""):
        key = tuple(sorted((a, b)))
        old = trees[tree].get(key)
        if old and old["clear"] and not clear and old["kind"] == kind:      # keep the direction an earlier text gave
            a, b, up, clear = old["a"], old["b"], old["up"], True
        trees[tree][key] = {"a": a, "b": b, "kind": kind, "up": up, "clear": clear, "ended": ended, "ch": ch,
                            "label": label, "now": now}

    for key, lst in pairs.items():
        for r in lst:
            ea, eb = st.entities[r["a"]], st.entities[r["b"]]
            if "faction" in (ea["type"], eb["type"]) and ea["type"] != eb["type"]:
                w = _faction_word(r["value"])
                got = {"tree": "faction", "kind": w, "up": -1 if (eb["type"] == "faction") else 1, "clear": True,
                       "ended": bool(_ENDED.search(_plain(r["value"]).lower()))} if w else None
            else:
                got = read_tie(r["value"], [ea["name"], *ea["aliases"]], [eb["name"], *eb["aliases"]])
            if got:
                seen.add(key)
                put(got["tree"], r["a"], r["b"], got["kind"], got["up"], got["clear"], got["ended"], r["ch"],
                    _plain(r["value"]))
            else:
                now = _plain(r["value"]) if r["value"] is not None else ""
                for tree, d in trees.items():
                    if key in d:
                        t = d[key] = {**d[key], "now": now}
                        if tree == "faction" or t["kind"] == "spouse":
                            t["earlier"] = True
    names = _by_name(st)
    fnames = _by_name(st, {"faction"})
    for e in list(st.entities.values()):
        if e["id"] == READER or not _seen(e):
            continue
        values: dict[str, list] = {}
        for k, v in e["initial"].items():
            values.setdefault(str(k).lower(), []).append((0, v))
        for h in e["history"]:
            values.setdefault(h["field"].lower(), []).append((h["ch"], h["new"]))
        for f, vals in values.items():
            if f in KIN_FIELDS and e["type"] == "character":
                ch, v = vals[-1]
                w = _singular(f)
                kind, up = KIN[w]
                for other in _refs(v, names):
                    if other != e["id"]:                       # "father: x" on e's card: x is e's father
                        seen.add(tuple(sorted((other, e["id"]))))
                        put("family", other, e["id"], kind, up, True, False, ch, w)
            elif f in FACTION_FIELDS and e["type"] == "character":
                last = None
                for i, (ch, v) in enumerate(vals):
                    if not isinstance(v, str) or not v.strip():
                        if last:
                            trees["faction"][last]["ended"] = True
                        last = None
                        continue
                    if last:
                        trees["faction"][last]["ended"] = True
                    to = fnames.get(_plain(v).lower()) or "text:" + _plain(v)
                    key = tuple(sorted((e["id"], to)))
                    had = trees["faction"].get(key)
                    if had and not had["ended"]:
                        last = key
                        continue
                    put("faction", e["id"], to, "member", -1, True, False, ch, f)
                    last = key
            elif e["type"] == "faction" and f in LEAD_FIELDS:
                for i, (ch, v) in enumerate(vals):
                    for other in _refs(v, names):
                        put("faction", other, e["id"], "leader", -1, True, i < len(vals) - 1
                            and other not in _refs(vals[-1][1], names), ch, f)
            elif e["type"] == "faction" and f in UNDER_FIELDS:
                for other in _refs(vals[-1][1], fnames):
                    if other != e["id"]:
                        put("faction", e["id"], other, "branch", -1, True, False, vals[-1][0], "part of")
    return trees["family"], trees["faction"], set(pairs) - seen


def _row(t: dict) -> int:
    """Rows a stands above b in the drawing (a tie whose direction is unclear stays on one row)."""
    return t["up"] if t["clear"] else 0


def _spread(want: list[float]) -> list[float]:
    """The positions closest to `want` that keep the order and one box of room."""
    left, right = list(want), list(want)
    for i in range(1, len(want)):
        left[i] = max(left[i], left[i - 1] + 1)
    for i in range(len(want) - 2, -1, -1):
        right[i] = min(right[i], right[i + 1] - 1)
    return [(x + y) / 2 for x, y in zip(left, right)]


def _arrange(nodes: dict, ties: list[dict]) -> list[dict]:
    """Place each connected group: [{nodes: [{id, x, row}], width, rows}], the largest group first."""
    near: dict[str, list] = {k: [] for k in nodes}
    for t in ties:
        near[t["a"]].append((t["b"], _row(t), t["kind"]))      # b stands _row(t) rows below a
        near[t["b"]].append((t["a"], -_row(t), t["kind"]))
    left, groups = set(nodes), []
    order = sorted(nodes, key=lambda k: nodes[k]["name"].lower())
    for start in order:
        if start not in left:
            continue
        row, queue = {start: 0}, [start]
        for k in queue:
            for other, down, _ in near[k]:
                if other not in row:
                    row[other] = row[k] + down
                    queue.append(other)
        left -= set(row)
        low = min(row.values())
        rows: dict[int, list] = {}
        for k in sorted(row, key=lambda k: nodes[k]["name"].lower()):
            row[k] -= low
            rows.setdefault(row[k], []).append(k)
        x: dict[str, float] = {}
        for r in sorted(rows):                                 # order: under the people above, couples side by side
            key = {}
            for i, k in enumerate(rows[r]):
                ups = [x[o] for o, down, _ in near[k] if row[o] < r and o in x]
                key[k] = sum(ups) / len(ups) if ups else None
            line, done = [], set()
            for k in sorted(rows[r], key=lambda k: (key[k] is None, key[k] or 0)):
                stack = [k]
                while stack:
                    q = stack.pop()
                    if q in done:
                        continue
                    done.add(q)
                    line.append(q)
                    stack += [o for o, down, kind in near[q] if row[o] == r and kind == "spouse" and o not in done]
            rows[r] = line
            x.update({k: float(i) for i, k in enumerate(line)})
        for turn in range(8):
            for r in sorted(rows, reverse=bool(turn % 2)):
                want, held = [], []
                for k in rows[r]:
                    side = [x[o] for o, _, _ in near[k] if (row[o] > r if turn % 2 else row[o] < r)]
                    want.append(sum(side) / len(side) if side else x[k])
                    held.append(bool(side))
                at = {k: i for i, k in enumerate(rows[r])}     # a couple moves as one, so it stays side by side
                pull = {}
                for k, i in at.items():
                    two = [i] + [at[o] for o, _, kind in near[k] if kind == "spouse" and o in at]
                    two = [j for j in two if held[j]] or two
                    pull[i] = sum(want[j] for j in two) / len(two)
                want = [pull[i] for i in range(len(want))]
                x.update(zip(rows[r], _spread(want)))
        least = min(x.values())
        placed = [{"id": k, "x": round(x[k] - least, 3), "row": row[k]} for k in row]
        groups.append({"nodes": placed, "width": round(max(p["x"] for p in placed) + 1, 3),
                       "rows": max(row.values()) + 1})
    groups.sort(key=lambda g: -len(g["nodes"]))
    return groups


FOLD_AFTER = 10
TREE_CAP = 500


@action("lore.trees")
def trees(ctx, path: str, n: int | None = None, tree: str = "family", all: bool = False) -> dict:
    """One tree as placed boxes and lines. `all` also shows the members folded into "+N more"."""
    if tree not in ("family", "faction"):
        raise ValueError("Choose the family tree or the faction tree")
    st, n = _story_at(ctx, path, n)
    fam, fac, rest = _ties(st)
    ties = fam if tree == "family" else fac
    said = _load(ctx.book(path), "families").get(tree)
    said = said if isinstance(said, dict) else {}
    nodes, out, unclear = {}, [], []

    def node(k):
        if k in nodes:
            return
        e = st.entities.get(k)
        nodes[k] = {"id": k, "name": e["name"] if e else k[5:], "type": e["type"] if e else "faction", "card": bool(e),
                    "dead": bool(e) and Story.is_dead(e), "count": len(e["appearances"]) if e else 0}

    for key, t in sorted(ties.items()):
        node(t["a"]), node(t["b"])
        t = dict(t)
        top = said.get("|".join(key))
        if t["up"] and not t["clear"]:
            if top in key:
                t.update(up=abs(t["up"]) * (1 if top == t["a"] else -1), clear=True, chosen=True)
            unclear.append({"a": t["a"], "b": t["b"], "label": t["label"], "kind": t["kind"],
                            "ch": t["ch"], "top": top if top in key else ""})
        out.append(t)
    folded, total = {}, len(nodes)
    if not all:
        deg: dict[str, int] = {}
        for t in out:
            for k in (t["a"], t["b"]):
                deg[k] = deg.get(k, 0) + 1
        under: dict[str, list] = {}
        for t in out:
            hi, lo = (t["a"], t["b"]) if _row(t) > 0 else (t["b"], t["a"])
            if _row(t) and deg[lo] == 1 and t["kind"] != "leader":
                under.setdefault(hi, []).append(lo)
        for hi, lows in under.items():
            if len(lows) > FOLD_AFTER:
                lows.sort(key=lambda k: (-nodes[k]["count"], nodes[k]["name"].lower()))
                cut = set(lows[FOLD_AFTER - 1:])
                fid = "fold:" + hi
                folded[fid] = len(cut)
                out = [t for t in out if not cut & {t["a"], t["b"]}]
                for k in cut:
                    del nodes[k]
                nodes[fid] = {"id": fid, "name": f"{len(cut)} more", "type": "fold", "card": False, "dead": False, "count": 0}
                out.append({"a": fid, "b": hi, "kind": "more", "up": -1, "clear": True, "ended": False, "ch": 0,
                            "label": f"{len(cut)} more", "now": ""})
    groups = _arrange(nodes, out)
    shown, count = [], 0
    for g in groups:
        if count and count + len(g["nodes"]) > TREE_CAP:
            break
        count += len(g["nodes"])
        shown.append(g)
    keep = {p["id"] for g in shown for p in g["nodes"]}
    for g in shown:
        inside = {p["id"] for p in g["nodes"]}
        g["lines"] = [{k: t.get(k) for k in ("a", "b", "kind", "up", "clear", "ended", "earlier", "ch", "label", "now")}
                      for t in out if t["a"] in inside]
        g["nodes"] = [{**nodes[p["id"]], **p} for p in g["nodes"]]
    for u in unclear:
        u["a_name"], u["b_name"] = _name(st, u["a"]), _name(st, u["b"])
    return {"n": n, "tree": tree, "groups": shown, "people": total, "ties": len(ties), "folded": sum(folded.values()),
            "left_out": len(nodes) - len(keep), "unclear": unclear[:60], "unclear_total": len(unclear),
            "neither": len(rest), "other_tree": len(fac if tree == "family" else fam),
            "last": st.last_ingested}


@action("lore.tie_set")
def tie_set(ctx, path: str, tree: str, a: str, b: str, top: str = "") -> dict:
    """Say who stands above whom where the text leaves it open ("father and daughter"); an empty `top` forgets it."""
    st, book = ctx.story(path), ctx.book(path)
    if tree not in ("family", "faction"):
        raise ValueError("Choose the family tree or the faction tree")
    a, b, top = str(a), str(b), str(top or "")
    if a == b or a not in st.entities or b not in st.entities:
        raise ValueError("Pick two people of this book")
    if top not in ("", a, b):
        raise ValueError("Pick one of the two")

    def change(cur):
        part = dict(cur.get(tree)) if isinstance(cur.get(tree), dict) else {}
        key = "|".join(sorted((a, b)))
        part.pop(key, None)
        if top:
            part[key] = top
        cur[tree] = part
    _save(book, "families", change)
    return {"ok": True}


# ---- 2 items and debts -------------------------------------------------------------------------------------------------
HOLD_FIELDS = {"holder", "held_by", "carried_by", "bearer", "wielder", "keeper", "possessor"}
OWN_FIELDS = {"owner", "owned_by", "belongs_to"}
CARRY = {"carry", "carrying", "carries", "carried", "holding", "holds", "has", "item", "items", "inventory", "equipment",
         "equipped", "gear", "weapon", "weapons", "sword", "artifact", "artifacts", "relic", "relics", "treasure",
         "treasures", "wields", "wielding", "wearing", "wears", "pouch", "bag"}
GONE = {"destroyed", "lost", "broken", "consumed", "used up", "eaten", "stolen", "sold", "gone", "shattered", "burned"}
_NOT_HELD = re.compile(r"\b(?:no|not|nothing|none|lost|without|gave|given|left|missing|broken|stolen|sold|returned|traded)\b",
                       re.I)
_USES = r"(?:draws|drew|wields|wielded|uses|used|swings|swung|puts on|put on|wears|wore|fires|fired|lights|lit|plays|" \
        r"played|activates|activated|unsheathes|unsheathed|drinks from|drank from|fights with|fought with)"
_USE_NOT = re.compile(r"\b(?:not|never|no longer|if|would|could|wants?|wanted|tries|tried|borrow\w*|lends?|lent|"
                      r"imagin\w*|dream\w*|remember\w*|once|used to|as if|copy|replica|fake)\b", re.I)
DEBT_WORDS = re.compile(r"\b(oath|vow|promise|contract|bet|wager|pact|deal|bargain|debt|loan|favou?r|iou)s?\b", re.I)
HISTORY_CAP = 60


def _say(v) -> str:
    if v is None or v == "":
        return "nothing"
    if isinstance(v, dict):
        return ", ".join(f"{k}: {_say(x)}" for k, x in v.items())[:300] or "nothing"
    if isinstance(v, (list, tuple)):
        return ", ".join(_say(x) for x in v)[:300] or "nothing"
    return " ".join(str(v).replace("_", " ").split())[:300] if not isinstance(v, str) else " ".join(v.split())[:300]


def _parts(v) -> list[str]:
    if isinstance(v, dict):
        return [str(k) if x is not False and x != 0 else "" for k, x in v.items()]
    if isinstance(v, (list, tuple)):
        return [y for x in v for y in _parts(x)]
    return [] if v is None else [str(v)]


def _carries(field: str) -> bool:
    return bool(CARRY & set(re.split(r"[^a-z]+", field.lower())))


def _values(e: dict) -> dict[str, list]:
    """{field: [(chapter, value, note)]} of an entity, its card's value as chapter 0."""
    out: dict[str, list] = {}
    for k, v in e["initial"].items():
        out.setdefault(str(k), []).append((0, v, "on the card"))
    for h in e["history"]:
        if not h["field"].startswith("engine."):
            out.setdefault(h["field"], []).append((h["ch"], h["new"], h["note"]))
    return out


def _item_rows(st: Story) -> tuple[list[dict], list[dict], bool]:
    """(items with a card, things only named in a character's field, whether any item has a holder field)."""
    items = {e["id"]: e for e in st.entities.values() if e["type"] == "item"}
    rx = names = None
    if items:
        names = {k: v for k, v in _by_name(st).items() if v in items and len(k) > 1}
        if names:
            rx = re.compile(r"(?<![\w-])(" + "|".join(re.escape(k) for k in sorted(names, key=len, reverse=True))
                            + r")(?![\w-])", re.I)
    ev: dict[str, list] = {k: [] for k in items}
    people = _by_name(st, {"character"})
    placed = _by_name(st, {"place"})
    any_holder, loose = False, []
    for e in items.values():
        for f, vals in _values(e).items():
            low = f.lower()
            for ch, v, note in vals:
                if low in HOLD_FIELDS or low in OWN_FIELDS:
                    ids = _refs(v, people)
                    any_holder = any_holder or low in HOLD_FIELDS
                    ev[e["id"]].append((ch, 0, "hold" if low in HOLD_FIELDS else "own", ids[0] if ids else None, _say(v), note))
                elif low == "location":
                    ids, at = _refs(v, people), _refs(v, placed)
                    any_holder = any_holder or bool(ids)
                    ev[e["id"]].append((ch, 0, "hold", ids[0], _say(v), note) if ids else
                                       (ch, 0, "place", at[0] if at else None, _say(v), note))
                else:
                    ev[e["id"]].append((ch, 0, "field:" + f, None, _say(v), note))
        for x in e["facts"]:
            ev[e["id"]].append((x["ch"], 2, "note", None, x["text"], ""))
    for e in _people(st):
        if not _seen(e):
            continue
        for f, vals in _values(e).items():
            if not _carries(f):
                continue
            had: set[str] = set()
            for ch, v, note in vals:
                now = set()
                for part in _parts(v):
                    if rx and not _NOT_HELD.search(part):
                        now |= {names[m[1].lower()] for m in rx.finditer(_plain(part))}
                for it in sorted(now - had):
                    ev[it].append((ch, 1, "has", e["id"], f, note))
                for it in sorted(had - now):
                    ev[it].append((ch, 1, "drops", e["id"], f, note))
                had = now
            ch, v, note = vals[-1]
            if _parts(v) and not all(is_number(x) for x in _parts(v)) and not isinstance(v, bool):
                loose.append({"id": e["id"], "name": e["name"], "field": f, "value": _say(v), "ch": ch, "note": note if ch else "",
                              "dead": Story.is_dead(e), "changes": len(vals) - 1,
                              "history": [{"ch": c, "text": _say(x), "note": t if c else ""} for c, x, t in vals][-HISTORY_CAP:]})
    if rx:
        _uses(st, rx, names, people, ev)
    rows = []
    for e in items.values():
        got = sorted(ev[e["id"]], key=lambda x: (x[0], x[1]))
        if not (_seen(e) or any(x[2] in ("has", "uses") for x in got)):
            continue
        rows.append(_item_row(st, e, got))
    rows.sort(key=lambda r: (not r["gaps"], r["name"].lower()))
    loose.sort(key=lambda r: (r["name"].lower(), r["field"]))
    return rows, loose, any_holder


def _uses(st: Story, rx, names: dict, people: dict, ev: dict) -> None:
    """Sentences of the notes that say plainly that somebody uses an item ("Ann draws the Moon Blade")."""
    whom = "|".join(re.escape(k) for k in sorted(people, key=len, reverse=True) if len(k) > 1)
    if not whom:
        return
    use = re.compile(rf"(?<![\w-])({whom})\s+(?:then |now |also )?{_USES}\s+(?:the |his |her |their |an? )?"
                     rf"{rx.pattern}", re.I)
    texts = []
    for n, c in st.chapters.items():
        if not c["flashback"] and c["summary"]:
            texts.append((n, c["summary"]))
    flash = {n for n, c in st.chapters.items() if c["flashback"]}
    texts += [(t["ch"], t["event"]) for t in st.timeline if t["ch"] not in flash]
    for e in st.entities.values():
        texts += [(x["ch"], x["text"]) for x in e["facts"] if x["ch"] not in flash]
    for n, text in texts:
        if not rx.search(text):
            continue
        for sent in re.split(r"(?<=[.!?;])\s+", _plain(text)):
            m = use.search(sent)
            if m and not _USE_NOT.search(sent):
                who, it = people[m[1].lower()], names[m[2].lower()]
                if (n, 1, "uses", who, sent, "") not in ev[it]:
                    ev[it].append((n, 1, "uses", who, sent[:300], ""))


def _item_row(st: Story, e: dict, got: list[tuple]) -> dict:
    holder = owner = place = None
    since, place_text = 0, ""
    listed: dict[str, int] = {}
    hist, gaps = [], []
    for ch, _, what, who, text, note in got:
        name = _name(st, who) if who else ""
        if what == "hold":
            if who:
                holder, since, place, place_text = who, ch, None, ""
                listed = {k: v for k, v in listed.items() if k == who}
                line = f"{name} holds it"
            else:
                holder, listed = None, {}
                line = f"Held by: {text}"
        elif what == "own":
            owner = who or (text if text != "nothing" else None)
            line = f"Owner: {name or text}"
        elif what == "place":
            holder, place, place_text = None, who, "" if text == "nothing" else text
            listed = {}
            line = f"Kept at {_name(st, who) if who else text}"
        elif what == "has":
            if holder and holder != who:
                gaps.append({"ch": ch, "what": "two", "text": f"{name} has it from chapter {ch}, but nothing says "
                             f"{_name(st, holder)} gave it away."})
            holder, since, place, place_text = who, ch, None, ""
            listed[who] = ch
            line = f"{name} has it ({text.replace('_', ' ')})"
        elif what == "drops":
            listed.pop(who, None)
            if holder == who:
                holder, since = (max(listed, key=listed.get), ch) if listed else (None, ch)
            line = f"{name} no longer has it ({text.replace('_', ' ')})"
        elif what == "uses":
            if holder and holder != who:
                gaps.append({"ch": ch, "what": "use", "text": f"{name} uses it in chapter {ch}, but {_name(st, holder)} "
                             f"had it last (chapter {since or 'start'}) and no hand-over is recorded."})
            line = f"{name} uses it: {text}"
        elif what == "note":
            line = text
        else:
            line = f"{what[6:].replace('_', ' ')}: {text}"
        hist.append({"ch": ch, "text": line[:400], "note": note if ch else ""})
    status = _say(e["fields"].get("status")) if e["fields"].get("status") else ""
    gone = status.lower() in GONE
    hold = st.entities.get(holder) if holder else None
    if hold and Story.is_dead(hold) and not gone:
        died = f" in chapter {hold['died']}" if hold["died"] else ""
        gaps.append({"ch": hold["died"] or since, "what": "dead",
                     "text": f"{hold['name']} still has it, but died{died}. Nobody has taken it since."})
    return {"id": e["id"], "name": e["name"], "status": status, "gone": gone,
            "holder": holder or "", "holder_name": _name(st, holder) if holder else "", "holder_dead": bool(hold and Story.is_dead(hold)),
            "since": since if holder else None, "owner": owner or "", "owner_name": _name(st, owner) if owner else "",
            "place": place or "", "place_name": _name(st, place) if place else place_text,
            "history": hist[-HISTORY_CAP:], "total": len(hist), "gaps": gaps}


def _count_rows(st: Story) -> list[dict]:
    """Money and counted things: number fields with their history, marked where they fall below zero."""
    out = []
    for e in st.entities.values():
        if e["id"] == READER or e["type"] not in ("character", "faction") or not _seen(e):
            continue
        for f, vals in _values(e).items():
            nums = [(c, v, t) for c, v, t in vals if is_number(v)]
            if not nums or _kind(f, [v for _, v, _ in nums]) not in ("money", "item"):
                continue
            if re.search(r"debt|owed|owes|loan|balance|point", f, re.I):
                low = []
            else:
                low = [c for (c, v, _), (_, old, _) in zip(nums, [(0, 0, "")] + nums) if v < 0 <= old]
            hist, old = [], None
            for c, v, t in nums:
                hist.append({"ch": c, "text": _say(v) if old is None else f"{_say(old)} to {_say(v)}", "note": t if c else ""})
                old = v
            out.append({"id": e["id"], "name": e["name"], "field": f, "now": nums[-1][1], "ch": nums[-1][0],
                        "history": hist[-HISTORY_CAP:], "total": len(hist),
                        "gaps": [{"ch": c, "what": "below", "text": f"{e['name']}'s {f.replace('_', ' ')} went below zero in "
                                  f"chapter {c}."} for c in low[:5]]})
    out.sort(key=lambda r: (not r["gaps"], r["name"].lower(), r["field"]))
    return out


def _debt_rows(st: Story, n: int) -> list[dict]:
    """Who owes whom: threads of a debt kind, spoken promises, and bonds that are favours. Never says a debt is unpaid
    when only the words are known."""
    rows, by_ch = [], {}
    for t in st.threads.values():
        m = DEBT_WORDS.search(str(t["kind"] or ""))
        if not m or t["planted"] is None or t["planted"] > n:
            continue
        closed = t["closed"]
        ids = [x for x in as_list(t["about"]) if x in st.entities]
        row = {"kind": m[1].lower(), "title": t["title"], "who": "", "to": "", "about": ids, "ch": t["planted"],
               "due": (as_list(t["due"]) or [None])[-1], "state": "settled" if closed else "open",
               "end": closed["ch"] if closed else None,
               "outcome": " ".join(str(x) for x in ((closed or {}).get("outcome"), (closed or {}).get("note")) if x)[:300],
               "history": [{"ch": t["planted"], "text": "Opened", "note": str(t["note"] or "")}]
               + [{"ch": x["ch"], "text": "Came up", "note": str(x.get("note") or "")} for x in t["touches"]
                  if x["ch"] != t["planted"]][-HISTORY_CAP:]}
        if closed:
            row["history"].append({"ch": closed["ch"], "text": "Settled", "note": row["outcome"]})
        rows.append(row)
        by_ch.setdefault(t["planted"], []).append(row)
    for q in st.quotes:
        m = DEBT_WORDS.search(str(q["why"] or ""))
        if not m or not q["who"]:
            continue
        host = next((r for r in by_ch.get(q["ch"], []) if q["who"] in r["about"] and not r["who"]
                     and (not q["to"] or q["to"] == READER or q["to"] in r["about"])), None)
        line = {"ch": q["ch"], "text": f"{_name(st, q['who'])}: \"{_plain(q['text'])[:300]}\"", "note": ""}
        if host:
            host.update(who=q["who"], to=q["to"] or "")
            host["history"].insert(1, line)
            continue
        rows.append({"kind": m[1].lower(), "title": _plain(q["text"])[:300], "who": q["who"], "to": q["to"] or "", "about": [],
                     "ch": q["ch"], "due": None, "state": "said", "end": None, "outcome": "", "history": [line]})
    for b in st.bonds:
        m = DEBT_WORDS.search(str(b["kind"] or ""))
        if m:
            rows.append({"kind": m[1].lower(), "title": _plain(b["text"])[:300], "who": "", "to": "", "about": [b["a"], b["b"]],
                         "ch": b["ch"], "due": None, "state": "said", "end": None, "outcome": "",
                         "history": [{"ch": b["ch"], "text": _plain(b["text"])[:300], "note": ""}]})
    for r in rows:
        ids = [x for x in dict.fromkeys([r["who"], r["to"], *r["about"]]) if x and x in st.entities and x != READER]
        r["people"] = [{"id": x, "name": _name(st, x), "dead": Story.is_dead(st.entities[x])} for x in ids]
        r["who_name"], r["to_name"] = _name(st, r["who"]) if r["who"] else "", _name(st, r["to"]) if r["to"] else ""
        r["late"] = bool(r["state"] == "open" and r["due"] is not None and r["due"] < n)
        r["gaps"] = [{"ch": r["due"], "what": "late", "text": f"\"{r['title']}\" was due by chapter {_say(r['due'])} and is "
                      "still open."}] if r["late"] else []
        del r["about"]
    order = {"open": 0, "said": 1, "settled": 2}
    rows.sort(key=lambda r: (not r["gaps"], order[r["state"]], -r["ch"]))
    return rows


@action("lore.ledger")
def ledger(ctx, path: str, n: int | None = None) -> dict:
    st, n = _story_at(ctx, path, n)
    items, loose, any_holder = _item_rows(st)
    counts, debts = _count_rows(st), _debt_rows(st, n)
    gaps = [{**g, "of": r["name"], "id": r["id"]} for r in items for g in r["gaps"]]
    gaps += [{**g, "of": r["name"], "id": r["id"]} for r in counts for g in r["gaps"]]
    gaps += [{**g, "of": "", "id": ""} for r in debts for g in r["gaps"]]
    return {"n": n, "items": items[:300], "items_total": len(items), "loose": loose[:300], "loose_total": len(loose),
            "counts": counts[:300], "counts_total": len(counts), "debts": debts[:300], "debts_total": len(debts),
            "gaps": gaps[:100], "gaps_total": len(gaps), "any_holder": any_holder,
            "any_debt_thread": any(r["state"] != "said" for r in debts)}


# ---- 3 travel and time -------------------------------------------------------------------------------------------------
UP_FIELDS = ("location", "part_of", "inside", "within", "region")
DAYS_MAX, ROADS_MAX = 100000, 500


def _above(st: Story, place: str) -> list[str]:
    """The place itself, then the places it lies in, by the place cards' own fields."""
    names, out = _by_name(st, {"place"}), [place]
    while len(out) < 12:
        f = {str(k).lower(): v for k, v in st.entities[out[-1]]["fields"].items()}
        up = next((x for k in UP_FIELDS for x in _refs(f.get(k), names)), None)
        if not up or up in out:
            break
        out.append(up)
    return out


def _roads(book, st: Story) -> list[dict]:
    out = []
    for r in as_list(_load(book, "travel").get("roads")):
        if isinstance(r, dict) and isinstance(r.get("a"), str) and isinstance(r.get("b"), str) and is_number(r.get("days")) \
                and not isinstance(r["days"], bool) and 0 <= r["days"] <= DAYS_MAX:
            out.append({"a": r["a"], "b": r["b"], "days": r["days"], "a_name": _name(st, r["a"]), "b_name": _name(st, r["b"])})
    return out


class _Way:
    """Shortest ways through the user's table; a place inside a named place starts and ends there."""

    def __init__(self, st: Story, roads: list[dict]):
        self.st, self.near, self.memo, self.up = st, {}, {}, {}
        for r in roads:
            self.near.setdefault(r["a"], []).append((r["b"], r["days"]))
            self.near.setdefault(r["b"], []).append((r["a"], r["days"]))

    def above(self, p):
        if p not in self.up:
            self.up[p] = _above(self.st, p)
        return self.up[p]

    def nested(self, a, b) -> bool:
        return a in self.above(b) or b in self.above(a)

    def _from(self, a):
        if a not in self.memo:
            best, back, heap = {a: 0}, {}, [(0, a)]
            while heap:
                d, p = heapq.heappop(heap)
                if d > best[p]:
                    continue
                for q, w in self.near.get(p, ()):
                    if d + w < best.get(q, math.inf):
                        best[q], back[q] = d + w, p
                        heapq.heappush(heap, (d + w, q))
            self.memo[a] = best, back
        return self.memo[a]

    def find(self, a, b) -> tuple[float, list[str]] | None:
        """(days, the places on the way) or None when the table does not reach."""
        if self.nested(a, b):
            return 0, [a, b]
        got = None
        for x in self.above(a):
            for y in self.above(b):
                if x == y or x not in self.near or y not in self.near:
                    continue
                best, back = self._from(x)
                if y in best and (got is None or best[y] < got[0]):
                    way = [y]
                    while way[-1] != x:
                        way.append(back[way[-1]])
                    got = best[y], way[::-1]
        return got


def _stops(st: Story) -> tuple[dict[str, list[dict]], int, list]:
    """({person: stops in story order}, chapters without a day, [(day, chapter)] of the chapters that count).
    A stop: {ch, day, place, how: "here" | "event" | "move", text}. Flashbacks are left out."""
    places = _by_name(st, {"place"})
    out: dict[str, list] = {}
    chars = {e["id"] for e in _people(st)}
    moves: dict[int, list] = {}
    for eid in chars:
        for h in st.entities[eid]["history"]:
            if h["field"].lower() == "location":
                moves.setdefault(h["ch"], []).append((eid, h))
    events: dict[int, list] = {}
    for t in st.timeline:
        events.setdefault(t["ch"], []).append(t)
    no_day, days = 0, []
    for c in sorted(st.chapters):
        ch = st.chapters[c]
        if ch["flashback"]:
            continue
        if ch["day"] is None:
            no_day += 1
            continue
        days.append((ch["day"], c))
        at = _refs(ch["location"], places)
        if at:
            for w in ch["present"]:
                if w in chars:
                    out.setdefault(w, []).append({"ch": c, "day": ch["day"], "place": at[0], "how": "here", "text": ""})
        for t in events.get(c, ()):
            where = _refs(t["where"], places)
            if where and is_number(t["day"]):
                for w in t["who"]:
                    if w in chars:
                        out.setdefault(w, []).append({"ch": c, "day": t["day"], "place": where[0], "how": "event",
                                                      "text": t["event"]})
        for eid, h in moves.get(c, ()):
            to = _refs(h["new"], places)
            out.setdefault(eid, []).append({"ch": c, "day": ch["day"], "place": to[0] if to else None, "how": "move",
                                            "text": h["note"] or (_say(h["new"]) if not to else "")})
    for lst in out.values():
        for i, s in enumerate(lst):
            s["i"] = i
        lst.sort(key=lambda s: (s["day"], s["ch"], s["i"]))
    return out, no_day, days


@action("lore.travel")
def travel(ctx, path: str, n: int | None = None, who: str = "") -> dict:
    st, n = _story_at(ctx, path, n)
    book = ctx.book(path)
    stops, no_day, days = _stops(st)
    roads = _roads(book, st)
    way = _Way(st, roads)
    after = {c: (days[i + 1][0] if i + 1 < len(days) else None) for i, (_, c) in enumerate(days)}
    found: dict[tuple, dict] = {}
    unknown: dict[tuple, int] = {}
    for person, lst in stops.items():
        moved = {s["ch"] for s in lst if s["how"] == "move"}
        last = None
        for s in lst:
            if s["place"] is None:                             # somewhere that is not a known place: start again
                last = None
                continue
            a, last = last, s
            if a is None or a["place"] == s["place"] or a["ch"] == s["ch"] or way.nested(a["place"], s["place"]):
                continue
            got = way.find(a["place"], s["place"])
            if got is None:
                pair = tuple(sorted((a["place"], s["place"])))
                unknown[pair] = unknown.get(pair, 0) + 1
            gap = s["day"] - a["day"]
            if got is not None and got[0] > 0:
                until = s["day"] if s["how"] != "move" else after.get(s["ch"])
                if until is None or got[0] < until - a["day"] + 1:
                    continue
                kind, need = "trip", got[0]
                gap = until - a["day"]
            elif got is None and gap == 0 and not moved & set(range(min(a["ch"], s["ch"]), max(a["ch"], s["ch"]) + 1)):
                kind, need = "two", None
            else:
                continue
            key = (kind, a["ch"], s["ch"], a["place"], s["place"], s["day"])
            w = found.setdefault(key, {
                "kind": kind, "people": [], "a": {"ch": a["ch"], "day": a["day"], "place": a["place"], "name": _name(st, a["place"]),
                                                  "text": a["text"]},
                "b": {"ch": s["ch"], "day": s["day"], "place": s["place"], "name": _name(st, s["place"]), "text": s["text"]},
                "need": need, "had": gap, "route": [_name(st, p) for p in got[1]] if got else []})
            w["people"].append({"id": person, "name": _name(st, person)})
    warnings = sorted(found.values(), key=lambda w: (-w["b"]["ch"], w["kind"]))
    people = sorted(({"id": k, "name": _name(st, k), "stops": len(v)} for k, v in stops.items()),
                    key=lambda p: (-p["stops"], p["name"].lower()))
    if who not in stops:
        who = people[0]["id"] if people else ""
    mine = [{**{k: s[k] for k in ("ch", "day", "how", "text")}, "place": s["place"] or "",
             "name": _name(st, s["place"]) if s["place"] else s["text"]} for s in stops.get(who, ())]
    lines = []
    for s in mine:                                             # one line for each stay, not one for each chapter
        if lines and lines[-1]["place"] == s["place"] and lines[-1]["name"] == s["name"]:
            lines[-1].update(to=s["ch"], to_day=s["day"], notes=lines[-1]["notes"] + ([s["text"]] if s["text"] else []))
        else:
            lines.append({"place": s["place"], "name": s["name"], "ch": s["ch"], "to": s["ch"], "day": s["day"], "to_day": s["day"],
                          "notes": [s["text"]] if s["text"] and s["place"] else []})
    for x in lines:
        x["notes"] = list(dict.fromkeys(x["notes"]))[:5]
    seen = {s["place"] for lst in stops.values() for s in lst if s["place"]}
    return {"n": n, "people": people[:400], "who": who, "stays": lines[-200:], "stays_total": len(lines),
            "warnings": warnings[:100], "warnings_total": len(warnings), "no_day": no_day,
            "dated": len(days), "roads": roads,
            "places": sorted(({"id": p, "name": _name(st, p)} for p in seen | {x for r in roads for x in (r["a"], r["b"])
                                                                               if x in st.entities}),
                             key=lambda p: p["name"].lower()),
            "unknown": [{"a": a, "b": b, "a_name": _name(st, a), "b_name": _name(st, b), "count": c}
                        for (a, b), c in sorted(unknown.items(), key=lambda x: (-x[1], x[0]))[:12]],
            "unknown_total": len(unknown)}


@action("lore.travel_set")
def travel_set(ctx, path: str, a: str, b: str, days=None) -> dict:
    """The days a trip takes, both ways; `days` None takes the line out of the table."""
    st, book = ctx.story(path), ctx.book(path)
    a, b = str(a), str(b)
    if days is not None:
        for p in (a, b):
            if p not in st.entities or st.entities[p]["type"] != "place":
                raise ValueError("Pick two places of this book")
        if a == b:
            raise ValueError("Pick two different places")
        try:
            days = float(days) if not isinstance(days, bool) else math.nan
        except (TypeError, ValueError, OverflowError):
            days = math.nan
        if not 0 <= days <= DAYS_MAX:
            raise ValueError(f"Days must be a number from 0 to {DAYS_MAX:,}")
        days = int(days) if days == int(days) else round(days, 2)

    def change(cur):
        rows = [r for r in as_list(cur.get("roads")) if isinstance(r, dict) and {r.get("a"), r.get("b")} != {a, b}]
        if days is not None:
            if len(rows) >= ROADS_MAX:
                raise ValueError(f"The table is full ({ROADS_MAX} trips)")
            rows.append({"a": a, "b": b, "days": days})
        cur["roads"] = rows
    _save(book, "travel", change)
    return {"ok": True}


# ---- 4 ages and the story calendar -------------------------------------------------------------------------------------
MONTHS = [("January", 31, "Winter"), ("February", 28, "Winter"), ("March", 31, "Spring"), ("April", 30, "Spring"),
          ("May", 31, "Spring"), ("June", 30, "Summer"), ("July", 31, "Summer"), ("August", 31, "Summer"),
          ("September", 30, "Autumn"), ("October", 31, "Autumn"), ("November", 30, "Autumn"), ("December", 31, "Winter")]
SEASON_WORDS = {"spring": "spring", "summer": "summer", "autumn": "autumn", "fall": "autumn", "winter": "winter"}
YEAR_DEFAULT = 365


def _clean_calendar(c) -> dict | None:
    """The saved calendar, or None when there is none or the file was changed into something that is no calendar."""
    if not isinstance(c, dict) or not isinstance(c.get("months"), list) or not isinstance(c.get("start"), dict):
        return None
    months = []
    for m in c["months"][:60]:
        if not isinstance(m, dict) or not isinstance(m.get("name"), str) or isinstance(m.get("days"), bool) \
                or not isinstance(m.get("days"), int) or not 1 <= m["days"] <= 1000:
            return None
        months.append({"name": m["name"][:40], "days": m["days"], "season": str(m.get("season") or "")[:40]})
    s = c["start"]
    if not months or any(isinstance(s.get(k), bool) or not isinstance(s.get(k), int) for k in ("year", "month", "day")):
        return None
    if not (1 <= s["month"] <= len(months) and 1 <= s["day"] <= months[s["month"] - 1]["days"]):
        return None
    at = c.get("start_day")
    return {"months": months, "start": {k: s[k] for k in ("year", "month", "day")},
            "start_day": at if is_number(at) else 1}


class _Cal:
    """Turns the book's day numbers into dates. Years have no leap days."""

    def __init__(self, c: dict):
        self.months, self.start, self.zero = c["months"], c["start"], c["start_day"]
        self.year = sum(m["days"] for m in self.months)
        self.first = self._in_year(self.start["month"], self.start["day"])

    def _in_year(self, month: int, day: int) -> int:
        return sum(m["days"] for m in self.months[:month - 1]) + day - 1

    def number(self, year: int, month: int, day: int) -> int:
        """Days from the story's start day to a date."""
        return (year - self.start["year"]) * self.year + self._in_year(month, day) - self.first

    def date(self, story_day) -> dict:
        off = math.floor(story_day - self.zero) + self.first
        year, left = self.start["year"] + off // self.year, off % self.year
        for i, m in enumerate(self.months):
            if left < m["days"]:
                return {"year": year, "month": i + 1, "day": left + 1, "season": m["season"],
                        "text": f"{left + 1} {m['name']}, year {year}"}
            left -= m["days"]
        raise AssertionError("a month was missed")


def _suggest(st: Story) -> dict:
    """A calendar to start from: ours, begun where the first chapter's own date says so."""
    start, zero = {"year": 1, "month": 1, "day": 1}, 1
    first = next((c for _, c in sorted(st.chapters.items()) if c["day"] is not None and not c["flashback"]), None)
    if first:
        zero = first["day"]
        label = _plain(first["date"] or "").lower()
        y = re.search(r"\byear (\d{1,6})\b", label)
        start["year"] = int(y[1]) if y else 1
        named = [i for i, m in enumerate(MONTHS) if re.search(rf"\b{m[0].lower()}\b", label)]
        seasons = {SEASON_WORDS[w] for w in re.findall(r"\b(" + "|".join(SEASON_WORDS) + r")\b", label)}
        if len(named) == 1:
            start["month"] = named[0] + 1
        elif len(seasons) == 1:
            start["month"] = {"spring": 3, "summer": 6, "autumn": 9, "winter": 12}[seasons.pop()]
        d = re.search(r"\bday (\d{1,2})\b", label)
        if d and 1 <= int(d[1]) <= MONTHS[start["month"] - 1][1]:
            start["day"] = int(d[1])
    return {"months": [{"name": a, "days": b, "season": c} for a, b, c in MONTHS], "start": start, "start_day": zero}


def _dated(st: Story) -> list[tuple]:
    """[(chapter, day)] of the chapters that move the story on: no flashbacks, no chapters without a day."""
    return [(c, x["day"]) for c, x in sorted(st.chapters.items()) if x["day"] is not None and not x["flashback"]]


def _births(st: Story, conf: dict, cal: _Cal | None) -> dict[str, dict]:
    """{character: {lo, hi, text, source}}: born between day lo and day hi (in the book's day numbers). His own
    entry wins; else a number in the card's `age` field counts at the character's first dated chapter."""
    year = cal.year if cal else YEAR_DEFAULT
    zero = cal.zero if cal else 0
    dated = dict(_dated(st))
    saved = conf.get("births") if isinstance(conf.get("births"), dict) else {}
    out = {}
    for e in _people(st):
        b = saved.get(e["id"])
        month = day = None
        if isinstance(b, dict):
            month, day = b.get("month"), b.get("day")
            if not (cal and isinstance(month, int) and isinstance(day, int) and 1 <= month <= len(cal.months)
                    and 1 <= day <= cal.months[month - 1]["days"]):
                month = day = None
            if isinstance(b.get("year"), int) and month:
                at = cal.number(b["year"], month, day) + zero
                out[e["id"]] = {"lo": at, "hi": at, "source": "you", "month": month, "day": day, "entry": b,
                                "text": f"born {cal.date(at)['text']}"}
                continue
            age, ch = b.get("age"), b.get("ch")
            if isinstance(age, int) and not isinstance(age, bool) and ch in dated:
                rec = _from_age(dated[ch], age, year, cal, month, day)
                out[e["id"]] = {**rec, "source": "you", "entry": b, "text": f"{age} at chapter {ch}"}
                continue
        age = e["initial"].get("age")
        if is_number(age) and not isinstance(age, bool) and 0 <= age <= 100000 and _seen(e):
            ch = next((c for c in sorted(dated) if e["first"] is None or c >= e["first"]), None)
            if ch is not None:
                rec = _from_age(dated[ch], int(age), year, None, None, None)
                out[e["id"]] = {**rec, "source": "card", "entry": None, "text": f"{int(age)} on the card, at chapter {ch}"}
    return out


def _from_age(at, age: int, year: int, cal, month, day) -> dict:
    """Born between which days, for somebody who is `age` on day `at` (one exact day when the birthday is known)."""
    hi = math.floor(at) - age * year
    lo = hi - year + 1
    if cal and month:
        base = cal.number(cal.start["year"], month, day) + cal.zero
        born = base + math.floor((hi - base) / year) * year
        return {"lo": born, "hi": born, "month": month, "day": day}
    return {"lo": lo, "hi": hi, "month": None, "day": None}


def _age(b: dict, at, year: int) -> tuple[int, int]:
    return math.floor((math.floor(at) - b["hi"]) / year), math.floor((math.floor(at) - b["lo"]) / year)


def _years(lo: int, hi: int) -> str:
    return str(lo) if lo == hi else f"{lo} or {hi}"


@action("lore.calendar")
def calendar(ctx, path: str, n: int | None = None) -> dict:
    st, n = _story_at(ctx, path, n)
    conf = _load(ctx.book(path), "calendar-story")
    c = _clean_calendar(conf.get("calendar"))
    cal = _Cal(c) if c else None
    dated = _dated(st)
    rows, season, last = [], None, None
    for ch, x in sorted(st.chapters.items()):
        d = cal.date(x["day"]) if cal and x["day"] is not None else None
        rows.append({"ch": ch, "title": x["title"], "day": x["day"], "flashback": x["flashback"], "label": _say(x["date"]) if x["date"] else "",
                     "date": d["text"] if d else "", "season": d["season"] if d else ""})
    births = _births(st, conf, cal)
    saved = conf.get("births") if isinstance(conf.get("births"), dict) else {}
    year = cal.year if cal else YEAR_DEFAULT
    now = dated[-1][1] if dated else None
    people = []
    for e in _people(st):
        if not _seen(e):
            continue
        b, row = births.get(e["id"]), {"id": e["id"], "name": e["name"], "dead": Story.is_dead(e), "age": "", "from": "",
                                       "source": "", "on_page": len(e["appearances"]),
                                       # kept without a calendar too: a birth date counts again once there is one
                                       "entry": saved[e["id"]] if isinstance(saved.get(e["id"]), dict) else None}
        if b and now is not None:
            until = now
            if row["dead"] and e["died"]:                      # a dead character stays the age they died at
                until = next((d for ch, d in reversed(dated) if ch <= e["died"]), now)
            lo, hi = _age(b, until, year)
            row.update(age=_years(lo, hi) if hi >= 0 else "not born yet", source=b["source"])
            row["from"] = b["text"]
        people.append(row)
    people.sort(key=lambda r: (not r["age"], -r["on_page"], r["name"].lower()))
    days, total = [], 0
    if cal and dated:
        lo, hi = min(d for _, d in dated), max(d for _, d in dated)
        for e in _people(st):
            b = births.get(e["id"])
            if not b or not b.get("month") or not _seen(e):
                continue
            k = max(0, math.ceil((math.floor(lo) - b["hi"]) / year))
            while b["hi"] + k * year <= hi and total < 2000:
                at = b["hi"] + k * year
                died = e["died"] and Story.is_dead(e) and next((d for ch, d in reversed(dated) if ch <= e["died"]), None)
                if died and at > died:
                    break
                on = [ch for ch, d in dated if math.floor(d) == at]
                before = [ch for ch, d in dated if math.floor(d) < at]
                days.append({"id": e["id"], "name": e["name"], "age": k, "date": cal.date(at)["text"], "at": at,
                             "chs": on[:6], "between": [max(before), next((ch for ch, d in dated if math.floor(d) > at), 0)]
                             if before and not on else []})
                k, total = k + 1, total + 1
        days.sort(key=lambda r: r["at"])
    return {"n": n, "calendar": c, "suggest": None if c else _suggest(st), "chapters": rows, "dated": len(dated),
            "today": cal.date(now)["text"] if cal and now is not None else "", "day": now, "year_days": year,
            "people": people[:400], "birthdays": days[-200:], "birthdays_total": len(days)}


@action("lore.calendar_set")
def calendar_set(ctx, path: str, calendar=None) -> dict:
    """Save the story's calendar; None takes it away (birth dates and marks stay)."""
    book = ctx.book(path)
    if calendar is None:
        _save(book, "calendar-story", lambda cur: cur.pop("calendar", None))
        return {"ok": True}
    if not isinstance(calendar, dict) or not isinstance(calendar.get("months"), list) or not isinstance(calendar.get("start"), dict):
        raise ValueError("The calendar needs months and a start date")
    if not 1 <= len(calendar["months"]) <= 60:
        raise ValueError("A year has 1 to 60 months here")
    months = []
    for i, m in enumerate(calendar["months"], 1):
        if not isinstance(m, dict):
            raise ValueError(f"Month {i} needs a name and its days")
        season = m.get("season") or ""
        months.append({"name": _short_text(m.get("name") or "", f"a name for month {i}", 40),
                       "days": _whole(m.get("days"), f"The days of month {i}", 1, 1000),
                       "season": " ".join(str(season).split())[:40]})
    names = [m["name"].lower() for m in months]
    if len(set(names)) < len(names):
        raise ValueError("Two months have the same name")
    s = calendar["start"]
    month = _whole(s.get("month"), "The start month", 1, len(months))
    start = {"year": _whole(s.get("year"), "The start year", -1000000, 1000000), "month": month,
             "day": _whole(s.get("day"), "The start day", 1, months[month - 1]["days"])}
    zero = calendar.get("start_day")
    if zero is None or isinstance(zero, bool) or not is_number(zero) or not abs(zero) <= 10000000:
        raise ValueError("The day number of the start must be a number")
    new = {"months": months, "start": start, "start_day": zero}

    def change(cur):
        cur["calendar"] = new
    _save(book, "calendar-story", change)
    return {"ok": True}


@action("lore.birth_set")
def birth_set(ctx, path: str, who: str, birth=None) -> dict:
    """birth: {year, month, day}, or {age, ch} with an optional {month, day}; None forgets it."""
    st, book = ctx.story(path), ctx.book(path)
    who = str(who)
    if birth is not None:
        if who not in st.entities or st.entities[who]["type"] != "character":
            raise ValueError("Pick a character of this book")
        if not isinstance(birth, dict):
            raise ValueError("Give a birth date, or an age at a chapter")
        cal = _clean_calendar(_load(book, "calendar-story").get("calendar"))
        new = {}
        if birth.get("month") is not None or birth.get("day") is not None or birth.get("year") is not None:
            if not cal:
                raise ValueError("Save a calendar first, then birth dates can be used")
            new["month"] = _whole(birth.get("month"), "The birth month", 1, len(cal["months"]))
            new["day"] = _whole(birth.get("day"), "The birth day", 1, cal["months"][new["month"] - 1]["days"])
        if birth.get("year") is not None:
            new["year"] = _whole(birth["year"], "The birth year", -1100000, 1100000)
        else:
            new["age"] = _whole(birth.get("age"), "The age", 0, 100000)
            new["ch"] = _whole(birth.get("ch"), "The chapter", 1, 1000000)
            if new["ch"] not in dict(_dated(st)):
                raise ValueError(f"Chapter {new['ch']} has no day in its fact file, so an age can't be counted from it")

    def change(cur):
        part = dict(cur["births"]) if isinstance(cur.get("births"), dict) else {}
        part.pop(who, None)
        if birth is not None:
            part[who] = new
        cur["births"] = part
    _save(book, "calendar-story", change)
    return {"ok": True}


# what the text says about time ------------------------------------------------------------------------------------------
_ONES = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen " \
        "eighteen nineteen".split()
_TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split()
_NUMS = {w: i + 1 for i, w in enumerate(_ONES)} | {w: 20 + 10 * i for i, w in enumerate(_TENS)}
_NUM = r"(?:\d{1,5}|(?:" + "|".join(_TENS) + r")(?:[- ](?:" + "|".join(_ONES[:9]) + r"))?|(?:" + "|".join(_ONES[::-1]) + \
       r")(?: hundred)?|a hundred)"
_JUST = r"(?:only |just |barely |now |still |already )?"
_SPAN = re.compile(rf"(?:(?:and |so )?(?:then,? )?(?:it was )?(?:exactly |just |only )?)({_NUM}|a|an) (day|night|week|month|year)s?"
                   r" (?:later|after that|passed|went by|had gone by|slipped by)\b", re.I)
_VAGUE = re.compile(r"\b(?:would|will|had|since|than|ago|until|if|when|remember\w*|dream\w*|every|each|once|or|maybe|perhaps|"
                    r"about|almost|nearly|around|roughly|over|under|more|less|least|most|not|never|before)\b", re.I)
_AGE_NOT = re.compile(r"\b(?:when|if|since|ago|before|until|till|after|remember\w*|memor\w*|once|dream\w*|portrait|picture|"
                      r"photo\w*|look\w*|seem\w*|almost|nearly|about|around|roughly|over|under|least|most|not|never|would|will|"
                      r"going to|next|last|pretend\w*|claim\w*|lied|lying|lie|as if|as though|like|first time|story|told|"
                      r"maybe|perhaps|or|then|had|might|could|may|than|soon|thought|guess\w*|back|years earlier|n't)\b|n't\b", re.I)
_SENT = re.compile(r"[^.!?\n]*(?:[.!?]+[\"')]*|\n|$)")


def _number(w: str) -> int | None:
    w = w.lower().strip()
    if w.isdigit():
        return int(w)
    if w in ("a", "an"):
        return 1
    if w == "a hundred":
        return 100
    if w.endswith(" hundred"):
        return 100 * _NUMS.get(w[:-8], 0) or None
    parts = re.split(r"[- ]", w)
    vals = [_NUMS.get(p) for p in parts]
    return None if None in vals else sum(vals)


def _quoted(text: str, at: int) -> bool:
    """Is `at` inside double quotes, counting from the paragraph's start?"""
    return text.count('"', 0, at) % 2 == 1


def _age_rules(names: dict[str, str]):
    if not names:
        return []
    who = "(" + "|".join(re.escape(k) for k in sorted(names, key=len, reverse=True)) + ")"
    return [("is", re.compile(rf"(?<![\w-]){who} (is|was) {_JUST}({_NUM}) years old\b", re.I)),
            ("turned", re.compile(rf"(?<![\w-]){who} (turned|turns) {_JUST}({_NUM})(?: years old)?(?= today| this |[.,;!])", re.I)),
            ("of", re.compile(rf"\b({_NUM})-year-old {who}(?![\w-])", re.I))]


def _claims(body: str, rules, names: dict[str, str]) -> list[dict]:
    """What a chapter's text says outright about passed time and ages: [{what, num, unit, who, s, e, first}]."""
    out = []
    first = True
    for m in re.finditer(r"[^\n]+", body.translate(_CURLY)):
        para, base = m[0], m.start()
        lead = len(para) - len(para.lstrip())
        text = para.lstrip()
        if not text or text[0] in "#>|" or not re.search(r"\w", text):
            continue
        if text[0] not in "*_\"" and re.search(r"later|after that|passed|by\b", text[:80], re.I):
            sm = _SPAN.match(text)
            if sm:
                sent = _SENT.match(text)[0]
                num = _number(sm[1])
                if num and not _VAGUE.search(sent):
                    out.append({"what": "span", "num": num, "unit": sm[2].lower(), "who": "", "s": base + lead,
                                "e": base + lead + len(sent.rstrip()), "first": first})
        first = False
        if "year" in para or "turn" in para:
            for how, rx in rules:
                for am in rx.finditer(para):
                    who, num = (am[1], am[3]) if how != "of" else (am[2], am[1])
                    s = next((x for x in _SENT.finditer(para) if x.start() <= am.start() < x.end()), None)
                    if s is None or _AGE_NOT.search(s[0]):
                        continue
                    if _quoted(para, am.start()) and not (how == "is" and am[2].lower() == "is"):
                        continue
                    if not _quoted(para, am.start()) and how == "is" and am[2].lower() == "is" and s[0].count('"') % 2:
                        continue
                    num = _number(num)
                    if num is not None:
                        cut = len(s[0]) - len(s[0].lstrip())
                        out.append({"what": "age", "num": num, "unit": "", "who": names[who.lower()],
                                    "s": base + s.start() + cut, "e": base + s.start() + len(s[0].rstrip()), "first": False})
    return out


_CLAIMS: dict[str, tuple] = {}
SCAN_SECONDS = 0.55


def _key(what: str, ch: int, quote: str) -> str:
    return hashlib.sha1(f"{what}|{ch}|{quote}".encode("utf-8", "replace")).hexdigest()[:14]


def _judge_span(c: dict, day, prev, nxt, year: int) -> str | None:
    """A plain sentence when the recorded days contradict "three days later", else None."""
    unit = c["unit"]
    days = c["num"] * {"day": 1, "night": 1, "week": 7, "month": max(1, round(year / 12)), "year": year}[unit]
    slack = 1 if unit in ("day", "night") else max(2, round(days * 0.2))
    if c["first"]:
        if prev is None:
            return None
        gap = day - prev[1]
        if gap < days - slack or gap > 3 * days + 30:
            return f"The fact files put {_say(gap)} {'day' if gap == 1 else 'days'} between chapter {prev[0]} and this one."
        return None
    if prev is None or nxt is None:
        return None
    gap = nxt[1] - prev[1]
    if gap < days - slack:
        return f"The fact files put only {_say(gap)} {'day' if gap == 1 else 'days'} between chapter {prev[0]} and chapter {nxt[0]}."
    return None


@action("lore.calendar_text")
def calendar_text(ctx, path: str, n: int | None = None, frm: int = 0) -> dict:
    """Places where the text and the recorded days disagree, from chapter `frm` on for about half a second; `next` is
    where to go on (None at the end). Silent whenever a sentence can mean something else."""
    st, n = _story_at(ctx, path, n)
    book = ctx.book(path)
    frm = _whole(frm, "The chapter", 0, 10 ** 7)
    conf = _load(book, "calendar-story")
    c = _clean_calendar(conf.get("calendar"))
    cal = _Cal(c) if c else None
    year = cal.year if cal else YEAR_DEFAULT
    births = _births(st, conf, cal)
    fine = conf.get("fine") if isinstance(conf.get("fine"), dict) else {}
    names = {k: v for k, v in _by_name(st, {"character"}).items() if len(k) > 1 and v in births}
    rules = _age_rules(names)
    sig = hashlib.sha1(repr(sorted(names.items())).encode("utf-8", "replace")).hexdigest()
    dated = _dated(st)
    where = {ch: i for i, (ch, _) in enumerate(dated)}
    from .reading import _u16
    files, bad, out, nxt = book.chapter_files(), {}, [], None
    t0 = time.perf_counter()

    def add(what, ch, quote, why, s=None):
        quote = " ".join(quote.split())[:300]
        k = _key(what, ch, quote)
        out.append({"key": k, "what": what, "ch": ch, "quote": quote, "why": why, "s": s, "fine": k in fine})

    def ages(who, num, ch, quote, s=None):
        b = births.get(who)
        if not b or (b["source"] == "you" and b["entry"].get("ch") == ch and b["entry"].get("age") == num):
            return
        lo, hi = _age(b, dated[where[ch]][1], year)
        if not lo <= num <= hi:
            add("age", ch, quote, f"{_name(st, who)} should be {_years(lo, hi)} here ({b['text']})." if hi >= 0 else
                f"{_name(st, who)} is not born yet here ({b['text']}).", s)

    facts: dict[int, list] = {}
    for e in st.entities.values():
        if e["id"] in births:
            nm = "|".join(re.escape(_plain(x)) for x in [e["name"], *e["aliases"]] if x)
            rx = re.compile(rf"(?:(?:{nm}|he|she|they) (?:is|was|turned|turns|are|were) )?{_JUST}({_NUM}) years old\b|"
                            rf"(?:aged?:? )({_NUM})\b(?! to)", re.I)
            for x in e["facts"]:
                m = rx.match(_plain(x["text"]))
                if m and not _AGE_NOT.search(re.split(r"[.;]", _plain(x["text"]))[0]):
                    facts.setdefault(x["ch"], []).append((e["id"], _number(m[1] or m[2]), x["text"]))
            for h in e["history"]:
                if h["field"].lower() == "age" and is_number(h["new"]):
                    facts.setdefault(h["ch"], []).append((e["id"], int(h["new"]), f"age: {_say(h['new'])}"))
    for i, (ch, day) in enumerate(dated):
        if ch < frm:
            continue
        if time.perf_counter() - t0 > SCAN_SECONDS:
            nxt = ch
            break
        prev, after = dated[i - 1] if i else None, dated[i + 1] if i + 1 < len(dated) else None
        x = st.chapters[ch]
        for who, num, text in facts.get(ch, ()):
            if num is not None:
                ages(who, num, ch, text)
        sm = _SPAN.match(_plain(x["summary"]))
        if sm and not _VAGUE.search(_SENT.match(_plain(x["summary"]))[0]) and _number(sm[1]):
            why = _judge_span({"num": _number(sm[1]), "unit": sm[2].lower(), "first": True}, day, prev, after, year)
            if why:
                add("span", ch, _SENT.match(_plain(x["summary"]))[0], why)
        if cal and x["date"]:
            why = _judge_label(str(x["date"]), cal.date(day), cal)
            if why:
                add("date", ch, str(x["date"]), why)
        p = files.get(ch)
        if p is None:
            continue
        try:
            z = p.stat()
            stamp = (z.st_mtime_ns, z.st_size, sig)
        except OSError as exc:
            log_unless_gone("calendar_text", exc)
            continue
        hit = _CLAIMS.get(str(p))
        if not hit or hit[0] != stamp:
            body, _, why = loose_chapter(book, ch)
            got = []
            for cl in _claims(body or "", rules, names):
                got.append({**cl, "quote": body[cl["s"]:cl["e"]], "s": _u16(body, cl["s"])})
            if len(_CLAIMS) > 6000:
                _CLAIMS.clear()
            hit = (stamp, got, why)
            if body is not None:                               # one that could not be opened is tried again next time
                _CLAIMS[str(p)] = hit
        if hit[2]:
            bad[ch] = hit[2]
        for cl in hit[1]:
            if cl["what"] == "age":
                ages(cl["who"], cl["num"], ch, cl["quote"], cl["s"])
            else:
                why = _judge_span(cl, day, prev, after, year)
                if why:
                    add("span", ch, cl["quote"], why, cl["s"])
    return {"n": n, "warnings": out, "next": nxt, "bad": bad_note(bad), "chapters": len(dated)}


def _judge_label(label: str, d: dict, cal: _Cal) -> str | None:
    low = _plain(label).lower()
    said = []
    years = re.findall(r"\byear (-?\d{1,7})\b", low)
    if len(years) == 1 and int(years[0]) != d["year"]:
        said.append("year")
    names = [m["name"].lower() for m in cal.months]
    months = {x for x in names if re.search(rf"(?<!\w){re.escape(x)}(?!\w)", low) and not (x == "may" and "may " in low
                                                                                           and not re.search(r"\d", low))}
    if len(months) == 1 and months != {names[d["month"] - 1]}:
        said.append("month")
    mine = {m["season"].lower() for m in cal.months if m["season"]}
    alias = {"fall": "autumn"} if "autumn" in mine else {}
    seasons = {alias.get(w, w) for w in mine | set(alias) if re.search(rf"(?<!\w){re.escape(w)}(?!\w)", low)}
    if len(seasons) == 1 and d["season"] and seasons != {d["season"].lower()} \
            and not re.search(r"\b(?:early|late|end|start|last|first|almost|before|after)\b", low):
        said.append("season")
    return f"By the calendar this chapter is on {d['text']}{', ' + d['season'] if d['season'] else ''}." if said else None


@action("lore.fine_set")
def fine_set(ctx, path: str, key: str, fine: bool = True, ch: int = 0, quote: str = "") -> dict:
    """Mark a warning of the calendar as fine, or take the mark away."""
    if not re.fullmatch(r"[0-9a-f]{14}", str(key)):
        raise ValueError("That warning is not known")
    ch, quote = _whole(ch, "The chapter", 0, 10 ** 7), " ".join(str(quote).split())[:300]

    def change(cur):
        part = dict(cur["fine"]) if isinstance(cur.get("fine"), dict) else {}
        part.pop(key, None)
        if fine:
            part[key] = {"ch": ch, "quote": quote}
        cur["fine"] = part
    _save(ctx.book(path), "calendar-story", change)
    return {"ok": True}


# ---- 5 the power plan beside the power written -------------------------------------------------------------------------
RANK_FIELDS = re.compile(r"realm|level|rank|stage|tier|step|grade|class|ladder|rung|order", re.I)
_SPLIT_TO = re.compile(r"\s+to\s+|\s*(?:→|->|=>|>)\s*", re.I)
_RUNG = re.compile(r"^(.*?)[\s,(:-]*(?:(?:level|stage|layer|rank|step|star|lv\.?|tier)\s*)?(\d{1,4})\)?$", re.I)


def _rung(v) -> tuple[str, int] | None:
    """("Iron Body", 3) from "Iron Body 3" or "Iron Body, stage 3"; ("", 12) from 12 or "Level 12"."""
    if is_number(v) and not isinstance(v, bool):
        return "", int(v)
    text = _plain(v or "").strip(" .;")
    if not text or len(text) > 80:
        return None
    m = _RUNG.match(text)
    if m:
        base = re.sub(r"\b(?:level|stage|layer|rank|step|lv|tier)$", "", m[1].strip(" ,(:-"), flags=re.I).strip()
        return base, int(m[2])
    return (text, 0) if len(text) <= 40 else None


def _ladder(st: Story) -> tuple[list[str], str]:
    """(rung names from the book's `systems` card, lowest first, and that card's name); ([], "") when no card lists them."""
    for e in st.entities.values():
        if e["type"] != "system":
            continue
        for f, v in e["fields"].items():
            if RANK_FIELDS.search(str(f)):
                got = [str(k) for k in v] if isinstance(v, dict) else _parts(v) if isinstance(v, list) else \
                    re.split(r"\s*(?:→|->|=>|>)\s*|\s*,\s*", str(v)) if isinstance(v, str) else []
                got = [x.strip() for x in got if x.strip()]
                if len(got) > 1:
                    return got[:200], e["name"]
        lines = e["body"].splitlines()
        for i, ln in enumerate(lines):
            chain = [x.strip(" *_.`-") for x in re.split(r"\s*(?:→|->|=>|>)\s*", re.sub(r"^\s*(?:[^:>]{0,40}:)", "", ln))]
            if len(chain) > 2 and not ln.lstrip().startswith(">") and all(0 < len(x) <= 40 for x in chain):
                return chain[:200], e["name"]
            if not RANK_FIELDS.search(ln) or len(ln) > 120:
                continue
            got = []
            for nx in lines[i + 1:]:
                m = re.match(r"\s*(?:[-*+]|\d+[.)])\s+(.+)", nx)
                if m:
                    got.append(re.split(r"\s*(?::|\s-\s|\(|,|\.\s)", re.sub(r"[*_`]", "", m[1]))[0].strip(" ."))
                elif nx.strip():
                    break
            got = [x for x in got if 0 < len(x) <= 40]
            if len(got) > 1:
                return got[:200], e["name"]
    return [], ""


class _Rungs:
    """Heights of the levels: the systems card's order, then the order the levels appeared in."""

    def __init__(self, order: list[str]):
        self.names, self.at, self.sub = [], {}, {}
        for x in order:
            r = _rung(x)
            self.add((r[0] or x) if r else x)

    def add(self, base: str) -> str:
        k = base.lower()
        if k not in self.at:
            self.at[k] = len(self.names)
            self.names.append(base)
            self.sub[k] = 0
        return k

    def meet(self, rung) -> None:
        k = self.add(rung[0])
        self.sub[k] = max(self.sub[k], rung[1])

    def build(self) -> None:
        self.floor, h = {}, 0
        for name in self.names:
            k = name.lower()
            self.floor[k] = h
            h += max(1, self.sub[k])
        self.top = h - 1

    def height(self, rung) -> int:
        k = rung[0].lower()
        return self.floor[k] + max(0, min(rung[1], max(1, self.sub[k])) - 1)

    def labels(self) -> list[str]:
        out = []
        for name in self.names:
            subs = self.sub[name.lower()]
            out += [f"{name} {i + 1}".strip() for i in range(subs)] if subs else [name]
        return out


def _level_series(st: Story) -> list[dict]:
    out = []
    for e in st.entities.values():
        if e["type"] != "character" or e["id"] == READER or not _seen(e):
            continue
        for f, vals in _values(e).items():
            vals = [(c, v, t) for c, v, t in vals if v is not None and not isinstance(v, (dict, list, bool)) and _rung(v)]
            if vals and _kind(f, [v for _, v, _ in vals]) == "level":
                out.append({"id": e["id"], "name": e["name"], "field": f, "vals": vals, "ups": sum(1 for c, *_ in vals if c),
                            "main": bool({"protagonist", "mc", "main", "hero"} & {t.lower() for t in e["tags"]}),
                            "seen": len(e["appearances"]), "chief": 0 if re.search(r"realm|level|rank|cultivation", f, re.I) else 1})
    out.sort(key=lambda s: (not s["main"], s["chief"], -s["ups"], -s["seen"], s["name"].lower(), s["field"]))
    return out


def _planned(text) -> tuple[tuple | None, tuple | None]:
    """(from, to) of a plan line such as "Mortal to Iron Body 1"."""
    parts = [x for x in _SPLIT_TO.split(_plain(text or "")) if x.strip()]
    if len(parts) < 2:
        return None, None
    ends = [_rung(re.split(r"[;,.(]\s", parts[i])[0]) for i in (0, -1)]
    return ends[0], ends[1]


@action("lore.power_plan")
def power_plan(ctx, path: str, n: int | None = None, field: str = "") -> dict:
    """The planned level at the end of each arc and the level the chapters gave, on one ladder."""
    st, n = _story_at(ctx, path, n)
    book = ctx.book(path)
    series = _level_series(st)
    cur = next((s for s in series if s["id"] + "|" + s["field"] == field), series[0] if series else None)
    own = _load(book, "power-plan").get("targets")
    own = own if isinstance(own, dict) else {}
    mine = own.get(cur["id"] + "|" + cur["field"]) if cur else {}
    mine = mine if isinstance(mine, dict) else {}
    lead = bool(cur) and cur is series[0]
    order, system = _ladder(st) if cur else ([], "")
    points = [(c, _rung(v), v, t) for c, v, t in cur["vals"]] if cur else []
    numeric = all(p[1][0] == "" for p in points)
    heard = {p[1][0].lower() for p in points}
    if not numeric:
        heard |= {(_rung(x) or (x, 0))[0].lower() for x in order}
    rows, plan_from = [], None
    for a in book.outline()["arcs"]:
        text = a.get("power_change")
        start, end = _planned(text) if lead else (None, None)
        if not any(x and x[0].lower() in heard for x in (start, end)):
            start = end = None                                 # "servant to spy" is no step on this ladder
        heard |= {x[0].lower() for x in (start, end) if x}
        if plan_from is None and start:
            plan_from = (a["chapters"][0], start)
        said = mine.get(a["id"])
        rows.append({"id": a["id"], "title": str(a.get("title") or a["id"]), "from": a["chapters"][0], "to": a["chapters"][1],
                     "plan": _say(text) if text else "", "set": said if isinstance(said, str) else "",
                     "_t": _rung(said) if isinstance(said, str) else end})
    if not cur:
        for r in rows:
            r.pop("_t")
        return {"n": n, "series": [], "arcs": rows, "rungs": [], "field": "", "sentence": "", "xs": [], "plan": [], "real": [],
                "system": "", "unread": []}
    ladder = _Rungs([] if numeric else order)
    known = [p[1] for p in points] + ([plan_from[1]] if plan_from else []) + [r["_t"] for r in rows if r["_t"]]
    unread = []
    if numeric:                                                # plain numbers: the height is the number itself
        def height(r):
            return r[1] if r[0] == "" else None
    else:
        for r in known:
            if r[0]:
                ladder.meet(r)
        ladder.build()

        def height(r):
            return ladder.height(r) if r[0].lower() in ladder.floor else None
    targets = []
    for r in rows:
        t = r.pop("_t")
        h = height(t) if t else None
        r["target"] = (f"{t[0]} {t[1]}".strip() if t[1] or not t[0] else t[0]) if t and h is not None else ""
        if t and h is None or (not t and (r["set"] or (lead and r["plan"]))):
            unread.append(r["id"])
        if h is not None:
            targets.append((r["to"], h))
        at = [height(p[1]) for p in points if p[0] <= r["to"]]
        r["reached"] = _say([p[2] for p in points if p[0] <= r["to"]][-1]) if at and r["from"] <= n else ""
        r["diff"] = at[-1] - h if h is not None and at and at[-1] is not None and r["to"] <= n else None
    if plan_from and targets and plan_from[0] < targets[0][0] and height(plan_from[1]) is not None:
        targets.insert(0, (plan_from[0], height(plan_from[1])))
    elif targets and points and height(points[0][1]) is not None and targets[0][0] > 1:
        targets.insert(0, (max(1, points[0][0]), height(points[0][1])))
    targets = sorted(dict(targets).items())
    end = max([n, *(c for c, _ in targets)], default=n)
    xs = sorted({1, max(1, n), end, *(c for c, _ in targets), *(max(1, p[0]) for p in points if p[0] <= n),
                 *range(1, end + 1, max(1, end // 160))}) if end else []

    def planned(c):
        if not targets or c < targets[0][0] or c > targets[-1][0]:
            return None
        for (a, x), (b, y) in zip(targets, targets[1:]):
            if a <= c <= b:
                return x + (y - x) * (c - a) / (b - a)
        return targets[-1][1] if c == targets[-1][0] else None

    def real(c):
        got = [height(p[1]) for p in points if p[0] <= c]
        return got[-1] if got and c <= n else None
    sentence, diff = "", None
    if n and targets:
        want, have = planned(n), real(n)
        if want is not None and have is not None:
            diff = have - want
            gap = round(abs(diff))
            sentence = f"On plan at chapter {n}." if not gap else \
                f"{gap} level{'' if gap == 1 else 's'} {'ahead of' if diff > 0 else 'behind'} the plan at chapter {n}."
        elif n > targets[-1][0]:
            sentence = f"The plan ends at chapter {targets[-1][0]}."
    return {"n": n, "series": [{"key": s["id"] + "|" + s["field"], "name": s["name"], "field": s["field"], "ups": s["ups"]} for s in series[:200]],
            "field": cur["id"] + "|" + cur["field"], "id": cur["id"], "name": cur["name"], "label": cur["field"].replace("_", " "),
            "now": _say(points[-1][2]), "arcs": rows, "numeric": numeric, "rungs": [] if numeric else ladder.labels()[:2000],
            "names": [] if numeric else ladder.names[:200], "system": system, "xs": xs,
            "plan": [None if planned(c) is None else round(planned(c), 2) for c in xs], "real": [real(c) for c in xs],
            "sentence": sentence, "diff": diff, "lead": lead, "unread": unread, "has_plan": bool(targets)}


@action("lore.power_target_set")
def power_target_set(ctx, path: str, field: str, arc: str, target: str = "", fresh: bool = False) -> dict:
    """The level somebody should have at the end of an arc; an empty target goes back to the outline's own line. A level
    nothing names yet is not saved but asked about ({unknown}): it may be a typo. `fresh` = yes, it is a new level."""
    st, book = ctx.story(path), ctx.book(path)
    who, _, f = str(field).partition("|")
    if who not in st.entities or not f:
        raise ValueError("Pick a character and a level of this book")
    if str(arc) not in {a["id"] for a in book.outline()["arcs"]}:
        raise ValueError("That arc is not in the outline")
    target = "" if target is None or (isinstance(target, str) and not target.strip()) else \
        _short_text(str(target) if is_number(target) and not isinstance(target, bool) else target, "the level", 80)
    if target and not _rung(target):
        raise ValueError("Write the level as in the book, such as \"Iron Body 3\" or a number")
    if target and not fresh:
        plan, rung = power_plan(ctx, path, field=field), _rung(target)
        if plan["field"] == field and not plan["numeric"] and rung[0].lower() not in {x.lower() for x in plan["names"]}:
            return {"ok": False, "unknown": rung[0] or target}
        if plan["field"] == field and plan["numeric"] and rung[0]:
            raise ValueError("This character's level is a number, so write a number here")

    def change(cur):
        cur["targets"] = dict(cur["targets"]) if isinstance(cur.get("targets"), dict) else {}
        part = cur["targets"].get(who + "|" + f)
        part = dict(part) if isinstance(part, dict) else {}
        part.pop(str(arc), None)
        if target:
            part[str(arc)] = target
        cur["targets"][who + "|" + f] = part
    _save(book, "power-plan", change)
    return {"ok": True}
