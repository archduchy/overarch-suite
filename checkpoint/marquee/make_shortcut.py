"""Makes (or refreshes) the app's shortcut in its own folder. Run: python -m marquee.make_shortcut
A shortcut that exists and is not ours is left alone; ours under an earlier name goes once the new one is there. Nothing is put on the Desktop or in the start menu."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

from .shellprops import set_shortcut_id

ROOT = Path(__file__).resolve().parent.parent
OLD = ("Marquee",)  # names the app had before


def ps(script: str) -> str:
    return subprocess.run(["powershell", "-NoProfile", "-Command", script], capture_output=True, text=True, check=True,
                          creationflags=0x08000000).stdout.strip()


def q(p) -> str:
    return "'" + str(p).replace("'", "''") + "'"


def ours(lnk: Path, script: Path) -> bool:
    return str(script).lower() in ps(f"(New-Object -ComObject WScript.Shell).CreateShortcut({q(lnk)}).Arguments").lower()


def main(root: Path = ROOT) -> Path:
    app = json.loads((root / "games.json").read_text(encoding="utf-8-sig"))["app"]
    lnk, script = root / f"{app['name']}.lnk", root / "Marquee.pyw"
    if lnk.exists() and not ours(lnk, script):
        raise SystemExit(f"{lnk} belongs to something else; left as it is.")
    exe = Path(sys.executable).with_name("pythonw.exe")
    arguments = '"' + str(script) + '"'
    ps(f"$s=(New-Object -ComObject WScript.Shell).CreateShortcut({q(lnk)});$s.TargetPath={q(exe)};"
       f"$s.Arguments={q(arguments)};$s.WorkingDirectory={q(root)};$s.IconLocation={q(str(root / app['icon']) + ',0')};"
       f"$s.Description='All your Roblox games in one window';$s.Save()")
    set_shortcut_id(str(lnk), app["app_id"])
    for name in OLD:
        old = root / f"{name}.lnk"
        if name.lower() != app["name"].lower() and old.exists() and ours(old, script):
            old.unlink()
    return lnk


if __name__ == "__main__":
    print(main())
