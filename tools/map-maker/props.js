/*
 * Props in the map maker: things that stand on the ground (a hut, a tree, a fence post, the
 * shipping bin), placed as one thing in half squares on a map's "props" object layer.
 *
 * The prop list is in maps-src/tiles.json ("props"): each prop has a name, a size in squares
 * (w x h), its tiles (one or more lists of tile names, row by row, drawn in order), the squares
 * that block the player ("solid": [column, row]), its base line (pixels down from its top, where it
 * meets the ground: the game draws it in front of the player when the player is above that line,
 * behind when below) and its kind:
 *   stand  drawn with the player and the villagers, in order of base lines (most props)
 *   flat   always under everyone (a rug, a well's stone ring)
 *   over   always over everyone (a high branch, a banner)
 *
 * A placed prop is an object whose name is the prop's name, with optional properties flip (drawn
 * the other way round), nudge (in front of / behind props with the same base line), chapter and
 * when (only there in some chapters, or when a condition holds, like event layers).
 *
 * The Props tool works like the other tools: click to choose a prop on the map (and drag it to
 * move it); click an empty place to put down the prop chosen in the list; Shift+click puts one down
 * even on top of another; Alt+click removes one; right-click shows what's here.
 */
'use strict';

let chosenProp = null;        // the placed prop being edited
let chosenPropName = '';      // the prop the Props tool puts down
const PROP_KINDS = [{ value: 'stand', text: 'Stands (in front of or behind the player)' },
  { value: 'flat', text: 'Flat (always under everyone)' }, { value: 'over', text: 'Over (always over everyone)' }];
const KIND_ORDER = { flat: 0, stand: 1, over: 2 };

function propDefs() { if (!P.catalog.props) P.catalog.props = []; return P.catalog.props; }
function propDef(name) { return propDefs().find(d => d.name === name) || null; }
function placedProps(m) { return ensureLayer(m, 'props').objects; }
function uniquePropName(base) {
  base = (base || 'prop').toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^[^a-z]+/, '') || 'prop';
  if (!propDef(base)) return base;
  let i = 2;
  while (propDef(base + i)) i++;
  return base + i;
}
function propUses(name) {
  let n = 0;
  Object.keys(P.maps).forEach(k => { n += placedProps(P.maps[k]).filter(o => o.name === name).length; });
  return n;
}
/** The prop list changed (it's saved with the tile list). */
function propsChanged() {
  catalogDirty = true;
  markDirty();
  showPropList();
  showInspector();
  requestDraw();
}
function addPropDef(def) {
  propDefs().push(def);
  chosenPropName = def.name;
  propsChanged();
}

/** Where a placed prop meets the ground and its draw order, as in the game (MapView). */
function propOrder(o, def) {
  return KIND_ORDER[def.kind || 'stand'] * 1e6 + FarmSim.MapView.propBase(o, def) + (prop(o, 'nudge', 0) || 0) / 100;
}
function previewCtx() {
  return { season: preview.season, rain: preview.rain, night: preview.night, tide: preview.tide, chapter: previewChapter() };
}
/** Only there sometimes (a chapter, a condition). */
function propSometimes(o) { return !!(prop(o, 'chapter', '') || prop(o, 'when', '')); }

let blockedCache = null;
/** The squares props block: "x,y". Props there only sometimes count only in the preview, when they're shown. */
function propBlocked(m) {
  const key = cur + '|' + editCount + '|' + (preview.on ? JSON.stringify(previewCtx()) : '');
  if (blockedCache && blockedCache.key === key && blockedCache.m === m) return blockedCache.set;
  const set = new Set();
  placedProps(m).forEach(o => {
    const def = propDef(o.name);
    if (!def) return;
    if (preview.on ? !FarmSim.MapView.propShown(o, previewCtx()) : propSometimes(o)) return;
    FarmSim.MapView.propSquares(o, def).forEach(sq => set.add(sq[0] + ',' + sq[1]));
  });
  blockedCache = { key: key, m: m, set: set };
  return set;
}

/** Draw one prop's tiles with its top-left at x, y (screen pixels), s pixels to a square. */
function drawPropTiles(c, def, x, y, s, flip) {
  const ctx2 = preview.on ? previewCtx() : null;
  c.save();
  if (flip) { c.translate(x + def.w * s, y); c.scale(-1, 1); } else c.translate(x, y);
  (def.layers || []).forEach(lay => lay.forEach((n, i) => {
    if (!n) return;
    let idx = tileIdx(n);
    if (idx === undefined) return;
    if (ctx2) idx = FarmSim.MapView.propTile(idx, ctx2);
    drawTile(c, idx, (i % def.w) * s, Math.floor(i / def.w) * s, s);
  }));
  c.restore();
}

/**
 * Draw the props: pass 'under' (flat and standing props, before the Overhead layer) or 'over'
 * (props over everyone, after it, and the Props tool's outlines).
 */
function drawProps(m, s, pass) {
  const list = placedProps(m).map(o => ({ o: o, def: propDef(o.name) })).filter(p => p.def);
  list.sort((a, b) => propOrder(a.o, a.def) - propOrder(b.o, b.def));
  const pc = preview.on ? previewCtx() : null;
  list.forEach(p => {
    const o = p.o, def = p.def, x = view.ox + o.x / T * s, y = view.oy + o.y / T * s;
    if ((def.kind === 'over') !== (pass === 'over')) return;
    if (pc && !FarmSim.MapView.propShown(o, pc)) return;
    ctx.globalAlpha = !pc && propSometimes(o) ? 0.6 : 1;
    drawPropTiles(ctx, def, x, y, s, !!prop(o, 'flip', false));
    ctx.globalAlpha = 1;
  });
  if (preview.on || pass !== 'over') return;
  // Unknown props (removed from the list) show as a red box
  placedProps(m).filter(o => !propDef(o.name)).forEach(o => {
    ctx.strokeStyle = '#e53935';
    ctx.strokeRect(view.ox + o.x / T * s + 0.5, view.oy + o.y / T * s + 0.5, s - 1, s - 1);
  });
  if (tool !== 'props') return;
  // With the Props tool: every prop's outline, and the chosen one's base line and solid squares
  list.forEach(p => {
    const o = p.o, def = p.def, x = view.ox + o.x / T * s, y = view.oy + o.y / T * s;
    const chosen = o === chosenProp;
    ctx.strokeStyle = chosen ? '#e8c170' : 'rgba(232,193,112,0.35)';
    ctx.lineWidth = chosen ? 2 : 1;
    ctx.strokeRect(x + 0.5, y + 0.5, def.w * s - 1, def.h * s - 1);
    ctx.lineWidth = 1;
    if (propSometimes(o)) {
      ctx.font = '11px system-ui, sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#e8c170';
      ctx.fillText((prop(o, 'chapter', '') ? 'ch ' + prop(o, 'chapter') + ' ' : '') + (prop(o, 'when', '') ? prop(o, 'when') : ''), x + 3, y + 3);
    }
    if (!chosen) return;
    FarmSim.MapView.propSolid(o, def).forEach(b => {
      ctx.fillStyle = 'rgba(229,57,53,0.3)';
      ctx.fillRect(view.ox + b.x / T * s, view.oy + b.y / T * s, s, s);
    });
    const by = view.oy + FarmSim.MapView.propBase(o, def) / T * s;
    ctx.strokeStyle = '#4fc3f7';
    ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(x - 4, by + 0.5); ctx.lineTo(x + def.w * s + 4, by + 0.5); ctx.stroke();
    ctx.setLineDash([]);
  });
}

/** Where the chosen prop would go with the mouse at px, py (map pixels): its bottom middle under the mouse. */
function propSpot(def, px, py) {
  return { x: Math.round((px - def.w * T / 2) / HALF) * HALF, y: Math.round((py - def.h * T + HALF) / HALF) * HALF };
}
function drawPropGhost(m, h, s) {
  const def = propDef(chosenPropName);
  if (!def || propAt(m, h.px, h.py)) return;
  const at = propSpot(def, h.px, h.py);
  ctx.globalAlpha = 0.55;
  drawPropTiles(ctx, def, view.ox + at.x / T * s, view.oy + at.y / T * s, s, false);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.6)';
  ctx.strokeRect(view.ox + at.x / T * s + 0.5, view.oy + at.y / T * s + 0.5, def.w * s - 1, def.h * s - 1);
}

/** Does a placed prop have a tile at this point (map pixels)? */
function propHas(o, def, px, py) {
  if (px < o.x || py < o.y || px >= o.x + def.w * T || py >= o.y + def.h * T) return false;
  let col = Math.floor((px - o.x) / T);
  const r = Math.floor((py - o.y) / T);
  if (prop(o, 'flip', false)) col = def.w - 1 - col;
  return (def.layers || []).some(lay => !!lay[r * def.w + col]);
}
/** Every placed prop at a point, the one drawn on top first (a tile there counts before an empty corner of its box). */
function propsAt(m, px, py) {
  const list = placedProps(m).filter(o => {
    const def = propDef(o.name) || { w: 1, h: 1, layers: [[1]] };
    return px >= o.x && py >= o.y && px < o.x + def.w * T && py < o.y + def.h * T;
  });
  const order = o => { const def = propDef(o.name); return def ? propOrder(o, def) + (propHas(o, def, px, py) ? 1e7 : 0) : 2e7; };
  return list.sort((a, b) => order(b) - order(a));
}
function propAt(m, px, py) { return propsAt(m, px, py)[0] || null; }

function placeProp(m, name, px, py) {
  const def = propDef(name);
  if (!def) { status('Choose a prop in the list on the right first.'); return null; }
  const at = propSpot(def, px, py);
  begin();
  const o = { id: placedProps(m).reduce((a, x) => Math.max(a, x.id || 0), 0) + 1, name: name, type: 'prop',
    x: at.x, y: at.y, width: def.w * T, height: def.h * T, rotation: 0, visible: true, properties: [] };
  placedProps(m).push(o);
  return o;
}

function propsMouseDown(e, m, c) {
  if (e.altKey) {
    const gone = propAt(m, c.px, c.py);
    if (gone) { chosenProp = gone; deleteProp(); }
    return;
  }
  const o = e.shiftKey ? null : propAt(m, c.px, c.py);
  if (o) {
    chosenProp = o;
    drag = { prop: o, start: c, x: o.x, y: o.y, began: false };
  } else if (inMap(m, c.x, c.y) && propDef(chosenPropName)) {
    chosenProp = placeProp(m, chosenPropName, c.px, c.py);
  } else {
    chosenProp = null;
    if (!propDef(chosenPropName)) status('Choose a prop in the list on the right, then click the map to put it down.');
  }
  showInspector();
}
function propsMouseMove(m, c) {
  const dx = Math.round((c.px - drag.start.px) / HALF) * HALF, dy = Math.round((c.py - drag.start.py) / HALF) * HALF;
  if (!drag.began && (dx || dy)) { begin(); drag.began = true; }
  if (!drag.began) return;
  drag.prop.x = drag.x + dx;
  drag.prop.y = drag.y + dy;
  editCount++;
  showInspector();
}

function deleteProp() {
  const m = map();
  if (!chosenProp) return;
  begin();
  ensureLayer(m, 'props').objects = placedProps(m).filter(o => o !== chosenProp);
  chosenProp = null;
  showInspector();
  requestDraw();
}
function flipProp() {
  if (!chosenProp) return;
  begin();
  setProp(chosenProp, 'flip', prop(chosenProp, 'flip', false) ? undefined : true, 'bool');
  showInspector();
  requestDraw();
}
/** In front of (+1) or behind (-1) other props on the same base line. */
function nudgeProp(d) {
  if (!chosenProp) return;
  begin();
  const n = Math.max(-9, Math.min(9, (prop(chosenProp, 'nudge', 0) || 0) + d));
  setProp(chosenProp, 'nudge', n || undefined, 'int');
  showInspector();
  requestDraw();
}

// ------------------------------------------------------------ the inspector (Props tool)
function propsInspector(box) {
  const m = map();
  if (chosenProp && placedProps(m).includes(chosenProp)) return propInspector(box, m, chosenProp);
  chosenProp = null;
  box.appendChild(el('h2', { text: 'Props' }));
  const def = propDef(chosenPropName);
  box.appendChild(el('p', {}, def ? [el('b', { text: def.name }), ' · ', el('button', { text: 'Edit…', onclick: () => editPropDialog(def) })]
    : [el('span', { class: 'muted', text: 'No prop chosen: choose one in the list on the right.' })]));
  box.appendChild(el('p', { class: 'hint', text: 'Click an empty place to put the chosen prop down (its bottom middle goes under the mouse, in half squares). Click a prop to choose it, drag to move it. Shift+click: put one down on top of another. Alt+click: remove one. X: flip the chosen prop. [ and ]: send it back or bring it forward among props on the same line. Delete: remove it.' }));
}
function propInspector(box, m, o) {
  const def = propDef(o.name);
  box.appendChild(el('h2', { text: 'Prop' }));
  const names = propDefs().map(d => d.name);
  if (names.indexOf(o.name) === -1) names.unshift(o.name);
  box.appendChild(row('Prop', select(names, o.name, v => {
    begin();
    o.name = v;
    const d = propDef(v);
    if (d) { o.width = d.w * T; o.height = d.h * T; }
    showInspector();
    requestDraw();
  })));
  if (!def) box.appendChild(el('p', { class: 'warn', text: 'This prop isn\'t in the prop list (it was removed or renamed).' }));
  ['x', 'y'].forEach(k => {
    const i = el('input', { type: 'number', step: 0.5, min: 0, value: Math.round(o[k] / HALF) / 2 });
    onEdit(i, () => { o[k] = Math.max(0, Math.round((parseFloat(i.value) || 0) * 2)) * HALF; editCount++; requestDraw(); });
    box.appendChild(row(k === 'x' ? 'Across' : 'Down', i));
  });
  const flip = el('input', { type: 'checkbox', checked: !!prop(o, 'flip', false) });
  flip.addEventListener('change', () => { begin(); setProp(o, 'flip', flip.checked ? true : undefined, 'bool'); requestDraw(); });
  box.appendChild(row('Flipped (X)', flip));
  box.appendChild(row('Order', el('span', {}, [
    el('button', { text: 'Send back [', onclick: () => nudgeProp(-1) }), ' ',
    el('b', { text: String(prop(o, 'nudge', 0) || 0) }), ' ',
    el('button', { text: 'Bring forward ]', onclick: () => nudgeProp(1) })])));
  const chs = el('input', { value: prop(o, 'chapter', ''), placeholder: 'every chapter' });
  onEdit(chs, () => { setProp(o, 'chapter', chs.value.trim().replace(/\s+/g, '')); requestDraw(); });
  box.appendChild(row('Chapters', chs));
  const when = el('input', { value: prop(o, 'when', ''), placeholder: 'always' });
  onEdit(when, () => { setProp(o, 'when', when.value.trim()); requestDraw(); });
  box.appendChild(row('Shown when', when));
  box.appendChild(el('p', { class: 'hint', text: 'Chapters: 3+ from chapter 3 on, 1-2, 2,4 (empty: every chapter). Shown when: a condition like an event layer\'s (rain, season:harmattan, night, flag:name). Props there only sometimes don\'t block the player in the map checks.' }));
  box.appendChild(el('p', {}, [
    def ? el('button', { text: 'Edit this prop…', title: 'Its tiles, solid squares and base line (for every one placed)', onclick: () => editPropDialog(def) }) : '', ' ',
    el('button', { class: 'danger', text: 'Delete', onclick: deleteProp })]));
}

// ------------------------------------------------------------ the prop list (right-hand panel)
function propThumb(def, size) {
  const sc = Math.max(0.5, Math.min(2, size / (Math.max(def.w, def.h) * T)));
  const cv = el('canvas', { width: Math.ceil(def.w * T * sc), height: Math.ceil(def.h * T * sc) });
  const c = cv.getContext('2d');
  c.imageSmoothingEnabled = false;
  drawPropTiles(c, def, 0, 0, T * sc, false);
  return cv;
}
function showPropList() {
  const box = $('prop-list'), buttons = $('prop-buttons');
  if (!box || !P) return;
  box.textContent = '';
  propDefs().forEach(def => {
    const b = el('button', { class: def.name === chosenPropName ? 'on' : '', title: def.name + ' · ' + def.w + ' × ' + def.h + ' · ' + (def.kind || 'stand') + ' · double-click to edit' },
      [propThumb(def, 48), el('span', { text: def.name })]);
    b.addEventListener('click', () => { chosenPropName = def.name; chosenProp = null; if (tool !== 'props') setTool('props'); else showInspector(); showPropList(); });
    b.addEventListener('dblclick', () => editPropDialog(def));
    box.appendChild(b);
  });
  if (!propDefs().length) box.appendChild(el('span', { class: 'muted', text: 'No props yet.' }));
  if (buttons) {
    buttons.textContent = '';
    buttons.appendChild(el('button', { text: 'New prop from the chosen tiles', title: 'The tiles chosen in the tile list, as one prop', onclick: propFromPalette }));
    const def = propDef(chosenPropName);
    if (def) {
      buttons.appendChild(el('button', { text: 'Edit…', onclick: () => editPropDialog(def) }));
      buttons.appendChild(el('button', { text: 'Remove', onclick: () => removePropDef(def) }));
    }
  }
}
function removePropDef(def) {
  const n = propUses(def.name);
  if (n) { alert(def.name + ' is placed ' + n + ' time' + (n === 1 ? '' : 's') + ' on the maps. Remove those first (right-click them, or Alt+click with the Props tool).'); return; }
  if (!confirm('Remove the prop ' + def.name + ' from the list? (Its tiles stay in the tile list.)')) return;
  P.catalog.props = propDefs().filter(d => d !== def);
  if (chosenPropName === def.name) chosenPropName = '';
  propsChanged();
}

/** A new prop from the tiles chosen in the tile list (the palette), as they're laid out there. */
function propFromPalette() {
  const r = paletteChoice, w = Math.abs(r.x1 - r.x0) + 1, h = Math.abs(r.y1 - r.y0) + 1;
  const x0 = Math.min(r.x0, r.x1), y0 = Math.min(r.y0, r.y1), names = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = paletteTileAt(x0 + x, y0 + y);
    names.push(i < 0 ? null : tileName(i));
  }
  if (!names.some(n => n)) { alert('Choose the prop\'s tiles in the tile list first (drag to choose several).'); return; }
  const first = names.find(n => n);
  const solidRows = names.map((n, i) => (n && solid.has(tileIdx(n)) ? [i % w, Math.floor(i / w)] : null)).filter(Boolean);
  newPropDialog({ name: uniquePropName(first.replace(/_\d+_\d+$/, '').replace(/_\d+$/, '')), w: w, h: h, layers: [names],
    solid: solidRows.length ? solidRows : [], base: h * T, kind: 'stand', cat: categoryOf(tileIdx(first)) || 'objects' }, null);
}

/** A new prop from the Details and Overhead tiles in the Select tool's selection. */
function propFromSelection() {
  const m = map(), r = selection;
  if (!r) return;
  const layers = [], solidSq = [];
  ['details', 'overhead'].forEach(n => {
    const lay = [];
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
      const g = getGid(m, n, r.x + x, r.y + y);
      lay.push(g ? tileName(gidIdx(g)) : null);
    }
    if (lay.some(v => v)) layers.push(lay);
  });
  if (!layers.length) { alert('There are no Details or Overhead tiles in the selection. Paint the thing on those layers first, or choose its tiles in the tile list and press "New prop from the chosen tiles".'); return; }
  let lowest = -1;
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
    if (blockedAt(m, r.x + x, r.y + y)) { solidSq.push([x, y]); lowest = Math.max(lowest, y); }
  }
  const first = layers[0].find(v => v);
  newPropDialog({ name: uniquePropName(first.replace(/_\d+_\d+$/, '').replace(/_\d+$/, '')), w: r.w, h: r.h, layers: layers,
    solid: solidSq, base: (lowest >= 0 ? lowest + 1 : r.h) * T, kind: 'stand', cat: categoryOf(tileIdx(first)) || 'objects' }, r);
}

function newPropDialog(def, sel) {
  const name = el('input', { value: def.name });
  const kind = select(PROP_KINDS, def.kind, () => {});
  const replace = el('input', { type: 'checkbox', checked: !!sel });
  const fields = [row('Name', name), row('Kind', kind), el('div', { class: 'prop-preview' }, [propThumb(def, 96)]),
    el('p', { class: 'hint', text: def.w + ' × ' + def.h + ' squares. Its solid squares and base line come from the tiles; change them with Edit afterwards.' })];
  if (sel) fields.push(el('label', { class: 'row' }, [replace, 'Put the prop here instead of these tiles (clears them from Details and Overhead)']));
  dialog('New prop', fields, () => {
    const n = name.value.trim();
    if (!/^[a-z][a-z0-9_]{0,31}$/.test(n)) { alert('Use lowercase letters, digits and _, starting with a letter.'); return; }
    if (propDef(n)) { alert('There is already a prop called ' + n + '.'); return; }
    def.name = n;
    def.kind = kind.value;
    if (sel && replace.checked) {
      const m = map();
      begin();
      for (let y = 0; y < sel.h; y++) for (let x = 0; x < sel.w; x++) { setGid(m, 'details', sel.x + x, sel.y + y, 0); setGid(m, 'overhead', sel.x + x, sel.y + y, 0); }
      placedProps(m).push({ id: placedProps(m).reduce((a, x) => Math.max(a, x.id || 0), 0) + 1, name: n, type: 'prop',
        x: sel.x * T, y: sel.y * T, width: def.w * T, height: def.h * T, rotation: 0, visible: true, properties: [] });
      cachedView = null;
    }
    addPropDef(def);
    setTool('props');
    status('Made the prop ' + n + '. Choose it in the list and click the map to put it down.');
  });
}

/** Edit a prop: its name, kind, category, solid squares (click them) and base line. */
function editPropDialog(def) {
  const S = Math.max(1, Math.min(4, Math.floor(320 / (Math.max(def.w, def.h) * T))));
  const work = { solid: (def.solid || []).map(c => c.slice()), base: def.base !== undefined ? def.base : def.h * T };
  const cv = el('canvas', { width: def.w * T * S, height: def.h * T * S, class: 'prop-editor' });
  cv.style.cursor = 'pointer';
  const c = cv.getContext('2d');
  const redraw = () => {
    c.imageSmoothingEnabled = false;
    c.fillStyle = '#2a2a33';
    c.fillRect(0, 0, cv.width, cv.height);
    drawPropTiles(c, def, 0, 0, T * S, false);
    c.strokeStyle = 'rgba(255,255,255,0.15)';
    for (let x = 0; x <= def.w; x++) { c.beginPath(); c.moveTo(x * T * S + 0.5, 0); c.lineTo(x * T * S + 0.5, cv.height); c.stroke(); }
    for (let y = 0; y <= def.h; y++) { c.beginPath(); c.moveTo(0, y * T * S + 0.5); c.lineTo(cv.width, y * T * S + 0.5); c.stroke(); }
    work.solid.forEach(sq => { c.fillStyle = 'rgba(229,57,53,0.4)'; c.fillRect(sq[0] * T * S, sq[1] * T * S, T * S, T * S); });
    c.strokeStyle = '#4fc3f7';
    c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, work.base * S); c.lineTo(cv.width, work.base * S); c.stroke();
    c.lineWidth = 1;
  };
  cv.addEventListener('click', e => {
    const r = cv.getBoundingClientRect();
    const x = Math.floor((e.clientX - r.left) / r.width * def.w), y = Math.floor((e.clientY - r.top) / r.height * def.h);
    const i = work.solid.findIndex(sq => sq[0] === x && sq[1] === y);
    if (i >= 0) work.solid.splice(i, 1); else work.solid.push([x, y]);
    redraw();
  });
  const name = el('input', { value: def.name });
  const kind = select(PROP_KINDS, def.kind || 'stand', () => {});
  const cat = select(categories(), def.cat || 'objects', () => {});
  const base = el('input', { type: 'range', min: 0, max: def.h * T, step: 1, value: work.base });
  const baseText = el('span', { text: '' });
  const showBase = () => { baseText.textContent = (work.base / T) + ' squares down'; };
  base.addEventListener('input', () => { work.base = +base.value; showBase(); redraw(); });
  showBase();
  redraw();
  dialog('Prop: ' + def.name, [row('Name', name), row('Kind', kind), row('Category', cat), cv,
    el('p', { class: 'hint', text: 'Click a square to make it solid (red: the player can\'t walk there) or not. The blue line is the base line: where the prop meets the ground. The player is drawn in front of it when their feet are below the line, behind it when above.' }),
    row('Base line', el('span', {}, [base, ' ', baseText]))], () => {
    const n = name.value.trim();
    if (n !== def.name) {
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(n)) { alert('Use lowercase letters, digits and _, starting with a letter.'); return; }
      if (propDef(n)) { alert('There is already a prop called ' + n + '.'); return; }
      begin(Object.keys(P.maps));
      Object.keys(P.maps).forEach(k => placedProps(P.maps[k]).forEach(o => { if (o.name === def.name) o.name = n; }));
      if (chosenPropName === def.name) chosenPropName = n;
      def.name = n;
    }
    def.kind = kind.value;
    def.cat = cat.value;
    def.solid = work.solid.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    def.base = work.base;
    propsChanged();
  });
}

/** The right-click menu's props at this point. */
function herePropItems(m, c, head, item) {
  const list = propsAt(m, c.px, c.py);
  head(list.length ? 'Props here (' + list.length + ')' : 'No props here');
  list.forEach(o => {
    const def = propDef(o.name);
    const gone = el('button', { type: 'button', class: 'here-x', text: '✕', title: 'Remove this prop' });
    gone.addEventListener('click', ev => { ev.stopPropagation(); closeHereMenu(); chosenProp = o; deleteProp(); status('Removed the prop ' + o.name + '.'); });
    const more = [def ? def.kind || 'stand' : 'not in the prop list'];
    if (prop(o, 'flip', false)) more.push('flipped');
    if (prop(o, 'chapter', '')) more.push('chapters ' + prop(o, 'chapter'));
    if (prop(o, 'when', '')) more.push('when ' + prop(o, 'when'));
    item([def ? propThumb(def, 32) : el('span', { text: '?' }), el('span', {}, [el('b', { text: o.name }), el('br'), el('small', { text: more.join(' · ') })])], () => {
      setTool('props');
      chosenProp = o;
      if (def) chosenPropName = o.name;
      showInspector();
      showPropList();
      requestDraw();
    }, gone);
  });
}
