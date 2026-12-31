"""effect_read and effect_write: an effect as plain data, changed, and back out as Luau, JSON or its Rojo file."""
from __future__ import annotations


import f_effect
import f_open
import f_values as V
from w_base import Bad, listed, many, name_of

FIRST = {"ParticleEmitter": ("Rate", "Lifetime", "Speed", "Size", "Transparency", "Color", "LightEmission", "Orientation", "Texture"), "Beam": ("Width0", "Width1", "Transparency", "Color", "TextureSpeed", "Texture"),
         "Trail": ("Lifetime", "WidthScale", "Transparency", "Color", "Texture"), "Attachment": ("CFrame",)}


def row(n: dict, label: str, whole: bool) -> str:
    p = n["props"]
    names = list(p) if whole else [k for k in FIRST.get(n["class"], ("Brightness", "Range", "Color")) if k in p]
    bits = [f"{k} {f_effect.brief(p[k])}" for k in names if V.PROPS.get(n["class"], {}).get(k) != V.REF]
    bits += [f"{k} {f_effect.brief(v)}" for k, v in n["attributes"].items() if whole or k in f_effect.TIMED]
    if "Enabled" in p and not p["Enabled"] and not whole:
        bits.append("Enabled off")
    return f"- #{n['id']} {n['class']} {label}: {'; '.join(bits) or 'default values'}"


def effect_read(a: dict, out) -> dict:
    notes: list[str] = []
    nodes, d = f_open.nodes_of(a, notes)
    names, kinds = f_effect.labels(nodes), {}
    for n in nodes:
        kinds[n["class"]] = kinds.get(n["class"], 0) + 1
    fx = [n for n in nodes if n["class"] in V.EFFECT and n["class"] != "Attachment"]
    want = [n for n in (f_effect.found(nodes, a.get("match", "*"), a.get("class")) if a.get("match") or a.get("class") else fx or nodes)]
    if not want:
        raise Bad(f"Nothing matches “{a.get('match', a.get('class'))}”. {f_open.inside(nodes)}")
    size, page = 12 if a.get("detail") else 25, a.get("page", 1)
    pages = -(-len(want) // size)
    if page > pages:
        raise Bad(f"There are only {many(pages, 'page')}.")
    part = want[(page - 1) * size:page * size]
    lines = [f"{name_of(a['file'])}: " + ", ".join(f"{k} {c}" for c, k in kinds.items()) + "."]
    lines += [row(n, names[n["id"]], a.get("detail", False)) for n in part]
    if pages > 1:
        lines.append(f"Page {page} of {pages} ({len(want)} in all).")
    if d["left_out"]:
        lines.append("Not read: " + ", ".join(f"{n} {c}" for c, n in sorted(d["left_out"].items(), key=lambda x: -x[1])[:8]) + ".")
    lines += f_open.told(notes, a.get("detail", False), 5, 600)
    if a.get("to"):
        with open(out.path("", "json", False), "w", encoding="utf-8", newline="\n") as f:
            f.write(f_effect.to_json(nodes, nodes[0]["name"], name_of(a["file"])))
        lines.append("All of it is in the JSON file; effect_write reads that as `file` too.")
    return {"text": "\n".join(lines), "problems": [], "data": {"kinds": kinds, "left_out": d["left_out"], "nodes": [{**n, "label": names[n["id"]]} for n in part], "pages": pages, "notes": notes}}


def way_out(a: dict, d: dict) -> str:
    """luau, json or rojo, from `as` or the ending of `to`."""
    to = (a.get("to") or "").lower()
    kind = a.get("as") or ("rojo" if to.endswith(".model.json") else "json" if to.endswith(".json") else "luau")
    if to and ((kind == "luau") != to.endswith((".luau", ".lua")) or (kind == "rojo") != to.endswith(".model.json")):
        raise Bad(f"`to` does not fit {kind}: Luau goes into .luau, a Rojo model into .model.json, plain data into .json.")
    if kind == "rojo" and (d["kind"] != "model.json" or a.get("only")):
        raise Bad("A Rojo model can only be written from a whole Rojo model (.model.json without `only`), so nothing in it gets lost. Take as: luau or json.")
    return kind


def written(a: dict, d: dict, kind: str, nodes: list, after: list, notes: list[str], out) -> tuple[list[str], str]:
    """(what has to be said about the file, its text). Puts it in the staging folder unless it is a dry run."""
    try:
        s = (f_effect.to_luau(after, after[0]["name"], notes) if kind == "luau" else f_effect.to_json(after, after[0]["name"], name_of(a["file"])) if kind == "json"
             else f_effect.to_rojo(nodes, after, d))
    except V.Wrong as e:
        raise Bad(f"{e}.") from None
    lines = []
    if kind == "luau":
        lines.append("The script is a ModuleScript: build(parent) makes the effect, play(effect) starts it by EmitDelay, EmitCount and EmitDuration and returns the seconds it takes. "
                     "Movements in Tween_ attributes are carried along, not played.")
        if d["left_out"]:
            lines.append("Not in the script, because this tool does not read them: " + ", ".join(f"{n} {c}" for c, n in d["left_out"].items()) + ".")
        local = sorted({str(v) for n in after for k, v in n["props"].items() if V.PROPS[n["class"]].get(k) == V.PIC and v and not str(v).startswith(("rbx", "http")) and k != "MeshId"})
        if local:
            lines.append(f"These textures are no Roblox assets and will not load until you put ids in: {', '.join(local[:8])}{' ...' if len(local) > 8 else ''}.")
    if a.get("dry_run"):
        lines.append("Dry run: no file was written.")
    else:
        with open(out.path("", {"luau": "luau", "json": "json", "rojo": "model.json"}[kind], False), "w", encoding="utf-8", newline="\n") as f:
            f.write(s)
    return lines, s


def effect_write(a: dict, out) -> dict:
    notes: list[str] = []
    nodes, d = f_open.nodes_of(a, notes)
    kind = way_out(a, d)
    try:
        after, said = f_effect.change(nodes, a.get("changes") or [], notes)
    except V.Wrong as e:
        raise Bad(f"{e}.") from None
    if not after:
        raise Bad("Nothing is left after that.")
    more, s = written(a, d, kind, nodes, after, notes, out)
    lines = [f"{name_of(a['file'])}: {many(len(after), 'part')}, {many(len(said), 'value')} changed."]
    lines += listed([f"- {x}" for x in said], a.get("detail", False), 14, 1300)
    lines += f_open.told(notes, a.get("detail", False), 6, 700)
    return {"text": "\n".join(lines + more), "problems": [], "data": {"as": kind, "parts": len(after), "changes": said, "notes": notes, "characters": len(s)}}


__all__ = ["effect_read", "effect_write", "way_out", "written"]
