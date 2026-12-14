"""One-off: turn the goal-41 dashboard text captures into PNGs (Pillow).

Per-glyph fallback keeps the monospace grid: every character is drawn on a
fixed cell, but missing code points come from a font that actually has them.
"""
from fontTools.ttLib import TTFont as FTFont
from PIL import Image, ImageDraw, ImageFont

FONTS = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/noto/NotoSansSymbols-Regular.ttf",
]
SIZE = 13
LINE_H = 19
PAD = 20
DIR = "dev-notes/evidence/goal-41"


def coverage(path):
    font = FTFont(path, lazy=True)
    chars = set()
    for table in font["cmap"].tables:
        chars |= set(table.cmap.keys())
    return chars


fonts = [ImageFont.truetype(path, SIZE) for path in FONTS]
covered = [coverage(path) for path in FONTS]
cell = fonts[0].getlength("M")
missing = []


def draw_line(draw, text, y):
    for i, char in enumerate(text):
        cp = ord(char)
        index = next((n for n, chars in enumerate(covered) if cp in chars), None)
        if index is None:
            missing.append(char)
            index = 0
        draw.text((PAD + i * cell, y), char, font=fonts[index], fill="#e6edf3")


for width in (80, 120):
    with open(f"{DIR}/dashboard-3-agents-{width}.txt", encoding="utf-8") as fh:
        text = fh.read().rstrip("\n")
    lines = text.split("\n")
    cols = max(len(line) for line in lines)
    w = int(cell * cols) + 2 * PAD
    h = LINE_H * len(lines) + 2 * PAD
    img = Image.new("RGB", (w, h), "#0b0f14")
    draw = ImageDraw.Draw(img)
    for i, line in enumerate(lines):
        draw_line(draw, line, PAD + i * LINE_H)
    img.save(f"{DIR}/dashboard-3-agents-{width}.png")
    print(f"{width}: {w}x{h} -> {DIR}/dashboard-3-agents-{width}.png")

if missing:
    print("unglyphed:", " ".join(sorted(set(missing))))
else:
    print("all glyphs drawn")
