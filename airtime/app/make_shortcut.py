"""Makes (or refreshes) the shortcut in the app's own folder. Run: python -m app.make_shortcut"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

from . import settings
from .shellprops import set_shortcut_id


def q(p) -> str:
    return "'" + str(p).replace("'", "''") + "'"


def main() -> Path:
    lnk = settings.ROOT / f"{settings.NAME}.lnk"
    exe = Path(sys.executable).with_name("pythonw.exe")
    arguments = '"' + str(settings.LAUNCHER) + '"'
    script = (f"$s=(New-Object -ComObject WScript.Shell).CreateShortcut({q(lnk)});$s.TargetPath={q(exe)};"
              f"$s.Arguments={q(arguments)};$s.WorkingDirectory={q(settings.ROOT)};"
              f"$s.IconLocation={q(str(settings.ICON) + ',0')};"
              f"$s.Description='Post calendar, drafts waiting for your OK, and results per brand';$s.Save()")
    subprocess.run(["powershell", "-NoProfile", "-Command", script], capture_output=True, text=True, check=True,
                   creationflags=0x08000000)
    set_shortcut_id(str(lnk), settings.APP_ID)
    return lnk


if __name__ == "__main__":
    print(main())
