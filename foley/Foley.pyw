"""Double-click launcher of Foley (no console window). Problems go to data/app.log."""
import sys
import time
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

try:
    from app.window import main
    main()
except Exception:
    error, details = traceback.format_exc(), HERE / "data" / "app.log"
    try:
        details.parent.mkdir(exist_ok=True)
        with open(details, "a", encoding="utf-8") as f:
            f.write(f"--- {time.strftime('%Y-%m-%d %H:%M:%S')} [launcher]\n{error}")
    except OSError as e:
        details = f"{error[-600:]}\n(app.log cannot be written: {e})"
    import ctypes
    ctypes.windll.user32.MessageBoxW(None, f"Foley could not start.\n\nDetails: {details}", "Foley", 0x10010)
