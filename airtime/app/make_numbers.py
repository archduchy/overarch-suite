"""Copies the dashboard's statistics (numbers.js, no page code in it) into page/numbers.gen.js, so both apps show the same
figures. Run again when this app says they differ: python -m app.make_numbers"""
import hashlib
import re
from pathlib import Path

from .settings import CONTENT

OUT = Path(__file__).resolve().parent / "page" / "numbers.gen.js"


def main() -> Path:
    raw = (CONTENT / "tools" / "dashboard" / "static" / "numbers.js").read_bytes()
    src = raw.decode("utf-8").replace("\r\n", "\n")
    names = re.findall(r"^export (?:const|function) (\w+)", src, re.M)
    if re.search(r"^import |\bdocument\.|\bwindow\.|\bfetch\(", src, re.M):
        raise SystemExit("numbers.js is no longer free of page code; read it before copying")
    body = re.sub(r"^export ", "", src, flags=re.M)
    OUT.write_text(f"// Made by app/make_numbers.py from the content dashboard's numbers.js, sha256 {hashlib.sha256(raw).hexdigest()}. Don't edit.\n"
                   f"const N = (() => {{\n{body}\nreturn {{ {', '.join(names)} }};\n}})();\n", encoding="utf-8", newline="\n")
    return OUT


if __name__ == "__main__":
    print(main())
