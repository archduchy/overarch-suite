"""What the effect tools share: opening an effect with its pictures, and the sentences about what a preview can't show."""
from __future__ import annotations

import f_effect
import f_sim
from w_base import Bad, listed, many, name_of

THIN = "Roblox gives no formula for how low graphics thin particles out. Taken here: Rate x quality level / 10, measured by one user on the developer forum in 2022; at most 100 a second and emitter on phones is documented"


def nodes_of(a: dict, notes: list[str]) -> tuple[list, dict]:
    """(the nodes that were asked for, the whole file)"""
    try:
        d = f_effect.load(a["file"])
        nodes = f_effect.picked(d["nodes"], a["only"]) if a.get("only") else d["nodes"]
    except ValueError as e:
        raise Bad(f"{name_of(a['file'])}: {e}.") from None
    except OSError as e:
        raise Bad(f"{name_of(a['file'])} can't be read ({e.strerror}).") from None
    if a.get("only") and not nodes:
        raise Bad(f"Nothing in {name_of(a['file'])} matches “{a['only']}”. {inside(d['nodes'])}")
    if not nodes:
        raise Bad(f"{name_of(a['file'])} holds no emitter, beam, trail, light or attachment"
                  + (f" (only {', '.join(f'{n} {c}' for c, n in sorted(d['left_out'].items(), key=lambda x: -x[1])[:5])})" if d["left_out"] else "") + ".")
    notes += d["notes"]
    return nodes, d


def inside(nodes: list) -> str:
    tops = [n["name"] for n in nodes if not n["parent"]]
    if len(tops) == 1:
        tops = [n["name"] for n in nodes if n["parent"] == nodes[0]["id"]]
    tops = list(dict.fromkeys(tops))
    return f"It has: {', '.join(tops[:12])}{' ...' if len(tops) > 12 else ''}." if tops else ""


def effect_of(a: dict, notes: list[str], problems: list[str]) -> f_sim.Effect:
    nodes, d = nodes_of(a, notes)
    fx = sum(n["class"] in f_effect.V.EFFECT and n["class"] != "Attachment" for n in nodes)
    if fx > 400:
        raise Bad(f"{name_of(a['file'])} holds {fx} emitters, beams, trails and lights; 400 is the most for one call. Pick one effect with `only`. {inside(d['nodes'])}")
    tops, up = {}, {n["id"]: n["parent"] for n in nodes}
    for n in nodes:
        if n["class"] in f_effect.V.EFFECT and n["class"] != "Attachment":
            k = n["id"]
            while up.get(k):
                k = up[k]
            tops[k] = tops.get(k, 0) + 1
    if len(tops) > 1 and not a.get("only"):
        names = {n["id"]: n["name"] for n in nodes}
        notes.insert(0, f"{name_of(a['file'])} holds {len(tops)} things side by side, and they are taken together as one effect: {', '.join(names[k] for k in list(tops)[:8])}{' ...' if len(tops) > 8 else ''}. For one of them give `only`")
    pictures = f_sim.Pictures(a.get("textures") or [], a.get("picture_files") or [], problems)
    e = f_sim.Effect(nodes, pictures, notes, a.get("height", 2.5), a.get("travel"))
    problems += e.bad
    return e


def missing(fx) -> list[str]:
    return [x.name for x in fx.items if x.stand_in]


def cannot(fx, detail=False) -> list[str]:
    """What the preview leaves out or guesses, for the end of an answer."""
    out = []
    gone = missing(fx)
    if gone:
        out.append(f"No picture on the disk for {', '.join(gone[:8])}{f' and {len(gone) - 8} more' if len(gone) > 8 else ''}: a soft round spot stands in, so shape, layers and cost of those are not right. Give them in `textures` or `texture_folders`.")
    row = "Not like Roblox: bloom, exposure and shadows are missing, light on the ground is an estimate, a card cuts into solid things by its middle"
    for k, v in fx.drawn_not.items():
        row += f"; not played: {k}" + (f" ({', '.join(dict.fromkeys(v[:200] if detail else v[:3]))}{f', {len(v)} in all' if len(v) > 3 and not detail else ''})" if "give" not in k else "")
    rough = [x for e in fx.emitters for x in e.rough]
    if any(e.node["props"].get("WindAffectsDrag") for e in fx.emitters):
        rough.append("wind is not known")
    return out + [row + "." + (f" {'; '.join(listed(rough, detail, 3))}." if rough else "")]


def told(notes: list[str], detail: bool, most: int, chars: int) -> list[str]:
    """The notes as lines; the same note about several parts in one."""
    by: dict[str, list[str]] = {}
    for x in dict.fromkeys(notes):
        name, mid, rest = x.partition(": ")
        by.setdefault(rest if mid else "", []).append(name)
    rows = [f"- {x}" for x in by.pop("", [])]
    rows += [f"- {', '.join(n[:3])}{f' and {len(n) - 3} more' if len(n) > 3 else ''}: {why}" for why, n in by.items()]
    return listed(rows, detail, most, chars)


def count(fx) -> str:
    n = {"ParticleEmitter": "emitter", "Beam": "beam", "Trail": "trail", "Light": "light"}
    return ", ".join(many(k, w) for c, w in n.items() if (k := sum(x.kind == c for x in fx.items)))
