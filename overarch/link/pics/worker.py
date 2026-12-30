"""The child process of the picture tools: one JSON request on stdin, one JSON answer on stdout. Started by __init__.py with
Python -I, so nothing outside this folder is imported but Pillow and numpy. It writes only into the folder it is told to."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
if sys.argv[1:] and sys.argv[1] not in sys.path:
    sys.path.append(sys.argv[1])
sys.dont_write_bytecode = True


def answer(req: dict) -> dict:
    from w_base import Bad, Out
    out = Out(req["staging"], not req["args"].get("to"))
    name, args = req["tool"], req["args"]
    try:
        if name in ("compare", "difference", "measure", "icon_check"):
            import w_compare as part
        elif name in ("sheet_make", "sheet_split", "sheet_check", "filmstrip", "frames_to_video", "anim_compare"):
            import w_motion as part
        elif name == "video_check":
            import w_video as part
        elif name == "palette":
            import w_palette as part
        elif name == "particles":
            import w_particles as part
        else:
            return {"refused": "There is no such picture tool."}
        r = getattr(part, name)(args, out)
    except Bad as e:
        return {"refused": str(e)}
    except MemoryError:
        return {"refused": "That needs more memory than this PC has free right now. Take fewer or smaller pictures."}
    return {**r, "files": out.files}


def plain(v):
    """numpy's numbers as plain ones."""
    return v.item() if hasattr(v, "item") else str(v)


if __name__ == "__main__":
    done = answer(json.loads(sys.stdin.buffer.read().decode("utf-8")))
    sys.stdout.buffer.write(json.dumps(done, ensure_ascii=False, default=plain).encode("utf-8"))
