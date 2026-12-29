"""Makes (or refreshes) the shortcut in this folder. Run: python -m app.make_shortcut"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

from . import APP_ID, ICON, NAME
from .shellprops import set_shortcut_id

ROOT = Path(__file__).resolve().parent.parent


def q(p) -> str:
    return "'" + str(p).replace("'", "''") + "'"


def main() -> Path:
    lnk = ROOT / f"{NAME}.lnk"
    exe = Path(sys.executable).with_name("pythonw.exe")
    arguments = '"' + str(ROOT / "Foley.pyw") + '"'
    subprocess.run(["powershell", "-NoProfile", "-Command",
                    f"$s=(New-Object -ComObject WScript.Shell).CreateShortcut({q(lnk)});$s.TargetPath={q(exe)};$s.Arguments={q(arguments)};"
                    f"$s.WorkingDirectory={q(ROOT)};$s.IconLocation={q(str(ROOT / 'icon' / ICON) + ',0')};"
                    f"$s.Description='Find every sound and asset on this PC';$s.Save()"], check=True, capture_output=True, creationflags=0x08000000)
    set_shortcut_id(str(lnk), APP_ID)
    return lnk


if __name__ == "__main__":
    print(main())
