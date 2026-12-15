# The map maker

Plenty Heaps' maps are made with its own map maker. It runs on your computer and opens in your
browser: paint the ground, place buildings and trees, mark where the player can't walk, and link
maps together, including the rooms inside buildings. Then press **Play here** to walk around in it.

![The map maker shows the farm: maps on the left, the map in the middle, tiles and props on the right.](map-maker.png)

## Setting it up (once)

1. **Python 3.8 or later.** On Windows, get it from [python.org](https://www.python.org/downloads/) and tick
   **Add python.exe to PATH** in the installer. Nothing else is needed.
2. **A copy of the game.** The easiest way is [GitHub Desktop](https://desktop.github.com/): **File > Clone
   repository**, choose `togetherings-org/plenty-heaps`, and pick a folder.

## Opening it

In GitHub Desktop, choose **Repository > Open in Command Prompt** (or open a terminal in the game's
folder), and run:

```
python tools/map_maker.py
```

It opens `http://127.0.0.1:8300/` in your browser (Chrome, Edge or Firefox). Keep the window with the
command open while you work; close it (or press Ctrl+C) when you're done.

## Making changes

- **Maps** (left): click a map to open it. **New map…** makes an outdoor map. Each map has an **id**
  (0 to 63): saves use it to remember where the player is, so don't change it once learners play, and
  never give a removed map's id to a new one. **Outdoors** maps get rain and darker nights.
- **Size:** type the new width and height, choose which side stays put (the 3 × 3 buttons), and press
  **Change the size**. Everything on the map moves with the tiles. A map can be up to 255 × 255
  squares.
- **Layers** (top), painted in squares: **Ground** (grass, paths, water, floors), **Details**
  (flat things on the ground, always under the player: flowers, stones, a rug, a window on a wall)
  and **Overhead** (always over the player: a roof's overhang, a high branch, a doorway's lintel).
  Keys 1 to 3. Next to them: **event layers**, shown only while something is true: rain, a season,
  a tide, night (below). Anything that **stands** on the ground, so the player can walk in front of
  it and behind it, is a **prop** instead (below).
- **Tiles** (right): click a tile, or drag over several, then paint. A red corner means the tile is
  solid; a blue corner, animated. **Solid / walkable** changes that for the chosen tiles on every map.
- **Flip and turn:** **X** flips the brush left-right, **Y** up-down, **Z** turns it a quarter (or the
  ↔ ↕ ⟳ buttons). It works for copied areas too. Flipping left-right almost always looks
  right; turned tiles can have their light and shadow on the wrong side.
- **Props** (right): things that stand on the ground, like a hut, a mango tree or the shipping bin,
  each placed as one thing with the **Props** tool (below).

### Tools

| Tool | Key | What it does |
|---|---|---|
| Paint | B | Click or drag to paint. Alt+click picks up the tile under the mouse (from another layer: right-click, then the tile). |
| Rectangle | R | Drag to fill a rectangle. Alt+click picks up a tile. |
| Fill | F | Fills the area of matching tiles (inside a room, only that room). Alt+click picks up a tile. |
| Erase | E | Clears tiles on the layer you're painting. |
| Select | S | Drag to select. Ctrl+C copies every layer, Ctrl+V pastes, Delete clears the layer (Shift+Delete: all of them). |
| Collision | C | Red squares block the player. Click to block a square by hand, Shift+click to open it whatever is there, Alt+click to undo either. |
| Edges | W | Thin walls *between* two squares the player can both stand on: a cliff's edge, a fence line. Click near a square's side for a wall (red); Shift+click for a one-way edge (orange, with an arrow): the player can leave that square across that side but not come back, like a ledge to jump down. Alt+click removes. Drag to do a whole line. |
| Tide | H | Shows each square's tide height (faded: from the map's shape). Paint a height, 1 to 5 (keys 1-5 while it's chosen), to change one: see "The sea and the tide". Alt+click: back to the height from the shape. |
| Props | P | Click an empty place to put down the prop chosen in the list (its bottom middle under the mouse). Click a prop to choose it, drag to move it. Shift+click puts one on top of another; Alt+click removes one. X flips the chosen prop, [ and ] send it back or bring it forward, Delete removes it. |
| Objects | O | Click an object to change it, drag to move it, drag its corner to resize. Click an empty place to add one. Shift+click adds one on top of another; Alt+click removes one. Delete removes the chosen one. |

Every tool works the same way: **click** does the tool's job, **Shift+click** its other version,
**Alt+click** removes (or, with Paint, Rectangle and Fill, picks up the tile under the mouse), and
**right-click** shows **what's here**: the tile on every layer (click one to pick it up and paint on
its layer, ✕ to clear it), whether the square is blocked, its edges and tide height, every prop
there (click one to choose it, ✕ to remove it) and every object, even ones hidden under others
(click one to choose it; ⚠ marks a warp with no spawn). Escape lets go of whatever is chosen.
The bottom bar says when several objects are stacked under the mouse.

Move around with Space+drag or the middle mouse button; zoom with the mouse wheel (or + and −).
Ctrl+Z and Ctrl+Y undo and redo, and Ctrl+S saves. The bottom line says which square the mouse is on
and what's there.

### Preview

Tick **Preview** (or press V) to see the map as the game shows it: choose the **season**, **rain**,
**night** and the **tide** level (0 lowest, 4 highest), with animations playing. The season's swap
rules, the event layers, the props shown then, the sea at that tide and the shore foam all show.

### Objects

Objects, like props, are added, moved and stretched in half squares: a door warp between two
squares. The boxes for where an object is and how big also take halves (4.5).

| Object | What it is |
|---|---|
| spawn | A place the player arrives, facing a direction. Stretch it (drag its corner) to match a wide warp: a player leaving by the third square of a warp arrives on the third square of the spawn. |
| warp | Walking into it takes the player to another map: choose the map in **Goes to** and the spawn in **Arrive at**. **Taken** says when: as soon as it's touched, or only while walking a certain way (up into a door, right off the map's edge), so players can stand on it. **Add the way back** adds a spawn next to it and a warp back next to where it arrives, as wide as the warp (and widens the spawn it arrives at to match, where there's room). |
| room | One room of an interiors map (below). |
| farmland | A field that can be farmed (on the farm). Several: each has a **Field** number (0 is the first), and **Fallow in**: the chapters it rests in, when nothing can be planted. A new field for later chapters: set its **Chapters** (4+). |
| ship | The shipping crate. |
| bed | Sleep here to end the day. |
| sign | Shows words: the key of its text in `src/data/strings.js`. |
| critter | A hen, chick or crab that wanders around. |
| npc | A villager: its key in `src/data/npcs.js`. |
| anim | An animated object from the tile list (a school of fish, washing on a line...), standing on the bottom middle of its box. |

### Props

A **prop** is something that stands on the ground: a hut, a tree, a fence post, a well, the
shipping bin. It's placed as one thing, in half squares, on its own layer, and the game draws it
with the player and the villagers in order of its **base line** (where it meets the ground): when
the player's feet are below the line, the player is in front; above it, behind. So the player can
walk behind a hut's roof and in front of its wall without any painting on an over-the-player layer.
This is how most top-down games do it (Godot's Y Sort, Tiled's top-down object order).

Choose a prop in the **Props** list (right), then click the map with the Props tool. With the tool
chosen, the panel shows the chosen prop's place, **Flipped**, its **Order** (when two props share a
base line: **Send back** / **Bring forward**, or [ and ]), its **Chapters** and **Shown when** (a
condition like an event layer's: `rain`, `season:harmattan`, `chapter:3+`). Props there only
sometimes are drawn faded; tick **Preview** to see them as the game would.

Each prop in the list has (**Edit…**, or double-click it):

- **Kind**: **Stands** (sorted with the player: most props), **Flat** (always under everyone: a rug,
  a well's stone ring) or **Over** (always over everyone: a high branch, a banner).
- **Solid squares**: click squares of the picture to make them block the player (red), such as a
  hut's walls or a tree's trunk. Placed on a half square, a solid square blocks the map square under
  its middle.
- **Base line**: the blue line, dragged with the slider.

To make a prop: choose its tiles in the palette and press **New prop from the chosen tiles**; or
paint it on the Details and Overhead layers, **Select** it and press **Make a prop…** (it can
replace the painted tiles with the prop); or tick **Also make a prop of them** when adding tiles from
the art. **Remove** takes a prop out of the list once none are placed. The props' list is saved
with the tile list (`maps-src/tiles.json`, `props`), and the season's swap rules change their tiles
too.

### Buildings and their rooms

Each part of the world is two maps at most: the outside, and one **interiors** map that holds the
rooms of all its buildings, side by side. The game only ever shows the room the player is in.

To add a room for a building: on the outside map, click the building's door square, then press
**Add an interior…**. Choose the interiors map (or a new one), a name and a size. The map maker makes
the room with walls, a floor and a doorway, and links the door both ways. Then paint the room as you
like. Rooms mustn't overlap; keep a gap between them.

## Event layers

**New…** (next to the layer buttons) makes an **event layer**: one that's shown only when something is true, and
says which layer it draws on. While it's shown, its tiles replace that layer's tiles: puddles in the
rain, a flooded path, a season's look for a few squares, lamps at night. **Layer…** changes or
deletes it. Conditions:

| Shown when | Means |
|---|---|
| `rain`, `dry` | It's raining (outdoors) / it isn't |
| `night`, `day` | From dusk to first light / the rest |
| `season:harmattan` | In that season (`firstrain`, `bigrain`, `harmattan`, `warm`; several with commas: `season:harmattan,warm`) |
| `tide:0` or `tide:0-1` | At that tide level, or levels (0 lowest, 4 highest) |
| `chapter:3`, `chapter:3+`, `chapter:2-4` | In that chapter of the player's life, from it on, or in those (see Chapters) |

Join several with `&` for "all of them": `rain&night`.

## Chapters

The game follows the player's life in **chapters** (1 to 8, `src/data/chapters.js`), each a whole
year of play (all four seasons) with years skipped between them. Maps change with them in three ways, from the easiest:

- **An event layer** shown when `chapter:3` (only chapter 3), `chapter:3+` (from 3 on) or
  `chapter:2-4`, alone or joined with others (`chapter:3+&night`): a new school, a paved path, a
  cement house where a mud one stood.
- **An object's Chapters** (in the Objects panel: `3+`, `1-2`, `2,4`, or empty for always): it's
  only there in those chapters. A door to a new building, a sign, a villager who arrives later or
  stands somewhere new.
- **A version of the map**, when its whole layout changes (a road through it, the market moved):
  **Version for a later chapter…** under This map makes a copy, such as `village@4` (the village
  from chapter 4 on), listed under the map. The game uses the latest version for its chapter.
  Warps still lead to `village`, so a version must keep the spawns warps arrive at (Problems says
  if one is missing); each of the farm's fields must stay the same size and in the same place on every version, but a version can add new fields or set its own Fallow in (each version has its own copy). Its id, outdoors and tide come from
  the map itself.

Tick **Preview** and choose a **Chapter** to see the map in that chapter: event layers for it
show, and objects that aren't there are faded. **Play here** plays in the chapter shown.

Villagers can also have new looks from a chapter on: on the **Looks** page, choose the chapter
next to a villager and **Give this look**.

## The sea and the tide

In **This map**, choose the **Sea**: **blue** (an open coast: the beach, the bush coast, the island),
**green** (wavy green first, then the same blues) or **mud** (a mangrove shore: the green water on
mud: the river, the lagoon, the creeks). Then paint the sea (any water tile) as it is at the
**lowest tide**, and the sand (or **mud**) around it. That's all: the game works out the
rest from the map's shape, so changing the shape changes the tide too.

- **The tide's heights:** the sand next to the sea floods as the tide rises, **Floods** squares
  further at each of the 4 levels above the lowest (1 square a level unless you change it, up to 4
  for wide, gently sloping mud flats). Grass, rock and anything that isn't sand or mud stops it. With the **Tide** tool (H) the heights show faded;
  paint a height (1-5) to change a square yourself, Alt+click to go back to the height from the shape.

  | Height | Under the sea |
  |---|---|
  | 1 | always |
  | 2 | from tide level 1 |
  | 3 | from level 2 (mid tide) |
  | 4 | from level 3 |
  | 5 | only at the highest tides |

- **The shore's looks**, by how far a square is from the water's edge at that moment: **dry
  sand** (as painted); 4 squares of **wet sand** that the **waves** wash up; 1 square of
  **shallows** (ankle deep) where each wave starts; then **wading** water (waist deep, slower),
  **swimming** water (neck deep, slower still) and the **open sea**, 3 squares each. They're drawn
  with the Petixel packs' own edges and corners. Keep shapes at least 3 squares across so the edges
  fit.
- **Shore**: **Waves** (a beach, as above) or **Calm** (an island, a river, a lagoon): no waves; the
  water's edge has foam on sand (none on mud or grass), 1 square of wet sand, then 2 squares of each
  depth. The land the tide covers is only as deep as the tide over it: shallows for the first 2
  levels, then wading, never deeper, so wide flats stay shallow while the channel you painted gets
  deeper with its width. Mud stays wet until the tide is 2 levels below it.
- **Size 0** is still water with no tide (a creek above where the tide reaches): its depth and banks
  as painted.
- **The waves:** along the shore, waves 5 to 8 squares wide each run up the wet sand with the
  animated foam at their front, stop on the 3rd, 4th or 5th square from the shallows (about as often
  each) and run back, each in its own time. The water under them is shallows. (The map maker shows
  the beach between waves.)
- **Swimming:** the player can't go into swimming water until someone teaches them (Pa Brima, on the
  island: talking to him the first time sets the flag `canSwim`). Nobody goes into the open sea.
- **A sandbar** (an object, from the Objects tool): everything in its box is water, **wading** deep
  below its level (**Under from**), **swimming** deep for the next two levels, then the open sea, and
  never deeper than its distance from the shore. So at low tide the player can wade across, and the
  rest of the time they can't (or must swim). The lagoon's sandbar runs to the edge of the map where
  its warp leads to the island; the island has one too, where the bar arrives.
- **Later by** and **Size**: how much later and how big the tide is here than on the open coast (a
  creek: later and smaller).

### Fresh, brackish and salt water

Under **Water** in **This map**: **Salt**, **Fresh** or **On the river**. The sea, the beaches, the
lagoon and the island are salt (any map with a tide is, unless it says otherwise); other water is
fresh. The river system runs from the waterfall in the swamp (fresh) under the bridge and down the
river to the sea (salt), north to south, and each of its maps says how far down the river its top
row is (**Top row is ... squares down the river**: its row on the world: the swamp 0, the bridge
and the road 48, the river and the school 80). Where
it turns brackish, and then salt, moves with the season (in the rains the river is fresh almost to
the sea; by the end of the dry season brackish water is up in the bridge's creek, but never in the
swamp) and a few squares with the tide (up at high tide). The lines are in `src/core/water.js`.
For now the game washes the water with a colour so you can see it: **pale blue** fresh, **muddy
yellow** brackish, **deep blue** salt. The preview shows it too, for the middle of the chosen season.
In the game, a **water pot** or **calabash** (carried on the head) is filled at any water with what
is there; fresh water waters the crops, brackish or salt water would hurt them.

### Mangroves and the waterfall

The props **mangrove** (low stilt-root mangroves: the seaward edge, flooded at most tides),
**mangrove_wide** (white mangroves, a little higher: only the highest tides reach them) and
**mangrove_tall** (old tall mangroves, away from people) are placeholders made from the Atolls bush
and the Savanah tree, recoloured. They're solid, so leave creeks between them. The **waterfall** is
an animated object (Objects tool, **anim**, sprite `waterfall`, 2 squares wide and 3 tall) over the
**cliff** tiles (Mountains pack).

### The cliffs along the river

From below the bridge to the coast the river runs in a gorge: the **cliff** tiles (Mountains pack,
`cliff_x_y`: column 0 the left end, 1 the middle, 2 the right end; row 0 a top edge, 1 a side edge,
2-4 a cliff face looking south: its rim and two rows of rock, 5 its foot in water) stand on the
plateau's edge, solid, on the Details layer over grass. Where a path meets the gorge there's a gap in
them: a way down to the water. The cliffs end at the coast, and run along the north of the lagoon,
where two arches (`cave_x_y`) open in them: the passage up to the school, and the school's
underground.

### The world

All the outdoor maps fit together on a world 160 x 160 squares, in four columns (west to east):
the bush (36 wide), the farms, market, village and beach (48), the swamp, bridge and river (40), and
the mine, road, school and lagoon (36); the ocean (112 wide) and the island (48) along the bottom.
The river's bends cross into the road and school maps. Each pair of warps between two maps (and
their spawns) covers the same squares of the world, so the player arrives exactly where they left.

| Map | Its top-left square on the world | Size |
|---|---|---|
| bush_secret, bush_deep, bush_coast | 0,0 · 0,24 · 0,80 | 36 x 24 · 36 x 56 · 36 x 56 |
| farm_other, farm | 36,0 · 60,0 | 24 x 48 each |
| market, village, beach | 36,48 · 36,80 · 36,112 | 48 x 32 · 48 x 32 · 48 x 24 |
| swamp, bridge, river | 84,0 · 84,48 · 84,80 | 40 x 48 · 40 x 32 · 40 x 56 |
| mine, road, school, lagoon | 124,0 · 124,48 · 124,80 · 124,112 | 36 x 48 · 36 x 32 · 36 x 32 · 36 x 24 |
| ocean, island | 0,136 · 112,136 | 112 x 24 · 48 x 24 |

Use the preview's **Tide** slider to see each level. The game works out the tide from the moon, the
day and the time (see DESIGN.md). **Problems** warns about a spawn in water too deep to wade (and notes
one on a sandbar). The looks are made by `python tools/build_tides.py` (it needs the Petixel packs) from
the Atolls and Provence art; run it again after changing the map's sand tile.

## The tile list

Every tile the maps can use is in the tile list, `maps-src/tiles.json`: where its picture comes from
in `art-src/` (a sheet, a column, a row), whether it's solid, its recolouring and animation. The
map maker draws the game's `assets/tiles.png` from it when you save. **To add or redraw tiles you
need the art packs in `art-src/`** on your computer; without them, you can still paint and change
solid, names, seasons and shore foam.

**The palette** shows the tiles **by category** (ground, paths, farm, crops, water, plants,
buildings, objects, interior, seasons, other) or in the tile list's order. Above it, choose one
category or search by name. Tiles added together from a block of a sheet (named like `hut_2_1`)
keep their shape, so dragging over them picks the whole thing.

Under the palette:

- **Category…**: put the chosen tiles in a category, or a new one. New tiles get one when you add
  them. **Categories…** adds, renames, removes and orders the categories.
- **Sort the tile list by category…**: puts the tile list, and so the game's tile image, in category
  order. Every map in the folder is renumbered so it looks the same, and undo is cleared.
  Maps that aren't in the folder (on another computer or branch) would show the wrong tiles, so sort
  only when every map is here. Needs the art packs, to redraw the tile image.

- **Row…**: makes the chosen tile a **row**. Painted (or, for heaps, tilled) next to tiles of the
  same group on its left or right, it's drawn with its left end, middle or right end piece, so a
  line of them becomes one long row. Rows join across, never up and down. Heaps are rows (group
  `heap`: wet and dry heaps join one row; their pieces `heap_left`, `heap_mid`, `heap_right` and
  `heap_wet_…` are tiles the code uses). A fence could be one too.
- **Rename…**, **Recoloured copy…** (new tiles with colours swapped: choose a recolouring or make one
  from "from > to" colour pairs) and **Remove…** (only tiles no map or prop uses).

**Add tiles from the art** (right): choose a sheet, drag over its squares, then:

- **Add as new tiles…**: they go at the end of the list (and, if you like, become a prop).
- **Use for the chosen tile**: give the tile chosen in the palette this picture. This works for
  the tiles the game's code uses (heaps, crop stages, floors...): those can't be removed or renamed,
  but their pictures can change. Placeholders drawn for the game are in `art-src/own/`.
- **Animate the chosen tile…**: it shows these squares in turn.
- **Add as an autotile…**: an RPG Maker-style autotile, its 2 × 3-tile block starting at the
  selection's top-left, with animation frames side by side (like the Provence ocean).
- **Add as an animated object…**: frames of any size (shore foam, fish, washing), to place with the
  Objects tool (kind **anim**).

**Seasons**: each season can show some tiles as others on every map (dry grass in the Harmattan).
Choose a tile in the palette, press **From**, choose another, press **To**, then **Add the rule**.

**Animated objects and shore foam**: the objects in the list, and which foam object goes on each
side of the water (by where the land is).

## Looks

**Looks…** (top) opens the characters' page, drawn with the game's own code:

- **A look**: try every part: body (men, women, and for villagers small children, children and
  teenagers), skin, hair and its colour, face (blush, later beards), and what's worn on the head,
  eyes, ears, neck and feet, the top (or a long garment), the bottom and over the top, each in its
  own colour. **Set outfit** dresses it in one of its body's set outfits.
- **Villagers**: **Give this look** to a villager, from chapter 1 or from a later chapter on.
- **Every body, skin tone, face, hairstyle and colour, set outfit, top and bottom**: click one to
  try it.
- **Colours**: the **cloth colours** (16: head, neck, top, bottom, over) and **small colours** (8:
  glasses, earrings, shoes). Click a colour, then one of its shades (shadow, base, highlight) and a
  colour from the pack's palette, or type one. A cloth colour can have up to three sets of shades:
  patterned styles (gara dots, country-cloth stripes) use the second. **New colour**, and rename
  one by typing its name (looks that use it follow). Never change a colour's id once learners play.
- **Set outfits**: the creation screen's **Traditional** and **Modern** for each body. Dress the
  look above, then **Use the look above**.

**Save** writes `src/data/appearance.js` (the colour lists and set outfits) and
`src/data/npcs.js` (villagers' looks: only the parts they wear). New styles (a head tie, a
blouse...) are added in `appearance.js`; once their sheets are drawn (see the notes there) they
show here and in the game.

## Saving and checking

**Save** (Ctrl+S) writes the maps into `maps-src/` and rebuilds `src/data/maps.js`, which the game
loads. The map maker then checks the maps. **Problems** (left) lists anything that would break the
game: a warp that leads nowhere, a spawn inside a wall, two maps with the same id. Click a problem to
go to it. It saves anyway, so you never lose work, but fix the problems before sharing the maps.

**Play here** saves, then opens the game in a new tab, standing on the square you last clicked, with a
ready-made character. Nothing is saved in that tab, so it never changes a real farm.

## Sharing your maps

In GitHub Desktop, your changed maps show up as changed files (`maps-src/…`, `src/data/maps.js`, and
after tile changes `src/data/tiles.js`, `assets/tiles.png`, `assets/objects.png`). The art in
`art-src/petixel/` and `art-src/made/` never shows up there: it stays on your computer.
Make a branch, commit them with a short note ("Add the beach"), and publish it to make a pull request.
The game's checks run on it, including the map checks, and you merge it when **Checks passed** passes.

## Good to know

- The maps are in [Tiled](https://www.mapeditor.org/)'s format, so you can still open `maps-src/*.tmj`
  in Tiled. Save from the map maker afterwards so `src/data/maps.js` is rebuilt (or run
  `python tools/map_maker.py --build`).
- New tiles come from the pictures in `art-src/` (see The tile list). Item icons, characters and window
  art come from `tools/build_assets.py`, which needs Pillow (`pip install pillow`) and the packs.
- The game's code finds the tiles it uses by name, so the tile list can grow and change order.
- The farm, the house and their names are used by the game's code, so they can't be renamed or deleted.
- More than about 250 objects on one map can be slow on old phones; the map maker says so.
