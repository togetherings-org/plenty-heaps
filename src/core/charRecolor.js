/**
 * charRecolor.js
 * ==============
 * The pixel-level palette swap for characters (see data/appearance.js for
 * the idea). Works on raw RGBA pixel arrays, so it has no Phaser code and is
 * tested in Node. CharacterArt.js feeds it pixels from a canvas.
 *
 * Character sheets are 3 frames wide x 4 directions tall, each frame 16x32.
 * Each body says which rows are its neck, waist, knees and feet (in the
 * walking frames; the middle "standing" frame is one row higher, because the
 * body bobs up).
 */
(function (FS) {
  'use strict';

  const FRAME_W = 16, FRAME_H = 32;

  /** Index of `rgb` in a list of [r,g,b] keys, or -1. */
  function keyIndex(keys, r, g, b) {
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k[0] === r && k[1] === g && k[2] === b) return i;
    }
    return -1;
  }

  function put(px, i, c) { px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; }

  /**
   * A colour's three ramps, filling in the ones it doesn't have: the second
   * (gara dots, stripes) is its own highlight, the third its shadow.
   */
  function ramps(color) {
    const r = color.ramps, a = r[0];
    return [a, r[1] || [a[0], a[2], a[2]], r[2] || [a[0], a[0], a[1]]];
  }

  /** Is this pixel of a patterned cloth in its second colour? (x, y within the frame) */
  function patterned(pattern, k, x, y) {
    if (pattern === 'gara') return k === 1 && (x + y) % 3 === 0;
    if (pattern === 'stripes') return x % 3 === 0;
    return false;
  }

  FS.CharRecolor = {
    FRAME_W: FRAME_W,
    FRAME_H: FRAME_H,
    ramps: ramps,

    /**
     * Recolour a body sheet in place for a look: skin, then clothes in bands
     * (see appearance.js), then the feet. px = RGBA array, width = sheet width.
     * `look` must be complete (FS.Appearance.fullLook).
     */
    body: function (px, width, look) {
      const A = FS.Appearance;
      const keys = A.SKIN_KEYS, ol = A.OUTLINE;
      const body = A.bodies.get(look.body), skin = A.skins.get(look.skin);
      const skinColors = skin.colors, outline = skin.outline;
      const top = A.tops.get(look.top), bottom = A.bottoms.get(look.bottom), shoes = A.shoes.get(look.shoes);
      const topRamps = ramps(A.clothColors.get(look.topColor));
      const bottomRamps = ramps(A.clothColors.get(look.bottomColor));
      const shoeRamp = A.smallColors.get(look.shoesColor).ramps[0];
      const long = top.band === 'long';
      const height = px.length / 4 / width;

      function cloth(style, rs, k, x, fy) {
        return rs[patterned(style.pattern, k, x, fy) ? 1 : 0][k];
      }

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          if (px[i + 3] === 0) continue;
          if (outline && px[i] === ol[0] && px[i + 1] === ol[1] && px[i + 2] === ol[2]) {
            put(px, i, outline);                      // darker outline/eyes for deep tones
            continue;
          }
          const k = keyIndex(keys, px[i], px[i + 1], px[i + 2]);
          if (k < 0) continue;                        // eye whites, mouth: keep
          const fx = x % FRAME_W;
          const bob = Math.floor(x / FRAME_W) % 3 === 1 ? 1 : 0;   // middle frame sits 1px higher
          const fy = y % FRAME_H + bob;               // the row as in a walking frame
          let c = skinColors[k];
          if (fy <= body.feet && fy > body.feet - (shoes.rows || 0)) c = shoeRamp[k];
          else if (fy < body.neck) c = skinColors[k];
          else if (fy < body.waist) { if (top.band) c = cloth(top, topRamps, k, fx, fy); }
          else if (long) c = cloth(top, topRamps, k, fx, fy);
          else if (bottom.band === 'full' || (bottom.band === 'knee' && fy < body.knee)) c = cloth(bottom, bottomRamps, k, fx, fy);
          put(px, i, c);
        }
      }
    },

    /** Recolour a hair (or beard) sheet in place. */
    hair: function (px, hairColors) {
      const keys = FS.Appearance.HAIR_KEYS;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] === 0) continue;
        const k = keyIndex(keys, px[i], px[i + 1], px[i + 2]);
        if (k >= 0) put(px, i, hairColors[k]);
      }
    },

    /**
     * Recolour a clothing, hat or accessory sheet in place: the pixels in the
     * key ramps (CLOTH_KEYS or SMALL_KEYS) become the colour's ramps.
     */
    cloth: function (px, color, keyRamps) {
      const rs = ramps(color);
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] === 0) continue;
        for (let r = 0; r < keyRamps.length; r++) {
          const k = keyIndex(keyRamps[r], px[i], px[i + 1], px[i + 2]);
          if (k >= 0) { put(px, i, rs[r][k]); break; }
        }
      }
    },

    /**
     * Recolour a blush sheet in place: BLUSH_KEY pixels become the skin's base
     * colour mixed with pink by `amount` (0-1).
     */
    blush: function (px, skinColors, amount) {
      const B = FS.Appearance.BLUSH_KEY, s = skinColors[1];
      const c = [0, 1, 2].map(function (j) { return Math.round(s[j] + (B[j] - s[j]) * amount); });
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] === 0) continue;
        if (px[i] === B[0] && px[i + 1] === B[1] && px[i + 2] === B[2]) put(px, i, c);
        else px[i + 3] = 0;
      }
    }
  };
})(FarmSim);
