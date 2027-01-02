"""No message box of Windows from a test: each would sound and wait for the person. Importing this turns every MessageBoxW of the process
into a line "box: …" on its output, for ctypes.windll as well as for each ctypes.WinDLL("user32") of its own, loaded before or after.
python no_box.py Overarch.pyw runs a program that way, as a double-click starts it. forbid(): a box ends the process with BOXED."""
import ctypes
import os
import runpy
import sys

BOXED = 97
forbidden = False


def box(_owner, text, *_):
    print("box: " + (getattr(text, "value", text) or "").replace("\n", "|"), flush=True)
    if forbidden:
        print("a message box of Windows came", file=sys.stderr, flush=True)
        os._exit(BOXED)
    return 1  # OK


def forbid():
    global forbidden
    forbidden = True


ctypes.WinDLL.__getattr__ = lambda self, name: box if name == "MessageBoxW" else ctypes.CDLL.__getattr__(self, name)
ctypes.windll.user32.MessageBoxW = box
for m in [m for n, m in sys.modules.items() if n.partition(".")[0] in ("hub", "link")]:
    for lib in [x for x in vars(m).values() if isinstance(x, ctypes.WinDLL) and "MessageBoxW" in vars(x)]:
        lib.MessageBoxW = box

if __name__ == "__main__":
    sys.modules["no_box"] = sys.modules["__main__"]
    sys.argv = sys.argv[1:]
    runpy.run_path(sys.argv[0], run_name="__main__")
