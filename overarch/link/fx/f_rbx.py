"""Reads the instances an effect is made of out of a .rbxm, .rbxmx or Rojo .model.json: emitters, beams, trails, lights, attachments,
the parts and models they sit in, their values and attributes. Nothing in the file is run. Standard library only.

read(path) -> {"nodes": [...], "notes": [...], "left_out": {class: how many}}; a node is
{"id", "parent", "class", "name", "props": {name: value}, "attributes": {name: value}}, in values.py's plain form."""
from __future__ import annotations

import io
import json
import re

import f_values as V
from link import rbxfile as rbx
from link.rbxfile import Damaged

MOST_FILE, MOST_NODES = 60_000_000, 200_000
OLD_NAMES = {"size": "Size", "Color3uint8": "Color", "shape": "Shape", "TextureContent": "Texture", "MeshContent": "MeshId"}


# ---- the values ----------------------------------------------------------------------------------------------------------
def _some(v) -> list:
    return [V.f32(x) for x in v]


def _frame(v) -> dict:
    return {"position": _some(v[0]), "rotation": _some(v[1])}


FORM = {0x04: V.f32, 0x0C: lambda v: V.colour(_some(v)), 0x0D: _some, 0x0E: _some, 0x10: _frame, 0x15: lambda v: [_some(k) for k in v],
        0x16: lambda v: [[V.f32(k[0]), V.colour(_some(k[1:4]))] for k in v], 0x17: _some, 0x1A: V.colour, 0x22: lambda v: v or b"", 0x1E: lambda v: v and _frame(v), 0x13: lambda v: ("ref", v)}
NAMED = {0x09: "UDim", 0x0A: "UDim2", 0x0E: "BrickColor", 0x0F: "Color3", 0x10: "Vector2", 0x11: "Vector3", 0x14: "CFrame", 0x15: "EnumItem", 0x17: "NumberSequence", 0x19: "ColorSequence",
         0x1B: "NumberRange", 0x1C: "Rect"}
ATTRIBUTE = {0x09: lambda v: [V.f32(v[0]), v[1]], 0x0A: lambda v: [V.f32(v[0]), v[1], V.f32(v[2]), v[3]], 0x0E: int, 0x0F: FORM[0x0C], 0x10: _some, 0x11: _some, 0x14: _frame, 0x15: list,
             0x17: FORM[0x15], 0x19: FORM[0x16], 0x1B: _some, 0x1C: _some}


def attributes(b: bytes) -> tuple[dict, str]:
    """({name: value}, what could not be read or "")"""
    out: dict = {}
    for name, kind, v in rbx.attributes(b):
        if kind == 0x02:
            out[name] = v.decode("utf-8", "replace")
        elif kind in NAMED:
            out[name] = {"type": NAMED[kind], "value": ATTRIBUTE[kind](v)}
        elif kind in (0x03, 0x04, 0x05, 0x06):
            out[name] = V.f32(v) if kind == 0x05 else v
        else:
            return out, f"after {next(reversed(out), 'the start')} the attributes could not be read (value kind {kind})"
    return out, ""


def wanted(cls: str, prop: str) -> bool:
    return prop == "AttributesSerialize" or cls in V.PROPS and OLD_NAMES.get(prop, prop) in V.PROPS[cls]


def studio(b: bytes) -> tuple:
    """A file of Studio, binary or XML: (its tree, notes)"""
    t = rbx.tree(io.BytesIO(b), wanted, FORM)
    notes = [] if t.whole else ["The file has no end mark, so something may be missing."]
    return t, notes + [f"{cls}.{prop} has a kind of value ({kind}) that is not read" for cls, prop, kind in t.unread]


def node_of(t, k: int, notes: list) -> dict:
    cls = t.classes[k] or "?"
    node = {"class": cls, "name": t.names.get(k, cls.encode()).decode("utf-8", "replace"), "props": {}, "attributes": {}}
    for prop, v in t.props.get(k, {}).items():
        _give(node, prop, v, notes)
    return node


def _give(node: dict, prop: str, v, notes: list) -> None:
    """One value as it was read, put into the plain form its property has."""
    if prop == "AttributesSerialize":
        try:
            node["attributes"], missing = attributes(v if isinstance(v, bytes) else b"")
        except Damaged as e:
            missing = f"its attributes can't be read ({e})"
        if missing:
            notes.append(f"{node['name']}: {missing}")
        return
    name = OLD_NAMES.get(prop, prop)
    kind = V.PROPS[node["class"]][name]
    if kind.startswith("Enum.") and isinstance(v, int):
        v = V.enum_name(kind, v)
        if isinstance(v, int):
            notes.append(f"{node['name']}: {name} has the number {v}, which I don't know")
            return
    elif isinstance(v, bytes):
        v = v.decode("utf-8", "replace")
    if v or name not in node["props"]:   # a picture can stand in the file under its old and its new name
        node["props"][name] = v


# ---- the Rojo form -------------------------------------------------------------------------------------------------------
def rojo(b: bytes) -> tuple[dict, dict, list, dict]:
    """Also the file's own objects by node number, for writing a change back."""
    try:
        root = json.loads(b.decode("utf-8-sig"))
    except (ValueError, RecursionError):
        raise Damaged("it is not JSON") from None
    nodes, inside, notes, own, named = {}, {}, [], {}, {}
    low = lambda d, k: d.get(k, d.get(k[0].upper() + k[1:]))  # noqa: E731
    stack = [(root, None, "")]
    while stack:
        o, up, path = stack.pop()
        if not isinstance(o, dict) or not low(o, "className"):
            raise Damaged("it is no Rojo model: an object without a className")
        k, cls = len(nodes) + 1, str(low(o, "className"))
        name = str(low(o, "name") or cls)
        path = f"{path}/{name}" if path else name
        node = nodes[k] = {"class": cls, "name": name, "props": {}, "attributes": {}}
        inside[k], own[k] = up, o
        for a, v in (low(o, "attributes") or {}).items():
            node["attributes"][a] = V.from_rojo_attribute(v)
        for i in (node["attributes"].get("Rojo_Id"), o.get("id"), path):
            if isinstance(i, str):
                named.setdefault(i, k)
        for p, v in (low(o, "properties") or {}).items():
            if cls == "Attachment" and p in ("Position", "Orientation"):
                node["props"][p] = [float(x) for x in V.untagged(v)]
            elif cls in V.PROPS and wanted(cls, p):
                kind = V.PROPS[cls][OLD_NAMES.get(p, p)]
                if kind != "Ref":
                    node["props"][OLD_NAMES.get(p, p)] = V.from_rojo(kind, v, f"{name}.{p}")
        stack += [(x, k, path) for x in reversed(low(o, "children") or [])]
    for node in nodes.values():
        for a, v in node["attributes"].items():
            m = re.fullmatch(r"Rojo_Target_(\w+)", a)
            if m and m[1] in V.PROPS.get(node["class"], {}) and V.PROPS[node["class"]][m[1]] == "Ref":
                node["props"][m[1]] = ("ref", named.get(v))
                if v not in named:
                    notes.append(f"{node['name']}: {m[1]} names “{v}”, which is not in the file")
        if node["class"] == "Attachment" and ("Position" in node["props"] or "Orientation" in node["props"]):
            V.placed(node["props"])
    return nodes, inside, notes, own


# ---- any of them ---------------------------------------------------------------------------------------------------------
def read(b: bytes, kind: str) -> dict:
    """kind: rbxm, rbxmx or model.json. Only what an effect is made of, and what it sits in."""
    if len(b) > MOST_FILE:
        raise Damaged(f"it has {len(b) // 1_000_000} MB; {MOST_FILE // 1_000_000} is the most. Save only the effect as a model")
    own = {}
    try:
        if kind == "model.json":
            nodes, inside, notes, own = rojo(b)
            classes = {k: n["class"] for k, n in nodes.items()}
        else:
            t, notes = studio(b)
            nodes, inside, classes = {}, t.parents, t.classes
    except rbx.TooBig as e:
        raise Damaged(f"it {e}. Save only the effect as a model") from None
    keep, left = set(), {}

    def hold(k):
        while k in classes and k not in keep:
            keep.add(k)
            k = inside.get(k)
    for k, cls in classes.items():
        if cls in V.EFFECT:
            hold(k)
    for k, cls in classes.items():       # an attachment that a kept beam or trail ends at
        if k in keep:
            if k not in nodes:
                nodes[k] = node_of(t, k, notes)
            for v in list(nodes[k]["props"].values()):
                if isinstance(v, tuple):
                    hold(v[1])
        elif cls not in V.PROPS:
            left[cls or "?"] = left.get(cls or "?", 0) + 1
    if len(keep) > MOST_NODES:
        raise Damaged("it holds too many effects for one call. Save only the effect as a model")
    order, kids = [], {}
    for k in classes:
        if k in keep:
            kids.setdefault(inside.get(k) if inside.get(k) in classes else None, []).append(k)
            if k not in nodes:
                nodes[k] = node_of(t, k, notes)
    stack = list(reversed(kids.get(None, [])))
    while stack:
        k = stack.pop()
        order.append(k)
        stack += reversed(kids.get(k, []))
    new, out = {k: i for i, k in enumerate(order, 1)}, []
    for k in order:
        n = nodes[k]
        props = {p: ((new.get(v[1]) or None) if isinstance(v, tuple) else v) for p, v in n["props"].items()}
        out.append({"id": new[k], "parent": new.get(inside.get(k), 0), "class": n["class"], "name": n["name"], "props": props, "attributes": n["attributes"]})
    return {"nodes": out, "notes": list(dict.fromkeys(notes)), "left_out": left, "own": {new[k]: o for k, o in own.items() if k in new}, "root": own.get(1)}
