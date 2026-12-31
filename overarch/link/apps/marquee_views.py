"""The same views of a map after every save: fixed cameras per place, a set of pictures per save, and pairs with what changed.

A session takes the pictures with Studio's own screen_capture. Studio sometimes gives back the view of the camera before; so every
camera gets a small black and white code in front of it that names the camera and the set, and view_take reads it. No tool here
talks to Studio. Everything is in data/link/views/<place id>/."""
from __future__ import annotations

import json
import math
import secrets
import shutil
import time
from pathlib import Path

from .. import folders, pics
from ..placekit import luau
from ..safe import MEDIA_MEMORY, Refused, choice, decimal, flag, line, many, number, obj, path, run, text, when
from ..tool import Tool
from .marquee_places import GAME, PLACE
from .marquee_store import Turn, full, listed, load, place_of, save, store, words

STILL = (".png", ".jpg", ".jpeg", ".webp", ".bmp")
CAMERAS, SETS, PAIRS = 60, 400, 24
ALL_VIEWS = 2_000_000_000
WORKER = Path(__file__).resolve().parent.parent / "placekit" / "views_worker.py"
ENDS = "1001"


# ---- the store ---------------------------------------------------------------------------------------------------------------
def _dir(p) -> Path:
    return store("views", str(p["id"]))


class Book:
    """The cameras and sets of one place; written once, when nothing went wrong."""

    def __init__(self, p, write=False):
        self.at, self.write = _dir(p) / "views.json", write

    def __enter__(self) -> dict:
        self.turn = Turn(self.at.parent if self.write or self.at.is_file() else store("views"))
        self.turn.__enter__()
        try:
            self.d = load(self.at)
            if self.d.get("damaged"):
                raise Refused(f"The list of cameras and sets was damaged and lies aside as {self.d['damaged']}. Its pictures are still in {self.at.parent.as_posix()}. Give the cameras again.")
            self.d.setdefault("cameras", [])
            self.d.setdefault("sets", [])
            self.d.setdefault("n", 0)
        except BaseException:
            self.turn.__exit__(None, None, None)
            raise
        return self.d

    def __exit__(self, kind, *rest):
        try:
            if self.write and kind is None:
                save(self.at, self.d)
        finally:
            self.turn.__exit__(kind, *rest)


def _cam(d: dict, v) -> dict:
    v = str(v).strip().lstrip("#")
    hit = [c for c in d["cameras"] if not c.get("gone") and (str(c["n"]) == v or c["name"].lower() == v.lower())]
    if not hit:
        have = ", ".join(f"{c['n']} {c['name']}" for c in d["cameras"] if not c.get("gone"))
        raise Refused(f"There is no camera “{line(v, 60)}” here. " + (f"There are: {have}." if have else "view_camera makes the first one."))
    return hit[0]


def _set(d: dict, which: str) -> dict:
    """newest, a version number, or #4 for the set with that number"""
    sets = [s for s in d["sets"] if s["pictures"]]
    v = which.strip().lower()
    hit = sets[-1:] if v == "newest" else [s for s in sets if v == f"#{s['n']}"] if v.startswith("#") else [s for s in sets if str(s.get("version")) == v.lstrip("v")]
    if not hit:
        raise Refused(f"There is no set of pictures “{line(which, 40)}”. " + ("There are: " + ", ".join(_name(s) for s in sets[-12:]) + "." if sets else "view_shoot begins the first one."))
    return hit[-1]


def _name(s: dict) -> str:
    return f"#{s['n']} ({f'version {s_v}' if (s_v := s.get('version')) else s.get('label') or 'no version'}, {when(s['at'])})"


# ---- cameras -------------------------------------------------------------------------------------------------------------------
READ = 'local c = workspace.CurrentCamera; local a, b = c.CFrame.Position, c.CFrame.Position + c.CFrame.LookVector * 50; return string.format("at %.1f %.1f %.1f  look %.1f %.1f %.1f  fov %.0f", a.X, a.Y, a.Z, b.X, b.Y, b.Z, c.FieldOfView)'


def view_camera(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    who = words(a["who"], 80)
    if bool(a.get("cameras")) == bool(a.get("remove")):
        raise Refused("Give `cameras` to add or change some, or `remove` to take some out.")
    said = []
    with Book(p, True) as d:
        for v in a.get("remove", []):
            c = _cam(d, v)
            c["gone"] = time.time()
            said.append(f"camera {c['n']} {c['name']} is out; its old pictures stay")
        for new in a.get("cameras", []):
            name = words(new["name"], 60)
            if name.lstrip("#").isdigit() or not name:
                raise Refused("A camera needs a name with letters in it.")
            way = [y - x for x, y in zip(new["at"], new["look"])]
            long = math.hypot(*way)
            if long < 0.5:
                raise Refused(f"{name}: `at` and `look` are the same point.")
            if math.hypot(way[0], way[2]) < 0.02 * long:
                raise Refused(f"{name}: a camera can't look exactly straight down or up, because then nobody can say which way is up in the picture. Move `look` a little to one side.")
            row = {"name": name, "at": [round(x, 2) for x in new["at"]], "look": [round(x, 2) for x in new["look"]], "fov": new.get("fov"), "who": who, "since": time.time()}
            old = next((c for c in d["cameras"] if not c.get("gone") and c["name"].lower() == name.lower()), None)
            if old and all(old.get(k) == row[k] for k in ("at", "look", "fov")):
                said.append(f"camera {old['n']} {name} is as it was")
                continue
            if old:  # another view is another camera: its pictures can't be compared with the old ones
                old["gone"] = time.time()
            if sum(not c.get("gone") for c in d["cameras"]) >= CAMERAS:
                raise Refused(f"There are {CAMERAS} cameras already. Remove some.")
            used = {c["n"] for c in d["cameras"] if not c.get("gone")} | {n for s in d["sets"][-1:] for n in map(int, s["cameras"])}
            row["n"] = next(n for n in range(1, 10_000) if n not in used and n % 64 not in {u % 64 for u in used} and n > max((c["n"] for c in d["cameras"]), default=0))
            d["cameras"].append(row)
            said.append(f"camera {row['n']} {name}" + (f" (instead of camera {old['n']}, whose pictures aren't compared with the new ones)" if old else ""))
    return {"text": f"{full(g, p)}: " + "; ".join(said) + ".", "data": {"cameras": [c for c in d["cameras"] if not c.get("gone")]}}


def _cam_row(c: dict) -> str:
    return f"camera {c['n']} {c['name']}: at {_v(c['at'])}, looks at {_v(c['look'])}" + (f", field of view {c['fov']:g}" if c.get("fov") else "")


def _set_row(s: dict) -> str:
    return f"{_name(s)}: {len(s['pictures'])} of {len(s['cameras'])} pictures" + (f", {n} not proven" if (n := sum(x["proof"] == "none" for x in s["pictures"].values())) else "")


def _cameras_now(app, a, r) -> str:
    g, p = place_of(app, a["place"], a.get("game"))
    with Book(p) as d:
        cams = [c for c in d["cameras"] if not c.get("gone")]
    return f"{len(cams)} cameras in {full(g, p)}" + "".join(f"\n- {_cam_row(c)}" for c in cams)


def _set_now(app, a, r) -> str:
    if a.get("dry_run"):
        return ""
    with Book(place_of(app, a["place"], a.get("game"))[1]) as d:
        s = next((s for s in d["sets"] if s["n"] == r["data"]["set"]), None)
    if s is None:
        raise Refused(f"there is no set #{r['data']['set']}")
    return f"set {_set_row(s)}."


def view_list(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    with Book(p) as d:
        pass
    cams = [c for c in d["cameras"] if not c.get("gone")]
    if not cams:
        return {"text": f"{full(g, p)} has no cameras yet. view_camera makes them. To read where the Studio camera stands now, run this in the Edit view:\n{READ}", "data": {"cameras": [], "sets": []}}
    rows = [_cam_row(c) for c in cams]
    sets = [f"set {_set_row(s)}" for s in d["sets"][::-1]]
    return {"text": f"{full(g, p)}:\n" + listed([*rows, *sets], a, 40), "data": {"cameras": cams, "sets": [{k: v for k, v in s.items() if k != "nonce"} for s in d["sets"][-20:]], "folder": _dir(p).as_posix()}}


def _v(v) -> str:
    return " ".join(f"{x:g}" for x in v)


# ---- taking a set -----------------------------------------------------------------------------------------------------------------
def code(camera: int, nonce: int, key: int) -> str:
    """The same as in views_worker.py, which reads it."""
    body = (camera & 63) << 8 | nonce & 255
    v = (body << 20 ^ key * 2654435761) & 0xFFFFFFFFFF
    for _ in range(4):
        v = (v ^ v >> 17) * 0x2545F491 & 0xFFFFFFFFFF
    bits = f"{body << 10 | v >> 13 & 1023:024b}"
    return f"{ENDS[0]}{bits[:12]}{ENDS[1]}{ENDS[2]}{bits[12:]}{ENDS[3]}"


def view_shoot(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    who, play = words(a["who"], 80), a.get("in") == "play"
    with Book(p, True) as d:
        cams = [_cam(d, v) for v in a["cameras"]] if a.get("cameras") else [c for c in d["cameras"] if not c.get("gone")]
        if not cams:
            raise Refused(f"{full(g, p)} has no cameras yet. view_camera makes them.")
        if a.get("again"):
            s = next((s for s in d["sets"] if f"#{s['n']}" == a["again"]), None)
            if not s:
                raise Refused(f"There is no set {line(a['again'], 20)}.")
            if not a.get("cameras"):
                cams = [c for c in cams if str(c["n"]) in s["cameras"] and str(c["n"]) not in s["pictures"]]
                if not cams:
                    raise Refused("That set has all its pictures.")
        else:
            if len(d["sets"]) >= SETS:
                raise Refused(f"This place has {SETS} sets of pictures already. The owner decides which go.")
            d["n"] += 1
            late = {s["nonce"] for s in d["sets"][-40:]}
            s = {"n": d["n"], "nonce": secrets.choice([x for x in range(256) if x not in late]), "at": time.time(), "who": who, "version": a.get("version"), "label": words(a.get("label", ""), 80), "in": "play" if play else "edit", "cameras": [], "pictures": {}}
            d["sets"].append(s)
        s["cameras"] = sorted({*s["cameras"], *(str(c["n"]) for c in cams)}, key=int)
        top = folders.write_folder(a.get("to"), f"views-{p['id']}-{s['n']}")
        rows = [{**c, "fov": c.get("fov") if play else None, "code": code(c["n"], s["nonce"], p["id"])} for c in cams]
        steps, files = [], []
        if play:
            text_ = luau.boards(rows, True)
            for c in rows:
                args = {"studio_id": "<id>", "datamodel_type": "Client", "capture_id": f"camera{c['n']}"}
                files.append(folders.write(str(top / f"camera-{c['n']}.luau"), text_.replace("local CAMERA = 1 ", f"local CAMERA = {c['n']} ", 1))["path"])
                steps.append(f"camera {c['n']} {c['name']}: execute_luau (Client) {files[-1]}, then in the next message screen_capture {json.dumps(args)}, then copy the picture to {c['n']}.jpg")
        else:
            files.append(folders.write(str(top / "codes-on.luau"), luau.boards(rows, False))["path"])
            steps.append(f"execute_luau (Edit) {files[0]}")
            for c in rows:
                args = {"studio_id": "<id>", "datamodel_type": "Edit", "capture_id": f"camera{c['n']}", "camera_position": c["at"], "look_at_position": c["look"]}
                steps.append(f"camera {c['n']} {c['name']}: screen_capture {json.dumps(args)}, alone in its message; copy the picture to {c['n']}.jpg")
        files.append(folders.write(str(top / "codes-off.luau"), luau.boards_end(play))["path"])
        steps.append(f"execute_luau ({'Client' if play else 'Edit'}) {files[-1]}")
        given = [{"camera": str(c["n"]), "path": f"{c['n']}.jpg"} for c in rows]
        steps.append(f"view_take {json.dumps({'place': str(p['id']), 'set': '#' + str(s['n']), 'pictures': given})} with the real paths, in the order you took them")
        sheet = folders.write(str(top / "steps.txt"), "\n".join(f"{i}. {x}" for i, x in enumerate(steps, 1)) + "\n")["path"]
    return {"text": f"Set {_name(s)} of {full(g, p)}, {len(cams)} cameras. The steps, one by one with their exact inputs: {sheet}\n"
                    f"In short: run {'camera-N.luau' if play else 'codes-on.luau'}, take one picture per message, copy each out of the session's tool results into your project, run codes-off.luau, then view_take.\n"
                    + ("A minimised Studio gives black pictures. Don't move the Studio camera's field of view in between." if not play else "Hold still: no other script may move the camera meanwhile."),
            "data": {"set": s["n"], "steps": sheet, "files": files, "cameras": [c["n"] for c in cams]}}


def look(app, pictures: list[dict], refs: list[dict], key: int, cancel) -> list[dict]:
    exe, libs = pics._exe(app)
    r = json.loads(run([exe, "-I", "-B", str(WORKER), libs], WORKER.parent, 180, json.dumps({"pictures": pictures, "references": refs, "key": key}), cancel, {"OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"},
                       memory=MEDIA_MEMORY))
    if r.get("refused"):
        raise Refused(r["refused"])
    return r["pictures"]


def judge(said: int, r: dict, nonce: int, names: dict[int, str]) -> tuple[int | None, str, str]:
    """(the camera this picture really is from or None, proof: code, alike or none, what to say). names: the cameras of the set."""
    if r["dark"]:
        return None, "none", "is black or one colour: Studio was minimised or not ready, or something stands right in front of the camera. Take it again, or move the camera"
    if r["camera"] is not None:
        if r["nonce"] != nonce:
            return None, "code", "is from another set of pictures (an old view came back). Take it again"
        real = next((n for n in names if n % 64 == r["camera"]), None)
        if real is None:
            return None, "code", "shows the code of a camera this set hasn't. Take it again"
        return real, "code", "" if real == said else f"LAGS: it shows camera {real} {names[real]}"
    if r["as_before"] is not None and r["as_before"] < 0.4:
        return None, "none", "is the same as the picture before it: the view did not change. Take it again"
    like = [x for x in r["like"] if x[0] in names]
    if like and like[0][1] >= 0.6 and (len(like) < 2 or like[0][1] - like[1][1] >= 0.15):
        if like[0][0] == said:
            return said, "alike", "has no code that can be read, but looks like this camera's earlier picture"
        return None, "alike", f"has no code that can be read and looks like camera {like[0][0]} {names[like[0][0]]}. Take it again"
    return said, "none", "has no code that can be read, so nothing proves that it shows this camera"


def view_take(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    key = p["id"]
    top = _dir(p)
    given = [(x, folders.read_path(x["path"], STILL)) for x in a["pictures"]]
    with Book(p) as d:
        pass
    s = next((s for s in d["sets"] if f"#{s['n']}" == a["set"].strip()), None)
    if not s:
        raise Refused(f"There is no set {line(a['set'], 20)}. view_shoot begins one and says its number, such as #3.")
    names = {c["n"]: c["name"] for c in d["cameras"] if str(c["n"]) in s["cameras"]}
    want = []
    for x, _ in given:
        n = _cam(d, x["camera"])["n"]
        if n not in names:
            raise Refused(f"Camera {n} is not in set #{s['n']}.")
        want.append(n)
    refs = {}
    for old in d["sets"]:
        if old is not s:
            refs.update({int(n): x["file"] for n, x in old["pictures"].items() if int(n) in names and x["proof"] == "code"})
    refs = [{"n": n, "path": str(top / f)} for n, f in refs.items() if (top / f).is_file()]
    new = top / f"tmp-{secrets.token_hex(4)}"
    try:
        new.mkdir(parents=True)
        if sum(f.stat().st_size for f in store("views").glob("*/*/*.png")) > ALL_VIEWS:
            raise Refused(f"The pictures of all places take more than 2 GB ({store('views').as_posix()}). The owner decides which go.")
        saw = look(app, [{"path": str(real), "out": str(new / f"{i}.png")} for i, (_, real) in enumerate(given)], refs, key, cancel)
        rows, kept, lags, size = [], {}, 0, set()
        for i, (n, r) in enumerate(zip(want, saw)):
            real, proof, say = judge(n, r, s["nonce"], names)
            lags += say.startswith("LAGS")
            if proof == "none" and real is not None and not a.get("unproven"):
                real, say = None, say + ". Not kept; with `unproven` it is, marked as such"
            if say:
                rows.append(f"picture for camera {n} {names[n]} {say}")
            if real is not None and (real not in kept or proof == "code"):
                kept[real] = (i, proof, r)
                size.add((r["w"], r["h"]))
        if lags and lags == len(want) - 1:
            rows.append("Every picture shows the view before its own: Studio is one behind. Take one more at the end, or each one twice")
        if not a.get("dry_run") and kept:
            with Book(p, True) as d:
                s = next(x for x in d["sets"] if x["n"] == s["n"])
                (top / str(s["n"])).mkdir(exist_ok=True)
                for n, (i, proof, r) in kept.items():
                    f = f"{s['n']}/{n}-{secrets.token_hex(3)}.png"
                    shutil.move(new / f"{i}.png", top / f)
                    s["pictures"][str(n)] = {"file": f, "proof": proof, "w": r["w"], "h": r["h"], "at": time.time()}
    except OSError as e:
        raise Refused(f"The pictures could not be stored ({e.strerror or type(e).__name__}).") from None
    finally:
        shutil.rmtree(new, ignore_errors=True)
    done = {int(n) for n in s["pictures"]} | set(kept)
    miss = [n for n in names if n not in done]
    if len(size) > 1:
        rows.append(f"The pictures have different sizes ({', '.join(f'{w} x {h}' for w, h in sorted(size))}), so pairs won't fit")
    head = f"{full(g, p)}, set #{s['n']}: {len(kept)} of {len(given)} pictures {'would be' if a.get('dry_run') else 'are'} kept, {sum(x[1] == 'code' for x in kept.values())} proven by their code." + \
           (f" Still missing: {', '.join(f'{n} {names[n]}' for n in miss)}. view_shoot with `again`: \"#{s['n']}\" gives the steps for these." if miss else " The set is complete.")
    return {"text": "\n".join([head, *rows]), "data": {"set": s["n"], "kept": sorted(kept), "missing": miss, "lagged": lags, "pictures": saw}}


# ---- before and after ----------------------------------------------------------------------------------------------------------------
def view_compare(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    with Book(p) as d:
        pass
    new = _set(d, a.get("after", "newest"))
    if a.get("before"):
        old = _set(d, a["before"])
    else:
        old = next((s for s in d["sets"][::-1] if s["pictures"] and s["n"] < new["n"]), None)
        if not old:
            raise Refused(f"There is no set before {_name(new)} to compare with.")
    if old["n"] == new["n"]:
        raise Refused("Both are the same set.")
    top, names = _dir(p), {str(c["n"]): c["name"] for c in d["cameras"]}
    pick = [str(_cam(d, v)["n"]) for v in a["cameras"]] if a.get("cameras") else sorted({*old["pictures"], *new["pictures"]}, key=int)
    both = [n for n in pick if n in old["pictures"] and n in new["pictures"]]
    only = [n for n in pick if n not in both]
    both, later = both[:PAIRS], both[PAIRS:]
    if not both:
        raise Refused(f"{_name(old)} and {_name(new)} have no camera in common.")
    out, rows, images, notes = folders.write_folder(a.get("to"), f"pairs-{p['id']}"), [], [], []
    for n in both:
        x, y = old["pictures"][n], new["pictures"][n]
        to = {"to": str(out / f"camera-{n}.png")}
        r = pics._work(app, "difference", {"before": str(top / x["file"]), "after": str(top / y["file"]), "before_label": f"{old.get('version') or '#' + str(old['n'])}", "after_label": f"{new.get('version') or '#' + str(new['n'])}",
                                  "tolerance": a.get("tolerance", 12), "scale": True, "title": f"{names[n]}, camera {n}"}, cancel, pics.QUICK, pics._one_file(to, "pair"))
        rows.append((r["data"]["changed_share"], n, r["images"], "none" in (x["proof"], y["proof"]), (x["w"], x["h"]) != (y["w"], y["h"]), len(r["data"]["areas"])))
    rows.sort(key=lambda x: -x[0])
    said = [f"camera {n} {names[n]}: {share:.1f} % of the pixels changed{f' in {areas} areas' if areas else ''}" + (", one of the two is not proven to show this camera" if bad else "") + (", the sizes differ, so edges count as changed" if odd else "")
            for share, n, _, bad, odd, areas in rows]
    images = [f for *_, f, _, _, _ in rows for f in f][:6]
    if later:
        notes.append(f"{PAIRS} cameras at once; not looked at: {', '.join(later)}. Name these with `cameras`.")
    if only:
        notes.append(f"Only one of the sets has camera {', '.join(only)}.")
    if len(rows) > 1 and min(r[0] for r in rows) > 60:
        notes.append("Every view changed a lot: that is more likely light, sky or another picture size than the map.")
    return {"text": "\n".join([f"{full(g, p)}, {_name(old)} against {_name(new)}. Before, after and marked, side by side: {out.as_posix()}", listed(said, a), *notes]),
            "images": images, "data": {"folder": out.as_posix(), "before": old["n"], "after": new["n"], "changed": {n: share for share, n, *_ in rows}}}


XYZ = dict(one=decimal("x, y or z in studs", -200_000, 200_000), most=3, least=3)
CAM = text("its number or name", 60)
WHO = text("your session's name", 80)
PAGE = number("which part of a long answer", 1, 10_000)
SET = text("newest, a version number, or #4 for the set with that number", 30)
TOOLS = [
    Tool("view_list", "The fixed cameras of a place and which sets of pictures there are.", obj(("place",), place=PLACE, game=GAME, page=PAGE), view_list),
    Tool("view_camera", "Add, change or remove fixed cameras of a place, for before and after pictures of the map. A camera that moves gets a new number, so its pictures are never compared with the old view.",
         obj(("place", "who"), place=PLACE, game=GAME, who=WHO, remove=many("cameras to take out", CAM, CAMERAS),
             cameras=many("the cameras", obj(("name", "at", "look"), name=text("a short name", 60), at=many("where it stands: x, y, z", **XYZ), look=many("the point it looks at: x, y, z", **XYZ),
                                             fov=decimal("field of view; only used in a playtest", 5, 120)), CAMERAS)), view_camera, changes=True, now=_cameras_now),
    Tool("view_shoot", "Begin a set of pictures for a save: writes the Luau that puts a code in front of every camera, and the exact Studio calls in order. You take the pictures; view_take checks them.",
         obj(("place", "who"), place=PLACE, game=GAME, who=WHO, version=number("the version number of this save", 1, 10_000_000), label=text("a few words about it", 80), cameras=many("only these", CAM, CAMERAS),
             **{"in": choice("where the pictures are taken (edit)", "edit", "play")}, again=text("#4: more pictures for that set, without `cameras` the missing ones", 12, pattern=r"#\d{1,6}"), to=path("a new folder")), view_shoot, changes=True, now=_set_now),
    Tool("view_take", "Take the pictures of a set. Reads the code in each one, so a picture that shows the camera before, or did not change at all, is found, filed under the camera it really shows, and named to be taken again.",
         obj(("place", "set", "pictures"), place=PLACE, game=GAME, set=text("the set's number, such as #4", 12), pictures=many("in the order you took them", obj(("camera", "path"), camera=CAM, path=path("the picture")), CAMERAS * 2),
             unproven=flag("true: also keep pictures nothing proves, marked as such"), dry_run=flag("true: only check")), view_take, changes=True, long=180, now=_set_now),
    Tool("view_compare", "Before and after of every camera, side by side with what changed marked, most changed first. Without `before` it is the set before the newest.",
         obj(("place",), place=PLACE, game=GAME, before=SET, after=SET, cameras=many("only these", CAM, CAMERAS), tolerance=number("smaller differences don't count (12 of 255)", 0, 254), to=path("a new folder"), page=PAGE), view_compare, long=280),
]
