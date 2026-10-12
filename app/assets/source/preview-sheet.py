"""Preview sheet for the icon set: iOS home screens, Android masks, splash.
Writes orchestrator/reports/T215-shots/icon-preview.png (path is the argument)."""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageChops

IMG = Path(__file__).parent.parent / 'images'
OUT = Path(sys.argv[1])
NAVY = (34, 44, 79)


def font(size, bold=False):
    base = '/System/Library/Fonts/Supplemental/'
    return ImageFont.truetype(base + ('Arial Bold.ttf' if bold else 'Arial.ttf'), size)


def ios_mask(size):
    m = Image.new('L', (size * 4, size * 4), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size * 4 - 1, size * 4 - 1], radius=int(size * 4 * 0.2237), fill=255)
    return m.resize((size, size), Image.LANCZOS)


def ios_icon(src, size, backdrop=None, tint=None):
    im = Image.open(IMG / src).convert('RGBA').resize((size, size), Image.LANCZOS)
    if backdrop is not None:  # dark / tinted variants are drawn on the system's own backdrop
        base = Image.new('RGBA', (size, size), backdrop + (255,))
        if tint is not None:
            t = Image.new('RGBA', (size, size), tint + (255,))
            # The tinted variant is grayscale: its brightness is how much tint shows.
            t.putalpha(Image.open(IMG / src).convert('L').resize((size, size), Image.LANCZOS))
            im = t
        base.alpha_composite(im)
        im = base
    im.putalpha(ios_mask(size))
    return im


def gradient(w, h, top, bottom):
    g = Image.new('RGB', (w, h))
    d = ImageDraw.Draw(g)
    for y in range(h):
        t = y / max(1, h - 1)
        d.line([(0, y), (w, y)], fill=tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)))
    return g


def home(title, wall_top, wall_bottom, text, src, backdrop=None, tint=None):
    w, h = 560, 380
    panel = gradient(w, h, wall_top, wall_bottom).convert('RGBA')
    d = ImageDraw.Draw(panel)
    d.text((24, 18), title, font=font(20, True), fill=text)
    x = 30
    for size in (60, 120, 180):
        icon = ios_icon(src, size, backdrop, tint)
        y = 300 - size
        panel.alpha_composite(icon, (x, y))
        d.text((x + size // 2, y + size + 10), f'KGC  ({size}px)', font=font(15), fill=text, anchor='mt')
        x += size + 60
    return panel


def android():
    fg = Image.open(IMG / 'android-icon-foreground.png').convert('RGBA')
    bg = Image.open(IMG / 'android-icon-background.png').convert('RGBA')
    full = bg.copy(); full.alpha_composite(fg)
    # Launchers show the middle 72 of 108 dp (two thirds), then apply their mask.
    c = 1024 // 6
    visible = full.crop((c, c, 1024 - c, 1024 - c)).resize((160, 160), Image.LANCZOS)
    masks = []
    for name, draw in [
        ('Circle', lambda d, s: d.ellipse([0, 0, s - 1, s - 1], fill=255)),
        ('Squircle', lambda d, s: d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.36), fill=255)),
        ('Rounded square', lambda d, s: d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.18), fill=255)),
    ]:
        m = Image.new('L', (640, 640), 0); draw(ImageDraw.Draw(m), 640)
        icon = visible.copy(); icon.putalpha(m.resize((160, 160), Image.LANCZOS))
        masks.append((name, icon))
    # Themed (Material You): the monochrome layer tinted on a pastel plate.
    mono = Image.open(IMG / 'android-icon-monochrome.png').convert('RGBA').crop((c, c, 1024 - c, 1024 - c)).resize((160, 160), Image.LANCZOS)
    plate = Image.new('RGBA', (160, 160), (214, 227, 255, 255))
    ink = Image.new('RGBA', (160, 160), (25, 52, 109, 255)); ink.putalpha(mono.getchannel('A'))
    plate.alpha_composite(ink)
    m = Image.new('L', (640, 640), 0); ImageDraw.Draw(m).ellipse([0, 0, 639, 639], fill=255)
    plate.putalpha(m.resize((160, 160), Image.LANCZOS))
    masks.append(('Themed (monochrome)', plate))

    panel = Image.new('RGBA', (900, 300), (240, 242, 246, 255))
    d = ImageDraw.Draw(panel)
    d.text((24, 18), 'Android adaptive icon', font=font(20, True), fill=(30, 30, 30))
    for i, (name, icon) in enumerate(masks):
        x = 40 + i * 215
        panel.alpha_composite(icon, (x, 70))
        d.text((x + 80, 245), name, font=font(15), fill=(60, 60, 60), anchor='mt')
    return panel


def splash():
    w, h = 300, 620
    frame = Image.new('RGBA', (w + 24, h + 24), (0, 0, 0, 0))
    d = ImageDraw.Draw(frame)
    d.rounded_rectangle([0, 0, w + 23, h + 23], radius=52, fill=(20, 20, 22, 255))
    screen = Image.new('RGBA', (w, h), NAVY + (255,))
    logo = Image.open(IMG / 'splash-icon.png').convert('RGBA')
    lw = round(200 * w / 390)  # imageWidth 200 on a 390 pt wide phone
    logo = logo.resize((lw, round(logo.height * lw / logo.width)), Image.LANCZOS)
    screen.alpha_composite(logo, ((w - lw) // 2, (h - logo.height) // 2))
    m = Image.new('L', (w, h), 0); ImageDraw.Draw(m).rounded_rectangle([0, 0, w - 1, h - 1], radius=42, fill=255)
    screen.putalpha(m)
    frame.alpha_composite(screen, (12, 12))
    panel = Image.new('RGBA', (420, 720), (255, 255, 255, 255))
    ImageDraw.Draw(panel).text((24, 18), 'Splash', font=font(20, True), fill=(30, 30, 30))
    panel.alpha_composite(frame, (48, 70))
    return panel


sheet = Image.new('RGBA', (1640, 1260), (255, 255, 255, 255))
d = ImageDraw.Draw(sheet)
d.text((40, 30), 'KGC app icon set', font=font(34, True), fill=(20, 20, 20))
sheet.alpha_composite(home('iOS, light home screen', (220, 228, 240), (190, 205, 228), (30, 30, 30), 'icon.png'), (40, 100))
sheet.alpha_composite(home('iOS 18, dark icon', (28, 28, 34), (10, 10, 14), (235, 235, 235), 'icon-dark.png', backdrop=(30, 30, 34)), (620, 100))
sheet.alpha_composite(home('iOS 18, tinted icon', (40, 34, 20), (15, 12, 8), (235, 235, 235), 'icon-tinted.png', backdrop=(28, 24, 14), tint=(240, 200, 110)), (40, 510))
fav = Image.open(IMG / 'favicon.png').convert('RGBA')
d.text((640, 530), 'Favicon (web build), 48px and at 4x', font=font(18, True), fill=(30, 30, 30))
sheet.alpha_composite(fav, (640, 580))
sheet.alpha_composite(fav.resize((192, 192), Image.NEAREST), (720, 580))
sheet.alpha_composite(android(), (40, 920))
sheet.alpha_composite(splash(), (1200, 100))
sheet.convert('RGB').save(OUT)
print('wrote', OUT, sheet.size)
