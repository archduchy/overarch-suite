"""Looks at pictures in a program of its own, because it needs Pillow: python -I look.py, a JSON list on stdin,
[{"path", "small": where a small copy goes, or ""}]; a list of {"width", "height", "frames", "look"} or {"error"} on stdout.
look: "edges" (which neighbours are lighter, 9 x 8 and 8 x 9 fields), "colours" (4 x 4 fields, red green blue), "ratio"."""
import json
import sys

from PIL import Image, ImageOps

MOST = 50_000_000  # pixels
Image.MAX_IMAGE_PIXELS = None  # checked by hand, with a sentence that says what to do
SMALL = 420


def flat(im, back=(128, 128, 128)):
    out = Image.new("RGB", im.size, back)
    out.paste(im, mask=im.getchannel("A"))
    return out


def content(im):
    """Without the empty edge: a see-through one, or one in a single colour."""
    box = im.getchannel("A").point(lambda a: 255 if a > 16 else 0).getbbox()
    if box and box != (0, 0, *im.size):
        return im.crop(box)
    from PIL import ImageChops
    rgb = im.convert("RGB")
    corner = rgb.getpixel((0, 0))
    if all(max(abs(a - b) for a, b in zip(corner, rgb.getpixel(p))) < 8 for p in ((im.width - 1, 0), (0, im.height - 1), (im.width - 1, im.height - 1))):
        d = ImageChops.difference(rgb, Image.new("RGB", im.size, corner)).convert("L").point(lambda v: 255 if v > 12 else 0)
        box = d.getbbox()
        if box and (box[2] - box[0]) * (box[3] - box[1]) > 0.02 * im.width * im.height:
            return im.crop(box)
    return im


def look(im):
    im = content(im)
    rgb = flat(im)
    grey, bits = rgb.convert("L"), []
    wide, tall = grey.resize((9, 8), Image.BOX), grey.resize((8, 9), Image.BOX)
    for get, dx, dy in ((wide.getpixel, 1, 0), (tall.getpixel, 0, 1)):
        for y in range(8):
            for x in range(8):
                d = get((x, y)) - get((x + dx, y + dy))
                bits += [d > 4, d < -4]
    return {"edges": f"{int(''.join('1' if b else '0' for b in bits), 2):064x}",
            "colours": list(rgb.resize((4, 4), Image.BOX).tobytes()), "ratio": round(im.width / im.height, 3)}


def one(job):
    try:
        with Image.open(job["path"], formats=["PNG", "JPEG", "WEBP", "GIF"]) as im:
            if im.width * im.height > MOST:
                return {"error": f"it has {im.width} x {im.height} pixels, {MOST // 1_000_000} million is the most"}
            n = getattr(im, "n_frames", 1)
            if n > 1:
                im.seek(n // 2)  # the middle of a loop says more than its first frame
            im.load()
            im = ImageOps.exif_transpose(im).convert("RGBA")
            out = {"width": im.width, "height": im.height, "frames": n, "look": look(im)}
            if job.get("small"):
                im.thumbnail((SMALL, SMALL), Image.LANCZOS)
                im.save(job["small"], "WEBP", quality=82, method=4)
            return out
    except Exception as e:  # one that can't be read must not take the others with it
        return {"error": f"it can't be read as a picture ({type(e).__name__})"}


if __name__ == "__main__":
    print(json.dumps([one(j) for j in json.load(sys.stdin)]))
