"""Double-click launcher (no console window). Problems go to data/app.log."""
import sys
import time
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

try:
    from marquee.window import main
    sys.exit(main())
except Exception:
    why = traceback.format_exc()
    try:
        (HERE / "data").mkdir(exist_ok=True)
        with open(HERE / "data" / "app.log", "a", encoding="utf-8") as f:
            f.write(f"--- {time.strftime('%Y-%m-%d %H:%M:%S')} [launcher]\n{why}")
        details = f"Details: {HERE / 'data' / 'app.log'}"
    except OSError:
        details = why[-800:]
    import ctypes
    import os
    if os.environ.get("MARQUEE_CHECK"):  # a check: nothing may pop up
        sys.exit(1)
    ctypes.windll.user32.MessageBoxW(None, f"Checkpoint could not start.\n\n{details}", "Checkpoint", 0x10010)
