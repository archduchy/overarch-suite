"""Puts a shortcut to the app on the desktop, or in a folder you name. Run again after the name or the icon has changed.
Run: python tools/make-shortcut.py [folder]"""
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.brand import APP_ID, ICON, LAUNCHER, NAME, ROOT
from app.shellprops import set_shortcut_id


def q(p) -> str:
    return "'" + str(p).replace("'", "''") + "'"


def main() -> str:
    exe = Path(sys.executable).with_name("pythonw.exe")
    if not exe.is_file():
        raise SystemExit("pythonw.exe is missing beside " + sys.executable)
    folder = q(Path(sys.argv[1]).resolve()) if len(sys.argv) > 1 else "[Environment]::GetFolderPath('Desktop')"
    file = "".join(c for c in NAME if c not in '\\/:*?"<>|') + ".lnk"
    arguments = q('"' + str(LAUNCHER) + '"')
    done = subprocess.run(["powershell", "-NoProfile", "-Command",
                           "[Console]::OutputEncoding=[Text.Encoding]::UTF8;$ErrorActionPreference='Stop';"
                           f"$f=Join-Path ({folder}) {q(file)};$s=(New-Object -ComObject WScript.Shell).CreateShortcut($f);"
                           f"$s.TargetPath={q(exe)};$s.Arguments={arguments};$s.WorkingDirectory={q(ROOT)};$s.IconLocation={q(str(ICON) + ',0')};"
                           "$s.Description='Shared whiteboards';$s.Save();$f"],
                          check=True, capture_output=True, encoding="utf-8", creationflags=0x08000000)
    made = done.stdout.strip()
    set_shortcut_id(made, APP_ID)
    return made


if __name__ == "__main__":
    print(main())
