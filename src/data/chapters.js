/**
 * chapters.js
 * ===========
 * The player's life, told in chapters (like Harvest Moon: A Wonderful Life).
 * Each chapter is played for YEARS year(s), every one with all four seasons;
 * then the story jumps ahead to the next chapter's first year (First Rain 1),
 * so the village, the farm and the people can be seen changing over the rest
 * of the player's life (about 35 years).
 *
 *   n          chapter number (1-), saved in the game (state.chapter)
 *   key        names its title in strings.js: chapter_<key>
 *   startYear  the year it starts (First Rain 1 of that year)
 *
 * What changes by chapter:
 *   - maps: event layers with the condition chapter:3, chapter:3+ or
 *     chapter:2-4 (a new school, a paved road), and, when a map's whole layout
 *     changes, a version of it for later chapters: maps-src/village@4.tmj is
 *     the village from chapter 4 on (FarmSim.Areas.mapFor);
 *   - fields: the farm's fields (farmland objects) can be new in a chapter, or
 *     fallow (resting) in some chapters: FS.Areas.fields;
 *   - objects: any object can have a "chapter" property (3, 3+, 2-4): it's
 *     only there in those chapters (a villager who arrives later, a new door);
 *   - villagers (npcs.js): "chapters" (when they're in the village), "looks"
 *     (a new look from a chapter on: older, new clothes) and per-chapter lines.
 *
 * Keep CHAPTERS in tools/map_maker.py the same as the number of chapters here.
 */
(function (FS) {
  'use strict';

  const YEARS = 1;   // years played in each chapter: always a whole year, all four seasons

  const list = [
    { n: 1, key: 'arrival', startYear: 1 },      // a young farmer arrives
    { n: 2, key: 'settling', startYear: 3 },     // settled in, maybe married
    { n: 3, key: 'family', startYear: 6 },       // a first child
    { n: 4, key: 'growing', startYear: 10 },     // a small child, growing up
    { n: 5, key: 'school', startYear: 15 },      // the child at school, helping on the farm
    { n: 6, key: 'coming_of_age', startYear: 21 }, // the child nearly grown
    { n: 7, key: 'handing_on', startYear: 28 },  // the child grown, taking over the farm
    { n: 8, key: 'elder', startYear: 36 }        // an elder of the village
  ];

  /**
   * Does a chapter match a chapter spec? "3" (only chapter 3), "3+" (3 and later),
   * "2-4" (2 to 4), or several joined with commas ("1,4+"). An empty spec matches every chapter.
   */
  function matches(spec, n) {
    if (spec === undefined || spec === null || String(spec).trim() === '') return true;
    return String(spec).split(',').some(function (part) {
      const p = part.trim();
      let m = /^(\d+)\+$/.exec(p);
      if (m) return n >= +m[1];
      m = /^(\d+)-(\d+)$/.exec(p);
      if (m) return n >= +m[1] && n <= +m[2];
      return /^\d+$/.test(p) && n === +p;
    });
  }

  FS.Chapters = {
    YEARS: YEARS,
    list: list,
    count: list.length,
    matches: matches,

    get: function (n) { return list[Math.max(1, Math.min(list.length, n)) - 1]; },

    /** The day number a chapter starts on. */
    startDay: function (n) { return (FS.Chapters.get(n).startYear - 1) * FS.Calendar.yearDays(); },

    /** The day a chapter's played years are over (the story jumps to the next chapter then). */
    endDay: function (n) { return FS.Chapters.startDay(n) + YEARS * FS.Calendar.yearDays(); },

    /** Years skipped between the end of chapter n - 1 and the start of chapter n. */
    yearsSkipped: function (n) {
      return n <= 1 ? 0 : FS.Chapters.get(n).startYear - FS.Chapters.get(n - 1).startYear - YEARS;
    },

    /** The chapter a game is in (old saves, from before chapters, are in chapter 1). */
    of: function (state) { return Math.max(1, Math.min(list.length, state.chapter || 1)); }
  };
})(FarmSim);
