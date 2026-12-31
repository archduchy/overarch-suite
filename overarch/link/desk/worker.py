"""The child process of the desk: one JSON request on stdin, one JSON answer on stdout. Pillow only here. It writes only where it
is told to, in a throwaway folder."""
import json
import sys

sys.path += sys.argv[1:2]
from PIL import Image, ImageFont, ImageOps  # noqa: E402

BIG = 400


def measure(a):
    """Roblox's TextSize is the height of a line, so a font is scaled by its height and depth, not by its em."""
    held, got = {}, []
    for j in a["jobs"]:
        if j["font"] not in held:
            f = ImageFont.truetype(j["font"], BIG)
            up, down = f.getmetrics()
            held[j["font"]] = (f, BIG / (up + down), f.getmask("\uffff").getbbox(), {})
        f, share, none, wide = held[j["font"]]
        k = j["size"] / BIG * share
        strange = [False]

        def width(s):
            n = 0.0
            for c in s:
                if ord(c) >= 0x2E80 and c not in wide:   # Roblox takes such letters from another font
                    wide[c] = None if f.getmask(c).getbbox() == none else True
                if ord(c) >= 0x2E80 and wide[c] is None:
                    n += j["size"]
                    strange[0] = True
                    s = s.replace(c, "", 1)
            return n + f.getlength(s) * k
        lines, widest = 0, 0.0
        for row in j["text"].split("\n"):
            if not j["wrap"]:
                lines, widest = lines + 1, max(widest, width(row))
                continue
            now, n = "", 1
            for w in row.split(" "):
                widest = max(widest, width(w))
                if now and width(now + " " + w) > j["width"]:
                    now, n = w, n + 1
                else:
                    now = f"{now} {w}" if now else w
            lines += n
        got.append({"word": widest, "lines": lines, "strange": strange[0]})
    return {"got": got}


def neutral(a):
    """Only the pixels, on a grey ground when it is see-through. Nothing of the file's own data goes along."""
    Image.MAX_IMAGE_PIXELS = None   # looked at by hand below
    got = []
    for j in a["jobs"]:
        try:
            with Image.open(j["path"]) as im:
                if im.width * im.height > 50_000_000:
                    got.append({"error": f"it has {im.width} x {im.height} pixels, 50 million is the most"})
                    continue
                moving = getattr(im, "n_frames", 1)
                if moving > 1:
                    im.seek(moving // 2)
                im = ImageOps.exif_transpose(im).convert("RGBA")
            size, small = im.size, max(im.size)
            if small < 256:   # pixel art and icons: whole steps, so it stays sharp
                k = -(-512 // small)
                im = im.resize((im.width * k, im.height * k), Image.NEAREST)
            elif small > j["most"]:
                im.thumbnail((j["most"], j["most"]), Image.LANCZOS)
            pad = 24 if im.getchannel("A").getextrema()[0] < 255 else 0
            out = Image.new("RGB", (im.width + 2 * pad, im.height + 2 * pad), (118, 118, 118))
            out.paste(im, (pad, pad), im)
            out.save(j["to"], "PNG")
            got.append({"size": size, "moving": moving > 1})
        except (OSError, ValueError, SyntaxError) as e:
            got.append({"error": f"it can't be read as a picture ({type(e).__name__})"})
    return {"got": got}


DO = {"measure": measure, "neutral": neutral}
if __name__ == "__main__":
    a = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    sys.stdout.write(json.dumps(DO[a["do"]](a)))
