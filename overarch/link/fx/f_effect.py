"""An effect as plain data: read from a file, found by name, changed, and written back as Luau, JSON or the Rojo model it came from.
Standard library only."""
from __future__ import annotations

import copy
import fnmatch
import json
import math
import re

import f_rbx
import f_values as V

FORMAT = "overarch-effect-1"
KINDS = {".rbxm": "rbxm", ".rbxmx": "rbxmx", ".rbxl": "rbxl", ".rbxlx": "rbxlx", ".model.json": "model.json", ".json": "json"}
TIMED = ("EmitDelay", "EmitDuration", "EmitCount")
MOST_WRITTEN = 5000


def kind_of(path: str) -> str:
    low = path.lower()
    return next((k for e, k in KINDS.items() if low.endswith(e)), "")


def load(path: str) -> dict:
    """{"nodes", "notes", "left_out", "kind", "own", "root", "name"}; ValueError says in one sentence why not."""
    with open(path, "rb") as f:
        b = f.read(f_rbx.MOST_FILE + 1)
    kind = kind_of(path)
    if kind == "json":
        try:
            d = json.loads(b.decode("utf-8-sig"))
        except (ValueError, RecursionError):
            raise f_rbx.Damaged("it is not JSON") from None
        if isinstance(d, dict) and d.get("format") == FORMAT:
            return {**plain(d), "kind": kind}
        if isinstance(d, dict) and (d.get("className") or d.get("ClassName")):
            kind = "model.json"
        else:
            raise f_rbx.Damaged(f"it is neither a Rojo model nor an effect of this tool (“format”: “{FORMAT}”)")
    r = f_rbx.read(b, kind)
    if kind in ("rbxl", "rbxlx"):
        used = {n["parent"] for n in r["nodes"] if n["class"] in V.EFFECT - {"Attachment"}} | {v for n in r["nodes"] for k, v in n["props"].items() if k in ("Attachment0", "Attachment1")}
        r["nodes"] = pruned(r["nodes"], {n["id"] for n in r["nodes"] if n["class"] in V.EFFECT and (n["class"] != "Attachment" or n["id"] in used)})
    return {**r, "kind": kind, "name": r["nodes"][0]["name"] if r["nodes"] else ""}


def plain(d: dict) -> dict:
    """This tool's own JSON, checked value by value, because a person may have edited it."""
    nodes, seen = [], set()
    if not isinstance(d.get("nodes"), list):
        raise V.Wrong("it has no list of nodes")
    for n in d["nodes"]:
        if not isinstance(n, dict) or not isinstance(n.get("id"), int) or n["id"] < 1 or n["id"] in seen or not isinstance(n.get("class"), str):
            raise V.Wrong("each node needs its own whole number as id, and a class")
        name = str(n.get("name") or n["class"])[:200]
        if n.get("parent", 0) not in seen | {0}:
            raise V.Wrong(f"{name}: its parent has to stand before it")
        known, props = V.PROPS.get(n["class"], {}), {}
        for k, v in (n.get("props") or {}).items():
            if k not in known:
                raise V.Wrong(f"{name}: {n['class']} has no {k} that I know")
            props[k] = V.given(known[k], v, f"{name}.{k}")
        if n["class"] == "Attachment" and ("Position" in props or "Orientation" in props):
            V.placed(props)
        if not isinstance(n.get("attributes") or {}, dict):
            raise V.Wrong(f"{name}: attributes are names with values")
        attributes = {str(k): V.given_attribute(v, f"{name}, attribute {k}") if not isinstance(v, dict) or v.get("type") in (V.C3, V.V2, V.V3, V.CF, V.NS, V.CS, V.NR) else v
                      for k, v in (n.get("attributes") or {}).items()}
        seen.add(n["id"])
        nodes.append({"id": n["id"], "parent": n.get("parent", 0), "class": n["class"], "name": name, "props": props, "attributes": attributes})
    for n in nodes:
        for k, v in n["props"].items():
            if V.PROPS[n["class"]][k] == V.REF and v is not None and v not in seen:
                raise V.Wrong(f"{n['name']}.{k} names the id {v}, which is not there")
    return {"nodes": nodes, "notes": [], "left_out": {}, "own": {}, "root": None, "name": str(d.get("name") or "Effect")[:200]}


def pruned(nodes: list, keep: set) -> list:
    """The kept nodes, what they sit in and what they point at."""
    by, out = {n["id"]: n for n in nodes}, set()
    todo = list(keep)
    while todo:
        k = todo.pop()
        if k in out or k not in by:
            continue
        out.add(k)
        todo.append(by[k]["parent"])
        todo += [by[k]["props"].get(p) for p in ("Attachment0", "Attachment1")]
    return [n for n in nodes if n["id"] in out]


def paths(nodes: list) -> dict[int, str]:
    out: dict[int, str] = {0: ""}
    for n in nodes:
        out[n["id"]] = f"{out[n['parent']]}/{n['name']}".lstrip("/")
    return out


def labels(nodes: list) -> dict[int, str]:
    """A short name for each: its own, with its parent's when others share it, with #id when that is shared too."""
    by = {n["id"]: n for n in nodes}
    two = {n["id"]: f"{by[n['parent']]['name']}/{n['name']}" if n["parent"] in by else n["name"] for n in nodes}
    fx = [n for n in nodes if n["class"] in V.EFFECT and n["class"] != "Attachment"]
    one, both = [n["name"] for n in fx], [two[n["id"]] for n in fx]
    out = {}
    for n in nodes:
        k = n["id"]
        out[k] = n["name"] if one.count(n["name"]) == 1 else two[k] if both.count(two[k]) == 1 else f"{two[k]} #{k}"
    return out


def found(nodes: list, match: str, cls: str | None = None) -> list[dict]:
    """By name or path (* stands for anything), by #id, or by class when the class is given alone."""
    at, m = paths(nodes), (match or "*").strip()
    low = m.lower()
    return [n for n in nodes if (not cls or n["class"] == cls) and (low == f"#{n['id']}" or fnmatch.fnmatchcase(n["name"].lower(), low) or fnmatch.fnmatchcase(at[n["id"]].lower(), low))]


def picked(nodes: list, match: str) -> list:
    """The part of a file under what matches, for a file with several effects."""
    tops = {n["id"] for n in found(nodes, match)}
    inside = set()
    for n in nodes:
        if n["id"] in tops or n["parent"] in inside:
            inside.add(n["id"])
    return pruned(nodes, inside)


# ---- changing ------------------------------------------------------------------------------------------------------------
def change(nodes: list, changes: list[dict], notes: list[str]) -> tuple[list, list[str]]:
    """(new nodes, one line for each value that is another one now)"""
    nodes, said = copy.deepcopy(nodes), []
    name = labels(nodes)
    for i, c in enumerate(changes, 1):
        hits = found(nodes, c.get("match", "*"), c.get("class"))
        does = [k for k in ("set", "times", "add") if c.get(k)]
        if does:                       # "*" means those that have the property
            hits = [n for n in hits if any(p in V.PROPS.get(n["class"], {}) for k in does for p in c[k])]
        if not hits:
            raise V.Wrong(f"Change {i}: nothing matches “{str(c.get('match', '*'))[:80]}”{' that has ' + ', '.join(p for k in does for p in c[k])[:120] if does else ''}")
        for n in hits:
            known = V.PROPS.get(n["class"], {})
            for how in does:
                for p, v in c[how].items():
                    if p not in known:
                        continue
                    kind, what = known[p], f"{name[n['id']]}.{p}"
                    if kind == V.REF:
                        raise V.Wrong(f"{what} is a link between two parts; that can't be changed here")
                    old = n["props"].get(p)
                    if how == "set":
                        new = V.given(kind, v, what)
                    elif old is None:
                        notes.append(f"{what} is not in the file, so it can't be changed relative to itself")
                        continue
                    else:
                        new = V.given(kind, (V.scaled if how == "times" else V.moved)(kind, old, v, what), what)
                    if new != old:
                        n["props"][p] = new
                        said.append(f"{what}: {brief(old)} -> {brief(new)}")
            if n["class"] == "Attachment" and ("Position" in n["props"] or "Orientation" in n["props"]):
                V.placed(n["props"])
            for k, v in (c.get("attributes") or {}).items():
                old = n["attributes"].get(k)
                if v is None:
                    n["attributes"].pop(k, None)
                else:
                    n["attributes"][k] = v = V.given_attribute(v, f"Attribute {k}")
                if v != old:
                    said.append(f"{name[n['id']]}, attribute {k}: {brief(old)} -> {brief(v)}")
            if c.get("rename"):
                said.append(f"{name[n['id']]} is called {c['rename']} now")
                n["name"] = c["rename"]
        if c.get("remove"):
            gone = {n["id"] for n in hits}
            for n in nodes:
                if n["parent"] in gone:
                    gone.add(n["id"])
            cut = [n for n in nodes if n["id"] not in gone and any(n["props"].get(p) in gone for p in ("Attachment0", "Attachment1"))]
            if cut:
                raise V.Wrong(f"Change {i}: {name[cut[0]['id']]} still ends at one of those. Remove it in the same change or before")
            nodes = [n for n in nodes if n["id"] not in gone]
            said.append(f"removed: {', '.join(name[n['id']] for n in hits[:8])}{' ...' if len(hits) > 8 else ''} ({len(gone)} with what is in them)")
    return nodes, said


def short(x: float) -> str:
    return f"{x:.4g}" if isinstance(x, float) else str(x)


def brief(v) -> str:
    if v is None:
        return "nothing"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return short(v)
    if isinstance(v, dict):
        return "(" + " ".join(short(x) for x in v["position"]) + ")" if "position" in v else brief(v.get("value"))
    if isinstance(v, list) and v and isinstance(v[0], list):
        if len({json.dumps(k[1:]) for k in v}) == 1:
            return brief(v[0][1])
        return ", ".join(f"{short(k[0])}: {brief(k[1])}" for k in v[:5]) + (f" ... ({len(v)} keys)" if len(v) > 5 else "")
    if isinstance(v, list):
        return "(" + " ".join(short(x) for x in v) + ")"
    return str(v)[:60]


# ---- the clock an effect runs on ------------------------------------------------------------------------------------------
def number(n: dict, name: str, default=None):
    v = n["attributes"].get(name)
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) else default


def off(n: dict) -> bool:
    return n["attributes"].get("VfxOff") is True


# ---- writing Luau --------------------------------------------------------------------------------------------------------
def word(s: str) -> str:
    out = []
    for ch in s.encode("utf-8"):
        out.append(chr(ch) if 32 <= ch < 127 and ch not in (34, 92) else f"\\{ch:03d}")
    return '"' + "".join(out) + '"'


def figure(x) -> str:
    if x == math.inf or x == -math.inf:
        return "math.huge" if x > 0 else "-math.huge"
    if x != x:
        return "0 / 0"
    return str(int(x)) if x == int(x) and abs(x) < 1e15 else repr(float(x))


def luau(kind: str, v) -> str:
    row = lambda x: ", ".join(figure(y) for y in x)  # noqa: E731
    if kind in (V.FLAG,):
        return "true" if v else "false"
    if kind in (V.NUM, V.INT):
        return figure(v)
    if kind == V.PIC:
        return word(v)
    if kind.startswith("Enum."):
        return f"{kind}.{v}"
    if kind in (V.V2, V.V3):
        return f"{kind}.new({row(v)})"
    if kind == V.C3:
        return "Color3.fromRGB(" + ", ".join(str(round(x * 255)) for x in V.rgb(v)) + ")" if isinstance(v, str) else f"Color3.new({row(v)})"
    if kind == V.NR:
        return f"NumberRange.new({row(v if v[0] != v[1] else v[:1])})"
    if kind == V.CF:
        return f"CFrame.new({row(v['position'] if v['rotation'] == V.UNIT else v['position'] + v['rotation'])})"
    if kind == V.NS:
        if len(v) == 2 and v[0][1:] == v[1][1:] and v[0][2] == 0:
            return f"NumberSequence.new({figure(v[0][1])})"
        return "NumberSequence.new({ " + ", ".join(f"NumberSequenceKeypoint.new({row(k if k[2] else k[:2])})" for k in v) + " })"
    if kind == V.CS:
        if len(v) == 2 and v[0][1] == v[1][1]:
            return f"ColorSequence.new({luau(V.C3, v[0][1])})"
        return "ColorSequence.new({ " + ", ".join(f"ColorSequenceKeypoint.new({figure(k[0])}, {luau(V.C3, k[1])})" for k in v) + " })"
    raise V.Wrong(f"{kind} can't be written")


HEAD = '''--!strict
-- {title}
-- Built by Overarch from plain data. `build(parent)` makes the effect; `play(effect)` starts it and returns how many seconds it takes.
-- Each part follows its attributes: EmitDelay (wait), EmitCount (a burst), EmitDuration (switched on for so long).
local M = {{}}

local function new(class: string, name: string, props: {{ [string]: any }}, attributes: {{ [string]: any }}?): any
	local it = Instance.new(class :: any) :: any
	it.Name = name
	for key, value in props do
		it[key] = value
	end
	for key, value in attributes or {{}} do
		it:SetAttribute(key, value)
	end
	return it
end

function M.build(parent: Instance?): Instance
	local n: {{ [number]: any }} = {{}}
'''
TAIL = '''	n[{root}].Parent = parent
	return n[{root}]
end

function M.play(effect: Instance): number
	local ends = 0
	local all = effect:GetDescendants()
	table.insert(all, effect)
	for _, it: any in all do
		local count = it:GetAttribute("EmitCount") or 0
		local long = it:GetAttribute("EmitDuration") or 0
		local wait = it:GetAttribute("EmitDelay") or 0
		local emitter = it:IsA("ParticleEmitter")
		if it:GetAttribute("VfxOff") == true or not (emitter or it:IsA("Beam") or it:IsA("Trail") or it:IsA("Light")) then
			continue
		end
		if emitter and count > 0 then
			task.delay(wait, function()
				it:Emit(count)
			end)
		end
		if long > 0 then
			it.Enabled = false
			task.delay(wait, function()
				it.Enabled = true
			end)
			task.delay(wait + long, function()
				it.Enabled = false
			end)
		end
		if long > 0 or count > 0 then
			ends = math.max(ends, wait + long + (if emitter then it.Lifetime.Max elseif it:IsA("Trail") then it.Lifetime else 0))
		end
	end
	return ends
end

return M
'''


def to_luau(nodes: list, title: str, notes: list[str]) -> str:
    if len(nodes) > MOST_WRITTEN:
        raise V.Wrong(f"It has {len(nodes)} parts; {MOST_WRITTEN} is the most for one script. Pick one effect with `only`")
    rows, refs = [], []
    roots = [n["id"] for n in nodes if not n["parent"]]
    top = roots[0] if len(roots) == 1 else max(n["id"] for n in nodes) + 1
    if len(roots) != 1:
        rows.append(f'\tn[{top}] = new("Folder", {word(title[:100])}, {{}})')
    odd, meshes = set(), []
    for n in nodes:
        cls, props, then = n["class"], [], ""
        if cls not in V.PROPS:
            odd.add(cls)
            cls = "Folder"
        for k, v in n["props"].items():
            kind = V.PROPS[n["class"]][k]
            if kind == V.REF:
                if v is not None:
                    refs.append(f"\tn[{n['id']}].{k} = n[{v}]")
            elif cls == "SpecialMesh" and k == "MeshType" and n["props"].get("MeshId"):
                then = f"\tn[{n['id']}].{k} = {luau(kind, v)}"  # after its mesh, which makes it a FileMesh; `new` sets the values in no order
            elif cls == "MeshPart" and k in ("MeshId", "DoubleSided", "TextureID"):
                continue
            else:
                props.append(f"\t\t{k} = {luau(kind, v)},")
        if cls == "MeshPart":
            meshes.append(n["name"])
            cls = "Part"
        extra = []
        for k, v in n["attributes"].items():
            kind = v["type"] if isinstance(v, dict) else V.FLAG if isinstance(v, bool) else V.PIC if isinstance(v, str) else V.NUM
            if isinstance(v, dict) and kind not in (V.C3, V.V2, V.V3, V.CF, V.NS, V.CS, V.NR):
                notes.append(f"{n['name']}: its attribute {k} ({kind}) is left out")
                continue
            extra.append(f"\t\t[{word(k)}] = {luau(kind, v['value'] if isinstance(v, dict) else v)},")
        inner = "{\n" + "\n".join(props) + "\n\t}" if props else "{}"
        rows.append(f"\tn[{n['id']}] = new({word(cls)}, {word(n['name'])}, {inner}" + (", {\n" + "\n".join(extra) + "\n\t})" if extra else ")"))
        if then:
            rows.append(then)
        if n["parent"] or len(roots) != 1:
            rows.append(f"\tn[{n['id']}].Parent = n[{n['parent'] or top}]")
    if odd:
        notes.append(f"{', '.join(sorted(odd))} became a Folder in the script")
    if meshes:
        notes.append(f"A script can't give a MeshPart its mesh, so {', '.join(dict.fromkeys(meshes[:6]))}{' ...' if len(meshes) > 6 else ''} became a plain Part of the same size")
    return HEAD.format(title=re.sub(r"[^\x20-\x7e]", "?", title)[:100]) + "\n".join(rows + refs) + "\n" + TAIL.format(root=top)


# ---- writing JSON --------------------------------------------------------------------------------------------------------
def to_json(nodes: list, name: str, source: str) -> str:
    rows = ",\n".join(json.dumps(n, ensure_ascii=False) for n in nodes)
    head = json.dumps({"format": FORMAT, "name": name, "source": source}, ensure_ascii=False)[:-1]
    return f"{head}, \"nodes\": [\n{rows}\n]}}\n"


def to_rojo(before: list, after: list, d: dict) -> str:
    """The Rojo file it came from, with only the changed values put in, so nothing else in it moves."""
    old, own = {n["id"]: n for n in before}, d["own"]
    kept = {n["id"] for n in after}
    key = lambda o, k: k if k in o or k[0].upper() + k[1:] not in o else k[0].upper() + k[1:]  # noqa: E731
    for n in after:
        o, was = own[n["id"]], old[n["id"]]
        if n["name"] != was["name"]:
            o[key(o, "name")] = n["name"]
        for k, v in n["props"].items():
            if v != was["props"].get(k):
                props = o.setdefault(key(o, "properties"), {})
                if n["class"] == "Attachment" and k == "CFrame":
                    props.pop("Position", None)
                    props.pop("Orientation", None)
                spelled = next((x for x, y in f_rbx.OLD_NAMES.items() if y == k and x in props), k)
                props[spelled] = V.to_rojo(V.PROPS[n["class"]][k], v)
        if n["attributes"] != was["attributes"]:
            a = o.setdefault(key(o, "attributes"), {})
            for k in was["attributes"].keys() - n["attributes"].keys():
                a.pop(k, None)
            for k, v in n["attributes"].items():
                if v != was["attributes"].get(k):
                    a[k] = V.to_rojo_attribute(v)
    if len(kept) < len(old):
        gone = {id(own[k]) for k in old.keys() - kept}
        stack = [d["root"]]
        while stack:
            o = stack.pop()
            k = key(o, "children")
            if o.get(k):
                o[k] = [x for x in o[k] if id(x) not in gone]
                stack += o[k]
    return json.dumps(d["root"], ensure_ascii=False, indent=1) + "\n"
