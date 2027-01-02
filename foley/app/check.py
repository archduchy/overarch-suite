"""What the page may ask for: a fixed list of names, each with a check of its arguments. Everything else is ignored.
The window's own messages (size, drag, theme, motion, text menu, text size, what is kept, files dragged out) are the suite
kit's and are checked in suitewin.py and suiteparts.py."""
from __future__ import annotations

import re

from .store import GROUPS, LENGTHS, SIZES, SORTS, TYPES

ID_MAX = 1 << 53
NONE = {"info", "quiet", "projects", "pick_folder", "send_state", "send_stop", "sent_open", "scan_start", "scan_stop", "scan_state",
        "settings_open", "heard_clear", "source_add", "look_start", "look_stop", "look_state", "look_result"}


def num(v) -> bool:
    return type(v) is int and 0 < v < ID_MAX


def ids(v, most=500) -> bool:
    return type(v) is list and 0 < len(v) <= most and all(num(x) for x in v)


def when(v) -> bool:
    return type(v) in (int, float) and 0 < v < 1e11


def places(v) -> bool:
    return type(v) is list and 0 < len(v) <= 500 and all(place(x) for x in v)


def place(v) -> bool:
    return type(v) is int and 0 <= v < 100_000


def text(v, most=300) -> bool:
    return type(v) is str and len(v) <= most and not re.search(r"[\x00-\x1f]", v)


def source(v) -> bool:
    return type(v) is str and re.fullmatch(r"[a-z0-9][a-z0-9-]{0,30}", v) is not None


def coll(v) -> bool:
    return v == "stars" or type(v) is str and re.fullmatch(r"[0-9]{1,12}", v) is not None


QUERY = {"text": lambda v: text(v, 200), "type": lambda v: v in TYPES, "source": lambda v: text(v, 40), "folder": lambda v: text(v, 400),
         "lic": lambda v: v in GROUPS, "length": lambda v: v in LENGTHS, "size": lambda v: v in SIZES, "coll": coll,
         "used": lambda v: text(v, 200), "sort": lambda v: v in SORTS, "heard": lambda v: v == "yes",
         "offset": lambda v: type(v) is int and 0 <= v < 1_000_000}


def query(q) -> bool:
    try:
        return type(q) is dict and all(k in QUERY and (v == "" and k != "offset" or QUERY[k](v)) for k, v in q.items())
    except TypeError:  # a list where a word belongs
        return False


LISTEN = {"volume": lambda v: type(v) is int and 0 <= v <= 100, "loop": lambda v: type(v) is bool, "follow": lambda v: type(v) is bool}


def listen(d) -> bool:
    return type(d) is dict and 0 < len(d) and all(k in LISTEN and LISTEN[k](v) for k, v in d.items())


RULES = {
    "listen": (listen,), "heard": (num,), "paths": (ids,), "copy_files": (ids,), "credits": (ids,),
    "find": (query,), "item": (num,), "folders": (lambda v: text(v, 40), lambda v: text(v, 400)), "thumbs": (lambda v: ids(v, 24),),
    "big": (num,), "sheet": (num,), "sound": (num,), "star": (ids, lambda v: type(v) is bool), "coll_new": (lambda v: text(v, 100), lambda v: v == [] or ids(v)),
    "coll_rename": (num, lambda v: text(v, 100)), "coll_delete": (num,), "coll_put": (num, ids, lambda v: type(v) is bool), "lost": (coll,),
    "source_rename": (source, lambda v: text(v, 100)), "source_remove": (source,), "look_add": (when, places), "look_reveal": (when, place),
    "reveal": (num,), "paper": (num,), "subfolders": (text, text), "plan": (ids, text, text),
    "send": (lambda v: type(v) is str and re.fullmatch(r"[0-9a-f]{24}", v) is not None,),
}


KNOWN = NONE | set(RULES)


def allowed(name, args) -> bool:
    if type(name) is not str or type(args) is not list:
        return False
    if name in NONE:
        return not args
    rules = RULES.get(name)
    try:
        return rules is not None and len(rules) == len(args) and all(bool(r(a)) for r, a in zip(rules, args))
    except TypeError:
        return False
