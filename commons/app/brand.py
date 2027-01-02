'Details left out.'
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
_kept = json.loads((ROOT / "name.json").read_text(encoding="utf-8"))
NAME = str(_kept["name"])
SLUG = str(_kept.get("slug") or "board")
APP_ID = "".join(c for c in NAME if c.isalnum()) + ".Desktop.1"
ICON = ROOT / "icon" / "app-1.ico"
LAUNCHER = ROOT / "Commons.pyw"
