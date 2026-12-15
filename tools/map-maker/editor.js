/*
 * The map maker's page. Run it with:  python tools/map_maker.py
 *
 * It loads every map and the tile list from the map maker's server (/api/project), lets you change
 * them here, and saves them all back (/api/save), which writes maps-src/ and rebuilds
 * src/data/maps.js and src/data/tiles.js (and assets/tiles.png when the tile pictures changed).
 *
 * Maps are kept in Tiled's format: tile layers hold "gids" (tile number + 1, 0 for none, with
 * Tiled's flip flags in the top three bits); the optional "collision" layer holds the collision
 * tileset's two gids (block and open), the optional "tide" layer each square's height (1-5), the
 * optional "edges" layer the walls along each square's top and left sides (edgeValue).
 * Event layers (with a "when" property) are shown only while something is true (rain, a season, a tide).
 * Objects are in pixels.
 *
 * In this file, a "cell" value is a gid - 1 (so a tile number, plus flip flags when flipped), or -1
 * for "leave the square as it is". That's how brushes and the clipboard hold tiles.
 *
 * The tile list (tilelist.js) and the preview (src/core/mapView.js, the game's own code) are
 * separate files. A developer's tool: plain modern JavaScript for a desktop browser, no libraries.
 */
'use strict';

const T = 16;
// The painted layers, drawn in this order: ground, details (always under the player) and overhead
// (always over). Everything that stands on the ground (a hut, a tree, a fence) is a PROP instead
// (props.js): placed in half squares and drawn with the player by its base line.
const LAYERS = ['ground', 'details', 'overhead'];
const LAYER_NAMES = { ground: 'Ground', details: 'Details', overhead: 'Overhead' };
const TOOLS = [
  { key: 'brush', label: 'Paint', k: 'b', help: 'Click or drag to paint the chosen tiles. Alt+click: pick up the tile under the mouse.' },
  { key: 'rect', label: 'Rectangle', k: 'r', help: 'Drag a rectangle to fill it with the chosen tiles. Alt+click: pick up the tile under the mouse.' },
  { key: 'fill', label: 'Fill', k: 'f', help: 'Click to fill the area of matching tiles with the chosen tile. Alt+click: pick up the tile under the mouse.' },
  { key: 'erase', label: 'Erase', k: 'e', help: 'Click or drag to clear tiles on this layer.' },
  { key: 'select', label: 'Select', k: 's', help: 'Drag to select. Ctrl+C copies (every layer), Ctrl+V pastes, Delete clears this layer (Shift+Delete: every layer).' },
  { key: 'collision', label: 'Collision', k: 'c', help: 'Click: block a square. Shift+click: open it, whatever tiles are there. Alt+click: back to what the tiles say.' },
  { key: 'edges', label: 'Edges', k: 'w', help: 'Walls between squares, like a cliff\'s edge: click near a square\'s side. Shift+click: one-way (a ledge): the player can leave this square across that side but not come back. Alt+click: remove. Drag to do a whole line.' },
  { key: 'tide', label: 'Tide', k: 'h', help: 'The sand near the sea gets its heights from the map\'s shape (shown faded). Paint a height (1-5) to change a square: at tide level L, squares up to L + 1 are under the sea. Alt+click: back to the height from the shape.' },
  { key: 'props', label: 'Props', k: 'p', help: 'Click an empty place to put down the prop chosen in the list (in half squares); click a prop to choose it, drag to move it. Shift+click: put one on top of another. Alt+click: remove one. X: flip it. [ and ]: send it back or bring it forward.' },
  { key: 'objects', label: 'Objects', k: 'o', help: 'Click an object to edit it, drag to move, drag its corner to resize. Click an empty square to add one.' }
];
const OBJECT_COLORS = { spawn: '#4fc3f7', warp: '#ffb74d', room: '#ce93d8', farmland: '#a1887f', ship: '#81c784',
  bed: '#f48fb1', sign: '#fff176', npc: '#90caf9', critter: '#bcaaa4', anim: '#80deea', sandbar: '#ffe082' };
const RESIZABLE = { spawn: 1, warp: 1, room: 1, farmland: 1, ship: 1, bed: 1, sign: 1, anim: 1, sandbar: 1 };
const FACINGS = ['down', 'up', 'left', 'right'];
const CRITTERS = ['hen', 'chick', 'crab'];
const SEASON_NAMES = { firstrain: 'First Rain', bigrain: 'Big Rain', harmattan: 'Harmattan', warm: 'Warm Season' };
const MASK = 0x1FFFFFFF;
const H_FLIP = 0x80000000, V_FLIP = 0x40000000, D_FLIP = 0x20000000;

// ------------------------------------------------------------ state
let P = null;                 // the project: {maps, tiles (meta), catalog (tiles and props), plan, solid, collisionFirstgid, ...}
let cur = null;               // the key of the map on screen
let deleted = [];             // maps removed since the last save
let solid = new Set();        // tile numbers that block the player
let tool = 'brush';
let layerName = 'ground';     // a base layer, or the name of an event layer
let brush = { w: 1, h: 1, layers: { current: [1] } };   // cell values (see above)
let clipboard = null;
let selection = null;         // {x, y, w, h} in squares (Select tool)
let chosenObject = null;      // the object being edited
let newObjectType = 'spawn';
let tideBrush = 1;            // the height the Tide tool paints
let picked = { x: 0, y: 0 };  // the last square clicked: "Play here" and "Add an interior" use it
let hover = null;
let view = { zoom: 2, ox: 20, oy: 20 };
// Tools that paint the chosen layer's squares
const TILE_TOOLS = ['brush', 'rect', 'fill', 'erase'];
// Objects and props are placed, moved and stretched in half squares
const HALF = T / 2;
let show = { grid: true, props: true, overhead: true, collision: true, objects: true, heights: false };
let preview = { on: false, season: 'firstrain', rain: false, night: false, tide: 2, animate: true, chapter: 1 };
let dirty = false;
let catalogDirty = false;
let undoStack = [], redoStack = [];
let drag = null;
let spaceDown = false;
let tilesImage = new Image();     // replaced by a canvas when the tile list's pictures change
let objectsImage = new Image();
const collisionImage = new Image();
const tideImage = new Image();
let cachedView = null;            // MapView.build result for what's on screen

const $ = id => document.getElementById(id);
const canvas = $('view');
const ctx = canvas.getContext('2d');

// ------------------------------------------------------------ gids and flips
function gidIdx(g) { const i = (g & MASK) >>> 0; return i ? i - 1 : -1; }
function gidFlags(g) { return (g - ((g & MASK) >>> 0)) >>> 0; }
function cellIdx(v) { return v < 0 ? -1 : gidIdx(v + 1); }
function mul(a, b) { return [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3]]; }
/** The 2x2 matrix (x' = m0 x + m1 y, y' = m2 x + m3 y) of Tiled's flip flags: diagonal first, then H, then V. */
function flagMatrix(f) {
  let m = [1, 0, 0, 1];
  if (f & D_FLIP) m = mul([0, 1, 1, 0], m);
  if (f & H_FLIP) m = mul([-1, 0, 0, 1], m);
  if (f & V_FLIP) m = mul([1, 0, 0, -1], m);
  return m;
}
const FLAG_STATES = [0, H_FLIP, V_FLIP, D_FLIP, H_FLIP + V_FLIP, H_FLIP + D_FLIP, V_FLIP + D_FLIP, H_FLIP + V_FLIP + D_FLIP].map(f => f >>> 0);
function composeFlags(f, g) {
  const want = JSON.stringify(mul(g, flagMatrix(f)));
  return FLAG_STATES.find(s => JSON.stringify(flagMatrix(s)) === want);
}
const FLIP_H = [-1, 0, 0, 1], FLIP_V = [1, 0, 0, -1], TURN = [0, -1, 1, 0];
/** Flip or turn the brush (its arrangement and every tile in it). */
function transformBrush(g) {
  const w = brush.w, h = brush.h, turn = g === TURN;
  const nw = turn ? h : w, nh = turn ? w : h;
  const place = (c, r) => g === FLIP_H ? [w - 1 - c, r] : g === FLIP_V ? [c, h - 1 - r] : [h - 1 - r, c];
  const remap = (arr, isTile) => {
    if (!arr) return arr;
    const out = new Array(nw * nh).fill(isTile ? -1 : 0);
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      const v = arr[r * w + c], p = place(c, r);
      out[p[1] * nw + p[0]] = isTile && v >= 0 ? composeFlags(gidFlags(v + 1), g) + ((v + 1) & MASK) - 1 : v;
    }
    return out;
  };
  const layers = {};
  Object.keys(brush.layers).forEach(k => { layers[k] = remap(brush.layers[k], true); });
  brush = { w: nw, h: nh, layers: layers, collision: remap(brush.collision, false), edges: null };   // edges aren't flipped: left out
  status('Brush ' + (g === TURN ? 'turned' : 'flipped') + '. (Shading may look wrong on turned tiles.)');
  requestDraw();
}

// ------------------------------------------------------------ map helpers
function map() { return P.maps[cur]; }
function layer(m, name) { return m.layers.find(l => l.name === name) || null; }
function ensureLayer(m, name) {
  let l = layer(m, name);
  if (!l) {
    l = name === 'objects' || name === 'props'
      ? { name: name, type: 'objectgroup', draworder: 'topdown', objects: [] }
      : { name: name, type: 'tilelayer', data: new Array(m.width * m.height).fill(0) };
    m.layers.push(l);
  }
  return l;
}
function objects(m) { return ensureLayer(m, 'objects').objects; }
function prop(o, name, fallback) {
  const p = (o.properties || []).find(x => x.name === name);
  return p ? p.value : fallback;
}
function setProp(o, name, value, type) {
  o.properties = (o.properties || []).filter(x => x.name !== name);
  if (value !== undefined && value !== '') o.properties.push({ name: name, type: type || 'string', value: value });
}
function objType(o) { return o.type || o['class'] || ''; }
/** The farm and its versions for later chapters (farm@4). */
function farmMaps() { return Object.keys(P.maps).filter(k => k === 'farm' || k.indexOf('farm@') === 0); }
/** The next field number not used on any version of the farm. */
function nextField() {
  const used = new Set();
  farmMaps().forEach(k => objects(P.maps[k]).forEach(o => { if (objType(o) === 'farmland') used.add(prop(o, 'field', 0)); }));
  let n = 0;
  while (used.has(n)) n++;
  return n;
}
function mapId(m) { return prop(m, 'id', null); }
function isOutdoor(m) { return !!prop(m, 'outdoor', false); }
function rooms(m) { return objects(m).filter(o => objType(o) === 'room'); }
function condLayers(m) { return m.layers.filter(l => l.type === 'tilelayer' && prop(l, 'when') !== undefined); }
function isCond(name) { return LAYERS.indexOf(name) === -1; }
/** The base layer a layer draws on. */
function targetOf(m, name) { if (!isCond(name)) return name; const l = layer(m, name); return l ? prop(l, 'target', 'ground') : 'ground'; }
function tileName(idx) {
  if (!P._names) { P._names = []; Object.keys(P.tiles.names).forEach(n => { P._names[P.tiles.names[n]] = n; }); }
  return P._names[idx] || ('tile ' + idx);
}
function tileIdx(name) { return P.tiles.names[name]; }
function getGid(m, name, x, y) { const l = layer(m, name); return l ? l.data[y * m.width + x] : 0; }
function setGid(m, name, x, y, gid) {
  if (x < 0 || y < 0 || x >= m.width || y >= m.height) return;
  ensureLayer(m, name).data[y * m.width + x] = gid;
  cachedView = null;
}
function inMap(m, x, y) { return x >= 0 && y >= 0 && x < m.width && y < m.height; }
function blockedAt(m, x, y) {
  const cg = getGid(m, 'collision', x, y), cf = P.collisionFirstgid;
  if (cg === cf) return true;
  if (cg === cf + 1) return false;
  return LAYERS.some(n => solid.has(gidIdx(getGid(m, n, x, y)))) || propBlocked(m).has(x + ',' + y);
}
// Edges: each square of the "edges" layer holds its top and left sides, value = top + 4 * left,
// each 0 none, 1 wall, 2 one-way crossed only going down / right, 3 one-way only up / left.
const EDGE_NONE = 0, EDGE_WALL = 1, EDGE_DOWN_RIGHT = 2, EDGE_UP_LEFT = 3;
function edgeValue(m, x, y) {
  if (!inMap(m, x, y)) return 0;
  const g = getGid(m, 'edges', x, y), v = g - P.edgesFirstgid;
  return g && v >= 0 && v < 16 ? v : 0;
}
/** Set one side ('top' or 'left') of a square. */
function setEdge(m, x, y, side, state) {
  if (!inMap(m, x, y)) return;
  const v = edgeValue(m, x, y), top = v % 4, left = v >> 2;
  const nv = side === 'top' ? state + 4 * left : top + 4 * state;
  if (!nv && !layer(m, 'edges')) return;
  setGid(m, 'edges', x, y, nv ? P.edgesFirstgid + nv : 0);
}
/**
 * The side of a square nearest the mouse, as the edge it is: {x, y, side: 'top'|'left', out}
 * where out is the state of a one-way edge the player can leave the clicked square by.
 * lock 'h' only gives top edges, 'v' only left ones.
 */
function edgeUnder(c, lock) {
  const fx = c.px / T - c.x, fy = c.py / T - c.y;
  const d = { n: fy, s: 1 - fy, w: fx, e: 1 - fx };
  const sides = lock === 'h' ? ['n', 's'] : lock === 'v' ? ['w', 'e'] : ['n', 's', 'w', 'e'];
  const near = sides.reduce((a, b) => (d[b] < d[a] ? b : a));
  return { n: { x: c.x, y: c.y, side: 'top', out: EDGE_UP_LEFT }, s: { x: c.x, y: c.y + 1, side: 'top', out: EDGE_DOWN_RIGHT },
           w: { x: c.x, y: c.y, side: 'left', out: EDGE_UP_LEFT }, e: { x: c.x + 1, y: c.y, side: 'left', out: EDGE_DOWN_RIGHT } }[near];
}
function edgeMode(e) { return e.altKey ? 'none' : e.shiftKey ? 'oneway' : 'wall'; }
function edgeState(mode, ed) { return mode === 'wall' ? EDGE_WALL : mode === 'none' ? EDGE_NONE : ed.out; }

function nextObjectId(m) { return objects(m).reduce((a, o) => Math.max(a, o.id || 0), 0) + 1; }
function newObject(m, type, name, x, y, w, h, props) {
  const o = { id: nextObjectId(m), name: name, type: type, x: x * T, y: y * T, width: (w || 1) * T, height: (h || 1) * T,
              rotation: 0, visible: true, properties: [] };
  Object.keys(props || {}).forEach(k => setProp(o, k, props[k], typeof props[k] === 'number' ? 'int' : 'string'));
  objects(m).push(o);
  return o;
}
function uniqueName(m, type, base) {
  const names = new Set(objects(m).filter(o => objType(o) === type).map(o => o.name));
  if (!names.has(base)) return base;
  for (let i = 2; ; i++) if (!names.has(base + '_' + i)) return base + '_' + i;
}
function freeId() {
  const used = new Set(Object.values(P.maps).map(mapId));
  for (let i = 0; i <= P.maxId; i++) if (!used.has(i)) return i;
  return null;
}
function blankMap(w, h, outdoor, fillName) {
  const fill = fillName !== undefined && tileIdx(fillName) !== undefined ? tileIdx(fillName) + 1 : 0;
  return {
    width: w, height: h, tilewidth: T, tileheight: T, infinite: false, type: 'map', orientation: 'orthogonal',
    renderorder: 'right-down',
    properties: [{ name: 'id', type: 'int', value: freeId() }, { name: 'outdoor', type: 'bool', value: !!outdoor }],
    layers: [
      { name: 'ground', type: 'tilelayer', data: new Array(w * h).fill(fill) },
      { name: 'details', type: 'tilelayer', data: new Array(w * h).fill(0) },
      { name: 'overhead', type: 'tilelayer', data: new Array(w * h).fill(0) },
      { name: 'props', type: 'objectgroup', draworder: 'topdown', objects: [] },
      { name: 'objects', type: 'objectgroup', draworder: 'topdown', objects: [] }
    ],
    tilesets: []
  };
}

/** Changes a map's size. ax, ay: 0 keeps the left/top side, 1 the middle, 2 the right/bottom. */
function resizeMap(m, nw, nh, ax, ay) {
  const dx = ax === 0 ? 0 : ax === 1 ? Math.floor((nw - m.width) / 2) : nw - m.width;
  const dy = ay === 0 ? 0 : ay === 1 ? Math.floor((nh - m.height) / 2) : nh - m.height;
  m.layers.forEach(l => {
    if (l.type !== 'tilelayer') return;
    const data = new Array(nw * nh).fill(0);
    for (let y = 0; y < m.height; y++) {
      for (let x = 0; x < m.width; x++) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < nw && ny < nh) data[ny * nw + nx] = l.data[y * m.width + x];
      }
    }
    l.data = data;
  });
  objects(m).concat(placedProps(m)).forEach(o => { o.x += dx * T; o.y += dy * T; });
  m.width = nw;
  m.height = nh;
  cachedView = null;
}

// ------------------------------------------------------------ undo
/** Call before changing maps. keys: the maps that will change (default: the one on screen). */
function begin(keys) {
  keys = keys || [cur];
  undoStack.push(snapshot(keys));
  if (undoStack.length > 80) undoStack.shift();
  redoStack = [];
  markDirty();
}
function snapshot(keys) {
  return { cur: cur, deleted: deleted.slice(), maps: keys.map(k => ({ key: k, json: P.maps[k] ? JSON.stringify(P.maps[k]) : null })) };
}
function restore(snap) {
  const back = snapshot(snap.maps.map(e => e.key));
  snap.maps.forEach(e => { if (e.json) P.maps[e.key] = JSON.parse(e.json); else delete P.maps[e.key]; });
  deleted = snap.deleted;
  cur = P.maps[snap.cur] ? snap.cur : Object.keys(P.maps)[0];
  chosenObject = null;
  chosenProp = null;
  cachedView = null;
  return back;
}
function undo() { if (undoStack.length) { redoStack.push(restore(undoStack.pop())); markDirty(); refreshAll(); } }
function redo() { if (redoStack.length) { undoStack.push(restore(redoStack.pop())); markDirty(); refreshAll(); } }
function markDirty() { dirty = true; cachedView = null; editCount++; $('status').textContent = 'Not saved yet'; }
let editCount = 0;            // goes up with every change (props' blocked squares are worked out again)

// ------------------------------------------------------------ drawing the map
let needsDraw = true;
function requestDraw() { needsDraw = true; }
let lastAnimFrame = -1;
function frame(time) {
  if (P && preview.on && preview.animate) {
    const f = Math.floor(time / 100);
    if (f !== lastAnimFrame) { lastAnimFrame = f; needsDraw = true; }
  }
  if (needsDraw && P) { needsDraw = false; draw(time || 0); }
  requestAnimationFrame(frame);
}

/**
 * Make the map's canvas exactly as many pixels as it's shown at. Its space changes whenever the
 * toolbars above it wrap onto more or fewer lines, not only when the window changes size, so a
 * ResizeObserver watches it: a canvas stretched to a different height would put the squares
 * further and further from the mouse towards the bottom.
 */
function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  requestDraw();
}
if (window.ResizeObserver) new ResizeObserver(resizeCanvas).observe(canvas);

let animTime = 0;
/** Draws cell value v (a tile number with flip flags) at dx, dy. */
function drawTile(c, v, dx, dy, size, image, cols) {
  let idx = cellIdx(v);
  if (idx < 0) return;
  const anims = P.tiles.anims || {};
  if (preview.on && preview.animate && anims[idx]) { const a = anims[idx]; idx = a.frames[Math.floor(animTime / a.ms) % a.frames.length]; }
  const cc = cols || P.tiles.columns, sx = (idx % cc) * T, sy = Math.floor(idx / cc) * T;
  const f = gidFlags(v + 1);
  if (!f) { c.drawImage(image || tilesImage, sx, sy, T, T, dx, dy, size, size); return; }
  const m = flagMatrix(f);
  c.save();
  c.translate(dx + size / 2, dy + size / 2);
  c.transform(m[0], m[2], m[1], m[3], 0, 0);
  c.drawImage(image || tilesImage, sx, sy, T, T, -size / 2, -size / 2, size, size);
  c.restore();
}

/** What's on screen: the map through the game's own MapView (autotiles; the preview's season, rain and tide). */
function mapView(m) {
  if (cachedView && cachedView.key === cur) return cachedView.view;
  const c = preview.on
    ? { season: preview.season, rain: preview.rain, night: preview.night, tide: FarmSim.MapView.hasTide(m) ? preview.tide : null, chapter: previewChapter() }
    : { season: null, tide: null, layers: isCond(layerName) && layer(m, layerName) ? [layerName] : [] };
  const v = FarmSim.MapView.build(m, c);
  cachedView = { key: cur, view: v };
  return v;
}

function draw(time) {
  animTime = time;
  const m = map(), dpr = window.devicePixelRatio || 1, s = T * view.zoom;
  if (canvas.width !== Math.round(canvas.clientWidth * dpr) || canvas.height !== Math.round(canvas.clientHeight * dpr)) resizeCanvas();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;
  const W = canvas.width / dpr, H = canvas.height / dpr;
  ctx.fillStyle = '#101014';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#000';
  ctx.fillRect(view.ox, view.oy, m.width * s, m.height * s);
  const x0 = Math.max(0, Math.floor(-view.ox / s)), y0 = Math.max(0, Math.floor(-view.oy / s));
  const x1 = Math.min(m.width, Math.ceil((W - view.ox) / s)), y1 = Math.min(m.height, Math.ceil((H - view.oy) / s));
  const v = mapView(m), target = targetOf(m, layerName);
  LAYERS.forEach(name => {
    if (name === 'overhead') {
      // Props stand between the details and the overhead layer (props.js)
      if (show.props || tool === 'props') drawProps(m, s, 'under');
      if (!show.overhead) return;
    }
    const data = v[name];
    ctx.globalAlpha = preview.on || name === target || ['objects', 'collision', 'tide', 'props'].indexOf(tool) !== -1 ? 1 : 0.75;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const g = data[y * m.width + x];
        if (g) drawTile(ctx, g - 1, view.ox + x * s, view.oy + y * s, s);
      }
    }
    if (name === 'ground' && preview.on) { drawFoam(m, v, s); drawWater(m, v, s); }
  });
  ctx.globalAlpha = 1;
  if (show.props || tool === 'props') drawProps(m, s, 'over');
  if (preview.on && preview.night) { ctx.fillStyle = 'rgba(10,16,56,0.45)'; ctx.fillRect(view.ox, view.oy, m.width * s, m.height * s); }
  if (show.heights || tool === 'tide') drawHeights(m, x0, y0, x1, y1, s);
  if ((show.collision || tool === 'collision') && !preview.on) drawCollision(m, x0, y0, x1, y1, s);
  if ((show.collision || tool === 'edges') && !preview.on) drawEdges(m, x0, y0, x1, y1, s);
  if (show.grid && view.zoom >= 1) {
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = x0; x <= x1; x++) { ctx.moveTo(view.ox + x * s + 0.5, view.oy + y0 * s); ctx.lineTo(view.ox + x * s + 0.5, view.oy + y1 * s); }
    for (let y = y0; y <= y1; y++) { ctx.moveTo(view.ox + x0 * s, view.oy + y * s + 0.5); ctx.lineTo(view.ox + x1 * s, view.oy + y * s + 0.5); }
    ctx.stroke();
  }
  if (show.objects || tool === 'objects') drawObjects(m, s);
  // The map's edge, the picked square, the selection and the brush under the mouse
  ctx.strokeStyle = '#e8c170';
  ctx.strokeRect(view.ox - 0.5, view.oy - 0.5, m.width * s + 1, m.height * s + 1);
  ctx.strokeStyle = '#fff';
  ctx.setLineDash([3, 3]);
  ctx.strokeRect(view.ox + picked.x * s + 1.5, view.oy + picked.y * s + 1.5, s - 3, s - 3);
  ctx.setLineDash([]);
  if (selection) {
    ctx.strokeStyle = '#4fc3f7';
    ctx.lineWidth = 2;
    ctx.strokeRect(view.ox + selection.x * s, view.oy + selection.y * s, selection.w * s, selection.h * s);
    ctx.lineWidth = 1;
  }
  if (drag && drag.rect) {
    const r = normRect(drag.rect);
    ctx.fillStyle = 'rgba(232,193,112,0.25)';
    ctx.fillRect(view.ox + r.x * s, view.oy + r.y * s, r.w * s, r.h * s);
  }
  if (hover && (tool === 'brush') && !drag) drawBrushPreview(hover.x, hover.y, s);
  if (hover && tool === 'props' && !drag) drawPropGhost(m, hover, s);
  if (hover && tool !== 'brush' && tool !== 'props') {
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    if (tool === 'objects') {
      const st = HALF;
      ctx.strokeRect(view.ox + Math.floor(hover.px / st) * st * view.zoom + 0.5, view.oy + Math.floor(hover.py / st) * st * view.zoom + 0.5, s - 1, s - 1);
    } else ctx.strokeRect(view.ox + hover.x * s + 0.5, view.oy + hover.y * s + 0.5, s - 1, s - 1);
  }
}

/** An animated object's frame (from assets/objects.png) with its bottom-centre (or other origin) at x, y. */
function drawObjectFrame(name, x, y, ox, oy, scale, time) {
  const def = (P.tiles.objects || {})[name];
  if (!def) return false;
  const n = def.frames.length, f = def.frames[preview.on && preview.animate ? Math.floor(time / def.ms) % n : 0];
  ctx.drawImage(objectsImage, f[0], f[1], f[2], f[3], x - f[2] * scale * ox, y - f[3] * scale * oy, f[2] * scale, f[3] * scale);
  return true;
}

/** The wash of colour that shows what the water is (FarmSim.Water), as in the game, mid-season. */
const WATER_SHADE = { fresh: 'rgba(200,248,255,0.3)', brackish: 'rgba(168,134,46,0.34)', salt: 'rgba(26,58,138,0.2)' };
function drawWater(m, v, s) {
  if (!isOutdoor(m) || !FarmSim.Water) return;
  const day = Math.max(0, P.seasons.indexOf(preview.season)) * FarmSim.Config.SEASON_DAYS + Math.floor(FarmSim.Config.SEASON_DAYS / 2);
  const lines = FarmSim.Water.lines(day, FarmSim.MapView.hasTide(m) ? preview.tide : 2);
  for (let i = 0; i < v.ground.length; i++) {
    if (!FarmSim.Water.isWater(v, m.width, i)) continue;
    const x = i % m.width, y = (i - x) / m.width;
    ctx.fillStyle = WATER_SHADE[FarmSim.Water.kind(m, x, y, lines)];
    ctx.fillRect(view.ox + x * s, view.oy + y * s, s, s);
  }
}

function drawFoam(m, v, s) {
  if (!isOutdoor(m)) return;
  const z = s / T;
  if (v.swash) return;                                  // a beach with waves: no foam
  if (FarmSim.MapView.calmShore(m)) {
    FarmSim.MapView.calmFoam(v, m.width, m.height).forEach(p => {
      const name = (P.tiles.shore || {})[p.side];
      if (name) drawObjectFrame(name, view.ox + Math.round(p.x * T) * z, view.oy + Math.round(p.y * T) * z, 0, 0, z, animTime + p.run * 900);
    });
    return;
  }
  FarmSim.MapView.shoreFoam(v, m.width, m.height).forEach(p => {
    const name = (P.tiles.shore || {})[p.side];
    if (!name) return;
    const o = { south: [0.5, 1, 0.5, 1], north: [0.5, 0, 0.5, 0], east: [1, 0.5, 1, 0.5], west: [0, 0.5, 0, 0.5] }[p.side];
    drawObjectFrame(name, view.ox + (p.x + o[2]) * s, view.oy + (p.y + o[3]) * s, o[0], o[1], z, animTime + (p.x + p.y) * 140);
  });
}

let heightsCache = null;
/** Each square's tide height: from the map's shape, or painted (FarmSim.MapView.tideHeights). */
function tideHeights(m) {
  if (!heightsCache || heightsCache.m !== m || heightsCache.n !== editCount) heightsCache = { m: m, n: editCount, t: FarmSim.MapView.tideHeights(m) };
  return heightsCache.t;
}
function drawHeights(m, x0, y0, x1, y1, s) {
  if (!FarmSim.MapView.hasTide(m)) return;
  const l = layer(m, 'tide'), t = tideHeights(m);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * m.width + x, h = t.heights[i] - 1;
      if (h < 0 || h > 4) continue;
      const painted = l && l.data[i] - P.tideFirstgid === h;
      ctx.globalAlpha = painted ? 0.75 : 0.35;
      ctx.drawImage(tideImage, h * T, 0, T, T, view.ox + x * s, view.oy + y * s, s, s);
    }
  }
  ctx.globalAlpha = 1;
}

/** Walls between squares in red; one-way edges in orange, with arrows the way they can be crossed. */
function drawEdges(m, x0, y0, x1, y1, s) {
  const lw = Math.max(2, s / 8);
  const line = (state, ax, ay, bx, by, horizontal) => {
    ctx.strokeStyle = state === EDGE_WALL ? '#ff3b30' : '#ffa726';
    ctx.lineWidth = lw;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    if (state === EDGE_WALL) return;
    // A small arrow across the middle, pointing the way the edge can be crossed
    const mx = (ax + bx) / 2, my = (ay + by) / 2, a = s / 5, dir = state === EDGE_DOWN_RIGHT ? 1 : -1;
    ctx.fillStyle = '#ffa726';
    ctx.beginPath();
    if (horizontal) { ctx.moveTo(mx - a, my - dir * a / 2); ctx.lineTo(mx + a, my - dir * a / 2); ctx.lineTo(mx, my + dir * a); }
    else { ctx.moveTo(mx - dir * a / 2, my - a); ctx.lineTo(mx - dir * a / 2, my + a); ctx.lineTo(mx + dir * a, my); }
    ctx.fill();
  };
  if (layer(m, 'edges')) {
    for (let y = y0; y <= Math.min(y1, m.height - 1); y++) {
      for (let x = x0; x <= Math.min(x1, m.width - 1); x++) {
        const v = edgeValue(m, x, y), top = v % 4, left = v >> 2;
        const px = view.ox + x * s, py = view.oy + y * s;
        if (top) line(top, px, py, px + s, py, true);
        if (left) line(left, px, py, px, py + s, false);
      }
    }
  }
  if (tool === 'edges' && hover && hover.edge) {
    const ed = hover.edge, px = view.ox + ed.x * s, py = view.oy + ed.y * s;
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(ed.side === 'top' ? px + s : px, ed.side === 'top' ? py : py + s); ctx.stroke();
  }
  ctx.lineWidth = 1;
}

function drawCollision(m, x0, y0, x1, y1, s) {
  const cf = P.collisionFirstgid;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const cg = getGid(m, 'collision', x, y);
      if (cg === cf || cg === cf + 1) {
        ctx.globalAlpha = 0.9;
        ctx.drawImage(collisionImage, (cg - cf) * T, 0, T, T, view.ox + x * s, view.oy + y * s, s, s);
      } else if (blockedAt(m, x, y)) {
        ctx.globalAlpha = 0.28;
        ctx.fillStyle = '#ff3b30';
        ctx.fillRect(view.ox + x * s, view.oy + y * s, s, s);
      }
    }
  }
  ctx.globalAlpha = 1;
}

function drawObjects(m, s) {
  ctx.font = Math.max(9, Math.min(13, s * 0.55)) + 'px system-ui, sans-serif';
  ctx.textBaseline = 'top';
  objects(m).forEach(o => {
    const t = objType(o), col = OBJECT_COLORS[t] || '#fff';
    // Not there in the chapter being previewed: faded
    const away = preview.on && !FarmSim.Chapters.matches(prop(o, 'chapter', ''), previewChapter());
    ctx.save();
    if (away) ctx.globalAlpha = 0.3;
    const x = view.ox + o.x / T * s, y = view.oy + o.y / T * s, w = (o.width || T) / T * s, h = (o.height || T) / T * s;
    if (t === 'anim') drawObjectFrame(prop(o, 'sprite'), x + w / 2, y + h, 0.5, 1, s / T, animTime);
    ctx.strokeStyle = col;
    ctx.lineWidth = o === chosenObject ? 3 : (t === 'room' ? 2 : 1.5);
    if (t === 'room') ctx.setLineDash([6, 4]);
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
    ctx.setLineDash([]);
    if (t !== 'room' && t !== 'farmland' && t !== 'anim') { ctx.globalAlpha = 0.25; ctx.fillStyle = col; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1; }
    let label = t + (o.name ? ': ' + o.name : '');
    if (t === 'warp') label += ({ up: ' ↑', down: ' ↓', left: ' ←', right: ' →' }[prop(o, 'direction', 'any')] || '') + ' → ' + prop(o, 'target', '?') + '/' + prop(o, 'spawn', '?');
    if (t === 'spawn') label += ' ' + ({ up: '↑', down: '↓', left: '←', right: '→' }[prop(o, 'facing', 'down')] || '');
    if (t === 'farmland') label += ' ' + prop(o, 'field', 0) + (prop(o, 'fallow', '') ? ' · fallow ' + prop(o, 'fallow') : '');
    if (prop(o, 'chapter', '')) label += ' · ch ' + prop(o, 'chapter');
    if (preview.on && t === 'anim') label = '';
    if (label) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      const tw = ctx.measureText(label).width + 6;
      ctx.fillRect(x, y - 15, tw, 15);
      ctx.fillStyle = col;
      ctx.fillText(label, x + 3, y - 13);
    }
    ctx.lineWidth = 1;
    if (o === chosenObject && RESIZABLE[t]) { ctx.fillStyle = col; ctx.fillRect(x + w - 6, y + h - 6, 6, 6); }
    ctx.restore();
  });
}

function drawBrushPreview(cx, cy, s, ox, oy) {
  if (ox === undefined) { ox = view.ox; oy = view.oy; }
  ctx.globalAlpha = 0.6;
  for (let r = 0; r < brush.h; r++) {
    for (let c = 0; c < brush.w; c++) {
      Object.keys(brush.layers).forEach(name => {
        const v = brush.layers[name][r * brush.w + c];
        if (v >= 0) drawTile(ctx, v, ox + (cx + c) * s, oy + (cy + r) * s, s);
      });
    }
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#e8c170';
  ctx.strokeRect(ox + cx * s + 0.5, oy + cy * s + 0.5, brush.w * s - 1, brush.h * s - 1);
}

// ------------------------------------------------------------ editing tiles
/** The layer a brush's "current" tiles go on (a copied selection's tiles keep their own layers). */
function brushLayer(name) { return name === 'current' ? layerName : name; }
function paintBrush(m, cx, cy) {
  for (let r = 0; r < brush.h; r++) {
    for (let c = 0; c < brush.w; c++) {
      const x = cx + c, y = cy + r;
      if (!inMap(m, x, y)) continue;
      Object.keys(brush.layers).forEach(name => {
        const v = brush.layers[name][r * brush.w + c];
        if (v >= 0) setGid(m, brushLayer(name), x, y, v + 1);
      });
      if (brush.collision) {
        const v = brush.collision[r * brush.w + c];
        if (v) setGid(m, 'collision', x, y, v);
      }
      if (brush.edges) {
        const v = brush.edges[r * brush.w + c];
        if (v) setGid(m, 'edges', x, y, P.edgesFirstgid + v);
      }
    }
  }
}
function fillRect(m, r) {
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const c = (x - r.x) % brush.w, rr = (y - r.y) % brush.h;
      Object.keys(brush.layers).forEach(name => {
        const v = brush.layers[name][rr * brush.w + c];
        if (v >= 0 && inMap(m, x, y)) setGid(m, brushLayer(name), x, y, v + 1);
      });
    }
  }
}
function floodFill(m, sx, sy) {
  const l = ensureLayer(m, layerName), from = l.data[sy * m.width + sx];
  const v = (brush.layers.current || brush.layers[layerName] || [])[0];
  if (v === undefined || v < 0 || v + 1 === from) return;
  const room = rooms(m).find(o => sx * T >= o.x && sx * T < o.x + o.width && sy * T >= o.y && sy * T < o.y + o.height);
  const stack = [[sx, sy]], seen = new Set();
  while (stack.length) {
    const [x, y] = stack.pop(), k = y * m.width + x;
    if (!inMap(m, x, y) || seen.has(k) || l.data[k] !== from) continue;
    if (room && !(x * T >= room.x && x * T < room.x + room.width && y * T >= room.y && y * T < room.y + room.height)) continue;
    seen.add(k);
    l.data[k] = v + 1;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  cachedView = null;
}
function normRect(r) {
  return { x: Math.min(r.x0, r.x1), y: Math.min(r.y0, r.y1), w: Math.abs(r.x1 - r.x0) + 1, h: Math.abs(r.y1 - r.y0) + 1 };
}
function copySelection() {
  if (!selection) return;
  const m = map(), b = { w: selection.w, h: selection.h, layers: {}, collision: null, edges: null };
  LAYERS.forEach(name => {
    b.layers[name] = [];
    for (let y = 0; y < selection.h; y++) {
      for (let x = 0; x < selection.w; x++) b.layers[name].push(getGid(m, name, selection.x + x, selection.y + y) - 1);
    }
  });
  if (layer(m, 'collision')) {
    b.collision = [];
    for (let y = 0; y < selection.h; y++) for (let x = 0; x < selection.w; x++) b.collision.push(getGid(m, 'collision', selection.x + x, selection.y + y));
  }
  if (layer(m, 'edges')) {
    // Each square's top and left edges (the selection's bottom and right sides aren't included)
    b.edges = [];
    for (let y = 0; y < selection.h; y++) for (let x = 0; x < selection.w; x++) b.edges.push(edgeValue(m, selection.x + x, selection.y + y));
    if (!b.edges.some(v => v)) b.edges = null;
  }
  clipboard = b;
  status('Copied ' + b.w + ' × ' + b.h + '. Ctrl+V to paste.');
}
function clearSelection(allLayers) {
  if (!selection) return;
  const m = map();
  begin();
  (allLayers ? LAYERS.concat(['collision', 'edges']) : [layerName]).forEach(name => {
    if (!layer(m, name)) return;
    for (let y = selection.y; y < selection.y + selection.h; y++) for (let x = selection.x; x < selection.x + selection.w; x++) setGid(m, name, x, y, 0);
  });
  requestDraw();
}
function paintTide(m, x, y, erase) {
  if (!inMap(m, x, y)) return;
  setGid(m, 'tide', x, y, erase ? 0 : P.tideFirstgid + tideBrush - 1);
}

// ------------------------------------------------------------ mouse
function cellAt(e) {
  const r = canvas.getBoundingClientRect(), s = T * view.zoom;
  return { x: Math.floor((e.clientX - r.left - view.ox) / s), y: Math.floor((e.clientY - r.top - view.oy) / s),
           px: (e.clientX - r.left - view.ox) / view.zoom, py: (e.clientY - r.top - view.oy) / view.zoom };
}
/** Every object at a point, smallest first (so a spawn inside a room comes before the room). */
function objectsAt(m, px, py) {
  const list = objects(m).slice().reverse();
  list.sort((a, b) => (a.width * a.height) - (b.width * b.height));
  return list.filter(o => px >= o.x && px < o.x + (o.width || T) && py >= o.y && py < o.y + (o.height || T));
}
function objectAt(m, px, py) {
  const list = objects(m).slice().reverse();
  // Small things first, so a spawn inside a room is easy to pick
  list.sort((a, b) => (a.width * a.height) - (b.width * b.height));
  return list.find(o => px >= o.x && px < o.x + (o.width || T) && py >= o.y && py < o.y + (o.height || T)) || null;
}

canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('mousedown', e => {
  if (!P) return;
  const m = map(), c0 = cellAt(e);
  if (e.button === 1 || spaceDown) { drag = { pan: true, sx: e.clientX, sy: e.clientY, ox: view.ox, oy: view.oy }; return; }
  if (inMap(m, c0.x, c0.y)) { picked = { x: c0.x, y: c0.y }; }
  const c = c0;
  // Right-click, in every tool: what's on this square (every layer, the collision, edges, objects)
  if (e.button === 2) { showHereMenu(e, m, c0); return; }
  if (e.button !== 0) return;
  // Alt+click with a painting tool: pick up the tile under the mouse (the eyedropper)
  if ((tool === 'brush' || tool === 'rect' || tool === 'fill') && e.altKey) { pickTile(m, c.x, c.y, false); return; }
  if (!inMap(m, c.x, c.y) && tool !== 'objects' && tool !== 'props') { requestDraw(); return; }
  if (tool === 'props') { propsMouseDown(e, m, c); requestDraw(); return; }
  if (tool === 'brush') { begin(); paintBrush(m, c.x, c.y); drag = { paint: true, last: c }; }
  else if (tool === 'erase') { begin(); setGid(m, layerName, c.x, c.y, 0); drag = { erase: true }; }
  else if (tool === 'rect') { drag = { rect: { x0: c.x, y0: c.y, x1: c.x, y1: c.y } }; }
  else if (tool === 'fill') { begin(); floodFill(m, c.x, c.y); }
  else if (tool === 'select') { drag = { rect: { x0: c.x, y0: c.y, x1: c.x, y1: c.y }, select: true }; }
  else if (tool === 'tide') { begin(); const er = e.altKey; paintTide(m, c.x, c.y, er); drag = { tide: true, erase: er }; showMapSettings(); }
  else if (tool === 'edges') {
    begin();
    const ed = edgeUnder(c), mode = edgeMode(e), state = edgeState(mode, ed);
    setEdge(m, ed.x, ed.y, ed.side, state);
    // Dragging keeps to the same line, and one-way edges keep pointing the same way
    drag = { edge: true, side: ed.side, line: ed.side === 'top' ? ed.y : ed.x, state: state };
  }
  else if (tool === 'collision') {
    begin();
    const v = collisionValue(e);
    setGid(m, 'collision', c.x, c.y, v);
    drag = { collision: v };
  } else if (tool === 'objects') {
    // Alt+click: remove the object there. Shift+click: add one even where there's one already.
    const o = e.shiftKey ? null : objectAt(m, c.px, c.py);
    if (e.altKey) {
      const gone = objectAt(m, c.px, c.py);
      if (gone) { chosenObject = gone; deleteObject(); }
      requestDraw();
      return;
    }
    if (o) {
      chosenObject = o;
      const s = T * view.zoom, ox = view.ox + o.x / T * s, oy = view.oy + o.y / T * s;
      const r = canvas.getBoundingClientRect();
      const nearCorner = RESIZABLE[objType(o)] && e.clientX - r.left > ox + o.width / T * s - 10 && e.clientY - r.top > oy + o.height / T * s - 10;
      drag = { object: o, resize: nearCorner, start: c, x: o.x, y: o.y, w: o.width, h: o.height, began: false };
    } else if (inMap(m, c.x, c.y)) {
      const st = HALF;
      begin();
      const type = newObjectType;
      const firstObject = Object.keys(P.tiles.objects || {})[0] || '';
      const props = type === 'warp' ? { target: Object.keys(P.maps).find(k => k !== cur) || cur, spawn: '' }
        : type === 'spawn' ? { facing: 'down' } : type === 'critter' ? { kind: 'hen' } : type === 'sign' ? { text: '' }
          : type === 'anim' ? { sprite: firstObject } : type === 'farmland' ? { field: nextField() } : {};
      chosenObject = newObject(m, type, uniqueName(m, type, type), Math.floor(c.px / st) * st / T, Math.floor(c.py / st) * st / T, 1, 1, props);
    } else {
      chosenObject = null;
    }
    showInspector();
  }
  requestDraw();
});
window.addEventListener('mousemove', e => {
  if (!P) return;
  const m = map(), c0 = cellAt(e);
  const over = e.target === canvas;
  hover = over && inMap(m, c0.x, c0.y) ? { x: c0.x, y: c0.y, px: c0.px, py: c0.py, edge: tool === 'edges' ? edgeUnder(c0) : null } : null;
  if (over) showWhere(m, c0);
  const c = c0;
  if (!drag) { if (over) requestDraw(); return; }
  if (drag.pan) { view.ox = drag.ox + e.clientX - drag.sx; view.oy = drag.oy + e.clientY - drag.sy; }
  else if (drag.paint && (c.x !== drag.last.x || c.y !== drag.last.y)) { paintBrush(m, c.x, c.y); drag.last = c; }
  else if (drag.erase && drag.tide === undefined) setGid(m, layerName, c.x, c.y, 0);
  else if (drag.tide) paintTide(m, c.x, c.y, drag.erase);
  else if (drag.collision !== undefined) setGid(m, 'collision', c.x, c.y, drag.collision);
  else if (drag.edge) {
    if (drag.side === 'top' && c.x >= 0 && c.x < m.width) setEdge(m, c.x, drag.line, 'top', drag.state);
    if (drag.side === 'left' && c.y >= 0 && c.y < m.height) setEdge(m, drag.line, c.y, 'left', drag.state);
  }
  else if (drag.rect) { drag.rect.x1 = Math.max(0, Math.min(m.width - 1, c.x)); drag.rect.y1 = Math.max(0, Math.min(m.height - 1, c.y)); }
  else if (drag.prop) propsMouseMove(m, c);
  else if (drag.object) {
    // Objects move and stretch in half squares
    const st = HALF;
    const dx = Math.round((c.px - drag.start.px) / st) * st, dy = Math.round((c.py - drag.start.py) / st) * st, o = drag.object;
    if (!drag.began && (dx || dy)) { begin(); drag.began = true; }
    if (!drag.began) return;
    if (drag.resize) { o.width = Math.max(st, drag.w + dx); o.height = Math.max(st, drag.h + dy); }
    else { o.x = drag.x + dx; o.y = drag.y + dy; }
    showInspector();
  }
  requestDraw();
});
window.addEventListener('mouseup', () => {
  if (!drag || !P) { drag = null; return; }
  const m = map();
  if (drag.rect && drag.select) { selection = normRect(drag.rect); showInspector(); }
  else if (drag.rect) { begin(); fillRect(m, normRect(drag.rect)); }
  drag = null;
  requestDraw();
});
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey || !e.shiftKey && Math.abs(e.deltaY) > 0 && !e.altKey) {
    const r = canvas.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    const old = view.zoom;
    const zooms = [0.25, 0.5, 1, 1.5, 2, 3, 4, 6];
    let i = zooms.indexOf(old);
    if (i < 0) i = 4;
    i = Math.max(0, Math.min(zooms.length - 1, i + (e.deltaY < 0 ? 1 : -1)));
    view.zoom = zooms[i];
    view.ox = mx - (mx - view.ox) * view.zoom / old;
    view.oy = my - (my - view.oy) * view.zoom / old;
  } else {
    view.ox -= e.deltaX || e.deltaY;
  }
  requestDraw();
}, { passive: false });

function collisionValue(e) {
  if (e.altKey) return 0;
  return e.shiftKey ? P.collisionFirstgid + 1 : P.collisionFirstgid;
}
function pickTile(m, x, y, anyLayer) {
  if (!inMap(m, x, y)) return;
  const names = anyLayer ? LAYERS.slice().reverse() : [layerName];
  for (const name of names) {
    const g = getGid(m, name, x, y);
    if (g) {
      brush = { w: 1, h: 1, layers: { current: [g - 1] } };
      if (anyLayer) setLayer(name);
      showTileInPalette(gidIdx(g));
      return;
    }
  }
}
function flipText(g) {
  const f = gidFlags(g);
  if (!f) return '';
  const names = [];
  if (f === (H_FLIP + D_FLIP) >>> 0) return ' (turned right)';
  if (f === (V_FLIP + D_FLIP) >>> 0) return ' (turned left)';
  if (f === (H_FLIP + V_FLIP) >>> 0) return ' (turned round)';
  if (f & H_FLIP) names.push('flipped ↔');
  if (f & V_FLIP) names.push('flipped ↕');
  if (f & D_FLIP) names.push('flipped diagonally');
  return ' (' + names.join(', ') + ')';
}
function showWhere(m, c) {
  if (!inMap(m, c.x, c.y)) { $('where').textContent = ''; return; }
  const names = LAYERS.concat(condLayers(m).map(l => l.name));
  const parts = names.map(n => { const g = getGid(m, n, c.x, c.y); return g ? (LAYER_NAMES[n] || n) + ': ' + tileName(gidIdx(g)) + flipText(g) : null; }).filter(Boolean);
  const th = FarmSim.MapView.hasTide(m) ? tideHeights(m).heights[c.y * m.width + c.x] : 0;
  if (th) parts.push('height ' + th);
  const stack = objectsAt(m, c.px, c.py).length;
  $('where').textContent = cur + ' ' + c.x + ', ' + c.y + (blockedAt(m, c.x, c.y) ? ' · blocked' : '') + (parts.length ? ' · ' + parts.join(' · ') : '') +
    (stack > 1 ? ' · ' + stack + ' objects here (right-click to choose)' : '');
}

// ------------------------------------------------------------ what's here (right-click)
/**
 * Right-click, with any tool: a menu of everything on the square: the tile on each layer (click to
 * pick it up and paint on that layer, ✕ to clear it), the collision, edges and tide height there,
 * and every object at that point, even ones hidden under others (click to choose it).
 */
function showHereMenu(e, m, c) {
  closeHereMenu();
  if (!inMap(m, c.x, c.y)) return;
  const menu = el('div', { id: 'here-menu' });
  const head = (t) => menu.appendChild(el('div', { class: 'here-head', text: t }));
  const item = (kids, onclick, extra) => {
    const r = el('div', { class: 'here-item' + (onclick ? ' pick' : '') }, kids);
    if (onclick) r.addEventListener('click', () => { closeHereMenu(); onclick(); });
    if (extra) r.appendChild(extra);
    menu.appendChild(r);
    return r;
  };
  const icon = g => {
    const cv = el('canvas', { width: 32, height: 32 });
    const x = cv.getContext('2d');
    x.imageSmoothingEnabled = false;
    drawTile(x, g - 1, 0, 0, 32);
    return cv;
  };
  head(cur + ' · square ' + c.x + ', ' + c.y);

  // Tiles: each painted layer's, and the event layers'
  const names = LAYERS.concat(condLayers(m).map(l => l.name));
  let tiles = 0;
  names.forEach(n => {
    const x = c.x, y = c.y;
    const g = getGid(m, n, x, y);
    if (!g) return;
    tiles++;
    const label = LAYER_NAMES[n] || n + ' (event: ' + prop(layer(m, n), 'when', '') + ')';
    const clear = el('button', { type: 'button', class: 'here-x', text: '✕', title: 'Clear this tile' });
    clear.addEventListener('click', ev => { ev.stopPropagation(); closeHereMenu(); begin(); setGid(m, n, x, y, 0); requestDraw(); status('Cleared ' + tileName(gidIdx(g)) + ' from ' + label + '.'); });
    item([icon(g), el('span', {}, [el('b', { text: tileName(gidIdx(g)) + flipText(g) }), el('br'), el('small', { text: label + (solid.has(gidIdx(g)) ? ' · solid' : '') })])], () => {
      brush = { w: 1, h: 1, layers: { current: [g - 1] } };
      setLayer(n);
      if (TILE_TOOLS.indexOf(tool) === -1 || tool === 'erase') setTool('brush');
      showTileInPalette(gidIdx(g));
    }, clear);
  });
  if (!tiles) item([el('span', { class: 'muted', text: 'No tiles' })]);

  // The square itself: collision, edges, tide
  const facts = [];
  const cg = getGid(m, 'collision', c.x, c.y);
  facts.push(cg === P.collisionFirstgid ? 'Blocked by hand' : cg === P.collisionFirstgid + 1 ? 'Opened by hand' : blockedAt(m, c.x, c.y) ? 'Blocked (a solid tile)' : 'Walkable');
  const sideName = { 1: 'wall', 2: 'one-way', 3: 'one-way' };
  const top = edgeValue(m, c.x, c.y) % 4, left = edgeValue(m, c.x, c.y) >> 2;
  const bottom = edgeValue(m, c.x, c.y + 1) % 4, right = edgeValue(m, c.x + 1, c.y) >> 2;
  const sides = [['top', top, 3, 2], ['bottom', bottom, 2, 3], ['left', left, 3, 2], ['right', right, 2, 3]].filter(sd => sd[1]).map(sd =>
    sd[0] + ': ' + (sd[1] === 1 ? 'wall' : sd[1] === sd[2] ? 'one-way out' : 'one-way in'));
  if (sides.length) facts.push('Edges · ' + sides.join(', '));
  const th = FarmSim.MapView.hasTide(m) ? tideHeights(m).heights[c.y * m.width + c.x] : 0;
  if (th) facts.push('Tide height ' + th);
  head('This square');
  facts.forEach(f => item([el('span', { text: f })]));

  // Props at this point, the one on top first (props.js)
  herePropItems(m, c, head, item);

  // Objects at this point, smallest first
  const objs = objectsAt(m, c.px, c.py);
  head(objs.length ? 'Objects here (' + objs.length + ')' : 'No objects here');
  objs.forEach(o => {
    const t = objType(o), size = (o.width / T) + ' × ' + (o.height / T);
    let more = '';
    let warn = '';
    if (t === 'warp') {
      const tgt = prop(o, 'target', ''), sp = prop(o, 'spawn', '');
      more = ' → ' + (tgt || '?') + ' / ' + (sp || 'no spawn');
      if (!tgt || !P.maps[tgt]) warn = 'goes to a map that doesn\'t exist';
      else if (!sp || !objects(P.maps[tgt]).some(x => objType(x) === 'spawn' && x.name === sp)) warn = 'no spawn chosen there';
    }
    const dot = el('i', { class: 'here-dot' });
    dot.style.background = OBJECT_COLORS[t] || '#ccc';
    item([dot, el('span', {}, [el('b', { text: (warn ? '⚠ ' : '') + t + ' ' + (o.name || '') }), el('br'),
      el('small', { text: size + more + (warn ? ' · ' + warn : '') })])], () => {
      setTool('objects');
      chosenObject = o;
      showInspector();
      requestDraw();
    });
  });

  document.body.appendChild(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(4, Math.min(e.clientX, window.innerWidth - r.width - 4)) + 'px';
  menu.style.top = Math.max(4, Math.min(e.clientY, window.innerHeight - r.height - 4)) + 'px';
}
function closeHereMenu() { const m = $('here-menu'); if (m) m.remove(); }
window.addEventListener('mousedown', e => { const m = $('here-menu'); if (m && !m.contains(e.target)) closeHereMenu(); }, true);
window.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeHereMenu();
  // Alt is held for Alt+click: don't let the browser take it for its menu bar
  if (e.key === 'Alt') e.preventDefault();
});
canvas.addEventListener('wheel', closeHereMenu);

// ------------------------------------------------------------ keys
window.addEventListener('keydown', e => {
  if (!P) return;
  const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) || $('dialog').open;
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
  if (typing) return;
  if (ctrl && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (ctrl && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (ctrl && e.key.toLowerCase() === 'c') { copySelection(); return; }
  if (ctrl && e.key.toLowerCase() === 'v') { if (clipboard) { brush = clipboard; setTool('brush'); } return; }
  if (ctrl) return;
  if (e.key === ' ') { spaceDown = true; canvas.style.cursor = 'grab'; e.preventDefault(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (tool === 'objects' && chosenObject) { deleteObject(); }
    else if (tool === 'props' && chosenProp) { deleteProp(); }
    else if (selection) clearSelection(e.shiftKey);
    return;
  }
  if (e.key === 'Escape') { selection = null; chosenObject = null; chosenProp = null; showInspector(); requestDraw(); return; }
  if (tool === 'tide' && e.key >= '1' && e.key <= '5') { tideBrush = +e.key; showInspector(); return; }
  if (/^[1-3]$/.test(e.key)) { setLayer(LAYERS[+e.key - 1]); return; }
  // With the Props tool, X flips the chosen prop, [ and ] send it back and bring it forward
  if (tool === 'props' && e.key === 'x') { flipProp(); return; }
  if (tool === 'props' && (e.key === '[' || e.key === ']')) { nudgeProp(e.key === ']' ? 1 : -1); return; }
  if (e.key === 'x') { transformBrush(FLIP_H); return; }
  if (e.key === 'y') { transformBrush(FLIP_V); return; }
  if (e.key === 'z') { transformBrush(TURN); return; }
  if (e.key === 'g') { show.grid = !show.grid; showToggles(); requestDraw(); return; }
  if (e.key === 'v') { preview.on = !preview.on; cachedView = null; showPreviewBar(); requestDraw(); return; }
  if (e.key === '+' || e.key === '=') { zoomBy(1); return; }
  if (e.key === '-') { zoomBy(-1); return; }
  const t = TOOLS.find(x => x.k === e.key.toLowerCase());
  if (t) setTool(t.key);
});
window.addEventListener('keyup', e => { if (e.key === ' ') { spaceDown = false; canvas.style.cursor = ''; } });
function zoomBy(d) {
  const zooms = [0.25, 0.5, 1, 1.5, 2, 3, 4, 6];
  view.zoom = zooms[Math.max(0, Math.min(zooms.length - 1, zooms.indexOf(view.zoom) + d))] || 2;
  requestDraw();
}

// ------------------------------------------------------------ the palette
// The palette shows the tile list's own tiles (not autotile pieces or animation frames), either
// by category (a heading, then the category's tiles) or in the list's order, and can show just one
// category or the tiles whose names match a search. Tiles added together from a block of a sheet
// (named like hut_2_1: column 2, row 1) are laid out in their shape, so dragging over them picks
// the whole thing. paletteChoice is a rectangle of palette squares; paletteLayout() says which
// tile is on each.
let paletteChoice = { x0: 1, y0: 0, x1: 1, y1: 0 };
const PZ = 2;
const DEFAULT_CATEGORIES = ['ground', 'paths', 'farm', 'crops', 'water', 'plants', 'buildings', 'objects', 'interior', 'seasons', 'other'];
let paletteView = { by: 'category', only: '', search: '' };
let layoutCache = null;
function paletteCount() { return P.tiles.tileCount || P.tiles.count; }
function categories() {
  if (!P.catalog.categories || !P.catalog.categories.length) P.catalog.categories = DEFAULT_CATEGORIES.slice();
  if (P.catalog.categories.indexOf('other') === -1) P.catalog.categories.push('other');
  return P.catalog.categories;
}
/** A tile's category: one of categories(), "other" when it has none (or one that's gone). */
function categoryOf(i) {
  const t = (P.catalog.tiles || [])[i], c = t && t.cat;
  return c && categories().indexOf(c) !== -1 ? c : 'other';
}
/**
 * The palette's layout: {cols, rows, at: {"x,y": tile}, pos: {tile: [x, y]}, headings: [{y, text}]}.
 * Tiles named base_column_row that are side by side in the list keep their shape.
 */
function paletteLayout() {
  const n = paletteCount(), cols = P.tiles.columns;
  const key = JSON.stringify([n, paletteView, P.catalog.categories, (P.catalog.tiles || []).map(t => (t.cat || '') + t.name)]);
  if (layoutCache && layoutCache.key === key) return layoutCache;
  const out = { key: key, cols: cols, rows: 0, at: {}, pos: {}, headings: [] };
  const search = paletteView.search.trim().toLowerCase();
  const shown = i => (!paletteView.only || categoryOf(i) === paletteView.only) && (!search || tileName(i).indexOf(search) !== -1);
  // Items: single tiles, or blocks (tiles named base_c_r, in a run in the list)
  const items = list => {
    const res = [];
    for (let k = 0; k < list.length; k++) {
      const i = list[k], m = /^(.*)_(\d+)_(\d+)$/.exec(tileName(i));
      if (!m) { res.push({ w: 1, h: 1, tiles: [[i, 0, 0]] }); continue; }
      const block = { w: 0, h: 0, tiles: [] };
      let j = k;
      while (j < list.length) {
        const mm = /^(.*)_(\d+)_(\d+)$/.exec(tileName(list[j]));
        if (!mm || mm[1] !== m[1] || list[j] !== list[k] + (j - k)) break;
        const cx = +mm[2], cy = +mm[3];
        if (cx >= cols || block.tiles.some(t => t[1] === cx && t[2] === cy)) break;
        block.tiles.push([list[j], cx, cy]);
        block.w = Math.max(block.w, cx + 1); block.h = Math.max(block.h, cy + 1);
        j++;
      }
      res.push(block);
      k = j - 1;
    }
    return res;
  };
  let y = 0;
  const place = list => {
    let x = 0, shelf = 0;
    items(list).forEach(it => {
      if (x + it.w > cols) { x = 0; y += shelf; shelf = 0; }
      it.tiles.forEach(([i, cx, cy]) => { out.at[(x + cx) + ',' + (y + cy)] = i; out.pos[i] = [x + cx, y + cy]; });
      x += it.w; shelf = Math.max(shelf, it.h);
    });
    y += shelf;
  };
  const all = [];
  for (let i = 0; i < n; i++) if (shown(i)) all.push(i);
  if (paletteView.by === 'category') {
    categories().forEach(c => {
      const list = all.filter(i => categoryOf(i) === c);
      if (!list.length) return;
      out.headings.push({ y: y, text: c + ' (' + list.length + ')' });
      y++;
      place(list);
    });
  } else {
    place(all);
  }
  out.rows = Math.max(1, y);
  layoutCache = out;
  return out;
}
function paletteTileAt(x, y) { const i = paletteLayout().at[x + ',' + y]; return i === undefined ? -1 : i; }
/** Choose a tile in the palette (showing every tile if it's hidden by the category or search). */
function showTileInPalette(i) {
  let p = paletteLayout().pos[i];
  if (!p) { paletteView.only = ''; paletteView.search = ''; showPaletteBar(); p = paletteLayout().pos[i]; }
  if (p) paletteChoice = { x0: p[0], y0: p[1], x1: p[0], y1: p[1] };
  drawPalette();
  const c = $('palette'), box = c.parentElement;
  if (p && box) {
    const k = c.clientHeight / c.height, top = p[1] * T * PZ * k;
    if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - 30) box.scrollTop = Math.max(0, top - 40);
  }
}
function showPaletteBar() {
  const bar = $('palette-bar');
  if (!bar || !P) return;
  bar.textContent = '';
  bar.appendChild(select([{ value: 'category', text: 'By category' }, { value: 'list', text: 'List order' }], paletteView.by,
    v => { paletteView.by = v; drawPalette(); }));
  bar.appendChild(select([{ value: '', text: 'Every category' }].concat(categories()), paletteView.only,
    v => { paletteView.only = v; drawPalette(); }));
  const search = el('input', { type: 'search', placeholder: 'Search', value: paletteView.search, size: 8 });
  search.addEventListener('input', () => { paletteView.search = search.value; drawPalette(); });
  bar.appendChild(search);
}
function drawPalette() {
  const c = $('palette'), L = paletteLayout(), cols = L.cols, S = T * PZ;
  c.width = cols * S;
  c.height = L.rows * S;
  const p = c.getContext('2d');
  p.imageSmoothingEnabled = false;
  const atlasCols = P.tiles.columns;
  Object.keys(L.pos).forEach(k => {
    const i = +k, xy = L.pos[i];
    p.drawImage(tilesImage, (i % atlasCols) * T, Math.floor(i / atlasCols) * T, T, T, xy[0] * S, xy[1] * S, S, S);
  });
  L.headings.forEach(h => {
    p.fillStyle = '#3a332c';
    p.fillRect(0, h.y * S, c.width, S);
    p.fillStyle = '#e8c170';
    p.font = 'bold 18px system-ui, sans-serif';
    p.textBaseline = 'middle';
    p.fillText(h.text.toUpperCase(), 8, h.y * S + S / 2 + 1);
  });
  const corner = (i, col, right) => {
    const xy = L.pos[i];
    if (!xy) return;
    const x = xy[0] * S + (right ? S : 0), y = xy[1] * S;
    p.fillStyle = col; p.beginPath(); p.moveTo(x, y); p.lineTo(x + (right ? -9 : 9), y); p.lineTo(x, y + 9); p.fill();
  };
  const n = paletteCount();
  solid.forEach(i => { if (i < n) corner(i, '#ff3b30', false); });
  const animated = new Set(Object.keys(P.tiles.anims || {}).map(Number).filter(i => i < n));
  Object.values(P.tiles.autotiles || {}).forEach(a => animated.add(a.base));
  animated.forEach(i => corner(i, '#4fc3f7', true));
  const r = normRect(paletteChoice);
  p.strokeStyle = '#fff';
  p.lineWidth = 2;
  p.strokeRect(r.x * S + 1, r.y * S + 1, r.w * S - 2, r.h * S - 2);
  const chosen = chosenTiles(), idx = chosen[0], e = (P.catalog.tiles || [])[idx];
  $('tile-name').textContent = !chosen.length ? '' : chosen.length === 1 ? tileName(idx) + ' · ' + categoryOf(idx) + (solid.has(idx) ? ' (solid)' : '') +
    (e && e.autotile ? ' (autotile)' : '') + (e && e.row ? ' (row)' : '') + (e && e.locked ? ' (used by the game\'s code)' : '') : chosen.length + ' tiles';
  if (typeof showTileButtons === 'function') showTileButtons();
}
/**
 * Where the mouse is on a canvas, in the canvas's own pixels. Measured inside its border, and
 * across and down separately: a canvas shown smaller than its size (or with a border) would
 * otherwise drift from the mouse more and more further down.
 */
function canvasPoint(c, e) {
  const r = c.getBoundingClientRect();
  const w = c.clientWidth || r.width, h = c.clientHeight || r.height;
  return { x: (e.clientX - r.left - c.clientLeft) * c.width / w, y: (e.clientY - r.top - c.clientTop) * c.height / h };
}

function paletteCell(e) {
  const p = canvasPoint($('palette'), e);
  return { x: Math.floor(p.x / (T * PZ)), y: Math.floor(p.y / (T * PZ)) };
}
/** The tile numbers chosen in the palette, left to right, top to bottom. */
function chosenTiles() {
  const r = normRect(paletteChoice), out = [];
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) { const i = paletteTileAt(r.x + x, r.y + y); if (i >= 0) out.push(i); }
  return out;
}
let paletteDrag = false;
$('palette').addEventListener('mousedown', e => { const c = paletteCell(e); paletteChoice = { x0: c.x, y0: c.y, x1: c.x, y1: c.y }; paletteDrag = true; choosePalette(); });
$('palette').addEventListener('mousemove', e => { if (!paletteDrag) return; const c = paletteCell(e); paletteChoice.x1 = c.x; paletteChoice.y1 = c.y; choosePalette(); });
window.addEventListener('mouseup', () => { paletteDrag = false; });
function choosePalette() {
  const r = normRect(paletteChoice), tiles = [];
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) tiles.push(paletteTileAt(r.x + x, r.y + y));
  brush = { w: r.w, h: r.h, layers: { current: tiles } };
  if (tool !== 'brush' && tool !== 'rect' && tool !== 'fill') setTool('brush');
  drawPalette();
  requestDraw();
}

// ------------------------------------------------------------ the panels
function el(tag, attrs, kids) {
  const e = document.createElement(tag);
  Object.keys(attrs || {}).forEach(k => {
    if (k === 'text') e.textContent = attrs[k];
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]);
    else if (k === 'checked' || k === 'disabled' || k === 'value') e[k] = attrs[k];
    else e.setAttribute(k, attrs[k]);
  });
  (kids || []).forEach(k => e.appendChild(typeof k === 'string' ? document.createTextNode(k) : k));
  return e;
}
function row(label, input) { return el('label', { class: 'row' }, [el('span', { text: label }), input]); }
function select(options, value, onchange) {
  const s = el('select', { onchange: () => onchange(s.value) });
  options.forEach(o => { const v = typeof o === 'string' ? o : o.value; s.appendChild(el('option', { value: v, text: typeof o === 'string' ? o : o.text })); });
  s.value = value;
  return s;
}

function showTools() {
  const box = $('tools');
  box.textContent = '';
  TOOLS.forEach(t => box.appendChild(el('button', { class: t.key === tool ? 'on' : '', title: t.help + ' (' + t.k.toUpperCase() + ')', text: t.label, onclick: () => setTool(t.key) })));
  const lay = $('layers');
  lay.textContent = '';
  const LAYER_HELP = { ground: 'grass, sand, water, floors', details: 'flat things always under the player: flowers, cracks, path edges, mats',
    overhead: 'always over everyone: bridge decks, canopies, long overhangs' };
  LAYERS.forEach((n, i) => lay.appendChild(el('button', { class: n === layerName ? 'on' : '', title: 'Paint on ' + LAYER_NAMES[n] + ': ' + LAYER_HELP[n] + ' (' + (i + 1) + ')',
    text: LAYER_NAMES[n], onclick: () => setLayer(n) })));
  const m = map(), conds = condLayers(m);
  const opts = [{ value: '', text: conds.length ? 'Event layers…' : 'No event layers' }].concat(conds.map(l => ({ value: l.name, text: l.name + ' (' + prop(l, 'when') + ')' })));
  const sel = select(opts, isCond(layerName) ? layerName : '', v => { if (v) setLayer(v); });
  sel.title = 'Event layers: shown only in the rain, a season, at a tide or at night';
  if (isCond(layerName)) sel.classList.add('on');
  lay.appendChild(sel);
  lay.appendChild(el('button', { text: 'New…', title: 'A new event layer (rain puddles, a flooded path, a season\'s look)', onclick: newLayerDialog }));
  if (isCond(layerName)) lay.appendChild(el('button', { text: 'Layer…', title: 'Change or delete this layer', onclick: layerDialog }));
  const fl = $('flips');
  fl.textContent = '';
  fl.appendChild(el('button', { text: '↔', title: 'Flip the brush left-right (X)', onclick: () => transformBrush(FLIP_H) }));
  fl.appendChild(el('button', { text: '↕', title: 'Flip the brush up-down (Y)', onclick: () => transformBrush(FLIP_V) }));
  fl.appendChild(el('button', { text: '⟳', title: 'Turn the brush a quarter (Z)', onclick: () => transformBrush(TURN) }));
  showToggles();
  showPreviewBar();
  $('help').textContent = TOOLS.find(t => t.key === tool).help + ' Right-click: what\'s here. Space+drag or middle button: move around. Wheel: zoom. V: preview.';
}
function showToggles() {
  let box = $('toggles');
  if (!box) { box = el('span', { id: 'toggles', class: 'toggles' }); $('flips').after(box); }
  box.textContent = '';
  [['grid', 'Grid'], ['props', 'Props'], ['overhead', 'Overhead'], ['collision', 'Collision'], ['objects', 'Objects'], ['heights', 'Tide heights']].forEach(([k, label]) => {
    const c = el('input', { type: 'checkbox', checked: show[k], onchange: () => { show[k] = c.checked; requestDraw(); } });
    box.appendChild(el('label', {}, [c, label]));
  });
}
function showPreviewBar() {
  const box = $('preview-bar');
  box.textContent = '';
  box.classList.toggle('on', preview.on);
  const changed = () => { cachedView = null; requestDraw(); };
  const on = el('input', { type: 'checkbox', checked: preview.on, onchange: () => { preview.on = on.checked; showPreviewBar(); changed(); } });
  box.appendChild(el('label', { title: 'See the map as the game shows it (V)' }, [on, el('strong', { text: 'Preview' })]));
  box.appendChild(el('label', {}, ['Season ', select(P.seasons.map(s => ({ value: s, text: SEASON_NAMES[s] || s })), preview.season, v => { preview.season = v; changed(); })]));
  const rain = el('input', { type: 'checkbox', checked: preview.rain, onchange: () => { preview.rain = rain.checked; changed(); } });
  box.appendChild(el('label', {}, [rain, 'Rain']));
  const night = el('input', { type: 'checkbox', checked: preview.night, onchange: () => { preview.night = night.checked; changed(); } });
  box.appendChild(el('label', {}, [night, 'Night']));
  const tideText = el('span', { text: String(preview.tide) });
  const tide = el('input', { type: 'range', min: 0, max: P.tideLevels - 1, value: preview.tide, oninput: () => { preview.tide = +tide.value; tideText.textContent = tide.value; changed(); } });
  box.appendChild(el('label', { title: 'Tide level: 0 lowest, 4 highest' }, ['Tide ', tide, tideText]));
  const chapters = []; for (let n = 1; n <= P.chapters; n++) chapters.push({ value: String(n), text: String(n) });
  box.appendChild(el('label', { title: 'The chapter of the player\'s life: event layers and objects that are only there in some chapters' },
    ['Chapter ', select(chapters, String(preview.chapter), v => { preview.chapter = +v; changed(); })]));
  const anim = el('input', { type: 'checkbox', checked: preview.animate, onchange: () => { preview.animate = anim.checked; changed(); } });
  box.appendChild(el('label', {}, [anim, 'Animate']));
  if (!preview.on) box.appendChild(el('span', { class: 'muted', text: 'Tick Preview to see the season, rain, tide, chapter and animations as in the game.' }));
}
/** The chapter the preview shows: a map version (village@4) is never shown before its chapter. */
function previewChapter() { return Math.max(preview.chapter, versionOf(cur)); }
/** village@4 -> 4 (the chapter a map version starts in); village -> 1. */
function versionOf(k) { return k.indexOf('@') === -1 ? 1 : +k.split('@')[1]; }
function baseOf(k) { return k.split('@')[0]; }
function setTool(t) { tool = t; if (t !== 'select') selection = null; if (t !== 'objects') chosenObject = null; if (t !== 'props') chosenProp = null; showTools(); showInspector(); requestDraw(); }
function setLayer(n) { layerName = n; cachedView = null; showTools(); requestDraw(); }

function showMaps() {
  const ul = $('maps');
  ul.textContent = '';
  // Each map, then its versions for later chapters (village@4) just under it
  const keys = Object.keys(P.maps);
  keys.filter(k => k.indexOf('@') === -1).sort((a, b) => (mapId(P.maps[a]) || 0) - (mapId(P.maps[b]) || 0)).forEach(k => {
    const m = P.maps[k], kind = rooms(m).length ? 'rooms' : isOutdoor(m) ? 'outside' : 'inside';
    ul.appendChild(el('li', { class: k === cur ? 'on' : '', onclick: () => openMap(k) },
      [el('span', { text: k }), el('small', { text: '#' + mapId(m) + ' · ' + m.width + '×' + m.height + ' · ' + kind })]));
    keys.filter(v => baseOf(v) === k && v !== k).sort((a, b) => versionOf(a) - versionOf(b)).forEach(v => {
      const vm = P.maps[v];
      ul.appendChild(el('li', { class: 'version' + (v === cur ? ' on' : ''), onclick: () => openMap(v), title: k + ' from chapter ' + versionOf(v) + ' on' },
        [el('span', { text: '↳ chapter ' + versionOf(v) + '+' }), el('small', { text: vm.width + '×' + vm.height })]));
    });
  });
  // A version whose map is gone (shown so it can be fixed)
  keys.filter(v => v.indexOf('@') !== -1 && !P.maps[baseOf(v)]).forEach(v =>
    ul.appendChild(el('li', { class: v === cur ? 'on' : '', onclick: () => openMap(v) }, [el('span', { text: v }), el('small', { text: 'no ' + baseOf(v) })])));
}
function openMap(k) {
  cur = k;
  chosenObject = null;
  selection = null;
  cachedView = null;
  if (isCond(layerName) && !layer(map(), layerName)) layerName = 'ground';
  picked = { x: 0, y: 0 };
  const sp = objects(map()).find(o => objType(o) === 'spawn');
  if (sp) picked = { x: Math.floor(sp.x / T), y: Math.floor(sp.y / T) };
  centreOn(picked.x, picked.y);
  refreshAll();
}
function centreOn(x, y) {
  const r = canvas.getBoundingClientRect(), s = T * view.zoom;
  view.ox = Math.round(r.width / 2 - (x + 0.5) * s);
  view.oy = Math.round(r.height / 2 - (y + 0.5) * s);
}

function showMapSettings() {
  const box = $('map-settings'), m = map();
  box.textContent = '';
  const isVersion = cur.indexOf('@') !== -1;
  if (isVersion) {
    // A version of a map for later chapters: the game uses it instead from its chapter on
    box.appendChild(row('Name', el('strong', { text: cur })));
    box.appendChild(el('p', { class: 'hint', text: 'This is ' + baseOf(cur) + ' from chapter ' + versionOf(cur) + ' on: the game uses it instead of ' + baseOf(cur) +
      ' then. Warps still lead to ' + baseOf(cur) + ', so keep the spawns they arrive at. Its id, outdoors and tide come from ' + baseOf(cur) + '. For a few changed squares, an event layer (Shown when chapter:' + versionOf(cur) + '+) is easier.' }));
  }
  const id = el('input', { type: 'number', min: 0, max: P.maxId, value: mapId(m) });
  onEdit(id, () => { setProp(m, 'id', parseInt(id.value, 10), 'int'); showMaps(); });
  const outdoor = el('input', { type: 'checkbox', checked: isOutdoor(m) });
  outdoor.addEventListener('change', () => { begin(); setProp(m, 'outdoor', outdoor.checked, 'bool'); showMaps(); });
  if (!isVersion) {
    box.appendChild(row('Name', el('strong', { text: cur })));
    box.appendChild(row('Id', id));
    box.appendChild(el('p', { class: 'hint', text: 'Saves use the id: never change it once learners play, and never reuse one.' }));
    box.appendChild(el('label', { class: 'row' }, [outdoor, 'Outdoors (rain, night)']));
  }
  // Size
  const w = el('input', { type: 'number', min: 1, max: P.maxSize, value: m.width });
  const h = el('input', { type: 'number', min: 1, max: P.maxSize, value: m.height });
  let ax = 0, ay = 0;
  const anchor = el('span', { class: 'anchor', title: 'Which side stays put' });
  function drawAnchor() {
    anchor.textContent = '';
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
      anchor.appendChild(el('button', { type: 'button', class: x === ax && y === ay ? 'on' : '', text: x === ax && y === ay ? '●' : '', onclick: () => { ax = x; ay = y; drawAnchor(); } }));
    }
  }
  drawAnchor();
  box.appendChild(row('Size', el('span', {}, [w, ' × ', h])));
  box.appendChild(row('Keep', anchor));
  box.appendChild(el('p', {}, [el('button', { text: 'Change the size', onclick: () => {
    const nw = Math.max(1, Math.min(P.maxSize, parseInt(w.value, 10) || m.width));
    const nh = Math.max(1, Math.min(P.maxSize, parseInt(h.value, 10) || m.height));
    if (nw === m.width && nh === m.height) return;
    if ((nw < m.width || nh < m.height) && !confirm('Squares outside the new size will be lost. Change the size?')) return;
    begin();
    resizeMap(m, nw, nh, ax, ay);
    refreshAll();
  } })]));
  // The tide here
  box.appendChild(el('h2', { text: 'Tide' }));
  const tideStyles = ['none'].concat(Object.keys((P.tiles.tide || {}).looks || {}));
  box.appendChild(row('Sea', select(tideStyles, prop(m, 'tideStyle', '') || 'none', v => {
    begin(); setProp(m, 'tideStyle', v === 'none' ? '' : v); cachedView = null; showMapSettings(); requestDraw();
  })));
  if (FarmSim.MapView.hasTide(m)) {
    const delay = el('input', { type: 'number', min: 0, max: 600, step: 10, value: prop(m, 'tideDelay', 0) });
    onEdit(delay, () => { setProp(m, 'tideDelay', Math.max(0, parseInt(delay.value, 10) || 0), 'int'); });
    const size = el('input', { type: 'number', min: 0, max: 150, step: 10, value: Math.round(prop(m, 'tideSize', 1) * 100) });
    onEdit(size, () => { const v = parseInt(size.value, 10); setProp(m, 'tideSize', Math.max(0, isNaN(v) ? 1 : v / 100), 'float'); cachedView = null; requestDraw(); });
    const step = el('input', { type: 'number', min: 1, max: 4, value: prop(m, 'tideStep', 1) });
    onEdit(step, () => { setProp(m, 'tideStep', Math.max(1, Math.min(4, parseInt(step.value, 10) || 1)), 'int'); cachedView = null; requestDraw(); });
    box.appendChild(row('Shore', select([{ value: 'waves', text: 'Waves (a beach)' }, { value: 'foam', text: 'Calm, foam at the edge' }], prop(m, 'tideShore', '') || 'waves', v => {
      begin(); setProp(m, 'tideShore', v === 'waves' ? '' : v); cachedView = null; requestDraw();
    })));
    box.appendChild(row('Floods', el('span', {}, [step, ' squares a level'])));
    box.appendChild(row('Later by', el('span', {}, [delay, ' minutes'])));
    box.appendChild(row('Size', el('span', {}, [size, ' % (0: still water, no tide)'])));
    box.appendChild(el('p', { class: 'hint', text: 'Paint the sea as it is at the lowest tide: the sand next to it floods as the tide rises (Floods: how many squares further each level, 4 levels), and the shore is drawn by how far a square is from the water: 4 squares of wet sand that the waves wash up, 1 of shallows, then wading, swimming and the open sea, 3 squares each. A calm shore (an island, a river) has no waves: foam at the water\'s edge, 1 square of wet sand, then 2 squares of each depth, and the land the tide covers is only as deep as the tide over it (shallows, then wading). Mud: a mangrove shore (paint the land mud), no foam; mud stays wet a while after the tide. Change the shape and it all follows. Blue: open coasts; green: lagoons; mud: mangroves. Later by / Size: than the open coast (0 minutes and 100 % on a beach; up a creek, later and smaller). A sandbar (object) is water you can wade across at low tide.' }));
  }
  // What its water is (FarmSim.Water)
  box.appendChild(el('h2', { text: 'Water' }));
  const onRiver = prop(m, 'riverStart', null) !== null;
  box.appendChild(row('Water', select([{ value: '', text: FarmSim.MapView.hasTide(m) ? 'Salt (it has a tide)' : 'Fresh' }, { value: 'salt', text: 'Salt' }, { value: 'fresh', text: 'Fresh' }, { value: 'river', text: 'On the river' }],
    onRiver ? 'river' : prop(m, 'water', ''), v => {
      begin();
      setProp(m, 'water', v === 'river' ? '' : v);
      setProp(m, 'riverStart', v === 'river' ? (onRiver ? prop(m, 'riverStart', 0) : 0) : undefined, 'int');
      showMapSettings(); requestDraw();
    })));
  if (onRiver) {
    const start = el('input', { type: 'number', min: 0, max: 999, value: prop(m, 'riverStart', 0) });
    onEdit(start, () => { setProp(m, 'riverStart', Math.max(0, parseInt(start.value, 10) || 0), 'int'); requestDraw(); });
    box.appendChild(row('Top row is', el('span', {}, [start, ' squares down the river'])));
  }
  box.appendChild(el('p', { class: 'hint', text: 'The river runs from fresh (at the waterfall) to brackish to salt (the sea), north to south: each map of it says how far down the river its top row is. Where it turns brackish and salt moves with the season (furthest up at the end of the dry season) and a little with the tide. Preview shows the water: fresh pale blue, brackish muddy yellow, salt deep blue.' }));
  box.appendChild(el('p', {}, [
    el('button', { text: 'Version for a later chapter…', title: 'A copy of this map that the game uses from a later chapter on, when its whole layout changes', onclick: newVersionDialog }),
    ' ',
    el('button', { text: 'Add an interior…', title: 'A room for the building whose door is the chosen square', onclick: addInteriorDialog }),
    ' ',
    el('button', { text: 'Rename…', disabled: cur === 'farm' || cur === 'house' || isVersion, title: cur === 'farm' || cur === 'house' ? "The game's code uses this name" : isVersion ? 'Rename ' + baseOf(cur) + ' instead' : '', onclick: renameMap }),
    ' ',
    el('button', { class: 'danger', text: 'Delete…', disabled: (cur === 'farm' || cur === 'house'), onclick: deleteMap })
  ]));
}

function showInspector() {
  const box = $('inspector');
  box.textContent = '';
  const m = map();
  if (tool === 'objects' && chosenObject && objects(m).includes(chosenObject)) return objectInspector(box, m, chosenObject);
  if (tool === 'objects') {
    box.appendChild(el('h2', { text: 'Objects' }));
    box.appendChild(row('Add', select(P.objectTypes.slice(), newObjectType, v => { newObjectType = v; })));
    box.appendChild(el('p', { class: 'hint', text: 'Click to add this kind of object (in half squares); click one to choose it and drag to move it (its corner: to stretch it). Shift+click: add one on top of another. Alt+click: remove one. spawn: where the player arrives (stretch it to match a wide warp: players arrive at the matching square). warp: walking into it goes to another map. room: one room of an interiors map. anim: an animated object (fish, washing on a line...).' }));
    return;
  }
  if (tool === 'props') return propsInspector(box);
  if (tool === 'select' && selection) {
    box.appendChild(el('h2', { text: 'Selection ' + selection.w + ' × ' + selection.h }));
    box.appendChild(el('p', {}, [
      el('button', { text: 'Copy', onclick: copySelection }), ' ',
      el('button', { text: 'Make a prop…', title: 'A prop from the Details and Overhead tiles here (a hut, a tree), to place as one thing', onclick: propFromSelection }), ' ',
      el('button', { text: 'Clear this layer', onclick: () => clearSelection(false) })
    ]));
    return;
  }
  if (tool === 'collision') {
    box.appendChild(el('h2', { text: 'Collision' }));
    box.appendChild(el('p', { class: 'hint', text: 'Red squares block the player. Squares you block or open by hand show a cross or a circle; Alt+click puts a square back to what its tiles say. To make a kind of tile solid everywhere, choose it below and press Solid / walkable.' }));
  }
  if (tool === 'edges') {
    box.appendChild(el('h2', { text: 'Edges' }));
    box.appendChild(el('p', { class: 'hint', text: 'Thin walls between two squares the player can both stand on: the top of a cliff and the ground below it, a fence line, a low wall. Red: never crossed. Orange: one-way, crossed only the way its arrow points (a ledge to jump down). Click near a square\'s side for a wall; Shift+click for a one-way edge leaving that square; Alt+click to remove. Squares that are solid don\'t need edges.' }));
  }
  if (tool === 'tide') {
    box.appendChild(el('h2', { text: 'Tide heights' }));
    const b = el('div', { class: 'buttons' });
    for (let i = 1; i <= 5; i++) b.appendChild(el('button', { class: i === tideBrush ? 'on' : '', text: String(i), onclick: () => { tideBrush = i; showInspector(); } }));
    box.appendChild(b);
    box.appendChild(el('p', { class: 'hint', text: 'Faded: the height from the map\'s shape. Painted: your own. Height 1: always sea. 2: sea from tide level 1. 3: from level 2 (the middle). 4: from level 3. 5: only at the highest tide. Alt+click: back to the height from the shape. Use the preview\'s Tide slider to check each level.' }));
  }
}

/**
 * An edit box that changes the maps as you type: one undo step each time you start typing in it.
 * keys: the maps the change can touch (default: the one on screen).
 */
function onEdit(input, apply, keys) {
  let begun = false;
  input.addEventListener('input', () => { if (!begun) { begin(keys); begun = true; } apply(); });
  input.addEventListener('blur', () => { begun = false; });
}

function objectInspector(box, m, o) {
  const t = objType(o);
  box.appendChild(el('h2', { text: 'Object' }));
  const name = el('input', { value: o.name || '' });
  // Saved as you type (an edit box can vanish before it would report a change: clicking the map
  // redraws this panel). Renaming a spawn also renames it in the warps that lead to it.
  let was = o.name || '';
  onEdit(name, () => {
    const now = name.value.trim();
    if (t === 'spawn' && was && now !== was) {
      Object.keys(P.maps).forEach(k => objects(P.maps[k]).forEach(w => {
        if (objType(w) === 'warp' && prop(w, 'target') === baseOf(cur) && prop(w, 'spawn') === was) setProp(w, 'spawn', now);
      }));
    }
    o.name = now;
    was = now;
    requestDraw();
  }, Object.keys(P.maps));
  box.appendChild(row('Name', name));
  box.appendChild(row('Kind', select(P.objectTypes.slice(), t, v => { begin(); o.type = v; showInspector(); requestDraw(); })));
  ['x', 'y', 'width', 'height'].forEach(k => {
    if ((k === 'width' || k === 'height') && !RESIZABLE[t]) return;
    // In squares, to the half square (4.5: halfway between squares 4 and 5)
    const size = k === 'width' || k === 'height';
    const i = el('input', { type: 'number', step: 0.5, value: Math.round(o[k] / (T / 2)) / 2, min: size ? 0.5 : 0 });
    onEdit(i, () => { o[k] = Math.max(size ? 0.5 : 0, Math.round((parseFloat(i.value) || 0) * 2) / 2) * T; requestDraw(); });
    box.appendChild(row({ x: 'Across', y: 'Down', width: 'Width', height: 'Height' }[k], i));
  });
  // Only there in some chapters of the player's life (a villager who arrives later, a new door)
  const chs = el('input', { value: prop(o, 'chapter', ''), placeholder: 'every chapter' });
  onEdit(chs, () => { setProp(o, 'chapter', chs.value.trim().replace(/\s+/g, '')); requestDraw(); });
  box.appendChild(row('Chapters', chs));
  box.appendChild(el('p', { class: 'hint', text: '3+ from chapter 3 on · 1-2 only chapters 1 and 2 · 2,4 · empty: every chapter. Preview a chapter to see who and what is there.' }));
  if (t === 'warp') {
    const target = prop(o, 'target', '');
    box.appendChild(row('Goes to', select(Object.keys(P.maps).filter(k => k.indexOf('@') === -1).sort(), target, v => { begin(); setProp(o, 'target', v); setProp(o, 'spawn', ''); showInspector(); requestDraw(); })));
    const spawns = P.maps[target] ? objects(P.maps[target]).filter(s => objType(s) === 'spawn').map(s => s.name) : [];
    box.appendChild(row('Arrive at', select([{ value: '', text: '(choose)' }].concat(spawns), prop(o, 'spawn', ''), v => { begin(); setProp(o, 'spawn', v); requestDraw(); })));
    box.appendChild(row('Taken', select([{ value: 'any', text: 'as soon as it\'s touched' }, { value: 'up', text: 'walking up' },
      { value: 'down', text: 'walking down' }, { value: 'left', text: 'walking left' }, { value: 'right', text: 'walking right' }],
      prop(o, 'direction', 'any'), v => { begin(); setProp(o, 'direction', v === 'any' ? '' : v); requestDraw(); })));
    box.appendChild(el('p', {}, [el('button', { text: 'Add the way back', title: 'A spawn here, and a warp back to it next to where this warp arrives', onclick: () => addWayBack(o) }),
      ' ', el('button', { text: 'Go there', onclick: () => { const tm = P.maps[target]; if (!tm) return; const sp = objects(tm).find(s => objType(s) === 'spawn' && s.name === prop(o, 'spawn')); openMap(target); if (sp) { picked = { x: sp.x / T, y: sp.y / T }; centreOn(picked.x, picked.y); requestDraw(); } } })]));
  }
  if (t === 'spawn' || t === 'npc') box.appendChild(row('Facing', select(FACINGS, prop(o, 'facing', 'down'), v => { begin(); setProp(o, 'facing', v); requestDraw(); })));
  if (t === 'critter') box.appendChild(row('Animal', select(CRITTERS, prop(o, 'kind', 'hen'), v => { begin(); setProp(o, 'kind', v); })));
  if (t === 'anim') {
    box.appendChild(row('Shows', select(Object.keys(P.tiles.objects || {}), prop(o, 'sprite', ''), v => { begin(); setProp(o, 'sprite', v); requestDraw(); })));
    box.appendChild(el('p', { class: 'hint', text: 'It stands on the bottom middle of the box. Add more animated objects in the right-hand panel.' }));
  }
  if (t === 'sandbar') {
    box.appendChild(row('Under from', select([{ value: '1', text: 'tide level 1' }, { value: '2', text: 'tide level 2 (mid tide)' }, { value: '3', text: 'tide level 3' }, { value: '4', text: 'tide level 4 (high tide)' }],
      String(prop(o, 'covered', 2)), v => { begin(); setProp(o, 'covered', +v, 'int'); cachedView = null; requestDraw(); })));
    box.appendChild(el('p', { class: 'hint', text: 'Everything in the box is water: wading deep below this level, swimming deep for the next two levels, then the open sea (never deeper than its distance from the shore). Run it to the edge of the map where a warp leads on, and put a sandbar on the other map too.' }));
  }
  if (t === 'farmland') {
    // The farm's fields: each one numbered (it's saved square by square), new ones for later
    // chapters (its Chapters, or on a version of the farm), and chapters it rests in (fallow)
    const num = el('input', { type: 'number', min: 0, max: 7, value: prop(o, 'field', 0) });
    onEdit(num, () => { setProp(o, 'field', Math.max(0, Math.min(7, parseInt(num.value, 10) || 0)), 'int'); requestDraw(); }, farmMaps());
    box.appendChild(row('Field', num));
    const fallow = el('input', { value: prop(o, 'fallow', ''), placeholder: 'never' });
    onEdit(fallow, () => { setProp(o, 'fallow', fallow.value.trim().replace(/\s+/g, '')); requestDraw(); });
    box.appendChild(row('Fallow in', fallow));
    box.appendChild(el('p', { class: 'hint', text: 'Fields are numbered 0, 1, 2... (0 is the first). A field keeps its number, size and place on every version of the farm. For a new field in a later chapter, set its Chapters (4+). Fallow in: the chapters it rests in, when nothing can be planted (5-6). Paint how it looks then with an event layer (chapter:5-6).' }));
  }
  if (t === 'sign') {
    const text = el('input', { value: prop(o, 'text', '') });
    onEdit(text, () => { setProp(o, 'text', text.value.trim()); });
    box.appendChild(row('Words', text));
    box.appendChild(el('p', { class: 'hint', text: 'The key of the sign\'s words in src/data/strings.js, like sign_field.' }));
  }
  if (t === 'npc') {
    const npc = el('input', { value: prop(o, 'npc', '') });
    onEdit(npc, () => { setProp(o, 'npc', npc.value.trim()); });
    box.appendChild(row('Villager', npc));
  }
  box.appendChild(el('p', {}, [el('button', { class: 'danger', text: 'Delete', onclick: deleteObject })]));
}
function deleteObject() {
  const m = map();
  if (!chosenObject) return;
  begin();
  ensureLayer(m, 'objects').objects = objects(m).filter(o => o !== chosenObject);
  chosenObject = null;
  showInspector();
  requestDraw();
}

/**
 * A spawn next to this warp, and a warp next to where it arrives that leads back to it. Wide
 * warps get spawns just as wide, so players leaving side by side arrive side by side: the
 * spawn this warp arrives at is widened to match too, where there's room.
 */
function addWayBack(w) {
  const tKey = prop(w, 'target'), tm = P.maps[tKey], m = map();
  const sp = tm && objects(tm).find(s => objType(s) === 'spawn' && s.name === prop(w, 'spawn'));
  if (!sp) { alert('Choose where the warp arrives first.'); return; }
  begin([cur, tKey]);
  // In squares, keeping half squares (a door warp at 4.5 gets a spawn at 4.5)
  const box = o => ({ x: o.x / T, y: o.y / T, w: Math.max(1, Math.round(o.width / T)), h: Math.max(1, Math.round(o.height / T)) });
  // A place a spawn can go: the square under its middle is walkable, and not under another object
  // (rooms and farmland don't count)
  const free = (mm, x, y) => inMap(mm, Math.floor(x + 0.5), Math.floor(y + 0.5)) && !blockedAt(mm, Math.floor(x + 0.5), Math.floor(y + 0.5)) &&
    !objects(mm).some(o => !['room', 'farmland'].includes(objType(o)) && x * T + 8 >= o.x && x * T + 8 < o.x + (o.width || T) && y * T + 8 >= o.y && y * T + 8 < o.y + (o.height || T));
  const allFree = (mm, r) => { for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (!free(mm, x, y)) return false; return true; };

  // Here: a spawn as wide as the warp, along its long side (below or right of it first)
  const W = box(w);
  const below = { x: W.x, y: W.y + W.h, w: W.w, h: 1, facing: 'down' }, above = { x: W.x, y: W.y - 1, w: W.w, h: 1, facing: 'up' };
  const right = { x: W.x + W.w, y: W.y, w: 1, h: W.h, facing: 'right' }, left = { x: W.x - 1, y: W.y, w: 1, h: W.h, facing: 'left' };
  const sides = W.w >= W.h ? [below, above, right, left] : [right, left, below, above];
  const side = sides.find(r => allFree(m, r)) || sides.find(r => free(m, r.x, r.y)) || sides[0];
  const backName = uniqueName(m, 'spawn', 'from_' + tKey);
  newObject(m, 'spawn', backName, side.x, side.y, side.w, side.h, { facing: side.facing });

  // There: widen a one-square spawn to the warp's width, across the way the player faces
  const across = W.w >= W.h ? W.w : W.h, facing = prop(sp, 'facing', 'down'), sideways = facing === 'down' || facing === 'up';
  let S = box(sp);
  if (across > 1 && Math.max(S.w, S.h) === 1) {
    const start = -Math.floor((across - 1) / 2);
    const wide = sideways ? { x: S.x + start, y: S.y, w: across, h: 1 } : { x: S.x, y: S.y + start, w: 1, h: across };
    const others = objects(tm).filter(o => o !== sp);
    const ok = (() => { for (let y = wide.y; y < wide.y + wide.h; y++) for (let x = wide.x; x < wide.x + wide.w; x++) {
      const tx = Math.floor(x + 0.5), ty = Math.floor(y + 0.5);
      if (!inMap(tm, tx, ty) || blockedAt(tm, tx, ty) || others.some(o => !['room', 'farmland'].includes(objType(o)) && x * T + 8 >= o.x && x * T + 8 < o.x + (o.width || T) && y * T + 8 >= o.y && y * T + 8 < o.y + (o.height || T))) return false;
    } return true; })();
    if (ok) { sp.x = wide.x * T; sp.y = wide.y * T; sp.width = wide.w * T; sp.height = wide.h * T; S = wide; }
  }
  // ...and a warp just as wide one square behind it
  const behind = { down: { x: S.x, y: S.y - 1, w: S.w, h: 1 }, up: { x: S.x, y: S.y + S.h, w: S.w, h: 1 },
                   left: { x: S.x + S.w, y: S.y, w: 1, h: S.h }, right: { x: S.x - 1, y: S.y, w: 1, h: S.h } }[facing] || { x: S.x, y: S.y - 1, w: S.w, h: 1 };
  // ...taken walking back the way the player came (away from where they face on arriving)
  const backDir = { down: 'up', up: 'down', left: 'right', right: 'left' }[facing] || 'up';
  const back = newObject(tm, 'warp', uniqueName(tm, 'warp', 'to_' + baseOf(cur)), behind.x, behind.y, behind.w, behind.h, { target: baseOf(cur), spawn: backName, direction: backDir });
  openMap(tKey);
  tool = 'objects';
  chosenObject = back;
  picked = { x: Math.floor(behind.x), y: Math.floor(behind.y) };
  showTools();
  showInspector();
  status('Added the way back. Move the warp if it isn\'t where you want it.');
}

// ------------------------------------------------------------ event layers (shown only sometimes)
const WHEN_HELP = 'rain · dry · night · day · season:harmattan (or several: season:harmattan,warm) · tide:0 or tide:0-1 (levels 0-4) · chapter:3, chapter:3+ or chapter:2-4 (the chapter of the player\'s life). Join with & for "and": rain&night, chapter:3+&night.';
function newLayerDialog() {
  const m = map();
  const name = el('input', { value: '', placeholder: 'like puddles' });
  const when = el('input', { value: 'rain' });
  const target = select(LAYERS.map(n => ({ value: n, text: LAYER_NAMES[n] })), 'ground', () => {});
  dialog('A new event layer', [row('Name', name), row('Draws on', target), row('Shown when', when),
    el('p', { class: 'hint', text: WHEN_HELP }),
    el('p', { class: 'hint', text: 'Its tiles replace the tiles of the layer it draws on while it\'s shown. The game\'s tiles for every season change by themselves (Seasons, right); use a layer for a few painted squares.' })], () => {
    const n = name.value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!n || LAYERS.indexOf(n) !== -1 || ['tide', 'collision', 'edges', 'objects'].indexOf(n) !== -1 || layer(m, n)) { alert('Choose another name.'); return; }
    begin();
    const l = { name: n, type: 'tilelayer', data: new Array(m.width * m.height).fill(0), properties: [] };
    setProp(l, 'when', when.value.trim() || 'rain');
    setProp(l, 'target', target.value);
    m.layers.push(l);
    setLayer(n);
  });
}
function layerDialog() {
  const m = map(), l = layer(m, layerName);
  if (!l) return;
  const when = el('input', { value: prop(l, 'when', '') });
  const target = select(LAYERS.map(n => ({ value: n, text: LAYER_NAMES[n] })), prop(l, 'target', 'ground'), () => {});
  const del = el('input', { type: 'checkbox' });
  dialog('The event layer ' + l.name, [row('Draws on', target), row('Shown when', when), el('p', { class: 'hint', text: WHEN_HELP }),
    el('label', { class: 'row' }, [del, 'Delete this layer'])], () => {
    begin();
    if (del.checked) { m.layers = m.layers.filter(x => x !== l); setLayer('ground'); return; }
    setProp(l, 'when', when.value.trim() || 'rain');
    setProp(l, 'target', target.value);
    showTools();
    cachedView = null;
    requestDraw();
  });
}

// ------------------------------------------------------------ maps: new, rename, delete, interiors
function dialog(title, fields, ok) {
  const d = $('dialog'), f = $('dialog-form');
  f.textContent = '';
  f.appendChild(el('h2', { text: title }));
  fields.forEach(x => f.appendChild(x));
  const okb = el('button', { class: 'primary', value: 'ok', text: 'OK' }), cancel = el('button', { value: 'cancel', text: 'Cancel' });
  f.appendChild(el('p', {}, [okb, ' ', cancel]));
  d.onclose = () => { if (d.returnValue === 'ok') ok(); };
  d.returnValue = '';
  d.showModal();
}
function validKey(k) { return /^[a-z][a-z0-9_]{0,31}$/.test(k); }

function newMapDialog() {
  const key = el('input', { value: '', placeholder: 'like beach' });
  const kind = select([{ value: 'outside', text: 'Outside' }, { value: 'rooms', text: 'Interiors (rooms of buildings)' }], 'outside', () => {});
  const w = el('input', { type: 'number', value: 40, min: 1, max: P.maxSize }), h = el('input', { type: 'number', value: 30, min: 1, max: P.maxSize });
  dialog('New map', [row('Name', key), row('Kind', kind), row('Size', el('span', {}, [w, ' × ', h])),
    el('p', { class: 'hint', text: 'Lowercase letters, digits and _. For a building\'s rooms, use Add an interior on the outside map instead.' })], () => {
    const k = key.value.trim();
    if (!validKey(k) || P.maps[k]) { alert(P.maps[k] ? 'There is already a map called ' + k + '.' : 'Use lowercase letters, digits and _, starting with a letter.'); return; }
    if (freeId() === null) { alert('There are already ' + (P.maxId + 1) + ' maps, the most the save can tell apart.'); return; }
    begin([k]);
    P.maps[k] = blankMap(Math.min(P.maxSize, +w.value || 40), Math.min(P.maxSize, +h.value || 30), kind.value === 'outside', kind.value === 'outside' ? 'grass' : 'void');
    deleted = deleted.filter(x => x !== k);
    openMap(k);
  });
}

function renameMap() {
  const key = el('input', { value: cur });
  dialog('Rename ' + cur, [row('New name', key), el('p', { class: 'hint', text: 'Warps that lead here, and its versions for later chapters, are changed too.' })], () => {
    const k = key.value.trim();
    if (k === cur) return;
    if (!validKey(k) || P.maps[k]) { alert(P.maps[k] ? 'There is already a map called ' + k + '.' : 'Use lowercase letters, digits and _, starting with a letter.'); return; }
    const versions = Object.keys(P.maps).filter(v => v.indexOf('@') !== -1 && baseOf(v) === cur);
    begin(Object.keys(P.maps).concat([k], versions.map(v => k + '@' + versionOf(v))));
    P.maps[k] = P.maps[cur];
    delete P.maps[cur];
    deleted.push(cur);
    // Its versions for later chapters are renamed too (village@4 -> market@4)
    versions.forEach(v => { P.maps[k + '@' + versionOf(v)] = P.maps[v]; delete P.maps[v]; deleted.push(v); });
    Object.values(P.maps).forEach(m => objects(m).forEach(o => { if (objType(o) === 'warp' && prop(o, 'target') === cur) setProp(o, 'target', k); }));
    cur = k;
    refreshAll();
  });
}

function deleteMap() {
  if (cur.indexOf('@') !== -1) {
    // Only this version: from its chapter on, the game goes back to the map before it
    if (!confirm('Delete ' + cur + '? From chapter ' + versionOf(cur) + ' on the game uses ' + baseOf(cur) + ' (or its earlier version) again. (Undo can bring it back until you close the map maker.)')) return;
    begin([cur]);
    const back = baseOf(cur);
    delete P.maps[cur];
    deleted.push(cur);
    openMap(P.maps[back] ? back : Object.keys(P.maps)[0]);
    return;
  }
  const versions = Object.keys(P.maps).filter(v => v.indexOf('@') !== -1 && baseOf(v) === cur);
  const leading = Object.keys(P.maps).filter(k => k !== cur && objects(P.maps[k]).some(o => objType(o) === 'warp' && prop(o, 'target') === cur));
  if (!confirm('Delete the map ' + cur + (versions.length ? ' and its versions for later chapters (' + versions.join(', ') + ')' : '') + '?' +
    (leading.length ? ' Warps on ' + leading.join(', ') + ' lead here and will need changing.' : '') + ' (Undo can bring it back until you close the map maker.)')) return;
  begin([cur].concat(versions));
  [cur].concat(versions).forEach(k => { delete P.maps[k]; deleted.push(k); });
  openMap(Object.keys(P.maps)[0]);
}

/**
 * A version of this map for a later chapter: a copy the game uses instead from that chapter on
 * (village@4), for when the whole layout changes (a road through it, the market moved). Warps
 * still lead to the map's own name; the version must keep the spawns they arrive at.
 */
function newVersionDialog() {
  const base = baseOf(cur), have = Object.keys(P.maps).filter(v => baseOf(v) === base).map(versionOf);
  const choices = [];
  for (let n = 2; n <= P.chapters; n++) if (have.indexOf(n) === -1) choices.push({ value: String(n), text: 'Chapter ' + n + ' on' });
  if (!choices.length) { alert(base + ' already has a version for every chapter.'); return; }
  const from = cur;
  const when = select(choices, choices.find(c => +c.value > versionOf(cur)) ? choices.find(c => +c.value > versionOf(cur)).value : choices[0].value, () => {});
  dialog('A version of ' + base + ' for a later chapter', [row('Used from', when),
    el('p', { class: 'hint', text: 'It starts as a copy of ' + from + '. Change what\'s different by then; keep the spawns that warps arrive at. ' +
      'For a few changed squares or a new building, an event layer (Shown when chapter:3+) or an object\'s Chapters is easier, and stays in step with the rest of the map.' })], () => {
    const k = base + '@' + when.value;
    begin([k]);
    const copy = JSON.parse(JSON.stringify(P.maps[from]));
    copy.properties = (copy.properties || []).filter(p => ['id', 'outdoor', 'tideDelay', 'tideSize', 'tideStyle', 'tideStep', 'tideShore', 'tideBand', 'water', 'riverStart'].indexOf(p.name) === -1);
    P.maps[k] = copy;
    openMap(k);
    status('Made ' + k + ': ' + base + ' from chapter ' + when.value + ' on.');
  });
}

function addInteriorDialog() {
  const m = map(), door = { x: picked.x, y: picked.y };
  if (rooms(m).length) { alert('This is an interiors map. Go to the outside map, click the building\'s door square, then Add an interior.'); return; }
  const existing = Object.keys(P.maps).filter(k => k !== cur && rooms(P.maps[k]).length);
  const linked = existing.find(k => objects(m).some(o => objType(o) === 'warp' && prop(o, 'target') === k));
  const newKey = baseOf(cur) + '_inside';
  const target = select(existing.map(k => ({ value: k, text: k })).concat(P.maps[newKey] ? [] : [{ value: '+' + newKey, text: 'A new map: ' + newKey }]),
    linked || (existing.length && !P.maps[newKey] ? '+' + newKey : existing[0] || '+' + newKey), () => {});
  const name = el('input', { value: 'house' });
  const w = el('input', { type: 'number', value: 10, min: 5, max: 60 }), h = el('input', { type: 'number', value: 8, min: 5, max: 60 });
  dialog('Add an interior', [
    el('p', { text: 'The door is the chosen square on ' + cur + ': ' + door.x + ', ' + door.y + '. (Click the door square first.)' }),
    row('Put it in', target), row('Room name', name), row('Size', el('span', {}, [w, ' × ', h])),
    el('p', { class: 'hint', text: 'Size includes the walls. The room gets a floor, walls and a doorway, linked both ways to the door. Paint it after.' })
  ], () => {
    const room = name.value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'room';
    let key = target.value;
    const isNew = key.charAt(0) === '+';
    if (isNew) key = key.slice(1);
    if (isNew && freeId() === null) { alert('There are already ' + (P.maxId + 1) + ' maps.'); return; }
    begin([cur, key]);
    if (isNew) P.maps[key] = blankMap(1, 1, false, 'void');
    addInterior(cur, door, key, room, Math.max(5, +w.value || 10), Math.max(5, +h.value || 8));
  });
}

/** Builds a room in the interiors map `key`, linked both ways to the door square on `outsideKey`. */
function addInterior(outsideKey, door, key, room, rw, rh) {
  const im = P.maps[key], out = P.maps[outsideKey];
  const existing = rooms(im);
  const rx = existing.length ? Math.max(...existing.map(o => (o.x + o.width) / T)) + 2 : 1, ry = 1;
  resizeMap(im, Math.max(im.width, rx + rw + 1), Math.max(im.height, ry + rh + 1), 0, 0);
  const g = n => tileIdx(n) + 1;
  const ground = ensureLayer(im, 'ground').data;
  for (let i = 0; i < ground.length; i++) if (!ground[i]) ground[i] = g('void');   // the space between rooms
  for (let y = ry; y < ry + rh; y++) {
    for (let x = rx; x < rx + rw; x++) {
      const wall = y < ry + 2, edge = x === rx || x === rx + rw - 1 || y === ry + rh - 1;
      setGid(im, 'ground', x, y, wall ? g('wall_in') : edge ? g('void') : g('floor'));
      setGid(im, 'details', x, y, 0);
      setGid(im, 'overhead', x, y, 0);
    }
  }
  const dx = rx + Math.floor(rw / 2), dy = ry + rh - 1;
  setGid(im, 'ground', dx, dy, g('floor'));
  const roomName = uniqueName(im, 'room', room);
  newObject(im, 'room', roomName, rx, ry, rw, rh);
  const inName = uniqueName(im, 'spawn', roomName + '_in'), outName = uniqueName(out, 'spawn', roomName + '_out');
  newObject(im, 'spawn', inName, dx, dy - 1, 1, 1, { facing: 'up' });
  newObject(im, 'warp', uniqueName(im, 'warp', roomName + '_exit'), dx, dy, 1, 1, { target: baseOf(outsideKey), spawn: outName, direction: 'down' });
  newObject(out, 'warp', uniqueName(out, 'warp', roomName + '_door'), door.x, door.y, 1, 1, { target: key, spawn: inName, direction: 'up' });
  newObject(out, 'spawn', outName, door.x, Math.min(out.height - 1, door.y + 1), 1, 1, { facing: 'down' });
  openMap(key);
  picked = { x: dx, y: dy - 1 };
  centreOn(rx + rw / 2, ry + rh / 2);
  status('Added the room ' + roomName + ' to ' + key + ', linked to the door on ' + outsideKey + '.');
  refreshAll();
}

// ------------------------------------------------------------ saving, problems, playing
function status(text) { $('status').textContent = text; }
function showProblems(list) {
  const box = $('problems');
  box.textContent = '';
  if (!list.length) { box.appendChild(el('p', { class: 'ok', text: 'No problems found.' })); return; }
  const ul = el('ul', { class: 'problems' });
  list.forEach(p => ul.appendChild(el('li', { class: p.text.startsWith('Note:') ? 'note' : 'bad', text: p.map + ': ' + p.text, onclick: () => {
    if (P.maps[p.map]) { openMap(p.map); if (p.x !== null) { picked = { x: p.x, y: p.y }; centreOn(p.x, p.y); requestDraw(); } }
  } })));
  box.appendChild(ul);
}
async function save() {
  status('Saving…');
  try {
    const body = { maps: P.maps, deleted: deleted };
    if (catalogDirty) {
      body.catalog = P.catalog;
      if (P.composedHash && P.composedHash !== P.tiles.drawnHash) {
        body.images = { tiles: tilesImage.toDataURL('image/png'), objects: objectsImage.toDataURL('image/png') };
      }
    }
    const r = await fetch('/api/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || r.status);
    deleted = [];
    dirty = false;
    catalogDirty = false;
    setTileMeta(data.tiles);
    showProblems(data.problems);
    const bad = data.problems.filter(p => !p.text.startsWith('Note:')).length;
    status(bad ? 'Saved, with ' + bad + ' problem' + (bad > 1 ? 's' : '') + ' to fix (left).' : 'Saved.');
    return true;
  } catch (e) {
    status('Not saved: ' + e.message);
    alert('The map maker couldn\'t save: ' + e.message + '\nIs python tools/map_maker.py still running?');
    return false;
  }
}
async function play() {
  if (dirty && !(await save())) return;
  // In the chapter being previewed (or the map version's chapter)
  const ch = preview.on ? previewChapter() : versionOf(cur);
  window.open('/index.html?at=' + encodeURIComponent(baseOf(cur) + ',' + picked.x + ',' + picked.y) + (ch > 1 ? '&chapter=' + ch : ''), 'plenty-heaps-play');
}

/** The tile facts (from the server or a new plan): names, solid tiles, animations, autotiles... */
function setTileMeta(meta) {
  P.tiles = meta;
  P._names = null;
  solid = new Set(meta.collides);
  // The game's MapView reads these (the preview and autotiles use the game's own code).
  window.FarmSim.Tiles = {
    names: meta.names, collides: meta.collides, anims: meta.anims, autotiles: meta.autotiles, rows: meta.rows || {},
    swaps: meta.swaps, objects: meta.objects, shore: meta.shore, props: meta.props, tide: meta.tide,
    idx: n => meta.names[n], gid: i => i + 1
  };
  cachedView = null;
}

function refreshAll() {
  if (!P.maps[cur]) cur = Object.keys(P.maps)[0];
  showMaps();
  showMapSettings();
  showTools();
  showInspector();
  drawPalette();
  showPropList();
  if (typeof showTileList === 'function') showTileList();
  requestDraw();
}

$('undo').addEventListener('click', undo);
$('redo').addEventListener('click', redo);
$('save').addEventListener('click', save);
$('play').addEventListener('click', play);
$('new-map').addEventListener('click', newMapDialog);
window.addEventListener('resize', resizeCanvas);
window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

function loadImage(img, src) { return new Promise(ok => { img.onload = ok; img.onerror = ok; img.src = src; }); }

async function start() {
  const r = await fetch('/api/project');
  P = await r.json();
  setTileMeta(P.tiles);
  P.composedHash = P.tiles.drawnHash;
  preview.season = P.seasons[0];
  await Promise.all([loadImage(tilesImage, '/assets/tiles.png'), loadImage(objectsImage, '/assets/objects.png'),
    loadImage(collisionImage, 'collision.png'), loadImage(tideImage, 'tide.png')]);
  resizeCanvas();
  cur = P.maps.farm ? 'farm' : Object.keys(P.maps)[0];
  openMap(cur);
  showPaletteBar();
  showTileInPalette(P.tiles.names.grass !== undefined ? P.tiles.names.grass : 1);
  showProblems(P.problems);
  status('');
  window.mapMaker = {
    get project() { return P; }, get current() { return cur; }, get view() { return view; }, addInterior: addInterior, save: save, openMap: openMap,
    get brush() { return brush; }, transformBrush: transformBrush, FLIP_H: FLIP_H, TURN: TURN, setPreview: (k, v) => { preview[k] = v; cachedView = null; showPreviewBar(); requestDraw(); }
  };
  requestAnimationFrame(frame);
}
start().catch(e => { document.body.textContent = 'The map maker couldn\'t start: ' + e.message; console.error(e); });
