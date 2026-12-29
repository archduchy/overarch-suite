"""Overarch logo, final set (picked 2026-12-20: "E3+ with L2").
Icon: a low, wide arch (a doorway) with one blue dot inside, pale ink on the charcoal tile, line 120 on the 1024 tile,
flat ends. The small icon (16-32 px) is its own drawing snapped to the 16 px grid. Lockup: tile icon, then the wordmark.
Lettering: every letter comes from one round curve, outer radius 110, inner 58, weight 52; the "a" has no dot any more,
so the icon's dot is the only blue in the logo.
Run: python make_logo.py   (needs Chrome and Pillow; writes ../svg, ../png, ../icons and ../overarch-preview.png)"""
import math, subprocess, sys, tempfile
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
# Colours are the app's own theme (tools/novelkit/bible_page.html): --canvas, --ink, --blue in dark and light.
INK, PALE, BLUE, BLUE_L, WHITE, BLACK = "#111115", "#F1F1F5", "#4B76FF", "#2F5BFF", "#FFFFFF", "#000000"
TILE, TILE_SMALL, LIGHT = "url(#tile)", "#1A1A20", "#F5F5F7"     # dark tile = soft charcoal gradient, flat when small
R, r, S, CY = 110, 58, 52, 210                      # outer, inner radius, weight, centre of the x-height (100..320)
f = lambda v: f"{v:.2f}".rstrip("0").rstrip(".")
pt = lambda cx, rad, deg: f"{f(cx+rad*math.cos(math.radians(deg)))},{f(CY+rad*math.sin(math.radians(deg)))}"

def ring(cx, R=R, r=r):
    c = lambda q, s: f"M{f(cx-q)},{CY} A{q} {q} 0 1 {s} {f(cx+q)},{CY} A{q} {q} 0 1 {s} {f(cx-q)},{CY}Z"
    return c(R, 1) + c(r, 0)
def bar(x, y0, y1=320): return f"M{f(x)},{y0} H{f(x+S)} V{y1} H{f(x)}Z"
def o(x): return [ring(x+R)]
def v(x): return ["M" + " L".join(f"{f(x+a)},{b}" for a, b in ((0, 100), (58, 100), (107, 236), (156, 100), (214, 100), (135, 320), (79, 320))) + "Z"]
def e(x, b=18, end=50):
    cx = x + R; X, Y = math.sqrt(R*R-b*b), math.sqrt(r*r-b*b)
    body = (f"M{f(cx+X)},{CY+b} A{R} {R} 0 1 0 {pt(cx, R, end)} L{pt(cx, r, end)} A{r} {r} 0 0 1 {f(cx-Y)},{CY+b}Z")
    eye = f"M{f(cx-Y)},{CY-b} A{r} {r} 0 0 1 {f(cx+Y)},{CY-b}Z"
    return [body + eye]                             # evenodd: the eye is cut out of the body
def rr(x, end=-55.2):
    cx = x + R
    return [bar(x, 100), f"M{f(x)},{CY} A{R} {R} 0 0 1 {pt(cx, R, end)} L{pt(cx, r, end)} A{r} {r} 0 0 0 {f(x+S)},{CY}Z"]
def a(x): return [ring(x+R), bar(x+2*R-S, 100)]
def c(x): cx = x + R; return [f"M{pt(cx, R, -45)} A{R} {R} 0 1 0 {pt(cx, R, 45)} L{pt(cx, r, 45)} A{r} {r} 0 1 1 {pt(cx, r, -45)}Z"]
def h(x): return [bar(x, 0), f"M{f(x)},{CY} A{R} {R} 0 0 1 {f(x+2*R)},{CY} V320 H{f(x+2*R-S)} V{CY} A{r} {r} 0 0 0 {f(x+S)},{CY}Z"]

LAYOUT = [(o, 0), (v, 232), (e, 458), (rr, 704), (a, 902.6), (rr, 1152.6), (c, 1351.2), (h, 1564.6)]
AX, WIDTH = 902.6, 1784.6
def word(ink):
    d = "".join(f'<path d="{p}"/>' for fn, x in LAYOUT for p in fn(x))
    return f'<g fill="{ink}" fill-rule="evenodd">{d}</g>'
def svg(w, h_, body, title="Overarch"):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {f(w)} {f(h_)}" role="img" aria-label="{title}"><title>{title}</title>{body}</svg>\n'
def wordmark(ink): return svg(WIDTH, 320, word(ink))

# Stacked logo. Both lines are exactly 882 wide; the space above the h equals the space between letters.
ASC, AIR, SW = 64, 27, 882                          # h ascender above the x-height, air above it, line width
DROP = 220 + AIR + ASC                              # second line sits this far below the first
r_end = R + R*math.cos(math.radians(55.2))          # how far the r reaches from its stem
slack = SW - (704 + r_end)
OVER = [(o, 0), (v, 232 + slack*.3), (e, 458 + slack*.6), (rr, 704 + slack)]
ARCH = [(a, 0), (rr, 250), (c, 448.6), (lambda x: [bar(x, 100-ASC), h(x)[1]], 662)]
SH = 220 + DROP
def stack_body(ink):
    line = lambda L, dy: f'<g transform="translate(0 {dy})">' + "".join(f'<path d="{p}"/>' for fn, x in L for p in fn(x)) + "</g>"
    return f'<g fill="{ink}" fill-rule="evenodd">{line(OVER, -100)}{line(ARCH, DROP-100)}</g>'
def stacked(ink): return svg(SW, SH, stack_body(ink))
def stacked_tile(bg, ink, rx=232, k=.8):
    return svg(1024, 1024, f'{tile_rect(bg, rx)}<g transform="translate({f(512-SW*k/2)} {f(512-SH*k/2)}) scale({k})">{stack_body(ink)}</g>')

# The arch. (left, right, top, feet) is its drawn box on the 1024 tile, w the line, then the dot's centre height and radius.
BIG = (172, 852, 232, 792, 120, 632, 104)
SMALL = (128, 896, 192, 832, 128, 640, 112)         # 16-32 px: legs on the 64 grid (2 px at 16), middle radius 320;
# the dot (3.5 px at 16) has a solid 2 x 2 px core on whole pixels and a strong rim
def arch(geo, ink, dot, scale=1.0):
    left, right, top, feet, w, dot_y, dot_r = geo
    rho, cx = (right - left - w) / 2, (left + right) / 2
    spring = top + w / 2 + rho
    body = (f'<path fill="none" stroke="{ink}" stroke-width="{f(w)}" d="M{f(cx-rho)},{f(feet)} V{f(spring)} '
            f'A{f(rho)} {f(rho)} 0 0 1 {f(cx+rho)},{f(spring)} V{f(feet)}"/><circle cx="{f(cx)}" cy="{f(dot_y)}" r="{f(dot_r)}" fill="{dot}"/>')
    return body if scale == 1 else f'<g transform="translate(512 512) scale({f(scale)}) translate(-512 -512)">{body}</g>'
def tile_rect(bg, rx):
    """Rounded tile; dark ones get the app's charcoal gradient and a thin light rim so they hold on dark backgrounds."""
    if bg == LIGHT:                                 # a faint dark rim so the pale tile still shows on white
        return (f'<rect width="1024" height="1024" rx="{rx}" fill="{bg}"/><rect x="5" y="5" width="1014" height="1014" '
                f'rx="{max(rx-5, 0)}" fill="none" stroke="#000" stroke-opacity=".09" stroke-width="10"/>')
    grad = ('<defs><linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#24242D"/><stop offset="1" stop-color="#0E0E12"/></linearGradient></defs>'
            if bg == TILE else "")
    w = 10 if bg == TILE else 28
    rim = f'<rect x="{w/2}" y="{w/2}" width="{1024-w}" height="{1024-w}" rx="{rx-w/2}" fill="none" stroke="#fff" stroke-opacity=".14" stroke-width="{w}"/>' if rx else ""
    return f'{grad}<rect width="1024" height="1024" rx="{rx}" fill="{bg}"/>{rim}'
def icon(bg, ink, dot, rx=232, small=False):
    return svg(1024, 1024, (tile_rect(bg, rx) if bg else "") + arch(SMALL if small else BIG, ink, dot))

# Lockup (L2): the tile icon, then the wordmark. The tile is centred a little below the word's full height (0..320),
# between it and the x-height (100..320), so it does not look high next to the lowercase letters.
LT, LGAP, LDROP = 400, 108, 20                      # tile size, gap and that drop in the wordmark's units
LOCK_W = LT + LGAP + WIDTH
def lockup(ink):
    inner = icon(TILE, PALE, BLUE).split("</title>", 1)[1].rsplit("</svg>", 1)[0]
    tile_svg = f'<svg x="0" y="0" width="{LT}" height="{LT}" viewBox="0 0 1024 1024">{inner}</svg>'
    return svg(LOCK_W, LT, f'{tile_svg}<g transform="translate({LT + LGAP} {f((LT - 320) / 2 - LDROP)})">{word(ink)}</g>')

FILES = {"overarch-lockup": lockup(INK), "overarch-lockup-on-dark": lockup(PALE),
         "overarch-stacked": stacked(INK), "overarch-stacked-on-dark": stacked(PALE),
         "overarch-stacked-black": stacked(BLACK), "overarch-stacked-white": stacked(WHITE),
         "overarch-stacked-tile": stacked_tile(TILE, PALE), "overarch-stacked-tile-square": stacked_tile(TILE, PALE, 0),
         "overarch-wordmark": wordmark(INK), "overarch-wordmark-on-dark": wordmark(PALE),
         "overarch-wordmark-black": wordmark(BLACK), "overarch-wordmark-white": wordmark(WHITE),
         "overarch-icon": icon(TILE, PALE, BLUE), "overarch-icon-light": icon(LIGHT, INK, BLUE_L),
         "overarch-icon-square": icon(TILE, PALE, BLUE, 0), "overarch-icon-small": icon(TILE_SMALL, PALE, BLUE, 232, True),
         "overarch-mark": icon("", INK, BLUE_L), "overarch-mark-on-dark": icon("", PALE, BLUE),
         # in-app mark (14-22 px): arch and dot only, filling the box, with the small-size drawing; dark strokes look
         # heavier on white, but at 14 px a slimmer line fades, so the light one keeps the line and has a bigger dot
         "overarch-mark-bare": svg(1024, 1024, arch(SMALL, PALE, BLUE, 1.25)),
         "overarch-mark-bare-light": svg(1024, 1024, arch(SMALL[:5] + (640, 120), "#1D1D1F", BLUE_L, 1.25))}

def shoot(html, out, w, h_, tmp):
    page = tmp / "p.html"; page.write_text(html, encoding="utf-8")
    subprocess.run([r"C:\Program Files\Google\Chrome\Application\chrome.exe", "--headless=new", "--disable-gpu", "--hide-scrollbars",
                    "--default-background-color=00000000", f"--user-data-dir={tmp/'profile'}", f"--window-size={w},{h_}",
                    f"--screenshot={out}", page.as_uri()], check=True, capture_output=True, timeout=90)

def preview():
    b = lambda w, s: f'<div style="width:{w}px;flex:none">{s}</div>'
    I = FILES
    return f'''<!doctype html><meta charset="utf-8"><style>*{{box-sizing:border-box;margin:0}}svg{{display:block}}
body{{width:1400px;height:1340px;background:#E9EAED;padding:40px;display:grid;gap:20px;grid-template-columns:repeat(6,1fr);grid-template-rows:420px 360px 420px}}
div.p{{border-radius:20px;display:flex;align-items:center;justify-content:center;gap:26px;background:#fff}}</style>
<div class="p" style="grid-column:span 6;background:{INK}">{b(1100, I["overarch-lockup-on-dark"])}</div>
<div class="p" style="grid-column:span 3">{b(560, I["overarch-lockup"])}</div>
<div class="p" style="grid-column:span 3;background:#1A1A20">{b(180, I["overarch-icon"])}{b(64, I["overarch-icon"])}{b(32, I["overarch-icon-small"])}{b(24, I["overarch-icon-small"])}{b(16, I["overarch-icon-small"])}</div>
<div class="p" style="grid-column:span 2;flex-direction:column;gap:30px">{b(150, I["overarch-stacked"])}<div style="display:flex;align-items:center;gap:30px">{b(64, I["overarch-icon-light"])}{b(22, I["overarch-mark-bare-light"])}{b(14, I["overarch-mark-bare-light"])}</div></div>
<div class="p" style="grid-column:span 2;background:#060608;flex-direction:column;gap:30px">{b(150, I["overarch-stacked-on-dark"])}<div style="display:flex;align-items:center;gap:30px">{b(22, I["overarch-mark-bare"])}{b(14, I["overarch-mark-bare"])}</div></div>
<div class="p" style="grid-column:span 2;background:{BLUE_L};flex-direction:column">{b(300, I["overarch-wordmark-white"])}{b(150, I["overarch-stacked-tile"])}</div>'''

if __name__ == "__main__":
    for n, s in FILES.items(): (ROOT/"svg"/f"{n}.svg").write_text(s, encoding="utf-8")
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as t:
        tmp = Path(t); full = lambda s, w, h_: f'<!doctype html><style>*{{margin:0}}svg{{display:block;width:{w}px;height:{h_}px}}</style>{s}'
        for n, s in FILES.items():
            w, h_ = ((2400, round(2400*320/WIDTH)) if "wordmark" in n else (2800, round(2800*LT/LOCK_W)) if "lockup" in n
                     else (1024, 1024) if "stacked" not in n or "tile" in n else (2000, round(2000*SH/SW)))
            shoot(full(s, w, h_), ROOT/"png"/f"{n}.png", w, h_, tmp)
        shoot(preview(), ROOT/"overarch-preview.png", 1400, 1340, tmp)
    big, small = Image.open(ROOT/"png/overarch-icon.png").convert("RGBA"), Image.open(ROOT/"png/overarch-icon-small.png").convert("RGBA")
    # area filter for the small drawing: crisp grid-snapped legs, and no Lanczos halo inside the arch at 24
    sized = {s: (small if s <= 32 else big).resize((s, s), Image.BOX if s <= 32 else Image.LANCZOS)
             for s in (16, 24, 32, 48, 64, 128, 192, 256, 512)}
    for s in (16, 32, 192, 512): sized[s].save(ROOT/"icons"/f"icon-{s}.png")
    sq = Image.open(ROOT/"png/overarch-icon-square.png").convert("RGB")
    sq.save(ROOT/"icons/app-store-1024.png"); sq.resize((180, 180), Image.LANCZOS).save(ROOT/"icons/apple-touch-180.png")
    ico = [16, 24, 32, 48, 64, 128, 256]
    sized[256].save(ROOT/"icons/overarch.ico", sizes=[(s, s) for s in ico], append_images=[sized[s] for s in ico[:-1]])
    print("done")
