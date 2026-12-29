"""Double-click launcher for the desktop story bible (no console window). Errors go to app.log."""
import sys
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "tools"))

try:
    from novelkit.app import main
    main()
except Exception:
    (HERE / "app.log").write_text(traceback.format_exc(), encoding="utf-8")
