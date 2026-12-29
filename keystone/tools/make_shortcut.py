"""Make (or refresh) the desktop shortcut "Keystone" and its icon. Run: python tools/make_shortcut.py"""
from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOGO = ROOT / "logo" / "keystone" / "icons" / "keystone.ico"      # the open book, 2026-12-23
ICON = ROOT / "tools" / "keystone.ico"
NAME = "Keystone"
OLD_NAMES = ("Overarch", "Story Bible")                              # earlier names, newest first


def make_icon(path: Path = ICON) -> Path:
    if LOGO.is_file():                                               # shipped copies carry only tools/keystone.ico
        shutil.copyfile(LOGO, path)
    return path


def desktop_folder() -> Path:
    out = subprocess.run(["powershell", "-NoProfile", "-Command", "[Environment]::GetFolderPath('Desktop')"],
                         capture_output=True, text=True, check=True).stdout.strip()
    return Path(out)


def pythonw() -> Path:
    exe = Path(sys.executable)
    w = exe.with_name("pythonw.exe")
    return w if w.is_file() else exe


def _q(p) -> str:
    """Path text safe inside a single-quoted PowerShell string."""
    return str(p).replace("'", "''")


def opens_this_app(lnk: Path) -> bool:
    """True when the shortcut starts this app's launcher. "Overarch" is now another app's name, so a shortcut with an
    old name is only taken over when it is ours."""
    script = f"(New-Object -ComObject WScript.Shell).CreateShortcut('{_q(lnk)}').Arguments"
    out = subprocess.run(["powershell", "-NoProfile", "-Command", script], capture_output=True, text=True, check=True)
    return "novelbible.pyw" in out.stdout.lower()


def make_shortcut(root: Path = ROOT, desktop: Path | None = None) -> Path:
    """Shortcut on the Desktop (or `desktop`) that opens the app in `root`."""
    icon = make_icon() if root == ROOT else root / "tools" / "keystone.ico"
    lnk = (desktop or desktop_folder()) / f"{NAME}.lnk"
    for name in OLD_NAMES:
        old = lnk.with_name(f"{name}.lnk")
        if old.is_file() and opens_this_app(old):
            if lnk.is_file():
                old.unlink()                                         # never two shortcuts
            else:
                old.replace(lnk)                                     # renamed in place, then refreshed below
    script = (f"$s=(New-Object -ComObject WScript.Shell).CreateShortcut('{_q(lnk)}');"
              f"$s.TargetPath='{_q(pythonw())}';$s.Arguments='\"{_q(root / 'NovelBible.pyw')}\"';"
              f"$s.WorkingDirectory='{_q(root)}';$s.IconLocation='{_q(icon)}';"
              f"$s.Description='Browse the web novel canon';$s.Save()")
    subprocess.run(["powershell", "-NoProfile", "-Command", script], check=True)
    return lnk


if __name__ == "__main__":
    print(make_shortcut())
