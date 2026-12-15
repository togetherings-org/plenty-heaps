/*
 * The Looks page of the map maker: every part of a look (body, skin, hair, face, and what's worn on the
 * head, eyes, ears, neck, feet, top, bottom and over the top), drawn with the game's own code
 * (src/scenes/CharacterArt.js, src/core/charRecolor.js). Try a look, give it to a villager
 * (src/data/npcs.js), change the cloth and small colour lists, and the set outfits the creation screen
 * offers (src/data/appearance.js). Saving rewrites those lists in the files (/api/looks); everything
 * else in them is kept.
 */
'use strict';

const A = FarmSim.Appearance;
const W = 48, H = 128, Z = 3;
// The Petixel palette (the packs' colours). Clothes look best in these.
const PAL = ['f8f4de', 'ff5654', 'ffe484', '7c9e3d', '92d69a', '235d6a', 'd0b8a4', 'b2364e', 'ff9d51', '3a683d', '3da282', 'ffc1ae',
  '897a6f', 'e6a27e', 'be82bc', 'b2d0ff', '48a5ce', 'ff84b4', '593b3d', 'a15d4d', '835691', '8b82d3', '206fa9', '7a4157'];
// The parts worn, with their style list and colour list
const WORN = [['head', 'heads', 'Head'], ['eyes', 'eyes', 'Eyes'], ['ears', 'ears', 'Ears'], ['neck', 'necks', 'Neck'],
  ['shoes', 'shoes', 'Shoes'], ['top', 'tops', 'Top / long'], ['bottom', 'bottoms', 'Bottom'], ['over', 'overs', 'Over']];
const images = {};
let look = A.defaultLook();

// Editable copies of the lists the page saves (the game's own lists are rebuilt from them: useLists)
const lists = {
  clothColors: JSON.parse(JSON.stringify(A.clothColors.list)),
  smallColors: JSON.parse(JSON.stringify(A.smallColors.list)),
  outfits: JSON.parse(JSON.stringify(A.outfits))
};
const MOST = { clothColors: [16, 15, 3], smallColors: [8, 7, 1] };   // how many colours, highest id, sets of colours each
function useLists() {
  A.clothColors = FarmSim.makeRegistry('ClothColors', lists.clothColors, 15);
  A.smallColors = FarmSim.makeRegistry('SmallColors', lists.smallColors, 7);
  A.outfits = lists.outfits;
}

// Each villager's look (from chapter 1), and their later looks: npcChapterLooks[key][4] = their look from
// chapter 4 of the player's life on (npcs.js "looks")
const npcLooks = {}, npcChapterLooks = {}, npcChapter = {};
FarmSim.Npcs.list.forEach(n => {
  npcLooks[n.key] = A.fullLook(n.look);
  npcChapterLooks[n.key] = {};
  Object.keys(n.looks || {}).forEach(k => { npcChapterLooks[n.key][k] = A.fullLook(n.looks[k]); });
  npcChapter[n.key] = 1;
});
/** A villager's look in a chapter: their latest look from that chapter or before. */
function npcLookIn(key, ch) {
  let best = 0;
  Object.keys(npcChapterLooks[key]).forEach(k => { if (+k <= ch && +k > best) best = +k; });
  return { look: best ? npcChapterLooks[key][best] : npcLooks[key], from: best || 1 };
}
let editing = { list: 'clothColors', key: lists.clothColors[0].key, ramp: 0, i: 1 };
let dirty = false;

const $ = id => document.getElementById(id);
function el(tag, attrs, kids) {
  const e = document.createElement(tag);
  Object.keys(attrs || {}).forEach(k => {
    if (k === 'text') e.textContent = attrs[k];
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]);
    else if (k === 'checked' || k === 'value' || k === 'disabled') e[k] = attrs[k];
    else e.setAttribute(k, attrs[k]);
  });
  (kids || []).forEach(k => e.appendChild(typeof k === 'string' ? document.createTextNode(k) : k));
  return e;
}
function row(label, input) { return el('label', { class: 'row' }, [el('span', { text: label }), input]); }
function select(list, value, onchange) {
  const s = el('select', { onchange: () => onchange(s.value) });
  list.forEach(v => s.appendChild(el('option', { value: v, text: v })));
  s.value = value;
  return s;
}
function hex(c) { return c.map(v => v.toString(16).padStart(2, '0')).join(''); }
function rgb(h) { return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); }
function changed(text) { dirty = true; $('status').textContent = text || 'Not saved yet'; }
function swatches(entries, value, colorOf, onpick) {
  const box = el('div', { class: 'swatches' });
  entries.forEach(e => box.appendChild(el('button', { class: 'swatch' + (e.key === value ? ' on' : ''), title: e.key,
    style: 'background:#' + hex(colorOf(e)), onclick: () => onpick(e.key) })));
  return box;
}
const rampColor = c => c.ramps[0][1];

/** A character's sheet (3 frames x 4 directions) for a look, as a canvas: as the game draws it. */
function sheet(lk) { return FarmSim.CharacterArt.drawSheet(lk, k => images[k] || null); }
/** One standing frame (facing down) at scale z. */
function portrait(lk, z) {
  const c = el('canvas', { width: 16 * z, height: 32 * z }), ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(sheet(lk), 16, 0, 16, 32, 0, 0, 16 * z, 32 * z);
  return c;
}
function figure(lk, z, caption, onclick) {
  return el('figure', { onclick: onclick || (() => {}) }, [portrait(lk, z), el('figcaption', { text: caption })]);
}

let walkSheet = null;
function drawLook() {
  const s = sheet(look), c = $('sheet'), ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.drawImage(s, 0, 0, W * Z, H * Z);
  walkSheet = s;
}
function walk(t) {
  if (walkSheet) {
    const c = $('walk'), ctx = c.getContext('2d'), step = [0, 1, 2, 1][Math.floor(t / 160) % 4], dir = Math.floor(t / 2560) % 4;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(walkSheet, step * 16, dir * 32, 16, 32, 0, 0, 64, 128);
  }
  requestAnimationFrame(walk);
}

function showLook() {
  const box = $('look');
  box.textContent = '';
  const set = (k, v) => { look[k] = v; refresh(); };
  box.appendChild(row('Body', select(A.bodies.list.map(b => b.key), look.body, v => set('body', v))));
  box.appendChild(row('Skin', swatches(A.skins.list, look.skin, s => s.colors[1], v => set('skin', v))));
  box.appendChild(row('Hair', select(A.hairs.list.map(h => h.key), look.hair, v => set('hair', v))));
  box.appendChild(row('Hair colour', swatches(A.hairColors.list, look.hairColor, h => h.swatch, v => set('hairColor', v))));
  box.appendChild(row('Face', select(A.faces.list.map(f => f.key), look.face, v => set('face', v))));
  WORN.forEach(([field, list, label]) => {
    const colors = A.listFor(field + 'Color');
    box.appendChild(row(label, el('span', { class: 'part' }, [
      select(A[list].list.map(s => s.key), look[field], v => set(field, v)),
      swatches(colors.list, look[field + 'Color'], rampColor, v => set(field + 'Color', v))])));
  });
  const outfits = el('span', { class: 'swatches' });
  A.outfits.filter(o => o.body === look.body).forEach(o => outfits.appendChild(el('button', { text: o.kind, class: A.outfitOf(look) === o ? 'on' : '',
    onclick: () => { Object.assign(look, o.parts); refresh(); } })));
  box.appendChild(row('Set outfit', outfits));
  box.appendChild(el('p', { class: 'hint', text: 'Styles drawn as bands (no sheet yet) show as coloured bands on the body. Hats, glasses and the rest show once their sheets are drawn.' }));
}

function showNpcs() {
  const box = $('npcs');
  box.textContent = '';
  box.appendChild(el('p', { class: 'hint', text: 'Villagers can look different in later chapters of the player\'s life (older, greyer, new clothes): choose the chapter, then give them the look above from then on.' }));
  FarmSim.Npcs.list.forEach(n => {
    const ch = npcChapter[n.key], here = npcLookIn(n.key, ch);
    const opts = [];
    for (let i = 1; i <= FarmSim.Chapters.count; i++) opts.push(i);
    const chSel = el('select', { title: 'Which chapter of the player\'s life' }, opts.map(i => el('option', { value: i, text: 'Chapter ' + i })));
    chSel.value = ch;
    chSel.addEventListener('change', () => { npcChapter[n.key] = +chSel.value; refresh(); });
    const own = ch === 1 || !!npcChapterLooks[n.key][ch];
    const away = !FarmSim.Npcs.inChapter(n, ch);
    box.appendChild(el('div', { style: 'display:flex;gap:6px;align-items:center;margin:6px 0;flex-wrap:wrap' }, [
      portrait(here.look, 2), el('strong', { text: n.key }), chSel,
      el('span', { class: 'hint', text: away ? 'not in the village then' : own ? (ch === 1 ? 'first look' : 'own look') : 'same as chapter ' + here.from }),
      el('button', { text: 'Show', title: 'Try this look above', onclick: () => { look = Object.assign({}, here.look); refresh(); } }),
      el('button', { text: 'Give this look', title: 'Give the look above to ' + n.key + (ch > 1 ? ' from chapter ' + ch + ' on' : ''), onclick: () => {
        if (ch === 1) npcLooks[n.key] = Object.assign({}, look);
        else npcChapterLooks[n.key][ch] = Object.assign({}, look);
        changed(n.key + ' has a new look' + (ch > 1 ? ' from chapter ' + ch : '') + ' (not saved yet).');
        refresh();
      } }),
      ch > 1 && npcChapterLooks[n.key][ch] ? el('button', { text: 'Same as before', title: 'No new look in chapter ' + ch, onclick: () => {
        delete npcChapterLooks[n.key][ch];
        changed(n.key + ' keeps the look from before in chapter ' + ch + ' (not saved yet).');
        refresh();
      } }) : ''
    ]));
  });
}

function showGrids() {
  const fill = (id, figs) => { const box = $(id); box.textContent = ''; figs.forEach(f => box.appendChild(f)); };
  fill('bodies', A.bodies.list.map(b => figure(Object.assign({}, look, { body: b.key }), 2, b.key, () => { look.body = b.key; refresh(); })));
  fill('skins', A.skins.list.map(s => figure(Object.assign({}, look, { skin: s.key }), 2, s.key, () => { look.skin = s.key; refresh(); })));
  fill('faces', A.faces.list.map(f => figure(Object.assign({}, look, { face: f.key }), 2, f.key, () => { look.face = f.key; refresh(); })));
  const hairs = $('hairs');
  hairs.textContent = '';
  A.hairs.list.forEach(h => {
    const strip = el('div', { style: 'display:flex;gap:2px' });
    A.hairColors.list.forEach(c => strip.appendChild(el('span', { title: h.key + ', ' + c.key, onclick: () => { look.hair = h.key; look.hairColor = c.key; refresh(); } },
      [portrait(Object.assign({}, look, { hair: h.key, hairColor: c.key }), 1)])));
    hairs.appendChild(el('figure', {}, [strip, el('figcaption', { text: h.key })]));
  });
  fill('outfits', A.outfits.map(o => figure(Object.assign({}, look, { body: o.body }, o.parts), 2, o.key, () => { look.body = o.body; Object.assign(look, o.parts); refresh(); })));
  // Every top and bottom in the colour being edited (when it's a cloth colour)
  const cloth = editing.list === 'clothColors' ? editing.key : look.topColor;
  fill('tops', A.tops.list.map(t => figure(Object.assign({}, look, { top: t.key, topColor: cloth }), 2, t.key, () => { look.top = t.key; look.topColor = cloth; refresh(); })));
  fill('bottoms', A.bottoms.list.map(b => figure(Object.assign({}, look, { top: 'none', bottom: b.key, bottomColor: cloth }), 2, b.key, () => { look.bottom = b.key; look.bottomColor = cloth; if (A.tops.get(look.top).band === 'long') look.top = 'none'; refresh(); })));
}

// ---------------------------------------------------------------- the colour lists and set outfits
function showColorEditor() {
  const box = $('color-edit');
  box.textContent = '';
  const list = lists[editing.list], most = MOST[editing.list];
  let c = list.find(x => x.key === editing.key);
  if (!c) { c = list[0]; editing.key = c.key; }
  box.appendChild(row('List', select(['clothColors', 'smallColors'], editing.list, v => { editing = { list: v, key: lists[v][0].key, ramp: 0, i: 1 }; refresh(); })));
  box.appendChild(el('p', { class: 'hint', text: editing.list === 'clothColors'
    ? 'Cloth colours: head, neck, top, bottom and over. Each has up to 3 sets of colours: plain cloth uses the first; gara dots and country-cloth stripes use the second too.'
    : 'Small colours: glasses, earrings and shoes. One set of colours each.' }));
  box.appendChild(swatches(list, c.key, rampColor, v => { editing.key = v; editing.ramp = 0; refresh(); }));
  const name = el('input', { value: c.key, size: 12 });
  name.addEventListener('change', () => {
    const v = name.value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!v || list.some(x => x !== c && x.key === v)) { name.value = c.key; return; }
    renameColor(editing.list, c.key, v);
    c.key = v; editing.key = v;
    changed(); useLists(); refresh();
  });
  box.appendChild(row('Name', el('span', {}, [name, ' id ' + c.id])));
  const grid = el('div', { class: 'colors' });
  c.ramps.forEach((r, ri) => {
    grid.appendChild(el('span', { class: 'hint', text: ri === 0 ? 'Cloth' : ri === 1 ? 'Pattern' : 'Third' }));
    r.forEach((col, i) => grid.appendChild(el('button', { class: 'slot' + (editing.ramp === ri && editing.i === i ? ' on' : ''),
      title: ['shadow', 'base', 'highlight'][i] + ' #' + hex(col), style: 'background:#' + hex(col), onclick: () => { editing.ramp = ri; editing.i = i; showColorEditor(); } })));
  });
  box.appendChild(grid);
  const buttons = el('p', {});
  if (c.ramps.length < most[2]) buttons.appendChild(el('button', { text: 'Add a set', title: 'For patterns (gara dots, stripes)', onclick: () => { c.ramps.push(c.ramps[0].map(x => x.slice())); changed(); useLists(); refresh(); } }));
  if (c.ramps.length > 1) buttons.appendChild(el('button', { text: 'Remove the last set', onclick: () => { c.ramps.pop(); editing.ramp = 0; changed(); useLists(); refresh(); } }));
  if (list.length < most[0]) buttons.appendChild(el('button', { text: 'New colour', onclick: newColor }));
  box.appendChild(buttons);
  box.appendChild(el('p', { class: 'hint', text: 'Choose a box (shadow, base, highlight), then a colour:' }));
  const setColor = h => { const r = c.ramps[editing.ramp]; if (!r) return; r[editing.i] = rgb(h); changed(); useLists(); refresh(); };
  const pal = el('div', { class: 'palette' });
  PAL.forEach(h => pal.appendChild(el('button', { title: '#' + h, style: 'background:#' + h, onclick: () => setColor(h) })));
  box.appendChild(pal);
  const own = el('input', { value: (c.ramps[editing.ramp] && hex(c.ramps[editing.ramp][editing.i])) || '', size: 7 });
  box.appendChild(row('Or', el('span', {}, [own, ' ', el('button', { text: 'Use', onclick: () => { if (/^[0-9a-f]{6}$/i.test(own.value)) setColor(own.value.toLowerCase()); } })])));
  box.appendChild(el('p', { class: 'hint', text: 'Never change a colour\'s id once learners play: saves keep it. Names can change.' }));
}

/** A colour renamed: looks that use it follow. */
function renameColor(listName, from, to) {
  const fields = A.LOOK_FIELDS.filter(f => f[1] === listName).map(f => f[0]);
  const fix = lk => fields.forEach(f => { if (lk[f] === from) lk[f] = to; });
  fix(look);
  Object.keys(npcLooks).forEach(k => { fix(npcLooks[k]); Object.keys(npcChapterLooks[k]).forEach(c => fix(npcChapterLooks[k][c])); });
  lists.outfits.forEach(o => fix(o.parts));
}

function newColor() {
  const list = lists[editing.list], most = MOST[editing.list];
  const name = prompt('A name for the new colour (lowercase letters, digits and _):', 'colour');
  if (!name) return;
  const key = name.toLowerCase().replace(/[^a-z0-9_]/g, '_');
  if (list.some(x => x.key === key)) { alert('There is already a colour called ' + key + '.'); return; }
  let id = 0;
  while (list.some(x => x.id === id)) id++;
  if (id > most[1]) { alert('This list is full.'); return; }
  const base = list.find(x => x.key === editing.key) || list[0];
  list.push({ id: id, key: key, ramps: JSON.parse(JSON.stringify(base.ramps)) });
  editing.key = key;
  changed('Added the colour ' + key + ' (not saved yet).');
  useLists();
  refresh();
}

function showOutfitEditor() {
  const box = $('outfit-edit');
  box.textContent = '';
  box.appendChild(el('p', { class: 'hint', text: 'The creation screen offers two set outfits for each body: Traditional and Modern. Dress the look above, then press "Use the look above" to make it that outfit (its head, eyes, ears, neck, shoes, top, bottom and over).' }));
  lists.outfits.forEach(o => {
    const parts = Object.keys(o.parts).filter(k => !/Color$/.test(k) && o.parts[k] !== 'none').map(k => o.parts[k] + (o.parts[k + 'Color'] ? ' (' + o.parts[k + 'Color'] + ')' : ''));
    box.appendChild(el('div', { style: 'display:flex;gap:6px;align-items:center;margin:6px 0;flex-wrap:wrap' }, [
      portrait(Object.assign({}, look, { body: o.body }, o.parts), 2),
      el('span', {}, [el('strong', { text: o.key }), el('br'), el('span', { class: 'hint', text: parts.join(', ') || 'nothing' })]),
      el('button', { text: 'Use the look above', disabled: look.body !== o.body, title: look.body !== o.body ? 'Choose the body ' + o.body + ' above first' : '', onclick: () => {
        const parts2 = {};
        WORN.forEach(([f]) => { parts2[f] = look[f]; parts2[f + 'Color'] = look[f + 'Color']; });
        o.parts = parts2;
        changed(o.key + ' changed (not saved yet).');
        useLists();
        refresh();
      } })
    ]));
  });
}

function refresh() { showLook(); drawLook(); showNpcs(); showGrids(); showColorEditor(); showOutfitEditor(); }

$('save').addEventListener('click', async () => {
  $('status').textContent = 'Saving…';
  try {
    const r = await fetch('/api/looks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      npcLooks: npcLooks, npcChapterLooks: npcChapterLooks, clothColors: lists.clothColors, smallColors: lists.smallColors, outfits: lists.outfits }) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || r.status);
    dirty = false;
    $('status').textContent = 'Saved (src/data/appearance.js and src/data/npcs.js).';
  } catch (e) {
    $('status').textContent = 'Not saved: ' + e.message;
  }
});
window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

function load(key) { return new Promise(ok => { const im = new Image(); im.onload = () => { images[key] = im; ok(); }; im.onerror = ok; im.src = '/assets/chars/' + key + '.png'; }); }
Promise.all(FarmSim.CharacterArt.sheetKeys().map(load)).then(() => {
  refresh();
  requestAnimationFrame(walk);
  window.looks = { get lists() { return lists; }, get npcLooks() { return npcLooks; }, get npcChapterLooks() { return npcChapterLooks; },
    get look() { return look; }, set look(v) { look = A.fullLook(v); refresh(); }, sheet: sheet };
});
