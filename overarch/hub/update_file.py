"""The signed file that names the newest installer: what it has to look like, and whether it is news for this PC.
Touches no file and no network. The signature is proved before anything in the content is taken apart."""
from __future__ import annotations

import base64
import json
import re
import unicodedata

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

NAME = "Overarch.Update.txt"
LIMIT = 16_384
FIRST = b"overarch-update-v1"
PAIR = rb"[a-z0-9-]{1,16} [A-Za-z0-9+/]{86}=="
SHAPE = re.compile(FIRST + rb"\n(" + PAIR + rb"(?: " + PAIR + rb"){0,2})\n([A-Za-z0-9+/]+={0,2})\n")
NUMBER = re.compile(r"[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}")
LICENCE = re.compile(r"[0-9]{1,4}(?:\.[0-9]{1,4}){0,3}")
APP = re.compile(r"[a-z][a-z0-9-]{0,30}")
MOST = {"size": 2_000_000_000, "space": 100_000_000_000}


class Bad(ValueError):
    """Why a file is not believed."""


def number(version) -> tuple[int, ...]:
    """1.10.2 as (1, 10, 2), to compare. () for anything else, which is below every number."""
    return tuple(map(int, version.split("."))) if type(version) is str and NUMBER.fullmatch(version) else ()


def licence(version) -> bool:
    """Whether this is the number of a licence: 1.1. One to four parts; two are the same only if they are written the same."""
    return type(version) is str and LICENCE.fullmatch(version) is not None


def _need(ok: bool, why: str) -> None:
    if not ok:
        raise Bad(why)


def _once(pairs: list) -> dict:
    d = dict(pairs)
    _need(len(d) == len(pairs), "a field stands there twice")
    return d


def _no_number(text: str):
    raise Bad(f"{text} is no number")


def _plain(line) -> bool:
    """One short line without control, line-break or direction characters, or half of a letter."""
    return type(line) is str and 1 <= len(line) <= 140 and not any(unicodedata.category(c) in ("Cc", "Cf", "Zl", "Zp", "Cs") for c in line)


def _signed(raw: bytes, keys: dict) -> bytes:
    """The content as it stands in the file, once one known key has signed it."""
    _need(type(raw) is bytes and len(raw) <= LIMIT, "it is too long")
    m = SHAPE.fullmatch(raw)
    _need(m is not None, "it does not have the right form")
    words = m[1].decode("ascii").split(" ")
    pairs = list(zip(words[::2], words[1::2]))
    _need(len({k for k, _ in pairs}) == len(pairs), "a key stands there twice")
    known = [(keys[k], s) for k, s in pairs if k in keys]
    _need(bool(known), "no known key has signed it")
    for key, signature in known:
        try:
            Ed25519PublicKey.from_public_bytes(base64.b64decode(key, validate=True)).verify(base64.b64decode(signature, validate=True), FIRST + b"\n" + m[2])
            return m[2]
        except (InvalidSignature, ValueError):  # a wrong one beside a good one is passed over; none good is said below
            continue
    raise Bad("the signature is wrong")


def _content(text: bytes) -> dict:
    d = json.loads(base64.b64decode(text, validate=True).decode("utf-8"), object_pairs_hook=_once, parse_constant=_no_number)
    _need(type(d) is dict, "the content is no list of fields")
    _need(d.get("for") == "overarch-suite", "it is for something else")
    _need(bool(number(d.get("version"))), "the version is no number")
    _need(type(d.get("made")) is str and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", d["made"]) is not None, "the date is wrong")
    for name, most in MOST.items():
        _need(type(d.get(name)) is int and 1 <= d[name] <= most, f"{name} is wrong")
    _need(type(d.get("sha256")) is str and re.fullmatch(r"[0-9a-f]{64}", d["sha256"]) is not None, "the checksum is wrong")
    apps, news = d.get("apps"), d.get("news")
    _need(type(apps) is dict and 1 <= len(apps) <= 50 and all(APP.fullmatch(k) and number(v) for k, v in apps.items()), "the apps are wrong")
    _need(apps.get("overarch") == d["version"], "the version is not Overarch's")
    _need(type(news) is list and 1 <= len(news) <= 8 and all(map(_plain, news)), "the news are wrong")
    _need("licence" not in d or licence(d["licence"]), "the licence's number is wrong")
    # without that field nobody knows which licence comes with it: "" is never an accepted one, so it is never installed without the pages
    return {**{k: d[k] for k in ("version", "made", "size", "sha256", "space", "apps", "news")}, "licence": d.get("licence", "")}


def read(raw: bytes, keys: dict) -> tuple[dict | None, str]:
    """(the checked content, "") or (None, why not). Never raises: whatever is wrong with a file, it is no update."""
    try:
        return _content(_signed(raw, keys)), ""
    except Exception as e:
        return None, str(e) if isinstance(e, Bad) else type(e).__name__


def newer(content: dict, installed: dict, highest: str) -> dict:
    """{"news": whether to tell the person, "old": below a version that was seen before, "ahead": ids of apps that are newer
    here}. installed: the installer's list (installed.json)."""
    have = {k: number(a.get("version")) for k, a in installed["apps"].items()}
    old = number(content["version"]) < number(highest)
    ahead = [k for k, v in content["apps"].items() if have.get(k, ()) > number(v)]
    behind = any(have[k] < number(v) if k in have else k not in installed["known"] for k, v in content["apps"].items())
    return {"news": behind and not ahead and not old, "old": old, "ahead": ahead}
