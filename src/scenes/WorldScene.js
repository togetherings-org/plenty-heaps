/**
 * WorldScene.js
 * =============
 * ONE scene draws EVERY area (farm, village, house...). It is restarted with a
 * different area whenever the player walks through a door or exit, so adding
 * an area means adding a map and a line in data/areas.js - not new code.
 *
 * What it does:
 *   - builds the area from its map as it looks now (mapView.js: the season,
 *     rain and tide change some tiles), with collisions and objects, and
 *     updates it as the rain starts and stops and the tide comes and goes
 *   - places the player and villagers
 *   - moves the player from FarmSim.Controls (keyboard + touch, set by UIScene)
 *   - handles the action button: talk, gift, ship, sleep, read signs, farm
 *   - runs the clock, autosaves, and handles sleeping / passing out
 *
 * Drawing order (depth), back to front:
 *   0 ground  |  0.5 shore foam  |  1 heaps  |  2 crops  |  2.5 target cursor
 *   3 details  |  3.2 flat props (mats, shadows)  |  4+ characters, critters
 *   and props, sorted by where their feet (a prop's base line) are, so the
 *   player is hidden behind a hut and in front of it lower down  |  1000
 *   overhead (bridge decks, canopies)  |  1000.5 "over" props
 *
 * Characters are 16x32 sprites but only their FEET collide (Config.FEET_BOX),
 * so they can walk in front of things. Solid tiles on any painted layer, and
 * props' solid squares, block.
 */
(function (FS) {
  'use strict';

  const C = FS.Config;
  const T = C.TILE;
  // In the sea (ankle, waist, neck deep): rows of the character's 32-pixel frame the water hides, and how fast they go
  // The wash of colour over the water that shows what it is (FS.Water): [colour, opacity]
  const WATER_SHADE = { fresh: [0xc6f7ff, 0.3], brackish: [0xa58429, 0.34], salt: [0x18398c, 0.2] };
  const WAVE_HOLD = 600;                    // ms a calm shore's foam stays on its middle frame
  const WADE_HIDE = [0, 5, 7, 13];          // rows hidden: shallows (feet and ankles), wading (waist), swimming (neck)
  const WADE_SPEED = [1, 0.85, 0.65, 0.5];
  const DIRS = {
    down: { x: 0, y: 1 }, up: { x: 0, y: -1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 }
  };

  class WorldScene extends Phaser.Scene {
    constructor() { super('World'); }

    /**
     * data: { area, spawn }                 arrive at a named spawn point
     *       { area, resumeAt: {x, y, facing} }   continue a mid-day save
     *       morning: summary from FS.Day.endDay, to show after waking up
     */
    init(data) {
      this.areaKey = data.area;
      this.spawnName = data.spawn || null;
      this.resumeAt = data.resumeAt || null;
      this.morning = data.morning || null;
      this.firstLoad = !!data.firstLoad;
      this.arrivedByWarp = !!data.byWarp;
      this.warpOffset = data.offset || null;
      this.transitioning = false;
      this.minuteTimer = 0;
    }

    create() {
      const state = FS.Session.state;
      this.area = FS.Areas.get(this.areaKey);
      // The chapter of the player's life picks the map's version (maps-src/village@4.tmj) and
      // which objects and villagers are there (data/chapters.js)
      this.chapter = FS.State.chapter(FS.Session.state);
      this.mapKey = FS.Areas.mapFor(this.area.key, this.chapter);
      FS.currentArea = this.area;

      this.buildMap();
      this.buildObjects();
      this.wadeNpcs();
      this.createPlayer();
      this.setupCamera();

      // Listen for buttons pressed in the UI scene. Removed again when this
      // scene shuts down, or the old scene would keep reacting.
      FS.bus.on('action', this.onAction, this);
      this.events.once('shutdown', function () { FS.bus.off('action', this.onAction, this); }, this);

      // Ignore warps for a moment after arriving so the player can't bounce
      // straight back through a door they spawned next to.
      this.warpsArmedAt = this.time.now + 400;
      this.saveTimer = 0;

      // Save after moving between areas (cheap, and protects progress).
      if (this.arrivedByWarp) FS.Session.save();

      // Rain that has already watered today's field (quietly: the morning message says it's raining).
      this.checkRain(false);

      // Messages to show once the screen has faded in.
      this.time.delayedCall(350, this.showArrivalMessages, [], this);
    }

    // ===================================================================== MAP
    /** What the map depends on right now: season, rain, tide level, night. */
    mapConditions() {
      const state = FS.Session.state;
      const raw = FS.Maps[this.mapKey];
      return {
        season: FS.State.calendar(state).season,
        rain: this.area.outdoor && FS.State.isRaining(state),
        tide: FS.MapView.hasTide(raw) ? FS.Sky.tideLevel(state.day, state.time, this.area) : null,
        night: FS.Sky.light(state.day, state.time) < 0.5,
        chapter: this.chapter,
        // Where the river's water turns brackish and salt (FS.Water), on the river's maps
        water: FS.Water.onRiver(raw) ? FS.Water.linesNow(state.day, state.time) : null
      };
    }

    /**
     * Show what the water is, for now: a wash of colour over each square of water (fresh: clear pale
     * blue, brackish: muddy yellow, salt: deep blue).
     */
    drawWater() {
      if (!this.waterShade) this.waterShade = this.add.graphics().setDepth(0.4);
      const g = this.waterShade, raw = FS.Maps[this.mapKey], w = raw.width, lines = this.conditions.water;
      g.clear();
      if (!this.area.outdoor) return;
      for (let i = 0; i < this.view.ground.length; i++) {
        if (!FS.Water.isWater(this.view, w, i)) continue;
        const x = i % w, y = (i - x) / w;
        const c = WATER_SHADE[FS.Water.kind(raw, x, y, lines)];
        g.fillStyle(c[0], c[1]).fillRect(x * T, y * T, T, T);
      }
    }

    buildMap() {
      const raw = FS.Maps[this.mapKey];
      this.conditions = this.mapConditions();
      this.view = FS.MapView.build(raw, this.conditions);
      // Phaser gets the map as it looks now: the painted layers from the view, the objects, and
      // only the tile image's tileset (the collision and tide layers are read by FS.Areas; props
      // are drawn by buildProps).
      const view = this.view;
      const tileLayers = FS.MapView.LAYERS.map(function (name) {
        const l = FS.MapView.layer(raw, name) || { type: 'tilelayer', name: name, width: raw.width, height: raw.height,
          x: 0, y: 0, opacity: 1, visible: true };
        return Object.assign({}, l, { data: view[name] });
      });
      const data = Object.assign({}, raw, {
        layers: tileLayers.concat(raw.layers.filter(function (l) { return l.type === 'objectgroup' && l.name !== 'props'; })),
        tilesets: raw.tilesets.filter(function (t) { return t.name === 'tiles'; })
      });
      if (this.cache.tilemap.exists('view')) this.cache.tilemap.remove('view');
      this.cache.tilemap.add('view', { format: Phaser.Tilemaps.Formats.TILED_JSON, data: data });
      const map = this.map = this.make.tilemap({ key: 'view' });
      // 'tiles' = tileset name in the map, 'tiles' = the canvas texture made in BootScene (TileArt.js).
      const tileset = this.tileset = map.addTilesetImage('tiles', 'tiles');
      const solid = FS.Tiles.collides.map(FS.Tiles.gid);

      // Ground and details under the player, overhead over it (bridge decks, canopies)
      const DEPTH = { ground: 0, details: 3, overhead: 1000 };
      this.tileLayers = FS.MapView.LAYERS.map(function (name) { return map.createLayer(name, tileset, 0, 0).setDepth(DEPTH[name]); });
      this.groundLayer = this.tileLayers[0];
      // Solid tiles (the tile list's "solid") block movement on every layer.
      this.solidLayers = this.tileLayers;
      this.solidLayers.forEach(function (l) { l.setCollision(solid); });
      this.applySwimming();

      // The collision layer (optional): squares blocked or opened one by one,
      // whatever tiles are there. Blocked squares go on an invisible layer.
      const changes = this.collisionChanges = FS.Areas.collision(this.mapKey);
      this.blockedLayer = null;
      if (changes.block.length) {
        this.blockedLayer = map.createBlankLayer('blocked', tileset).setVisible(false);
        changes.block.forEach(function (c) { this.blockedLayer.putTileAt(1, c[0], c[1]); }, this);
        this.blockedLayer.setCollision(1);
      }
      this.openSquares();
      this.buildEdges();
      this.propBlockers = this.physics.add.staticGroup();
      this.propThings = [];
      this.buildProps();
      this.foam = [];
      this.placeFoam();
      this.waterShade = null;
      this.drawWater();
      this.animateTiles();

      // Rooms (interiors maps): the camera keeps to the room the player is in.
      this.rooms = FS.Areas.rooms(this.mapKey);
      this.room = null;

      // The fields: two runtime layers for soil and plants, drawn from state. Only the fields this
      // map (this chapter's version of the farm) has and that are there in this chapter.
      const mapKey = this.mapKey, chapter = this.chapter;
      this.fields = FS.Areas.findObject(this.mapKey, 'farmland')
        ? FS.Areas.fields().filter(function (d) { return d.maps.indexOf(mapKey) !== -1 && FS.Areas.fieldThere(d, chapter); })
        : [];
      this.plot = this.fields.length ? this.fields[0] : null;
      if (this.fields.length) {
        this.soilLayer = map.createBlankLayer('soil', tileset).setDepth(1);
        this.cropLayer = map.createBlankLayer('crops', tileset).setDepth(2);
        this.drawWholeField();
      }

      this.physics.world.setBounds(0, 0, map.widthInPixels, map.heightInPixels);
    }

    /**
     * The edges layer (FS.Areas.edges): thin invisible walls along the sides of squares, like a
     * cliff's edge. One-way edges (a ledge to jump down) only block the player coming from the
     * other side: only that face of the wall collides. Edges in a row become one long wall.
     */
    buildEdges() {
      const E = this.edges = FS.Areas.edges(this.mapKey);
      this.edgeGroup = null;
      if (!E) return;
      const group = this.edgeGroup = this.physics.add.staticGroup();
      const THICK = 4;
      const add = function (x, y, w, h, state, across) {
        const z = this.add.zone(x + w / 2, y + h / 2, w, h);
        group.add(z);
        const cc = z.body.checkCollision;
        // state 2: only crossed going down / right, so only the bottom / right face blocks
        if (state === 2) { if (across) cc.up = false; else cc.left = false; }
        if (state === 3) { if (across) cc.down = false; else cc.right = false; }
      }.bind(this);
      // Top edges, joined along each row
      for (let y = 0; y < E.height; y++) {
        let start = 0, run = 0;
        for (let x = 0; x <= E.width; x++) {
          const st = x < E.width ? E.data[y * E.width + x] % 4 : 0;
          if (st && st === run) continue;
          if (run) add(start * T, y * T - THICK / 2, (x - start) * T, THICK, run, true);
          start = x; run = st;
        }
      }
      // Left edges, joined down each column
      for (let x = 0; x < E.width; x++) {
        let start = 0, run = 0;
        for (let y = 0; y <= E.height; y++) {
          const st = y < E.height ? (E.data[y * E.width + x] >> 2) % 4 : 0;
          if (st && st === run) continue;
          if (run) add(x * T - THICK / 2, start * T, THICK, (y - start) * T, run, false);
          start = y; run = st;
        }
      }
    }

    /** Squares the collision layer opens: walkable whatever tiles are there. */
    openSquares() {
      this.collisionChanges.open.forEach(function (c) {
        this.solidLayers.forEach(function (l) {
          const t = l.getTileAt(c[0], c[1]);
          if (t && t.collides) { t.resetCollision(false); l.calculateFacesAt(c[0], c[1]); }
        });
      }, this);
    }

    /**
     * The props shown now (FS.MapView.props): each drawn from its tiles in a container, at the depth
     * of its base line (so characters are sorted with it), with its solid squares as invisible
     * walls. Built again when the season, rain, tide or night changes (a prop can be shown only
     * then, and the season changes its tiles).
     */
    buildProps() {
      this.propThings.forEach(function (c) { c.destroy(); });
      this.propThings = [];
      this.propBlockers.clear(true, true);
      this.propSquares = {};
      this.propTiles = [];
      const defs = FS.Tiles.props || {}, ctx = this.conditions, tex = this.textures.get('tiles');
      const cols = Math.floor(tex.getSourceImage().width / T);
      FS.MapView.props(FS.Maps[this.mapKey]).forEach(function (o) {
        const def = defs[o.name];
        if (!def || !FS.MapView.propShown(o, ctx)) return;
        const flip = !!FS.MapView.propProp(o, 'flip', false);
        const box = this.add.container(flip ? o.x + def.w * T : o.x, o.y);
        if (flip) box.setScale(-1, 1);
        def.layers.forEach(function (lay) {
          lay.forEach(function (idx, i) {
            if (idx < 0) return;
            const t = FS.MapView.propTile(idx, ctx), frame = 't' + t;
            if (!tex.has(frame)) tex.add(frame, 0, (t % cols) * T, Math.floor(t / cols) * T, T, T);
            box.add(this.add.image((i % def.w) * T, Math.floor(i / def.w) * T, 'tiles', frame).setOrigin(0, 0));
            this.propTiles.push(t + 1);
          }, this);
        }, this);
        const nudge = Number(FS.MapView.propProp(o, 'nudge', 0)) || 0;
        box.setDepth(def.kind === 'flat' ? 3.2 : def.kind === 'over' ? 1000.5 : 4 + (FS.MapView.propBase(o, def) + nudge / 100) / 10000);
        this.propThings.push(box);
        FS.MapView.propSolid(o, def).forEach(function (b) {
          const z = this.add.zone(b.x + T / 2, b.y + T / 2, T, T);
          this.propBlockers.add(z);
        }, this);
        FS.MapView.propSquares(o, def).forEach(function (q) { this.propSquares[q[0] + ',' + q[1]] = true; }, this);
      }, this);
    }

    /** Animate the tiles shown on the painted layers and on props. */
    animateTiles() {
      const view = this.view;
      FS.TileArt.use(FS.MapView.LAYERS.map(function (n) { return view[n]; }).concat([this.propTiles || []]));
    }

    /** Put a gid (with flip flags) on a square of a layer. */
    setCell(layer, x, y, g) {
      if (!g) { layer.removeTileAt(x, y); return; }
      const tr = FS.MapView.tileTransform(g);
      const tile = layer.putTileAt(tr.index, x, y);
      tile.flipX = tr.flipX;
      tile.rotation = tr.rotation;
    }

    /**
     * The season, rain or tide changed: redraw the squares that look different now. The player
     * is moved off any square that has become solid (water at a rising tide).
     */
    refreshMap() {
      const next = this.mapConditions();
      const c = this.conditions;
      const sameWater = JSON.stringify(next.water) === JSON.stringify(c.water);
      if (next.rain === c.rain && next.tide === c.tide && next.night === c.night && next.season === c.season && sameWater) return;
      this.conditions = next;
      const view = FS.MapView.build(FS.Maps[this.mapKey], next);
      const w = this.map.width;
      let groundChanged = false;
      FS.MapView.LAYERS.forEach(function (name, i) {
        const before = this.view[name], after = view[name], layer = this.tileLayers[i];
        for (let k = 0; k < after.length; k++) {
          if (before[k] === after[k]) continue;
          this.setCell(layer, k % w, Math.floor(k / w), after[k]);
          if (i === 0) groundChanged = true;
        }
      }, this);
      this.view = view;
      this.openSquares();
      this.buildProps();
      if (groundChanged) this.placeFoam();
      if (groundChanged || !sameWater) this.drawWater();
      if (groundChanged) this.wadeNpcs();
      this.animateTiles();
      const f = this.feet();
      const tx = Math.floor(f.x / T), ty = Math.floor(f.y / T);
      if (!this.isWalkableTile(tx, ty)) {
        const spot = this.nearestWalkable(tx, ty);
        if (spot) this.player.setPosition(spot.x * T + T / 2, spot.y * T + T / 2 - C.FEET_Y);
      }
    }

    nearestWalkable(tx, ty) {
      for (let r = 1; r < 12; r++) {
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) === r && this.isWalkableTile(tx + dx, ty + dy)) return { x: tx + dx, y: ty + dy };
          }
        }
      }
      return null;
    }

    /**
     * Shore foam along the water's edge (FarmSim.Tiles.shore), moving with the tide. A beach with waves
     * (FS.MapView.swashZone) has none: its water moves instead (startWaves). A calm shore
     * (FS.MapView.calmShore) has foam pieces along its edge that rise and fall like waves (startFoam).
     */
    placeFoam() {
      this.foam.forEach(function (s) { s.destroy(); });
      this.foam = [];
      this.waves = null;
      if (!this.area.outdoor || !FS.Tiles.shore) return;
      if (this.view.swash) { this.startWaves(this.view.swash); return; }
      if (FS.MapView.calmShore(this.map)) { this.startFoam(); return; }
      FS.MapView.shoreFoam(this.view, this.map.width, this.map.height).forEach(function (p) {
        const name = FS.Tiles.shore[p.side];
        if (!name || !FS.Tiles.objects[name]) return;
        const origin = { south: [0.5, 1, 0.5, 1], north: [0.5, 0, 0.5, 0], east: [1, 0.5, 1, 0.5], west: [0, 0.5, 0, 0.5] }[p.side];
        const s = this.add.sprite((p.x + origin[2]) * T, (p.y + origin[3]) * T, 'objects', name + '_0')
          .setOrigin(origin[0], origin[1]).setDepth(0.5);
        const n = FS.Tiles.objects[name].frames.length;
        s.anims.play({ key: 'obj-' + name, startFrame: (p.x + p.y) % n });
        this.foam.push(s);
      }, this);
    }

    /** A new wave's state: resting, to start after a random wait. */
    newWave(cells, foam) {
      const v = { cells: cells, foam: foam, covered: {}, r: 0, phase: 'rest', t: 0, wait: Math.random() * 2500, max: 2, stage: -1 };
      this.waveFrame(v, 3);
      return v;
    }

    /**
     * The waves: each wave front (5-8 squares of the shore) runs up the beach from its edge of shallows,
     * stops on the 3rd, 4th or 5th square (about as often each), and runs back; then the next comes. The
     * shallows follow it up the wet sand, and the wet sand shows again behind it.
     */
    startWaves(swash) {
      this.waves = swash.fronts.map(function (f) { return this.newWave(f.cells, []); }, this);
      this.swash = swash;
    }

    /**
     * A calm shore's foam (FS.MapView.calmFoam): 3-square pieces overlapping along each stretch of the
     * water's edge, on the wet sand beyond it. They don't move; each piece plays its frames on the
     * waves' timing (waveFrame), each with its own waits and speed: the first two as a wave comes in,
     * the third at its furthest, the last as it goes out.
     */
    startFoam() {
      const objs = FS.Tiles.objects;
      this.waves = [];
      FS.MapView.calmFoam(this.view, this.map.width, this.map.height).forEach(function (p) {
        const name = FS.Tiles.shore[p.side];
        if (!name || !objs[name]) return;
        const s = this.add.sprite(Math.round(p.x * T), Math.round(p.y * T), 'objects', name + '_0').setOrigin(0, 0).setDepth(0.5);
        this.foam.push(s);
        // Each piece is its own little wave, with its own timing
        const v = this.newWave([], [{ s: s, name: name, frames: objs[name].frames.length }]);
        v.calm = true;
        this.waves.push(v);
      }, this);
    }

    /** Show one of the foam's 4 frames on the whole wave. */
    waveFrame(v, stage) {
      if (v.stage === stage) return;
      v.stage = stage;
      v.foam.forEach(function (f) { f.s.setFrame(f.name + '_' + Math.floor(stage * f.frames / 4)); });
    }

    updateWaves(delta) {
      if (!this.waves) return;
      const w = this.map.width, h = this.map.height, view = this.view, sw = this.swash;
      const changed = [];
      this.waves.forEach(function (v) {
        v.t += delta;
        if (v.phase === 'rest' && v.t >= v.wait) {
          v.phase = 'up'; v.t = 0; v.max = 2 + Math.floor(Math.random() * 3);     // stops on the 3rd, 4th or 5th square
          v.dur = 800 + 260 * v.max;
          if (v.calm) { v.pace = 0.7 + Math.random() * 0.7; v.dur *= v.pace; }   // calm foam: each wave its own speed
        } else if (v.phase === 'up') {
          const p = Math.min(1, v.t / v.dur);
          v.r = v.max * (1 - (1 - p) * (1 - p));           // fast, then slowing as it climbs
          if (p >= 1) { v.phase = 'hold'; v.t = 0; }
        } else if (v.phase === 'hold' && v.t >= (v.calm ? WAVE_HOLD * v.pace : 220)) {
          v.phase = 'down'; v.t = 0; v.dur = (1100 + 340 * v.max) * (v.pace || 1);
        } else if (v.phase === 'down') {
          const p = Math.min(1, v.t / v.dur);
          v.r = v.max * (1 - p * p);                       // slow to start, then draining away
          if (p >= 1) { v.r = 0; v.phase = 'rest'; v.t = 0; v.wait = 300 + Math.random() * 1600; }
        }
        // The foam's frame by how far the wave has got: the first frame as it comes in, the next past
        // halfway, the third at its furthest, the last as it goes out (and while it rests)
        this.waveFrame(v, v.phase === 'up' ? (v.t < v.dur / 2 ? 0 : 1) : v.phase === 'hold' ? 2 : 3);
        v.cells.forEach(function (c) {
          const cover = c.d <= v.r + 0.15;
          if (!!v.covered[c.i] === cover) return;
          v.covered[c.i] = cover;
          view.painted[c.i] = cover ? sw.shallows : sw.wet;
          changed.push(c.i);
        });
      }, this);
      if (!changed.length) return;
      // Redraw the changed squares and their neighbours with the right edge pieces
      const redo = {};
      changed.forEach(function (i) {
        const x = i % w, y = (i - x) / w;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < w && ny < h) redo[ny * w + nx] = true;
        }
      });
      Object.keys(redo).forEach(function (k) {
        const i = +k, g = FS.MapView.autotilePiece(view.painted, w, h, i);
        if (g === view.ground[i]) return;
        view.ground[i] = g;
        this.setCell(this.groundLayer, i % w, Math.floor(i / w), g);
      }, this);
    }

    /**
     * Swimming water (neck deep) is solid until the player can swim (the flag canSwim: someone on the
     * island teaches them). The open sea always is.
     */
    applySwimming() {
      const T = FS.Tiles.tide, A = FS.Tiles.autotiles;
      if (!T || !T.looks) return;
      const pieces = [];
      Object.keys(T.looks).forEach(function (style) {
        const base = T.looks[style][3];
        Object.keys(A).forEach(function (k) {
          if (A[k].base === base) pieces.push(base + 1, ...A[k].table.map(function (i) { return i + 1; }));
        });
      });
      const solid = !FS.State.getFlag(FS.Session.state, 'canSwim');
      this.solidLayers.forEach(function (l) { l.setCollision(pieces, solid); });
    }

    /** The field square at map square (tx, ty): {f, def, c, r}, or null. */
    fieldAt(tx, ty) {
      for (let i = 0; i < this.fields.length; i++) {
        const d = this.fields[i];
        if (tx >= d.col && ty >= d.row && tx < d.col + d.cols && ty < d.row + d.rows) return { f: d.id, def: d, c: tx - d.col, r: ty - d.row };
      }
      return null;
    }

    /** Redraw one square of field f from the state. c, r are field coordinates. */
    drawFieldTile(f, c, r) {
      const state = FS.Session.state, d = FS.Areas.fields()[f];
      const tile = FS.Farming.tile(state, c, r, f);
      if (!tile || !d) return;
      const x = d.col + c, y = d.row + r;
      const soil = FS.Farming.soilFrame(tile, FS.Farming.tile(state, c - 1, r, f), FS.Farming.tile(state, c + 1, r, f));
      const plant = FS.Farming.plantFrame(tile);
      if (soil >= 0) this.soilLayer.putTileAt(FS.Tiles.gid(soil), x, y);
      else this.soilLayer.removeTileAt(x, y);
      if (plant >= 0) this.cropLayer.putTileAt(FS.Tiles.gid(plant), x, y);
      else this.cropLayer.removeTileAt(x, y);
    }

    /** A field square and the ones beside it (heaps join their neighbours into rows). */
    drawFieldAround(f, c, r) {
      for (let dc = -1; dc <= 1; dc++) this.drawFieldTile(f, c + dc, r);
    }

    /** Every field on this map. */
    drawWholeField() {
      this.fields.forEach(function (d) {
        for (let r = 0; r < d.rows; r++) for (let c = 0; c < d.cols; c++) this.drawFieldTile(d.id, c, r);
      }, this);
    }

    // ================================================================= OBJECTS
    /** Read the "objects" layer and set up warps, villagers and interactables. */
    buildObjects() {
      const A = FS.Areas;
      // The scene object is reused when it restarts in a new area, so every
      // list must be reset here.
      this.spawns = {};
      this.warpZones = [];
      this.interactables = [];   // {type, rect, obj}
      this.npcs = [];            // villager sprites
      this.carry = null; this.carryKey = null;   // the pot on the player's head (updateCarry)
      this.critters = [];        // wandering animals
      this.npcGroup = this.physics.add.staticGroup();   // villagers' feet

      A.objects(this.mapKey).forEach(function (o) {
        if (!A.inChapter(o, this.chapter)) return;     // only in some chapters (its "chapter" property)
        const type = A.objType(o);
        const cx = o.x + o.width / 2, cy = o.y + o.height / 2;

        if (type === 'spawn') {
          // A spawn can be several squares wide, to match a wide warp (see arrivalSquare)
          this.spawns[o.name] = { x: cx, y: cy, left: o.x, top: o.y,
            w: Math.max(1, Math.round(o.width / T)), h: Math.max(1, Math.round(o.height / T)), facing: A.prop(o, 'facing', 'down') };

        } else if (type === 'warp') {
          const zone = this.add.zone(cx, cy, o.width, o.height);
          this.physics.add.existing(zone, true);
          zone.warpBox = { left: o.x, top: o.y, w: Math.max(1, Math.round(o.width / T)), h: Math.max(1, Math.round(o.height / T)) };
          zone.warpTarget = A.prop(o, 'target');
          zone.warpSpawn = A.prop(o, 'spawn');
          // up / down / left / right: only taken while walking that way (any: as soon as it's touched)
          zone.warpDir = A.prop(o, 'direction', 'any') || 'any';
          this.warpZones.push(zone);

        } else if (type === 'npc') {
          // The villager stands with their feet on this spot. The sprite is
          // only a picture; a small invisible box at their feet blocks the player.
          const def = FS.Npcs.get(A.prop(o, 'npc'));
          if (!FS.Npcs.inChapter(def, this.chapter)) return;    // not in the village in this chapter
          const facing = A.prop(o, 'facing', 'down');
          const sprite = this.add.sprite(cx, cy - C.FEET_Y, FS.Npcs.textureKey(def, this.chapter), FS.CharacterArt.frame(facing));
          sprite.npcDef = def;
          sprite.homeFacing = facing;
          sprite.feetX = cx;
          sprite.feetY = cy;
          sprite.setDepth(4 + cy / 10000);
          if (def.carries) sprite.load = this.headLoad(def.carries, sprite, FS.Appearance.bodies.get(FS.Npcs.lookFor(def, this.chapter).body).headOffset || 0);
          this.npcs.push(sprite);
          const blocker = this.add.zone(cx, cy, 12, 10);
          this.npcGroup.add(blocker);

        } else if (type === 'critter') {
          this.addCritter(A.prop(o, 'kind', 'hen'), cx, cy);

        } else if (type === 'anim') {
          // An animated object (FarmSim.Tiles.objects), standing on the bottom of its box.
          const name = A.prop(o, 'sprite');
          if (FS.Tiles.objects[name]) {
            const bottom = o.y + o.height;
            this.add.sprite(cx, bottom, 'objects', name + '_0').setOrigin(0.5, 1)
              .setDepth(4 + bottom / 10000).anims.play('obj-' + name);
          }

        } else if (type === 'ship' || type === 'bed' || type === 'sign') {
          this.interactables.push({ type: type, obj: o, rect: new Phaser.Geom.Rectangle(o.x - 2, o.y - 2, o.width + 4, o.height + 4) });
        }
      }, this);
    }

    /** Standing frame for a facing (see CharacterArt.frame). */
    charFrame(facing) {
      return FS.CharacterArt.frame(facing);
    }

    // ================================================================== PLAYER
    createPlayer() {
      // Choose the starting position: a saved position, a spawn point, or
      // (as a fallback) the first spawn in the map.
      let x, y, facing;
      if (this.resumeAt && this.isWalkableTile(this.resumeAt.x, this.resumeAt.y)) {
        x = this.resumeAt.x * T + T / 2;
        y = this.resumeAt.y * T + T / 2;
        facing = this.resumeAt.facing;
      } else {
        const sp = this.spawns[this.spawnName] || this.spawns[Object.keys(this.spawns)[0]];
        FS.assert(sp, 'area "' + this.areaKey + '" has no spawn points');
        const at = this.arrivalPoint(sp, this.warpOffset);
        x = at.x; y = at.y; facing = sp.facing;
      }

      // Only the feet collide (Config.FEET_BOX), so the player can walk in
      // front of walls and trees. The sprite is placed so the feet sit on
      // the chosen spot.
      const fb = C.FEET_BOX;
      const p = this.player = this.physics.add.sprite(x, y - C.FEET_Y, 'char-player', 1);
      p.body.setSize(fb.w, fb.h, false);
      p.body.setOffset(fb.x, fb.y);
      p.setCollideWorldBounds(true);
      this.facing = facing || 'down';
      p.setFrame(this.charFrame(this.facing));

      this.solidLayers.forEach(function (l) { this.physics.add.collider(p, l); }, this);
      this.physics.add.collider(p, this.propBlockers);
      if (this.blockedLayer) this.physics.add.collider(p, this.blockedLayer);
      this.physics.add.collider(p, this.npcGroup);
      if (this.edgeGroup) this.physics.add.collider(p, this.edgeGroup);
      this.warpZones.forEach(function (zone) {
        this.physics.add.overlap(p, zone, function () { this.tryWarp(zone); }, null, this);
      }, this);

      // Target cursor: shows which field tile the action button will affect.
      this.cursor = this.add.rectangle(0, 0, T, T).setStrokeStyle(1, 0xffffff, 0.7).setDepth(2.5).setVisible(false);

      // Keep the saved position up to date (one object, updated in place).
      FS.Session.state.pos = { area: this.areaKey, x: 0, y: 0, facing: this.facing };
      this.updateSavedPosition();
    }

    /** Is a tile free to stand on (inside the map and not blocked)? */
    isWalkableTile(tx, ty) {
      if (tx < 0 || ty < 0 || tx >= this.map.width || ty >= this.map.height) return false;
      const layers = this.solidLayers.concat([this.blockedLayer]);
      if (!this.groundLayer) return true;
      if (this.propSquares && this.propSquares[tx + ',' + ty]) return false;
      for (let i = 0; i < layers.length; i++) {
        if (!layers[i]) continue;
        const t = layers[i].getTileAt(tx, ty);
        if (t && t.collides) return false;
      }
      return true;
    }

    /** The player's feet (centre of the collision box), in pixels. */
    feet() { return this.player.body.center; }

    /** The point just in front of the player, where actions happen. */
    targetPoint() {
      const f = this.feet(), d = DIRS[this.facing];
      return { x: f.x + d.x * 12, y: f.y + d.y * 12 };
    }

    updateSavedPosition() {
      const pos = FS.Session.state.pos, f = this.feet();
      if (!pos) return;  // null right after sleeping: wake up at home
      pos.x = Math.floor(f.x / T);
      pos.y = Math.floor(f.y / T);
      pos.facing = this.facing;
    }

    // ================================================================== CAMERA
    setupCamera() {
      const cam = this.cameras.main;
      cam.setZoom(C.WORLD_ZOOM);
      cam.setBackgroundColor('#101010');
      this.frameCamera(this.roomAtPlayer() || { x: 0, y: 0, width: this.map.widthInPixels, height: this.map.heightInPixels });
      cam.fadeIn(250, 0, 0, 0);
    }

    /** The room (of an interiors map) the player's feet are in, or null. */
    roomAtPlayer() {
      const f = this.feet();
      for (let i = 0; i < this.rooms.length; i++) {
        const r = this.rooms[i];
        if (f.x >= r.x && f.x < r.x + r.width && f.y >= r.y && f.y < r.y + r.height) return r;
      }
      return null;
    }

    /** Show only this rectangle: centred if it fits on screen, else followed. */
    frameCamera(rect) {
      const cam = this.cameras.main;
      const viewW = cam.width / cam.zoom, viewH = cam.height / cam.zoom;
      this.room = this.rooms.length ? rect : null;
      if (rect.width <= viewW && rect.height <= viewH) {
        cam.stopFollow();
        cam.removeBounds();
        cam.centerOn(rect.x + rect.width / 2, rect.y + rect.height / 2);   // small room: just centre it
      } else {
        cam.setBounds(rect.x, rect.y, rect.width, rect.height);
        cam.startFollow(this.player, true);
      }
    }

    // ================================================================== UPDATE
    update(time, delta) {
      const state = FS.Session.state;
      const uiBusy = FS.UI && FS.UI.busy;

      if (this.transitioning || uiBusy) {
        this.player.setVelocity(0, 0);
        this.player.anims.stop();
        this.player.setFrame(this.charFrame(this.facing));
      } else {
        this.movePlayer();
        this.runClock(delta, state);
      }

      this.player.setDepth(4 + this.feet().y / 10000);
      this.updateWaves(delta);
      this.wade();
      this.updateCarry();
      FS.TileArt.update(time);
      this.updateCritters(delta);
      if (!this.transitioning) this.updateSavedPosition();
      if (this.rooms.length) {
        const room = this.roomAtPlayer();
        if (room && room !== this.room) this.frameCamera(room);
      }
      this.updateCursor();
    }

    /**
     * In the sea, the player is in up to their ankles, waist or neck (FS.MapView.depthAt): the water hides
     * that much of them, and they're slower.
     */
    wade() {
      const f = this.feet();
      const d = this.depthAt(f.x, f.y);
      if (d === this.depth) return;
      this.depth = d;
      if (d) this.player.setCrop(0, 0, 16, 32 - WADE_HIDE[d]);
      else this.player.setCrop();
    }

    /** How deep the water is (0-3) at a point (pixels): the square under it. */
    depthAt(x, y) {
      const tx = Math.floor(x / T), ty = Math.floor(y / T);
      const inside = this.view && tx >= 0 && ty >= 0 && tx < this.map.width && ty < this.map.height;
      return inside ? Math.min(3, FS.MapView.depthAt(this.view, this.map.width, tx, ty)) : 0;
    }

    /** Villagers standing in water are in it up to their ankles, waist or neck too. */
    wadeNpcs() {
      this.npcs.forEach(function (s) {
        const d = this.depthAt(s.feetX, s.feetY);
        if (d) s.setCrop(0, 0, 16, 32 - WADE_HIDE[d]);
        else s.setCrop();
      }, this);
    }

    movePlayer() {
      const k = FS.Controls;
      let vx = (k.right ? 1 : 0) - (k.left ? 1 : 0);
      let vy = (k.down ? 1 : 0) - (k.up ? 1 : 0);

      if (vx !== 0 && vy !== 0) {      // diagonal: same speed as straight
        vx *= Math.SQRT1_2;
        vy *= Math.SQRT1_2;
      }
      const slow = WADE_SPEED[this.depth || 0];
      this.player.setVelocity(vx * C.PLAYER_SPEED * slow, vy * C.PLAYER_SPEED * slow);

      if (vx === 0 && vy === 0) {
        this.player.anims.stop();
        this.player.setFrame(this.charFrame(this.facing));
        return;
      }
      // Face the direction of movement. When moving diagonally, keep the
      // current facing if it's one of the two directions being pressed.
      const horiz = vx < 0 ? 'left' : vx > 0 ? 'right' : null;
      const vert = vy < 0 ? 'up' : vy > 0 ? 'down' : null;
      if (this.facing !== horiz && this.facing !== vert) this.facing = vert || horiz;
      this.player.anims.play('char-player-walk-' + this.facing, true);
    }

    /** Advance game time; save every few seconds; pass out at midnight. */
    runClock(delta, state) {
      this.minuteTimer += delta;
      let ticked = false;
      while (this.minuteTimer >= C.MS_PER_GAME_MINUTE) {
        this.minuteTimer -= C.MS_PER_GAME_MINUTE;
        state.time++;
        ticked = true;
      }
      if (ticked) {
        this.checkRain(true);
        this.refreshMap();
      }
      this.saveTimer += delta;
      if (this.saveTimer >= C.SAVE_EVERY_MS) {
        this.saveTimer = 0;
        FS.Session.saveIfChanged();
      }
      if (state.time >= C.DAY_END_MIN) this.sleep(true);
    }

    /** Once today's rain adds up to enough, the field is watered (weather.js). */
    checkRain(tell) {
      const state = FS.Session.state;
      if (!FS.State.rainHasWatered(state)) return;
      const n = FS.Farming.rainWater(state);
      if (!n) return;
      if (this.plot) this.drawWholeField();
      if (tell && this.area.outdoor) FS.UI.toast(FS.t('rain_watered'));
    }

    /** Show the white square on the field tile in front of the player. */
    updateCursor() {
      if (!this.plot || this.transitioning) { this.cursor.setVisible(false); return; }
      const t = this.targetPoint();
      const tx = Math.floor(t.x / T), ty = Math.floor(t.y / T);
      // Not on a fallow field: it's resting
      const at = this.fieldAt(tx, ty);
      const inField = !!at && FS.Farming.fieldState(FS.Session.state, at.f) === 'ok';
      this.cursor.setVisible(inField);
      if (inField) this.cursor.setPosition(tx * T + T / 2, ty * T + T / 2);
    }

    // ================================================================= ACTIONS
    /** The action button (Space / A). Decides what to do from what's in front. */
    onAction() {
      if (this.transitioning) return;
      const tp = this.targetPoint();

      // 1. A villager?
      const npc = this.npcs.find(function (s) {
        return Math.abs(s.feetX - tp.x) <= 12 && Math.abs(s.feetY - tp.y) <= 12;
      });
      if (npc) { this.interactNpc(npc); return; }

      // 2. An object (shipping bin, bed, sign)?
      const thing = this.interactables.find(function (it) { return it.rect.contains(tp.x, tp.y); });
      if (thing) {
        if (thing.type === 'ship') this.shipHeldItem();
        else if (thing.type === 'bed') this.askToSleep();
        else if (thing.type === 'sign') FS.UI.showDialogue([{ text: FS.t(FS.Areas.prop(thing.obj, 'text', '')) }]);
        return;
      }

      // 3. A water pot or calabash: filled at any water, poured on the field
      const held = FS.State.selectedItem(FS.Session.state);
      if (held && held.tool === 'vessel' && this.useVessel(held, Math.floor(tp.x / T), Math.floor(tp.y / T))) return;

      // 4. The field?
      if (this.plot) this.farmAction(Math.floor(tp.x / T), Math.floor(tp.y / T));
    }

    /**
     * Use a water pot or calabash on square (tx, ty): at water, fill it (fresh, brackish or salt,
     * FS.Water); on a field square, water it, if the water is fresh (salt hurts crops). Returns
     * whether it did something (or said why not).
     */
    useVessel(item, tx, ty) {
      const state = FS.Session.state, raw = FS.Maps[this.mapKey], w = raw.width;
      const slot = state.inventory[state.selected];
      const inside = tx >= 0 && ty >= 0 && tx < w && ty < raw.height;
      const name = FS.t('item_' + item.vessel).toLowerCase();
      if (inside && this.area.outdoor && FS.Water.isWater(this.view, w, ty * w + tx)) {
        const kind = FS.Water.kind(raw, tx, ty, this.conditions.water);
        slot.id = FS.Items.vessel(item.vessel, kind).id;
        FS.UI.toast(FS.t('msg_filled', { vessel: name, water: FS.t('water_' + kind) }));
        this.popEffect(tx, ty);
        return true;
      }
      const at = this.plot ? this.fieldAt(tx, ty) : null;
      if (!at) return false;
      if (!item.water) { FS.UI.toast(FS.t('msg_vessel_empty')); return true; }
      if (item.water !== 'fresh') { FS.UI.toast(FS.t('msg_salty_crops', { water: FS.t('water_' + item.water) })); return true; }
      const cost = C.ENERGY_COST.can || 0;
      if (state.energy < cost) { FS.UI.toast(FS.t('msg_no_energy')); return true; }
      if (FS.Farming.water(state, at.c, at.r, at.f) === 'watered') {
        state.energy -= cost;
        slot.id = FS.Items.vessel(item.vessel, null).id;
        this.swingEffect();
      }
      this.drawFieldAround(at.f, at.c, at.r);
      return true;
    }

    /**
     * A pot or calabash on someone's head: the player's while they hold one, a villager's if they
     * carry one (their "carries"). key: the item; char: the sprite; headOffset: how much lower their
     * head is (children).
     */
    headLoad(key, char, headOffset) {
      const it = FS.Items.get(key);
      const img = this.add.image(char.x, char.y, 'items', it.icon).setOrigin(0.5, 1);
      img.place = function () {
        img.setPosition(char.x, char.y - 9 + (headOffset || 0));
        img.setDepth(char.depth + 0.00005);
      };
      img.place();
      return img;
    }

    /** Show the pot or calabash on the player's head while they hold one. */
    updateCarry() {
      const item = FS.State.selectedItem(FS.Session.state);
      const key = item && item.tool === 'vessel' ? item.key : null;
      if (key !== this.carryKey) {
        if (this.carry) this.carry.destroy();
        this.carry = key ? this.headLoad(key, this.player, 0) : null;
        this.carryKey = key;
      }
      if (this.carry) this.carry.place();
    }

    farmAction(tx, ty) {
      const state = FS.Session.state;
      const at = this.fieldAt(tx, ty);
      const item = FS.State.selectedItem(state);
      const f = at ? at.f : 0, c = at ? at.c : -1, r = at ? at.r : -1;
      const tile = at ? FS.Farming.tile(state, c, r, f) : null;

      if (!tile) {
        // Only complain if they were clearly trying to farm.
        if (item && (item.kind === 'seed' || item.kind === 'tool')) FS.UI.toast(FS.t('msg_not_field'));
        return;
      }
      if (FS.Farming.fieldState(state, f) === 'fallow') {
        if (item && (item.kind === 'seed' || item.kind === 'tool')) FS.UI.toast(FS.t('msg_fallow'));
        return;
      }

      // Ripe crops are picked whatever is being held.
      if (FS.Farming.isRipe(tile)) {
        const res = FS.Farming.harvest(state, c, r, f);
        if (res.code === 'harvested') {
          FS.State.setFlag(state, 'firstHarvest');
          FS.UI.toast(FS.t('msg_harvest', { n: res.qty, item: FS.itemName(res.item) }));
          this.popEffect(tx, ty);
        } else if (res.code === 'bag_full') {
          FS.UI.toast(FS.t('msg_bag_full'));
        }
        this.drawFieldAround(f, c, r);
        return;
      }
      if (!item) return;

      let code = null;
      if (item.kind === 'tool') {
        const cost = C.ENERGY_COST[item.tool] || 0;
        if (state.energy < cost) { FS.UI.toast(FS.t('msg_no_energy')); return; }
        code = item.tool === 'hoe' ? FS.Farming.till(state, c, r, f) : FS.Farming.water(state, c, r, f);
        if (code === 'tilled' || code === 'cleared' || code === 'watered') state.energy -= cost;
        this.swingEffect();
      } else if (item.kind === 'seed') {
        code = FS.Farming.plant(state, c, r, item, f);
        if (code === 'planted') FS.State.removeFromSlot(state, state.selected, 1);
      }

      // Explain why nothing happened, when it's not obvious.
      if (code === 'need_tilled') FS.UI.toast(FS.t('msg_need_tilled'));
      else if (code === 'occupied' && item.kind === 'seed') FS.UI.toast(FS.t('msg_occupied'));
      else if (code === 'wrong_season') {
        FS.UI.toast(FS.t('msg_wrong_season', {
          item: FS.itemName(item.id),
          season: FS.t('season_' + FS.State.calendar(state).season)
        }));
      }
      this.drawFieldAround(f, c, r);
    }

    /** Put the whole held stack in the shipping bin. Paid overnight. */
    shipHeldItem() {
      const state = FS.Session.state;
      const item = FS.State.selectedItem(state);
      if (!item) { FS.UI.toast(FS.t('msg_ship_nothing')); return; }
      if (!item.sell) { FS.UI.toast(FS.t('msg_ship_cant', { item: FS.itemName(item.id) })); return; }
      const qty = state.inventory[state.selected].qty;
      const value = item.sell * qty;
      state.shipped = Math.min(state.shipped + value, FS.SaveCodec.LIMITS.shipped);
      FS.State.removeFromSlot(state, state.selected, qty);
      FS.State.setFlag(state, 'firstShipment');
      FS.UI.toast(FS.t('msg_shipped', { n: qty, item: FS.itemName(item.id), price: FS.Wallet.format('cowrie', value) }));
    }

    // ================================================================= PEOPLE
    interactNpc(sprite) {
      const state = FS.Session.state;
      const def = sprite.npcDef;
      const npcState = FS.State.npc(state, def.key);
      const name = FS.t('npc_' + def.key);

      // Turn to face the player.
      const opposite = { up: 'down', down: 'up', left: 'right', right: 'left' };
      sprite.setFrame(this.charFrame(opposite[this.facing]));
      const turnBack = function () { sprite.setFrame(this.charFrame(sprite.homeFacing)); }.bind(this);

      if (def.metFlag) FS.State.setFlag(state, def.metFlag);

      // Something they teach you, the first time you talk (Pa Brima: swimming)
      if (def.teaches && !FS.State.getFlag(state, def.teaches.flag)) {
        FS.State.setFlag(state, def.teaches.flag);
        FS.UI.showDialogue(def.teaches.lines.map(function (l) { return { name: name, text: FS.t(l) }; }), function () {
          turnBack();
          this.applySwimming();
        }.bind(this));
        return;
      }

      // Holding produce = give it as a gift (one gift per villager per day).
      const held = FS.State.selectedItem(state);
      if (held && held.kind === 'produce') {
        let text;
        if (npcState.gifted) {
          text = FS.t('gift_already');
        } else {
          const liked = def.likes.indexOf(held.key) !== -1;
          npcState.gifted = true;
          npcState.friend = Math.min(FS.Friendship.MAX, npcState.friend + (liked ? FS.Friendship.GIFT_LIKED : FS.Friendship.GIFT));
          FS.State.removeFromSlot(state, state.selected, 1);
          text = FS.t(liked ? 'gift_liked' : 'gift_ok', { item: FS.itemName(held.id) });
        }
        FS.UI.showDialogue([{ name: name, text: text }], turnBack);
        return;
      }

      // Otherwise, talk. The first chat each day raises friendship.
      if (!npcState.talked) {
        npcState.talked = true;
        npcState.friend = Math.min(FS.Friendship.MAX, npcState.friend + FS.Friendship.TALK);
      }
      const tier = FS.Friendship.tier(npcState.friend);
      const season = FS.State.calendar(state).season;
      // A chapter's own lines replace the usual ones (lines.chapter3: what they say in chapter 3)
      const byChapter = def.lines['chapter' + this.chapter];
      const lines = byChapter && byChapter.length ? byChapter : (def.lines[tier] || []).concat(def.lines[season] || []);
      // One line per day, so talking twice doesn't cycle through everything.
      const line = lines.length ? lines[(state.day + def.id) % lines.length] : null;

      FS.UI.showDialogue(line ? [{ name: name, text: FS.t(line) }] : [], function () {
        turnBack();
        if (def.shop) FS.UI.openShop(def.shop);
      });
    }

    // ========================================================= DOORS & SLEEP
    tryWarp(zone) {
      if (this.transitioning || this.time.now < this.warpsArmedAt) return;
      if (FS.UI && FS.UI.busy) return;
      if (zone.warpDir !== 'any' && !FS.Controls[zone.warpDir]) return;
      // Which square of a wide warp the player walked into, along it and across it, so they
      // arrive at the matching square of a wide spawn (arrivalPoint). Warps can sit on half squares.
      const b = zone.warpBox, f = this.feet();
      const dx = Math.min(b.w - 1, Math.max(0, Math.floor((f.x - b.left) / T)));
      const dy = Math.min(b.h - 1, Math.max(0, Math.floor((f.y - b.top) / T)));
      const along = b.w >= b.h;
      this.changeArea({ area: zone.warpTarget, spawn: zone.warpSpawn, byWarp: true,
        offset: { along: along ? dx : dy, across: along ? dy : dx } });
    }

    /**
     * Where to arrive on a spawn (the feet, in pixels): the middle of one of its squares. A
     * one-square spawn: its middle (spawns can sit on half squares). A wide one: the square
     * matching the one the player left a wide warp by (counted along each one's longer side, and
     * kept inside the spawn), or its middle square when not arriving by a warp. If that square
     * can't be stood on, the nearest one that can.
     */
    arrivalPoint(sp, offset) {
      const along = sp.w >= sp.h, n = along ? sp.w : sp.h, m = along ? sp.h : sp.w;
      const clamp = function (v, max) { return Math.min(max - 1, Math.max(0, v)); };
      const a = offset ? clamp(offset.along, n) : Math.floor((n - 1) / 2);
      const c = offset ? clamp(offset.across, m) : Math.floor((m - 1) / 2);
      const x = sp.left + ((along ? a : c) + 0.5) * T, y = sp.top + ((along ? c : a) + 0.5) * T;
      const tx = Math.floor(x / T), ty = Math.floor(y / T);
      if (!this.isWalkableTile(tx, ty)) {
        const spot = this.nearestWalkable(tx, ty);
        if (spot) return { x: spot.x * T + T / 2, y: spot.y * T + T / 2 };
      }
      return { x: x, y: y };
    }

    /** Fade out, then restart this scene in another area. */
    changeArea(data) {
      this.transitioning = true;
      this.player.setVelocity(0, 0);
      this.cameras.main.fadeOut(220, 0, 0, 0);
      this.cameras.main.once('camerafadeoutcomplete', function () {
        this.scene.restart(data);
      }, this);
    }

    askToSleep() {
      FS.UI.showMenu({
        title: FS.t('sleep_prompt'),
        options: [{ label: FS.t('yes') }, { label: FS.t('no') }],
        onPick: function (i) { if (i === 0) this.sleep(false); }.bind(this)
      });
    }

    /** End the day (in bed, or passed out at midnight), save, wake at home. */
    sleep(passedOut) {
      if (this.transitioning) return;
      const summary = FS.Day.endDay(FS.Session.state, { passedOut: passedOut });
      summary.saved = FS.Session.save();
      this.transitioning = true;
      this.player.setVelocity(0, 0);
      this.cameras.main.fadeOut(passedOut ? 900 : 600, 0, 0, 0);
      this.cameras.main.once('camerafadeoutcomplete', function () {
        this.scene.restart({ area: FS.Areas.HOME.area, spawn: FS.Areas.HOME.spawn, morning: summary });
      }, this);
    }

    // ================================================================ MESSAGES
    showArrivalMessages() {
      if (!FS.UI) return;
      const state = FS.Session.state;
      const pages = [];

      if (this.morning) {
        const m = this.morning, cal = FS.State.calendar(state);
        if (m.passedOut) pages.push({ text: FS.t('passed_out') });
        if (m.newChapter) {
          pages.push({ text: FS.t('chapter_later', { years: m.yearsLater }) });
          pages.push({ text: FS.t('chapter_start', { n: m.newChapter, title: FS.t('chapter_' + FS.Chapters.get(m.newChapter).key) }) });
        }
        if (m.newSeason) pages.push({ text: FS.t('season_start', { season: FS.t('season_' + m.newSeason) }) });
        let text = FS.t('morning', { day: cal.dayOfSeason, season: FS.t('season_' + cal.season) });
        if (m.earned > 0) text += ' ' + FS.t('morning_earned', { money: FS.Wallet.format('cowrie', m.earned) });
        if (m.rain) text += ' ' + FS.t('morning_rain');
        pages.push({ text: text });
        if (!m.saved) pages.push({ text: FS.t('save_failed') });
      }

      if (!FS.State.getFlag(state, 'introSeen')) {
        pages.push({ text: FS.t('intro_1') }, { text: FS.t('intro_2') });
        pages.push({ text: FS.t(FS.UI.touchEnabled ? 'intro_touch' : 'intro_keys') });
        FS.State.setFlag(state, 'introSeen');
      }

      if (pages.length) FS.UI.showDialogue(pages);
    }

    // ================================================================ EFFECTS
    /** A small sparkle when something is harvested. */
    popEffect(tx, ty) {
      const star = this.add.rectangle(tx * T + T / 2, ty * T + T / 2, 4, 4, 0xfff7a5).setDepth(900);
      this.tweens.add({ targets: star, y: star.y - 12, alpha: 0, duration: 400, onComplete: function () { star.destroy(); } });
    }

    /** A tiny "bob" so tool use feels responsive. */
    swingEffect() {
      this.tweens.add({ targets: this.player, scaleY: 0.92, duration: 60, yoyo: true });
    }

    // =============================================================== CRITTERS
    /**
     * Ambient animals (map objects of type "critter", property kind =
     * crab / hen / chick). They wander near where they were placed. They are
     * decoration only: not saved, and they don't block the player.
     */
    addCritter(kind, x, y) {
      const def = FS.CRITTERS[kind];
      if (!def) return;
      const feet = def.frameHeight / 2 - 3;    // feet near the bottom of the frame
      const s = this.add.sprite(x, y - feet, kind, FS.CharacterArt.frame('down'));
      s.critter = { kind: kind, home: { x: x, y: y }, feet: feet, speed: def.speed, dir: null, timer: 500 + Math.random() * 1500 };
      this.critters.push(s);
    }

    updateCritters(delta) {
      const dirs = ['down', 'up', 'left', 'right'];
      this.critters.forEach(function (s) {
        const c = s.critter;
        c.timer -= delta;
        if (c.timer <= 0) {
          // Alternate between pausing and walking a short way.
          c.dir = c.dir ? null : dirs[Math.floor(Math.random() * 4)];
          c.timer = c.dir ? 400 + Math.random() * 900 : 800 + Math.random() * 2200;
          if (c.dir) s.anims.play(c.kind + '-walk-' + c.dir, true);
          else { s.anims.stop(); s.setFrame(FS.CharacterArt.frame(s.lastDir || 'down')); }
        }
        if (c.dir) {
          const d = DIRS[c.dir], step = c.speed * delta / 1000;
          const nx = s.x + d.x * step, ny = s.y + c.feet + d.y * step;
          const far = Math.abs(nx - c.home.x) > 48 || Math.abs(ny - c.home.y) > 48;
          const fx = Math.floor((s.x) / T), fy = Math.floor((s.y + c.feet) / T), tx = Math.floor(nx / T), ty = Math.floor(ny / T);
          if (far || !this.isWalkableTile(tx, ty) || !FS.Areas.edgeAllows(this.edges, fx, fy, tx, ty)) {
            c.timer = 0;                       // blocked: stop and pick again
          } else {
            s.x = nx; s.y = ny - c.feet;
            s.lastDir = c.dir;
          }
        }
        s.setDepth(4 + (s.y + c.feet) / 10000);
      }, this);
    }
  }

  FS.WorldScene = WorldScene;
})(FarmSim);
