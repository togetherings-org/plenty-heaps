/**
 * appearance.js
 * =============
 * Everything that decides how a character LOOKS. A look is a set of parts, each
 * with a colour where it has one:
 *
 *   body, skin, hair, hairColor, face          the person (face: blush or a beard)
 *   head + headColor                            a hat, a head tie, or a head tie with a face covering
 *   eyes + eyesColor, ears + earsColor          glasses, sunglasses; earrings
 *   neck + neckColor                            necklaces, beads, scarves
 *   shoes + shoesColor                          barefoot, slippers, shoes, boots
 *   top + topColor                              a shirt, or a long garment (kaftan, dress) that
 *                                               covers the bottom too
 *   bottom + bottomColor                        trousers, shorts, lappa, wraps
 *   over + overColor                            a jacket, a smock, an apron, over the top
 *
 * The player chooses some of these on the creation screen (two set outfits per
 * body, "Traditional" and "Modern": `outfits` below); villagers have theirs in
 * npcs.js (only the parts that aren't "none" need writing: fullLook()).
 *
 * HOW THE RECOLOURING WORKS (a "palette swap")
 *   The Petixel art is drawn in a few fixed colours, which the game swaps for
 *   the chosen ones (src/core/charRecolor.js, src/scenes/CharacterArt.js):
 *   - the body sheets draw skin with three colours (SKIN_KEYS). Below the neck
 *     those pixels become clothes in bands: the top from the neck to the
 *     waist, the bottom from the waist down, the shoes on the feet (each body
 *     says where its neck, waist and feet are);
 *   - hair (and beards) use five colours (HAIR_KEYS);
 *   - clothes and hats drawn as their own sheets use up to three ramps of three
 *     colours (CLOTH_KEYS: the Petixel "red", "emerald" and "yellow" versions);
 *     glasses, earrings and shoes one ramp (SMALL_KEYS);
 *   - blush is drawn in BLUSH_KEY on its own sheet (taken off the women's and
 *     children's bodies), so any face can have it or not.
 *   So ONE sheet per style makes it in every colour.
 *
 * COLOURS
 *   clothColors (16): for head, neck, top, bottom and over. Each has up to
 *   three ramps [shadow, base, highlight]: plain styles use the first; patterned
 *   styles (gara dots, country-cloth stripes) use the second and third too.
 *   smallColors (8): for eyes, ears and shoes; one ramp each.
 *   Each part has its own colour, so a head tie and a lappa can differ.
 *
 * SAVES (LOOK_FIELDS: 67 bits)
 *   Every list is a registry (see registry.js): `id` is saved and must never
 *   change or be reused, and must fit in the field's bits. Names come from
 *   strings.js where the creation screen shows them.
 */
(function (FS) {
  'use strict';

  // Colours used in the Petixel art that get replaced.
  const SKIN_KEYS = [[132, 90, 148], [156, 90, 74], [231, 165, 132]];
  const OUTLINE = [90, 57, 57];
  const HAIR_KEYS = [[33, 90, 99], [132, 90, 148], [140, 132, 214], [90, 57, 57], [74, 74, 82]];
  const CLOTH_KEYS = [
    [[132, 90, 148], [181, 57, 82], [255, 82, 82]],      // the Petixel "red" version
    [[33, 90, 99], [66, 165, 132], [148, 214, 156]],    // "emerald" (patterns' second colour)
    [[156, 90, 74], [255, 156, 82], [255, 231, 132]]     // "yellow" (patterns' third colour)
  ];
  const SMALL_KEYS = CLOTH_KEYS[0];
  const BLUSH_KEY = [255, 132, 181];

  /**
   * The saved parts of a look, in save order: [field, list, bits]. A list's ids
   * must be below 2^bits. Change this only with a new save format (saveCodec.js).
   */
  const LOOK_FIELDS = [
    ['body', 'bodies', 1], ['skin', 'skins', 3], ['hair', 'hairs', 4], ['hairColor', 'hairColors', 3], ['face', 'faces', 3],
    ['head', 'heads', 5], ['headColor', 'clothColors', 4],
    ['eyes', 'eyes', 2], ['eyesColor', 'smallColors', 3],
    ['ears', 'ears', 2], ['earsColor', 'smallColors', 3],
    ['neck', 'necks', 3], ['neckColor', 'clothColors', 4],
    ['shoes', 'shoes', 2], ['shoesColor', 'smallColors', 3],
    ['top', 'tops', 4], ['topColor', 'clothColors', 4],
    ['bottom', 'bottoms', 3], ['bottomColor', 'clothColors', 4],
    ['over', 'overs', 3], ['overColor', 'clothColors', 4]
  ];

  const A = FS.Appearance = {
    SKIN_KEYS: SKIN_KEYS,
    OUTLINE: OUTLINE,
    HAIR_KEYS: HAIR_KEYS,
    CLOTH_KEYS: CLOTH_KEYS,
    SMALL_KEYS: SMALL_KEYS,
    BLUSH_KEY: BLUSH_KEY,
    LOOK_FIELDS: LOOK_FIELDS,

    /**
     * Bodies. The player is a man or a woman (`player`: only ids 0-1 fit the
     * save); villagers can also be children and teenagers.
     *   texture     the sheet (assets/chars/...)
     *   cut         which version of a clothing sheet fits it (m, f, c)
     *   headOffset  how many pixels lower than an adult's its head is: hair,
     *               hats, glasses, earrings, blush and beards move down this much
     *   neck, waist the first rows of the top and of the bottom; feet: the lowest
     *               row of skin on the feet (in the walking frames: the standing
     *               frame is 1 higher; the rows below are the soles' outline)
     *   knee        where shorts end
     */
    bodies: FS.makeRegistry('Bodies', [
      { id: 0, key: 'm', texture: 'body_m', cut: 'm', player: true, headOffset: 0, neck: 21, waist: 26, knee: 28, feet: 29 },
      { id: 1, key: 'f', texture: 'body_f', cut: 'f', player: true, headOffset: 0, neck: 21, waist: 26, knee: 28, feet: 29 },
      // A small child (about 4): not drawn yet, so it uses the child's sheet for now
      { id: 2, key: 'small', texture: 'body_c', cut: 'c', headOffset: 2, neck: 23, waist: 27, knee: 29, feet: 29 },
      // A child (about 9): the Petixel child
      { id: 3, key: 'child', texture: 'body_c', cut: 'c', headOffset: 2, neck: 23, waist: 27, knee: 29, feet: 29 },
      // Teenagers: the adults with one row less in the legs (tools/build_assets.py)
      { id: 4, key: 'teen_m', texture: 'body_tm', cut: 'm', headOffset: 1, neck: 22, waist: 27, knee: 29, feet: 29 },
      { id: 5, key: 'teen_f', texture: 'body_tf', cut: 'f', headOffset: 1, neck: 22, waist: 27, knee: 29, feet: 29 }
    ], 7),

    // Skin tones, deepest to lightest. [shadow, base, highlight]. `outline`
    // (optional) replaces the dark outline/eye colour, so faces stay readable
    // on the deepest tones.
    skins: FS.makeRegistry('Skins', [
      { id: 0, key: 's0', colors: [[49, 33, 41], [82, 49, 49], [123, 82, 66]], outline: [24, 16, 16] },
      { id: 1, key: 's1', colors: [[66, 41, 49], [107, 66, 57], [156, 99, 74]], outline: [41, 24, 24] },
      { id: 2, key: 's2', colors: [[90, 57, 74], [132, 82, 66], [189, 123, 90]] },
      { id: 3, key: 's3', colors: [[123, 74, 90], [156, 90, 74], [231, 165, 132]] },
      { id: 4, key: 's4', colors: [[148, 90, 99], [198, 132, 99], [239, 189, 140]] },
      { id: 5, key: 's5', colors: [[156, 90, 74], [222, 156, 123], [255, 214, 148]] },
      { id: 6, key: 's6', colors: [[189, 123, 107], [239, 189, 156], [255, 231, 198]] },
      { id: 7, key: 's7', colors: [[206, 148, 132], [247, 214, 189], [255, 247, 231]] }
    ], 7),

    // Hairstyles. `col` = position in assets/chars/hair.png (48px per style),
    // or -1 for none. Order here is the order on the creation screen.
    hairs: FS.makeRegistry('Hairs', [
      { id: 0, key: 'none', col: -1 },
      { id: 1, key: 'curls', col: 0 },
      { id: 2, key: 'flattop', col: 1 },
      { id: 3, key: 'twists', col: 2 },
      { id: 4, key: 'spiky', col: 3 },
      { id: 5, key: 'puffs', col: 4 },
      { id: 6, key: 'toppuff', col: 5 },
      { id: 7, key: 'braid', col: 6 },
      { id: 8, key: 'cornrows', col: 7 },
      { id: 9, key: 'bun', col: 8 },
      { id: 10, key: 'ponytail', col: 9 },
      { id: 11, key: 'bob', col: 10 },
      { id: 12, key: 'mohawk', col: 11 },
      { id: 13, key: 'elder', col: 12 }
    ], 15),

    // Hair colours: 5 colours each, matching HAIR_KEYS. Beards use them too.
    hairColors: FS.makeRegistry('HairColors', [
      { id: 0, key: 'black', swatch: [49, 41, 49], colors: [[49, 41, 49], [74, 57, 66], [107, 90, 107], [33, 24, 24], [57, 49, 57]] },
      { id: 1, key: 'brown', swatch: [156, 90, 74], colors: [[132, 90, 148], [156, 90, 74], [231, 165, 132], [90, 57, 57], [99, 66, 90]] },
      { id: 2, key: 'grey', swatch: [206, 181, 165], colors: [[140, 123, 115], [206, 181, 165], [247, 247, 222], [90, 57, 57], [90, 57, 57]] },
      { id: 3, key: 'auburn', swatch: [255, 156, 82], colors: [[181, 57, 82], [255, 156, 82], [255, 231, 132], [90, 57, 57], [123, 57, 66]] },
      { id: 4, key: 'violet', swatch: [132, 90, 148], colors: HAIR_KEYS }
    ], 7),

    /**
     * Faces: blush or a beard (never both, so there's room for more beards).
     *   blush   how strongly the cheeks are pink (0-1, mixed into the skin)
     *   sheet   a beard sheet (assets/chars/<sheet>.png), drawn in the hair colour
     */
    faces: FS.makeRegistry('Faces', [
      { id: 0, key: 'none' },
      { id: 1, key: 'blush', blush: 0.7 },
      { id: 2, key: 'blush_light', blush: 0.4 }
      // beards: { id: 3, key: 'beard_short', sheet: 'beard_short' } once they're drawn
    ], 7),

    /**
     * Clothing styles. Every list starts with "none". A style is drawn one of two ways:
     *   band     coloured bands on the body (no new drawing): top 'top' (neck to
     *            waist) or 'long' (neck to the ankles, over the bottom); bottom
     *            'full' (waist to the ankles) or 'knee' (shorts); shoes rows: how
     *            many rows of the feet are coloured (1: just the sole, slippers)
     *   sheet    its own sheet, drawn over the body: assets/chars/<sheet>.png for
     *            things worn on the head (moved down by the body's headOffset), or
     *            <sheet>_<cut>.png for clothes (one per body cut: m, f, c)
     *   pattern  'gara' (tie-dye dots) or 'stripes' (country cloth): uses the
     *            colour's second ramp
     *   creation  offered on the creation screen (head only)
     *   hidesHair a hood, a head wrap that covers the hair
     */
    heads: FS.makeRegistry('Heads', [
      { id: 0, key: 'none', creation: true }
    ], 31),
    eyes: FS.makeRegistry('Eyes', [
      { id: 0, key: 'none' }
    ], 3),
    ears: FS.makeRegistry('Ears', [
      { id: 0, key: 'none' }
    ], 3),
    necks: FS.makeRegistry('Necks', [
      { id: 0, key: 'none' }
    ], 7),
    shoes: FS.makeRegistry('Shoes', [
      { id: 0, key: 'none' },
      { id: 1, key: 'slippers', rows: 1 },
      { id: 2, key: 'shoes', rows: 2 },
      { id: 3, key: 'boots', rows: 4 }
    ], 3),
    tops: FS.makeRegistry('Tops', [
      { id: 0, key: 'none' },
      { id: 1, key: 'shirt', band: 'top' },
      { id: 2, key: 'gara_shirt', band: 'top', pattern: 'gara' },
      { id: 3, key: 'kaftan', band: 'long' },
      { id: 4, key: 'dress', band: 'long' },
      { id: 5, key: 'gara_dress', band: 'long', pattern: 'gara' }
    ], 15),
    bottoms: FS.makeRegistry('Bottoms', [
      { id: 0, key: 'none' },
      { id: 1, key: 'trousers', band: 'full' },
      { id: 2, key: 'shorts', band: 'knee' },
      { id: 3, key: 'lappa', band: 'full' },
      { id: 4, key: 'gara_lappa', band: 'full', pattern: 'gara' },
      { id: 5, key: 'country_cloth', band: 'full', pattern: 'stripes' }
    ], 7),
    overs: FS.makeRegistry('Overs', [
      { id: 0, key: 'none' }
    ], 7),

    // Cloth colours (head, neck, top, bottom, over): up to 3 ramps each (the first
    // for plain cloth; patterns add the others: gara dots, country-cloth stripes)
    clothColors: FS.makeRegistry('ClothColors', [
      { id: 0, key: 'red', ramps: [[[132, 90, 148], [181, 57, 82], [255, 82, 82]]] },
      { id: 1, key: 'orange', ramps: [[[181, 57, 82], [255, 82, 82], [255, 156, 82]], [[156, 90, 74], [255, 156, 82], [255, 231, 132]]] },
      { id: 2, key: 'yellow', ramps: [[[156, 90, 74], [255, 156, 82], [255, 231, 132]]] },
      { id: 3, key: 'green', ramps: [[[57, 107, 66], [123, 156, 57], [255, 231, 132]]] },
      { id: 4, key: 'emerald', ramps: [[[33, 90, 99], [66, 165, 132], [148, 214, 156]]] },
      { id: 5, key: 'aegean', ramps: [[[33, 90, 99], [24, 107, 165], [74, 165, 206]], [[140, 123, 115], [206, 181, 165], [247, 247, 222]]] },
      { id: 6, key: 'sky', ramps: [[[24, 107, 165], [74, 165, 206], [173, 206, 255]]] },
      { id: 7, key: 'blue', ramps: [[[132, 90, 148], [140, 132, 214], [173, 206, 255]]] },
      { id: 8, key: 'purple', ramps: [[[132, 90, 148], [140, 123, 115], [189, 132, 189]]] },
      { id: 9, key: 'plum', ramps: [[[123, 66, 90], [132, 90, 148], [189, 132, 189]], [[181, 57, 82], [255, 156, 82], [255, 231, 132]]] },
      { id: 10, key: 'pink', ramps: [[[132, 90, 148], [189, 132, 189], [255, 132, 181]]] },
      { id: 11, key: 'brown', ramps: [[[132, 90, 148], [156, 90, 74], [231, 165, 132]], [[33, 90, 99], [140, 123, 115], [206, 181, 165]], [[181, 57, 82], [255, 156, 82], [255, 231, 132]]] },
      { id: 12, key: 'gray', ramps: [[[132, 90, 148], [140, 123, 115], [206, 181, 165]]] },
      { id: 13, key: 'white', ramps: [[[140, 123, 115], [206, 181, 165], [247, 247, 222]]] },
      { id: 14, key: 'black', ramps: [[[33, 90, 99], [132, 90, 148], [140, 123, 115]]] }
    ], 15),

    // Small colours (eyes, ears, shoes): one ramp each
    smallColors: FS.makeRegistry('SmallColors', [
      { id: 0, key: 'black', ramps: [[[49, 41, 49], [74, 57, 66], [107, 90, 107]]] },
      { id: 1, key: 'brown', ramps: [[[90, 57, 57], [156, 90, 74], [231, 165, 132]]] },
      { id: 2, key: 'tan', ramps: [[[140, 123, 115], [206, 181, 165], [247, 247, 222]]] },
      { id: 3, key: 'white', ramps: [[[206, 181, 165], [247, 247, 222], [255, 255, 255]]] },
      { id: 4, key: 'silver', ramps: [[[140, 132, 214], [173, 206, 255], [247, 247, 222]]] },
      { id: 5, key: 'gold', ramps: [[[156, 90, 74], [255, 156, 82], [255, 231, 132]]] },
      { id: 6, key: 'red', ramps: [[[132, 90, 148], [181, 57, 82], [255, 82, 82]]] },
      { id: 7, key: 'blue', ramps: [[[33, 90, 99], [24, 107, 165], [74, 165, 206]]] }
    ], 7),

    /**
     * The set outfits on the creation screen: two for each body the player can
     * be. Choosing one sets these parts of the look (not saved as such: the parts
     * are). Names: strings.js outfit_<kind>.
     */
    outfits: [
      { key: 'traditional_m', body: 'm', kind: 'traditional', parts: { top: 'none', topColor: 'red', bottom: 'country_cloth', bottomColor: 'aegean', shoes: 'none', shoesColor: 'brown' } },
      { key: 'modern_m', body: 'm', kind: 'modern', parts: { top: 'shirt', topColor: 'sky', bottom: 'trousers', bottomColor: 'white', shoes: 'slippers', shoesColor: 'black' } },
      { key: 'traditional_f', body: 'f', kind: 'traditional', parts: { top: 'none', topColor: 'red', bottom: 'gara_lappa', bottomColor: 'orange', shoes: 'none', shoesColor: 'brown' } },
      { key: 'modern_f', body: 'f', kind: 'modern', parts: { top: 'gara_dress', topColor: 'plum', bottom: 'none', bottomColor: 'red', shoes: 'slippers', shoesColor: 'black' } }
    ],

    /** A set outfit by body and kind ('traditional' / 'modern'). */
    outfitFor: function (body, kind) {
      return A.outfits.find(function (o) { return o.body === body && o.kind === kind; }) || null;
    },

    /** Which set outfit a look is wearing, if any. */
    outfitOf: function (look) {
      return A.outfits.find(function (o) {
        return o.body === look.body && Object.keys(o.parts).every(function (k) { return look[k] === o.parts[k]; });
      }) || null;
    },

    /** The list a look field takes its value from: A.listFor('topColor') -> A.clothColors */
    listFor: function (field) {
      const f = LOOK_FIELDS.find(function (x) { return x[0] === field; });
      return f ? A[f[1]] : null;
    },

    /**
     * A complete look: every field, from a partial one (villagers write only
     * what they wear). Missing parts are "none", missing colours the first colour.
     */
    fullLook: function (look) {
      const out = {};
      LOOK_FIELDS.forEach(function (f) {
        const v = look && look[f[0]];
        out[f[0]] = v !== undefined && A[f[1]].has(v) ? v : A[f[1]].list[0].key;
      });
      if (look && look.body && A.bodies.has(look.body)) out.body = look.body;
      return out;
    },

    /** The look a brand-new player starts with (changed on the creation screen). */
    defaultLook: function () {
      const look = A.fullLook({ body: 'm', skin: 's1', hair: 'curls', hairColor: 'black' });
      return Object.assign(look, A.outfitFor('m', 'modern').parts);
    }
  };
})(FarmSim);
