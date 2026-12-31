"""The child process of the effect tools: one JSON request on stdin, one JSON answer on stdout, as the picture tools' worker.
Started with Python -I. It writes only into the folder it is told to."""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(os.path.dirname(HERE), "pics")]
if sys.argv[1:] and sys.argv[1] not in sys.path:
    sys.path.append(sys.argv[1])
sys.path.append(os.path.dirname(os.path.dirname(HERE)))      # for link.rbxfile
sys.dont_write_bytecode = True

import w_base  # noqa: E402
from w_base import plain  # noqa: E402, F401

PARTS = {"effect_read": "f_text", "effect_write": "f_text", "effect_sheet": "f_sheet", "effect_cost": "f_cost", "effect_check": "f_check", "effect_align": "f_timing",
         "gui_effect_sheet": "f_gui", "gui_effect_write": "f_gui", "clip_motion": "f_clip"}


def answer(req: dict) -> dict:
    return w_base.answer(req, PARTS, "That needs more memory than this PC has free right now. Take one part of the effect, or fewer moments.")


if __name__ == "__main__":
    w_base.serve(answer)
