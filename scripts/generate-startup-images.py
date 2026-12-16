"""
Makes the iPhone launch screens in public/startup/ (shown while the installed
app opens, instead of a blank black or white screen).

Run after changing the logo:  python3 scripts/generate-startup-images.py
Keep the list in sync with src/lib/startup-images.ts.
"""
from pathlib import Path
from PIL import Image

# (css width, css height, pixel ratio) for every iPhone screen size, portrait.
DEVICES = [
    (440, 956, 3), (402, 874, 3), (420, 912, 3), (430, 932, 3), (393, 852, 3),
    (428, 926, 3), (390, 844, 3), (375, 812, 3), (414, 896, 3), (414, 896, 2),
    (414, 736, 3), (375, 667, 2), (320, 568, 2),
]

root = Path(__file__).resolve().parent.parent
logo = Image.open(root / "public/icons/icon-512.png").convert("RGB")
out = root / "public/startup"
out.mkdir(exist_ok=True)

for w, h, r in DEVICES:
    pw, ph = w * r, h * r
    img = Image.new("RGB", (pw, ph), (255, 255, 255))
    size = round(pw * 0.42)
    mark = logo.resize((size, size), Image.LANCZOS)
    img.paste(mark, ((pw - size) // 2, (ph - size) // 2 - round(ph * 0.04)))
    img.save(out / f"iphone-{pw}x{ph}.png")
    print(f"iphone-{pw}x{ph}.png")
