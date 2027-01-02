"""Double-click this to open the app (no console window). Problems go to window-data/app.log."""
import json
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
    why = traceback.format_exc()
    try:
        (HERE / "window-data").mkdir(exist_ok=True)
        with open(HERE / "window-data" / "app.log", "a", encoding="utf-8") as f:
            f.write(f"--- {time.strftime('%Y-%m-%d %I:%M:%S %p')} [launcher]\n{why}")
        more = f"Details: {HERE / 'window-data' / 'app.log'}"
    except OSError as e:
        more = f"The log could not be written ({e}).\n\n{why[-1500:]}"
    try:
        name = str(json.loads((HERE / "name.json").read_text(encoding="utf-8"))["name"])
    except (OSError, ValueError, KeyError, TypeError) as e:
        name, more = "The app", f"{more}\n\nname.json could not be read: {e!r}"
    import ctypes
    ctypes.windll.user32.MessageBoxW(None, f"{name} could not start.\n\n{more}", name, 0x10010)
