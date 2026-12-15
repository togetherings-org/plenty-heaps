/**
 * mapView.js
 * ==========
 * What a map looks like right now. A map (Tiled JSON, from the map maker) has
 * three painted layers: ground, details (always under the player) and
 * overhead (always over); props (placed things that stand on the ground: see
 * the props functions below) and may also have:
 *
 *   - event layers (shown only sometimes): tile layers with a property `when` (see
 *     conditionMet) and `target` (the layer they draw on). Their tiles replace
 *     the target's tiles while the condition holds (rain puddles, flooded
 *     paths in the Big Rain, a season's painted look...).
 *   - a tide (map property tideStyle "blue" or "green", or a "tide" layer): each
 *     square of sand near the sea has a height (1-5); at tide level L (0-4) the
 *     squares with height <= L + 1 are under the sea. Heights are worked out
 *     from the map's shape (tideHeights: the painted sea is the sea at the
 *     lowest tide; the sand within tideStep x 4 squares of it floods as the tide
 *     rises), and squares painted on the tide layer keep their own height.
 *     The shore then has six looks, by how far a square is from the water's
 *     edge: dry sand (as painted); the swash zone, SWASH squares of wet sand
 *     that the waves wash up (the game moves the shallows and the foam up and
 *     down it: swashZone); 1 square of shallows where each wave starts (ankle
 *     deep); then wading (waist), swimming (neck: only once the player can
 *     swim) and the open sea (too deep), FS.Tiles.tide.band squares each (3).
 *     They're "block" autotiles (tools/build_tides.py) whose edges are drawn
 *     against the shallower look next to them.
 *     A calm shore (map property tideShore "foam", for a sheltered island or a
 *     river) has no waves: still water, foam along its edge (calmFoam), 1
 *     square of wet sand, then shallows, wading, swimming and the open sea, 2
 *     squares each (tideBand).
 *     A sandbar (object "sandbar", property covered: a tide level) is water
 *     that's wading deep below that level, swimming deep for two levels, then
 *     the open sea: a way across at low tide.
 *
 * Then, for the whole tile list:
 *   - the season's swap rules (FarmSim.Tiles.swaps: dry grass in the
 *     Harmattan...) change tiles everywhere;
 *   - autotiles (water...) are painted as one tile and drawn here with the
 *     right edge and corner pieces for their neighbours;
 *   - rows (heaps, fences...): a row tile next to others of its group, left or
 *     right, is drawn with its left end, middle or right end piece. Rows only
 *     join across, never up and down.
 *
 * Plain functions, no Phaser: the game (WorldScene) and the map maker's
 * preview both use it, and the tests run it in Node.
 *
 * Tile layers hold Tiled gids: tile number + 1 (0 = nothing), with Tiled's
 * flip flags in the top three bits (kept as they are).
 */
(function (FS) {
  'use strict';

  const FLIPS = 0xE0000000, MASK = 0x1FFFFFFF;
  // The painted layers, drawn in this order (props are drawn between details and overhead)
  const LAYERS = ['ground', 'details', 'overhead'];
  // Neighbour bits for autotiles: N, NE, E, SE, S, SW, W, NW
  const NEIGHBOURS = [[0, -1, 1], [1, -1, 2], [1, 0, 4], [1, 1, 8], [0, 1, 16], [-1, 1, 32], [-1, 0, 64], [-1, -1, 128]];

  /**
   * Chessboard distance (squares, diagonals count 1) from every square to the nearest square where
   * source(i) is true; 0 on those squares, 1e9 where there's none.
   */
  function chessDistance(w, h, source) {
    const n = w * h, d = new Int32Array(n).fill(1e9), q = new Int32Array(n);
    let head = 0, tail = 0;
    for (let i = 0; i < n; i++) if (source(i)) { d[i] = 0; q[tail++] = i; }
    while (head < tail) {
      const i = q[head++], x = i % w, y = (i - x) / w;
      for (let k = 0; k < 8; k++) {
        const nx = x + NEIGHBOURS[k][0], ny = y + NEIGHBOURS[k][1];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (d[j] > d[i] + 1) { d[j] = d[i] + 1; q[tail++] = j; }
      }
    }
    return d;
  }

  // The shore's looks, in the order of FS.Tiles.tide.looks; and how far up the beach the waves wash
  const LOOK = { wet: 0, shallows: 1, wading: 2, swimming: 3, open: 4 };
  const SWASH = 4;

  function index(g) { const i = (g & MASK) >>> 0; return i ? i - 1 : -1; }
  function flags(g) { return (g - (g & MASK)) >>> 0; }          // the top 3 bits, as a positive number
  function withIndex(g, idx) { return idx < 0 ? 0 : flags(g) + idx + 1; }

  function prop(obj, name, fallback) {
    const p = (obj.properties || []).filter(function (x) { return x.name === name; })[0];
    return p ? p.value : fallback;
  }

  /** The family name of each autotile tile number (the painted tile and its pieces). */
  let familyCache = null;
  function families() {
    if (familyCache && familyCache.src === FS.Tiles.autotiles) return familyCache.map;
    const map = {};
    Object.keys(FS.Tiles.autotiles || {}).forEach(function (name) {
      const a = FS.Tiles.autotiles[name];
      map[a.base] = name;
      a.table.forEach(function (i) { map[i] = name; });
    });
    familyCache = { src: FS.Tiles.autotiles, map: map };
    return map;
  }

  /** The row group of each row tile number: the painted (lone) tile and its three pieces. */
  let rowCache = null;
  function rowGroups() {
    if (rowCache && rowCache.src === FS.Tiles.rows) return rowCache.map;
    const map = {}, rows = FS.Tiles.rows || {};
    Object.keys(rows).forEach(function (base) {
      const r = rows[base];
      map[base] = r.group;
      map[r.left] = map[r.mid] = map[r.right] = r.group;
    });
    rowCache = { src: FS.Tiles.rows, map: map };
    return map;
  }

  const MapView = {
    LAYERS: LAYERS,
    index: index,
    flags: flags,

    /**
     * The piece of a row tile (FarmSim.Tiles.rows) to draw, given whether the squares to its left
     * and right are in the same row group. A tile that isn't a row is returned as it is.
     */
    rowPiece: function (idx, left, right) {
      const r = (FS.Tiles.rows || {})[idx];
      if (!r || (!left && !right)) return idx;
      return left && right ? r.mid : left ? r.right : r.left;
    },

    /** The row group a tile number belongs to (heaps: "heap"), or undefined. */
    rowGroup: function (idx) { return rowGroups()[idx]; },

    /**
     * Does a layer's condition hold? ctx: {season, rain, tide, night, chapter}.
     * Conditions: rain, dry, night, day, season:harmattan[,warm...], tide:3 or tide:0-1,
     * chapter:3, chapter:3+ or chapter:2-4 (the chapter of the player's life: data/chapters.js).
     * Several can be joined with & (all must hold).
     */
    conditionMet: function (when, ctx) {
      return String(when || '').split('&').every(function (part) {
        const w = part.trim();
        if (w === 'rain') return !!ctx.rain;
        if (w === 'dry') return !ctx.rain;
        if (w === 'night') return !!ctx.night;
        if (w === 'day') return !ctx.night;
        if (w.indexOf('season:') === 0) return w.slice(7).split(',').indexOf(ctx.season) !== -1;
        if (w.indexOf('chapter:') === 0) return !!FS.Chapters && FS.Chapters.matches(w.slice(8), ctx.chapter || 1);
        if (w.indexOf('tide:') === 0) {
          if (ctx.tide === undefined || ctx.tide === null) return false;
          const r = w.slice(5).split('-').map(Number);
          return ctx.tide >= r[0] && ctx.tide <= (r.length > 1 ? r[1] : r[0]);
        }
        return false;
      });
    },

    /** The map's tile layers by name. */
    layer: function (map, name) {
      return map.layers.filter(function (l) { return l.type === 'tilelayer' && l.name === name; })[0] || null;
    },

    // ------------------------------------------------------------- props
    // Props are things that stand on the ground (a hut, a tree, a fence post), placed in half squares
    // on the map's "props" object layer: each object's name is the prop (FarmSim.Tiles.props), its x
    // and y its top-left corner, with optional properties flip, nudge (front / back among props on
    // the same line), chapter and when (like event layers). They're drawn with the player and the
    // villagers in order of their base line (where they meet the ground): what's lower on screen
    // is in front. "flat" props are always under everyone, "over" props always over.

    /** The props placed on a map. */
    props: function (map) {
      const l = map.layers.filter(function (x) { return x.type === 'objectgroup' && x.name === 'props'; })[0];
      return l ? l.objects : [];
    },

    /** A placed prop's property. */
    propProp: function (o, name, def) {
      const p = (o.properties || []).filter(function (x) { return x.name === name; })[0];
      return p ? p.value : def;
    },

    /** Is a placed prop there now? ctx: as for build (its chapter and when). */
    propShown: function (o, ctx) {
      const ch = MapView.propProp(o, 'chapter', ''), when = MapView.propProp(o, 'when', '');
      if (ch && FS.Chapters && !FS.Chapters.matches(ch, ctx.chapter || 1)) return false;
      return !when || MapView.conditionMet(when, ctx);
    },

    /** A prop's tile for this season (the season's swap rules apply to props too). */
    propTile: function (idx, ctx) {
      const sw = (FS.Tiles.swaps || {})[ctx.season];
      return sw && sw[idx] !== undefined ? sw[idx] : idx;
    },

    /** Where a placed prop's base line is, in pixels down the map (its draw order). */
    propBase: function (o, def) { return o.y + (def.base !== undefined ? def.base : def.h * 16); },

    /**
     * A placed prop's solid squares as pixel boxes [{x, y}] (each 16 x 16, maybe on half squares),
     * flipped with it.
     */
    propSolid: function (o, def) {
      const flip = !!MapView.propProp(o, 'flip', false);
      return (def.solid || []).map(function (c) {
        return { x: o.x + (flip ? def.w - 1 - c[0] : c[0]) * 16, y: o.y + c[1] * 16 };
      });
    },

    /** The map squares a placed prop blocks: the square under the middle of each solid box. */
    propSquares: function (o, def) {
      return MapView.propSolid(o, def).map(function (b) { return [Math.floor((b.x + 8) / 16), Math.floor((b.y + 8) / 16)]; });
    },

    /** Is this a calm shore (map property tideShore "foam"): still water with foam at its edge, no waves? */
    calmShore: function (map) { return prop(map, 'tideShore', '') === 'foam'; },

    /** Does this map have a tide (a tide style, or a tide layer)? */
    hasTide: function (map) { return !!prop(map, 'tideStyle', '') || !!MapView.layer(map, 'tide'); },

    /**
     * Each square's tide height (1-5; 0 where the tide never comes) and the sandbars: {heights, bar}
     * (arrays, one per square; bar: the sandbar's level, 0 where there's none). The painted sea is the
     * sea at the lowest tide; sand within tideStep x 4 squares of it floods, tideStep squares more for
     * each level (1 on its own). Painted tide heights win.
     */
    tideHeights: function (map) {
      const w = map.width, h = map.height, n = w * h;
      const heights = new Array(n).fill(0), bar = new Array(n).fill(0);
      const T = FS.Tiles.tide || { sea: [], sand: [] };
      const sea = {}, sand = {};
      T.sea.forEach(function (i) { sea[i] = true; });
      T.sand.forEach(function (i) { sand[i] = true; });
      const ground = (MapView.layer(map, 'ground') || { data: [] }).data;
      const isSea = function (i) { return !!ground[i] && sea[index(ground[i])] === true; };
      const isSand = function (i) { return !!ground[i] && sand[index(ground[i])] === true; };
      if (prop(map, 'tideStyle', '')) {
        // Through the sand only (grass, rock and buildings stop the tide)
        const step = Math.max(1, prop(map, 'tideStep', 1)), d = new Int32Array(n).fill(1e9), q = new Int32Array(n);
        let head = 0, tail = 0;
        for (let i = 0; i < n; i++) if (isSea(i)) { d[i] = 0; q[tail++] = i; }
        while (head < tail) {
          const i = q[head++], x = i % w, y = (i - x) / w;
          for (let k = 0; k < 8; k++) {
            const nx = x + NEIGHBOURS[k][0], ny = y + NEIGHBOURS[k][1];
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const j = ny * w + nx;
            if (isSand(j) && d[j] > d[i] + 1) { d[j] = d[i] + 1; q[tail++] = j; }
          }
        }
        for (let i = 0; i < n; i++) if (d[i] > 0 && d[i] <= 4 * step) heights[i] = 1 + Math.ceil(d[i] / step);
        // Sandbars
        const objs = (map.layers.filter(function (l) { return l.name === 'objects'; })[0] || { objects: [] }).objects;
        objs.forEach(function (o) {
          if (o.type !== 'sandbar') return;
          const level = Math.max(1, Math.min(4, prop(o, 'covered', 2)));
          for (let y = Math.floor(o.y / 16); y < Math.ceil((o.y + o.height) / 16); y++) {
            for (let x = Math.floor(o.x / 16); x < Math.ceil((o.x + o.width) / 16); x++) {
              if (x >= 0 && y >= 0 && x < w && y < h) bar[y * w + x] = level;
            }
          }
        });
      }
      const tide = MapView.layer(map, 'tide'), first = MapView.tideFirstGid(map);
      if (tide && first) {
        for (let i = 0; i < n; i++) {
          const v = tide.data[i] - first + 1;
          if (v >= 1 && v <= 5) heights[i] = v;
        }
      }
      return { heights: heights, bar: bar, sea: isSea, sand: isSand };
    },

    /** How deep the water is on a square of a built view: 0 dry, 1 ankle, 2 waist, 3 neck, 4 too deep. */
    depthAt: function (view, width, x, y) {
      const g = view.ground[y * width + x];
      const f = g ? families()[index(g)] : undefined;
      const a = f && FS.Tiles.autotiles[f];
      if (!a || !a.water) return 0;
      return a.depth === undefined ? 4 : a.depth;
    },

    /** The first gid of the tide layer's tileset (heights 1-5 are firstgid .. firstgid + 4). */
    tideFirstGid: function (map) {
      const ts = (map.tilesets || []).filter(function (t) { return t.name === 'tide'; })[0];
      return ts ? ts.firstgid : null;
    },

    /**
     * The map as it looks for ctx {season, rain, tide, night}: {ground, details, overhead}, each an array
     * of gids (one per square). ctx.layers (optional): only these conditional layers are shown, always.
     */
    build: function (map, ctx) {
      const w = map.width, h = map.height, n = w * h;
      const out = {};
      LAYERS.forEach(function (name) {
        const l = MapView.layer(map, name);
        out[name] = l ? l.data.slice() : new Array(n).fill(0);
      });
      // 1. Event layers (shown only sometimes)
      map.layers.forEach(function (l) {
        if (l.type !== 'tilelayer' || prop(l, 'when') === undefined) return;
        const target = out[prop(l, 'target', 'ground')];
        if (!target) return;
        // ctx.layers (the map maker): show just these layers, whatever their conditions.
        if (ctx.layers ? ctx.layers.indexOf(l.name) === -1 : !MapView.conditionMet(prop(l, 'when'), ctx)) return;
        for (let i = 0; i < n; i++) if (l.data[i]) target[i] = l.data[i];
      });
      // 2. The sea at this tide, and the shore's looks
      if (MapView.hasTide(map) && ctx.tide !== undefined && ctx.tide !== null) out.swash = MapView.applyTide(map, ctx.tide, out.ground);
      // 3. The season's swap rules
      const swaps = (FS.Tiles.swaps || {})[ctx.season];
      if (swaps) {
        LAYERS.forEach(function (name) {
          const d = out[name];
          for (let i = 0; i < n; i++) {
            const to = d[i] ? swaps[index(d[i])] : undefined;
            if (to !== undefined) d[i] = withIndex(d[i], to);
          }
        });
      }
      // 4. Autotiles: the right piece for the neighbours (the ground as painted is kept for the waves)
      out.painted = out.ground.slice();
      const fam = families();
      if (Object.keys(fam).length) {
        LAYERS.forEach(function (name) {
          const d = out[name], src = d.slice();
          for (let i = 0; i < n; i++) {
            const f = src[i] ? fam[index(src[i])] : undefined;
            if (!f) continue;
            const x = i % w, y = (i - x) / w;
            let mask = 0;
            const joins = FS.Tiles.autotiles[f].joins || [];
            for (let k = 0; k < 8; k++) {
              const nx = x + NEIGHBOURS[k][0], ny = y + NEIGHBOURS[k][1];
              // Off the map counts as the same, so water reaches the map's edge without a shore.
              // Autotiles it joins count as the same too (deeper water draws its own edge).
              const nf = nx < 0 || ny < 0 || nx >= w || ny >= h ? f : (src[ny * w + nx] ? fam[index(src[ny * w + nx])] : undefined);
              if (nf === f || (nf !== undefined && joins.indexOf(nf) !== -1)) mask |= NEIGHBOURS[k][2];
            }
            d[i] = FS.Tiles.autotiles[f].table[mask] + 1;
          }
        });
      }
      // 5. Rows: lone row tiles become end and middle pieces next to others of their group
      const groups = rowGroups(), rows = FS.Tiles.rows || {};
      if (Object.keys(rows).length) {
        LAYERS.forEach(function (name) {
          const d = out[name], src = d.slice();
          for (let i = 0; i < n; i++) {
            const idx = src[i] ? index(src[i]) : -1;
            if (!rows[idx]) continue;
            const x = i % w, g = groups[idx];
            const left = x > 0 && !!src[i - 1] && groups[index(src[i - 1])] === g;
            const right = x < w - 1 && !!src[i + 1] && groups[index(src[i + 1])] === g;
            d[i] = MapView.rowPiece(idx, left, right) + 1;
          }
        });
      }
      return out;
    },

    /**
     * Put the sea at tide level `level` into a ground layer (gids, changed in place): the painted sea
     * and the flooded sand become water, then every square of sand and sea gets its look by how far it
     * is from the water's edge (dry sand stays as painted).
     */
    applyTide: function (map, level, ground) {
      const w = map.width, h = map.height, n = w * h;
      const t = MapView.tideHeights(map);
      // tideSize 0: still water (a creek above the tide), as painted, with its depths and banks
      const still = prop(map, 'tideSize', 1) === 0;
      const flooded = function (i) { return !still && t.heights[i] > 0 && t.heights[i] <= level + 1; };
      const water = new Array(n);
      for (let i = 0; i < n; i++) water[i] = t.sea(i) || !!t.bar[i] || flooded(i);
      const T = FS.Tiles.tide || {};
      const looks = (T.looks || {})[prop(map, 'tideStyle', '') || 'blue'];
      if (!looks) {
        // No looks in the tile list: the old way, one water autotile
        const a = (FS.Tiles.autotiles || {}).ocean;
        if (a) for (let i = 0; i < n; i++) if (water[i] && !t.sea(i)) ground[i] = a.base + 1;
        return null;
      }
      // A beach with waves: 4 squares of wet sand (the swash zone), 1 of shallows, then 3 of each depth.
      // A calm shore (tideShore "foam"): foam at the water's edge, 1 square of wet sand, 2 of each depth;
      // the land the tide covers is as deep as the tide is over it (1-2 levels: shallows; more: wading),
      // so wide, gently sloping flats (tideStep) stay shallow. Mud (tideStyle "mud") stays wet a while
      // after the tide leaves it (up to 2 levels above the water).
      const calm = MapView.calmShore(map), mud = prop(map, 'tideStyle', '') === 'mud';
      const band = Math.max(1, prop(map, 'tideBand', calm ? 2 : T.band || 3));
      const shallow = calm ? band : 1, swash = calm ? 1 : SWASH;
      const fromLand = chessDistance(w, h, function (i) { return !water[i]; });
      const fromWater = chessDistance(w, h, function (i) { return water[i]; });
      for (let i = 0; i < n; i++) {
        if (water[i]) {
          // The shallows at the edge, then wading, swimming and the open sea, `band` squares each
          const d = fromLand[i];
          let k = d <= shallow ? LOOK.shallows : Math.min(LOOK.open, LOOK.wading + Math.floor((d - shallow - 1) / band));
          if (calm && flooded(i) && !t.sea(i)) k = level + 2 - t.heights[i] <= 2 ? LOOK.shallows : LOOK.wading;
          if (t.bar[i]) k = Math.min(k, level < t.bar[i] ? LOOK.wading : level < t.bar[i] + 2 ? LOOK.swimming : LOOK.open);
          ground[i] = looks[k] + 1;
        } else if ((t.sand(i) || t.heights[i] > 0) &&
                   (fromWater[i] <= swash || (mud && !still && t.heights[i] > 0 && t.heights[i] <= level + 3))) {
          ground[i] = looks[LOOK.wet] + 1;
        }
      }
      return calm ? null : MapView.swashZone(map, water, fromWater, looks, ground);
    },

    /**
     * Where the waves wash up the beach: the edge's squares of shallows (where each wave starts) cut
     * into wave fronts 5-8 squares wide, and the wet sand behind each (up to SWASH squares up the beach).
     * {fronts: [{edges: [{x, y, side}], cells: [{i, d}]}], wet, shallows} - side: where the land is from the
     * edge square (the way the wave runs); d: how far up the beach the square is (1-SWASH).
     */
    swashZone: function (map, water, fromWater, looks, ground) {
      const w = map.width, h = map.height, n = w * h;
      const wet = looks[LOOK.wet] + 1, shallows = looks[LOOK.shallows] + 1;
      const isEdge = function (i) { return ground[i] === shallows; };
      const isWet = function (i) { return ground[i] === wet; };
      // The edge's squares, in chains along the shore (8 neighbours), cut into fronts
      const seen = new Uint8Array(n), frontOf = new Int32Array(n).fill(-1), fronts = [];
      let seed = 1;
      const rand = function () { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      for (let s = 0; s < n; s++) {
        if (seen[s] || !isEdge(s)) continue;
        // Walk the chain from one end: first find an end (a square with one edge neighbour), then follow it
        const chain = [], q = [s];
        seen[s] = 1;
        while (q.length) {
          const i = q.shift(), x = i % w, y = (i - x) / w;
          chain.push(i);
          for (let k = 0; k < 8; k++) {
            const nx = x + NEIGHBOURS[k][0], ny = y + NEIGHBOURS[k][1];
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const j = ny * w + nx;
            if (!seen[j] && isEdge(j)) { seen[j] = 1; q.push(j); }
          }
        }
        seed = 1 + (s * 7919) % 2147483646;
        let size = 0, f = null;
        chain.forEach(function (i) {
          if (!f || size <= 0) { f = { edges: [], cells: [] }; fronts.push(f); size = 5 + Math.floor(rand() * 4); }
          const x = i % w, y = (i - x) / w;
          // The side the land is on: a wet (or dry) neighbour, straight across
          let side = null;
          [[0, -1, 'north'], [0, 1, 'south'], [1, 0, 'east'], [-1, 0, 'west']].forEach(function (d) {
            const nx = x + d[0], ny = y + d[1];
            if (!side && nx >= 0 && ny >= 0 && nx < w && ny < h && !water[ny * w + nx]) side = d[2];
          });
          f.edges.push({ x: x, y: y, side: side });
          frontOf[i] = fronts.length - 1;
          size--;
        });
      }
      // Each square of wet sand belongs to the front whose edge is nearest
      const q = [];
      for (let i = 0; i < n; i++) if (frontOf[i] >= 0) q.push(i);
      for (let head = 0; head < q.length; head++) {
        const i = q[head], x = i % w, y = (i - x) / w;
        for (let k = 0; k < 8; k++) {
          const nx = x + NEIGHBOURS[k][0], ny = y + NEIGHBOURS[k][1];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (frontOf[j] < 0 && isWet(j)) {
            frontOf[j] = frontOf[i];
            fronts[frontOf[j]].cells.push({ i: j, d: fromWater[j] });
            q.push(j);
          }
        }
      }
      return { fronts: fronts.filter(function (f) { return f.edges.some(function (e) { return e.side; }); }), wet: wet, shallows: shallows };
    },

    /**
     * An autotile's piece for one square of a layer of painted (not yet joined) gids: for the waves,
     * which change a few squares at a time. src: the layer's painted gids; i: the square.
     */
    autotilePiece: function (src, w, h, i) {
      const fam = families();
      const f = src[i] ? fam[index(src[i])] : undefined;
      if (!f) return src[i];
      const x = i % w, y = (i - x) / w, joins = FS.Tiles.autotiles[f].joins || [];
      let mask = 0;
      for (let k = 0; k < 8; k++) {
        const nx = x + NEIGHBOURS[k][0], ny = y + NEIGHBOURS[k][1];
        const nf = nx < 0 || ny < 0 || nx >= w || ny >= h ? f : (src[ny * w + nx] ? fam[index(src[ny * w + nx])] : undefined);
        if (nf === f || (nf !== undefined && joins.indexOf(nf) !== -1)) mask |= NEIGHBOURS[k][2];
      }
      return FS.Tiles.autotiles[f].table[mask] + 1;
    },

    /** Is this tile number part of an autotile (water)? */
    isAutotile: function (idx) { return families()[idx] !== undefined; },

    /**
     * Where shore foam goes: water squares (ground autotile tiles) next to land, every third square
     * along a shore. Returns [{x, y, side}] with side = where the land is (north, south, east, west);
     * the foam sits in the water square, against that side.
     */
    shoreFoam: function (view, width, height) {
      const fam = families(), d = view.ground, out = [];
      const water = function (x, y) {
        if (x < 0 || y < 0 || x >= width || y >= height) return true;
        const g = d[y * width + x];
        const f = g ? fam[index(g)] : undefined;
        return f !== undefined && !!FS.Tiles.autotiles[f].water;
      };
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (!water(x, y)) continue;
          if (x % 3 === 1 && !water(x, y + 1)) out.push({ x: x, y: y, side: 'south' });
          if (x % 3 === 1 && !water(x, y - 1)) out.push({ x: x, y: y, side: 'north' });
          if (y % 3 === 1 && !water(x + 1, y)) out.push({ x: x, y: y, side: 'east' });
          if (y % 3 === 1 && !water(x - 1, y)) out.push({ x: x, y: y, side: 'west' });
        }
      }
      return out;
    },

    /**
     * The foam along a calm shore (calmShore): 3-square pieces along each straight stretch where the
     * water meets wet sand (not grass), overlapping so they cover it end to end, their foam on the square of wet sand beyond the
     * water. Returns [{x, y, side, run}]: the piece's 3x3 box (its top-left square), where the land is,
     * and which stretch it's on (the pieces of a stretch move together).
     */
    calmFoam: function (view, width, height) {
      const fam = families(), d = view.ground, out = [];
      const water = function (x, y) {
        if (x < 0 || y < 0 || x >= width || y >= height) return true;
        const g = d[y * width + x];
        const f = g ? fam[index(g)] : undefined;
        return f !== undefined && !!FS.Tiles.autotiles[f].water;
      };
      // Foam only where the water meets wet sand (not a grassy river bank, nor mud)
      const mud = (((FS.Tiles.tide || {}).looks || {}).mud || [])[0];
      const wet = function (x, y) {
        if (x < 0 || y < 0 || x >= width || y >= height) return false;
        const g = d[y * width + x];
        const f = g ? fam[index(g)] : undefined;
        return f !== undefined && FS.Tiles.autotiles[f].depth === 0 && FS.Tiles.autotiles[f].base !== mud;
      };
      let run = 0;
      // [side, the square of land next to a water square, along x?]
      [['north', 0, -1, true], ['south', 0, 1, true], ['west', -1, 0, false], ['east', 1, 0, false]].forEach(function (s) {
        const along = s[3], lines = along ? height : width, len = along ? width : height;
        for (let c = 0; c < lines; c++) {
          let start = -1;
          for (let a = 0; a <= len; a++) {
            const x = along ? a : c, y = along ? c : a;
            const edge = a < len && water(x, y) && wet(x + s[1], y + s[2]);
            if (edge && start < 0) start = a;
            if (!edge && start >= 0) {
              const L = a - start;
              if (L >= 2) {
                const k = Math.ceil(L / 3);
                for (let j = 0; j < k; j++) {
                  const p = start + (k === 1 ? (L - 3) / 2 : j * (L - 3) / (k - 1));
                  out.push(along ? { x: p, y: c - 1, side: s[0], run: run } : { x: c - 1, y: p, side: s[0], run: run });
                }
                run++;
              }
              start = -1;
            }
          }
        }
      });
      return out;
    },

    /** Turn a gid into Phaser's tile settings: {index (gid without flags), flipX, rotation}. */
    tileTransform: function (g) {
      const hz = !!(g & 0x80000000), vt = !!(g & 0x40000000), dg = !!(g & 0x20000000);
      let rotation = 0, flipX = false;
      // The same table as Phaser's Tiled parser (ParseGID).
      if (hz && vt && dg) { rotation = Math.PI / 2; flipX = true; }
      else if (hz && vt) { rotation = Math.PI; }
      else if (hz && dg) { rotation = Math.PI / 2; }
      else if (hz) { flipX = true; }
      else if (vt && dg) { rotation = 3 * Math.PI / 2; }
      else if (vt) { rotation = Math.PI; flipX = true; }
      else if (dg) { rotation = 3 * Math.PI / 2; flipX = true; }
      return { index: (g & MASK) >>> 0, flipX: flipX, rotation: rotation };
    }
  };

  FS.MapView = MapView;
})(FarmSim);
