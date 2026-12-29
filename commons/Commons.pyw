"""Double-click this to open the app (no console window). Problems go to window-data/app.log."""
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
    try:
        (HERE / "window-data").mkdir(exist_ok=True)
        with open(HERE / "window-data" / "app.log", "a", encoding="utf-8") as f:
            f.write(f"--- {time.strftime('%Y-%m-%d %I:%M:%S %p')} [launcher]\n{traceback.format_exc()}")
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, f"The app could not start.\n\nDetails: {HERE / 'window-data' / 'app.log'}",
                                         "Whiteboard", 0x10010)
    except Exception:
        pass
