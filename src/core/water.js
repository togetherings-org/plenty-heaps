/**
 * water.js
 * ========
 * Fresh, brackish and salt water: which a square of water holds, now.
 *
 * The sea, the beaches, the lagoon and the island are salt. Inland water (a well, a pond) is fresh.
 * The river system (the creek from the waterfall in the swamp, under the bridge, down the river to
 * the sea) runs from fresh to brackish to salt, and where it changes moves:
 *
 *   - with the season, most of all: in the rains the river runs fresh almost to the sea; in the dry
 *     season the salt creeps up it, into the bridge's creek by the end of the Warm Season (never into
 *     the swamp's fields);
 *   - with the tide, a little: a few squares further up at high tide, down at low tide (the open
 *     coast's tide, the same for every map of the river).
 *
 * Each map of the river says where it is along it (map property riverStart: how many squares down
 * the river its top row is, counted from the waterfall); the river runs north to south, so a
 * square's place is riverStart + its row. A map's property water ("salt" or "fresh") says what its
 * water is when it isn't part of the river; without one, a map with a tide is salt and any other fresh.
 */
(function (FS) {
  'use strict';

  const KINDS = ['fresh', 'brackish', 'salt'];

  // Where the brackish water starts and where the salt starts (squares down the river), at mid tide,
  // at the start of each season. In between, they move evenly towards the next season's.
  const SEASON_LINES = {
    firstrain: { brackish: 60, salt: 98 },     // the end of the dry season: the salt is furthest up
    bigrain: { brackish: 104, salt: 124 },     // the rains flush it out
    harmattan: { brackish: 124, salt: 140 },   // the end of the rains: fresh almost to the sea
    warm: { brackish: 92, salt: 118 }          // dry again: the salt creeps back up
  };
  const TIDE_SHIFT = 4;                        // squares up the river for each tide level above the middle

  function prop(o, name, def) {
    const p = (o.properties || []).filter(function (x) { return x.name === name; })[0];
    return p ? p.value : def;
  }

  const Water = FS.Water = {
    KINDS: KINDS,
    SEASON_LINES: SEASON_LINES,
    TIDE_SHIFT: TIDE_SHIFT,

    /**
     * Where the river turns brackish and where it turns salt on a day, at a tide level (0-4, the open
     * coast's): {brackish, salt}, in squares down the river.
     */
    lines: function (day, level) {
      const C = FS.Config, seasons = C.SEASONS;
      const cal = FS.Calendar.of(day);
      const now = SEASON_LINES[cal.season], next = SEASON_LINES[seasons[(cal.seasonIndex + 1) % seasons.length]];
      const f = (cal.dayOfSeason - 1) / C.SEASON_DAYS;
      const shift = ((level === undefined || level === null ? 2 : level) - 2) * TIDE_SHIFT;
      return {
        brackish: Math.round(now.brackish + (next.brackish - now.brackish) * f - shift),
        salt: Math.round(now.salt + (next.salt - now.salt) * f - shift)
      };
    },

    /** Is this map part of the river (it has a riverStart)? */
    onRiver: function (map) { return prop(map, 'riverStart', null) !== null; },

    /**
     * What the water on a square of a map is: 'fresh', 'brackish' or 'salt'. lines: from
     * Water.lines (only needed on the river).
     */
    kind: function (map, x, y, lines) {
      const start = prop(map, 'riverStart', null);
      if (start !== null && lines) {
        const at = start + y;
        return at >= lines.salt ? 'salt' : at >= lines.brackish ? 'brackish' : 'fresh';
      }
      const set = prop(map, 'water', '');
      if (set === 'salt' || set === 'fresh') return set;
      return FS.MapView && FS.MapView.hasTide(map) ? 'salt' : 'fresh';
    },

    /** The lines now (state: the game's day and time), with the open coast's tide. */
    linesNow: function (day, minute) {
      return Water.lines(day, FS.Sky.tideLevel(day, minute));
    },

    /** Is a square of a built view water (painted water, or the sea at this tide)? */
    isWater: function (view, width, i) {
      const g = view.ground[i];
      if (!g) return false;
      const idx = (g & 0x1fffffff) - 1;
      const x = i % width, y = (i - x) / width;
      if (FS.MapView.depthAt(view, width, x, y) > 0) return true;
      return ((FS.Tiles.tide || {}).sea || []).indexOf(idx) !== -1;
    }
  };
})(FarmSim);
