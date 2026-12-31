"""Child process: which camera took a picture. Needs Pillow and numpy; the folder that has them is the first argument.

stdin: {"pictures": [{"path", "out" or null}], "references": [{"n", "path"}], "key": number}
stdout: {"pictures": [{"w", "h", "camera", "nonce", "at" (how the code was found), "dark", "like": [[n, how alike], ...], "as_before": 0..255 or null}]} or {"refused"}

The code is the one placekit/luau.py boards() draws: a black board 480 x 90 with 2 rows of 14 white or black cells of 30, 0.48 times as
wide as the picture is high, its middle 0.43 heights below the middle of the picture."""
import json
import sys

sys.path.insert(0, sys.argv[1])
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

Image.MAX_IMAGE_PIXELS = 40_000_000
CELLS = [(30 + c * 30 + 15, 15 + r * 30 + 15) for r in range(2) for c in range(14)]
EDGE = [(x, y) for x in range(8, 480, 29) for y in (6, 84)] + [(x, y) for x in (12, 468) for y in (30, 60)]
ENDS = (1, 0, 0, 1)      # the first and last cell of each row
NEAR = (64, 36)
AREA = (0.27, 0.86, 1.0)  # the part painted over: half its width, top and bottom, in heights


def code(camera: int, nonce: int, key: int) -> str:
    body = (camera & 63) << 8 | nonce & 255
    check = proof(body, key)
    bits = f"{body << 10 | check:024b}"
    return f"{ENDS[0]}{bits[:12]}{ENDS[1]}{ENDS[2]}{bits[12:]}{ENDS[3]}"


def proof(body: int, key: int) -> int:
    v = (body << 20 ^ key * 2654435761) & 0xFFFFFFFFFF
    for _ in range(4):
        v = (v ^ v >> 17) * 0x2545F491 & 0xFFFFFFFFFF
    return v >> 13 & 1023


def points(marks, H, W, scale, dx, dy):
    unit = 0.48 * H / 480 * scale
    p = np.array(marks, dtype=float)
    return W / 2 + (p[:, 0] - 240) * unit + dx * H, H / 2 + 0.43 * H * scale + (p[:, 1] - 45) * unit + dy * H, unit


def seen(total, x, y, r):
    """Mean brightness of squares round the points, from a summed table."""
    H, W = total.shape[0] - 1, total.shape[1] - 1
    x0, x1 = np.clip(np.rint(x - r), 0, W - 1).astype(int), np.clip(np.rint(x + r) + 1, 1, W).astype(int)
    y0, y1 = np.clip(np.rint(y - r), 0, H - 1).astype(int), np.clip(np.rint(y + r) + 1, 1, H).astype(int)
    return (total[y1, x1] - total[y0, x1] - total[y1, x0] + total[y0, x0]) / ((x1 - x0) * (y1 - y0))


STEPS = sorted(np.arange(-4, 5) * 0.006, key=abs)
PLACES = [(dx, dy) for dy in STEPS for dx in STEPS]


def read(grey, key: int):
    """(camera, nonce, how it was found) or None"""
    H, W = grey.shape
    total = np.zeros((H + 1, W + 1))
    total[1:, 1:] = grey.cumsum(0).cumsum(1)
    best = None
    dx, dy = (np.array(v)[:, None] for v in zip(*PLACES))
    for scale in (1, 0.97, 1.03, 0.94, 1.06, 0.9, 1.1):
        x, y, unit = points(CELLS, H, W, scale, 0, 0)
        ends = [0, 13, 14, 27]
        e = seen(total, x[ends] + dx * H, y[ends] + dy * H, max(0.5, unit * 7))
        for i in np.flatnonzero(np.minimum(e[:, 0], e[:, 3]) - np.maximum(e[:, 1], e[:, 2]) >= 40):
            ax, ay = PLACES[i][0] * H, PLACES[i][1] * H
            v = seen(total, x + ax, y + ay, max(0.5, unit * 7))
            white, black = min(v[0], v[27]), max(v[13], v[14])
            middle = (white + black) / 2
            gap = np.abs(v - middle).min() / (white - black)
            if gap < 0.2 or (best and gap <= best[0]):
                continue
            ex, ey, _ = points(EDGE, H, W, scale, *PLACES[i])
            if (seen(total, ex, ey, max(0.5, unit * 3)) > middle).any():
                continue
            bits = (v > middle).astype(int)
            body = int("".join(map(str, [*bits[1:13], *bits[15:27]])), 2)
            if proof(body >> 10, key) == body & 1023:
                best = (gap, body >> 18, body >> 10 & 255, scale)
        if best and best[0] > 0.35:
            break
    return best and (best[1], best[2], f"size {best[3]:g}")


def small(im):
    """The picture as a few grey values without its brightness, the strip with the code left out."""
    v = np.asarray(im.convert("L").resize(NEAR, Image.BOX), dtype=float)[:31]
    v = np.concatenate([(v - v.mean()).ravel(), 2 * (v[1:, 1:] - v[:-1, 1:]).ravel(), 2 * (v[1:, 1:] - v[1:, :-1]).ravel()])
    n = np.linalg.norm(v)
    return v / n if n else v


def main():
    said = json.load(sys.stdin)
    refs = [(r["n"], small(Image.open(r["path"]))) for r in said["references"]]
    out, before = [], None
    for p in said["pictures"]:
        im = Image.open(p["path"]).convert("RGB")
        W, H = im.size
        grey = np.asarray(im.convert("L"), dtype=float)
        got = read(grey, said["key"])
        one = np.asarray(im.resize((320, 180), Image.BOX), dtype=float)
        me = small(im)
        out.append({"w": W, "h": H, "camera": got and got[0], "nonce": got and got[1], "at": got and got[2], "dark": bool(grey.max() < 12 or grey.std() < 1),
                    "like": sorted(([n, round(float(me @ r), 3)] for n, r in refs), key=lambda x: -x[1])[:3],
                    "as_before": None if before is None else round(float(np.abs(one - before).mean()), 3)})
        before = one
        if p.get("out"):
            if got:
                half, top, low = AREA
                im.paste((90, 90, 90), (int(W / 2 - half * H), int(top * H), int(W / 2 + half * H), int(low * H)))
            im.save(p["out"], "PNG")
    json.dump({"pictures": out}, sys.stdout)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, Image.DecompressionBombError) as e:
        json.dump({"refused": f"A picture can't be read: {e}"[:300]}, sys.stdout)
