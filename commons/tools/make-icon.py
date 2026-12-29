'Copies the finished logo into the app:'
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from app.brand import ICON

FROM = Path(sys.argv[1] if len(sys.argv) > 1 else "D:/claude/claude app/logo/family/commons")
PAGE = ROOT / "app" / "page"
FILES = {  # the small drawing is for 32 pixels and less, which is every place the pages show it at
    "icons/commons.ico": ICON,
    "svg/commons-icon-small.svg": PAGE / "icon.svg",
    "svg/commons-wordmark.svg": PAGE / "logo" / "word.svg",
    "svg/commons-wordmark-on-dark.svg": PAGE / "logo" / "word-on-dark.svg",
    "icons/icon-192.png": PAGE / "logo" / "icon-192.png",
    "icons/apple-touch-180.png": PAGE / "logo" / "apple-touch-180.png",
}

missing = [name for name in FILES if not (FROM / name).is_file()]
if missing:
    sys.exit("Not there: " + ", ".join(missing))
for name, to in FILES.items():
    to.parent.mkdir(exist_ok=True)
    shutil.copyfile(FROM / name, to)
    print(to.relative_to(ROOT), to.stat().st_size, "bytes")
