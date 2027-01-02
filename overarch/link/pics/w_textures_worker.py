"""The child process of the texture tools: one JSON request on stdin, one JSON answer on stdout, as worker.py does it. It writes
only into the folder it is told to, and its numbers into the one folder data/link/textures/ it is given."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from worker import plain  # noqa: E402  (this also makes Pillow and numpy known)


def answer(req: dict) -> dict:
    name, args = req["tool"], req["args"]
    if name == "texture_used":   # it needs no pictures, so it starts without Pillow
        from w_textures_used import texture_used
        return {**texture_used(args), "files": []}
    from w_base import Bad, Out
    import w_textures
    out = Out(req["staging"], not args.get("to"))
    try:
        r = {"texture_search": w_textures.texture_search, "texture_similar": w_textures.texture_similar}[name](args, out)
    except Bad as e:
        return {"refused": str(e)}
    except MemoryError:
        return {"refused": "That needs more memory than this PC has free right now. Try again later, or give a smaller folder."}
    return {**r, "files": out.files}


if __name__ == "__main__":
    done = answer(json.loads(sys.stdin.buffer.read().decode("utf-8")))
    sys.stdout.buffer.write(json.dumps(done, ensure_ascii=False, default=plain).encode("utf-8"))
