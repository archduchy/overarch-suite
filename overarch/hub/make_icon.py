"""Draws the plain stand-in icon (a letter on a tile) until the real logo is chosen. Run: python -m hub.make_icon
To use the real one: put its .ico in icon/ under a new name and write that name in apps.json ("hub" > "icon")."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def main() -> Path:
    s = 1024
    im = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((0, 0, s - 1, s - 1), 232, fill=(26, 26, 32, 255))
    d.rounded_rectangle((14, 14, s - 15, s - 15), 218, outline=(255, 255, 255, 36), width=28)
    d.text((s / 2, s / 2), "O", font=ImageFont.truetype("segoeuib.ttf", 700), fill=(241, 241, 245, 255), anchor="mm")
    out = Path(__file__).resolve().parent.parent / "icon" / "overarch-hub-1.ico"
    im.resize((256, 256), Image.LANCZOS).save(out, sizes=[(n, n) for n in (16, 20, 24, 32, 40, 48, 64, 128, 256)])
    return out


if __name__ == "__main__":
    print(main())
