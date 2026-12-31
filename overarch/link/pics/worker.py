"""The child process of the picture tools: one JSON request on stdin, one JSON answer on stdout. Started by __init__.py with
Python -I, so nothing outside this folder is imported but Pillow and numpy. It writes only into the folder it is told to."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
if sys.argv[1:] and sys.argv[1] not in sys.path:
    sys.path.append(sys.argv[1])
sys.dont_write_bytecode = True
import w_base  # noqa: E402
from w_base import plain  # noqa: E402, F401

PARTS = {**dict.fromkeys(("compare", "difference", "measure", "icon_check"), "w_compare"),
         **dict.fromkeys(("sheet_make", "sheet_split", "sheet_check", "filmstrip", "frames_to_video", "anim_compare"), "w_motion"),
         "video_check": "w_video", "palette": "w_palette", "particles": "w_particles"}


def answer(req: dict) -> dict:
    return w_base.answer(req, PARTS, "That needs more memory than this PC has free right now. Take fewer or smaller pictures.")


if __name__ == "__main__":
    w_base.serve(answer)
