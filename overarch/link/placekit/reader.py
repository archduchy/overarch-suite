"""Scripts and settings out of a Roblox file (.rbxl .rbxm .rbxlx .rbxmx), without Studio. Runs only as a child:
python -I -B reader.py, with {"file": path, "known": [sha256 of texts the store has]} on its input. It prints one JSON:

    {"kind", "instances", "scripts": [[path, class, enabled, context, sha, linked]], "texts": {sha: [size, crc32, zlib+base64]},
     "settings": [[path, class, {name: value}]], "unread": [what could not be read], "more": texts still to come}

A path is Service/Folder/Name; the second child of the same name is Name#2; %, / and # inside a name are written %25, %2F and %23.
Only the parts that are needed are unpacked, one chunk at a time, so a place of 45 MB stays under a few hundred MB of memory."""
import base64
import hashlib
import json
import os
import sys
import zlib

if __package__ is None or __package__ == "":      # started as a child: python -I reader.py
    sys.path.append(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from link import rbxfile as rbx  # noqa: E402

FILE_CAP = 1_500_000_000
TEXT_CAP = 4_000_000         # bytes of one script; Roblox itself takes 200,000 characters
SEND_CAP = 12_000_000        # characters of texts in one answer
UNDER_CAP = 400              # settings objects below one service
VALUE_CAP = 400
SCRIPTS = ("Script", "LocalScript", "ModuleScript")
OF_SCRIPT = ("Source", "Disabled", "Enabled", "RunContext", "LinkedSource")
CONTEXT = {0: "Legacy", 1: "Server", 2: "Client", 3: "Plugin"}
# Services whose own values are settings, and those whose children are settings too (Sky, Atmosphere, teams, chat windows ...).
DEEP = ("Lighting", "SoundService", "MaterialService", "StarterPlayer", "TextChatService", "Teams", "VoiceChatService", "Chat")
SERVICES = {*DEEP, "Workspace", "Players", "ReplicatedStorage", "ReplicatedFirst", "ServerScriptService", "ServerStorage", "StarterGui", "StarterPack", "HttpService", "RunService"}
SKIP = {"Name", "Source", "UniqueId", "HistoryId", "SourceAssetId", "ScriptGuid", "Capabilities", "DefinesCapabilities", "LinkedSource", "ModelMeshData", "SerializedOverrides", "CurrentCamera", "PrimaryPart"}

# Names a file uses for what a script calls otherwise.
CALLED = {"SignalBehavior2": "SignalBehavior", "Color3uint8": "Color"}


class Bad(Exception):
    """One line for the person: the file can't be read."""


def part(name: str) -> str:
    return name.replace("%", "%25").replace("/", "%2F").replace("#", "%23")


def num(v) -> str:
    """The same text for a number whether it comes from a file or from Studio."""
    return str(int(v)) if v == v and abs(v) < 1e15 and v == int(v) else f"{v:.5g}"


def nums(v) -> str:
    return ", ".join(num(x) for x in v)


def value_text(raw: bytes) -> str:
    try:
        s = raw.decode("utf-8")
        if len(s) <= VALUE_CAP and all(c >= " " or c in "\t\n\r" for c in s):
            return s
    except UnicodeDecodeError:
        s = None
    kind = "text" if s is not None else "data"
    return f"{kind} of {len(raw)} bytes, {hashlib.sha256(raw).hexdigest()[:12]}"


# ---- a value as text -------------------------------------------------------------------------------------------------------
FORM = {**dict.fromkeys((0x01, 0x1D, 0x1C), bytes), 0x02: lambda v: "true" if v else "false", **dict.fromkeys((0x03, 0x0B, 0x12, 0x1B), str), **dict.fromkeys((0x04, 0x05), num),
        **dict.fromkeys((0x06, 0x07, 0x0C, 0x0D, 0x0E, 0x17, 0x18, 0x1A), nums), 0x20: lambda v: f"{v[0]}, {v[1]}, {v[2]}", 0x22: lambda v: "an object" if v is None else v.decode("utf-8", "replace")}


def attributes(raw: bytes) -> dict:
    """{"@name": value} of an instance's attributes."""
    out = {}
    for name, kind, v in rbx.attributes(raw):
        if not name and isinstance(v, bytes) and kind != 0x02:
            out["@ the other attributes"] = value_text(v)
        elif kind == 0x02:
            out["@" + name] = value_text(v)
        elif kind == 0x03:
            out["@" + name] = str(v).lower()
        elif kind == 0x14:
            out["@" + name] = nums(v[0] + v[1])
        elif kind == 0x15:
            out["@" + name] = str(v[1])
        elif kind in (0x17, 0x19):
            out["@" + name] = "; ".join(nums(k) for k in v)
        else:
            out["@" + name] = nums(v if isinstance(v, tuple) else (v,))
    return out


def setting(name: str, kind, v) -> dict:
    """{name: text}; None as the text when this kind of value is not read."""
    if kind not in FORM:
        return {name: None}
    v = FORM[kind](v)
    if name == "AttributesSerialize":
        return attributes(v) if isinstance(v, bytes) else {}
    if isinstance(v, bytes):
        if name == "Tags":
            return {"Tags": ", ".join(sorted(x.decode("utf-8", "replace") for x in v.split(b"\0") if x))} if v else {}
        v = value_text(v)
    return {CALLED.get(name, name): v}


# ---- the binary kind -------------------------------------------------------------------------------------------------------
def script(cls: str, way: str, g: dict) -> tuple:
    """One script. g: the properties that were read of it, as (kind, value)."""
    on = g["Enabled"][1] if "Enabled" in g else not g["Disabled"][1] if "Disabled" in g else True
    link = g.get("LinkedSource", (0, b""))[1] or b""
    return way, cls, on, CONTEXT.get(g["RunContext"][1] if "RunContext" in g else 0, "?"), g["Source"][1] if "Source" in g else None, link.decode("utf-8", "replace")


def read_binary(f, unread):
    b = rbx.Binary(f)
    if not b.ended:
        unread.append("The file has no end mark, so its last part may be missing.")
    classes, props, parents = b.classes, list(b.props()), b.parents()
    up = dict(parents)
    cls_of, scripts = {}, []
    for cid, (cls, own) in classes.items():
        for r in own:
            cls_of[r] = cls
        if cls in SCRIPTS:
            scripts += own
    roots = [r for r, p in parents if p < 0]
    place = any(cls_of.get(r) in SERVICES for r in roots)
    wanted, count = [], {}
    if place:
        wanted = list(roots)
        top = {r: r for r in roots if cls_of.get(r) in DEEP}
        level = set(top)
        kids = {}
        for r, p in parents:
            if p >= 0:
                kids.setdefault(p, []).append(r)
        for r in roots:
            if cls_of.get(r) == "Workspace":
                wanted += [k for k in kids.get(r, ()) if cls_of.get(k) == "Terrain"]
        while level:
            under = [(k, top[r]) for r in level for k in kids.get(r, ()) if cls_of.get(k) not in SCRIPTS]
            level = set()
            for k, t in under:
                top[k] = t
                count[t] = count.get(t, 0) + 1
                if count[t] <= UNDER_CAP:
                    wanted.append(k)
                    level.add(k)
        del kids
        for t, n in count.items():
            if n > UNDER_CAP:
                unread.append(f"{cls_of[t]} has more than {UNDER_CAP} objects below it; the settings of the rest were not read.")
    # names of everything on the way up from a script or a setting, and how many of the same name stand before it
    on_way = set()
    for r in [*scripts, *wanted]:
        while r in cls_of and r not in on_way:
            on_way.add(r)
            r = up.get(r, -1)
    over = {up.get(r, -1) for r in on_way}
    names = {}
    for cid, prop, kind, at in props:
        if prop == "Name":
            for r, v in zip(classes[cid][1], b.values(cid, kind, at) or ()):
                if up.get(r, -1) in over:
                    names[r] = v.decode("utf-8", "replace")
    nth, seen = {}, {}
    for r, p in parents:
        if p in over:
            k = (p, names.get(r, ""))
            seen[k] = nth[r] = seen.get(k, 0) + 1
    del seen, over
    ways = {}

    def way(r):
        chain, start = [], r
        while r in cls_of and r not in ways:
            chain.append(r)
            r = up.get(r, -1)
            if len(chain) > 1000:
                raise Bad("The tree in the file goes round in a circle.")
        path = ways.get(r, "")
        for x in reversed(chain):
            own = part(names.get(x, "")) + (f"#{nth[x]}" if nth.get(x, 1) > 1 else "")
            path = ways[x] = f"{path}/{own}" if path else own
        return ways[start]

    got_scripts, got_settings = {r: {} for r in scripts}, {r: {} for r in wanted}
    for cid, prop, kind, at in props:
        cls, own = classes[cid]
        if cls in SCRIPTS:
            if prop in OF_SCRIPT:
                for r, v in zip(own, b.values(cid, kind, at) or ()):
                    got_scripts[r][prop] = (kind, v)
        elif prop not in SKIP and any(r in got_settings for r in own):
            for r, v in zip(own, b.values(cid, kind, at) or [None] * len(own)):
                if r in got_settings:
                    got_settings[r].update(setting(prop, kind, v))
    rows = [script(cls_of[r], way(r), got_scripts[r]) for r in scripts]
    sets = [(way(r), cls_of[r], got_settings[r]) for r in wanted]
    return len(cls_of), rows, sets, "+".join(sorted(b.packers)) or "not packed"


# ---- the XML kind ----------------------------------------------------------------------------------------------------------
def read_xml(f, unread):
    total, scripts, sets, under, top = 0, [], [], {}, {}
    items = []     # open instances: {cls, way, names of its children, deep}
    for what, a, _ in rbx.walk(f):
        if what == "open":
            items.append({"cls": a, "way": None, "kids": {}, "deep": False})
            total += 1
        elif what == "close":
            items.pop()
        elif what == "props":
            me, mum = items[-1], items[-2] if len(items) > 1 else None
            name = a["Name"].text or "" if "Name" in a else ""
            of = mum["kids"] if mum else top
            of[name] = of.get(name, 0) + 1
            own = part(name) + (f"#{of[name]}" if of[name] > 1 else "")
            me["way"] = f"{mum['way']}/{own}" if mum else own
            if me["cls"] in SCRIPTS:
                got = {k: rbx.xml_value(a[k]) for k in OF_SCRIPT if k in a}
                scripts.append(script(me["cls"], me["way"], {k: v for k, v in got.items() if v is not None}))
                continue
            me["deep"] = me["cls"] in DEEP if mum is None else mum["deep"]
            if mum is not None and mum["deep"]:
                s = me["way"].split("/")[0]
                under[s] = under.get(s, 0) + 1
                if under[s] > UNDER_CAP:
                    me["deep"] = False
            if mum is None or me["deep"] or me["cls"] == "Terrain" and mum["cls"] == "Workspace":
                got = {}
                for k, el in a.items():
                    if k not in SKIP:
                        v = None if el.tag == "SharedString" else rbx.xml_value(el)
                        got.update({k: None} if v is None else setting(k, *v))
                sets.append((me["way"], me["cls"], got))
    for s, n in under.items():
        if n > UNDER_CAP:
            unread.append(f"{s} has more than {UNDER_CAP} objects below it; the settings of the rest were not read.")
    place = any(c in SERVICES for _, c, _ in sets)
    return total, scripts, sets if place else [], "xml"


# ---- both ------------------------------------------------------------------------------------------------------------------
def read(path: str, known: set) -> dict:
    unread = []
    size = os.path.getsize(path)
    if size > FILE_CAP:
        raise Bad(f"The file is {size >> 20} MB, over the {FILE_CAP // 1_000_000} MB that are read.")
    with open(path, "rb") as f:
        head = f.read(8)
        f.seek(0)
        try:
            total, rows, sets, kind = (read_binary if head == b"<roblox!" else read_xml)(f, unread)
        except rbx.TooBig as e:
            raise Bad(f"The file {e}.") from None
        except rbx.Damaged as e:
            raise Bad(f"The file is damaged or not what it says it is: {str(e)[:200]}.") from None
    scripts, texts, sent, more = [], {}, 0, 0
    for way, cls, on, ctx, src, link in rows:
        sha = ""
        if src is None:
            unread.append(f"{way}: its text is not in the file.")
        else:
            if len(src) > TEXT_CAP:
                raise Bad(f"{way[:200]!r} has a text of {len(src) / 1e6:.0f} MB. Roblox takes 0.2 MB, so the file is damaged.")
            sha = hashlib.sha256(src).hexdigest()
            if sha not in known and sha not in texts:
                if sent > SEND_CAP:
                    more += 1
                else:
                    z = base64.b64encode(zlib.compress(src, 9)).decode()
                    sent += len(z)
                    texts[sha] = [len(src), zlib.crc32(src), z]
        scripts.append([way, cls, on, ctx, sha, link])
    odd = sorted({k for _, _, got in sets for k, v in got.items() if v is None})
    if odd:
        unread.append(f"{len(odd)} settings are of a kind that is not read, such as {', '.join(odd[:3])}.")
    return {"kind": kind, "instances": total, "scripts": scripts, "texts": texts, "more": more, "unread": unread,
            "settings": [[w, c, {k: v for k, v in g.items() if v is not None}] for w, c, g in sets]}


if __name__ == "__main__":
    ask = json.loads(sys.stdin.buffer.read())
    try:
        said = read(ask["file"], set(ask.get("known", ())))
    except Bad as e:
        said = {"refused": str(e)}
    except MemoryError:
        said = {"refused": "The file is too large for the memory that is free."}
    except OSError as e:
        said = {"refused": f"The file can't be read ({e.strerror or type(e).__name__})."}
    sys.stdout.write(json.dumps(said))
