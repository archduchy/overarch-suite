"""What a platform's app draws over a video, in percent of a 9:16 picture: (what, left, top, right, bottom). The one place for these numbers.
They are rough and from general knowledge of these apps, not measured on a phone: phones and app versions differ by some percent."""

ZONES = {
    "tiktok": {"name": "TikTok", "tabs": "Following   For You", "parts": [("the tabs at the top", 0, 0, 100, 8), ("the buttons at the right", 86, 38, 100, 80), ("the caption at the bottom", 0, 80, 100, 100)]},
    "shorts": {"name": "YouTube Shorts", "tabs": "", "parts": [("the icons at the top", 0, 0, 100, 7), ("the buttons at the right", 84, 42, 100, 84), ("the title at the bottom", 0, 82, 100, 100)]},
    "reels": {"name": "Instagram Reels", "tabs": "Reels", "parts": [("the bar at the top", 0, 0, 100, 9), ("the buttons at the right", 86, 46, 100, 82), ("the caption at the bottom", 0, 78, 100, 100)]},
}
EDGE = 3   # percent at the left and right that rounded screens and cases take


def covered(box, platform: str) -> list[tuple[str, float]]:
    """What lies over a box (left, top, right, bottom in percent) and how much of it, in percent."""
    x0, y0, x1, y1 = box
    out, area = [], max(1e-6, (x1 - x0) * (y1 - y0))
    for what, a, b, c, d in ZONES[platform]["parts"]:
        w, h = min(x1, c) - max(x0, a), min(y1, d) - max(y0, b)
        if w > 0.3 and h > 0.3:
            out.append((what, round(100 * w * h / area)))
    if x0 < EDGE or x1 > 100 - EDGE:
        out.append(("the very edge of the picture", 0))
    return out


def safe_band() -> tuple[float, float, float, float]:
    """The part that is free on all of them."""
    p = [z["parts"] for z in ZONES.values()]
    return EDGE, max(x[0][4] for x in p), min(x[1][1] for x in p), min(x[2][2] for x in p)
