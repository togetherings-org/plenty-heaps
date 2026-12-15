#!/usr/bin/env python3
"""
snes_colours.py
===============
Puts the art on the Super Nintendo's colours. The SNES had 32 levels for each of red, green and
blue (15-bit colour); a level L shows as (L << 3) | (L >> 2) in 0-255 (so 31 is 255).

    python tools/snes_colours.py convert <folder or .png> ...   swap every pixel's colour (in place)
    python tools/snes_colours.py table                          print the swaps for the Petixel colours
    python tools/snes_colours.py gpl > snes.gpl                 the game's palette, for Aseprite/GIMP

How a colour is swapped (snes()):
  1. A rare Petixel colour that looks close to one of the 22 palette colours (CIELAB difference,
     delta E, of 12 or less) becomes that palette colour first (they're stray blended pixels).
  2. Then it becomes the SNES colour that looks closest (of the nearest levels on each channel).
The game's code uses the same table for every colour it names (skin and hair keys and ramps, tide
and recolour colours), so the swaps match the pictures exactly.
"""
import os
import sys

PALETTE = ['#593b3d', '#897a6f', '#d0b8a4', '#f8f4de', '#835691', '#be82bc', '#8b82d3', '#b2364e', '#ff5654',
           '#ff84b4', '#a15d4d', '#e6a27e', '#ff9d51', '#ffe484', '#3a683d', '#7c9e3d', '#3da282', '#92d69a',
           '#235d6a', '#206fa9', '#48a5ce', '#b2d0ff']
# The other colours found in the Petixel packs (each in a few pictures)
RARE = ['#bb775f', '#69455d', '#7a3943', '#45484e', '#6b5350', '#6b5887', '#8977c3', '#9a5b5e', '#37917c', '#887178',
        '#6c913d', '#ec4e53', '#af77b1', '#a63e5f', '#bea897', '#e88d50', '#216a99', '#9ab449', '#4e6e49', '#c69cc5',
        '#f4e19e', '#e1a888', '#425d3d', '#875789', '#63403f', '#4d4c3d', '#ddcbb6', '#d5c0ab', '#ecdfa3', '#dd9978',
        '#d08c6f', '#ff6853', '#a56150', '#97584b', '#827168', '#865047', '#7d4c45', '#b17b66', '#759a7d', '#1f70aa',
        '#b5ceed', '#000000', '#ffc1ae', '#7a4157', '#7fbed3', '#69b4d1', '#53aacf', '#6499ba', '#4988b3', '#2e77ac']
NEAR = 12            # delta E: a rare colour this close to the palette is taken as the palette colour


def rgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def hexs(c):
    return '#%02x%02x%02x' % tuple(c)


def lab(c):
    def f(v):
        v /= 255
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = [f(v) for v in c]
    X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047
    Y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
    t = lambda v: v ** (1 / 3) if v > 0.008856 else 7.787 * v + 16 / 116
    return 116 * t(Y) - 16, 500 * (t(X) - t(Y)), 200 * (t(Y) - t(Z))


def delta_e(a, b):
    return sum((x - y) ** 2 for x, y in zip(lab(a), lab(b))) ** 0.5


LEVELS = [(x << 3) | (x >> 2) for x in range(32)]
SNES_VALUES = set(LEVELS)
_cache = {}


def to_snes_only(c):
    """The SNES colour that looks closest to c (r, g, b)."""
    opts = [sorted(range(32), key=lambda x: abs(LEVELS[x] - v))[:2] for v in c]
    best = min(((a, b, d) for a in opts[0] for b in opts[1] for d in opts[2]),
               key=lambda f: delta_e(c, tuple(LEVELS[x] for x in f)))
    return tuple(LEVELS[x] for x in best)


def snes(c):
    """A colour (r, g, b) on the SNES's colours, rare Petixel colours first snapped to the palette."""
    c = tuple(c[:3])
    if c in _cache:
        return _cache[c]
    if all(v in SNES_VALUES for v in c) and c not in _RARE_RGB and c not in _PAL_RGB:
        out = c                                              # already an SNES colour (or converted)
    else:
        src = c
        if hexs(c) in RARE:
            p = min(PALETTE, key=lambda h: delta_e(c, rgb(h)))
            if delta_e(c, rgb(p)) <= NEAR:
                src = rgb(p)
        out = to_snes_only(src)
    _cache[c] = out
    return out


_RARE_RGB = {rgb(h) for h in RARE}
_PAL_RGB = {rgb(h) for h in PALETTE}


def snes_hex(h):
    return hexs(snes(rgb(h)))


def convert_png(path):
    from PIL import Image
    im = Image.open(path)
    mode = im.mode
    im = im.convert('RGBA')
    cols = im.getcolors(1 << 24) or []
    table = {}
    for n, (r, g, b, a) in cols:
        if a and (r, g, b) not in table:
            s = snes((r, g, b))
            if s != (r, g, b):
                table[(r, g, b)] = s
    if not table:
        return 0
    px = im.load()
    for y in range(im.height):
        for x in range(im.width):
            p = px[x, y]
            if p[3]:
                t = table.get(p[:3])
                if t:
                    px[x, y] = t + (p[3],)
    import io
    buf = io.BytesIO()
    im.save(buf, 'PNG')
    with open(path, 'wb') as f:          # (some shared folders refuse PIL's own "w+b")
        f.write(buf.getvalue())
    return len(table)


def main(argv):
    if not argv or argv[0] == 'table':
        for h in PALETTE + RARE:
            print(h, '->', snes_hex(h))
        return
    if argv[0] == 'gpl':
        print('GIMP Palette\nName: Plenty Heaps (SNES)\nColumns: 8\n#')
        for h in PALETTE:
            r, g, b = snes(rgb(h))
            print('%3d %3d %3d\t%s' % (r, g, b, hexs((r, g, b))))
        return
    if argv[0] == 'convert':
        n = 0
        for target in argv[1:]:
            paths = [target] if target.lower().endswith('.png') else \
                [os.path.join(d, f) for d, _, fs in os.walk(target) for f in fs if f.lower().endswith('.png')]
            for p in sorted(paths):
                if convert_png(p):
                    n += 1
        print('changed', n, 'pictures')


if __name__ == '__main__':
    main(sys.argv[1:])
