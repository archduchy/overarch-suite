"""Send to project: the only place where Foley writes outside its own folder. First a plan (an exact list, nothing is
written), then the copy of that very plan. It makes new files only: nothing is overwritten, moved or deleted."""
from __future__ import annotations

import filecmp
import json
import os
import re
import secrets
import shutil
import struct
import threading
import time
import urllib.parse
from pathlib import Path

from .config import ROOT, inside, projects
from .store import IMAGE, credit_line

RESERVED = {"con", "prn", "aux", "nul", *(f"{a}{i}" for a in ("com", "lpt") for i in range(1, 10))}
MAX_FILES = 500
WITH_MODEL = IMAGE | {".bin", ".mtl"}  # what may come along because a model names it
LINKS = {"CC0": "https://creativecommons.org/publicdomain/zero/1.0/"}


class Refused(Exception):
    'Details left out.'


def subfolder(text: str) -> list[str]:
    parts = [p for p in re.split(r"[\\/]", text.strip()) if p != ""]
    if text.strip().startswith(("\\", "/")) or len(parts) > 12:
        raise Refused("Write the subfolder as a path inside the project, such as assets/sounds.")
    for p in parts:
        if p in (".", "..") or re.search(r'[<>:"|?*\x00-\x1f]', p) or p != p.strip() or p.endswith(".") or len(p) > 100 \
                or p.split(".")[0].lower() in RESERVED:
            raise Refused(f'"{p}" cannot be a folder name.')
        if p.lower() in (".git", ".claude", "node_modules"):
            raise Refused(f"Foley does not copy into {p}.")
    return parts


def no_go(cfg: dict, folder) -> str:
    """The place Foley never copies into that this folder (its real path) lies in, or ""."""
    never = [s["folder"] for s in cfg["sources"]] + [str(ROOT), os.path.join(os.path.expanduser("~"), ".claude")]
    never += [os.environ[k] for k in ("SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramData") if os.environ.get(k)]
    real = os.path.realpath(folder)
    return next((n for n in never if inside(real, os.path.realpath(n))), "")


def fits(cfg: dict, to, final) -> str:
    """Why a file must not be written there, or "". to: the checked folder; what it leads to is looked at, links included."""
    parent = Path(final).parent
    if not inside(os.path.realpath(parent), to):
        return "its folder leads somewhere else"
    return "its folder is not one Foley copies into" if no_go(cfg, parent) else ""


def target(cfg: dict, project: str, sub: str) -> tuple[Path, Path]:
    """(project, folder to copy into), real paths, after every check. The folder may not exist yet."""
    if not project or not os.path.isabs(project) or not os.path.isdir(project):
        raise Refused("That project folder is not there.")
    top = Path(os.path.realpath(project))
    if len(top.parts) < 2:
        raise Refused("Pick a folder, not a whole drive.")
    to = Path(os.path.realpath(top.joinpath(*subfolder(sub))))
    if not inside(to, top):
        raise Refused("That subfolder leads out of the project.")
    if n := no_go(cfg, to):
        raise Refused(f"Foley does not copy into {n}.")
    p = to
    while not p.exists() and p != top:
        p = p.parent
    if not p.is_dir():
        raise Refused(f"{p.name} is a file, not a folder.")
    if len(str(to)) > 200:
        raise Refused("That path is too long.")
    return top, to


# ---- files a model needs beside it -------------------------------------------------------------------------------------
NAMES_FILES = {".gltf", ".glb", ".obj", ".fbx", ".dae"}  # the other kinds are copied alone


def needs(path: str, bad: list | None = None) -> tuple[list[str], list[str]]:
    """(files this model names that are there, below its own folder; names it asks for that are not).
    A model whose names cannot be read is added to bad, with the reason."""
    here, ext = os.path.dirname(path), os.path.splitext(path)[1].lower()
    names: list[str] = []
    try:
        if ext in NAMES_FILES and os.path.getsize(path) > 200_000_000:
            if bad is not None:
                bad.append(f"{path}: larger than 200 MB")
            return [], []
        if ext in (".gltf", ".glb"):
            with open(path, "rb") as f:
                b = f.read()
            if ext == ".glb":
                b = b[20:20 + struct.unpack("<I", b[12:16])[0]] if b[:4] == b"glTF" and len(b) > 20 else b"{}"
            d = json.loads(b)
            for key in ("buffers", "images"):
                names += [urllib.parse.unquote(x["uri"]) for x in d.get(key) or [] if isinstance(x, dict)
                          and isinstance(x.get("uri"), str) and not x["uri"].startswith("data:")]
        elif ext == ".obj":
            with open(path, encoding="utf-8", errors="replace") as f:
                libs = re.findall(r"(?m)^mtllib\s+(.+?)\s*$", f.read(200_000))
            for m in libs:
                names.append(m)
                p = os.path.join(here, m)
                if below(p, here) and os.path.isfile(p) and os.path.getsize(p) < 5_000_000:
                    for t in re.findall(r"(?mi)^\s*(?:map_\w+|bump|disp|norm|refl)\s+(.+?)\s*$", Path(p).read_text("utf-8", "replace")):
                        names.append(os.path.join(os.path.dirname(m), re.sub(r"^(-\w+(\s+[\d.-]+)*\s+)+", "", t)))
        elif ext == ".fbx":
            with open(path, "rb") as f:
                b = f.read()
            for m in re.finditer(rb"RelativeFilenameS(.{4})", b, re.S):
                n = struct.unpack("<I", m.group(1))[0]
                names.append(b[m.end():m.end() + min(n, 1000)].decode("utf-8", "replace"))
            names += [m.decode("utf-8", "replace") for m in re.findall(rb'RelativeFilename: "([^"]{1,500})"', b)]
        elif ext == ".dae":
            names += re.findall(r"<init_from>\s*([^<]+\.\w{2,4})\s*</init_from>", Path(path).read_text("utf-8", "replace"))
    except (OSError, ValueError, struct.error, KeyError, AttributeError, TypeError) as e:
        if bad is not None:
            bad.append(f"{path}: {type(e).__name__}: {e}")
        return [], []
    there, missing = {}, []  # one file can be named in two ways
    for n in dict.fromkeys(names):
        n = n.strip().replace("/", "\\")
        n = n[2:] if n.startswith(".\\") else n
        if not n or "\0" in n:
            continue
        p = os.path.normpath(os.path.join(here, n))
        if not os.path.isabs(n) and ":" not in n and below(p, here) and os.path.isfile(p):
            there.setdefault(p.lower(), os.path.relpath(p, here))
        else:
            missing.append(n.rsplit("\\", 1)[-1])
    return list(there.values()), missing


def below(p: str, folder: str) -> bool:
    return inside(os.path.realpath(p), os.path.realpath(folder))


# ---- plan and copy -----------------------------------------------------------------------------------------------------
class Sender:
    def __init__(self, lib, log=lambda t: None):
        self.lib, self.log = lib, log
        self.lock = threading.Lock()
        self.plans: dict[str, dict] = {}
        self.busy = {"on": False, "done": 0, "total": 0, "name": ""}
        self.halt = threading.Event()
        self.told: dict[str, str] = {}  # what -> the trouble with it that is in the log

    def _tell(self, what: str, trouble: str) -> None:
        """A list is made after every pause in typing: a trouble goes into the log once, and again when it changed or came back."""
        if trouble and self.told.get(what) != trouble:
            self.log(trouble)
        if trouble:
            self.told[what] = trouble
        else:
            self.told.pop(what, None)

    def allowed_project(self, cfg: dict, folder: str, picked: set[str]) -> bool:
        'Details left out.'
        return folder in picked or any(p["folder"] == folder for p in projects(cfg))

    def plan(self, cfg: dict, ids: list[int], project: str, sub: str) -> dict:
        top, to = target(cfg, project, sub)
        steps, say, taken = [], [], {}
        rows = [r for r in (self.lib.get(i) for i in dict.fromkeys(ids[:MAX_FILES])) if r]
        lics = {"unknown": 0, "credit": 0, "limited": 0, "other": 0, "nc": 0}  # nc: not for anything that earns money
        for r in rows:
            src = r["path"]
            try:
                st = os.stat(src)
            except OSError as e:
                self._tell(src, "" if isinstance(e, FileNotFoundError) else f"{src}: cannot be looked at ({e.strerror})")
                steps.append({"id": r["id"], "src": src, "name": r["name"], "state": "gone"} if isinstance(e, FileNotFoundError) else
                             {"id": r["id"], "src": src, "name": r["name"], "state": "shut", "why": e.strerror or str(e)})
                continue
            self._tell(src, "")
            lics[r["grp"]] = lics.get(r["grp"], 0) + 1
            lics["nc"] += bool(re.match(r"CC BY[A-Z-]*-NC", r["lic"], re.I))
            unread: list[str] = []
            extra, missing = needs(src, unread) if r["type"] == "model" else ([], [])
            self._tell("in " + src, unread[0] if unread else "")
            if unread:
                say.append(f"{r['name']}: the files it uses cannot be read from it, so none are copied with it.")
            more, clash = [], ""
            for rel in extra:
                s, d = os.path.join(os.path.dirname(src), rel), to / rel
                try:
                    subfolder(rel)
                    ok = d.suffix.lower() in WITH_MODEL and not fits(cfg, to, d)
                except Refused:
                    ok = False
                if not ok:
                    say.append(f"{r['name']} asks for {rel}, which Foley does not copy.")
                    continue
                how = self._spot(s, d, taken)
                if how == "clash":
                    clash = rel
                elif how == "new":
                    sst = os.stat(s)
                    more.append({"src": s, "to": str(d), "size": sst.st_size, "mtime": sst.st_mtime_ns, "name": rel, "state": "new", "with": r["id"], "row": r})
            if clash:
                steps.append({"id": r["id"], "src": src, "name": r["name"], "state": "clash", "why": clash})
                continue
            d, state, n = to / r["name"], "new", 1
            while True:
                how = self._spot(src, d, taken)
                if how != "clash":
                    break
                n += 1
                d = to / f"{Path(r['name']).stem} ({n}){Path(r['name']).suffix}"
                state = "renamed"
            for m in more:
                taken[m["to"].lower()] = m["src"]
            steps.append({"id": r["id"], "src": src, "to": str(d), "size": st.st_size, "mtime": st.st_mtime_ns, "name": d.name,
                          "state": "same" if how == "same" else state, "row": r})
            taken[str(d).lower()] = src
            steps += more
            if missing:
                say.append(f"{r['name']} asks for {', '.join(missing[:3])}, which is not beside it.")
        go = [s for s in steps if s["state"] in ("new", "renamed")]
        size = sum(s["size"] for s in go)
        probe = to
        while not probe.exists():
            probe = probe.parent
        free = shutil.disk_usage(probe).free
        if go and size + 200_000_000 > free:
            raise Refused(f"There is not enough room on {to.drive}: {size / 1e9:.1f} GB to copy, {free / 1e9:.1f} GB free.")
        if any(len(s["to"]) > 250 for s in go):
            raise Refused("Some of the new paths would be too long. Pick a shorter subfolder.")
        credits = ""
        if go:
            t = time.localtime()
            base = f"Foley credits {time.strftime('%Y-%m-%d', t)} {int(time.strftime('%I', t))}.{time.strftime('%M %p', t)}"
            c, n = to / f"{base}.md", 1
            while c.exists():
                n += 1
                c = to / f"{base} ({n}).md"
            credits = str(c)
        token = secrets.token_hex(12)
        with self.lock:
            self.plans = {token: {"cfg": cfg, "project": project, "sub": sub, "to": str(to), "steps": steps, "credits": credits}}  # only the last one
        show = [{k: s.get(k) for k in ("id", "name", "src", "to", "size", "state", "why", "with")} for s in steps]
        return {"ok": True, "token": token, "project": str(top), "folder": str(to), "makes": not to.exists(), "steps": show, "credits": credits,
                "count": len(go), "size": size, "say": say[:20], "lics": lics}

    def _spot(self, src: str, d: Path, taken: dict) -> str:
        """What is at a destination: "new" free, "same" this very content, "clash" something else."""
        other = taken.get(str(d).lower())
        if other is None and os.path.lexists(d):
            other = str(d)
        if other is None:
            return "new"
        both = f"{src} with {other}"
        try:
            how = "same" if os.path.isfile(other) and filecmp.cmp(src, other, shallow=False) else "clash"
        except OSError as e:
            self._tell(both, f"{src}: cannot be compared with {other} ({e.strerror})")
            return "clash"
        self._tell(both, "")
        return how

    def do(self, token: str) -> dict:
        with self.lock:
            plan = self.plans.pop(token, None)
            if not plan:
                return {"ok": False, "say": "That list is no longer current. Look at the new one first."}
            if self.busy["on"]:
                return {"ok": False, "say": "A copy is already running."}
            go = [s for s in plan["steps"] if s["state"] in ("new", "renamed")]
            self.halt.clear()
            self.busy = {"on": True, "done": 0, "total": sum(s["size"] for s in go), "name": ""}
        done, failed = [], []
        try:
            _, to = target(plan["cfg"], plan["project"], plan["sub"])  # nothing may have changed since the list was made
            if str(to) != plan["to"]:
                raise Refused("The folder changed since the list was made.")
            os.makedirs(to, exist_ok=True)
            for s in go:
                if self.halt.is_set():
                    break
                self.busy["name"] = s["name"]
                why = self._copy(plan["cfg"], s, to)
                if why:
                    failed.append({"name": s["name"], "why": why})
                else:
                    done.append(s)
            stopped = self.halt.is_set()
            note = ""
            if done:
                try:
                    with open(plan["credits"], "x", encoding="utf-8", newline="\n") as f:
                        f.write(self.credits(done))
                    note = plan["credits"]
                except OSError as e:
                    failed.append({"name": Path(plan["credits"]).name, "why": f"the credits file could not be written ({e.strerror})"})
            return {"ok": True, "copied": len(done), "failed": failed, "stopped": stopped, "folder": plan["to"], "credits": note}
        except (Refused, OSError) as e:
            return {"ok": False, "say": str(e) if isinstance(e, Refused) else f"The folder could not be made ({e.strerror})."}
        finally:
            self.busy["on"] = False

    def _copy(self, cfg: dict, s: dict, to: Path) -> str:
        """Copies one file under a temporary name and gives it its own name at the end. "" or why it was not copied."""
        final = Path(s["to"])
        part = None
        try:
            st = os.stat(s["src"])
            if (st.st_size, st.st_mtime_ns) != (s["size"], s["mtime"]):
                return "it changed since the list was made"
            if why := fits(cfg, to, final):  # before the folder is made: a link on the way would make it elsewhere
                return why
            os.makedirs(final.parent, exist_ok=True)
            if why := fits(cfg, to, final):
                return why
            if os.path.lexists(final):
                return "a file with that name is there by now"
            p = final.parent / f"~foley-{secrets.token_hex(6)}.part"
            with open(s["src"], "rb") as a, open(p, "xb") as b:
                part = p
                left = s["size"]
                while True:
                    if self.halt.is_set():
                        raise InterruptedError
                    chunk = a.read(1 << 20)
                    if not chunk:
                        break
                    b.write(chunk)
                    left -= len(chunk)
                    self.busy["done"] += len(chunk)
            if left:
                return "it changed while it was copied"
            os.utime(part, ns=(st.st_atime_ns, st.st_mtime_ns))
            os.rename(part, final)  # on Windows this fails when the name is taken, so nothing is ever replaced
            part = None
            return ""
        except InterruptedError:
            return "stopped"
        except FileExistsError:
            return "a file with that name is there by now"
        except OSError as e:
            return (e.strerror or str(e)).rstrip(".").lower()
        finally:
            if part:
                try:
                    os.remove(part)
                except OSError:
                    self.log(f"left behind: {part}")

    def credits(self, done: list[dict]) -> str:
        t = time.localtime()
        out = [f"# Credits for files copied on {time.strftime('%Y-%m-%d', t)}, {int(time.strftime('%I', t))}:{time.strftime('%M %p', t)}", ""]
        told = set()
        for s in done:
            r = s["row"]  # as it was when the list was shown
            if r["id"] in told:
                continue  # a file that came along with its model
            told.add(r["id"])
            flat = lambda v: " ".join(str(v).split())
            out.append(f"- **{flat(s['name'])}**" + ("" if "id" in s else f" (belongs to {flat(r['name'])})"))
            line = credit_line(r)
            if r["grp"] == "unknown":
                out.append("  - License: unknown. Find out before publishing.")
            else:
                out.append(f"  - License: {flat(r['lic'])}" + {"cc0": " (no credit needed)", "credit": " (credit needed)"}.get(r["grp"], ""))
                if r["lic"].startswith("CC0"):
                    out.append(f"  - {LINKS['CC0']}")
                elif m := re.fullmatch(r"CC BY ([0-9.]+)", r["lic"]):
                    out.append(f"  - https://creativecommons.org/licenses/by/{m.group(1)}/")
                if r["lic_from"]:
                    out.append(f"  - Stated in: {flat(r['lic_from'])}")
            if line:
                out.append(f"  - Credit: {flat(line)}")
            for o in (r["others"] or "").split("\n"):
                if o:
                    out.append(f"  - Another source says: {flat(o)}")
            out.append(f"  - Copied from: {s['src']}")
        return "\n".join(out) + "\n"
