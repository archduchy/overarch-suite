"""Double-click launcher of the Overarch hub (no console window). Problems go to data/app.log."""
import sys
import time
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

try:
    from hub.window import main
    main()
except Exception as why:
    import ctypes
    log = HERE / "data" / "app.log"
    detail = f"Details: {log}"
    try:
        log.parent.mkdir(exist_ok=True)
        with open(log, "a", encoding="utf-8") as f:
            f.write(f"--- {time.strftime('%Y-%m-%d %H:%M:%S')} [launcher]\n{traceback.format_exc()}")
    except OSError as e:
        detail = f"{type(why).__name__}: {why}\n\nThe log could not be written: {e}"
    ctypes.windll.user32.MessageBoxW(None, f"Overarch could not start.\n\n{detail}", "Overarch", 0x10010)
