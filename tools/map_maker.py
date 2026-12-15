#!/usr/bin/env python3
"""
The map maker: edit Plenty Heaps' maps and tiles in your browser, on your own computer.

    python tools/map_maker.py            open the map maker (http://127.0.0.1:8300/)
    python tools/map_maker.py --build    rebuild src/data/maps.js and the tile lists from maps-src/ (and check)
    python tools/map_maker.py --check    only check the maps (the game's tests run this)

Needs Python 3.8 or later and nothing else. Run it from anywhere; it works on the folder it's in.

How the maps and tiles are kept:
  maps-src/<key>.tmj        one file per map, in Tiled's format (Tiled can still open them).
                            The map's properties: id (0-63, permanent: saves use it), outdoor, and for
                            coasts tideDelay (minutes), tideSize (1 = full), tideStyle (blue, green), tideShore (waves, foam) and tideStep
                            (squares the sea floods a level).
  maps-src/tiles.json       THE TILE LIST: every tile the maps can use, where its picture comes from in
                            art-src/ (a sheet, a column and a row), whether it's solid, its recolouring,
                            animation frames, autotiles, the seasons' swap rules, animated objects and the
                            shore foam. Its order is the tile numbers the maps use.
                            Also THE PROP LIST ("props"): things that stand on the ground (a hut, a
                            tree, a fence), each made of tiles by name, with the squares it blocks and
                            its base line (where it meets the ground: what's lower on screen is in front).
  maps-src/tileset.json     made from tiles.json: the layout of the game's tile image (don't edit).
  src/data/tiles.js         made from tiles.json: what the game needs to know about tiles (don't edit).
  src/data/maps.js          what the game loads: every map and the list of areas (don't edit).
  assets/tiles.png, assets/objects.png
                            the game's tile and animated-object images. The map maker's page draws them
                            from the pictures in art-src/ when the tile list changes, so only someone with
                            the art packs on their computer can add or change tiles. Everyone can paint.

A map has three painted (grid) layers: ground, details (always under the player) and overhead
(always over); props, placed in half squares on the "props" object layer and drawn with the player
and villagers by their base lines; objects (spawns, warps...); and the collision, edges and tide
layers, which aren't drawn.

Tile numbers in maps are Tiled "gids": tile number + 1, 0 for none, plus Tiled's flip flags in the top
three bits (flipped left-right, up-down, and across the diagonal, which together rotate a tile).

Standard library only.
"""
import argparse
import base64
import copy
import hashlib
import json
import urllib.parse
import os
import re
import sys
import threading
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAPS = os.path.join(ROOT, "maps-src")
ART = os.path.join(ROOT, "art-src")
EDITOR = os.path.join(ROOT, "tools", "map-maker")
OUT = os.path.join(ROOT, "src", "data", "maps.js")
TILES_JS = os.path.join(ROOT, "src", "data", "tiles.js")
CATALOG = os.path.join(MAPS, "tiles.json")
TILESET = os.path.join(MAPS, "tileset.json")
STAMPS = os.path.join(MAPS, "stamps.json")   # old: turned into props (see migrate_stamps)
TILES_PNG = os.path.join(ROOT, "assets", "tiles.png")
OBJECTS_PNG = os.path.join(ROOT, "assets", "objects.png")

T = 16
COLS = 16                 # tiles across in assets/tiles.png
OBJECTS_WIDTH = 512       # pixels across in assets/objects.png
MAX_ID = 63               # 6 bits in the save (src/core/saveCodec.js)
MAX_SIZE = 255            # the save keeps the player's square in 8 bits each way
BUSY = 250                # objects in one map before the map maker warns
KEY_RE = re.compile(r"^[a-z][a-z0-9_]{0,31}$")
# A map's name: village, or village@4 for the village's version from chapter 4 on
MAP_KEY_RE = re.compile(r"^[a-z][a-z0-9_]{0,31}(@[2-9])?$")
MAX_FIELDS = 8            # farm fields the save has room for (src/core/saveCodec.js LIMITS.fields)
MAX_FIELD_SQUARES = 1500  # squares of all the fields together that fit in a save (tests/run-tests.js worst case)
CHAPTERS = 8              # the chapters of the player's life: keep the same as src/data/chapters.js
CHAPTER_RE = re.compile(r"^\s*(\d+\+?|\d+-\d+)(\s*,\s*(\d+\+?|\d+-\d+))*\s*$")


def base_key(key):
    """The area a map is for: village@4 -> village."""
    return key.split("@")[0]


def version_of(key):
    """The chapter a map version starts in (village@4 -> 4; village -> 1)."""
    return int(key.split("@")[1]) if "@" in key else 1


def chapter_spec_ok(spec):
    """3, 3+, 2-4, or several of them with commas, all within the chapters there are."""
    if not CHAPTER_RE.match(str(spec)):
        return False
    nums = [int(n) for n in re.findall(r"\d+", str(spec))]
    return all(1 <= n <= CHAPTERS for n in nums)
NAME_RE = re.compile(r"^[a-z0-9_]{1,40}$")
TILE_LAYERS = ("ground", "details", "overhead")   # the painted layers, drawn in this order
# Older maps' layers: what they are now (decor2 and above2 are merged in where there's room)
OLD_LAYERS = {"decor": "details", "decor2": "details", "above": "overhead", "above2": "overhead"}
PROP_KINDS = ("stand", "flat", "over")   # sorted with the player / always under / always over
HALF = 8                  # half a square, in pixels: props and objects snap to it
OBJECT_TYPES = ("spawn", "warp", "room", "farmland", "ship", "bed", "sign", "npc", "critter", "anim", "sandbar")
HOME = ("house", "bed_spawn")   # where a new game starts (FS.Areas.HOME in src/data/areas.js)
SEASONS = ("firstrain", "bigrain", "harmattan", "warm")
TIDE_LEVELS = 5
FLIPS = 0xE0000000        # Tiled's flip flags
GID_MASK = 0x1FFFFFFF
SHORE_SIDES = ("north", "south", "east", "west")
CODE_TILES = ("empty", "heap", "heap_wet", "heap_left", "heap_mid", "heap_right", "heap_wet_left", "heap_wet_mid",
              "heap_wet_right", "crop_withered", "void", "floor", "wall_in", "grass")
ROW_PIECES = ("left", "mid", "right")
# The palette's sections (each tile's "cat"; the map maker can change them). Only for the palette.
DEFAULT_CATEGORIES = ("ground", "paths", "farm", "crops", "water", "plants", "buildings", "objects", "interior",
                      "seasons", "other")


def gid_index(g):
    """Tile number for a gid (flip flags removed), or -1 for an empty square."""
    g = (g or 0) & GID_MASK
    return g - 1 if g else -1


# ------------------------------------------------------------------ files

def read_json(path, default=None):
    if not os.path.exists(path):
        return default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def write_text(path, text):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.replace(tmp, path)


def write_json(path, data, indent=1):
    write_text(path, json.dumps(data, indent=indent, ensure_ascii=False) + "\n")


def write_catalog(cat):
    """tiles.json with one tile (or object) per line, so changes are easy to read in a pull request."""
    def lines(items):
        return ",\n".join("  " + json.dumps(i, ensure_ascii=False, sort_keys=True) for i in items)
    text = ('{\n "categories": %s,\n "tiles": [\n%s\n ],\n "props": [\n%s\n ],\n "recolors": %s,\n "seasons": %s,\n "objects": [\n%s\n ],\n "shore": %s\n}\n' % (
        json.dumps(cat.get("categories") or list(DEFAULT_CATEGORIES)),
        lines(cat.get("tiles", [])), lines(cat.get("props", [])), json.dumps(cat.get("recolors", {}), sort_keys=True),
        json.dumps(cat.get("seasons", {}), sort_keys=True), lines(cat.get("objects", [])),
        json.dumps(cat.get("shore", {}), sort_keys=True)))
    write_text(CATALOG, text)
    # Stamps (from before props) are in the prop list now
    if cat.get("props") and os.path.exists(STAMPS):
        try:
            os.remove(STAMPS)
        except OSError:
            pass


def load_catalog():
    cat = read_json(CATALOG)
    if not cat:
        sys.exit("maps-src/tiles.json is missing.")
    migrate_stamps(cat)       # stamps from before props become props (stamps.json goes when the list is saved)
    cat.setdefault("props", [])
    return cat


def resolve_props(cat, names):
    """The prop list for the game: tile names become tile numbers (-1: no tile there)."""
    out = {}
    for p in cat.get("props", []):
        out[p["name"]] = {"w": p["w"], "h": p["h"], "base": p.get("base", p["h"] * T), "kind": p.get("kind", "stand"),
                          "solid": p.get("solid", []),
                          "layers": [[names.get(n, -1) if n else -1 for n in lay] for lay in p.get("layers", [])]}
    return out


def load_maps():
    maps = {}
    for name in sorted(os.listdir(MAPS)):
        if name.endswith(".tmj"):
            maps[name[:-4]] = read_json(os.path.join(MAPS, name))
    return maps


def art_sources():
    """Every PNG in art-src/, as paths relative to it (empty without the art packs)."""
    out = []
    for base, dirs, files in os.walk(ART):
        dirs.sort()
        for f in sorted(files):
            if f.lower().endswith(".png"):
                out.append(os.path.relpath(os.path.join(base, f), ART).replace(os.sep, "/"))
    return out


# --------------------------------------------------------------- the tile plan
#
# The plan is the layout of assets/tiles.png and assets/objects.png: what picture goes in every slot.
# It's worked out here (so --check can tell the lists are up to date without the art), and the map
# maker's page draws the pictures from it (tools/map-maker/atlas.js).

def autotile_quarters(mask):
    """
    Where the four 8x8 quarters of an autotile piece come from, for the neighbours in `mask`
    (bits: 1 N, 2 NE, 4 E, 8 SE, 16 S, 32 SW, 64 W, 128 NW; a bit is set when that neighbour is the
    same kind of tile). Quarters are counted in the autotile's 2 x 3-tile block (4 x 6 quarters),
    laid out as RPG Maker does: the top-right tile holds the inside corners, the 2 x 2 tiles below
    hold the outside corners, the edges and the middle.
    Returns [[qx, qy], ...] for the top-left, top-right, bottom-left and bottom-right quarters.
    """
    def on(bit):
        return bool(mask & bit)
    out = []
    for hy in (0, 1):
        for hx in (0, 1):
            v = on(16) if hy else on(1)
            h = on(4) if hx else on(64)
            d = on({(0, 0): 128, (1, 0): 2, (0, 1): 32, (1, 1): 8}[(hx, hy)])
            if not v and not h:
                q = (3 if hx else 0, 2 + (3 if hy else 0))
            elif v and not h:
                q = (3 if hx else 0, 2 + (1 if hy else 2))
            elif h and not v:
                q = (1 if hx else 2, 2 + (3 if hy else 0))
            elif not d:
                q = (2 + hx, hy)
            else:
                q = (1 if hx else 2, 2 + (1 if hy else 2))
            out.append(list(q))
    return out


def autotile_pieces():
    """The distinct pieces (47), and for each of the 256 neighbour masks which piece it uses."""
    keys, table = [], []
    for mask in range(256):
        k = json.dumps(autotile_quarters(mask))
        if k not in keys:
            keys.append(k)
        table.append(keys.index(k))
    return [json.loads(k) for k in keys], table


def block_piece(mask):
    """
    A "block" autotile (the Petixel packs' own style: a 3x3 block of edges and outer corners, and a 2x2
    block of inner corners beside it) piece for the neighbours in `mask` (as autotile_quarters). Pieces
    0-8 are the 3x3 block row by row (4 is the inside), 9-12 the inner corners (the shallower side to
    the north-west, north-east, south-west, south-east). Shapes must be 2 squares wide or more.
    """
    n, e, s, w = not mask & 1, not mask & 4, not mask & 16, not mask & 64
    if n or e or s or w:
        return (0 if n else (2 if s else 1)) * 3 + (0 if w else (2 if e else 1))
    for bit, piece in ((128, 9), (2, 10), (32, 11), (8, 12)):
        if not mask & bit:
            return piece
    return 4


def block_source(a, piece):
    """Where a block autotile's piece is drawn from: [col, row] in its picture."""
    x, y = int(a["x"]), int(a["y"])
    if piece < 9:
        return x + piece % 3, y + piece // 3
    return x + 3 + (piece - 9) % 2, y + (piece - 9) // 2


TIDE_LOOKS = ("wet", "shallows", "wading", "swimming", "open")
TIDE_STYLES = ("blue", "green", "mud")


def tide_meta(tiles, names):
    """What the tide needs to know (src/core/mapView.js): the painted sea (water tiles), sand (where the
    tide reaches, and wet sand shows), and each style's looks (tools/build_tides.py), shallowest first."""
    looks = {}
    for st in TIDE_STYLES:
        ks = ["tide_%s_%s" % (st, k) for k in TIDE_LOOKS]
        if all(k in names for k in ks):
            looks[st] = [names[k] for k in ks]
    look_set = {i for v in looks.values() for i in v}
    return {
        "sea": [i for i, e in enumerate(tiles) if e.get("cat") == "water" and i not in look_set],
        "sand": [i for i, e in enumerate(tiles) if e.get("name", "").startswith(("sand", "mud")) and not e.get("autotile")],
        "looks": looks, "band": 3,
    }


def tile_source(cat, e):
    """The drawing of a plain tile entry: {src, x, y[, recolor]} or {} for a blank tile."""
    if not e or "src" not in e:
        return {}
    d = {"src": e["src"], "x": int(e["x"]), "y": int(e["y"])}
    if e.get("recolor"):
        d["recolor"] = cat.get("recolors", {}).get(e["recolor"], [])
    return d


def plan(cat):
    """
    The layout of the game's tile image and object image, and the tile facts the game needs.
    Slots 0..len(tiles)-1 are the tile list's own tiles (the numbers maps use). After them come
    autotile pieces and the extra frames of animations, in a fixed order.
    """
    tiles = cat.get("tiles", [])
    names = {e["name"]: i for i, e in enumerate(tiles)}
    slots, solid, anims, autos = [], set(), {}, {}
    pieces, table = autotile_pieces()
    isolated = table[0]

    def auto_slot(a, piece, frame):
        under = tile_source(cat, tiles[names[a["under"]]]) if a.get("under") in names else {}
        return {"auto": {"src": a["src"], "x": int(a["x"]), "y": int(a["y"]), "step": int(a.get("step", 2))},
                "quarters": pieces[piece], "frame": frame, "under": under}

    def block_slot(a, piece):
        x, y = block_source(a, piece)
        return {"src": a["src"], "x": x, "y": y}

    for i, e in enumerate(tiles):
        if "autotile" in e and e["autotile"].get("kind") == "block":
            slots.append(block_slot(e["autotile"], 4))
        elif "autotile" in e:
            slots.append(auto_slot(e["autotile"], isolated, 0))
        elif e.get("frames"):
            slots.append(tile_source(cat, e["frames"][0]))
        else:
            slots.append(tile_source(cat, e))
        if e.get("solid"):
            solid.add(i)
    for i, e in enumerate(tiles):
        if "autotile" not in e:
            continue
        a = e["autotile"]
        first = len(slots)
        if a.get("kind") == "block":
            for p in range(13):
                slots.append(block_slot(a, p))
                if e.get("solid"):
                    solid.add(first + p)
            autos[e["name"]] = {"base": i, "table": [first + block_piece(m) for m in range(256)]}
        else:
            for p in range(len(pieces)):
                slots.append(auto_slot(a, p, 0))
                if e.get("solid"):
                    solid.add(first + p)
            autos[e["name"]] = {"base": i, "table": [first + p for p in table]}
        # Autotiles it joins as if they were the same (the shore's deeper looks draw their own edges)
        if a.get("joins"):
            autos[e["name"]]["joins"] = [j for j in a["joins"] if j in names]
        if a.get("depth") is not None:
            autos[e["name"]]["depth"] = int(a["depth"])
        if e.get("cat") == "water" and a.get("depth") != 0:
            autos[e["name"]]["water"] = True
    for i, e in enumerate(tiles):
        if e.get("frames") and len(e["frames"]) > 1:
            frames = [i]
            for f in e["frames"][1:]:
                frames.append(len(slots))
                slots.append(tile_source(cat, f))
            anims[i] = {"frames": frames, "ms": int(e.get("ms", 250))}
    for i, e in enumerate(tiles):
        a = e.get("autotile")
        if not a or int(a.get("frames", 1)) < 2:
            continue
        base_slots = [i] + sorted(set(autos[e["name"]]["table"]))
        for s in base_slots:
            frames = [s]
            for f in range(1, int(a["frames"])):
                frames.append(len(slots))
                d = copy.deepcopy(slots[s])
                d["frame"] = f
                slots.append(d)
            anims[s] = {"frames": frames, "ms": int(a.get("ms", 300))}

    # Animated objects: frames packed in rows into assets/objects.png
    objects, oslots, x, y, row_h = {}, [], 0, 0, 0
    for o in cat.get("objects", []):
        w, h = int(o["w"]), int(o["h"])
        rects = []
        for c, r in o.get("frames", [[0, 0]]):
            if x + w > OBJECTS_WIDTH:
                x, y, row_h = 0, y + row_h, 0
            oslots.append({"src": o["src"], "sx": int(o["x"]) + c * w, "sy": int(o["y"]) + r * h, "w": w, "h": h,
                           "dx": x, "dy": y})
            rects.append([x, y, w, h])
            x += w
            row_h = max(row_h, h)
        objects[o["name"]] = {"frames": rects, "ms": int(o.get("ms", 200))}
    objects_height = y + row_h

    # Rows: a tile painted (or tilled) next to others of its group joins them in a row,
    # drawn with its left end, middle and right end pieces (heaps: wet and dry join one row)
    row_tiles = {}
    for i, e in enumerate(tiles):
        r = e.get("row")
        if r and all(r.get(k) in names for k in ROW_PIECES):
            row_tiles[str(i)] = {"group": r.get("group") or e["name"], "left": names[r["left"]], "mid": names[r["mid"]],
                            "right": names[r["right"]]}

    swaps = {}
    for season, rules in cat.get("seasons", {}).items():
        swaps[season] = {}
        for a, b in sorted(rules.items()):
            if a in names and b in names:
                swaps[season][names[a]] = names[b]
    rows = max(1, (len(slots) + COLS - 1) // COLS)
    layout = {"slots": slots, "objects": oslots}
    digest = hashlib.sha1(json.dumps(layout, sort_keys=True).encode("utf-8")).hexdigest()[:16]
    meta = {
        "columns": COLS, "count": len(slots), "tileCount": len(tiles), "width": COLS * T, "height": rows * T,
        "names": names, "collides": sorted(solid), "anims": {str(k): v for k, v in sorted(anims.items())},
        "autotiles": autos, "rows": row_tiles, "swaps": {k: {str(a): b for a, b in v.items()} for k, v in swaps.items()},
        "objects": objects, "objectsWidth": OBJECTS_WIDTH, "objectsHeight": max(1, objects_height),
        "shore": {k: v for k, v in cat.get("shore", {}).items() if v in objects},
        "props": resolve_props(cat, names), "planHash": digest, "tide": tide_meta(tiles, names),
    }
    return {"slots": slots, "objects": oslots, "meta": meta}


def catalog_problems(cat):
    """Mistakes in the tile list that would break the game or the build."""
    out = []
    tiles = cat.get("tiles", [])
    seen = set()
    for i, e in enumerate(tiles):
        n = e.get("name", "")
        if not NAME_RE.match(n):
            out.append("Tile %d has a name that isn't lowercase letters, digits and _ (%r)." % (i, n))
        if n in seen:
            out.append("Two tiles are called %s." % n)
        seen.add(n)
        for d in [e] + list(e.get("frames") or []):
            if "src" in d and d.get("recolor") and d["recolor"] not in cat.get("recolors", {}):
                out.append("The tile %s uses the recolouring %s, which isn't in the list." % (n, d["recolor"]))
        r = e.get("row")
        if r is not None:
            for k in ROW_PIECES:
                if r.get(k) not in [t.get("name") for t in tiles]:
                    out.append("The row %s has a %s piece (%s) that isn't a tile." % (n, k, r.get(k)))
            if "autotile" in e:
                out.append("The tile %s can't be both a row and an autotile." % n)
        a = e.get("autotile")
        if a and a.get("under") and a["under"] not in seen and a["under"] not in [t.get("name") for t in tiles]:
            out.append("The autotile %s is drawn over %s, which isn't a tile." % (n, a["under"]))
    for name in CODE_TILES:
        if name not in seen:
            out.append("The game's code needs a tile called %s." % name)
    for season, rules in cat.get("seasons", {}).items():
        if season not in SEASONS:
            out.append("The season %s isn't one of the game's (%s)." % (season, ", ".join(SEASONS)))
        for a, b in rules.items():
            if a not in seen or b not in seen:
                out.append("A %s rule changes %s to %s, but both must be tiles." % (season, a, b))
    pseen = set()
    for p in cat.get("props", []):
        n = p.get("name", "")
        if not NAME_RE.match(n):
            out.append("A prop has a name that isn't lowercase letters, digits and _ (%r)." % n)
        if n in pseen:
            out.append("Two props are called %s." % n)
        pseen.add(n)
        w, h = p.get("w", 0), p.get("h", 0)
        if not (isinstance(w, int) and isinstance(h, int) and 1 <= w <= 32 and 1 <= h <= 32):
            out.append("The prop %s must be 1 to 32 squares each way." % n)
            continue
        for lay in p.get("layers", []):
            if len(lay) != w * h:
                out.append("The prop %s has a layer of the wrong size." % n)
            for t in lay:
                if t and t not in seen:
                    out.append("The prop %s uses %s, which isn't a tile." % (n, t))
                    break
        for c in p.get("solid", []):
            if not (isinstance(c, list) and len(c) == 2 and 0 <= c[0] < w and 0 <= c[1] < h):
                out.append("The prop %s has a solid square outside it (%r)." % (n, c))
        if p.get("kind", "stand") not in PROP_KINDS:
            out.append("The prop %s is a %s, which isn't one of %s." % (n, p.get("kind"), ", ".join(PROP_KINDS)))
        if not (isinstance(p.get("base", h * T), int) and 0 <= p.get("base", h * T) <= h * T):
            out.append("The prop %s has its base line outside it." % n)
    onames = [o.get("name") for o in cat.get("objects", [])]
    for side, o in cat.get("shore", {}).items():
        if side not in SHORE_SIDES or (o and o not in onames):
            out.append("The shore foam for %s uses %s, which isn't an animated object." % (side, o))
    return out


def tiles_js(meta):
    keep = {k: meta.get(k, {}) for k in ("names", "collides", "anims", "autotiles", "rows", "swaps", "objects", "shore", "props", "tide")}
    return ("// GENERATED by tools/map_maker.py from maps-src/tiles.json - don't edit it by hand:\n"
            "// open the map maker (python tools/map_maker.py) or edit tiles.json, then save.\n"
            "(function (FS) {\n  'use strict';\n  const data = " + json.dumps(keep, separators=(",", ":"), sort_keys=True) + ";\n"
            "  FS.Tiles = {\n"
            "    FIRST_GID: 1,\n"
            "    COUNT: %d,             // tiles in assets/tiles.png (the list's own, then autotile pieces and frames)\n"
            "    names: data.names,     // tile name -> number (the numbers maps use)\n"
            "    collides: data.collides, anims: data.anims, autotiles: data.autotiles, rows: data.rows,\n"
            "    swaps: data.swaps, objects: data.objects, shore: data.shore,\n"
            "    props: data.props,     // the prop list: name -> {w, h, layers: [[tile or -1]], solid: [[x, y]], base, kind}\n"
            "    tide: data.tide,       // the painted sea, sand and the shore's looks for each style (MapView)\n"
            "    /** A tile's number by name (the code uses names, so the tile list can change). */\n"
            "    idx: function (name) { const i = data.names[name]; FS.assert(i !== undefined, 'no tile called ' + name); return i; },\n"
            "    gid: function (index) { return index + 1; }\n"
            "  };\n})(FarmSim);\n") % meta["count"]


def write_meta(meta):
    """tileset.json and src/data/tiles.js."""
    write_json(TILESET, meta)
    write_text(TILES_JS, tiles_js(meta))


def tile_meta():
    meta = read_json(TILESET)
    if not meta:
        sys.exit("maps-src/tileset.json is missing: run python tools/map_maker.py --build.")
    return meta, list(meta["collides"])




# --------------------------------------------------------------- the maps

def prop(obj, name, default=None):
    for p in obj.get("properties") or []:
        if p.get("name") == name:
            return p.get("value")
    return default


def set_prop(obj, name, value, typ):
    props = [p for p in (obj.get("properties") or []) if p.get("name") != name]
    props.append({"name": name, "type": typ, "value": value})
    obj["properties"] = sorted(props, key=lambda p: p["name"])


def layer(m, name):
    for l in m["layers"]:
        if l.get("name") == name:
            return l
    return None


def objects(m):
    l = layer(m, "objects")
    return l.get("objects", []) if l else []


def obj_type(o):
    return o.get("type") or o.get("class") or ""


def props_of(m):
    """The props placed on a map (its "props" object layer)."""
    l = layer(m, "props")
    return l.get("objects", []) if l and l.get("type") == "objectgroup" else []


def prop_squares(o, d):
    """The squares a placed prop blocks: under the middle of each of its solid squares (it can sit
    on half squares, and be flipped)."""
    if not d:
        return set()
    flip = bool(prop(o, "flip", False))
    out = set()
    for sx, sy in d.get("solid", []):
        if flip:
            sx = d["w"] - 1 - sx
        out.add((int((o["x"] + sx * T + T // 2) // T), int((o["y"] + sy * T + T // 2) // T)))
    return out


def migrate_layers(m):
    """Older maps: decor -> details, above -> overhead (decor2 and above2 merged into them where
    their squares are empty), event layers drawing on them follow, layers aren't shifted any more."""
    for old, new in (("decor", "details"), ("above", "overhead")):
        l = layer(m, old)
        if l and not layer(m, new):
            l["name"] = new
    for old, new in (("decor2", "details"), ("above2", "overhead")):
        l, into = layer(m, old), layer(m, new)
        if not l:
            continue
        if into:
            into["data"] = [a or b for a, b in zip(into["data"], l["data"])]
            m["layers"].remove(l)
        else:
            l["name"] = new
    for l in m["layers"]:
        t = prop(l, "target")
        if t in OLD_LAYERS:
            set_prop(l, "target", OLD_LAYERS[t], "string")


def migrate_stamps(cat):
    """stamps.json (from before props) becomes props in the tile list. Returns True if it did."""
    stamps = read_json(STAMPS, None)
    if not stamps:
        return False
    tiles = cat.get("tiles", [])
    solid = {i for i, e in enumerate(tiles) if e.get("solid")}
    have = {p["name"] for p in cat.get("props", [])}
    changed = False
    for st in stamps:
        w, h, L = st["width"], st["height"], st.get("layers", {})
        name = st["name"]
        if name in have or not NAME_RE.match(name):
            continue          # already made into a prop
        changed = True
        layers, solid_cells = [], set()
        for ln in ("ground", "decor", "decor2", "above", "above2"):
            data = L.get(ln)
            if not data or all(v is None or v < 0 for v in data):
                continue
            names = []
            for i, v in enumerate(data):
                idx = (v & GID_MASK) if v is not None and v >= 0 else -1
                names.append(tiles[idx]["name"] if 0 <= idx < len(tiles) else None)
                if idx in solid:
                    solid_cells.add((i % w, i // w))
            layers.append(names)
        for i, g in enumerate(st.get("collision") or []):
            if g == COLLISION_FIRSTGID:
                solid_cells.add((i % w, i // w))
        base = (max(y for _, y in solid_cells) + 1) * T if solid_cells else h * T
        cat.setdefault("props", []).append({"name": name, "w": w, "h": h, "layers": layers,
                                            "solid": sorted([list(c) for c in solid_cells], key=lambda c: (c[1], c[0])),
                                            "base": base, "kind": "stand", "cat": "buildings"})
        have.add(name)
    return changed


def cond_layers(m):
    """Event layers, shown only sometimes (rain, a season, the tide...): tile layers with a 'when' property."""
    return [l for l in m["layers"] if l.get("type") == "tilelayer" and prop(l, "when") is not None]


def tiles_tileset(meta, solid):
    return {"firstgid": 1, "name": "tiles", "image": "../assets/tiles.png", "imagewidth": meta["width"],
            "imageheight": meta["height"], "tilewidth": T, "tileheight": T, "tilecount": meta["count"],
            "columns": meta["columns"], "margin": 0, "spacing": 0,
            "tiles": [{"id": i, "properties": [{"name": "collides", "type": "bool", "value": True}]} for i in solid]}


def collision_tileset(firstgid):
    return {"firstgid": firstgid, "name": "collision", "image": "../tools/map-maker/collision.png",
            "imagewidth": 32, "imageheight": 16, "tilewidth": T, "tileheight": T, "tilecount": 2, "columns": 2,
            "margin": 0, "spacing": 0}


def heights_tileset(firstgid):
    return {"firstgid": firstgid, "name": "tide", "image": "../tools/map-maker/tide.png",
            "imagewidth": 80, "imageheight": 16, "tilewidth": T, "tileheight": T, "tilecount": TIDE_LEVELS,
            "columns": TIDE_LEVELS, "margin": 0, "spacing": 0}


COLLISION_FIRSTGID = 100001   # fixed, so the tile list can grow without changing these layers
TIDE_FIRSTGID = 100003
EDGES_FIRSTGID = 100008       # the edges layer: 16 tiles, one per mix of a square's top and left edges
EDGE_TILES = 16


def edges_tileset(firstgid=EDGES_FIRSTGID):
    """Each square's top and left edges: tile = top + 4 * left, each 0 none, 1 wall,
    2 one-way down/right (only crossed going down or right), 3 one-way up/left."""
    return {"firstgid": firstgid, "name": "edges", "image": "../tools/map-maker/edges.png",
            "imagewidth": 64, "imageheight": 64, "tilewidth": T, "tileheight": T, "tilecount": EDGE_TILES,
            "columns": 4, "margin": 0, "spacing": 0}


def firstgids(meta=None):
    """gids of the collision layer's two tiles (block, open) and the tide layer's five heights."""
    return COLLISION_FIRSTGID, TIDE_FIRSTGID


LAYER_ORDER = {"ground": 0, "details": 1, "overhead": 2, "tide": 50, "collision": 51, "edges": 52, "props": 53, "objects": 54}


def normalise(key, m, meta, solid):
    """Puts a map in the form the game and Tiled both read, without changing what's on it."""
    m["type"], m["orientation"], m["renderorder"] = "map", "orthogonal", "right-down"
    m["infinite"] = False
    m["tilewidth"] = m["tileheight"] = T
    m.setdefault("version", "1.10")
    m.setdefault("tiledversion", "1.10.2")
    m.setdefault("compressionlevel", -1)
    w, h = m["width"], m["height"]
    migrate_layers(m)
    for name in TILE_LAYERS:
        if not layer(m, name):
            m["layers"].append({"name": name, "type": "tilelayer", "data": [0] * (w * h)})
    for l in m["layers"]:
        l.pop("offsetx", None)
        l.pop("offsety", None)
    if not layer(m, "objects"):
        m["layers"].append({"name": "objects", "type": "objectgroup", "draworder": "topdown", "objects": []})
    if not layer(m, "props"):
        m["layers"].append({"name": "props", "type": "objectgroup", "draworder": "topdown", "objects": []})
    m["layers"].sort(key=lambda l: (LAYER_ORDER.get(l.get("name"), 10), l.get("name")))
    for i, l in enumerate(m["layers"]):
        l["id"] = i + 1
        l.update({"x": 0, "y": 0, "opacity": l.get("opacity", 1), "visible": l.get("visible", True)})
        if l["type"] == "tilelayer":
            l["width"], l["height"] = w, h
            l.pop("encoding", None)
            l.pop("compression", None)
            assert isinstance(l["data"], list) and len(l["data"]) == w * h, "%s: layer %s has the wrong size" % (key, l["name"])
    m["nextlayerid"] = len(m["layers"]) + 1
    objs = objects(m)
    for o in objs:
        o.setdefault("rotation", 0)
        o.setdefault("visible", True)
        o.setdefault("properties", [])
        o.pop("class", None)
    for o in props_of(m):
        o.setdefault("rotation", 0)
        o.setdefault("visible", True)
        o.setdefault("properties", [])
        o["type"] = "prop"
        o.pop("class", None)
    m["nextobjectid"] = max([o.get("id", 0) for o in objs + props_of(m)] + [0]) + 1
    col_first, tide_first = firstgids(meta)
    m["tilesets"] = [tiles_tileset(meta, solid), collision_tileset(col_first)]
    if layer(m, "tide"):
        m["tilesets"].append(heights_tileset(tide_first))
    if layer(m, "edges"):
        m["tilesets"].append(edges_tileset())
    return m


def blocked_squares(m, meta, solid):
    """Every square the player can't stand on (with the map as painted), as a set of (x, y)."""
    w, solid = m["width"], set(solid)
    out = set()
    for name in TILE_LAYERS:
        l = layer(m, name)
        for i, g in enumerate(l["data"] if l else []):
            if gid_index(g) in solid:
                out.add((i % w, i // w))
    # Props that are always there block their solid squares
    for o in props_of(m):
        if prop(o, "chapter", "") or prop(o, "when", ""):
            continue
        out |= prop_squares(o, (meta.get("props") or {}).get(o.get("name")))
    col = layer(m, "collision")
    if col:
        first = firstgids(meta)[0]
        for i, g in enumerate(col["data"]):
            if g == first:
                out.add((i % w, i // w))
            elif g == first + 1:
                out.discard((i % w, i // w))
    return out


NEIGHBOURS8 = [(0, -1), (1, -1), (1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1)]


def chess_distance(w, h, sources, through=None):
    """Chessboard distance from the squares in `sources` (a set of (x, y)), going only through squares
    where through(x, y) (if given). {(x, y): distance}."""
    from collections import deque
    d = {sq: 0 for sq in sources}
    q = deque(sources)
    while q:
        x, y = q.popleft()
        for dx, dy in NEIGHBOURS8:
            n = (x + dx, y + dy)
            if 0 <= n[0] < w and 0 <= n[1] < h and n not in d and (through is None or through(*n)):
                d[n] = d[(x, y)] + 1
                q.append(n)
    return d


def tide_heights(m, meta):
    """
    Each square's tide height (1-5) and the sandbars, as src/core/mapView.js tideHeights works them out:
    ({(x, y): height}, {(x, y): sandbar's level}, painted sea squares).
    """
    w, h = m["width"], m["height"]
    t = meta.get("tide") or {}
    sea_tiles, sand_tiles = set(t.get("sea", [])), set(t.get("sand", []))
    bar = {}
    ground = layer(m, "ground")["data"]
    sea = {(i % w, i // w) for i, g in enumerate(ground) if g and gid_index(g) in sea_tiles}
    sand = {(i % w, i // w) for i, g in enumerate(ground) if g and gid_index(g) in sand_tiles}
    heights = {}
    if prop(m, "tideStyle", ""):
        step = max(1, int(prop(m, "tideStep", 1) or 1))
        d = chess_distance(w, h, sea, lambda x, y: (x, y) in sand)
        for sq, v in d.items():
            if 0 < v <= 4 * step:
                heights[sq] = 1 + -(-v // step)
        for o in objects(m):
            if obj_type(o) != "sandbar":
                continue
            level = max(1, min(4, int(prop(o, "covered", 2) or 2)))
            for y in range(int(o["y"] // T), int(-(-(o["y"] + o["height"]) // T))):
                for x in range(int(o["x"] // T), int(-(-(o["x"] + o["width"]) // T))):
                    if 0 <= x < w and 0 <= y < h:
                        bar[(x, y)] = level
    l = layer(m, "tide")
    if l:
        first = firstgids(meta)[1]
        for i, g in enumerate(l["data"]):
            if first <= g < first + TIDE_LEVELS:
                heights[(i % w, i // w)] = g - first + 1
    return heights, bar, sea


LOOK_SHALLOWS, LOOK_WADING, LOOK_SWIMMING, LOOK_OPEN = 1, 2, 3, 4


def water_looks(m, meta, level):
    """The water at a tide level, as src/core/mapView.js applyTide draws it: {(x, y): look} with look 1
    (shallows), 2 (wading), 3 (swimming: only once the player can swim) or 4 (the open sea)."""
    w, h = m["width"], m["height"]
    heights, bar, sea = tide_heights(m, meta)
    still = prop(m, "tideSize", 1) == 0                  # still water: as painted
    flooded = set() if still else {sq for sq, v in heights.items() if v <= level + 1}
    water = sea | set(bar) | flooded
    if not water:
        return {}
    land = {(x, y) for x in range(w) for y in range(h)} - water
    calm = prop(m, "tideShore", "") == "foam"       # a calm shore: 2 squares of each depth, shallows too
    band = int(prop(m, "tideBand", 2 if calm else (meta.get("tide") or {}).get("band", 3)) or 3)
    shallow = band if calm else 1
    d = chess_distance(w, h, land) if land else {}
    out = {}
    for sq in water:
        dist = d.get(sq, 10 ** 9)
        k = LOOK_SHALLOWS if dist <= shallow else min(LOOK_OPEN, LOOK_WADING + (dist - shallow - 1) // band)
        if calm and sq in flooded and sq not in sea:   # as deep as the tide is over it
            k = LOOK_SHALLOWS if level + 2 - heights[sq] <= 2 else LOOK_WADING
        if sq in bar:
            k = min(k, LOOK_WADING if level < bar[sq] else LOOK_SWIMMING if level < bar[sq] + 2 else LOOK_OPEN)
        out[sq] = k
    return out


def flooded_squares(m, meta):
    """Squares the sea covers at the highest tide."""
    heights, bar, sea = tide_heights(m, meta)
    return set(heights) | sea | set(bar)


def object_squares(o):
    """The squares a spawn puts the player on: under the middle of each of its squares (it can sit
    on half squares: a spawn at 4.5 puts the player on square 5)."""
    w, h = max(1, round(o.get("width", T) / T)), max(1, round(o.get("height", T) / T))
    return [(int((o["x"] + (i + 0.5) * T) // T), int((o["y"] + (j + 0.5) * T) // T)) for j in range(h) for i in range(w)]


def long_side(o):
    """How many squares a warp or spawn is along its longer side."""
    return max(1, round(max(o.get("width", T), o.get("height", T)) / T))


WHEN_RE = re.compile(r"^(rain|dry|night|day|season:[a-z,]+|tide:[0-4](-[0-4])?|chapter:[0-9+,\- ]+)$")


def check(maps, meta, solid, cat=None):
    """Problems that would break the game, as [{"map", "text", "x", "y"}]; warnings start with "Note:"."""
    problems = []

    def problem(key, text, o=None, x=None, y=None):
        if o is not None:
            x, y = int(o["x"] // T), int(o["y"] // T)
        problems.append({"map": key, "text": text, "x": x, "y": y})

    tile_count = meta.get("tileCount", meta["count"])
    object_names = set(meta.get("objects", {}))
    ids = {}
    for key, m in sorted(maps.items()):
        if not MAP_KEY_RE.match(key):
            problem(key, "The map's name must be lowercase letters, digits and _ (starting with a letter), "
                         "and @2 to @%d for a version for a later chapter." % CHAPTERS)
        mid = prop(m, "id")
        if "@" in key:
            # A version of a map for later chapters: it's the same area, so it has no id of its own
            if base_key(key) not in maps:
                problem(key, "This is a version of %s for chapter %d on, but there's no map %s." % (base_key(key), version_of(key), base_key(key)))
            elif version_of(key) > CHAPTERS:
                problem(key, "There are only %d chapters, so this version is never used." % CHAPTERS)
            if mid is not None and mid != prop(maps.get(base_key(key), {}), "id"):
                problem(key, "A version of a map keeps its map's id (or has none).")
        elif not isinstance(mid, int) or not 0 <= mid <= MAX_ID:
            problem(key, "The map needs an id from 0 to %d (Map settings)." % MAX_ID)
        elif mid in ids:
            problem(key, "The id %d is also %s's: every map needs its own." % (mid, ids[mid]))
        else:
            ids[mid] = key
        if not (1 <= m["width"] <= MAX_SIZE and 1 <= m["height"] <= MAX_SIZE):
            problem(key, "Maps can be at most %d x %d squares." % (MAX_SIZE, MAX_SIZE))
        for l in [layer(m, n) for n in TILE_LAYERS] + cond_layers(m):
            if not l:
                continue
            for i, g in enumerate(l["data"]):
                if gid_index(g) >= tile_count:
                    problem(key, "The layer %s uses a tile that isn't in the tile list (%d)." % (l["name"], gid_index(g)),
                            x=i % m["width"], y=i // m["width"])
                    break
        for l in cond_layers(m):
            when = str(prop(l, "when", ""))
            if not all(WHEN_RE.match(p.strip()) and (not p.strip().startswith("chapter:") or chapter_spec_ok(p.strip()[8:]))
                       for p in when.split("&")):
                problem(key, "The layer %s has a condition the game doesn't understand (%s)." % (l["name"], when))
            if prop(l, "target") not in TILE_LAYERS:
                problem(key, "The layer %s must say which layer it draws on (%s)." % (l["name"], ", ".join(TILE_LAYERS)))
        known = meta.get("props") or {}
        for o in props_of(m):
            name = o.get("name")
            if name not in known:
                problem(key, "There's a prop %s, but the prop list has no %s." % (name, name), o)
            if o["x"] % HALF or o["y"] % HALF:
                problem(key, "The prop %s isn't on a half square." % name, o)
            ch = prop(o, "chapter", "")
            if ch not in ("", None) and not chapter_spec_ok(ch):
                problem(key, "The prop %s is there in chapter %s, which isn't like 3, 3+ or 2-4 (chapters 1 to %d)." % (name, ch, CHAPTERS), o)
            when = str(prop(o, "when", "") or "")
            if when and not all(WHEN_RE.match(p.strip()) and (not p.strip().startswith("chapter:") or chapter_spec_ok(p.strip()[8:]))
                                for p in when.split("&")):
                problem(key, "The prop %s is shown when %s, a condition the game doesn't understand." % (name, when), o)
        if len(props_of(m)) > BUSY * 4:
            problem(key, "Note: this map has %d props; very many can slow the game on old tablets." % len(props_of(m)))
        el = layer(m, "edges")
        if el:
            bad = next((i for i, g in enumerate(el["data"]) if g and not EDGES_FIRSTGID <= g < EDGES_FIRSTGID + EDGE_TILES), None)
            if bad is not None:
                problem(key, "The edges layer has something that isn't an edge.", x=bad % m["width"], y=bad // m["width"])
        ts = prop(m, "tideStyle", "")
        if ts and ts not in (meta.get("tide") or {}).get("looks", {}):
            problem(key, "The tide's sea is %s, which isn't one of the tile list's (%s): run tools/build_tides.py." % (
                ts, ", ".join((meta.get("tide") or {}).get("looks", {})) or "none"))
        blocked = blocked_squares(m, meta, solid)
        flooded = set()
        if prop(m, "tideStyle", "") or layer(m, "tide"):
            # The sea is drawn by the tide (shallows, wading, swimming: you can go in); the open sea isn't
            blocked -= tide_heights(m, meta)[2]
            flooded = {}
            for lv in range(TIDE_LEVELS):
                for sq, k in water_looks(m, meta, lv).items():
                    if k >= LOOK_SWIMMING:
                        flooded.setdefault(sq, lv)
        objs = objects(m)
        if len(objs) > BUSY:
            problem(key, "Note: %d objects on one map may be slow on old phones." % len(objs))
        rooms = [o for o in objs if obj_type(o) == "room"]
        for i, a in enumerate(rooms):
            for b in rooms[i + 1:]:
                if a["x"] < b["x"] + b["width"] and b["x"] < a["x"] + a["width"] and \
                        a["y"] < b["y"] + b["height"] and b["y"] < a["y"] + a["height"]:
                    problem(key, "The rooms %s and %s overlap." % (a.get("name"), b.get("name")), a)
        names = {}
        for o in objs:
            t, name = obj_type(o), o.get("name") or ""
            cx, cy = o["x"] + o.get("width", T) / 2, o["y"] + o.get("height", T) / 2
            if t not in OBJECT_TYPES:
                problem(key, "The object %s has no type the game knows (%s)." % (name or "?", t or "none"), o)
            ch = prop(o, "chapter", "")
            if ch not in ("", None) and not chapter_spec_ok(ch):
                problem(key, "The %s %s is there in chapter %s, which isn't like 3, 3+ or 2-4 (chapters 1 to %d)." % (t, name, ch, CHAPTERS), o)
            if not (0 <= cx < m["width"] * T and 0 <= cy < m["height"] * T):
                problem(key, "The object %s is outside the map." % (name or t), o)
            if rooms and t in ("spawn", "warp", "bed", "ship", "sign", "npc", "critter", "anim") and not any(
                    r["x"] <= cx < r["x"] + r["width"] and r["y"] <= cy < r["y"] + r["height"] for r in rooms):
                problem(key, "The %s %s isn't in any room, so it can't be reached." % (t, name), o)
            if t in ("spawn", "warp") and name:
                if (t, name) in names:
                    problem(key, "Two %ss are called %s." % (t, name), o)
                names[(t, name)] = o
            if t == "anim" and prop(o, "sprite") not in object_names:
                problem(key, "The animated object %s shows %s, which isn't in the tile list's objects." % (name, prop(o, "sprite")), o)
            if t == "spawn":
                if not name:
                    problem(key, "A spawn has no name, so no warp can lead to it.", o)
                squares = object_squares(o)
                if any(sq in blocked for sq in squares):
                    problem(key, "The spawn %s is on a square the player can't stand on." % name if len(squares) == 1 else
                            "Part of the spawn %s is on a square the player can't stand on." % name, o)
                elif any(sq in flooded for sq in squares):
                    lv = min(flooded[sq] for sq in squares if sq in flooded)
                    if all(sq in tide_heights(m, meta)[1] for sq in squares):
                        problem(key, "Note: the spawn %s is on a sandbar, too deep to wade from tide level %d (players only "
                                "arrive while it's shallow)." % (name, lv), o)
                    else:
                        problem(key, "The spawn %s is in water too deep to wade from tide level %d." % (name, lv), o)
            if t == "warp":
                target, spawn = prop(o, "target"), prop(o, "spawn")
                if prop(o, "direction", "") not in ("", "any", "up", "down", "left", "right"):
                    problem(key, "The warp %s is taken walking %s, which isn't up, down, left or right." % (name, prop(o, "direction")), o)
                if target and "@" in str(target):
                    problem(key, "The warp %s leads to %s: warps lead to %s, and the game picks its version for the chapter." % (name, target, base_key(target)), o)
                elif target not in maps:
                    problem(key, "The warp %s leads to a map that doesn't exist (%s)." % (name, target), o)
                else:
                    sp = next((s for s in objects(maps[target]) if obj_type(s) == "spawn" and s.get("name") == spawn), None)
                    # ...and every version of that map must have the spawn too
                    for vk in sorted(k for k in maps if "@" in k and base_key(k) == target):
                        if not any(obj_type(s) == "spawn" and s.get("name") == spawn for s in objects(maps[vk])):
                            problem(key, "The warp %s leads to %s's spawn %s, which %s (the version for chapter %d on) doesn't have."
                                    % (name, target, spawn, vk, version_of(vk)), o)
                    if sp is None:
                        problem(key, "The warp %s leads to %s, which has no spawn called %s." % (name, target, spawn), o)
                    elif long_side(o) > 1 and long_side(sp) != long_side(o):
                        problem(key, "Note: the warp %s is %d squares wide but the spawn %s on %s is %d, so players "
                                "leaving side by side arrive bunched together." % (name, long_side(o), spawn, target, long_side(sp)), o)
        lands = [o for o in objs if obj_type(o) == "farmland"]
        if lands and base_key(key) != "farm":
            problem(key, "Farmland only works on the farm (and its versions).", lands[0])
        seen = set()
        for o in lands:
            fid = prop(o, "field", 0)
            if not isinstance(fid, int) or not 0 <= fid < MAX_FIELDS:
                problem(key, "The farmland %s has field number %s: fields are numbered 0 to %d." % (o.get("name"), fid, MAX_FIELDS - 1), o)
            elif fid in seen:
                problem(key, "Two farmland objects here are both field %d: number each field differently." % fid, o)
            seen.add(fid)
            fl = prop(o, "fallow", "")
            if fl not in ("", None) and not chapter_spec_ok(fl):
                problem(key, "The farmland %s is fallow in chapter %s, which isn't like 3, 3+ or 2-4 (chapters 1 to %d)." % (o.get("name"), fl, CHAPTERS), o)
    # The farm's fields: field 0 on the farm itself, numbered without gaps, the same size and place
    # on every version of the farm that has them (each is saved square by square)
    fields = {}
    for key in sorted(k for k in maps if base_key(k) == "farm"):
        for o in objects(maps[key]):
            if obj_type(o) != "farmland" or not isinstance(prop(o, "field", 0), int):
                continue
            fid = prop(o, "field", 0)
            rect = tuple(o.get(k) for k in ("x", "y", "width", "height"))
            if fid in fields and fields[fid][1] != rect:
                problem(key, "Field %d must be the same size and in the same place on every version of the farm "
                             "(it's saved square by square): it isn't the same as on %s." % (fid, fields[fid][0]), o)
            fields.setdefault(fid, (key, rect))
    if "farm" in maps:
        if 0 not in fields or fields[0][0] != "farm":
            problem("farm", "The farm needs a farmland object for field 0 (the first field).")
        for fid in range(max(fields) + 1 if fields else 0):
            if fid not in fields:
                problem("farm", "The fields are numbered 0, 1, 2... but there's no field %d." % fid)
        # Room in the save (SCORM's 4096 characters): a planted square takes 12 bits
        squares = sum(round(r[2] / T) * round(r[3] / T) for _, r in fields.values())
        if squares > MAX_FIELD_SQUARES:
            problem("farm", "The fields have %d squares between them; the save has room for %d." % (squares, MAX_FIELD_SQUARES))
        for fid, (k, r) in fields.items():
            if round(r[2] / T) > 63 or round(r[3] / T) > 63:
                problem(k, "Field %d is bigger than 63 squares across or down." % fid)
    if HOME[0] not in maps or not any(obj_type(o) == "spawn" and o.get("name") == HOME[1] for o in objects(maps[HOME[0]])):
        problem(HOME[0], "A new game starts at the spawn %s on the map %s, which is missing." % (HOME[1], HOME[0]))
    for vk in sorted(k for k in maps if base_key(k) == HOME[0] and "@" in k):
        if not any(obj_type(o) == "spawn" and o.get("name") == HOME[1] for o in objects(maps[vk])):
            problem(vk, "The player wakes up at the spawn %s every morning, which this version of %s needs too." % (HOME[1], HOME[0]))
    if cat is not None:
        for text in catalog_problems(cat):
            problems.append({"map": "tiles", "text": text, "x": None, "y": None})
    return problems


def area_info(k, m):
    return {"id": prop(m, "id"), "key": k, "outdoor": bool(prop(m, "outdoor", False)),
            "tideDelay": prop(m, "tideDelay", 0) or 0, "tideSize": prop(m, "tideSize", 1),
            "tideStyle": prop(m, "tideStyle", "") or ""}


def maps_js(maps):
    # Versions of maps for later chapters (village@4) aren't areas of their own
    areas = {k: m for k, m in maps.items() if "@" not in k}
    area_list = [area_info(k, m) for k, m in sorted(areas.items(), key=lambda kv: (prop(kv[1], "id") is None, prop(kv[1], "id") or 0))]
    return ("// AUTO-GENERATED by tools/map_maker.py from maps-src/*.tmj - don't edit it by hand:\n"
            "// open the map maker (python tools/map_maker.py) or edit the .tmj files, then save.\n"
            "FarmSim.Maps = " + json.dumps(maps, separators=(",", ":"), sort_keys=True) + ";\n"
            "FarmSim.MapList = " + json.dumps(area_list) + ";\n")


def build(maps, meta, solid):
    """Writes src/data/maps.js: every map, and the list of areas for src/data/areas.js."""
    write_text(OUT, maps_js(maps))


def write_png(path, data_url):
    head, _, b64 = data_url.partition(",")
    if not head.startswith("data:image/png;base64"):
        raise ValueError("not a PNG")
    raw = base64.b64decode(b64)
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(raw)
    os.replace(tmp, path)


def save_all(maps, deleted=(), catalog=None, images=None):
    """
    Writes the tile list (and its images and lists), every map (normalised), removes deleted maps,
    and rebuilds maps.js. Returns the problems.
    """
    if catalog is not None:
        new = plan(catalog)
        old = read_json(TILESET) or {}
        new["meta"]["drawnHash"] = old.get("drawnHash")
        if images and images.get("tiles"):
            write_png(TILES_PNG, images["tiles"])
            write_png(OBJECTS_PNG, images["objects"])
            new["meta"]["drawnHash"] = new["meta"]["planHash"]
        elif new["meta"]["planHash"] != old.get("drawnHash"):
            raise ValueError("The tile pictures changed, so the map maker needs the art in art-src/ to draw them.")
        write_catalog(catalog)
        write_meta(new["meta"])
    meta, solid = tile_meta()
    for key in deleted:
        path = os.path.join(MAPS, key + ".tmj")
        if MAP_KEY_RE.match(key) and os.path.exists(path):
            os.remove(path)
    for key, m in maps.items():
        if not MAP_KEY_RE.match(key):
            continue
        write_json(os.path.join(MAPS, key + ".tmj"), normalise(key, m, meta, solid))
    everything = {k: normalise(k, m, meta, solid) for k, m in load_maps().items()}
    build(everything, meta, solid)
    return check(everything, meta, solid, load_catalog())


# ----------------------------------------------------------------- looks

APPEARANCE_JS = os.path.join(ROOT, "src", "data", "appearance.js")
NPCS_JS = os.path.join(ROOT, "src", "data", "npcs.js")
# The lists the Looks page rewrites in appearance.js: (start line, end line)
LOOK_BLOCKS = {
    "clothColors": ("    clothColors: FS.makeRegistry('ClothColors', [\n", "    ], 15),\n"),
    "smallColors": ("    smallColors: FS.makeRegistry('SmallColors', [\n", "    ], 7),\n"),
    "outfits": ("    outfits: [\n", "    ],\n"),
}
# A look's parts, in the order npcs.js writes them (as appearance.js LOOK_FIELDS)
PERSON = ("body", "skin", "hair", "hairColor", "face")
WORN = ("head", "eyes", "ears", "neck", "shoes", "top", "bottom", "over")


def colours(c):
    assert isinstance(c, list) and len(c) == 3 and all(
        isinstance(x, list) and len(x) == 3 and all(isinstance(v, int) and 0 <= v <= 255 for v in x) for x in c), "bad colours"
    return "[" + ", ".join("[%d, %d, %d]" % tuple(x) for x in c) + "]"


def look_text(lk, who):
    """A look as written in npcs.js: { body: 'f', skin: 's1', ... }, only the parts worn (and their colours)."""
    pairs = []
    for k in PERSON:
        v = lk.get(k)
        if v in (None, "") or (k == "face" and v == "none"):
            continue
        pairs.append((k, v))
    for k in WORN:
        v = lk.get(k)
        if v in (None, "", "none"):
            continue
        pairs.append((k, v))
        if lk.get(k + "Color"):
            pairs.append((k + "Color", lk[k + "Color"]))
    assert all(KEY_RE.match(str(v)) for _, v in pairs), "bad look for " + who
    assert all(k in dict(pairs) for k in ("body", "skin", "hair", "hairColor")), "a look needs a body, skin, hair and hair colour: " + who
    return "{ " + ", ".join("%s: '%s'" % p for p in pairs) + " }"


def color_lines(entries, most, max_id, ramps_max):
    ids, lines = set(), []
    assert len(entries) <= most, "at most %d colours" % most
    for c in sorted(entries, key=lambda c: c["id"]):
        assert isinstance(c["id"], int) and 0 <= c["id"] <= max_id and c["id"] not in ids, "colour ids must be 0-%d, each once" % max_id
        assert KEY_RE.match(c["key"]), "colour names: lowercase letters, digits and _"
        assert 1 <= len(c["ramps"]) <= ramps_max, "%s: 1 to %d sets of colours" % (c["key"], ramps_max)
        ids.add(c["id"])
        lines.append("      { id: %d, key: '%s', ramps: [%s] }" % (c["id"], c["key"], ", ".join(colours(r) for r in c["ramps"])))
    return ",\n".join(lines) + "\n"


def outfit_lines(outfits):
    lines = []
    for o in outfits:
        assert KEY_RE.match(o["key"]) and KEY_RE.match(o["body"]) and o["kind"] in ("traditional", "modern"), "bad outfit"
        fields = WORN + tuple(w + "Color" for w in WORN)
        assert all(k in fields and KEY_RE.match(str(v)) for k, v in o["parts"].items()), "bad parts in outfit " + o["key"]
        parts = ", ".join("%s: '%s'" % (k, v) for k, v in o["parts"].items())
        lines.append("      { key: '%s', body: '%s', kind: '%s', parts: { %s } }" % (o["key"], o["body"], o["kind"], parts))
    return ",\n".join(lines) + "\n"


def replace_block(text, name, body):
    start, end = LOOK_BLOCKS[name]
    a = text.index(start) + len(start)
    b = text.index(end, a)
    return text[:a] + body + text[b:]


def save_looks(npc_looks, npc_chapter_looks=None, cloth=None, small=None, outfits=None):
    """The Looks page: rewrites the colour lists and set outfits in appearance.js, and villagers' looks
    in npcs.js (their first look, and their looks from later chapters on: "looks: { 4: {...} }")."""
    with open(APPEARANCE_JS, encoding="utf-8") as f:
        text = f.read()
    if cloth is not None:
        text = replace_block(text, "clothColors", color_lines(cloth, 16, 15, 3))
    if small is not None:
        text = replace_block(text, "smallColors", color_lines(small, 8, 7, 1))
    if outfits is not None:
        text = replace_block(text, "outfits", outfit_lines(outfits))
    write_text(APPEARANCE_JS, text)
    with open(NPCS_JS, encoding="utf-8") as f:
        npcs = f.read()
    for key, lk in npc_looks.items():
        new = look_text(lk, key)
        npcs, n = re.subn(r"(key: '%s',\s*\n\s*look: )\{[^}]*\}" % re.escape(key), lambda m: m.group(1) + new, npcs)
        assert n == 1, "villager %s not found in npcs.js" % key
    for key, by_chapter in (npc_chapter_looks or {}).items():
        chapters = sorted(int(c) for c in by_chapter)
        assert all(2 <= c <= CHAPTERS for c in chapters), "later looks are for chapters 2 to %d" % CHAPTERS
        # The "looks" line just after the look line: replaced, added or taken out
        pat = re.compile(r"(key: '%s',\s*\n(\s*)look: \{[^}]*\},\n)(\s*looks: .*\n)?" % re.escape(key))
        m = pat.search(npcs)
        assert m, "villager %s not found in npcs.js" % key
        line = "" if not chapters else m.group(2) + "looks: { " + ", ".join(
            "%d: %s" % (c, look_text(by_chapter[str(c)] if str(c) in by_chapter else by_chapter[c], key)) for c in chapters) + " },\n"
        npcs = npcs[:m.start()] + m.group(1) + line + npcs[m.end():]
    write_text(NPCS_JS, npcs)


# ----------------------------------------------------------------- server

class Handler(SimpleHTTPRequestHandler):
    """The editor at /, the game's own files (for "Play here") everywhere else, and a small API."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, fmt, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, data, status=200):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/":
            self.send_response(302)
            self.send_header("Location", "/tools/map-maker/")
            return self.end_headers()
        if self.path == "/api/project":
            meta, solid = tile_meta()
            cat = load_catalog()
            maps = {k: normalise(k, m, meta, solid) for k, m in load_maps().items()}
            p = plan(cat)
            return self.send_json({
                "maps": maps, "tiles": meta, "solid": solid, "catalog": cat,
                "plan": {"slots": p["slots"], "objects": p["objects"]}, "sources": art_sources(),
                "collisionFirstgid": firstgids(meta)[0], "tideFirstgid": firstgids(meta)[1], "edgesFirstgid": EDGES_FIRSTGID, "chapters": CHAPTERS,
                "maxId": MAX_ID, "maxSize": MAX_SIZE, "seasons": SEASONS, "tideLevels": TIDE_LEVELS,
                "objectTypes": OBJECT_TYPES, "problems": check(maps, meta, solid, cat)})
        return super().do_GET()

    def translate_path(self, path):
        """Files under the project; art from the packs is found by its file name if its folder moved
        (the tile list keeps the paths it was added with)."""
        out = super().translate_path(path)
        if not os.path.exists(out) and urllib.parse.unquote(path.split("?")[0]).startswith("/art-src/"):
            name = os.path.basename(out)
            for d, _, files in os.walk(ART):
                if name in files:
                    return os.path.join(d, name)
        return out

    def read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_POST(self):
        if self.client_address[0] not in ("127.0.0.1", "::1"):
            return self.send_json({"error": "only from this computer"}, 403)
        try:
            data = self.read_body()
            if self.path == "/api/plan":
                p = plan(data["catalog"])
                return self.send_json({"slots": p["slots"], "objects": p["objects"], "meta": p["meta"],
                                       "problems": catalog_problems(data["catalog"])})
            if self.path == "/api/looks":
                save_looks(data["npcLooks"], data.get("npcChapterLooks"), data.get("clothColors"), data.get("smallColors"), data.get("outfits"))
                return self.send_json({"saved": True})
            if self.path == "/api/save":
                problems = save_all(data.get("maps", {}), data.get("deleted", []), data.get("catalog"), data.get("images"))
                meta, _ = tile_meta()
                return self.send_json({"saved": True, "problems": problems, "tiles": meta})
        except Exception as e:  # tell the page, which shows it
            return self.send_json({"error": str(e)}, 400)
        return self.send_json({"error": "not found"}, 404)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Plenty Heaps' map maker")
    parser.add_argument("--build", action="store_true", help="rebuild src/data/maps.js and the tile lists, and check")
    parser.add_argument("--check", action="store_true", help="only check the maps")
    parser.add_argument("--port", type=int, default=8300)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args(argv)

    if args.build or args.check:
        cat = load_catalog()
        new = plan(cat)["meta"]
        bad = []
        old = read_json(TILESET) or {}
        new["drawnHash"] = old.get("drawnHash")
        if new["planHash"] != new["drawnHash"]:
            print("assets/tiles.png is out of date with maps-src/tiles.json: open the map maker (with the art in "
                  "art-src/) and save, to draw it again.")
            bad.append("pictures out of date")
        if args.build:
            write_catalog(cat)
            write_meta(new)
        meta, solid = tile_meta()
        maps = {k: normalise(k, m, meta, solid) for k, m in load_maps().items()}
        if args.build:
            for k, m in maps.items():
                write_json(os.path.join(MAPS, k + ".tmj"), m)
            build(maps, meta, solid)
            print("Built src/data/maps.js (%d maps) and the tile lists (%d tiles)." % (len(maps), meta["tileCount"]))
        problems = check(maps, meta, solid, cat)
        for p in problems:
            print("%s: %s%s" % (p["map"], p["text"], "" if p["x"] is None else " (at %d, %d)" % (p["x"], p["y"])))
        bad += [p for p in problems if not p["text"].startswith("Note:")]
        if not args.build:
            with open(OUT, encoding="utf-8") as f:
                built = f.read()
            if built != maps_js(maps):
                print("src/data/maps.js is out of date: run python tools/map_maker.py --build")
                bad.append("out of date")
            with open(TILES_JS, encoding="utf-8") as f:
                if f.read() != tiles_js(new) or (read_json(TILESET) or {}).get("planHash") != new["planHash"]:
                    print("src/data/tiles.js or maps-src/tileset.json is out of date: save in the map maker")
                    bad.append("tiles out of date")
        if bad:
            sys.exit(1)
        print("The maps are fine.")
        return

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    url = "http://127.0.0.1:%d/" % server.server_address[1]
    print("The map maker is at %s  (press Ctrl+C to stop)" % url)
    if not args.no_browser:
        threading.Timer(0.5, webbrowser.open, [url]).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
