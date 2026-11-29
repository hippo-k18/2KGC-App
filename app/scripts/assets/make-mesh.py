"""Draw the KGC graph-mesh PNGs used on the Home hero card and behind sign-in.

The app has no react-native-svg (Expo Go ships a fixed set of native modules),
so the mesh from the T458 design canvas ships as PNGs at @1x, @2x and @3x, in a
light and a dark variant. Run from the repo root:

    python3 app/scripts/assets/make-mesh.py

Lines are drawn at 4x the target scale and reduced, which antialiases them.
"""
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[2] / "assets" / "images"
SS = 4  # supersampling factor


def parse(d):
    """Parse an SVG path of M/L-free absolute polylines ("M x y x y ... M ...")."""
    paths, cur, nums = [], None, []
    for tok in d.replace("M", " M ").split():
        if tok == "M":
            if cur:
                paths.append(cur)
            cur = []
            continue
        nums.append(float(tok))
        if len(nums) == 2:
            cur.append(tuple(nums))
            nums = []
    if cur:
        paths.append(cur)
    return paths


def render(name, size, view, d, dots, rgb, line_alpha, dot_alpha, stroke):
    w, h = size
    vw, vh = view
    k = min(w / vw, h / vh)
    ox, oy = (w - vw * k) / 2, (h - vh * k) / 2
    for scale, suffix in ((1, ""), (2, "@2x"), (3, "@3x")):
        s = scale * SS
        img = Image.new("RGBA", (int(w * s), int(h * s)), (0, 0, 0, 0))
        lines = Image.new("RGBA", img.size, (0, 0, 0, 0))
        dl = ImageDraw.Draw(lines)
        for poly in parse(d):
            pts = [((ox + x * k) * s, (oy + y * k) * s) for x, y in poly]
            dl.line(pts, fill=rgb + (int(255 * line_alpha),), width=max(1, round(stroke * k * s)), joint="curve")
        img = Image.alpha_composite(img, lines)
        dd = ImageDraw.Draw(img)
        for cx, cy, r in dots:
            x, y, rr = (ox + cx * k) * s, (oy + cy * k) * s, r * k * s
            dd.ellipse((x - rr, y - rr, x + rr, y + rr), fill=rgb + (int(255 * dot_alpha),))
        img = img.resize((int(w * scale), int(h * scale)), Image.LANCZOS)
        img.save(OUT / f"{name}{suffix}.png", optimize=True)


HERO = "M20 40 70 12 120 52 168 18 210 60 172 104 120 52 92 118 20 40M70 12 92 118 150 150 172 104 210 60M120 52 150 150M92 118 40 160 150 150"
HERO_DOTS = [(70, 12, 2.5), (120, 52, 3), (168, 18, 2), (210, 60, 2.5), (172, 104, 3), (92, 118, 2.5), (150, 150, 2), (20, 40, 2)]
SIGNIN = "M-10 80 60 30 140 90 210 20 300 70 400 10M60 30 90 160 140 90 230 170 300 70 360 190 400 120M90 160 20 240 150 260 230 170 320 280M150 260 140 90M230 170 210 20"

# Home hero: white at 16% (dots 35%) on navy; light-accent at 18% (dots 40%) in dark.
render("hero-mesh", (230, 180), (220, 170), HERO, HERO_DOTS, (255, 255, 255), 0.16, 0.35, 1)
render("hero-mesh-dark", (230, 180), (220, 170), HERO, HERO_DOTS, (0x8F, 0xB3, 0xEE), 0.18, 0.40, 1)
# Sign-in: navy at 8% on white; light accent at 10% on the dark background.
render("signin-mesh", (393, 300), (393, 300), SIGNIN, [], (0x1F, 0x3A, 0x6E), 0.08, 0, 1)
render("signin-mesh-dark", (393, 300), (393, 300), SIGNIN, [], (0x8F, 0xB3, 0xEE), 0.10, 0, 1)
