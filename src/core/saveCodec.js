/**
 * saveCodec.js
 * ============
 * Turns the game state into a compact text string (and back) that fits in
 * SCORM 1.2's 4096-character cmi.suspend_data.
 *
 * HOW IT STAYS SMALL
 *   - Each value uses only the bits it needs (see the LAYOUT below).
 *   - Only things that can't be recalculated are stored (no weather, no map
 *     data, no text - only numbers and IDs).
 *   - Farm tiles use a variable size: untilled ground costs 1 bit; an empty
 *     heap 7 bits; a planted heap 12 bits.
 *
 * FORMAT VERSIONS
 *   The first byte is the format version. When you change the layout:
 *     1. Increase VERSION and teach encode() and read() the new layout.
 *     2. Once learners play, KEEP reading the old versions (old saves must
 *        always load); upgrade() then fills in anything an older save didn't
 *        have. Until then (while the game is being made), older test saves
 *        are simply refused (kind "older") and a new farm is started.
 *
 * LAYOUT (bits per field), version 6:
 *   version 8 | seed 32 | day 16 | time 11
 *   shipped 20 | energy 7
 *   hasPos 1 [area 6 | x 8 | y 8 | facing 2]
 *   selected 4 | slots 5 | per slot: itemId 8 [qty 7 if itemId > 0]
 *   fieldCount-1 3 | per field: cols 6 | rows 6 | per tile: tilled 1 [watered 1 | crop 5 [growth 5 if crop > 0]]
 *   npcCount-1 6 | per npc: friendship 10 | talked 1 | gifted 1
 *   flagCount 8 | per flag: 1
 *   currencyCount 4 | per currency: amount 24
 *   hasLook 1 [the look's parts, 67 bits: FS.Appearance.LOOK_FIELDS -
 *     body 1 | skin 3 | hair 4 | hairColor 3 | face 3 | head 5 headColor 4 |
 *     eyes 2 eyesColor 3 | ears 2 earsColor 3 | neck 3 neckColor 4 |
 *     shoes 2 shoesColor 3 | top 4 topColor 4 | bottom 3 bottomColor 4 |
 *     over 3 overColor 4]
 *   chapter-1 3   (the chapter of the player's life, 1-8)
 *   ...then a 16-bit CRC checksum of everything above.
 *
 * Run `node tests/run-tests.js` to see the worst-case size of a save.
 */
(function (FS) {
  'use strict';

  const BP = FS.BitPack;
  const VERSION = 6;
  const OLDEST = 6;        // older saves are refused (the game isn't released yet: see above)
  const AREA_BITS = 6;     // 64 areas (FS.Areas.maxId)

  // Largest value each field can hold. Game code clamps to these.
  const LIMITS = {
    day: 65535, time: 2047, money: 16777215, shipped: 1048575, energy: 127,
    tileXY: 255, slots: 31, qty: 127, farmSide: 63, growth: 31, friendship: 1023,
    npcs: 64, flags: 255, currencies: 15, chapter: 8, fields: 8
  };

  function clamp(v, max) { return Math.max(0, Math.min(max, Math.floor(v || 0))); }

  // ------------------------------------------------------------------ encode
  function encode(state) {
    const w = new BP.BitWriter();
    const A = FS.Appearance;
    w.write(VERSION, 8);
    w.write(state.seed >>> 0, 32);
    w.write(clamp(state.day, LIMITS.day), 16);
    w.write(clamp(state.time, LIMITS.time), 11);
    w.write(clamp(state.shipped, LIMITS.shipped), 20);
    w.write(clamp(state.energy, LIMITS.energy), 7);

    // Player position (only during a mid-day save)
    w.writeBool(!!state.pos);
    if (state.pos) {
      w.write(FS.Areas.get(state.pos.area).id, AREA_BITS);
      w.write(clamp(state.pos.x, LIMITS.tileXY), 8);
      w.write(clamp(state.pos.y, LIMITS.tileXY), 8);
      w.write(Math.max(0, FS.State.FACINGS.indexOf(state.pos.facing)), 2);
    }

    // Inventory
    w.write(clamp(state.selected, 15), 4);
    w.write(clamp(state.inventory.length, LIMITS.slots), 5);
    state.inventory.slice(0, LIMITS.slots).forEach(function (slot) {
      if (!slot) { w.write(0, 8); return; }
      w.write(slot.id, 8);
      w.write(clamp(slot.qty, LIMITS.qty), 7);
    });

    // Farm fields (one per farmland object, by its field number: see FS.Areas.fields)
    const fields = state.farm.fields.slice(0, LIMITS.fields);
    w.write(Math.max(1, fields.length) - 1, 3);
    fields.forEach(function (f) {
      w.write(clamp(f.cols, LIMITS.farmSide), 6);
      w.write(clamp(f.rows, LIMITS.farmSide), 6);
      for (let i = 0; i < f.cols * f.rows; i++) {
        const t = f.tiles[i];
        w.writeBool(t.tilled);
        if (!t.tilled) continue;
        w.writeBool(t.watered);
        w.write(t.crop, 5);
        if (t.crop !== FS.CROP_NONE) w.write(clamp(t.growth, LIMITS.growth), 5);
      }
    });

    // Villagers. Stored as (count - 1) so 6 bits cover 1-64 villagers.
    w.write(clamp(state.npcs.length, LIMITS.npcs) - 1, 6);
    state.npcs.slice(0, LIMITS.npcs).forEach(function (n) {
      w.write(clamp(n.friend, LIMITS.friendship), 10);
      w.writeBool(n.talked);
      w.writeBool(n.gifted);
    });

    // Story flags
    w.write(clamp(state.flags.length, LIMITS.flags), 8);
    state.flags.slice(0, LIMITS.flags).forEach(function (f) { w.writeBool(f); });

    // Wallet: one amount per currency
    w.write(clamp(state.wallet.length, LIMITS.currencies), 4);
    state.wallet.slice(0, LIMITS.currencies).forEach(function (n) { w.write(clamp(n, LIMITS.money), 24); });

    // Player look
    w.writeBool(!!state.look);
    if (state.look) {
      const look = A.fullLook(state.look);
      A.LOOK_FIELDS.forEach(function (f) {
        const id = A[f[1]].get(look[f[0]]).id;
        FS.assert(id < (1 << f[2]), 'look ' + f[0] + ' "' + look[f[0]] + '" doesn\'t fit the save (' + f[2] + ' bits)');
        w.write(id, f[2]);
      });
    }

    // Chapter
    w.write(Math.max(1, Math.min(LIMITS.chapter, state.chapter || 1)) - 1, 3);

    // Checksum
    const bytes = w.finish();
    const crc = BP.crc16(bytes);
    bytes.push(crc >> 8, crc & 255);
    return BP.bytesToBase64url(bytes);
  }

  // ------------------------------------------------------------------ decode
  function decode(text) {
    if (!text) throw new Error('empty save');
    const bytes = BP.base64urlToBytes(text);
    if (bytes.length < 3) throw new Error('save too short');
    const body = bytes.slice(0, bytes.length - 2);
    const crc = (bytes[bytes.length - 2] << 8) | bytes[bytes.length - 1];
    if (BP.crc16(body) !== crc) throw new Error('save checksum mismatch (damaged or cut off)');

    const r = new BP.BitReader(body);
    const version = r.read(8);
    if (version >= OLDEST && version <= VERSION) return upgrade(read(r, version));
    if (version < OLDEST) {
      const old = new Error('save version ' + version + ' is from a test version of the game that can\'t be read any more');
      old.kind = 'older';  // see Session.problem
      throw old;
    }
    const e = new Error('unknown save version ' + version + ' (made by a newer game?)');
    e.kind = 'newer';      // see Session.problem
    throw e;
  }

  /** Read a save (version 5). */
  function read(r, version) {
    const A = FS.Appearance;
    const s = {};
    s.seed = r.read(32) >>> 0;
    s.day = r.read(16);
    s.time = r.read(11);
    s.wallet = [];
    s.shipped = r.read(20);
    s.energy = r.read(7);

    s.pos = null;
    if (r.readBool()) {
      const area = FS.Areas.byId(r.read(AREA_BITS));
      const x = r.read(8), y = r.read(8);
      const facing = FS.State.FACINGS[r.read(2)];
      // If the area was removed in an update, the player just wakes up at home.
      if (area) s.pos = { area: area.key, x: x, y: y, facing: facing };
    }

    s.selected = r.read(4);
    const slots = r.read(5);
    s.inventory = [];
    for (let i = 0; i < slots; i++) {
      const id = r.read(8);
      if (id === 0) { s.inventory.push(null); continue; }
      const qty = r.read(7);
      // Unknown item (removed in an update)? Drop it rather than crash.
      s.inventory.push(FS.Items.byId(id) ? { id: id, qty: qty } : null);
    }

    const fieldCount = r.read(3) + 1;
    s.farm = { fields: [] };
    for (let f = 0; f < fieldCount; f++) {
      const cols = r.read(6), rows = r.read(6), field = { cols: cols, rows: rows, tiles: [] };
      for (let i = 0; i < cols * rows; i++) {
        const t = FS.State.emptyFarmTile();
        t.tilled = r.readBool();
        if (t.tilled) {
          t.watered = r.readBool();
          t.crop = r.read(5);
          if (t.crop !== FS.CROP_NONE) t.growth = r.read(5);
        }
        field.tiles.push(t);
      }
      s.farm.fields.push(field);
    }

    const npcCount = r.read(6) + 1;
    s.npcs = [];
    for (let i = 0; i < npcCount; i++) {
      s.npcs.push({ friend: r.read(10), talked: r.readBool(), gifted: r.readBool() });
    }

    const flagCount = r.read(8);
    s.flags = [];
    for (let i = 0; i < flagCount; i++) s.flags.push(r.readBool());

    const currencies = r.read(4);
    for (let i = 0; i < currencies; i++) s.wallet[i] = r.read(24);

    s.look = null;
    if (r.readBool()) {
      // Any part removed in an update falls back to "none" (or the first colour)
      const parts = {};
      A.LOOK_FIELDS.forEach(function (f) {
        const e = A[f[1]].byId(r.read(f[2]));
        if (e) parts[f[0]] = e.key;
      });
      s.look = A.fullLook(parts);
    }
    s.chapter = r.read(3) + 1;
    return s;
  }

  /**
   * Bring a decoded save up to date with the CURRENT data tables, for example
   * after an update added villagers, flags, currencies or inventory
   * slots, or changed the size of the field.
   */
  function upgrade(s) {
    const fresh = FS.State.newGame(s.seed);

    while (s.inventory.length < fresh.inventory.length) s.inventory.push(null);
    while (s.npcs.length < fresh.npcs.length) s.npcs.push({ friend: 0, talked: false, gifted: false });
    while (s.flags.length < fresh.flags.length) s.flags.push(false);
    while (s.wallet.length < fresh.wallet.length) s.wallet.push(0);
    if (s.selected >= s.inventory.length) s.selected = 0;
    // A chapter removed in an update: the last one there is
    s.chapter = Math.max(1, Math.min(FS.Chapters.count, s.chapter || 1));

    // Fields added, removed or resized in an update: each saved field is copied into the top-left
    // of the field it now is (new fields start bare).
    fresh.farm.fields.forEach(function (nf, i) {
      const old = s.farm.fields[i];
      if (!old) return;
      for (let r = 0; r < Math.min(old.rows, nf.rows); r++) {
        for (let c = 0; c < Math.min(old.cols, nf.cols); c++) nf.tiles[r * nf.cols + c] = old.tiles[r * old.cols + c];
      }
    });
    s.farm = fresh.farm;

    // A crop removed in an update becomes withered instead of crashing.
    FS.Farming.eachTile(s, function (t) {
      if (t.crop !== FS.CROP_NONE && t.crop !== FS.CROP_WITHERED && !FS.Crops.byId(t.crop)) {
        t.crop = FS.CROP_WITHERED;
      }
    });
    return s;
  }

  FS.SaveCodec = {
    VERSION: VERSION,
    LIMITS: LIMITS,
    encode: encode,
    decode: decode
  };
})(FarmSim);
