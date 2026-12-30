"""Links Claude with the apps, and takes the link away again. Runs only after the person's click (Overarch's question or
Settings), or from the uninstaller.

    python claude.py state | link | unlink        prints one line of JSON

Two documented places: Claude Code's list for all projects, written by Claude Code's own command `claude mcp add`, and the
desktop app's claude_desktop_config.json, where one entry is added. Each file is copied first (…before-overarch). An entry
named "overarch" that is not ours is left alone, and so is a file that can't be read. No sign-in file is opened, and
nothing from these files is shown or logged."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

NAME = "overarch"
ROOT = Path(__file__).resolve().parent.parent
BACKUP = ".before-overarch"
NO_WINDOW = 0x08000000
FILE_CAP = 100_000_000
CMD_UNSAFE = re.compile(r'[%&^|<>"!\r\n]')  # cmd would read these its own way; only npm's old claude.cmd needs cmd
NO_CLAUDE = "Claude isn’t on this PC. The apps work without it."
TAKEN = "Claude already has a link named “overarch” from something else, so it was left as it is."
DAMAGED = "Claude’s settings file can’t be read, so nothing was changed in it."
ODD = "Claude’s settings file has a value in it that can’t be written back safely, so nothing was changed in it."
PARTLY = "Only partly connected."
BROKEN = "Part of Overarch is missing. Install it again."


class Stop(Exception):
    """One plain sentence for the person."""


def _norm(p) -> str:
    return os.path.normcase(os.path.abspath(str(p)))


def _unique(pairs):
    d = dict(pairs)
    if len(d) != len(pairs):
        raise ValueError("a name twice")  # writing it back would drop one of them
    return d


def _no(word):
    raise ValueError(word)  # NaN and Infinity are Python's own; Claude can't read them


def _parse(raw: bytes):
    return json.loads(raw.decode("utf-8-sig"), object_pairs_hook=_unique, parse_constant=_no)


def _bytes(d: dict, like: bytes) -> bytes:
    """d as a file, and read back, so that what Claude finds is exactly what was meant."""
    try:
        try:
            body = json.dumps(d, indent=2, ensure_ascii=False, allow_nan=False).encode("utf-8")
        except UnicodeEncodeError:  # half an emoji, which JavaScript cuts off at times: written as \ud83d, as Claude does
            body = json.dumps(d, indent=2, allow_nan=False).encode("ascii")
        new = (b"\xef\xbb\xbf" if like.startswith(b"\xef\xbb\xbf") else b"") + body + b"\n"
        if _parse(new) != d:
            raise ValueError("not the same")
    except (ValueError, RecursionError):
        raise Stop(ODD) from None
    return new


def _load(file: Path) -> tuple[bytes, dict] | None:
    """(its bytes, what they say), None when it isn't there. Stop when it can't be used."""
    try:
        if file.stat().st_size > FILE_CAP:
            raise Stop(DAMAGED)
        raw = file.read_bytes()
        d = _parse(raw) if raw.strip() else {}
    except FileNotFoundError:
        return None
    except (OSError, ValueError, RecursionError):
        raise Stop(DAMAGED) from None
    if not isinstance(d, dict) or not isinstance(d.get("mcpServers", {}), dict):
        raise Stop(DAMAGED)
    return raw, d


def _version(p: Path) -> tuple:
    for part in reversed(p.parts):
        if re.fullmatch(r"\d+(\.\d+)+", part):
            return tuple(map(int, part.split(".")))
    return (0,)


class Link:
    def __init__(self, root: Path = ROOT, python: str = sys.executable, env: dict | None = None):
        self.env = dict(os.environ if env is None else env)
        exe = Path(python)
        self.python = str(exe.with_name("python.exe")) if exe.name.lower() == "pythonw.exe" else str(exe)
        self.server = str(root / "link" / "server.py")
        self.args = ["-E", self.server]  # -E: no PYTHONPATH of another program decides what is loaded
        self.home = Path(self.env.get("USERPROFILE") or Path.home())
        self.code_file = Path(self.env.get("CLAUDE_CONFIG_DIR") or self.home) / ".claude.json"

    # ---- finding Claude --------------------------------------------------------------------------------------------------
    def _dirs(self, name: str, *patterns: str) -> list[Path]:
        base = self.env.get(name)
        return [p for pat in patterns for p in sorted(Path(base).glob(pat)) if p.is_dir()] if base and os.path.isabs(base) else []

    def desktops(self) -> list[Path]:
        """The data folders of Claude's desktop app: the usual one, the Store build's, and the ones for further accounts."""
        found = self._dirs("APPDATA", "Claude") + self._dirs(
            "LOCALAPPDATA", "Packages/Claude_*/LocalCache/Roaming/Claude", "Claude-Data/claude_*", "Claude-Account*")
        return [p for p in found if (p / "claude_desktop_config.json").is_file() or (p / "config.json").is_file()]

    def code(self) -> str:
        """Claude Code's own program, or ""."""
        native = self.home / ".local" / "bin" / "claude.exe"
        if native.is_file():
            return str(native)
        for d in (self.env.get("PATH") or self.env.get("Path") or "").split(os.pathsep):
            d = d.strip('"')
            if not os.path.isabs(d):  # never the folder somebody happens to stand in
                continue
            for name in ("claude.exe", "node_modules/@anthropic-ai/claude-code/bin/claude.exe", "claude.cmd"):
                if (p := Path(d) / name).is_file():
                    return str(p)
        kept = [p for d in self.desktops() for p in (d / "claude-code").glob("**/claude.exe") if p.is_file()]
        return str(max(kept, key=_version)) if kept else ""

    # ---- looking ---------------------------------------------------------------------------------------------------------
    def _whose(self, entry) -> str:
        """ "ours" (exactly what is written here), "changed" (ours, but switched off or with something else in it), "old" (from
        a folder that is gone) or "other"."""
        args = entry.get("args") if isinstance(entry, dict) else None
        if not (isinstance(args, list) and args and all(isinstance(x, str) for x in args) and isinstance(entry.get("command"), str)):
            return "other"
        if _norm(args[-1]) == _norm(self.server):
            same = _norm(entry["command"]) == _norm(self.python) and args[:-1] == self.args[:-1] and entry.get("type", "stdio") == "stdio" \
                and not entry.get("env") and not set(entry) - {"command", "args", "type", "env"}
            return "ours" if same else "changed"
        tail = [x.lower() for x in Path(args[-1]).parts[-2:]]
        return "old" if tail == ["link", "server.py"] and not os.path.exists(args[-1]) else "other"

    def _entry(self, file: Path) -> str:
        """ "" (no entry), "ours", "changed", "old", "other" or "damaged"."""
        try:
            got = _load(file)
        except Stop:
            return "damaged"
        entry = (got[1].get("mcpServers") or {}).get(NAME) if got else None
        return self._whose(entry) if entry is not None else ""

    def state(self) -> dict:
        """{claude: is it here, linked: an entry of ours is there, part: but not everywhere or not as it should be, note}. Reads only."""
        desk = [self._entry(d / "claude_desktop_config.json") for d in self.desktops()]
        code, exe = self._entry(self.code_file), self.code()
        here = bool(desk or exe)
        every = [*([code] if exe or code else []), *desk]
        linked = "ours" in every or "changed" in every
        whole = Path(self.server).is_file()
        part = linked and not (here and whole and all(x == "ours" for x in every) and (exe or not code))
        why = NO_CLAUDE if not here else TAKEN if "other" in every else DAMAGED if "damaged" in every else \
            BROKEN if part and not whole else "Link again to put that right." if part else ""
        note = f"{PARTLY} {why}" if part and here else why
        return {"claude": here, "linked": linked, "part": part, "code": code == "ours", "desktop": "ours" in desk, "note": note}

    # ---- changing --------------------------------------------------------------------------------------------------------
    def _keep(self, file: Path, first: bool) -> None:
        """The copy shows the file without our entry: it is made anew only while there is none in it."""
        copy = file.with_name(file.name + BACKUP)
        if file.is_file() and (first or not copy.exists()):
            shutil.copy2(file, copy)

    def _claude(self, exe: str, *words: str) -> None:
        line = [exe, *words]
        if exe.lower().endswith(".cmd"):
            if any(CMD_UNSAFE.search(w) for w in line):
                raise Stop("Claude Code could not be linked, because a folder name has a special character in it.")
            line = f'cmd /d /s /c "{subprocess.list2cmdline(line)}"'
        try:
            r = subprocess.run(line, capture_output=True, stdin=subprocess.DEVNULL, timeout=90, creationflags=NO_WINDOW,
                               cwd=str(self.home), env=self.env)
        except (OSError, subprocess.TimeoutExpired):
            raise Stop("Claude did not answer. Try again in a moment.") from None
        if r.returncode:
            raise Stop("Claude did not take the change. Try again in a moment.")

    def _set_code(self, exe: str, want: bool) -> None:
        now = self._entry(self.code_file)
        if now == "damaged":
            raise Stop(DAMAGED)
        if now == "other":
            if want:
                raise Stop(TAKEN)
            return
        if now == ("ours" if want else ""):
            return
        if not exe:
            if want:
                raise Stop("Claude Code’s own program was not found, so its list was not changed.")
            return self._set_file(self.code_file, False)  # Claude Code is gone, its list stayed: nobody else can take the entry out
        self._keep(self.code_file, not now)
        if now:
            self._claude(exe, "mcp", "remove", NAME, "--scope", "user")
        if want:
            self._claude(exe, "mcp", "add", "--scope", "user", NAME, "--", self.python, *self.args)
        if self._entry(self.code_file) != ("ours" if want else ""):
            raise Stop("Claude did not take the change. Try again in a moment.")

    def _set_file(self, file: Path, want: bool) -> None:
        file = Path(os.path.realpath(file))
        for _ in range(5):
            got = _load(file)
            raw, d = got or (b"", {})
            servers = d.get("mcpServers", {})
            whose = self._whose(servers[NAME]) if NAME in servers else ""
            if whose == "other":
                if want:
                    raise Stop(TAKEN)
                return
            if whose == ("ours" if want else ""):
                return
            servers = {k: v for k, v in servers.items() if k != NAME}
            if want:
                servers[NAME] = {"command": self.python, "args": self.args}
            new = _bytes({**d, "mcpServers": servers}, raw)
            tmp = file.with_name(f"{file.name}.{os.getpid()}.new")
            try:
                tmp.write_bytes(new)
                if (file.read_bytes() if file.is_file() else b"") != raw:  # Claude wrote it meanwhile: start over
                    continue
                self._keep(file, not whose)
                os.replace(tmp, file)
                return
            except OSError:
                time.sleep(0.3)
            finally:
                tmp.unlink(missing_ok=True)
        raise Stop("Claude’s settings file is in use. Close Claude, then try again.")

    def _all(self, want: bool) -> dict:
        exe, desks, wrong, done = self.code(), self.desktops(), [], 0
        if want and not exe and not desks:
            return {"ok": False, **self.state(), "text": NO_CLAUDE}
        if want and not Path(self.server).is_file():
            return {"ok": False, **self.state(), "text": BROKEN}
        steps = ([lambda: self._set_code(exe, want)] if exe or self._entry(self.code_file) in ("ours", "changed", "old", "damaged") else []) \
            + [lambda d=d: self._set_file(d / "claude_desktop_config.json", want) for d in desks]
        for step in steps:
            try:
                step()
                done += 1
            except Stop as e:
                if str(e) not in wrong:
                    wrong.append(str(e))
            except OSError:
                wrong.append("Windows did not let Overarch change Claude’s settings file.")
        s = self.state()
        good = "Connected. Quit Claude fully and open it again; then ask it about your apps." if want else "Claude is no longer linked."
        ok = s["linked"] if want else not s["linked"] and DAMAGED not in wrong
        if want and (wrong or s["part"]):
            good = "Connected, but not everywhere."
        return {**s, "ok": ok, "part": bool(want and ok and (wrong or s["part"])) or s["part"], "text": " ".join(([good] if ok else []) + wrong) or "That did not work. Try again in a moment."}

    def link(self) -> dict:
        return self._all(True)

    def unlink(self) -> dict:
        return self._all(False)


def main(argv: list[str]) -> int:
    if len(argv) != 1 or argv[0] not in ("state", "link", "unlink"):
        print(__doc__)
        return 2
    d = getattr(Link(), argv[0])()
    print(json.dumps(d))
    return 0 if d.get("ok", True) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
