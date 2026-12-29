"""The app's name (only here), its folders and its version."""
from __future__ import annotations

import json
import os
from pathlib import Path

NAME = "Airtime"
ROOT = Path(__file__).resolve().parent.parent
APP_ID = f"{NAME}.Desktop.2"
LAUNCHER = ROOT / f"{NAME}.pyw"
ICON = ROOT / "icon" / "airtime-1.ico"  # a new name when the logo changes: Windows keeps old icons by name
CONTENT = ROOT / "content"  # the project whose code and data are shown; written only by decide.py
MEDIA_HOST = "exports"  # media://exports/...: the exports folder inside this window, never on a network
CHECK = "AIRTIME_CHECK"               # a data folder: run hidden with it (tests)
CHECK_CONTENT = "AIRTIME_CHECK_CONTENT"  # with it: a copy of the content data


def version() -> str:
    try:
        v = json.loads((ROOT / "version.json").read_text(encoding="utf-8")).get("version")
        return v if isinstance(v, str) and len(v) < 20 else ""
    except (OSError, ValueError, AttributeError):
        return ""


def is_real(data_root) -> bool:
    """The real content folder, however it is written (\\\\?\\D:\\..., another case, a link)?"""
    def plain(p):
        return os.path.normcase(os.path.realpath(p)).replace("\\\\?\\", "")
    try:
        return os.path.samefile(data_root, CONTENT)
    except OSError:  # one of the two isn't there
        return plain(data_root) == plain(CONTENT)
