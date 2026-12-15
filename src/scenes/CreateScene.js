/**
 * CreateScene.js
 * ==============
 * The character creation screen, shown once at the start of a new game.
 * The player chooses:
 *
 *   Body         Boy / Girl
 *   Skin         colour swatches (no names, on purpose)
 *   Hair         style, with arrows
 *   Hair colour  colour swatches
 *   Face         plain, blush (and beards, once drawn), with arrows
 *   Clothes      one of two set outfits for the body: Traditional or Modern
 *                (appearance.js "outfits"); everything else is chosen later
 *   Head         a head tie, a hat or a head covering: only the head items
 *                marked "creation" (the row is left out while there's only "none")
 *
 * A large preview walks in place and turns, and is redrawn instantly when a
 * choice changes (it's the same palette swap the game uses; see
 * CharacterArt.js). "Start farming!" saves the look and starts the game.
 *
 * Controls: Up/Down choose a row, Left/Right change it, Space/Enter on the
 * last row starts. Everything can also be tapped.
 *
 * To offer more options, add entries in data/appearance.js - this screen
 * builds its rows from those lists.
 */
(function (FS) {
  'use strict';

  const C = FS.Config;
  const W = C.GAME_WIDTH, H = C.GAME_HEIGHT;
  const FONT = FS.Config.FONT, TEXT = FS.Config.TEXT, TEXT_BIG = FS.Config.TEXT_BIG;
  const PAD = FS.Config.TEXT_PAD, PAD_BIG = FS.Config.TEXT_BIG_PAD;

  function hex(rgb) { return Phaser.Display.Color.GetColor(rgb[0], rgb[1], rgb[2]); }

  class CreateScene extends Phaser.Scene {
    constructor() { super('Create'); }

    create() {
      const A = FS.Appearance;
      const CR = FS.Colors;
      this.look = FS.Session.state.look ? Object.assign({}, FS.Session.state.look) : A.defaultLook();
      this.row = 0;
      this.cameras.main.setBackgroundColor('#396b42');

      // Rows: each has a list of option keys and the look field it changes.
      const keys = function (list) { return list.map(function (e) { return e.key; }); };
      const heads = A.heads.list.filter(function (h) { return h.creation; });
      this.rows = [
        { field: 'body', label: 'create_body', options: keys(A.bodies.list.filter(function (b) { return b.player; })), choices: 'body_' },
        { field: 'skin', label: 'create_skin', options: keys(A.skins.list), swatches: A.skins },
        { field: 'hair', label: 'create_hair', options: keys(A.hairs.list) },
        { field: 'hairColor', label: 'create_hair_color', options: keys(A.hairColors.list), swatches: A.hairColors },
        { field: 'face', label: 'create_face', options: keys(A.faces.list) },
        { field: 'outfit', label: 'create_clothes', options: ['traditional', 'modern'], choices: 'outfit_' }
      ];
      if (heads.length > 1) this.rows.push({ field: 'head', label: 'create_head', options: keys(heads) });
      this.rows.push({ done: true });
      if (!A.outfitOf(this.look)) Object.assign(this.look, A.outfitFor(this.look.body, 'modern').parts);

      // ---- Left: preview
      this.add.image(14, 14, FS.UIArt.panel(this, 196, 332)).setOrigin(0, 0);
      FS.CharacterArt.build(this, 'char-player', this.look);
      this.preview = this.add.sprite(112, 170, 'char-player', 1).setScale(5);
      this.previewDirs = ['down', 'left', 'up', 'right'];
      this.previewDir = 0;
      this.preview.anims.play('char-player-walk-down');
      this.time.addEvent({ delay: 1600, loop: true, callback: this.turnPreview, callbackScope: this });

      // ---- Right: title and rows
      this.add.image(220, 14, FS.UIArt.panel(this, 406, 332)).setOrigin(0, 0);
      this.add.text(423, 34, FS.t('create_title'), { fontFamily: FONT, fontSize: TEXT_BIG, padding: PAD_BIG, color: CR.yellow, stroke: CR.dark, strokeThickness: 4 }).setOrigin(0.5, 0);
      this.add.text(423, 66, FS.t('create_subtitle'), { fontFamily: FONT, fontSize: TEXT, padding: PAD, color: CR.cream }).setOrigin(0.5, 0);

      this.rowY = this.rows.map(function (row, i) { return row.done ? 98 + i * 31 + 6 : 98 + i * 31; });
      this.highlight = this.add.rectangle(234, 0, 378, 30, CR.yellowHex, 0.16).setOrigin(0, 0.5);
      this.widgets = [];
      this.rows.forEach(function (row, i) { this.buildRow(row, i); }, this);

      const touch = this.sys.game.device.input.touch || C.FORCE_TOUCH === true;
      this.add.text(112, 336, FS.t(touch ? 'create_help_touch' : 'create_help_keys'), {
        fontFamily: FONT, fontSize: TEXT, padding: PAD, color: CR.sky, align: 'center', wordWrap: { width: 176 }
      }).setOrigin(0.5, 1);

      this.input.keyboard.on('keydown', this.onKey, this);
      this.input.on('pointerdown', function () { try { window.focus(); } catch (e) { /* ignore */ } });
      this.refresh();
    }

    // --------------------------------------------------------------- building
    buildRow(row, i) {
      const CR = FS.Colors;
      const y = this.rowY[i];
      const w = { row: row };
      this.widgets[i] = w;

      if (row.done) {
        const btn = this.add.image(423, y, FS.UIArt.panel(this, 200, 36)).setInteractive();
        this.add.image(352, y, 'ui_buttons', 'check').setScale(0.5);
        this.add.text(436, y, FS.t('create_done'), { fontFamily: FONT, fontSize: TEXT, padding: PAD, color: CR.yellow }).setOrigin(0.5);
        btn.on('pointerdown', function () { this.row = i; this.finish(); }, this);
        return;
      }

      this.add.text(244, y, FS.t(row.label), { fontFamily: FONT, fontSize: TEXT, padding: PAD, color: CR.cream }).setOrigin(0, 0.5);

      if (row.swatches) {
        // Colour swatches
        w.swatches = row.options.map(function (key, j) {
          const entry = row.swatches.get(key);
          const rgb = entry.swatch || entry.colors[1];
          const sw = this.add.rectangle(352 + j * 32, y, 24, 24, hex(rgb)).setInteractive();
          sw.on('pointerdown', function () { this.row = i; this.set(row, key); }, this);
          return sw;
        }, this);
      } else if (row.choices) {
        // Two labelled choices
        w.choices = row.options.map(function (key, j) {
          const x = 410 + j * 124;
          const box = this.add.rectangle(x, y, 116, 26, CR.blueHex, 1).setInteractive();
          const label = this.add.text(x, y, FS.t(row.choices + key), { fontFamily: FONT, fontSize: TEXT, padding: PAD, color: CR.cream }).setOrigin(0.5);
          box.on('pointerdown', function () { this.row = i; this.set(row, key); }, this);
          return { box: box, label: label };
        }, this);
      } else {
        // < value >
        const left = this.add.image(372, y, 'ui_buttons', 'left').setScale(0.6).setInteractive();
        const right = this.add.image(572, y, 'ui_buttons', 'right').setScale(0.6).setInteractive();
        left.on('pointerdown', function () { this.row = i; this.step(row, -1); }, this);
        right.on('pointerdown', function () { this.row = i; this.step(row, 1); }, this);
        w.value = this.add.text(472, y, '', { fontFamily: FONT, fontSize: TEXT, padding: PAD, color: CR.cream }).setOrigin(0.5);
      }
    }

    // ---------------------------------------------------------------- choices
    set(row, key) {
      const A = FS.Appearance;
      if (row.field === 'outfit') {
        Object.assign(this.look, A.outfitFor(this.look.body, key).parts);
      } else if (row.field === 'body') {
        // The same kind of outfit, in the new body's version
        const kind = (A.outfitOf(this.look) || { kind: 'modern' }).kind;
        this.look.body = key;
        Object.assign(this.look, A.outfitFor(key, kind).parts);
      } else {
        this.look[row.field] = key;
      }
      FS.CharacterArt.build(this, 'char-player', this.look);
      this.refresh();
    }

    step(row, dir) {
      const n = row.options.length;
      const now = row.field === 'outfit' ? (FS.Appearance.outfitOf(this.look) || {}).kind : this.look[row.field];
      const i = row.options.indexOf(now);
      this.set(row, row.options[(i + dir + n) % n]);
    }

    /** Redraw selection marks to match this.look and the current row. */
    refresh() {
      const CR = FS.Colors;
      this.highlight.y = this.rowY[this.row];
      this.highlight.setSize(this.rows[this.row].done ? 0 : 378, 30);
      this.widgets.forEach(function (w) {
        const row = w.row;
        if (row.done) return;
        const current = row.field === 'outfit' ? (FS.Appearance.outfitOf(this.look) || {}).kind : this.look[row.field];
        if (w.swatches) {
          w.swatches.forEach(function (sw, j) {
            const on = row.options[j] === current;
            sw.setStrokeStyle(on ? 3 : 2, on ? CR.yellowHex : CR.darkHex, 1);
          });
        } else if (w.choices) {
          w.choices.forEach(function (c, j) {
            const on = row.options[j] === current;
            c.box.setStrokeStyle(on ? 3 : 2, on ? CR.yellowHex : CR.darkHex, 1);
            c.box.setFillStyle(on ? CR.blueHex : 0x394a5a, 1);
          });
        } else {
          w.value.setText(FS.t(row.field + '_' + current));
        }
      }, this);
    }

    turnPreview() {
      this.previewDir = (this.previewDir + 1) % 4;
      this.preview.anims.play('char-player-walk-' + this.previewDirs[this.previewDir]);
    }

    // ----------------------------------------------------------------- input
    onKey(e) {
      const k = e.key;
      const row = this.rows[this.row];
      if (k === 'ArrowUp' || k === 'w' || k === 'W') { this.row = (this.row + this.rows.length - 1) % this.rows.length; this.refresh(); }
      else if (k === 'ArrowDown' || k === 's' || k === 'S') { this.row = (this.row + 1) % this.rows.length; this.refresh(); }
      else if (!row.done && (k === 'ArrowLeft' || k === 'a' || k === 'A')) this.step(row, -1);
      else if (!row.done && (k === 'ArrowRight' || k === 'd' || k === 'D')) this.step(row, 1);
      else if (k === ' ' || k === 'Enter' || k === 'z' || k === 'Z') {
        if (row.done) this.finish(); else this.step(row, 1);
      }
    }

    finish() {
      if (this.finished) return;
      this.finished = true;
      const state = FS.Session.state;
      FS.State.setLook(state, this.look);
      FS.Session.save();
      this.cameras.main.fadeOut(300, 0, 0, 0);
      this.cameras.main.once('camerafadeoutcomplete', function () { FS.startWorld(this, true); }, this);
    }
  }

  FS.CreateScene = CreateScene;
})(FarmSim);
