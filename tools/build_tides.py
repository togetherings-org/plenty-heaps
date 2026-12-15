#!/usr/bin/env python3
"""
build_tides.py
==============
Makes the pictures of the shore at each depth (art-src/made/tides.png) from the Petixel packs, and
adds them to the tile list (maps-src/tiles.json) as "block" autotiles. Run it once, then open the
map maker and save so it draws them into assets/tiles.png:

    python tools/build_tides.py

The shore has six looks, by how far a square is from the water's edge (src/core/mapView.js):

    dry sand      the map's own sand, as painted
    wet sand      the swash zone: the waves wash up it (the foam's peach dither, no swirls)
    shallows      ankle deep: covers a character's feet
    wading        waist deep: covers their legs
    swimming      neck deep: only their head shows
    open sea      too deep: nobody goes in

Three styles: "blue" (the Atolls and Greek Isles water: pale, light, blue, dark), "green" (a
lagoon: the Provence pack's wavy green, then the same blues) and "mud" (a mangrove creek or river
mouth: the green water, on mud instead of sand). The mud style's dry mud is the tile "mud" (the
last row of tides.png); the tide reaches tiles called mud... as it does sand... (map_maker.tide_meta).

Each look is a "block" autotile, in the packs' own style: a 3x3 block of edges and outer corners
(its middle tile is the inside) and, beside it, a 2x2 block of inner corners. Its edges are drawn
against the shallower look next to it. In tides.png each block takes 5 x 3 tiles; the blue looks
are rows 0-14, the green ones rows 15-29, the mud ones rows 30-44, and row 45 holds the dry mud.

The packs' licence: the result stays in art-src/made/ (not shared); only the game's own
assets/tiles.png is built from it.
"""
import json
import os

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = os.path.join(ROOT, "art-src")
OUT = os.path.join(ART, "made", "tides.png")
TILES_JSON = os.path.join(ROOT, "maps-src", "tiles.json")
T = 16
LOOKS = ["wet", "shallows", "wading", "swimming", "open"]
STYLES = ["blue", "green", "mud"]
MUD, MUD_LIGHT, MUD_DARK = "#8c7b73", "#ceb5a5", "#5a3939"


def hexc(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


CREAM, PEACH, YELLOW = hexc("#f7f7de"), hexc("#e7a584"), hexc("#ffe784")
LIGHTER = {"#215a63": "#186ba5", "#186ba5": "#4aa5ce", "#4aa5ce": "#adceff", "#42a584": "#94d69c"}
DARKER = {"#adceff": "#4aa5ce", "#4aa5ce": "#186ba5", "#186ba5": "#215a63", "#94d69c": "#42a584"}


def find(name):
    """A picture in art-src/, by its file name (the packs' folders can be arranged any way)."""
    for d, _, files in os.walk(ART):
        if name in files:
            return os.path.join(d, name)
    raise SystemExit("Can't find %s in art-src/ (the Petixel packs are needed)." % name)


def img(name):
    return np.array(Image.open(find(name)).convert("RGB"))


def cut(a, c, r, w=1, h=1):
    return a[r * T:(r + h) * T, c * T:(c + w) * T].copy()


def recolor(t, mapping):
    out = t.copy()
    for a, b in mapping.items():
        out[np.all(t == hexc(a), axis=2)] = hexc(b)
    return out


def wet_tile(sand):
    """Wet sand: the swirls gone, and a fine dither of the foam's peach."""
    t = sand.copy()
    yy, xx = np.mgrid[0:T, 0:T]
    t[np.all(t == CREAM, axis=2)] = YELLOW
    t[((xx + 2 * yy) % 4 == 0) & np.all(t == YELLOW, axis=2)] = PEACH
    return t


def sand_to(arr, texture):
    """A shoreline block's plain sand -> another texture (wet sand)."""
    out = arr.copy()
    h, w = arr.shape[:2]
    tex = np.tile(texture, (h // T, w // T, 1))
    m = np.all(arr == YELLOW, axis=2)
    out[m] = tex[m]
    return out


def mud_tiles(sand):
    """Dry and wet mud: the sand's waves recoloured (grey mud with pale cracks; wet: dark lines and a dark dither)."""
    dry = recolor(sand, {"#ffe784": MUD, "#f7f7de": MUD_LIGHT})
    wet = recolor(sand, {"#ffe784": MUD, "#f7f7de": MUD_DARK})
    yy, xx = np.mgrid[0:T, 0:T]
    wet[((xx + 2 * yy) % 4 == 0) & np.all(wet == hexc(MUD), axis=2)] = hexc(MUD_DARK)   # darker, like wet sand's dither
    return dry, wet


def dry_to_wet(shape, dry, wet, rim=None):
    """The edge between dry and wet sand, cut to the shape of a pack's shoreline block: its sand side
    dry, its water side wet, with a line of peach (like a tide mark) where they meet."""
    h, w = shape.shape[:2]
    outside = np.all(shape == YELLOW, axis=2) | np.all(shape == CREAM, axis=2)
    out = np.where(outside[..., None], np.tile(dry, (h // T, w // T, 1)), np.tile(wet, (h // T, w // T, 1)))
    rim_color = rim
    inside = ~outside
    rim = inside & (np.roll(outside, 1, 0) | np.roll(outside, -1, 0) | np.roll(outside, 1, 1) | np.roll(outside, -1, 1))
    out[rim] = PEACH if rim_color is None else rim_color
    return out


class Block:
    """A look: its 3x3 block (edges, outer corners, and the inside in the middle) and 2x2 inner corners."""

    def __init__(self, block, inner):
        self.block, self.inner = block, inner

    def map(self, fn):
        return Block(fn(self.block), fn(self.inner))

    def inside(self, tile):
        b = self.block.copy()
        b[T:2 * T, T:2 * T] = tile
        return Block(b, self.inner)

    def sheet(self):
        out = np.zeros((3 * T, 5 * T, 3), np.uint8)
        out[:, :3 * T] = self.block
        out[:2 * T, 3 * T:] = self.inner
        return out


def sand_tile():
    """The map's own sand (the tile list's "sand")."""
    cat = json.load(open(TILES_JSON, encoding="utf-8"))
    e = next(t for t in cat["tiles"] if t["name"] == "sand")
    a = np.array(Image.open(os.path.join(ART, e["src"])).convert("RGB"))
    return cut(a, int(e["x"]), int(e["y"]))


def looks(style):
    at = img("Atolls_B.png")
    sand = sand_tile()
    wet = wet_tile(sand)
    rim = None
    if style == "mud":
        sand, wet = mud_tiles(sand)                                  # the shore is mud, not sand
        rim = hexc(MUD_DARK)
    shore = Block(cut(at, 2, 0, 3, 3), cut(at, 0, 1, 2, 2))          # sand, foam rim, light water
    deep = Block(cut(at, 0, 3, 3, 3), cut(at, 3, 3, 2, 2))           # light water, green ring, blue
    wavy = cut(at, 3, 1)                                             # light blue with darker waves
    if style in ("green", "mud"):
        pv = img("Petixel Tileset - Provence_B.png")
        pshore = Block(cut(pv, 11, 8, 3, 3), cut(pv, 14, 8, 2, 2))   # sand, foam rim, wavy green
        if style == "mud":                                           # no foam on mud: a pale water line
            pshore = pshore.map(lambda b: recolor(b, {"#f7f7de": MUD_LIGHT}))
        shallows = pshore.map(lambda b: sand_to(b, wet)).inside(cut(pv, 12, 9))
        wading = deep.map(lambda b: recolor(b, {"#4aa5ce": "#94d69c", "#186ba5": "#4aa5ce", "#215a63": "#186ba5"})).inside(wavy)
        edge_shape = pshore.block, pshore.inner
    else:
        shallows = shore.map(lambda b: sand_to(recolor(b, LIGHTER), wet)).inside(recolor(wavy, LIGHTER))
        wading = deep.map(lambda b: recolor(b, LIGHTER)).inside(wavy)
        edge_shape = shore.block, shore.inner
    swimming = deep.inside(recolor(wavy, DARKER))
    open_sea = deep.map(lambda b: recolor(b, DARKER)).inside(np.full((T, T, 3), hexc("#215a63"), np.uint8))
    wet_block = Block(dry_to_wet(edge_shape[0], sand, wet, rim), dry_to_wet(edge_shape[1], sand, wet, rim)).inside(wet)
    return [wet_block, shallows, wading, swimming, open_sea]


MUD_ROW = len(STYLES) * len(LOOKS) * 3      # the dry mud tile's row


def build():
    sheet = np.zeros(((MUD_ROW + 1) * T, 5 * T, 3), np.uint8)
    for si, style in enumerate(STYLES):
        for li, b in enumerate(looks(style)):
            r = (si * len(LOOKS) + li) * 3 * T
            sheet[r:r + 3 * T] = b.sheet()
    sheet[MUD_ROW * T:(MUD_ROW + 1) * T, 0:T] = mud_tiles(sand_tile())[0]
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    Image.fromarray(sheet).save(OUT)
    return OUT


def entries():
    """The tile list's entries for the looks: tide_<style>_<look>."""
    out = []
    for si, style in enumerate(STYLES):
        for li, look in enumerate(LOOKS):
            out.append({
                "name": "tide_%s_%s" % (style, look), "cat": "water",
                "autotile": {"kind": "block", "src": "made/tides.png", "x": 0, "y": (si * len(LOOKS) + li) * 3,
                             "joins": ["tide_%s_%s" % (style, deeper) for deeper in LOOKS[li + 1:]],
                             "depth": li},
                "solid": look == "open"})
    out.append({"name": "mud", "cat": "ground", "src": "made/tides.png", "x": 0, "y": MUD_ROW})
    return out


def add_to_tile_list():
    with open(TILES_JSON, encoding="utf-8") as f:
        cat = json.load(f)
    names = {t["name"]: i for i, t in enumerate(cat["tiles"])}
    for e in entries():
        if e["name"] in names:
            cat["tiles"][names[e["name"]]] = e      # kept in its place: maps use its number
        else:
            cat["tiles"].append(e)
    import sys
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import map_maker
    map_maker.write_catalog(cat)


if __name__ == "__main__":
    print("Wrote", build())
    add_to_tile_list()
    print("Added the shore's looks to the tile list. Open the map maker and save to draw them into the game's tiles.")
