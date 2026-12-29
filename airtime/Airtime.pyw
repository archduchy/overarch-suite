"""Double-click launcher (no console window). Problems go to data/app.log."""
import sys
import time
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True

try:
    from app.window import main
    main()
except Exception:
    try:
        (HERE / "data").mkdir(exist_ok=True)
        with open(HERE / "data" / "app.log", "a", encoding="utf-8") as f:
            f.write(f"--- {time.strftime('%Y-%m-%d %H:%M:%S')} [launcher]\n{traceback.format_exc()}")
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, f"This app could not start.\n\nDetails: {HERE / 'data' / 'app.log'}",
                                         Path(__file__).stem, 0x10010)
    except Exception:
        pass
