/**
 * day.js
 * ======
 * What happens overnight when the player sleeps (or passes out at midnight).
 * This is the heart of the farming loop:
 *
 *   1. Pay out what was put in the shipping bin.
 *   2. If the day's rain added up to enough to water (weather.js), the field
 *      is watered - even rain that fell after the player went to bed.
 *      Watered crops grow one day; all soil dries out.
 *   3. Move to the next day. If the season changed, out-of-season crops wither.
 *      If the chapter's years are over (data/chapters.js), the story jumps
 *      ahead to the next chapter: years pass, and the field is bare again.
 *   4. Villagers' "talked today" / "gift today" flags reset.
 *   5. The player wakes at home with energy restored.
 *
 * Rain on the new day waters the field when enough has fallen (WorldScene
 * checks as the clock runs).
 *
 * Returns a summary the UI can show ("You earned 120 cowries...").
 */
(function (FS) {
  'use strict';

  const C = FS.Config;

  FS.Day = {
    endDay: function (state, options) {
      const passedOut = !!(options && options.passedOut);
      const summary = { earned: 0, rain: false, newSeason: null, withered: 0, passedOut: passedOut, newChapter: null, yearsLater: 0 };

      // 1. Shipping income (paid in cowries)
      summary.earned = state.shipped;
      FS.Wallet.add(state, 'cowrie', state.shipped);
      state.shipped = 0;

      // 2. Growth (after the rest of the day's rain)
      if (FS.Weather.watered(state.seed, state.day)) FS.Farming.rainWater(state);
      FS.Farming.eachTile(state, FS.Farming.growOvernight);

      // 3. New day, maybe a new season
      const before = FS.State.calendar(state).season;
      state.day = Math.min(state.day + 1, FS.SaveCodec.LIMITS.day);
      const ch = FS.State.chapter(state);
      if (ch < FS.Chapters.count && state.day >= FS.Chapters.endDay(ch)) {
        // The next chapter: years later, at the start of First Rain. Whatever was growing is long
        // gone, so every field is bare (the heaps too); some may be new, or fallow now.
        state.chapter = ch + 1;
        state.day = FS.Chapters.startDay(ch + 1);
        summary.newChapter = ch + 1;
        summary.yearsLater = FS.Chapters.yearsSkipped(ch + 1);
        state.farm.fields.forEach(function (fl) { fl.tiles = fl.tiles.map(function () { return FS.State.emptyFarmTile(); }); });
        summary.newSeason = FS.State.calendar(state).season;
      }
      const cal = FS.State.calendar(state);
      if (!summary.newChapter && cal.season !== before) {
        summary.newSeason = cal.season;
        FS.Farming.eachTile(state, function (t) {
          const crop = FS.Farming.cropOf(t);
          if (crop && crop.seasons.indexOf(cal.season) === -1) {
            t.crop = FS.CROP_WITHERED;
            t.growth = 0;
            summary.withered++;
          }
        });
      }

      // 4. Villagers
      state.npcs.forEach(function (n) { n.talked = false; n.gifted = false; });

      // 5. Wake up at home
      state.energy = passedOut ? C.PASS_OUT_ENERGY : C.MAX_ENERGY;
      state.time = C.DAY_START_MIN;
      state.pos = null;
      // Rain overnight that has already watered the new day's field
      if (FS.State.rainHasWatered(state)) FS.Farming.rainWater(state);
      summary.rain = FS.State.isRaining(state);

      return summary;
    }
  };
})(FarmSim);
