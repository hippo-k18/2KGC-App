"""Builds the app icon, adaptive icon, splash and favicon from the KGC wordmark.

Source: `kgc-white-wordmark.png`, the same 3022 px white wordmark the website
header uses (apps/web/public/kgc/cropped-White-Wordmark-2.png). Re-run after
changing it:  python3 app/assets/source/make-icons.py   (needs Pillow)
"""
from pathlib import Path
from PIL import Image

HERE = Path(__file__).parent
OUT = HERE.parent / 'images'
NAVY = (34, 44, 79)  # #222c4f, the website header and the splash background

src = Image.open(HERE / 'kgc-white-wordmark.png').convert('RGBA')
mark = src.crop(src.getbbox())


def placed(canvas: int, width_share: float, colour=None, bg=None) -> Image.Image:
    """The mark centred on a square canvas, `width_share` of the canvas wide."""
    w = round(canvas * width_share)
    h = round(mark.height * w / mark.width)
    m = mark.resize((w, h), Image.LANCZOS)
    if colour is not None:
        solid = Image.new('RGBA', m.size, colour + (255,))
        solid.putalpha(m.getchannel('A'))
        m = solid
    out = Image.new('RGBA', (canvas, canvas), (bg + (255,)) if bg else (0, 0, 0, 0))
    out.alpha_composite(m, ((canvas - w) // 2, (canvas - h) // 2))
    return out


# iOS: 1024, no alpha, no rounded corners (iOS masks it).
placed(1024, 0.72, bg=NAVY).convert('RGB').save(OUT / 'icon.png')
# iOS 18 dark: transparent, the system draws its own dark backdrop.
placed(1024, 0.72).save(OUT / 'icon-dark.png')
# iOS 18 tinted: an opaque grayscale image, white mark on black. iOS reads the
# brightness and applies the tint. It must be opaque: Expo flattens any
# transparency onto white, which turned a white-on-transparent version into a
# blank white square.
placed(1024, 0.72, colour=(255, 255, 255), bg=(0, 0, 0)).convert('L').save(OUT / 'icon-tinted.png')

# Android adaptive: launchers show the middle two thirds of the layer and then
# mask it (circle, squircle...). At 46% of the layer the mark is about 70% of
# what shows, the same share as on iOS, with clear space inside a circle.
placed(1024, 0.46).save(OUT / 'android-icon-foreground.png')
Image.new('RGB', (1024, 1024), NAVY).save(OUT / 'android-icon-background.png')
placed(1024, 0.46, colour=(255, 255, 255)).save(OUT / 'android-icon-monochrome.png')

# Splash: the mark alone on transparent; app.json sets the navy and the width.
w = 1200
splash = mark.resize((w, round(mark.height * w / mark.width)), Image.LANCZOS)
splash.save(OUT / 'splash-icon.png')

# Favicon for the web build of the app.
placed(192, 0.80, bg=NAVY).resize((48, 48), Image.LANCZOS).convert('RGB').save(OUT / 'favicon.png')

for f in ['icon', 'icon-dark', 'icon-tinted', 'android-icon-foreground', 'android-icon-background',
          'android-icon-monochrome', 'splash-icon', 'favicon']:
    im = Image.open(OUT / f'{f}.png')
    print(f'{f:28s} {im.size} {im.mode}')
