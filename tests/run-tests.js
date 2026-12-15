#!/usr/bin/env node
/**
 * run-tests.js
 * ============
 * Automated checks for the parts of the game that don't need a screen:
 * the save format, the farming rules, the overnight day logic, the calendar,
 * rain, sun, moon and tides, and how maps look (seasons, rain, tide, autotiles).
 *
 * Run from the project folder:   node tests/run-tests.js
 *
 * The most important test is "worst-case save fits in SCORM 1.2": it builds
 * the biggest possible save (every slot full, every tile planted, every flag
 * set) and checks it is under 4096 characters. Run the tests after changing
 * the save layout, the field size, or the number of villagers/flags/slots.
 */
'use strict';
const path = require('path');
const assert = require('assert');

// Load the game's engine-independent files in the same order as index.html.
const SRC = path.join(__dirname, '..', 'src');
[
  'namespace.js', 'config.js',
  'core/bitpack.js', 'core/rng.js', 'core/calendar.js',
  'data/registry.js', 'data/chapters.js', 'data/tiles.js', 'data/crops.js', 'data/items.js',
  'data/npcs.js', 'data/flags.js', 'data/currencies.js', 'data/appearance.js',
  'data/maps.js', 'data/areas.js', 'data/strings.js',
  'core/weather.js', 'core/sky.js', 'core/mapView.js', 'core/water.js',
  'core/gameState.js', 'core/farming.js', 'core/day.js',
  'core/saveCodec.js', 'core/storage.js', 'core/session.js', 'core/charRecolor.js'
].forEach(f => require(path.join(SRC, f)));

const FS = global.FarmSim;
const C = FS.Config;
let passed = 0, failed = 0;

function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message); }
}

/** Find a seed whose first day does (or doesn't) get any rain, to make tests predictable. */
function seedWithRain(day0Rain) {
  for (let s = 1; s < 10000; s++) if (FS.Weather.rainyDay(s, 0) === day0Rain) return s;
  throw new Error('no seed found');
}
/** A seed with no rain on any of the given days. */
function seedDryOn(days) {
  for (let s = 1; s < 100000; s++) if (days.every(d => !FS.Weather.rainyDay(s, d))) return s;
  throw new Error('no seed found');
}
const season = name => C.SEASONS.indexOf(name) * C.SEASON_DAYS;   // first day of a season (year 1)

console.log('\nBit packing');
test('bits round-trip, including full 32-bit values', () => {
  const w = new FS.BitPack.BitWriter();
  const vals = [[1, 1], [0, 1], [5, 3], [4294967295, 32], [123456, 17], [0, 8], [99, 7]];
  vals.forEach(v => w.write(v[0], v[1]));
  const r = new FS.BitPack.BitReader(w.finish());
  vals.forEach(v => assert.strictEqual(r.read(v[1]), v[0]));
});
test('writing a value too big for its bits throws', () => {
  assert.throws(() => new FS.BitPack.BitWriter().write(8, 3));
});
test('base64url round-trip for all byte lengths 0-20', () => {
  for (let n = 0; n <= 20; n++) {
    const bytes = []; for (let i = 0; i < n; i++) bytes.push((i * 37 + n) & 255);
    const text = FS.BitPack.bytesToBase64url(bytes);
    assert.ok(/^[A-Za-z0-9_-]*$/.test(text), 'only safe characters');
    assert.deepStrictEqual(FS.BitPack.base64urlToBytes(text), bytes);
  }
});

console.log('\nNew game');
test('new game has starting items and money', () => {
  const s = FS.State.newGame(42);
  assert.strictEqual(FS.Wallet.get(s, 'cowrie'), C.START_WALLET.cowrie);
  assert.strictEqual(s.look, null, 'new game has no look until the creation screen');
  assert.strictEqual(s.inventory.length, C.INVENTORY_SLOTS);
  assert.strictEqual(s.inventory[0].id, FS.Items.get('hoe').id);
  assert.strictEqual(s.farm.fields[0].tiles.length, s.farm.fields[0].cols * s.farm.fields[0].rows);
  const plot = FS.Areas.farmland();
  assert.strictEqual(s.farm.fields[0].cols, plot.cols);
});
test('every crop grows within the 5-bit growth limit', () => {
  FS.Crops.list.forEach(c => {
    assert.ok(c.growDays <= 30, c.key);
    assert.ok(c.regrowDays < c.growDays || c.regrowDays === 0, c.key + ' regrow');
    assert.ok(FS.Items.has(c.produce), c.key + ' produce item');
    [0, 1, 2, 3].forEach(st => assert.ok(typeof FS.Tiles.names['crop_' + c.key + '_' + st] === 'number',
      c.key + ' has growth pictures (the tiles crop_' + c.key + '_0 to _3)'));
    c.seasons.forEach(se => assert.ok(C.SEASONS.indexOf(se) !== -1, c.key + ': unknown season ' + se));
  });
});
test('every seed points to a real crop, every string exists', () => {
  FS.Items.list.forEach(i => {
    if (i.kind === 'seed') assert.ok(FS.Crops.has(i.crop), i.key);
    assert.notStrictEqual(FS.t('item_' + i.key), 'item_' + i.key, 'missing name for ' + i.key);
  });
  FS.Npcs.list.forEach(n => {
    assert.notStrictEqual(FS.t('npc_' + n.key), 'npc_' + n.key);
    Object.keys(n.lines).forEach(k => n.lines[k].forEach(line => assert.notStrictEqual(FS.t(line), line, line)));
  });
});
test('every warp in every map leads to a real area and spawn', () => {
  FS.Areas.list.forEach(area => {
    FS.Areas.objects(area.map).forEach(o => {
      if (FS.Areas.objType(o) !== 'warp') return;
      const target = FS.Areas.prop(o, 'target');
      assert.ok(FS.Areas.has(target), area.key + ': warp to unknown area ' + target);
      const spawn = FS.Areas.prop(o, 'spawn');
      assert.ok(FS.Areas.findObject(FS.Areas.get(target).map, 'spawn', spawn), area.key + ': missing spawn ' + spawn + ' in ' + target);
    });
  });
  assert.ok(FS.Areas.findObject(FS.Areas.get(FS.Areas.HOME.area).map, 'spawn', FS.Areas.HOME.spawn), 'home spawn');
});

console.log('\nFarming rules');
test('till, plant, water, grow, harvest maize', () => {
  const s = FS.State.newGame(seedWithRain(false));
  // Water by hand every day (rain may also water it - that's fine).
  assert.strictEqual(FS.Farming.plant(s, 0, 0, FS.Items.get('seed_maize')), 'need_tilled');
  assert.strictEqual(FS.Farming.till(s, 0, 0), 'tilled');
  assert.strictEqual(FS.Farming.plant(s, 0, 0, FS.Items.get('seed_maize')), 'planted');
  assert.strictEqual(FS.Farming.plant(s, 0, 0, FS.Items.get('seed_maize')), 'occupied');
  const maize = FS.Crops.get('maize');
  for (let d = 0; d < maize.growDays; d++) {
    FS.Farming.water(s, 0, 0);
    assert.ok(!FS.Farming.isRipe(FS.Farming.tile(s, 0, 0)));
    FS.Day.endDay(s);
  }
  assert.ok(FS.Farming.isRipe(FS.Farming.tile(s, 0, 0)), 'ripe after growDays watered days');
  const res = FS.Farming.harvest(s, 0, 0);
  assert.strictEqual(res.code, 'harvested');
  assert.strictEqual(FS.Farming.tile(s, 0, 0).crop, FS.CROP_NONE, 'maize does not regrow');
});
test('unwatered crops do not grow (in the dry season)', () => {
  const s = FS.State.newGame(1);
  s.day = season('harmattan');
  FS.Farming.till(s, 1, 1);
  FS.Farming.plant(s, 1, 1, FS.Items.get('seed_pepper'));
  s.farm.fields[0].tiles.forEach(t => { t.watered = false; });
  const before = FS.Farming.tile(s, 1, 1).growth;
  FS.Farming.growOvernight(FS.Farming.tile(s, 1, 1));
  assert.strictEqual(FS.Farming.tile(s, 1, 1).growth, before);
});
test('wrong-season seeds cannot be planted', () => {
  const s = FS.State.newGame(1); // starts in First Rain
  FS.Farming.till(s, 2, 2);
  assert.strictEqual(FS.Farming.plant(s, 2, 2, FS.Items.get('seed_pepper')), 'wrong_season');
});
test('regrowing crop stays planted after harvest', () => {
  const s = FS.State.newGame(1);
  FS.Farming.till(s, 3, 3);
  FS.Farming.plant(s, 3, 3, FS.Items.get('seed_krainkrain'));
  const t = FS.Farming.tile(s, 3, 3);
  t.growth = FS.Crops.get('krainkrain').growDays;
  assert.strictEqual(FS.Farming.harvest(s, 3, 3).code, 'harvested');
  assert.strictEqual(t.crop, FS.Crops.get('krainkrain').id);
  assert.ok(!FS.Farming.isRipe(t));
});
test('season change withers out-of-season crops', () => {
  const s = FS.State.newGame(1);
  FS.Farming.till(s, 0, 0); FS.Farming.plant(s, 0, 0, FS.Items.get('seed_maize'));      // First Rain, Big Rain
  FS.Farming.till(s, 1, 0); FS.Farming.plant(s, 1, 0, FS.Items.get('seed_cassava'));    // every season
  s.day = season('bigrain') - 1;
  assert.strictEqual(FS.Day.endDay(s).newSeason, 'bigrain');
  assert.strictEqual(FS.Farming.tile(s, 0, 0).crop, FS.Crops.get('maize').id, 'maize grows on into Big Rain');
  s.day = season('harmattan') - 1;
  const sum = FS.Day.endDay(s);
  assert.strictEqual(sum.newSeason, 'harmattan');
  assert.strictEqual(FS.Farming.tile(s, 0, 0).crop, FS.CROP_WITHERED);
  assert.strictEqual(FS.Farming.tile(s, 1, 0).crop, FS.Crops.get('cassava').id);
  assert.strictEqual(FS.Farming.till(s, 0, 0), 'cleared', 'hoe clears withered plant');
});
test('shipping pays out overnight, energy restores', () => {
  const s = FS.State.newGame(1);
  s.shipped = 120; s.energy = 3;
  const sum = FS.Day.endDay(s);
  assert.strictEqual(sum.earned, 120);
  assert.strictEqual(FS.Wallet.get(s, 'cowrie'), C.START_WALLET.cowrie + 120);
  assert.strictEqual(s.energy, C.MAX_ENERGY);
});

console.log('\nCalendar and rain');
test('four seasons of 12 days, starting with First Rain', () => {
  assert.deepStrictEqual(C.SEASONS, ['firstrain', 'bigrain', 'harmattan', 'warm']);
  assert.strictEqual(FS.Calendar.yearDays(), 48);
  assert.deepStrictEqual(FS.Calendar.of(0), { seasonIndex: 0, season: 'firstrain', dayOfSeason: 1, dayOfYear: 1, year: 1 });
  assert.deepStrictEqual(FS.Calendar.of(30), { seasonIndex: 2, season: 'harmattan', dayOfSeason: 7, dayOfYear: 31, year: 1 });
  assert.strictEqual(FS.Calendar.of(48).year, 2);
});
test('rain comes in spells; the rainy seasons are much wetter than the dry ones', () => {
  const days = {};
  C.SEASONS.forEach(se => { days[se] = 0; });
  for (let seed = 1; seed <= 40; seed++) {
    for (let d = 0; d < 48; d++) {
      const spells = FS.Weather.spells(seed, d);
      spells.forEach(sp => {
        assert.ok(sp.start >= 0 && sp.end <= 1440 && sp.end > sp.start, 'spell inside the day');
        assert.strictEqual(sp.start % 10, 0, 'starts on a 10-minute mark');
      });
      if (spells.length) days[FS.Calendar.season(d)]++;
    }
  }
  const pct = se => days[se] / (40 * 12);
  assert.ok(pct('firstrain') > 0.45 && pct('firstrain') < 0.75, 'First Rain ' + pct('firstrain'));
  assert.ok(pct('bigrain') > 0.75, 'Big Rain ' + pct('bigrain'));
  assert.ok(pct('harmattan') < 0.1, 'Harmattan ' + pct('harmattan'));
  assert.ok(pct('warm') < 0.25, 'Warm Season ' + pct('warm'));
  // Dry-season rain is always short, so it never waters the crops.
  for (let seed = 1; seed <= 300; seed++) {
    for (let d = season('harmattan'); d < season('warm'); d++) assert.ok(!FS.Weather.watered(seed, d), 'harmattan rain waters');
  }
});
test('rain waters the field only after 4 hours (storms count double)', () => {
  const W = FS.Weather;
  // A made-up day: a 3-hour shower, then a 30-minute storm.
  const spells = W.spells, key = [];
  W.spells = () => [{ start: 600, end: 780, heavy: false }, { start: 900, end: 930, heavy: true }];
  try {
    assert.strictEqual(W.rainMinutes(1, 5, 700), 100);
    assert.ok(!W.watered(1, 5, 899), '3 hours is not enough');
    assert.ok(!W.watered(1, 5, 915), '3 h 30 min (a storm counts double) is not enough yet');
    assert.ok(W.watered(1, 5, 930), '3 h + 30 min of storm = 4 h');
    assert.ok(W.isRainingAt(1, 5, 700) && !W.isRainingAt(1, 5, 800));
    // The field: watered by the day's rain, even after bedtime
    const s = FS.State.newGame(1); s.day = 5; s.time = 700;
    FS.Farming.till(s, 0, 0);
    assert.ok(!FS.Farming.tile(s, 0, 0).watered, 'not yet');
    FS.Farming.plant(s, 0, 0, FS.Items.get('seed_cassava'));
    FS.Day.endDay(s);
    assert.strictEqual(FS.Farming.tile(s, 0, 0).growth, 1, 'grew: the rain (after bedtime) watered it');
  } finally { W.spells = spells; }
});

console.log('\nSun, moon and tides');
test('sunrise and sunset at Lungi, to the minute (DESIGN.md)', () => {
  const hm = m => { const r = Math.round(m); return String(Math.floor(r / 60)).padStart(2, '0') + ':' + String(r % 60).padStart(2, '0'); };
  const table = {
    1: ['06:13', '06:35', '12:49', '19:03', '19:25'], 7: ['06:12', '06:35', '12:54', '19:13', '19:36'],
    13: ['06:23', '06:45', '12:59', '19:13', '19:35'], 19: ['06:22', '06:43', '12:46', '18:50', '19:10'],
    25: ['06:22', '06:43', '12:37', '18:30', '18:51'], 31: ['06:39', '07:02', '12:50', '18:39', '19:02'],
    37: ['06:51', '07:13', '13:06', '19:00', '19:21'], 43: ['06:36', '06:57', '13:00', '19:04', '19:25']
  };
  Object.keys(table).forEach(d => {
    const s = FS.Sky.sun(Number(d));
    assert.deepStrictEqual([s.firstLight, s.sunrise, s.noon, s.sunset, s.dark].map(hm), table[d], 'day of year ' + d);
  });
  assert.strictEqual(FS.Sky.light(6, 13 * 60), 1, 'midday is light');
  assert.strictEqual(FS.Sky.light(6, 22 * 60), 0, 'night is dark');
  const tw = FS.Sky.light(6, 19 * 60 + 25);
  assert.ok(tw > 0 && tw < 1, 'twilight is in between');
});
test('an 11-day moon; tides every 13 h 12 min, biggest at full and new moon', () => {
  assert.strictEqual(FS.Sky.moonAge(0, 0), 0, 'full at the start');
  assert.strictEqual(FS.Sky.moonLit(0, 0), 1);
  assert.ok(FS.Sky.moonLit(5, 12 * 60) < 0.01, 'new after 5 and a half days');
  assert.strictEqual(FS.Sky.moonAge(11, 0), 0, 'full again after 11 days');
  // High tides 13 h 12 min apart, 2 h 24 min later each day
  const h0 = FS.Sky.highTides(0), h1 = FS.Sky.highTides(1);
  assert.deepStrictEqual(h0, [0, 792]);
  assert.strictEqual(h1[0], 144, 'the next day\'s first high tide is 2 h 24 min later');
  assert.strictEqual(FS.Sky.tideLevel(0, 0), 4, 'high tide at full moon: level 4');
  assert.strictEqual(FS.Sky.tideLevel(0, 396), 0, 'low tide 6 h 36 min later: level 0');
  // Neaps at half moon: smaller range
  const neap = Math.abs(FS.Sky.tideHeight(2, 18 * 60)), spring = Math.abs(FS.Sky.tideHeight(0, 0));
  assert.ok(FS.Sky.tideRange(2, 18 * 60) < 0.8 && FS.Sky.tideRange(0, 0) > 1.2, 'neap ' + neap + ' spring ' + spring);
  // Up a creek: later and smaller
  assert.ok(FS.Sky.tideLevel(0, 0, { tideDelay: 0, tideSize: 0.5 }) <= 3, 'half-size tide never reaches the top level');
  assert.strictEqual(FS.Sky.tideHeight(0, 60, { tideDelay: 60, tideSize: 1 }), FS.Sky.tideHeight(0, 0));
});

console.log('\nHow maps look');
const T0 = FS.Tiles;
function testMap(w, h, extra) {
  const m = { width: w, height: h, layers: [], tilesets: [{ name: 'tiles', firstgid: 1 }, { name: 'collision', firstgid: 100001 }, { name: 'tide', firstgid: 100003 }], properties: [] };
  ['ground', 'details', 'overhead'].forEach(n => m.layers.push({ name: n, type: 'tilelayer', data: new Array(w * h).fill(n === 'ground' ? T0.idx('grass') + 1 : 0) }));
  (extra || []).forEach(l => m.layers.push(l));
  return m;
}
test('layers shown only in the rain, a season or at a tide', () => {
  const MV = FS.MapView;
  assert.ok(MV.conditionMet('rain', { rain: true }) && !MV.conditionMet('rain', { rain: false }));
  assert.ok(MV.conditionMet('season:harmattan,warm', { season: 'warm' }) && !MV.conditionMet('season:harmattan', { season: 'warm' }));
  assert.ok(MV.conditionMet('tide:0-1', { tide: 1 }) && !MV.conditionMet('tide:0-1', { tide: 2 }) && !MV.conditionMet('tide:3', {}));
  assert.ok(MV.conditionMet('rain&night', { rain: true, night: true }) && !MV.conditionMet('rain&night', { rain: true }));
  const puddle = T0.idx('sand') + 1;
  const m = testMap(3, 2, [{ name: 'puddles', type: 'tilelayer', data: [0, puddle, 0, 0, 0, 0],
    properties: [{ name: 'when', value: 'rain' }, { name: 'target', value: 'ground' }] }]);
  assert.strictEqual(MV.build(m, { season: 'firstrain', rain: true }).ground[1], puddle);
  assert.strictEqual(MV.build(m, { season: 'firstrain', rain: false }).ground[1], T0.idx('grass') + 1);
});
test('season swap rules change tiles everywhere, keeping flips', () => {
  const m = testMap(2, 1);
  m.layers[0].data[1] = (0x80000000 + T0.idx('grass') + 1);          // flipped left-right
  const v = FS.MapView.build(m, { season: 'harmattan' });
  const to = T0.swaps.harmattan[T0.idx('grass')];
  assert.ok(to !== undefined, 'the Harmattan has a rule for grass');
  assert.strictEqual(v.ground[0], to + 1);
  assert.strictEqual(v.ground[1], 0x80000000 + to + 1, 'still flipped');
  assert.strictEqual(FS.MapView.build(m, { season: 'firstrain' }).ground[0], T0.idx('grass') + 1);
});
test('autotiles: 47 pieces, chosen by the neighbours; the sea follows the tide', () => {
  const ocean = T0.autotiles.ocean;
  assert.strictEqual(new Set(ocean.table).size, 47);
  assert.ok(ocean.table.every(i => T0.collides.indexOf(i) !== -1), 'water pieces are solid');
  const o = ocean.base + 1;
  const m = testMap(3, 3);
  [0, 1, 2].forEach(i => { m.layers[0].data[i] = o; });                // the top row is sea
  const v = FS.MapView.build(m, {});
  assert.strictEqual(v.ground[1], ocean.table[1 | 2 | 4 | 64 | 128] + 1, 'sea above (off the map), sea left and right, land below');
  assert.strictEqual(v.ground[4], T0.idx('grass') + 1, 'land stays land');
  // A tide layer: the middle row floods from level 1 (height 2), the bottom row only at level 4 (height 5)
  m.layers.push({ name: 'tide', type: 'tilelayer', data: [0, 0, 0, 100004, 100004, 100004, 100007, 100007, 100007] });
  const low = FS.MapView.build(m, { tide: 0 }), mid = FS.MapView.build(m, { tide: 2 }), high = FS.MapView.build(m, { tide: 4 });
  const depth = (v, i) => FS.MapView.depthAt(v, 3, i % 3, Math.floor(i / 3));
  assert.ok(depth(low, 0) > 0 && depth(low, 4) === 0, 'low tide: dry');
  assert.ok(depth(mid, 4) > 0 && depth(mid, 7) === 0, 'mid tide');
  assert.ok(depth(high, 7) > 0, 'high tide: all sea');
  // Foam sits on the water's edge, facing the land
  const foam = FS.MapView.shoreFoam(low, 3, 3);
  assert.deepStrictEqual(foam, [{ x: 1, y: 0, side: 'south' }]);
  assert.deepStrictEqual(FS.MapView.shoreFoam(high, 3, 3), [], 'no shore when it is all sea');
});
test('the tide: heights from the map\'s shape, the shore\'s six looks, the waves, sandbars', () => {
  const MV = FS.MapView, looks = T0.tide.looks.blue, sand = T0.idx('sand') + 1, sea = T0.tide.sea[0] + 1;
  // 3 columns x 24 rows: sand rows 0-11, sea rows 12-23
  const W = 3, H = 24, m = testMap(W, H);
  for (let i = 0; i < W * H; i++) m.layers[0].data[i] = i < 12 * W ? sand : sea;
  m.properties.push({ name: 'tideStyle', type: 'string', value: 'blue' });
  assert.ok(MV.hasTide(m));
  const t = MV.tideHeights(m), hAt = y => t.heights[y * W + 1];
  assert.deepStrictEqual([hAt(6), hAt(7), hAt(8), hAt(9), hAt(10), hAt(11), hAt(12)], [0, 0, 5, 4, 3, 2, 0], 'one row a level, the painted sea below');
  m.properties.push({ name: 'tideStep', type: 'int', value: 2 });
  assert.deepStrictEqual([3, 4, 5, 6, 7, 8, 9, 10, 11].map(y => MV.tideHeights(m).heights[y * W]), [0, 5, 5, 4, 4, 3, 3, 2, 2], 'two rows a level');
  m.properties.pop();
  // The looks by distance from the water's edge: low tide, edge between rows 11 and 12. 4 squares of
  // wet sand (the waves wash up them), 1 of shallows, then wading, swimming and open sea, 3 each
  const v = MV.build(m, { tide: 0 }), fam = i => MV.index(v.ground[i * W + 1]);
  const look = y => looks.findIndex(b => T0.autotiles[Object.keys(T0.autotiles).find(k => T0.autotiles[k].base === b)].table.concat([b]).indexOf(fam(y)) !== -1);
  assert.deepStrictEqual([7, 8, 11, 12, 13, 15, 16, 18, 19, 23].map(look), [-1, 0, 0, 1, 2, 2, 3, 3, 4, 4], 'dry, wet x4, shallows, wading x3, swimming x3, open');
  assert.deepStrictEqual([12, 13, 16, 19].map(y => MV.depthAt(v, W, 1, y)), [1, 2, 3, 4], 'ankle, waist, neck, too deep');
  assert.ok(T0.collides.indexOf(T0.autotiles.tide_blue_open.table[255]) !== -1 && T0.collides.indexOf(T0.autotiles.tide_blue_swimming.table[255]) === -1, 'only the open sea is solid (the game makes swimming water solid until you can swim)');
  // The shallows' top edge (wet sand to the north); deeper water counts as the same (no edge)
  assert.strictEqual(v.ground[12 * W + 1] - 1, T0.autotiles.tide_blue_shallows.table[255 & ~(1 | 2 | 128)]);
  // The swash zone: the waves start at the shallows and wash up the 4 squares of wet sand
  assert.strictEqual(v.swash.fronts.length, 1);
  assert.deepStrictEqual(v.swash.fronts[0].edges.map(e => [e.x, e.y, e.side]), [[0, 12, 'north'], [1, 12, 'north'], [2, 12, 'north']]);
  assert.deepStrictEqual(v.swash.fronts[0].cells.filter(c => c.i % W === 1).map(c => [Math.floor(c.i / W), c.d]).sort((p, q) => p[0] - q[0]), [[8, 4], [9, 3], [10, 2], [11, 1]]);
  // A wave covering a square: its piece is worked out from its neighbours
  const painted = v.painted.slice();
  painted[11 * W + 1] = v.swash.shallows;
  assert.strictEqual(MV.autotilePiece(painted, W, H, 11 * W + 1) - 1, T0.autotiles.tide_blue_shallows.table[255 & ~(1 | 2 | 128 | 4 | 8 | 64 | 32)], 'a wave front square: wet sand on 3 sides');
  // A wide beach: fronts of 5 to 8 squares
  const wide = testMap(40, 6);
  for (let i = 0; i < 240; i++) wide.layers[0].data[i] = i < 120 ? sand : sea;
  wide.properties.push({ name: 'tideStyle', type: 'string', value: 'blue' });
  const fronts = MV.build(wide, { tide: 0 }).swash.fronts.map(f => f.edges.length);
  assert.ok(fronts.slice(0, -1).every(n => n >= 5 && n <= 8) && fronts.reduce((a, b) => a + b) === 40, String(fronts));
  // High tide: the water's edge 4 rows up
  const hi = MV.build(m, { tide: 4 });
  assert.ok(MV.depthAt(hi, W, 1, 8) === 1 && MV.depthAt(hi, W, 1, 7) === 0);
  // Grass stops the tide
  m.layers[0].data[10 * W + 1] = T0.idx('grass') + 1;
  assert.strictEqual(MV.tideHeights(m).heights[10 * W + 1], 0);
  m.layers[0].data[10 * W + 1] = sand;
  // A calm shore: no waves; 1 square of wet sand, then 2 of each depth; foam along the edge, on the wet sand
  const cm = testMap(10, 20);
  for (let i = 0; i < 200; i++) cm.layers[0].data[i] = i < 100 ? sand : sea;
  cm.properties.push({ name: 'tideStyle', type: 'string', value: 'blue' }, { name: 'tideShore', type: 'string', value: 'foam' });
  const cv = MV.build(cm, { tide: 0 }), cl = y => looks.findIndex(b => T0.autotiles[Object.keys(T0.autotiles).find(k => T0.autotiles[k].base === b)].table.concat([b]).indexOf(MV.index(cv.ground[y * 10 + 4])) !== -1);
  assert.ok(MV.calmShore(cm) && !cv.swash, 'no waves');
  assert.deepStrictEqual([8, 9, 10, 11, 12, 13, 14, 15, 16].map(cl), [-1, 0, 1, 1, 2, 2, 3, 3, 4], 'dry, wet, shallows x2, wading x2, swimming x2, open');
  const foam = MV.calmFoam(cv, 10, 20);
  assert.deepStrictEqual(foam.map(p => [Math.round(p.x * 16), p.y, p.side]), [[0, 9, 'north'], [37, 9, 'north'], [75, 9, 'north'], [112, 9, 'north']], 'pieces overlapping along the edge, from the wet sand down');
  // A sandbar: water everywhere in its box, wading deep below its level, swimming for two levels, then
  // the open sea - but never deeper than its distance from the shore
  const bm = testMap(21, 21);
  for (let i = 0; i < 21 * 21; i++) bm.layers[0].data[i] = sea;
  bm.properties.push({ name: 'tideStyle', type: 'string', value: 'blue' });
  for (let i = 0; i < 21 * 6; i++) bm.layers[0].data[i] = sand;      // a beach along the top
  bm.layers.push({ name: 'objects', type: 'objectgroup', objects: [{ type: 'sandbar', x: 9 * 16, y: 0, width: 3 * 16, height: 21 * 16, properties: [{ name: 'covered', value: 2 }] }] });
  const at = (L, y) => MV.depthAt(MV.build(bm, { tide: L }), 21, 10, y);
  assert.deepStrictEqual([0, 1, 2, 3, 4].map(L => at(L, 18)), [2, 2, 3, 3, 4], 'far out on the bar');
  assert.strictEqual(MV.depthAt(MV.build(bm, { tide: 4 }), 21, 9, 1), 1, 'by the shore: shallows');
  assert.strictEqual(MV.depthAt(MV.build(bm, { tide: 0 }), 21, 3, 18), 4, 'beside the bar: the open sea');

});
test('mangrove flats: as deep as the tide over them, mud stays wet; still creeks; fresh, brackish and salt; pots', () => {
  const MV = FS.MapView, W = FS.Water, mud = T0.idx('mud') + 1, sea = T0.tide.sea[0] + 1, looks = T0.tide.looks.mud;
  const fam = b => T0.autotiles[Object.keys(T0.autotiles).find(k => T0.autotiles[k].base === b)];
  const look = (v, y) => looks.findIndex(b => fam(b).table.concat([b]).indexOf(MV.index(v.ground[y * 3 + 1])) !== -1);
  // 3 x 24: mud rows 0-11, the creek rows 12-23; 3 squares a level, so the flats are 12 squares wide
  const m = testMap(3, 24);
  for (let i = 0; i < 72; i++) m.layers[0].data[i] = i < 36 ? mud : sea;
  m.properties.push({ name: 'tideStyle', type: 'string', value: 'mud' }, { name: 'tideShore', type: 'string', value: 'foam' },
    { name: 'tideStep', type: 'int', value: 3 });
  const high = MV.build(m, { tide: 4 }), low = MV.build(m, { tide: 0 });
  assert.deepStrictEqual([0, 3, 6, 9, 11].map(y => look(high, y)), [1, 1, 2, 2, 2], 'high tide: shallows up the flats, wading lower down, never deeper');
  assert.deepStrictEqual([0, 5, 6, 11].map(y => look(low, y)), [-1, -1, 0, 0], 'low tide: the lower flats are wet mud, the upper dry');
  assert.deepStrictEqual(MV.calmFoam(low, 3, 24), [], 'no foam on mud');
  m.properties.push({ name: 'tideSize', type: 'float', value: 0 });
  const still = MV.build(m, { tide: 4 });
  assert.deepStrictEqual([10, 11, 12].map(y => look(still, y)), [-1, 0, 1], 'still water (tideSize 0): no tide, a square of wet mud');
  // Fresh, brackish, salt: the lines move with the season (furthest up at the end of the dry season) and the tide
  const dry = W.lines(0, 2), dryHigh = W.lines(0, 4), wet = W.lines(2 * FS.Config.SEASON_DAYS, 2);
  assert.deepStrictEqual(dry, W.SEASON_LINES.firstrain, 'mid tide at the start of First Rain');
  assert.ok(dryHigh.brackish === dry.brackish - 2 * W.TIDE_SHIFT && dryHigh.salt === dry.salt - 2 * W.TIDE_SHIFT, 'high tide: further up');
  assert.ok(wet.brackish > dry.brackish + 40, 'after the rains the river is fresh much further down');
  assert.ok(dry.brackish >= 48 + 2 * W.TIDE_SHIFT, 'the swamp (the river\'s first 48 squares) stays fresh even at a spring high tide');
  const river = testMap(3, 60); river.properties.push({ name: 'riverStart', type: 'int', value: 50 });
  assert.deepStrictEqual([0, 12, 50].map(y => W.kind(river, 1, y, dry)), ['fresh', 'brackish', 'salt']);
  assert.strictEqual(W.kind(m, 1, 20, dry), 'salt', 'a map with a tide and no river: salt');
  assert.strictEqual(W.kind(testMap(3, 3), 1, 1, dry), 'fresh', 'inland: fresh');
  const well = testMap(3, 3); well.properties.push({ name: 'water', type: 'string', value: 'salt' });
  assert.strictEqual(W.kind(well, 1, 1, dry), 'salt', 'or as the map says');
  assert.ok(W.isWater(low, 3, 12 * 3 + 1) && !W.isWater(low, 3, 1), 'water squares');
  // Pots and calabashes: one for each water, and empty
  ['pot', 'calabash'].forEach(v => [null].concat(W.KINDS).forEach(k => {
    const it = FS.Items.vessel(v, k);
    assert.ok(it && it.tool === 'vessel' && it.vessel === v && it.water === k, v + ' of ' + k);
    assert.ok(FS.t('item_' + it.key) !== 'item_' + it.key, 'named');
  }));
});
test('flip flags become Phaser rotations like Phaser\'s own Tiled reader', () => {
  const tt = FS.MapView.tileTransform;
  assert.deepStrictEqual(tt(5), { index: 5, flipX: false, rotation: 0 });
  assert.deepStrictEqual(tt(0x80000000 + 5), { index: 5, flipX: true, rotation: 0 });
  assert.deepStrictEqual(tt(0xA0000000 + 5), { index: 5, flipX: false, rotation: Math.PI / 2 });   // rotated right
  assert.deepStrictEqual(tt(0xC0000000 + 5), { index: 5, flipX: false, rotation: Math.PI });
});

console.log('\nSave format');
test('a played game round-trips exactly', () => {
  const s = FS.State.newGame(123456789);
  FS.Farming.till(s, 4, 2); FS.Farming.plant(s, 4, 2, FS.Items.get('seed_maize'));
  FS.Farming.till(s, 5, 2); FS.Farming.water(s, 5, 2);
  s.pos = { area: 'village', x: 21, y: 11, facing: 'left' };
  s.selected = 3; s.wallet[0] = 5432; s.shipped = 77; s.time = 845;
  FS.State.setLook(s, { body: 'f', skin: 's6', hair: 'cornrows', hairColor: 'auburn', face: 'blush', top: 'gara_shirt', topColor: 'plum', bottom: 'lappa', bottomColor: 'orange', shoes: 'boots', shoesColor: 'gold' });
  FS.State.npc(s, 'kadi').friend = 230; FS.State.npc(s, 'kadi').talked = true;
  FS.State.setFlag(s, 'metKadi');
  const back = FS.SaveCodec.decode(FS.SaveCodec.encode(s));
  assert.deepStrictEqual(back, s);
});
test('start-of-day save (no position) round-trips', () => {
  const s = FS.State.newGame(9);
  FS.Day.endDay(s);
  assert.deepStrictEqual(FS.SaveCodec.decode(FS.SaveCodec.encode(s)), s);
});
test('a damaged save is rejected, not loaded', () => {
  const text = FS.SaveCodec.encode(FS.State.newGame(5));
  const damaged = text.substr(0, 10) + (text[10] === 'A' ? 'B' : 'A') + text.substr(11);
  assert.throws(() => FS.SaveCodec.decode(damaged), /checksum/);
  assert.throws(() => FS.SaveCodec.decode(text.substr(0, text.length - 6)));
});
test('WORST-CASE save fits in SCORM 1.2 (4096 chars)', () => {
  const s = FS.State.newGame(4294967295);
  s.day = 65535; s.time = 1439; s.wallet = s.wallet.map(() => FS.Currencies.MAX); s.shipped = FS.SaveCodec.LIMITS.shipped;
  // Every part at its highest id
  const A = FS.Appearance, most = {};
  A.LOOK_FIELDS.forEach(f => { most[f[0]] = A[f[1]].list.filter(e => e.id < (1 << f[2])).reduce((a, e) => (e.id > a.id ? e : a)).key; });
  most.body = 'f';
  FS.State.setLook(s, most);
  s.energy = C.MAX_ENERGY; s.pos = { area: 'village', x: 255, y: 255, facing: 'right' };
  s.inventory = s.inventory.map(() => ({ id: 255, qty: 99 }));
  s.farm.fields[0].tiles.forEach(t => { t.tilled = true; t.watered = true; t.crop = 30; t.growth = 31; });
  s.npcs.forEach(n => { n.friend = 1000; n.talked = true; n.gifted = true; });
  s.flags = s.flags.map(() => true);
  const text = FS.SaveCodec.encode(s);
  const pct = Math.round(text.length / C.SCORM_MAX_CHARS * 100);
  console.log('       worst case: ' + text.length + ' chars (' + pct + '% of 4096), field ' +
    s.farm.fields[0].cols + 'x' + s.farm.fields[0].rows + ', ' + s.inventory.length + ' slots, ' +
    s.npcs.length + ' villagers, ' + s.flags.length + ' flags');
  const fresh = FS.SaveCodec.encode(FS.State.newGame(1));
  console.log('       new game:   ' + fresh.length + ' chars');
  assert.ok(text.length <= C.SCORM_MAX_CHARS, 'save too big: ' + text.length);
});
test('format headroom: even 64 villagers + 256 flags + 31 slots fit', () => {
  const s = FS.State.newGame(1);
  while (s.npcs.length < 64) s.npcs.push({ friend: 1000, talked: true, gifted: true });
  while (s.flags.length < 255) s.flags.push(true);
  while (s.inventory.length < 31) s.inventory.push({ id: 255, qty: 99 });
  while (s.wallet.length < 15) s.wallet.push(FS.Currencies.MAX);
  s.farm.fields[0].tiles.forEach(t => { t.tilled = true; t.watered = true; t.crop = 30; t.growth = 31; });
  const len = FS.SaveCodec.encode(s).length;
  console.log('       stretched worst case: ' + len + ' chars');
  assert.ok(len <= C.SCORM_MAX_CHARS);
});
test('loading an old save after adding villagers/flags/slots upgrades it', () => {
  const s = FS.State.newGame(3);
  const text = FS.SaveCodec.encode(s);
  // Simulate the game having grown since the save was made.
  const oldSlots = C.INVENTORY_SLOTS;
  C.INVENTORY_SLOTS = oldSlots + 2;
  try {
    const back = FS.SaveCodec.decode(text);
    assert.strictEqual(back.inventory.length, oldSlots + 2);
  } finally { C.INVENTORY_SLOTS = oldSlots; }
});

test('a save from an older test version is refused (kind "older"), so a new farm starts', () => {
  // Saved by the version-1 code (before the game was released, old formats aren't kept)
  const v1 = 'AQAGeTIAAy0AAGEgAAGSQYGwKAQIEBFBAsGAAAAAAAAYJAAAAMIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACPAAACoAA5g';
  let err = null;
  try { FS.SaveCodec.decode(v1); } catch (e) { err = e; }
  assert.ok(err && err.kind === 'older', err && err.message);
  assert.notStrictEqual(FS.t('save_problem_older'), 'save_problem_older');
});

console.log('\nMoney');
test('wallet: add, spend, never negative, plural text', () => {
  const s = FS.State.newGame(1);
  FS.Wallet.add(s, 'cowrie', 50);
  assert.ok(!FS.Wallet.spend(s, 'cowrie', 1000), 'cannot overspend');
  assert.ok(FS.Wallet.spend(s, 'cowrie', 250));
  assert.strictEqual(FS.Wallet.get(s, 'cowrie'), 0);
  assert.strictEqual(FS.Wallet.format('cowrie', 1), '1 cowrie');
  assert.strictEqual(FS.Wallet.format('cowrie', 7), '7 cowries');
  assert.strictEqual(FS.Wallet.get(s), 0, 'no currency named = cowries');
});

console.log('\nAppearance');
test('every look option has a name / valid colours, and fits the save', () => {
  const A = FS.Appearance;
  const named = (prefix, key) => assert.notStrictEqual(FS.t(prefix + key), prefix + key, prefix + key);
  // What the creation screen shows has names
  A.hairs.list.forEach(h => named('hair_', h.key));
  A.faces.list.forEach(f => named('face_', f.key));
  A.heads.list.filter(h => h.creation).forEach(h => named('head_', h.key));
  A.bodies.list.filter(b => b.player).forEach(b => named('body_', b.key));
  ['traditional', 'modern'].forEach(k => named('outfit_', k));
  A.skins.list.forEach(s => assert.strictEqual(s.colors.length, 3, s.key));
  A.hairColors.list.forEach(h => assert.strictEqual(h.colors.length, A.HAIR_KEYS.length, h.key));
  A.clothColors.list.forEach(c => assert.ok(c.ramps.length >= 1 && c.ramps.length <= 3 && c.ramps.every(r => r.length === 3), c.key));
  A.smallColors.list.forEach(c => assert.ok(c.ramps.length === 1 && c.ramps[0].length === 3, c.key));
  // Every list's ids fit its bits in the save (bodies: only the player's)
  let bits = 0;
  A.LOOK_FIELDS.forEach(f => {
    bits += f[2];
    const list = A[f[1]].list.filter(e => f[0] !== 'body' || e.player);
    assert.ok(list.length && list.every(e => e.id < (1 << f[2])), f[0] + ' ids fit ' + f[2] + ' bits');
    if (!/Color$/.test(f[0]) && !/^(body|skin|hair)$/.test(f[0])) assert.strictEqual(A[f[1]].byId(0).key, 'none', f[1] + ' starts with none');
  });
  assert.strictEqual(bits, 67);
  assert.deepStrictEqual(A.bodies.list.filter(b => b.player).map(b => b.id), [0, 1]);
  // Two set outfits per player body, with real parts
  A.bodies.list.filter(b => b.player).forEach(b => ['traditional', 'modern'].forEach(k => {
    const o = A.outfitFor(b.key, k);
    assert.ok(o, b.key + ' ' + k);
    Object.keys(o.parts).forEach(p => assert.ok(A.listFor(p).has(o.parts[p]), o.key + ' ' + p));
    assert.strictEqual(A.outfitOf(Object.assign(A.defaultLook(), { body: b.key }, o.parts)), o);
  }));
  assert.strictEqual(A.outfitFor('m', 'traditional').parts.top, 'none', 'traditional: no top');
  // Villagers' looks (partial: the rest is none) use real parts
  FS.Npcs.list.forEach(n => [n.look].concat(Object.values(n.looks || {})).forEach(lk => Object.keys(lk).forEach(f => {
    assert.ok(A.listFor(f) && A.listFor(f).has(lk[f]), n.key + ' ' + f + ' ' + lk[f]);
  })));
  assert.deepStrictEqual(Object.keys(A.fullLook({ body: 'child' })), A.LOOK_FIELDS.map(f => f[0]));
  assert.strictEqual(A.fullLook({ body: 'child' }).top, 'none');
});

/** A 48x32 strip (one row of 3 frames) filled with skin base, with an outline pixel at (5, 5). */
function strip() {
  const w = 48, h = 32, px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { px.set(FS.Appearance.SKIN_KEYS[1], i * 4); px[i * 4 + 3] = 255; }
  px.set([90, 57, 57], (5 * w + 5) * 4);
  return { px: px, at: (x, y) => Array.from(px.slice((y * w + x) * 4, (y * w + x) * 4 + 3)) };
}
test('palette swap: skin, a top and bottom in bands, shoes on the feet, outline kept', () => {
  const A = FS.Appearance, s = strip();
  const look = A.fullLook({ body: 'm', skin: 's3', hair: 'none', hairColor: 'black', top: 'shirt', topColor: 'sky', bottom: 'trousers', bottomColor: 'white', shoes: 'shoes', shoesColor: 'red' });
  FS.CharRecolor.body(s.px, 48, look);
  const skin = A.skins.get('s3').colors, top = A.clothColors.get('sky').ramps[0], bottom = A.clothColors.get('white').ramps[0], shoe = A.smallColors.get('red').ramps[0];
  assert.deepStrictEqual(s.at(3, 10), skin[1], 'head is skin');
  assert.deepStrictEqual(s.at(3, 23), top[1], 'chest is shirt');
  assert.deepStrictEqual(s.at(3, 26), bottom[1], 'legs are trousers');
  assert.deepStrictEqual(s.at(3, 29), shoe[1], 'feet are shoes');
  assert.deepStrictEqual(s.at(3, 28), shoe[1], 'shoes are 2 rows');
  assert.deepStrictEqual(s.at(3, 27), bottom[1]);
  assert.deepStrictEqual(s.at(3, 30), bottom[1], 'below the feet (the soles\' outline in the art): not shoes');
  assert.deepStrictEqual(s.at(5, 5), [90, 57, 57], 'outline untouched');
  // middle frame bobs up a pixel: row 20 is already shirt there
  assert.deepStrictEqual(s.at(16 + 3, 20), top[1]);
  assert.deepStrictEqual(s.at(3, 20), skin[1]);
  // The deepest tones have their own outline
  const s2 = strip();
  FS.CharRecolor.body(s2.px, 48, Object.assign({}, look, { skin: 's0' }));
  assert.deepStrictEqual(s2.at(5, 5), A.skins.get('s0').outline);
});
test('palette swap: no top, a long garment, shorts, gara dots, barefoot', () => {
  const A = FS.Appearance;
  const base = A.fullLook({ body: 'm', skin: 's3', hair: 'none', hairColor: 'black' });
  const skin = A.skins.get('s3').colors;
  let s = strip();
  FS.CharRecolor.body(s.px, 48, Object.assign({}, base, { bottom: 'shorts', bottomColor: 'red' }));
  assert.deepStrictEqual(s.at(3, 23), skin[1], 'no top: skin');
  assert.deepStrictEqual(s.at(3, 26), A.clothColors.get('red').ramps[0][1], 'shorts at the hips');
  assert.deepStrictEqual(s.at(3, 29), skin[1], 'bare legs below the knee');
  assert.deepStrictEqual(s.at(3, 31), skin[1], 'barefoot');
  s = strip();
  FS.CharRecolor.body(s.px, 48, Object.assign({}, base, { top: 'kaftan', topColor: 'sky', bottom: 'trousers', bottomColor: 'red' }));
  assert.deepStrictEqual(s.at(3, 29), A.clothColors.get('sky').ramps[0][1], 'a kaftan covers the legs');
  s = strip();
  FS.CharRecolor.body(s.px, 48, Object.assign({}, base, { bottom: 'gara_lappa', bottomColor: 'plum' }));
  const plum = FS.CharRecolor.ramps(A.clothColors.get('plum'));
  assert.deepStrictEqual(s.at(2, 28), plum[1][1], 'a gara dot, in the pattern colour');
  assert.deepStrictEqual(s.at(3, 28), plum[0][1], 'plain between the dots');
  // A colour with one set of colours: its dots are its highlight
  assert.deepStrictEqual(FS.CharRecolor.ramps(A.clothColors.get('red'))[1][1], A.clothColors.get('red').ramps[0][2]);
});
test('palette swap: blush, clothing sheets', () => {
  const A = FS.Appearance;
  const px = new Uint8ClampedArray([255, 132, 181, 255, 10, 20, 30, 255]);
  FS.CharRecolor.blush(px, A.skins.get('s3').colors, 1);
  assert.deepStrictEqual(Array.from(px.slice(0, 4)), [255, 132, 181, 255], 'full blush is pink');
  assert.strictEqual(px[7], 0, 'anything else on the blush sheet is left out');
  const px2 = new Uint8ClampedArray([255, 132, 181, 255]);
  FS.CharRecolor.blush(px2, A.skins.get('s3').colors, 0);
  assert.deepStrictEqual(Array.from(px2.slice(0, 3)), A.skins.get('s3').colors[1], 'no blush is the skin');
  const c = new Uint8ClampedArray([181, 57, 82, 255, 66, 165, 132, 255, 90, 57, 57, 255]);
  FS.CharRecolor.cloth(c, A.clothColors.get('aegean'), A.CLOTH_KEYS);
  assert.deepStrictEqual(Array.from(c.slice(0, 3)), A.clothColors.get('aegean').ramps[0][1], 'first ramp');
  assert.deepStrictEqual(Array.from(c.slice(4, 7)), A.clothColors.get('aegean').ramps[1][1], 'second ramp');
  assert.deepStrictEqual(Array.from(c.slice(8, 11)), [90, 57, 57], 'outline kept');
});
test('a look round-trips through the save, every part', () => {
  const A = FS.Appearance, s = FS.State.newGame(4);
  FS.State.setLook(s, Object.assign(A.fullLook({ body: 'f', skin: 's5', hair: 'bob', hairColor: 'grey', face: 'blush_light' }), A.outfitFor('f', 'traditional').parts));
  const back = FS.SaveCodec.decode(FS.SaveCodec.encode(s));
  assert.deepStrictEqual(back.look, s.look);
  assert.strictEqual(A.outfitOf(back.look).key, 'traditional_f');
});

console.log('\nStorage');
test('SCORM storage uses suspend_data, sets suspend exit, refuses oversize', () => {
  const data = { 'cmi.core.lesson_status': 'not attempted', 'cmi.suspend_data': '' };
  const api = {
    LMSInitialize: () => 'true', LMSFinish: () => 'true', LMSCommit: () => 'true',
    LMSGetValue: k => data[k] || '',
    LMSSetValue: (k, v) => { data[k] = v; return 'true'; }
  };
  const st = new FS.Storage.ScormStorage(api);
  assert.strictEqual(data['cmi.core.lesson_status'], 'incomplete');
  assert.strictEqual(data['cmi.core.exit'], 'suspend');
  assert.ok(st.save('abc'));
  assert.strictEqual(st.load(), 'abc');
  assert.ok(!st.save('x'.repeat(4097)), 'oversize save refused');
  assert.strictEqual(st.load(), 'abc', 'previous save kept');
  // "abc" isn't a save the game can read: it's kept, not saved over (see the next test)
  FS.Session.start({ storage: st });
  assert.strictEqual(FS.Session.problem.kind, 'damaged');
  assert.ok(!FS.Session.save());
  assert.strictEqual(st.load(), 'abc', 'an unreadable save is never saved over');
  // Full session through SCORM
  data['cmi.suspend_data'] = '';
  FS.Session.start({ storage: st });
  FS.State.setFlag(FS.Session.state, C.COMPLETION_FLAG);
  assert.ok(FS.Session.save());
  assert.strictEqual(data['cmi.core.lesson_status'], 'completed');
  FS.Session.start({ storage: st });
  assert.ok(FS.State.getFlag(FS.Session.state, C.COMPLETION_FLAG), 'reloaded from SCORM');
});

test('with EduGame Kit: saves through the helper, completes once, loads its save', () => {
  const calls = [];
  global.EduGame = {
    save: t => { calls.push(['save', t]); return Promise.resolve(); },
    complete: () => calls.push(['complete'])
  };
  try {
    const first = FS.Storage.create({ platform: 'scorm', save: null });
    assert.ok(first instanceof FS.Storage.EduGameStorage);
    FS.Session.start({ storage: first });
    FS.State.setFlag(FS.Session.state, C.COMPLETION_FLAG);
    FS.Session.save(); FS.Session.save();
    assert.strictEqual(calls.filter(c => c[0] === 'complete').length, 1, 'complete() only once');
    const text = calls.filter(c => c[0] === 'save').pop()[1];
    assert.ok(typeof text === 'string' && text.length < 3900, 'a string under the helper limit');
    // Next time, the helper hands the save back in info.save
    FS.Session.start({ storage: FS.Storage.create({ platform: 'scorm', save: text }) });
    assert.ok(FS.State.getFlag(FS.Session.state, C.COMPLETION_FLAG), 'reloaded');
  } finally { delete global.EduGame; }
});

test('saving every few seconds only writes when something changed', () => {
  const st = new FS.Storage.MemoryStorage();
  let writes = 0;
  const save = st.save.bind(st);
  st.save = t => { writes++; return save(t); };
  FS.Session.start({ storage: st });
  FS.Session.saveIfChanged(); FS.Session.saveIfChanged();
  assert.strictEqual(writes, 1, 'nothing changed: no second write');
  FS.Session.state.shipped += 40;
  FS.Session.saveIfChanged();
  assert.strictEqual(writes, 2, 'something changed: saved');
});

test('a save the game cannot read is kept until the learner starts a new farm', () => {
  const BP = FS.BitPack;
  const st = new FS.Storage.MemoryStorage();
  const good = FS.SaveCodec.encode(FS.State.newGame());
  // Damaged: cut in half on its way
  st.text = good.slice(0, Math.floor(good.length / 2));
  FS.Session.start({ storage: st });
  assert.strictEqual(FS.Session.problem.kind, 'damaged');
  assert.ok(!FS.Session.save() && !FS.Session.saveIfChanged(), 'nothing is saved');
  assert.strictEqual(st.text, good.slice(0, Math.floor(good.length / 2)), 'the damaged save is kept');
  FS.Session.startNewFarm();
  assert.ok(FS.Session.save(), 'saving starts again after choosing a new farm');
  assert.ok(FS.SaveCodec.decode(st.text));
  // From a newer version of the game (an unknown version number, with a good checksum)
  const bytes = BP.base64urlToBytes(good).slice(0, -2);
  bytes[0] = 99;
  const crc = BP.crc16(bytes);
  const newer = BP.bytesToBase64url(bytes.concat([crc >> 8, crc & 255]));
  st.text = newer;
  FS.Session.start({ storage: st });
  assert.strictEqual(FS.Session.problem.kind, 'newer');
  assert.ok(!FS.Session.save());
  assert.strictEqual(st.text, newer, 'a save from a newer version is kept');
});

test('a save that cannot be read back is never written', () => {
  const st = new FS.Storage.MemoryStorage();
  FS.Session.start({ storage: st });
  assert.ok(FS.Session.save());
  const kept = st.text;
  const decode = FS.SaveCodec.decode;
  FS.SaveCodec.decode = function () { throw new Error('a bug in the codec'); };
  try {
    FS.Session.state.shipped += 40;
    assert.ok(!FS.Session.save(), 'refused');
    assert.strictEqual(st.text, kept, 'the last good save is kept');
    assert.strictEqual(FS.Session.lastSaveError, 'a bug in the codec');
  } finally { FS.SaveCodec.decode = decode; }
});

test('area ids up to 63 fit in the save (format 3)', () => {
  assert.strictEqual(FS.Areas.maxId, 63);
  const st = new FS.Storage.MemoryStorage();
  FS.Session.start({ storage: st });
  const fake = { id: 63, key: 'far_away', map: 'farm', outdoor: true };
  const byId = FS.Areas.byId, get = FS.Areas.get;
  FS.Areas.byId = id => (id === 63 ? fake : byId(id));
  FS.Areas.get = key => (key === 'far_away' ? fake : get(key));
  try {
    FS.Session.state.pos = { area: 'far_away', x: 200, y: 31, facing: 'left' };
    const back = FS.SaveCodec.decode(FS.SaveCodec.encode(FS.Session.state));
    assert.deepStrictEqual(back.pos, { area: 'far_away', x: 200, y: 31, facing: 'left' });
  } finally { FS.Areas.byId = byId; FS.Areas.get = get; }
});

test('every map is an area with its own id, and the house is a room', () => {
  assert.deepStrictEqual(FS.MapList.map(m => m.key).sort(), Object.keys(FS.Maps).sort());
  assert.strictEqual(new Set(FS.MapList.map(m => m.id)).size, FS.MapList.length);
  assert.strictEqual(FS.Areas.rooms('house').length, 1);
  assert.deepStrictEqual(FS.Areas.rooms('farm'), []);
});

console.log('\nHeap rows and edges');
test('tilled heaps side by side join into rows (wet and dry too), but not up and down', () => {
  const T = FS.Tiles, heap = T.idx('heap'), wet = T.idx('heap_wet');
  const t = (tilled, watered) => ({ tilled: tilled, watered: watered });
  assert.strictEqual(FS.Farming.soilFrame(t(true, false), null, null), heap);
  assert.strictEqual(FS.Farming.soilFrame(t(true, false), null, t(true, true)), T.idx('heap_left'));
  assert.strictEqual(FS.Farming.soilFrame(t(true, true), t(true, false), t(true, false)), T.idx('heap_wet_mid'));
  assert.strictEqual(FS.Farming.soilFrame(t(true, false), t(true, false), t(false, false)), T.idx('heap_right'));
  assert.strictEqual(FS.Farming.soilFrame(t(false, false), t(true, false), t(true, false)), -1);
  // Painted on a map: a row of three over one more below
  const g = heap + 1, w = 4;
  const map = { width: w, height: 2, layers: [
    { type: 'tilelayer', name: 'ground', data: [g, wet + 1, g, 0, 0, g, 0, 0] }] };
  const v = FS.MapView.build(map, { season: 'firstrain' }).ground;
  assert.deepStrictEqual(v.slice(0, 4), [T.idx('heap_left') + 1, T.idx('heap_wet_mid') + 1, T.idx('heap_right') + 1, 0]);
  assert.strictEqual(v[5], g, 'alone below: rows only join across');
});

test('edges: walls block both ways, one-way edges only one way', () => {
  // A 3 x 3 map: the middle square's top is a wall, its left edge one-way rightward only (2),
  // the bottom-middle square's top one-way upward only (3).
  const E = { width: 3, height: 3, data: [0, 0, 0, 0, 1 + 4 * 2, 0, 0, 3, 0] };
  const ok = FS.Areas.edgeAllows;
  assert.ok(!ok(E, 1, 0, 1, 1) && !ok(E, 1, 1, 1, 0), 'wall');
  assert.ok(ok(E, 0, 1, 1, 1) && !ok(E, 1, 1, 0, 1), 'one-way right');
  assert.ok(ok(E, 1, 2, 1, 1) && !ok(E, 1, 1, 1, 2), 'one-way up');
  assert.ok(ok(E, 2, 1, 1, 1) && ok(null, 0, 0, 1, 0), 'no edge');
});

test('the edges layer is read from the map (top + 4 x left)', () => {
  const first = 100008;
  FS.Maps.__edges = { width: 2, height: 1, layers: [{ type: 'tilelayer', name: 'edges', data: [0, first + 1 + 4 * 3] }],
                      tilesets: [{ name: 'edges', firstgid: first }] };
  try {
    assert.deepStrictEqual(FS.Areas.edges('__edges'), { width: 2, height: 1, data: [0, 13] });
    FS.Maps.__edges.layers[0].data = [0, 0];
    assert.strictEqual(FS.Areas.edges('__edges'), null);
  } finally { delete FS.Maps.__edges; }
});

console.log('\nChapters of the player\'s life');
test('chapter specs: 3, 3+, 2-4, lists, empty', () => {
  const m = FS.Chapters.matches;
  assert.ok(m('3', 3) && !m('3', 4));
  assert.ok(m('3+', 5) && !m('3+', 2));
  assert.ok(m('2-4', 2) && m('2-4', 4) && !m('2-4', 5));
  assert.ok(m('1,4+', 1) && m('1,4+', 5) && !m('1,4+', 2));
  assert.ok(m('', 2) && m(undefined, 5));
});

test('a chapter is played for its years, then the story jumps ahead to the next', () => {
  const s = FS.State.newGame(9);
  assert.strictEqual(FS.State.chapter(s), 1);
  s.farm.fields[0].tiles[0].tilled = true;
  s.day = FS.Chapters.endDay(1) - 1;
  const sum = FS.Day.endDay(s);
  assert.strictEqual(sum.newChapter, 2);
  assert.strictEqual(sum.yearsLater, FS.Chapters.get(2).startYear - FS.Chapters.get(1).startYear - FS.Chapters.YEARS);
  assert.strictEqual(s.chapter, 2);
  assert.strictEqual(FS.State.calendar(s).year, FS.Chapters.get(2).startYear);
  assert.strictEqual(FS.State.calendar(s).season, 'firstrain');
  assert.ok(!s.farm.fields[0].tiles[0].tilled, 'the field is bare after the years away');
  // The last chapter goes on and on
  s.chapter = FS.Chapters.count;
  s.day = FS.Chapters.endDay(FS.Chapters.count) - 1;
  assert.strictEqual(FS.Day.endDay(s).newChapter, null);
  assert.strictEqual(s.chapter, FS.Chapters.count);
});

test('the chapter is saved', () => {
  const s = FS.State.newGame(3);
  s.chapter = 4;
  s.day = FS.Chapters.startDay(4);
  const again = FS.SaveCodec.decode(FS.SaveCodec.encode(s));
  assert.strictEqual(again.chapter, 4);
  assert.strictEqual(FS.SaveCodec.VERSION, 6);
});

test('fields: new ones in later chapters, fallow ones, each saved', () => {
  // A version of the farm for chapter 3 on, with the first field and a new one; the first field
  // rests (fallow) in chapters 5 and 6
  const farm = FS.Maps.farm, T = C.TILE;
  const objs = m => m.layers.find(l => l.type === 'objectgroup' && l.name === 'objects').objects;
  const v = JSON.parse(JSON.stringify(farm));
  const first = objs(v).find(o => (o.type || o['class']) === 'farmland');
  first.properties = (first.properties || []).concat([{ name: 'fallow', type: 'string', value: '5-6' }]);
  objs(v).push({ id: 999, name: 'new_field', type: 'farmland', x: 0, y: 0, width: 3 * T, height: 2 * T, properties: [{ name: 'field', type: 'int', value: 1 }] });
  FS.Maps['farm@3'] = v;
  try {
    const defs = FS.Areas.fields();
    assert.strictEqual(defs.length, 2);
    assert.deepStrictEqual([defs[1].cols, defs[1].rows, defs[1].maps], [3, 2, ['farm@3']]);
    const s = FS.State.newGame(5);
    assert.strictEqual(s.farm.fields.length, 2);
    assert.strictEqual(FS.Farming.till(s, 0, 0, 1), 'not_field', 'not there yet in chapter 1');
    s.chapter = 3; s.day = FS.Chapters.startDay(3);
    assert.strictEqual(FS.Farming.till(s, 0, 0, 1), 'tilled');
    assert.strictEqual(FS.Farming.plant(s, 0, 0, FS.Items.get('seed_cassava'), 1), 'planted');
    const back = FS.SaveCodec.decode(FS.SaveCodec.encode(s));
    assert.strictEqual(FS.Farming.tile(back, 0, 0, 1).crop, FS.Crops.get('cassava').id, 'the new field is saved');
    s.chapter = 5; s.day = FS.Chapters.startDay(5);
    assert.strictEqual(FS.Farming.till(s, 1, 1, 0), 'fallow', 'the first field rests in chapter 5');
    assert.strictEqual(FS.Farming.till(s, 1, 1, 1), 'tilled', 'the new one is worked');
    s.chapter = 7; s.day = FS.Chapters.startDay(7);
    assert.strictEqual(FS.Farming.till(s, 1, 1, 0), 'tilled', 'and the first one again later');
  } finally { delete FS.Maps['farm@3']; }
  assert.strictEqual(FS.Areas.fields().length, 1);
});

test('eight chapters, each a whole year of four seasons, starting in years 1, 3, 6, 10, 15, 21, 28, 36', () => {
  assert.deepStrictEqual(FS.Chapters.list.map(c => c.startYear), [1, 3, 6, 10, 15, 21, 28, 36]);
  assert.ok(FS.Chapters.count <= FS.SaveCodec.LIMITS.chapter);
  FS.Chapters.list.forEach(c => {
    const s = FS.State.newGame(1);
    s.chapter = c.n; s.day = FS.Chapters.startDay(c.n);
    const cal = FS.State.calendar(s);
    assert.deepStrictEqual([cal.year, cal.season, cal.dayOfSeason], [c.startYear, 'firstrain', 1]);
    const seasons = new Set();
    for (let d = FS.Chapters.startDay(c.n); d < FS.Chapters.endDay(c.n); d++) seasons.add(FS.Calendar.of(d).season);
    assert.strictEqual(seasons.size, 4, 'chapter ' + c.n + ' has all four seasons');
  });
});

test('event layers and objects by chapter; map versions for later chapters', () => {
  assert.ok(FS.MapView.conditionMet('chapter:3+', { chapter: 3 }));
  assert.ok(!FS.MapView.conditionMet('chapter:3+', { chapter: 2 }));
  assert.ok(FS.MapView.conditionMet('chapter:1-2&rain', { chapter: 2, rain: true }));
  const o = { properties: [{ name: 'chapter', value: '2-3' }] };
  assert.ok(FS.Areas.inChapter(o, 2) && !FS.Areas.inChapter(o, 4) && FS.Areas.inChapter({}, 5));
  FS.Maps['village@3'] = FS.Maps.village;
  FS.Maps['village@5'] = FS.Maps.village;
  try {
    assert.strictEqual(FS.Areas.mapFor('village', 1), 'village');
    assert.strictEqual(FS.Areas.mapFor('village', 4), 'village@3');
    assert.strictEqual(FS.Areas.mapFor('village', 5), 'village@5');
    assert.strictEqual(FS.Areas.mapFor('farm', 5), 'farm');
  } finally { delete FS.Maps['village@3']; delete FS.Maps['village@5']; }
});

test('props: the list, where they block, when they are there, their order', () => {
  const MV = FS.MapView, hut = T0.props.hut, mango = T0.props.mango;
  assert.ok(hut && mango, 'the prop list is in the game');
  assert.strictEqual(hut.layers[1][0], T0.idx('hut_0_0'));
  const m = testMap(10, 10, [{ name: 'props', type: 'objectgroup', objects: [
    { name: 'mango', x: 32, y: 32 },
    { name: 'mango', x: 40, y: 96, properties: [{ name: 'flip', value: true }, { name: 'chapter', value: '3+' }] },
    { name: 'hut', x: 0, y: 0, properties: [{ name: 'when', value: 'rain' }] }] }]);
  const ps = MV.props(m);
  assert.strictEqual(ps.length, 3);
  assert.deepStrictEqual(MV.propSquares(ps[0], mango), [[3, 5]], 'the trunk blocks its square');
  assert.deepStrictEqual(MV.propSquares(ps[1], mango), [[4, 9]], 'on a half square: the next square along');
  assert.ok(MV.propShown(ps[0], { chapter: 1 }));
  assert.ok(!MV.propShown(ps[1], { chapter: 2 }) && MV.propShown(ps[1], { chapter: 3 }));
  assert.ok(!MV.propShown(ps[2], { rain: false }) && MV.propShown(ps[2], { rain: true }));
  assert.strictEqual(MV.propBase(ps[0], mango), 32 + mango.base, 'drawn in order of its base line');
  // The Harmattan's swap rules apply to props' tiles too
  const g = T0.idx('grass');
  assert.strictEqual(MV.propTile(g, { season: 'harmattan' }), T0.swaps.harmattan[g]);
  assert.strictEqual(MV.propTile(g, { season: 'firstrain' }), (T0.swaps.firstrain || {})[g] !== undefined ? T0.swaps.firstrain[g] : g);
});
test('villagers: in the village by chapter, and later looks', () => {
  const def = { key: 'x', look: { a: 1 }, looks: { 3: { a: 3 }, 5: { a: 5 } }, chapters: '2+' };
  assert.ok(!FS.Npcs.inChapter(def, 1) && FS.Npcs.inChapter(def, 2));
  assert.deepStrictEqual(FS.Npcs.lookFor(def, 2), { a: 1 });
  assert.deepStrictEqual(FS.Npcs.lookFor(def, 4), { a: 3 });
  assert.strictEqual(FS.Npcs.textureKey(def, 2), 'char-x');
  assert.strictEqual(FS.Npcs.textureKey(def, 5), 'char-x@5');
  // Every villager's later looks use real parts, and every chapter has a title
  FS.Npcs.list.forEach(n => Object.keys(n.looks || {}).forEach(k => {
    assert.ok(+k >= 2 && +k <= FS.Chapters.count, n.key + ' look for chapter ' + k);
    assert.ok(FS.Appearance.hairColors.has(n.looks[k].hairColor));
  }));
  FS.Chapters.list.forEach(c => assert.notStrictEqual(FS.t('chapter_' + c.key), 'chapter_' + c.key));
});

console.log('\n' + passed + ' passed, ' + failed + ' failed\n');
process.exit(failed ? 1 : 0);
