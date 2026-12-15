/**
 * CharacterArt.js
 * ===============
 * Builds a character's sprite sheet from a "look" (data/appearance.js) and
 * registers it with Phaser, plus walking animations.
 *
 *   FarmSim.CharacterArt.build(scene, 'char-player', look)
 *
 * It draws the body sheet onto a canvas, palette-swaps it (charRecolor.js),
 * draws the recoloured blush, clothes, accessories, hair and hat on top
 * (drawSheet), and makes Phaser frames 0-11:
 *
 *      frame = directionRow * 3 + step      rows: down, left, right, up
 *      steps: 0 = left foot, 1 = standing, 2 = right foot
 *
 * Calling build() again with the same key redraws the same texture (used by
 * the character creation screen when a choice changes), so sprites already
 * using it simply update.
 */
(function (FS) {
  'use strict';

  const ROWS = { down: 0, left: 1, right: 2, up: 3 };
  const W = 48, H = 128;   // one character sheet: 3 x 16 by 4 x 32

  /** A blank sheet-sized canvas. */
  function canvas() {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    return c;
  }

  /**
   * Copy a sheet (from column `col` of a strip of sheets) onto a new canvas, moved down
   * `down` pixels within each frame (things worn on a smaller body's head), and return
   * its canvas and pixels.
   */
  function pixelsOf(image, col, down) {
    const c = canvas(), ctx = c.getContext('2d');
    for (let r = 0; r < 4; r++) ctx.drawImage(image, (col || 0) * W, r * 32, W, 32 - (down || 0), 0, r * 32 + (down || 0), W, 32 - (down || 0));
    return { canvas: c, ctx: ctx, data: ctx.getImageData(0, 0, W, H) };
  }

  /**
   * Draw a look's whole sheet (3 frames x 4 directions) onto a canvas. `image(key)` gives
   * the picture for a texture key (assets/chars/<key>.png), or nothing if there isn't one
   * (a style not drawn yet is simply left out). Used by the game and the map maker's Looks page.
   *
   * Order: body (skin and clothes in bands), blush or beard, clothing sheets (bottom, top),
   * neck, over, ears, eyes, hair (unless the head item hides it), head.
   */
  function drawSheet(look, image) {
    const A = FS.Appearance, R = FS.CharRecolor;
    look = A.fullLook(look);
    const body = A.bodies.get(look.body), skin = A.skins.get(look.skin);
    const off = body.headOffset || 0;
    const out = canvas(), ctx = out.getContext('2d');
    const bodyImage = image(body.texture);
    if (!bodyImage) return out;

    const b = pixelsOf(bodyImage, 0, 0);
    R.body(b.data.data, W, look);
    b.ctx.putImageData(b.data, 0, 0);
    ctx.drawImage(b.canvas, 0, 0);

    /** Draw a sheet over the character, recoloured by fn(pixels). */
    function layer(key, col, down, fn) {
      const im = key && image(key);
      if (!im) return;
      const p = pixelsOf(im, col, down);
      fn(p.data.data);
      p.ctx.putImageData(p.data, 0, 0);
      ctx.drawImage(p.canvas, 0, 0);
    }
    const hairColors = A.hairColors.get(look.hairColor).colors;
    /** A clothing or accessory part: its style's sheet, recoloured with the part's colour. */
    function part(field, onHead, small) {
      const style = A.listFor(field).get(look[field]);
      if (!style.sheet) return;
      const color = A.listFor(field + 'Color').get(look[field + 'Color']);
      const key = onHead ? style.sheet : style.sheet + '_' + body.cut;
      layer(key, 0, onHead ? off : 0, function (px) { R.cloth(px, color, small ? [A.SMALL_KEYS] : A.CLOTH_KEYS); });
    }

    const face = A.faces.get(look.face);
    if (face.blush) layer('blush', 0, off, function (px) { R.blush(px, skin.colors, face.blush); });
    if (face.sheet) layer(face.sheet, 0, off, function (px) { R.hair(px, hairColors); });
    part('shoes', false, true);
    part('bottom', false, false);
    part('top', false, false);
    part('neck', false, false);
    part('over', false, false);
    part('ears', true, true);
    part('eyes', true, true);
    const hair = A.hairs.get(look.hair), head = A.heads.get(look.head);
    if (hair.col >= 0 && !head.hidesHair) layer('hair', hair.col, off, function (px) { R.hair(px, hairColors); });
    part('head', true, false);
    return out;
  }

  FS.CharacterArt = {
    ROWS: ROWS,
    drawSheet: drawSheet,

    /** Frame number for a direction and step (default: standing). */
    frame: function (dir, step) {
      return ROWS[dir] * 3 + (step === undefined ? 1 : step);
    },

    /** Every picture a look can use: load these in BootScene (missing ones are fine). */
    sheetKeys: function () {
      const A = FS.Appearance, keys = ['blush', 'hair'];
      A.bodies.list.forEach(function (b) { if (keys.indexOf(b.texture) < 0) keys.push(b.texture); });
      A.faces.list.forEach(function (f) { if (f.sheet) keys.push(f.sheet); });
      [['heads', 1], ['eyes', 1], ['ears', 1], ['necks', 0], ['shoes', 0], ['tops', 0], ['bottoms', 0], ['overs', 0]].forEach(function (l) {
        A[l[0]].list.forEach(function (s) {
          if (!s.sheet) return;
          if (l[1]) keys.push(s.sheet);
          else ['m', 'f', 'c'].forEach(function (cut) { keys.push(s.sheet + '_' + cut); });
        });
      });
      return keys;
    },

    build: function (scene, key, look) {
      const sheet = drawSheet(look, function (k) { return scene.textures.exists(k) ? scene.textures.get(k).getSourceImage() : null; });

      // Into a Phaser canvas texture (created once, then redrawn).
      let tex = scene.textures.exists(key) ? scene.textures.get(key) : null;
      if (!tex) {
        tex = scene.textures.createCanvas(key, W, H);
        for (let i = 0; i < 12; i++) tex.add(i, 0, (i % 3) * 16, Math.floor(i / 3) * 32, 16, 32);
      }
      tex.context.clearRect(0, 0, W, H);
      tex.context.drawImage(sheet, 0, 0);
      tex.refresh();

      FS.CharacterArt.makeWalkAnims(scene, key, 8);
      return key;
    },

    /** Walking animations "<key>-walk-<dir>", stepping 0,1,2,1. */
    makeWalkAnims: function (scene, key, rate) {
      Object.keys(ROWS).forEach(function (dir) {
        const ak = key + '-walk-' + dir;
        if (scene.anims.exists(ak)) return;
        const r = ROWS[dir];
        scene.anims.create({
          key: ak,
          frames: [0, 1, 2, 1].map(function (c) { return { key: key, frame: r * 3 + c }; }),
          frameRate: rate,
          repeat: -1
        });
      });
    }
  };
})(FarmSim);
