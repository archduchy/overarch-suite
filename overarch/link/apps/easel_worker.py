"""The child process of Easel's drawing tools: one JSON request on stdin, one JSON answer on stdout. Started with Python -I, so
nothing outside this folder is imported but Pillow, numpy and scipy (and, for check and export, Easel's own pixelcheck.py).
It writes only into the folder it is told to."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
if sys.argv[1:] and sys.argv[1] not in sys.path:
    sys.path.append(sys.argv[1])
sys.dont_write_bytecode = True
TOOLS = {"shape_sheet": ("easel_shape", "sheet"), "shape_recolour": ("easel_shape", "recolour"), "inbetween": ("easel_motion", "inbetween"),
         "onion": ("easel_motion", "onion"), "loop_make": ("easel_motion", "loop_make"), "sim": ("easel_sim", "sim"), "paint": ("easel_paint", "paint"),
         "check": ("easel_pixel", "check"), "export": ("easel_pixel", "export")}


def answer(req: dict) -> dict:
    from importlib import import_module

    from easel_base import Bad, Out
    out = Out(req["staging"], req["want"])
    module, name = TOOLS[req["tool"]]
    try:
        r = getattr(import_module(module), name)(req["args"], out)
    except Bad as e:
        return {"refused": str(e)}
    except MemoryError:
        return {"refused": "That needs more memory than this PC has free right now. Take fewer or smaller frames."}
    return {**r, "files": out.files}


def plain(v):
    """numpy's numbers as plain ones."""
    return v.item() if hasattr(v, "item") else str(v)


if __name__ == "__main__":
    done = answer(json.loads(sys.stdin.buffer.read().decode("utf-8")))
    sys.stdout.buffer.write(json.dumps(done, ensure_ascii=False, default=plain).encode("utf-8"))
