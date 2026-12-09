#!/usr/bin/env python3
"""
Draw the invented logos for the sample sponsors and exhibitors.

Every company in app/src/data/demo/sponsors.ts is made up, so its logo has to be
made up too: an abstract geometric glyph in its own palette, with the invented
name set beside or under it. Nothing here resembles a real brand.

Writes one 512px PNG per id to app/assets/images/demo-logos/<id>.png on a
transparent background. SponsorLogo draws every logo on a white plate in both
schemes, so the ink is chosen for white.

Run from anywhere:  python3 app/scripts/make-demo-logos.py
Needs Pillow. Re-running overwrites the files, so the output is reproducible.
"""

import math
import os

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "assets", "images", "demo-logos")

SIZE = 512
# Drawn at 2x and scaled down, which is the cheapest antialiasing Pillow has.
SS = 2

# (id, name, glyph, palette). Ids and names must match sponsors.ts.
LOGOS = [
    ("demo-spn-quillmesh", "Quillmesh", "mesh", ("#2453C9", "#6C8FE8", "#0F1B2D")),
    ("demo-spn-lattice", "Lattice & Lark", "lattice", ("#0F766E", "#5CC8C2", "#123B38")),
    ("demo-spn-orchard", "Orchard Semantics", "petals", ("#B4410C", "#F59E57", "#3A1C08")),
    ("demo-spn-tessellate", "Tessellate Labs", "tiles", ("#6D28D9", "#C4B5FD", "#2E1065")),
    ("demo-spn-kestrel", "Kestrelworks", "chevrons", ("#0E7490", "#67E8F9", "#083344")),
    ("demo-spn-vellum", "Vellumcraft AI", "folds", ("#9A3412", "#FDBA74", "#431407")),
    ("demo-spn-meridian", "Meridian Loop", "rings", ("#1D4ED8", "#93C5FD", "#172554")),
    ("demo-spn-graphwell", "Graphwell Systems", "nodes", ("#15803D", "#86EFAC", "#052E16")),
    ("demo-spn-halcyon", "Halcyon Bio", "helix", ("#BE185D", "#F9A8D4", "#500724")),
    ("demo-spn-saltmarsh", "Saltmarsh Logistics", "waves", ("#0369A1", "#7DD3FC", "#082F49")),
    ("demo-spn-brightquarry", "Brightquarry Institute", "facets", ("#A16207", "#FDE047", "#422006")),
    ("demo-exh-fernway", "Fernway Mutual Labs", "leaf", ("#4D7C0F", "#BEF264", "#1A2E05")),
    ("demo-exh-pinecrest", "Pinecrest Media Archive", "peaks", ("#334155", "#94A3B8", "#0F172A")),
    ("demo-exh-northbank", "Northbank Civic Data", "grid", ("#4338CA", "#A5B4FC", "#1E1B4B")),
    ("demo-exh-copperleaf", "Copperleaf Health", "cross", ("#C2410C", "#FDBA74", "#431407")),
    ("demo-exh-hollowell", "Hollowell University iSchool", "arch", ("#7E22CE", "#D8B4FE", "#3B0764")),
    ("demo-exh-tidewater", "Tidewater Graph Press", "book", ("#0F766E", "#99F6E4", "#042F2E")),
    ("demo-exh-ostinato", "Ostinato Query", "bars", ("#DB2777", "#FBCFE8", "#500724")),
]

FONT_CANDIDATES = [
    "/System/Library/Fonts/Avenir Next.ttc",
    "/System/Library/Fonts/HelveticaNeue.ttc",
    "/System/Library/Fonts/Helvetica.ttc",
    "/Library/Fonts/Arial.ttf",
]


def font(px):
    for path in FONT_CANDIDATES:
        if os.path.exists(path):
            try:
                # Index 0 of Avenir Next is Bold on macOS; any weight will do.
                return ImageFont.truetype(path, px, index=0)
            except OSError:
                continue
    return ImageFont.load_default()


def hexrgb(h, a=255):
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def glyph(d, kind, box, pal):
    """Draw one abstract mark inside box = (x, y, size)."""
    x, y, s = box
    a, b, ink = (hexrgb(c) for c in pal)
    cx, cy, r = x + s / 2, y + s / 2, s / 2
    w = max(2, int(s * 0.07))

    if kind == "mesh":
        pts = [(cx + r * 0.8 * math.cos(t), cy + r * 0.8 * math.sin(t))
               for t in [i * math.pi / 3 for i in range(6)]]
        d.polygon(pts, fill=b)
        for p in pts:
            d.line([(cx, cy), p], fill=a, width=w)
        for p in pts + [(cx, cy)]:
            d.ellipse([p[0] - w * 1.3, p[1] - w * 1.3, p[0] + w * 1.3, p[1] + w * 1.3], fill=a)
    elif kind == "lattice":
        step = s / 4
        for i in range(4):
            for j in range(4):
                col = a if (i + j) % 2 == 0 else b
                d.rounded_rectangle([x + i * step + 3, y + j * step + 3,
                                     x + (i + 1) * step - 3, y + (j + 1) * step - 3],
                                    radius=step * 0.3, fill=col)
    elif kind == "petals":
        for k in range(5):
            t = k * 2 * math.pi / 5 - math.pi / 2
            px, py = cx + r * 0.45 * math.cos(t), cy + r * 0.45 * math.sin(t)
            d.ellipse([px - r * 0.42, py - r * 0.42, px + r * 0.42, py + r * 0.42],
                      fill=a if k % 2 == 0 else b)
        d.ellipse([cx - r * 0.2, cy - r * 0.2, cx + r * 0.2, cy + r * 0.2], fill=ink)
    elif kind == "tiles":
        for k in range(6):
            t0 = k * math.pi / 3
            t1 = t0 + math.pi / 3
            tri = [(cx, cy), (cx + r * math.cos(t0), cy + r * math.sin(t0)),
                   (cx + r * math.cos(t1), cy + r * math.sin(t1))]
            d.polygon(tri, fill=a if k % 2 == 0 else b)
    elif kind == "chevrons":
        for k in range(3):
            off = k * s * 0.22
            d.line([(x + s * 0.12, y + s * 0.2 + off), (cx, y + s * 0.42 + off),
                    (x + s * 0.88, y + s * 0.2 + off)],
                   fill=a if k != 1 else b, width=int(s * 0.12), joint="curve")
    elif kind == "folds":
        d.polygon([(x, y), (x + s * 0.7, y), (x + s, y + s * 0.3), (x + s, y + s), (x, y + s)], fill=a)
        d.polygon([(x + s * 0.7, y), (x + s, y + s * 0.3), (x + s * 0.7, y + s * 0.3)], fill=b)
        for k in range(3):
            yy = y + s * (0.5 + k * 0.15)
            d.line([(x + s * 0.18, yy), (x + s * 0.82, yy)], fill=b, width=w)
    elif kind == "rings":
        for k, col in enumerate([a, b, a]):
            off = (k - 1) * r * 0.45
            d.ellipse([cx + off - r * 0.5, cy - r * 0.5, cx + off + r * 0.5, cy + r * 0.5],
                      outline=col, width=w)
    elif kind == "nodes":
        pts = [(x + s * 0.2, y + s * 0.25), (x + s * 0.75, y + s * 0.18), (x + s * 0.55, y + s * 0.55),
               (x + s * 0.18, y + s * 0.78), (x + s * 0.85, y + s * 0.8)]
        for i, j in [(0, 1), (0, 2), (1, 2), (2, 3), (2, 4), (3, 4)]:
            d.line([pts[i], pts[j]], fill=b, width=w)
        for i, p in enumerate(pts):
            rr = s * (0.11 if i == 2 else 0.08)
            d.ellipse([p[0] - rr, p[1] - rr, p[0] + rr, p[1] + rr], fill=a)
    elif kind == "helix":
        n = 9
        for k in range(n):
            yy = y + s * (0.08 + 0.84 * k / (n - 1))
            dx = r * 0.7 * math.sin(k * math.pi / 4)
            d.line([(cx - dx, yy), (cx + dx, yy)], fill=b, width=max(2, w // 2))
            for sx, col in ((cx - dx, a), (cx + dx, ink)):
                d.ellipse([sx - w, yy - w, sx + w, yy + w], fill=col)
    elif kind == "waves":
        for k, col in enumerate([a, b, a]):
            pts = []
            for i in range(41):
                t = i / 40
                pts.append((x + s * t, y + s * (0.3 + k * 0.22) + s * 0.08 * math.sin(t * 2 * math.pi)))
            d.line(pts, fill=col, width=int(s * 0.09), joint="curve")
    elif kind == "facets":
        top, left, right, bot = (cx, y), (x, cy), (x + s, cy), (cx, y + s)
        d.polygon([top, left, (cx, cy)], fill=b)
        d.polygon([top, right, (cx, cy)], fill=a)
        d.polygon([bot, left, (cx, cy)], fill=a)
        d.polygon([bot, right, (cx, cy)], fill=ink)
    elif kind == "leaf":
        d.chord([x, y + s * 0.1, x + s * 1.3, y + s * 1.1], 180, 270, fill=a)
        d.chord([x - s * 0.3, y - s * 0.1, x + s, y + s * 0.9], 0, 90, fill=b)
        d.line([(x + s * 0.12, y + s * 0.88), (x + s * 0.88, y + s * 0.12)], fill=ink, width=w)
    elif kind == "peaks":
        d.polygon([(x, y + s), (x + s * 0.38, y + s * 0.2), (x + s * 0.7, y + s)], fill=a)
        d.polygon([(x + s * 0.35, y + s), (x + s * 0.7, y + s * 0.42), (x + s, y + s)], fill=b)
        d.ellipse([x + s * 0.72, y + s * 0.05, x + s * 0.92, y + s * 0.25], fill=ink)
    elif kind == "grid":
        step = s / 3
        for i in range(3):
            for j in range(3):
                rr = step * (0.38 if (i, j) != (1, 1) else 0.46)
                px, py = x + step * (i + 0.5), y + step * (j + 0.5)
                d.ellipse([px - rr, py - rr, px + rr, py + rr], fill=a if (i * j) % 2 == 0 else b)
    elif kind == "cross":
        t = s * 0.32
        d.rounded_rectangle([cx - t / 2, y, cx + t / 2, y + s], radius=t * 0.3, fill=a)
        d.rounded_rectangle([x, cy - t / 2, x + s, cy + t / 2], radius=t * 0.3, fill=a)
        d.ellipse([cx - t * 0.32, cy - t * 0.32, cx + t * 0.32, cy + t * 0.32], fill=b)
    elif kind == "arch":
        d.pieslice([x, y, x + s, y + s * 1.2], 180, 360, fill=a)
        d.pieslice([x + s * 0.25, y + s * 0.25, x + s * 0.75, y + s * 0.95], 180, 360, fill=(0, 0, 0, 0))
        d.rectangle([x, y + s * 0.6, x + s * 0.2, y + s], fill=a)
        d.rectangle([x + s * 0.8, y + s * 0.6, x + s, y + s], fill=a)
        d.rectangle([x, y + s * 0.92, x + s, y + s], fill=b)
    elif kind == "book":
        d.polygon([(cx, y + s * 0.2), (x, y + s * 0.08), (x, y + s * 0.85), (cx, y + s)], fill=a)
        d.polygon([(cx, y + s * 0.2), (x + s, y + s * 0.08), (x + s, y + s * 0.85), (cx, y + s)], fill=b)
        d.line([(cx, y + s * 0.2), (cx, y + s)], fill=ink, width=w)
    elif kind == "bars":
        hs = [0.45, 0.8, 0.6, 1.0, 0.35]
        bw = s / len(hs)
        for i, h in enumerate(hs):
            d.rounded_rectangle([x + i * bw + bw * 0.12, y + s * (1 - h), x + (i + 1) * bw - bw * 0.12, y + s],
                                radius=bw * 0.3, fill=a if i % 2 == 0 else b)


def wrap(name, f, max_w, d):
    """Split the name over at most two lines so it fits under the glyph."""
    words = name.split()
    if d.textlength(name, font=f) <= max_w or len(words) == 1:
        return [name]
    best = None
    for i in range(1, len(words)):
        lines = [" ".join(words[:i]), " ".join(words[i:])]
        widest = max(d.textlength(line, font=f) for line in lines)
        if best is None or widest < best[0]:
            best = (widest, lines)
    return best[1]


def draw(name, kind, pal):
    S = SIZE * SS
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    ink = hexrgb(pal[2])

    g = int(S * 0.5)
    glyph(d, kind, ((S - g) // 2, int(S * 0.07), g), pal)

    max_w = S * 0.92
    px = int(S * 0.13)
    while True:
        f = font(px)
        lines = wrap(name, f, max_w, d)
        if all(d.textlength(line, font=f) <= max_w for line in lines) or px < 30:
            break
        px -= 4
    line_h = px * 1.12
    top = S * 0.62 + (S * 0.36 - line_h * len(lines)) / 2
    for i, line in enumerate(lines):
        w = d.textlength(line, font=f)
        d.text(((S - w) / 2, top + i * line_h), line, font=f, fill=ink)

    return img.resize((SIZE, SIZE), Image.LANCZOS)


def main():
    os.makedirs(OUT, exist_ok=True)
    for logo_id, name, kind, pal in LOGOS:
        path = os.path.join(OUT, f"{logo_id}.png")
        draw(name, kind, pal).save(path, optimize=True)
        print("wrote", os.path.relpath(path))


if __name__ == "__main__":
    main()
