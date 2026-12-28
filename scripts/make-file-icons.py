#!/usr/bin/env python3
"""Draws the desktop app's file icons (build/fileicons): a dark document page with a neon outline, a picture of
what the file holds and a coloured band with its name, in the app icon's synthwave look. Writes a PNG (512 px),
a Windows .ico and a Mac .icns for each. Run: python3 scripts/make-file-icons.py"""
import math, os
from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT = os.path.join(os.path.dirname(__file__), '..', 'build', 'fileicons')
S = 1024  # drawn big, then scaled down
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
CYAN, PINK, PURPLE, BLUE = (60, 220, 255), (255, 70, 190), (170, 110, 255), (70, 150, 255)

TYPES = {
    # name: (label, band colour, glyph)
    'lmmpack': ('PACK', PINK, 'pack'),
    'lmmhelper': ('SESSION', CYAN, 'list'),
    'lmm': ('LMM', PURPLE, 'sun'),
    'milk': ('MILK', (60, 230, 170), 'swirl'),
    'glsl': ('GLSL', (255, 170, 60), 'code'),
    'frag': ('FRAG', (255, 170, 60), 'code'),
}

def page_shape(d, inset, fill=None, outline=None, width=0):
    x0, y0, x1, y1 = 170 + inset, 70 + inset, 854 - inset, 954 - inset
    fold = 190
    pts = [(x0 + 40, y0), (x1 - fold, y0), (x1, y0 + fold), (x1, y1 - 40), (x1 - 40, y1), (x0 + 40, y1), (x0, y1 - 40), (x0, y0 + 40)]
    d.polygon(pts, fill=fill, outline=outline, width=width)
    return x0, y0, x1, y1, fold

def neon(img, draw_fn, colour, width, glow=18):
    # a glowing line: blurred wide copy under a crisp one
    g = Image.new('RGBA', img.size, (0, 0, 0, 0))
    draw_fn(ImageDraw.Draw(g), colour + (200,), width * 2)
    g = g.filter(ImageFilter.GaussianBlur(glow))
    img.alpha_composite(g)
    l = Image.new('RGBA', img.size, (0, 0, 0, 0))
    draw_fn(ImageDraw.Draw(l), colour + (255,), width)
    img.alpha_composite(l)

def glyph(img, kind, colour):
    cx, cy = 512, 470
    if kind == 'pack':   # a cassette in a box
        def f(d, c, w):
            d.rounded_rectangle((300, 330, 724, 610), 30, outline=c, width=w)
            d.rounded_rectangle((360, 385, 664, 500), 18, outline=c, width=w)
            for x in (430, 594):
                d.ellipse((x - 32, 442 - 32, x + 32, 442 + 32), outline=c, width=w)
            d.polygon([(400, 610), (430, 550), (594, 550), (624, 610)], outline=c, width=w)
        neon(img, f, CYAN, 22)
        def lid(d, c, w):
            d.line((280, 300, 744, 300), fill=c, width=w)
        neon(img, lid, colour, 22)
    elif kind == 'list':   # a playlist with a play button
        def f(d, c, w):
            for i, y in enumerate((340, 430, 520, 610)):
                d.ellipse((300, y - 16, 332, y + 16), fill=c)
                d.line((370, y, 560 if i % 2 else 600, y), fill=c, width=w)
        neon(img, f, CYAN, 24)
        def p(d, c, w):
            d.polygon([(610, 400), (610, 560), (740, 480)], outline=c, width=w)
        neon(img, p, PINK, 22)
    elif kind == 'sun':   # the striped synthwave sun over a grid
        sun = Image.new('RGBA', img.size, (0, 0, 0, 0))
        sd = ImageDraw.Draw(sun)
        for y in range(300, 520):
            t = (y - 300) / 220
            col = tuple(int(BLUE[i] * (1 - t) + PINK[i] * t) for i in range(3)) + (255,)
            half = math.sqrt(max(0, 190 ** 2 - (y - 490) ** 2))
            sd.line((512 - half, y, 512 + half, y), fill=col)
        for y in (430, 465, 495):
            sd.rectangle((300, y, 724, y + 12), fill=(0, 0, 0, 0))
        img.alpha_composite(sun)
        def grid(d, c, w):
            d.line((290, 530, 734, 530), fill=c, width=w)
            for i in range(-4, 5):
                d.line((512 + i * 40, 530, 512 + i * 85, 650), fill=c, width=w // 2)
            for y in (565, 605, 650):
                d.line((290, y, 734, y), fill=c, width=w // 2)
        neon(img, grid, CYAN, 14, glow=10)
    elif kind == 'swirl':   # a MilkDrop-style spiral
        def f(d, c, w):
            pts = []
            for i in range(0, 720, 6):
                a = math.radians(i)
                r = 20 + i * 0.27
                pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
            d.line(pts, fill=c, width=w, joint='curve')
        neon(img, f, colour, 24)
    elif kind == 'code':   # shader code braces
        def f(d, c, w):
            font = ImageFont.truetype(FONT, 300)
            d.text((cx, cy - 10), '{ }', font=font, fill=c, anchor='mm')
        neon(img, f, colour, 0, glow=14)

def make(name, label, colour, kind):
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    # the page: dark gradient inside the outline
    grad = Image.new('RGBA', (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        t = y / S
        gd.line((0, y, S, y), fill=(int(20 + 12 * t), int(10 + 4 * t), int(55 - 20 * t), 255))
    mask = Image.new('L', (S, S), 0)
    page_shape(ImageDraw.Draw(mask), 0, fill=255)
    img.paste(grad, (0, 0), mask)
    # the folded corner
    x0, y0, x1, y1, fold = page_shape(ImageDraw.Draw(Image.new('L', (S, S))), 0)
    ImageDraw.Draw(img).polygon([(x1 - fold, y0), (x1 - fold, y0 + fold - 30), (x1 - fold + 30, y0 + fold), (x1, y0 + fold)], fill=(60, 40, 120, 255))
    neon(img, lambda d, c, w: page_shape(d, 0, outline=c, width=w), BLUE, 16, glow=14)
    glyph(img, kind, colour)
    # the band with the file type's name
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((210, 720, 814, 880), 26, fill=colour + (255,))
    size = 150 if len(label) <= 4 else 112
    font = ImageFont.truetype(FONT, size)
    d.text((512, 802), label, font=font, fill=(16, 8, 40, 255), anchor='mm')
    big = img.resize((512, 512), Image.LANCZOS)
    os.makedirs(OUT, exist_ok=True)
    big.save(os.path.join(OUT, f'{name}.png'))
    img.save(os.path.join(OUT, f'{name}.ico'), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    img.save(os.path.join(OUT, f'{name}.icns'))

for n, (label, colour, kind) in TYPES.items():
    make(n, label, colour, kind)
    print('made', n)
