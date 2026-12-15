/**
 * npcs.js
 * =======
 * Villagers. Their POSITIONS come from the map (an object of type "npc" with
 * a property  npc = "<key>"). Everything else about them lives here.
 *
 *   id        permanent save ID (0-63). Friendship is saved per id.
 *   look      how they look (keys from appearance.js) - built like the player.
 *             Only what they wear needs writing: other parts are "none".
 *             Villagers can also be children (body small or child) or teenagers
 *             (teen_m, teen_f).
 *   likes     produce keys they love as gifts (bigger friendship boost).
 *   lines     dialogue string keys, picked by friendship level:
 *               stranger (0-199), friend (200-499), close (500+)
 *             plus optional per-season lines. One line is chosen per day.
 *   shop      if set, talking to them opens that shop after the greeting.
 *   carries   (optional) a water pot or calabash on their head (an item: pot_fresh, calabash...).
 *   teaches   {flag, lines}: the first time you talk to them they say these
 *             lines and set the flag (Pa Brima teaches you to swim: canSwim).
 *
 * Over the chapters of the player's life (data/chapters.js):
 *   chapters  when they're in the village: '3+' (they arrive in chapter 3),
 *             '1-3' (they leave or pass on after chapter 3), '2,4' ... Leave it
 *             out for someone who's always there.
 *   looks     a new look from a chapter on, e.g. { 4: {...} }: older, greyer,
 *             new clothes. Before the first of them, "look" is used.
 *   lines     chapterN: what they say in chapter N (replaces the usual lines).
 * A villager's place on a map can also depend on the chapter (the map object's
 * "chapter" property), so they can move house or start work somewhere new.
 *
 * Friendship is 0-1000 (10 bits in the save).
 */
(function (FS) {
  'use strict';

  FS.Friendship = {
    MAX: 1000,
    TALK: 10,          // first chat of the day
    GIFT: 15,          // gift they're neutral about
    GIFT_LIKED: 40,    // gift they love
    tier: function (value) { return value >= 500 ? 'close' : value >= 200 ? 'friend' : 'stranger'; }
  };

  FS.Npcs = FS.makeRegistry('Npcs', [
    {
      id: 0, key: 'kadi',
      look: { body: 'f', skin: 's1', hair: 'bun', hairColor: 'black', face: 'blush', shoes: 'slippers', shoesColor: 'brown', top: 'shirt', topColor: 'orange', bottom: 'gara_lappa', bottomColor: 'plum' },
      looks: { 4: { body: 'f', skin: 's1', hair: 'bun', hairColor: 'grey', face: 'blush', shoes: 'slippers', shoesColor: 'brown', top: 'shirt', topColor: 'orange', bottom: 'gara_lappa', bottomColor: 'plum' } },
      likes: ['pepper', 'krainkrain'],
      carries: 'pot_fresh',
      lines: {
        stranger: ['kadi_s1', 'kadi_s2'],
        friend: ['kadi_f1', 'kadi_f2'],
        close: ['kadi_c1'],
        firstrain: ['kadi_rainy'],
        bigrain: ['kadi_bigrain'],
        harmattan: ['kadi_dry'],
        warm: ['kadi_dry']
      },
      metFlag: 'metKadi'
    },
    {
      id: 1, key: 'sorie',
      look: { body: 'm', skin: 's2', hair: 'elder', hairColor: 'grey', shoes: 'slippers', shoesColor: 'brown', top: 'kaftan', topColor: 'sky' },
      likes: ['groundnut', 'maize'],
      lines: {
        stranger: ['sorie_s1'],
        friend: ['sorie_f1'],
        close: ['sorie_c1']
      },
      shop: 'seeds',
      metFlag: 'metSorie'
    },
    {
      // A fisherman on the island: the first time you talk to him (you crossed the sandbar at low
      // tide, wading), he teaches you to swim.
      id: 2, key: 'brima',
      look: { body: 'm', skin: 's0', hair: 'curls', hairColor: 'black', top: 'none', bottom: 'shorts', bottomColor: 'aegean' },
      likes: ['cassava'],
      lines: {
        stranger: ['brima_s1', 'brima_s2'],
        friend: ['brima_f1'],
        close: ['brima_c1']
      },
      teaches: { flag: 'canSwim', lines: ['brima_teach1', 'brima_teach2', 'brima_teach3'] }
    }
  ], 63);

  /** Is a villager in the village in this chapter? */
  FS.Npcs.inChapter = function (def, chapter) { return FS.Chapters.matches(def.chapters, chapter); };

  /** The chapter a villager's look comes from (0 = their first "look"). */
  function lookChapter(def, chapter) {
    let best = 0;
    Object.keys(def.looks || {}).forEach(function (k) { if (+k <= chapter && +k > best) best = +k; });
    return best;
  }

  /** How a villager looks in a chapter. */
  FS.Npcs.lookFor = function (def, chapter) {
    const k = lookChapter(def, chapter);
    return k ? def.looks[k] : def.look;
  };

  /** Their picture's name (BootScene makes one for each look): char-kadi, char-kadi@4... */
  FS.Npcs.textureKey = function (def, chapter) {
    const k = lookChapter(def, chapter);
    return 'char-' + def.key + (k ? '@' + k : '');
  };
})(FarmSim);
