"""A project's colours and styles in the forms other tools take, and its credits as text. Standard library only."""
from __future__ import annotations

import json
import re

from .store import hex_of

LUAU_WORDS = frozenset("and break do else elseif end false for function if in local nil not or repeat return then true until while".split())
CSS_PLAIN = re.compile(r"-?\d+(?:\.\d+)?(?:px|rem|em|%|ms|s|deg|vw|vh)?")



def colours_only(rows: list[dict]) -> list[str]:
    return list(dict.fromkeys(r["value"] for r in rows if isinstance(r["value"], str) and hex_of(r["value"])))


def tree(rows: list[dict]) -> tuple[dict, list[str]]:
    """({"rarity": {"rare": row}}, the names left out because they are a value and a group at once)"""
    names = {r["name"].casefold() for r in rows}
    out, bad = {}, []
    for r in rows:
        parts = r["name"].split(".")
        if any(n.startswith(r["name"].casefold() + ".") for n in names):
            bad.append(r["name"])
            continue
        at = out
        for p in parts[:-1]:
            at = at.setdefault(next((k for k in at if k.casefold() == p.casefold()), p), {})
        at[parts[-1]] = {"row": r}
    return out, bad


def _leaf(d: dict):
    return d["row"] if set(d) == {"row"} and isinstance(d["row"], dict) and "value" in d["row"] and not isinstance(d["row"]["value"], dict) else None


def luau(d: dict) -> str:
    def go(d, deep):
        rows = []
        for k, v in d.items():
            k = k if re.fullmatch(r"[A-Za-z_]\w*", k) and k not in LUAU_WORDS else f'["{k}"]'
            r = _leaf(v)
            if r is None:
                rows += [f"{deep}{k} = {{", *go(v, deep + "\t"), f"{deep}}},"]
            else:
                x = r["value"]
                rows.append(f"{deep}{k} = " + (f"{x}" if not isinstance(x, str) else f'Color3.fromHex("{x}")' if hex_of(x) else json.dumps(x, ensure_ascii=False)) + ",")
        return rows
    return "\n".join(["return {", *go(d, "\t"), "}"])


def css(rows: list[dict]) -> str:
    def value(x):
        s = str(x)
        return s if not isinstance(x, str) or hex_of(s) or CSS_PLAIN.fullmatch(s) else json.dumps(s, ensure_ascii=False).replace("<", "\\3c ")
    return "\n".join([":root {", *(f"  --{r['name'].replace('.', '-')}: {value(r['value'])};" for r in rows), "}"])


def tokens(d: dict) -> str:
    """W3C design tokens, as Emboss's import_design_tokens reads them."""
    def go(d):
        out = {}
        for k, v in d.items():
            r = _leaf(v)
            if r is None:
                out[k] = go(v)
                continue
            x = r["value"]
            if isinstance(x, str) and hex_of(x):
                out[k] = {"$type": "color", "$value": x}
            elif isinstance(x, str) and (m := re.fullmatch(r"(-?\d+(?:\.\d+)?)(px|rem)", x)):
                out[k] = {"$type": "dimension", "$value": {"value": float(m[1]) if "." in m[1] else int(m[1]), "unit": m[2]}}
            else:
                out[k] = {"$type": "string" if isinstance(x, str) else "number", "$value": x}
        return out
    return json.dumps(go(d), ensure_ascii=False, indent=1)


# ---- credits -------------------------------------------------------------------------------------------------------------------
def known(v: str) -> bool:
    return " ".join(str(v or "").casefold().split()).rstrip(".") not in ("", "unknown", "?", "n/a", "none", "not known", "unclear", "tbd")


def _md(s: str) -> str:
    return re.sub(r"([\\`*_{}\[\]()<>#|~!])", r"\\\1", s)


def _link(s: str) -> str:
    return s if re.fullmatch(r"https?://[^\s<>\"']+", s or "") else ""


def credits(name: str, things: list[dict], markdown: bool, day: str) -> str:
    """The newest version of each thing, by licence; what has none comes last, under its own heading."""
    groups: dict = {}
    for t in things:
        v = t["versions"][-1]
        groups.setdefault(v["licence"] if known(v.get("licence")) else "", []).append((t, v))
    say = _md if markdown else str
    out = [f"# Credits: {_md(name)}" if markdown else f"Credits: {name}", "", f"{len(things)} things on the shelf, {day}."]
    for lic in sorted(groups, key=lambda x: (not x, x.casefold())):
        head = say(lic) if lic else "Licence unknown: clear these before release"
        out += ["", f"## {head}" if markdown else head, *([""] if markdown else ["-" * len(head)])]
        for t, v in sorted(groups[lic], key=lambda p: p[0]["name"].casefold()):
            link = _link(v.get("link", ""))
            out.append(f"- {say(t['name'])} ({t['kind']}), by {say(v['author']) if known(v.get('author')) else 'an unknown author'}, "
                       f"from {say(v['source']) if known(v.get('source')) else 'an unknown source'}" + (f", <{link}>" if link and markdown else f", {link}" if link else ""))
    return "\n".join(out) + "\n"
