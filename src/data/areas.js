/**
 * areas.js
 * ========
 * Every place the player can be. Each area is one map in maps-src/ (a .tmj
 * file, made with the map maker: python tools/map_maker.py). The list comes from
 * src/data/maps.js, which the map maker builds; each map's own properties say:
 *
 *   id       permanent save ID (0-63), used to remember where the player is
 *            during a mid-day save. Never reuse the id of a removed map.
 *   key      the map's file name (farm.tmj -> "farm").
 *   outdoor  outdoor areas show rain and get darker at night.
 *   tideDelay, tideSize, tideStyle   for maps with a tide: how much later
 *            (minutes) and how big (1 = the open coast) the tide is here, and
 *            the sea's look ("blue" or "green"). See sky.js, mapView.js.
 *
 * An outside area and the rooms of its buildings are two maps: the outside, and
 * one "interiors" map holding every room, each marked by a "room" object.
 *
 * MAP OBJECT TYPES the game understands (set as the object's "Class"/"Type"
 * in Tiled, on the layer named "objects"):
 *   spawn     a named place the player can appear. Optional property
 *             facing = up/down/left/right.
 *   warp      walking into it moves the player to another area.
 *             Properties: target = area key, spawn = spawn name there,
 *             direction = up/down/left/right: only taken while walking that
 *             way (any, or none, is taken as soon as it's touched). A wide
 *             warp leads to the matching square of a wide spawn.
 *   farmland  a field: a rectangle of tillable ground (farm map only). Several:
 *             number them with "field" (0, 1, 2...). "chapter": the chapters
 *             it's there in (a new field later); "fallow": the chapters it
 *             rests in (nothing can be planted). See FS.Areas.fields.
 *   ship      the shipping bin. Items put in are sold overnight.
 *   bed       sleep here to end the day and save.
 *   sign      shows a message. Property: text = string key.
 *   npc       a villager stands here. Properties: npc = key from npcs.js,
 *             facing.
 *   critter   an animal that wanders nearby (decoration, not saved).
 *             Property: kind = crab / hen / chick (see BootScene CRITTERS).
 *   anim      an animated object (a school of fish, drying clothes...), standing
 *             on the bottom of its box. Property: sprite = an object in the
 *             map maker's tile list (FarmSim.Tiles.objects).
 *   sandbar   a box of sand the tide covers from a level (property covered,
 *             1-4); while covered, all the water in it is the open sea, so
 *             it's only crossed at low tide (src/core/mapView.js).
 *   room      a room of an interiors map: the camera stays inside the room
 *             the player is in, so the other rooms are never seen.
 *
 * MAP LAYERS: ground and details (painted, drawn under characters), props
 * (the "props" object layer: huts, trees, fences, placed in half squares and
 * drawn with the characters by their base lines: mapView.js), overhead
 * (painted, drawn over everyone: bridge decks, canopies), collision (optional, never drawn), tide (optional:
 * how high each square is, for the sea), edges (optional, never drawn: walls
 * between squares, like a cliff's edge, some only crossed one way, like a
 * ledge to jump down) and objects. Event layers (with a "when" property)
 * are shown only sometimes: in the rain, a season, a tide (mapView.js).
 * Tiles with the "collides" property block movement on any of the tile
 * layers. The collision layer changes single squares: its "block" tile blocks
 * a square, its "open" tile lets the player walk on a square whatever is there.
 */
(function (FS) {
  'use strict';

  FS.Areas = FS.makeRegistry('Areas', (FS.MapList || []).map(function (m) {
    return {
      id: m.id, key: m.key, map: m.key, outdoor: !!m.outdoor,
      // The tide here (sky.js): minutes later than the open coast, and how big (1 = full)
      tideDelay: m.tideDelay || 0, tideSize: m.tideSize === undefined ? 1 : m.tideSize, tideStyle: m.tideStyle || ''
    };
  }), 63);

  /**
   * The map an area uses in a chapter: its latest version for that chapter or before
   * (maps-src/village@4.tmj is the village from chapter 4 on), or the area's own map.
   * Versions aren't areas of their own: warps lead to "village", whichever version it is.
   */
  FS.Areas.mapFor = function (areaKey, chapter) {
    let best = areaKey, bestN = 1;
    Object.keys(FS.Maps || {}).forEach(function (k) {
      const m = /^(.*)@(\d+)$/.exec(k);
      if (m && m[1] === areaKey && +m[2] <= chapter && +m[2] > bestN) { best = k; bestN = +m[2]; }
    });
    return best;
  };

  /** Is an object there in this chapter? (its "chapter" property: 3, 3+, 2-4; none = always) */
  FS.Areas.inChapter = function (obj, chapter) {
    return FS.Chapters.matches(FS.Areas.prop(obj, 'chapter', ''), chapter);
  };

  // Where a brand-new game starts and where the player wakes up each morning.
  FS.Areas.HOME = { area: 'house', spawn: 'bed_spawn' };

  /**
   * Read a property from a Tiled object. Tiled stores properties as a list of
   * {name, type, value}; this hides that detail.
   */
  FS.Areas.prop = function (obj, name, fallback) {
    const props = obj.properties;
    if (Array.isArray(props)) {
      for (let i = 0; i < props.length; i++) {
        if (props[i].name === name) return props[i].value;
      }
    } else if (props && props[name] !== undefined) {
      return props[name];
    }
    return fallback;
  };

  /** Tiled 1.9 called the object type "class"; later versions use "type". */
  FS.Areas.objType = function (obj) { return obj.type || obj['class'] || ''; };

  /** All objects in a map's "objects" layer (from the raw Tiled data). */
  FS.Areas.objects = function (mapKey) {
    const map = FS.Maps && FS.Maps[mapKey];
    FS.assert(map, 'map "' + mapKey + '" is not loaded - is its script tag in index.html?');
    for (let i = 0; i < map.layers.length; i++) {
      if (map.layers[i].type === 'objectgroup' && map.layers[i].name === 'objects') return map.layers[i].objects;
    }
    return [];
  };

  /** First object of the given type (and optional name) in a map, or null. */
  FS.Areas.findObject = function (mapKey, type, name) {
    const objs = FS.Areas.objects(mapKey);
    for (let i = 0; i < objs.length; i++) {
      if (FS.Areas.objType(objs[i]) === type && (name === undefined || objs[i].name === name)) return objs[i];
    }
    return null;
  };

  /** The rooms of an interiors map, in pixels: [{name, x, y, width, height}] (none outside). */
  FS.Areas.rooms = function (mapKey) {
    return FS.Areas.objects(mapKey).filter(function (o) { return FS.Areas.objType(o) === 'room'; })
      .map(function (o) { return { name: o.name, x: o.x, y: o.y, width: o.width, height: o.height }; });
  };

  /**
   * The collision layer's changes, as {block: [[x, y]...], open: [[x, y]...]}.
   * Its tiles come from the "collision" tileset: the first blocks, the second opens.
   */
  FS.Areas.collision = function (mapKey) {
    const map = FS.Maps[mapKey], out = { block: [], open: [] };
    const layer = map.layers.filter(function (l) { return l.type === 'tilelayer' && l.name === 'collision'; })[0];
    const ts = (map.tilesets || []).filter(function (t) { return t.name === 'collision'; })[0];
    if (!layer || !ts) return out;
    for (let i = 0; i < layer.data.length; i++) {
      const g = layer.data[i] - ts.firstgid;
      if (g === 0) out.block.push([i % map.width, Math.floor(i / map.width)]);
      else if (g === 1) out.open.push([i % map.width, Math.floor(i / map.width)]);
    }
    return out;
  };

  /**
   * The farm's fields: one per farmland object, numbered by its "field" property (0, 1, 2...; a
   * single one can leave it out). New fields can be added for later chapters (a farmland object
   * with a "chapter" property, or one on a version of the farm, farm@4) and old ones kept; a
   * field can be left fallow (resting, nothing grows) in some chapters: its "fallow" property.
   * Returns [{id, col, row, cols, rows, maps, byMap}] with list index = field number; maps: the
   * farm maps that have it; byMap[map]: its {chapter, fallow} on that map (each version of the
   * farm has its own copy of the field, so the version for a chapter says how it is then).
   */
  let fieldCache = null;
  FS.Areas.fields = function () {
    const farms = Object.keys(FS.Maps).filter(function (k) { return k === 'farm' || k.indexOf('farm@') === 0; }).sort();
    if (fieldCache && fieldCache.key === farms.join() && fieldCache.maps === FS.Maps) return fieldCache.list;
    const T = FS.Config.TILE, list = [];
    farms.forEach(function (k) {
      FS.Areas.objects(k).forEach(function (o) {
        if (FS.Areas.objType(o) !== 'farmland') return;
        const id = Number(FS.Areas.prop(o, 'field', 0)) || 0;
        if (!list[id]) {
          list[id] = { id: id, col: Math.round(o.x / T), row: Math.round(o.y / T), cols: Math.round(o.width / T), rows: Math.round(o.height / T),
            maps: [], byMap: {} };
        }
        list[id].maps.push(k);
        list[id].byMap[k] = { chapter: String(FS.Areas.prop(o, 'chapter', '') || ''), fallow: String(FS.Areas.prop(o, 'fallow', '') || '') };
      });
    });
    FS.assert(list[0], 'the farm map needs a farmland object (field 0)');
    for (let i = 0; i < list.length; i++) FS.assert(list[i], 'the farm\'s fields must be numbered 0, 1, 2... (field ' + i + ' is missing)');
    fieldCache = { maps: FS.Maps, key: farms.join(), list: list };
    return list;
  };

  /** Is a field there in a chapter? (on that chapter's version of the farm, and in its chapters) */
  FS.Areas.fieldThere = function (field, chapter) {
    const here = field.byMap[FS.Areas.mapFor('farm', chapter)];
    return !!here && FS.Chapters.matches(here.chapter, chapter);
  };

  /** Is a field fallow (resting: nothing can be planted) in a chapter? */
  FS.Areas.fieldFallow = function (field, chapter) {
    const here = field.byMap[FS.Areas.mapFor('farm', chapter)];
    return !!here && !!here.fallow && FS.Chapters.matches(here.fallow, chapter);
  };

  /** The first field (field 0): {col, row, cols, rows}. */
  FS.Areas.farmland = function () { return FS.Areas.fields()[0]; };

  /**
   * The edges layer: thin walls between squares. Each square's tile (from the "edges" tileset)
   * holds its top and left edges: tile = top + 4 * left, each one of
   *   0 none, 1 wall, 2 one-way: only crossed going down (top) or right (left),
   *   3 one-way: only crossed going up (top) or left (left).
   * Returns {width, height, data: [per square: top + 4 * left]} or null when the map has none.
   */
  FS.Areas.edges = function (mapKey) {
    const map = FS.Maps[mapKey];
    const layer = map.layers.filter(function (l) { return l.type === 'tilelayer' && l.name === 'edges'; })[0];
    const ts = (map.tilesets || []).filter(function (t) { return t.name === 'edges'; })[0];
    if (!layer || !ts) return null;
    const data = layer.data.map(function (g) { const v = g - ts.firstgid; return g && v >= 0 && v < 16 ? v : 0; });
    return data.some(function (v) { return v; }) ? { width: map.width, height: map.height, data: data } : null;
  };

  /**
   * Can something walk from square (ax, ay) to the next square (bx, by)? Only the edge between
   * them is looked at (not whether the squares themselves are walkable).
   */
  FS.Areas.edgeAllows = function (edges, ax, ay, bx, by) {
    if (!edges) return true;
    const at = function (x, y) { return x < 0 || y < 0 || x >= edges.width || y >= edges.height ? 0 : edges.data[y * edges.width + x]; };
    let state, forward;
    if (bx === ax && by === ay + 1) { state = at(bx, by) % 4; forward = true; }        // down: the lower square's top
    else if (bx === ax && by === ay - 1) { state = at(ax, ay) % 4; forward = false; }  // up: this square's top
    else if (by === ay && bx === ax + 1) { state = (at(bx, by) >> 2) % 4; forward = true; }   // right
    else if (by === ay && bx === ax - 1) { state = (at(ax, ay) >> 2) % 4; forward = false; }  // left
    else return true;
    return state === 0 || (state === 2 && forward) || (state === 3 && !forward);
  };
})(FarmSim);
