"""The plain form of every value an effect has, and the ways in and out of it. Standard library only.

Plain form: numbers, true/false, text. NumberSequence [[time, value, envelope], ...], ColorSequence [[time, colour], ...], NumberRange [low, high],
Vector2/Vector3 lists, a colour "#rrggbb" (or [r, g, b] from 0 to 1 when it is no whole 8-bit colour), CFrame {"position", "rotation": 9 numbers, row
by row}, an enum's own name, and a reference as the other node's id."""
from __future__ import annotations

import math
import re
import struct
from functools import lru_cache

NUM, NS, NR, CS, C3, V2, V3 = "number", "NumberSequence", "NumberRange", "ColorSequence", "Color3", "Vector2", "Vector3"
CF, REF, FLAG, INT, PIC = "CFrame", "Ref", "bool", "int", "Content"
ENUMS = {
    "Enum.NormalId": {"Right": 0, "Top": 1, "Back": 2, "Left": 3, "Bottom": 4, "Front": 5},
    "Enum.ParticleOrientation": {"FacingCamera": 0, "FacingCameraWorldUp": 1, "VelocityParallel": 2, "VelocityPerpendicular": 3},
    "Enum.ParticleEmitterShape": {"Box": 0, "Sphere": 1, "Cylinder": 2, "Disc": 3},
    "Enum.ParticleEmitterShapeInOut": {"Outward": 0, "Inward": 1, "InAndOut": 2},
    "Enum.ParticleEmitterShapeStyle": {"Volume": 0, "Surface": 1},
    "Enum.ParticleFlipbookLayout": {"None": 0, "Grid2x2": 1, "Grid4x4": 2, "Grid8x8": 3, "Custom": 4},
    "Enum.ParticleFlipbookMode": {"Loop": 0, "OneShot": 1, "PingPong": 2, "Random": 3},
    "Enum.TextureMode": {"Stretch": 0, "Wrap": 1, "Static": 2},
    "Enum.PartType": {"Ball": 0, "Block": 1, "Cylinder": 2, "Wedge": 3, "CornerWedge": 4},
    "Enum.MeshType": {"Head": 0, "Torso": 1, "Wedge": 2, "Sphere": 3, "Cylinder": 4, "FileMesh": 5, "Brick": 6, "Prism": 7, "Pyramid": 8, "ParallelRamp": 9,
                      "RightAngleRamp": 10, "CornerWedge": 11},
    "Enum.Material": {"Plastic": 256, "SmoothPlastic": 272, "Neon": 288, "Wood": 512, "WoodPlanks": 528, "Marble": 784, "Basalt": 788, "Slate": 800,
                      "CrackedLava": 804, "Concrete": 816, "Limestone": 820, "Granite": 832, "Pavement": 836, "Brick": 848, "Pebble": 864, "Cobblestone": 880,
                      "Rock": 896, "Sandstone": 912, "CorrodedMetal": 1040, "DiamondPlate": 1056, "Foil": 1072, "Metal": 1088, "Grass": 1280,
                      "LeafyGrass": 1284, "Sand": 1296, "Fabric": 1312, "Snow": 1328, "Mud": 1344, "Ground": 1360, "Asphalt": 1376, "Salt": 1392, "Ice": 1536,
                      "Glacier": 1552, "Glass": 1568, "ForceField": 1584, "Air": 1792, "Water": 2048, "Cardboard": 2304, "Carpet": 2305,
                      "CeramicTiles": 2306, "ClayRoofTiles": 2307, "RoofShingles": 2308, "Leather": 2309, "Plaster": 2310, "Rubber": 2311},
}
_LIGHT = {"Brightness": NUM, "Color": C3, "Enabled": FLAG, "Shadows": FLAG}
_PART = {"Size": V3, "CFrame": CF, "Color": C3, "Transparency": NUM, "Material": "Enum.Material", "Anchored": FLAG, "CanCollide": FLAG, "CanQuery": FLAG,
         "CanTouch": FLAG, "CastShadow": FLAG, "Massless": FLAG}
_PICTURE = {"Texture": PIC, "Color3": C3, "Transparency": NUM, "Face": "Enum.NormalId", "ZIndex": INT}
PROPS: dict[str, dict[str, str]] = {
    "ParticleEmitter": {
        "Acceleration": V3, "Brightness": NUM, "Color": CS, "Drag": NUM, "EmissionDirection": "Enum.NormalId", "Enabled": FLAG, "FlipbookBlendFrames": FLAG,
        "FlipbookFramerate": NR, "FlipbookLayout": "Enum.ParticleFlipbookLayout", "FlipbookMode": "Enum.ParticleFlipbookMode", "FlipbookSizeX": INT, "FlipbookSizeY": INT,
        "FlipbookStartRandom": FLAG, "Lifetime": NR, "LightEmission": NUM, "LightInfluence": NUM, "LockedToPart": FLAG, "Orientation": "Enum.ParticleOrientation",
        "Rate": NUM, "RotSpeed": NR, "Rotation": NR, "Shape": "Enum.ParticleEmitterShape", "ShapeInOut": "Enum.ParticleEmitterShapeInOut", "ShapePartial": NUM,
        "ShapeStyle": "Enum.ParticleEmitterShapeStyle", "Size": NS, "Speed": NR, "SpreadAngle": V2, "Squash": NS, "Texture": PIC, "TimeScale": NUM,
        "Transparency": NS, "VelocityInheritance": NUM, "WindAffectsDrag": FLAG, "ZOffset": NUM},
    "Beam": {
        "Attachment0": REF, "Attachment1": REF, "Brightness": NUM, "Color": CS, "CurveSize0": NUM, "CurveSize1": NUM, "Enabled": FLAG, "FaceCamera": FLAG,
        "LightEmission": NUM, "LightInfluence": NUM, "Segments": INT, "Texture": PIC, "TextureLength": NUM, "TextureMode": "Enum.TextureMode", "TextureSpeed": NUM,
        "Transparency": NS, "Width0": NUM, "Width1": NUM, "ZOffset": NUM},
    "Trail": {
        "Attachment0": REF, "Attachment1": REF, "Brightness": NUM, "Color": CS, "Enabled": FLAG, "FaceCamera": FLAG, "Lifetime": NUM, "LightEmission": NUM,
        "LightInfluence": NUM, "MaxLength": NUM, "MinLength": NUM, "Texture": PIC, "TextureLength": NUM, "TextureMode": "Enum.TextureMode", "Transparency": NS,
        "WidthScale": NS},
    "PointLight": {**_LIGHT, "Range": NUM},
    "SpotLight": {**_LIGHT, "Range": NUM, "Angle": NUM, "Face": "Enum.NormalId"},
    "SurfaceLight": {**_LIGHT, "Range": NUM, "Angle": NUM, "Face": "Enum.NormalId"},
    "Attachment": {"CFrame": CF, "Visible": FLAG, "Position": V3, "Orientation": V3},
    "Part": {**_PART, "Shape": "Enum.PartType"},
    "MeshPart": {**_PART, "MeshId": PIC, "TextureID": PIC, "DoubleSided": FLAG},
    "SpecialMesh": {"MeshType": "Enum.MeshType", "MeshId": PIC, "TextureId": PIC, "Scale": V3, "Offset": V3, "VertexColor": V3},
    "Decal": _PICTURE,
    "Texture": {**_PICTURE, "StudsPerTileU": NUM, "StudsPerTileV": NUM, "OffsetStudsU": NUM, "OffsetStudsV": NUM},
    "Model": {}, "Folder": {},
}
EFFECT = {"ParticleEmitter", "Beam", "Trail", "PointLight", "SpotLight", "SurfaceLight", "Attachment"}
HEX = re.compile(r"#[0-9a-f]{6}")


class Wrong(ValueError):
    """A value that does not fit its property, in one plain sentence."""


@lru_cache(maxsize=100_000)
def f32(x: float) -> float:
    """The shortest decimal that is the same 32-bit number, so 0.1 stays 0.1."""
    if not math.isfinite(x):
        return x
    raw = struct.pack("<f", x)
    for digits in range(6, 10):
        s = float(f"{x:.{digits}g}")
        if struct.pack("<f", s) == raw:
            return s
    return x


def same32(a: float, b: float) -> bool:
    return struct.pack("<f", a) == struct.pack("<f", b)


def colour(c):
    c = [float(x) for x in c]
    if all(0 <= x <= 1 for x in c) and all(same32(round(x * 255) / 255, x) for x in c):
        return "#%02x%02x%02x" % tuple(round(x * 255) for x in c)
    return c


def rgb(c) -> list[float]:
    return [int(c[i:i + 2], 16) / 255 for i in (1, 3, 5)] if isinstance(c, str) else list(c)


def enum_name(kind: str, n: int):
    return next((k for k, v in ENUMS[kind].items() if v == n), n)


# ---- turns ---------------------------------------------------------------------------------------------------------------
UNIT = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]


def times(a, b) -> list[float]:
    return [sum(a[3 * r + k] * b[3 * k + c] for k in range(3)) for r in range(3) for c in range(3)]


def turn(r, v) -> list[float]:
    return [sum(r[3 * k + c] * v[c] for c in range(3)) for k in range(3)]


def onto(a: dict, b: dict) -> dict:
    """a * b, as CFrames."""
    p = turn(a["rotation"], b["position"])
    return {"position": [x + y for x, y in zip(a["position"], p)], "rotation": times(a["rotation"], b["rotation"])}


def back(a: dict) -> dict:
    r = a["rotation"]
    t = [r[0], r[3], r[6], r[1], r[4], r[7], r[2], r[5], r[8]]
    return {"position": [-x for x in turn(t, a["position"])], "rotation": t}


def oriented(deg) -> list[float]:
    """Orientation in degrees as Roblox applies it: Y, then X, then Z."""
    (sx, cx), (sy, cy), (sz, cz) = ((math.sin(math.radians(d)), math.cos(math.radians(d))) for d in deg)
    return [cy * cz + sy * sx * sz, sy * sx * cz - cy * sz, sy * cx, cx * sz, cx * cz, -sx, cy * sx * sz - sy * cz, sy * sz + cy * sx * cz, cy * cx]


def angled(deg) -> list[float]:
    """CFrame.Angles in degrees: X, then Y, then Z."""
    (sx, cx), (sy, cy), (sz, cz) = ((math.sin(math.radians(d)), math.cos(math.radians(d))) for d in deg)
    x, y, z = [1, 0, 0, 0, cx, -sx, 0, sx, cx], [cy, 0, sy, 0, 1, 0, -sy, 0, cy], [cz, -sz, 0, sz, cz, 0, 0, 0, 1]
    return times(times(x, y), z)


def placed(props: dict) -> None:
    """An attachment's Position and Orientation, folded into its CFrame."""
    cf = props.get("CFrame") or {"position": [0.0, 0.0, 0.0], "rotation": UNIT}
    p, o = props.pop("Position", None), props.pop("Orientation", None)
    props["CFrame"] = {"position": p or cf["position"], "rotation": [f32(x) for x in oriented(o)] if o else cf["rotation"]}


# ---- what a person or a session writes ------------------------------------------------------------------------------------
def _floats(v, what: str) -> list[float]:
    if isinstance(v, bool) or v is None:
        raise Wrong(f"{what} has to be a number.")
    if isinstance(v, (int, float)):
        out = [float(v)]
    elif isinstance(v, (list, tuple)):
        out = [y for x in v for y in _floats(x, what)]
    else:
        try:
            out = [float(x) for x in re.split(r"[\s,;]+", str(v).strip()) if x]
        except ValueError:
            raise Wrong(f"{what}: “{str(v)[:60]}” is not a number or a list of numbers.") from None
    if not out or not all(math.isfinite(x) for x in out):
        raise Wrong(f"{what}: “{str(v)[:60]}” is not a number or a list of numbers.")
    return out


def _many(v, n: int, what: str) -> list[float]:
    f = _floats(v, what)
    if len(f) != n:
        raise Wrong(f"{what} needs {n} numbers.")
    return f


def _colour(v, what: str):
    if isinstance(v, str):
        m = re.fullmatch(r"#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})", v.strip())
        if not m:
            raise Wrong(f"{what}: “{v[:40]}” is not a colour. Write it as #rrggbb.")
        return "#" + (m[1] if len(m[1]) == 6 else "".join(x * 2 for x in m[1])).lower()
    return colour(_many(v, 3, what))


def _rising(rows: list, what: str) -> list:
    if len(rows) == 1:
        rows = [rows[0], [1.0, *rows[0][1:]]]
        rows[0] = [0.0, *rows[0][1:]]
    if len(rows) > 20:
        raise Wrong(f"{what} has {len(rows)} keys; Roblox takes 20.")
    t = [r[0] for r in rows]
    if t[0] != 0 or t[-1] != 1 or any(b < a for a, b in zip(t, t[1:])):
        raise Wrong(f"{what}: the first key has to be at 0, the last at 1, and the times have to rise.")
    return rows


def given(kind: str, v, what: str):
    """A value as it was asked for, in the plain form, or Wrong."""
    if kind == FLAG:
        if not isinstance(v, bool):
            raise Wrong(f"{what} has to be true or false.")
        return v
    if kind == INT:
        f = _many(v, 1, what)[0]
        if f != int(f):
            raise Wrong(f"{what} has to be a whole number.")
        return int(f)
    if kind == NUM:
        return _many(v, 1, what)[0]
    if kind == PIC:
        if not isinstance(v, str) or len(v) > 400 or any(ord(c) < 32 for c in v):
            raise Wrong(f"{what} has to be an asset such as rbxassetid://123.")
        return v
    if kind.startswith("Enum."):
        name = str(v).split(".")[-1]
        if name not in ENUMS[kind]:
            raise Wrong(f"{what} has to be one of {', '.join(list(ENUMS[kind])[:12])}.")
        return name
    if kind in (V2, V3):
        return _many(v, 2 if kind == V2 else 3, what)
    if kind == C3:
        return _colour(v, what)
    if kind == NR:
        f = _floats(v, what)
        f = f * 2 if len(f) == 1 else f
        if len(f) != 2 or f[0] > f[1]:
            raise Wrong(f"{what} needs a low and a high number.")
        return f
    if kind == CF:
        if isinstance(v, dict) and set(v) <= {"position", "rotation", "orientation"}:
            r = _many(v["rotation"], 9, what) if "rotation" in v else oriented(_many(v.get("orientation", [0, 0, 0]), 3, what))
            return {"position": _many(v.get("position", [0, 0, 0]), 3, what), "rotation": [f32(x) for x in r]}
        return {"position": _many(v, 3, what), "rotation": list(UNIT)}
    if kind == REF:
        if v is not None and not isinstance(v, int):
            raise Wrong(f"{what} has to be the id of another node.")
        return v
    rows = []
    if kind == NS:
        if isinstance(v, str):
            v = [x for x in v.split(",") if x.strip()]
        for r in v if isinstance(v, (list, tuple)) else [v]:
            f = _floats(r, what)
            if len(f) > 3:
                raise Wrong(f"{what}: a key is time, value and, if wanted, envelope.")
            rows.append([0.0, f[0], 0.0] if len(f) == 1 else [*f, 0.0][:3])
        if len(rows) > 1 and any(isinstance(r, (int, float)) for r in v):
            raise Wrong(f"{what}: write the keys as [[time, value], ...].")
        return _rising(rows, what)
    if kind == CS:
        if isinstance(v, str) and "," not in v and " " not in v.strip():
            return _rising([[0.0, _colour(v, what)]], what)
        if isinstance(v, str):
            v = [x.split() for x in v.split(",") if x.strip()]
        if isinstance(v, (list, tuple)) and len(v) == 3 and all(isinstance(x, (int, float)) for x in v):
            return _rising([[0.0, _colour(v, what)]], what)
        for r in v if isinstance(v, (list, tuple)) else []:
            if not isinstance(r, (list, tuple)) or len(r) not in (2, 4):
                raise Wrong(f"{what}: a key is a time and a colour.")
            rows.append([_many(r[0], 1, what)[0], _colour(r[1] if len(r) == 2 else r[1:], what)])
        if not rows:
            raise Wrong(f"{what} needs keys of a time and a colour.")
        return _rising(rows, what)
    raise Wrong(f"{what} can't be set.")


def tidy(x: float) -> float:
    return float(f"{x:.7g}")


def scaled(kind: str, v, by, what: str):
    """The value times a number, or a colour times a colour."""
    if kind in (C3, CS):
        m = rgb(_colour(by, what)) if isinstance(by, (str, list)) else [_many(by, 1, what)[0]] * 3
        mix = lambda c: colour([min(1.0, max(0.0, a * b)) for a, b in zip(rgb(c), m)])  # noqa: E731
        return mix(v) if kind == C3 else [[t, mix(c)] for t, c in v]
    k = _many(by, 1, what)[0]
    if kind == NUM:
        return tidy(v * k)
    if kind == INT:
        return round(v * k)
    if kind == NS:
        return [[t, tidy(a * k), tidy(e * abs(k))] for t, a, e in v]
    if kind in (NR, V2, V3):
        out = [tidy(x * k) for x in v]
        return sorted(out) if kind == NR else out
    if kind == CF:
        return {"position": [tidy(x * k) for x in v["position"]], "rotation": v["rotation"]}
    raise Wrong(f"{what} can't be multiplied.")


def moved(kind: str, v, by, what: str):
    """The value plus a number (or numbers)."""
    f = _floats(by, what)
    if kind == NUM and len(f) == 1:
        return tidy(v + f[0])
    if kind == INT and len(f) == 1:
        return round(v + f[0])
    if kind == NS and len(f) == 1:
        return [[t, tidy(a + f[0]), e] for t, a, e in v]
    if kind in (NR, V2, V3) and len(f) in (1, len(v)):
        return [tidy(a + b) for a, b in zip(v, f * len(v) if len(f) == 1 else f)]
    if kind == CF and len(f) == 3:
        return {"position": [tidy(a + b) for a, b in zip(v["position"], f)], "rotation": v["rotation"]}
    raise Wrong(f"{what} can't be added to like that.")


# ---- the Rojo form --------------------------------------------------------------------------------------------------------
def untagged(v):
    return next(iter(v.values())) if isinstance(v, dict) and len(v) == 1 and "keypoints" not in v and "position" not in v else v


def from_rojo(kind: str, v, what: str):
    v = untagged(v)
    try:
        if kind == CF:
            o = v.get("orientation") or v.get("rotation") or [[1, 0, 0], [0, 1, 0], [0, 0, 1]] if isinstance(v, dict) else v[3:]
            p = v.get("position", [0, 0, 0]) if isinstance(v, dict) else v[:3]
            return {"position": _many(p, 3, what), "rotation": _many(o, 9, what)}
        if kind == NS and isinstance(v, dict):
            return [[float(k["time"]), float(k["value"]), float(k.get("envelope", 0))] for k in v["keypoints"]]
        if kind == CS and isinstance(v, dict):
            return [[float(k["time"]), colour(k["color"])] for k in v["keypoints"]]
        if kind.startswith("Enum.") and isinstance(v, int):
            return enum_name(kind, v)
        return given(kind, v, what)
    except (KeyError, TypeError, AttributeError, IndexError):
        raise Wrong(f"{what} is not written like a {kind}.") from None


def to_rojo(kind: str, v):
    if kind == NS:
        return {NS: {"keypoints": [{"time": t, "value": a, "envelope": e} for t, a, e in v]}}
    if kind == CS:
        return {CS: {"keypoints": [{"time": t, "color": rgb(c)} for t, c in v]}}
    if kind == NR:
        return {NR: v}
    if kind == C3:
        return {C3: rgb(v)}
    if kind == CF:
        r = v["rotation"]
        return {CF: {"position": v["position"], "orientation": [r[:3], r[3:6], r[6:]]}}
    return v


TYPED = {"Color3", "Vector2", "Vector3", "CFrame", "NumberSequence", "ColorSequence", "NumberRange", "BrickColor", "UDim", "UDim2", "EnumItem"}


def from_rojo_attribute(v):
    if isinstance(v, dict) and len(v) == 1:
        k, x = next(iter(v.items()))
        if k in (V2, V3):
            return {"type": k, "value": [float(y) for y in x]}
        if k in (C3, NS, CS, NR, CF):
            return {"type": k, "value": from_rojo(k, v, "An attribute")}
        if k == "Color3uint8":
            return {"type": C3, "value": colour([y / 255 for y in x])}
        return x if isinstance(x, (str, int, float, bool)) else {"type": k, "value": x}
    return v


def to_rojo_attribute(v):
    if isinstance(v, bool):
        return {"Bool": v}
    if isinstance(v, (int, float)):
        return {"Float64": v}
    if isinstance(v, str):
        return {"String": v}
    if v["type"] in (NS, CS, NR, C3, CF):
        return to_rojo(v["type"], v["value"])
    return {v["type"]: v["value"]}


def given_attribute(v, what: str):
    """An attribute as it was asked for: true/false, a number, a text, or {"type", "value"}."""
    if isinstance(v, bool) or isinstance(v, str) and len(v) <= 100_000:
        return v
    if isinstance(v, (int, float)) and math.isfinite(v):
        return v
    if isinstance(v, dict) and set(v) == {"type", "value"} and v["type"] in (C3, V2, V3, CF, NS, CS, NR):
        return {"type": v["type"], "value": given(v["type"], v["value"], what)}
    raise Wrong(f"{what} has to be true or false, a number, a text, or {{\"type\": \"Vector3\", \"value\": [0, 1, 0]}}.")
