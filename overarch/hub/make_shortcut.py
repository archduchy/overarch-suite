"""Makes (or refreshes) the Desktop shortcut "Overarch". Run: python -m hub.make_shortcut
A shortcut that exists and is not ours is left alone; our own old "Overarch Hub" one is removed afterwards."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

from .shellprops import set_shortcut_id

ROOT = Path(__file__).resolve().parent.parent
NAME, OLD_NAME = "Overarch", "Overarch Hub"


def ps(script: str) -> str:
    return subprocess.run(["powershell", "-NoProfile", "-Command", script], capture_output=True, text=True, check=True,
                          creationflags=0x08000000).stdout.strip()


def q(p) -> str:
    return "'" + str(p).replace("'", "''") + "'"


def ours(lnk: Path, script: Path) -> bool:
    args = ps(f"(New-Object -ComObject WScript.Shell).CreateShortcut({q(lnk)}).Arguments")
    return str(script).lower() in args.lower()


def main(desktop: Path | None = None) -> Path:
    hub = json.loads((ROOT / "apps.json").read_text(encoding="utf-8-sig"))["hub"]
    desktop = desktop or Path(ps("[Environment]::GetFolderPath('Desktop')"))
    lnk = desktop / f"{NAME}.lnk"
    script = ROOT / "Overarch.pyw"
    if lnk.exists() and not ours(lnk, script):
        raise SystemExit(f"{lnk} belongs to something else; left as it is.")
    exe = Path(sys.executable).with_name("pythonw.exe")
    arguments = '"' + str(script) + '"'
    ps(f"$s=(New-Object -ComObject WScript.Shell).CreateShortcut({q(lnk)});$s.TargetPath={q(exe)};"
       f"$s.Arguments={q(arguments)};$s.WorkingDirectory={q(ROOT)};$s.IconLocation={q(str(ROOT / hub['icon']) + ',0')};"
       f"$s.Description='Open and control all your apps';$s.Save()")
    set_shortcut_id(str(lnk), hub["app_id"])
    old = desktop / f"{OLD_NAME}.lnk"
    if old.exists() and ours(old, script):
        old.unlink()
    return lnk


if __name__ == "__main__":
    print(main())
