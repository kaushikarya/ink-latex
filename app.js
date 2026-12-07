import { getStroke } from './freehand.js';
import { PW, PH, TEMPLATES, PAPERS, drawTemplate, thumb } from './templates.js';
import { preprocessGrey } from './preprocess.js';
import { buildTex, renderPreview, renderPrint, DEFAULT_STYLE, looksLikeText, tidyMath, cleanText } from './latex.js';
import * as store from './store.js';
import { splitPage, bbox, keyOf } from './split.js';

const $ = id => document.getElementById(id);

/* =========================================================
   Pens and colours
   ========================================================= */
const PEN_COLORS = [
  { c: '#0b192c', n: 'Midnight' }, { c: '#1e3e62', n: 'Navy' }, { c: '#ff6500', n: 'Orange' },
  { c: '#d7263d', n: 'Red' }, { c: '#1b7f5a', n: 'Green' }
];
const HL_COLORS = [{ c: '#ffb36b', n: 'Apricot' }, { c: '#ffd84d', n: 'Sun' }, { c: '#8fd9b6', n: 'Mint' }, { c: '#8fb8e8', n: 'Sky' }];
const PEN_SIZE = [2.4, 3.6, 5.6], HL_SIZE = [16, 24, 34], ERASE_R = 16;
const PEN_RANGE = [1, 12], HL_RANGE = [8, 44];
const PEN_KINDS = [
  { k: 'fountain', n: 'Fountain pen', d: 'Swells with pressure, nib angle shapes the line' },
  { k: 'ball', n: 'Ballpoint', d: 'Even, everyday line with a little pressure' },
  { k: 'brush', n: 'Brush pen', d: 'Very pressure-sensitive with long tapers' },
  { k: 'fine', n: 'Fineliner', d: 'Perfectly even, crisp line' },
  { k: 'pencil', n: 'Pencil', d: 'Soft graphite texture' }
];
let penKind = 'fountain';
const widthOf = s => s.w ?? (s.t === 'hl' ? HL_SIZE[s.s ?? 1] : PEN_SIZE[s.s ?? 1]);
// Pencil pressure (0..1) -> a curve that makes light writing thin and firm writing clearly thicker
const pcurve = f => Math.min(1, Math.max(.04, Math.pow(f, .75)));

/* =========================================================
   State
   ========================================================= */
let doc = null, nbId = null;
function newDoc(title = 'Untitled notes', paper = 'white', tpl = 'ruled') { return { v: 2, title, paper, pages: [{ tpl, strokes: [] }] }; }
let tool = 'pen', penColor = PEN_COLORS[0].c, hlColor = HL_COLORS[0].c, penW = 3.6, hlW = 24, fingerDraws = false, penSeen = false;
let undoStack = [], redoStack = [], cur = null, currentPage = 0;
const views = [];
const hOf = p => p.h || PH;

const prefs = {
  get(k, d) { try { const v = localStorage.getItem('ink.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ink.' + k, JSON.stringify(v)); } catch {} }
};
function migrate(d) {
  if (!d || !Array.isArray(d.pages) || !d.pages.length) return null;
  const tplOf = { lines: 'ruled', grid: 'squared', dots: 'dotted', blank: 'blank' };
  if (d.v !== 2) { const tpl = tplOf[d.paper] || 'ruled'; d = { v: 2, title: d.title || 'Untitled notes', paper: 'white', pages: d.pages.map(p => ({ tpl, strokes: (p.strokes || []).map(s => ({ t: 'pen', c: s.c || '#1d1d1f', s: s.s ?? 1, sim: true, pts: s.pts })) })) }; }
  d.paper = 'white';
  return d;
}

/* ---------- saving: notebook + library card ---------- */
let saveTimer = 0, coverTimer = 0;
function save() {
  if (!doc) return;
  const id = nbId, d = doc;
  clearTimeout(saveTimer); saveTimer = setTimeout(() => { store.saveNb(id, d).catch(() => {}); store.saveMeta({ id, title: d.title, updated: Date.now(), pages: d.pages.length }).catch(() => {}); }, 350);
  clearTimeout(coverTimer); coverTimer = setTimeout(() => makeCover(id, d), 1500);
}
async function flushSave() {
  if (!doc) return; clearTimeout(saveTimer); clearTimeout(coverTimer);
  await store.saveNb(nbId, doc); await store.saveMeta({ id: nbId, title: doc.title, updated: Date.now(), pages: doc.pages.length });
  await makeCover(nbId, doc);
}
async function makeCover(id, d) {
  try {
    const p = d.pages[0], w = 360, h = Math.round(w * hOf(p) / PW);
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.scale(w / PW, w / PW);
    const bmp = p.bg ? await bitmapFor(p.bg, 360, false) : null;
    paintPage(g, p, null, bmp, d.paper);
    await store.saveMeta({ id, cover: c.toDataURL('image/jpeg', .8) });
  } catch {}
}

/* =========================================================
   Small UI helpers
   ========================================================= */
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 1800); }
function busy(text) { $('busy').hidden = !text; if (text) $('busyText').textContent = text; }
const pops = ['addPop', 'morePop', 'exportPop', 'cardMenu', 'penPop'], popBtn = { addPop: 'addPage', morePop: 'more', exportPop: 'exportBtn', penPop: 'tPen' };
function openPop(id) {
  for (const p of pops) { const on = p === id && !$(p).classList.contains('on'); $(p).classList.toggle('on', on); popBtn[p] && $(popBtn[p]).setAttribute('aria-expanded', on); }
  if (id === 'morePop') renderTplPickers();
}
function closeAllPops() { for (const p of pops) { $(p).classList.remove('on'); popBtn[p] && $(popBtn[p]).setAttribute('aria-expanded', false); } }
document.addEventListener('pointerdown', e => {
  if (pops.some(p => $(p).contains(e.target) || (popBtn[p] && $(popBtn[p]).contains(e.target))) || e.target.closest('.dots')) return;
  closeAllPops();
});
async function shareOrDownload(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; } }
  catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 8000);
}
const safeName = s => (s || 'notes').replace(/[^\p{L}\p{N} _.-]+/gu, '').trim() || 'notes';

/* =========================================================
   Appearance (Auto / Light / Dark)
   ========================================================= */
const THEMES = [
  { v: 'auto', n: 'Auto', i: '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 010 16z" fill="currentColor"/></svg>' },
  { v: 'light', n: 'Light', i: '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>' },
  { v: 'dark', n: 'Dark', i: '<svg class="i" viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"/></svg>' }
];
function applyTheme(v) {
  prefs.set('theme', v);
  if (v === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', v);
  const dark = v === 'dark' || (v === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelectorAll('meta[name=theme-color]').forEach(m => m.setAttribute('content', dark ? '#0b192c' : '#f6f4f1'));
  document.querySelectorAll('.theme').forEach(box => {
    box.style.setProperty('--ti', THEMES.findIndex(t => t.v === v));
    box.querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', b.dataset.v === v));
  });
}
function buildThemeSwitches() {
  for (const id of ['themeHome', 'themeEditor']) {
    const box = $(id); box.textContent = '';
    for (const t of THEMES) { const b = document.createElement('button'); b.dataset.v = t.v; b.setAttribute('role', 'radio'); b.setAttribute('aria-label', t.n); b.title = t.n; b.innerHTML = t.i + `<span>${t.n}</span>`; b.onclick = () => applyTheme(t.v); box.append(b); }
  }
  applyTheme(prefs.get('theme', 'auto'));
}

/* =========================================================
   Ink rendering (perfect-freehand)
   ========================================================= */
const outlineCache = new WeakMap();
function strokeOpts(s, last) {
  if (s.t === 'hl') return { size: widthOf(s), thinning: 0, smoothing: .6, streamline: .5, simulatePressure: false, last, start: { cap: true }, end: { cap: true } };
  const w = widthOf(s), sim = !!s.sim;
  switch (s.k) {
    case 'fine': return { size: w * 1.45, thinning: 0, smoothing: .5, streamline: .3, simulatePressure: false, last, start: { cap: true }, end: { cap: true } };
    case 'ball': return { size: w * 1.5, thinning: sim ? .3 : .4, smoothing: .7, streamline: sim ? .5 : .34, simulatePressure: sim, last, start: { taper: 0, cap: true }, end: { taper: 0, cap: true } };
    case 'brush': return { size: w * 2.3, thinning: sim ? .7 : .92, smoothing: .75, streamline: sim ? .55 : .36, simulatePressure: sim, easing: t => t * t * (3 - 2 * t), last, start: { taper: w * 6, cap: true }, end: { taper: w * 9, cap: true } };
    case 'pencil': return { size: w * 1.35, thinning: sim ? .3 : .45, smoothing: .45, streamline: .25, simulatePressure: sim, last, start: { taper: 0, cap: true }, end: { taper: 2, cap: true } };
    case 'fountain': return { size: w * 1.9, thinning: sim ? .6 : .82, smoothing: .72, streamline: sim ? .5 : .34, simulatePressure: false, last, start: { taper: w * 1.5, cap: true }, end: { taper: w * 3, cap: true } };
    default: return { size: w * 1.7, thinning: sim ? .5 : .78, smoothing: .55, streamline: sim ? .45 : .26, simulatePressure: sim, easing: t => t, last, start: { taper: sim ? 0 : 2, cap: true }, end: { taper: sim ? 0 : 6, cap: true } };
  }
}
// wet ink: where the pen slows down the ink pools and the line swells; quick flicks run thinner
const LIQUID = new Set(['fountain', 'ball', 'brush', undefined]);
function liquidPoints(pts) {
  if (pts.length < 3) return pts;
  const out = new Array(pts.length); let sp = 6;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[Math.max(0, i - 1)];
    sp = .7 * sp + .3 * Math.hypot(p[0] - q[0], p[1] - q[1]);
    const pool = Math.min(1.3, Math.max(.78, 1.28 - sp / 16));
    out[i] = [p[0], p[1], Math.min(1, p[2] * pool)];
  }
  return out;
}
// fountain pen: a slanted nib makes strokes thin in one direction and broad across it
function nibPoints(pts, sim) {
  const ang = -Math.PI / 4, out = new Array(pts.length);
  let prev = pts[0], speedP = .5;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[Math.min(pts.length - 1, i + 2)], a = pts[Math.max(0, i - 2)];
    const dx = q[0] - a[0], dy = q[1] - a[1], len = Math.hypot(dx, dy);
    const dir = len > .01 ? Math.abs(Math.sin(Math.atan2(dy, dx) - ang)) : .7;
    let pr = p[2];
    if (sim) { const sp = Math.hypot(p[0] - prev[0], p[1] - prev[1]); speedP = .75 * speedP + .25 * Math.max(.25, 1 - sp / 14); pr = speedP; }
    out[i] = [p[0], p[1], Math.max(.05, pr * (.35 + .65 * dir))];
    prev = p;
  }
  return out;
}
// pencil: a grainy fill per colour, built once
const grainCache = new Map();
function grainFor(c, color) {
  if (grainCache.has(color)) return grainCache.get(color);
  const n = 96, g = document.createElement('canvas'); g.width = g.height = n; const x = g.getContext('2d');
  const img = x.createImageData(n, n), r = parseInt(color.slice(1, 3), 16), gr = parseInt(color.slice(3, 5), 16), b = parseInt(color.slice(5, 7), 16);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n * n; i++) { const v = rnd(); img.data[i * 4] = r; img.data[i * 4 + 1] = gr; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = v < .12 ? 40 : v < .4 ? 150 : 225; }
  x.putImageData(img, 0, 0); const pat = c.createPattern(g, 'repeat');
  if (pat && pat.setTransform) pat.setTransform(new DOMMatrix().scale(.5));
  grainCache.set(color, pat); return pat;
}
function outlinePath(pts) {
  const p = new Path2D(); const n = pts.length; if (n < 2) return p;
  p.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; p.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); }
  p.closePath(); return p;
}
function pathOf(s, last = true, extra) {
  if (!extra && outlineCache.has(s)) return outlineCache.get(s);
  let pts = extra ? s.pts.concat(extra) : s.pts;
  if (s.t !== 'hl' && LIQUID.has(s.k)) pts = liquidPoints(pts);
  if (s.k === 'fountain') pts = nibPoints(pts, !!s.sim);
  const path = outlinePath(getStroke(pts, strokeOpts(s, last)));
  if (!extra && last) outlineCache.set(s, path);
  return path;
}
function inkFor(s, paper) { return paper === 'slate' && s.t !== 'hl' && (s.c === '#0b192c' || s.c === '#1d1d1f') ? '#eef2f8' : paper === 'slate' && s.c === '#1e3e62' ? '#8fb3dd' : s.c; }
function paintStroke(c, s, paper, last = true, extra) {
  c.save();
  if (s.t === 'hl') { c.globalAlpha = paper === 'slate' ? .42 : .45; c.globalCompositeOperation = paper === 'slate' ? 'source-over' : 'multiply'; }
  const ink = inkFor(s, paper), path = pathOf(s, last, extra);
  if (s.k === 'pencil') { c.fillStyle = grainFor(c, ink) || ink; c.globalAlpha = .9; c.fill(path); c.restore(); return; }
  if (s.t !== 'hl' && LIQUID.has(s.k)) {
    // wet ink: slightly translucent and multiplied, so crossings and overlaps go darker like real ink
    if (paper !== 'slate') { c.globalCompositeOperation = 'multiply'; c.globalAlpha = .97; }
    c.fillStyle = ink; c.fill(path);
    // a thin darker rim where the ink gathers at the edges
    c.save(); c.clip(path); c.globalAlpha = paper === 'slate' ? .22 : .28; c.lineWidth = Math.max(.6, widthOf(s) * .3); c.strokeStyle = ink; c.lineJoin = 'round'; c.stroke(path); c.restore();
    // tiny pools where the pen touched down and lifted
    const p = s.pts, r = widthOf(s) * (s.k === 'brush' ? .9 : .78);
    if (p.length > 2 && (s.k === 'ball' || s.k === undefined)) {
      c.globalAlpha = paper === 'slate' ? .9 : .85;
      for (const [x, y, pr] of [p[0], last ? p[p.length - 1] : null].filter(Boolean)) { c.beginPath(); c.arc(x, y, r * (.55 + .35 * Math.min(1, pr)), 0, 7); c.fill(); }
    }
    c.restore(); return;
  }
  c.fillStyle = ink; c.fill(path); c.restore();
}
function paintPage(c, page, skip, bmp, paper = doc.paper) {
  const h = hOf(page);
  drawTemplate(c, page.bg ? 'blank' : page.tpl, page.bg ? 'white' : paper, 1, h);
  if (page.bg && bmp) c.drawImage(bmp, 0, 0, PW, h);
  for (const s of page.strokes) if (!skip || !skip.has(s)) paintStroke(c, s, page.bg ? 'white' : paper);
}

/* ---------- imported page images ---------- */
const bmpCache = new Map(); // key `${id}@${w}` -> Promise<ImageBitmap>
function bitmapFor(id, width, keep = true) {
  const w = Math.max(200, Math.round(width / 100) * 100), key = id + '@' + w;
  if (bmpCache.has(key)) return bmpCache.get(key);
  const p = store.getImg(id).then(b => b ? createImageBitmap(b, { resizeWidth: w, resizeQuality: 'high' }) : null).catch(() => null);
  if (keep) bmpCache.set(key, p);
  return p;
}
function dropBitmaps(id) { for (const k of [...bmpCache.keys()]) if (k.startsWith(id + '@')) { bmpCache.get(k).then(b => b && b.close && b.close()); bmpCache.delete(k); } }

/* =========================================================
   Pages, layout and virtualised canvases
   ========================================================= */
const scroller = $('scroller'), pagesEl = $('pages');
function layout() {
  if (!doc) return;
  const w = Math.round(Math.min(scroller.clientWidth - (innerWidth < 600 ? 16 : 64), 920) * zoom);
  document.documentElement.style.setProperty('--pw', w + 'px');
  for (const v of views) if (v.on) allocate(v);
}
new ResizeObserver(layout).observe(scroller);
const io = new IntersectionObserver(es => { for (const e of es) { const v = views.find(x => x.el === e.target); if (v) e.isIntersecting ? allocate(v) : release(v); } }, { root: scroller, rootMargin: '1000px 0px' });
// Each page's canvases only cover the part of the page near the screen, drawn at the iPad's full
// pixel density. That keeps ink sharp at any zoom without running out of memory.
const WIN_MARGIN = 260, MAX_PX = 13e6;
function allocate(v) {
  const page = doc.pages[v.i]; if (!page) return;
  const pr = v.el.getBoundingClientRect(), sr = scroller.getBoundingClientRect(), h = hOf(page), pageH = pr.width * h / PW;
  let x0 = Math.max(0, sr.left - pr.left - WIN_MARGIN), y0 = Math.max(0, sr.top - pr.top - WIN_MARGIN);
  let x1 = Math.min(pr.width, sr.right - pr.left + WIN_MARGIN), y1 = Math.min(pageH, sr.bottom - pr.top + WIN_MARGIN);
  if (x1 - x0 < 1 || y1 - y0 < 1) { x0 = 0; y0 = 0; x1 = Math.min(pr.width, 200); y1 = Math.min(pageH, 200); }
  x0 = Math.floor(x0); y0 = Math.floor(y0); x1 = Math.ceil(x1); y1 = Math.ceil(y1);
  let d = Math.min(devicePixelRatio || 1, 3); const area = (x1 - x0) * (y1 - y0) * d * d; if (area > MAX_PX) d *= Math.sqrt(MAX_PX / area);
  for (const cv of [v.base, v.live]) {
    cv.width = Math.round((x1 - x0) * d); cv.height = Math.round((y1 - y0) * d);
    Object.assign(cv.style, { left: x0 + 'px', top: y0 + 'px', width: (x1 - x0) + 'px', height: (y1 - y0) + 'px' });
  }
  v.win = { x0, y0, x1, y1, pw: pr.width, ph: pageH }; v.k = pr.width / PW * d; v.ox = x0 * d; v.oy = y0 * d; v.on = true;
  place(v.bctx, v); place(v.lctx, v);
  const want = Math.min(4000, Math.round(pr.width * d / 100) * 100);
  if (page.bg) { if (!v.bmp || v.bmpW !== want) { const p0 = page; bitmapFor(page.bg, want).then(b => { if (v.on && doc && doc.pages[v.i] === p0) { v.bmp = b; v.bmpW = want; repaint(v); } }); } }
  else v.bmp = null;
  repaint(v);
}
const place = (c, v) => c.setTransform(v.k, 0, 0, v.k, -v.ox, -v.oy);
function release(v) { v.on = false; v.bmp = null; v.win = null; for (const cv of [v.base, v.live]) { cv.width = cv.height = 0; } const p = doc && doc.pages[v.i]; if (p && p.bg) dropBitmaps(p.bg); }
function repaint(v, skip) { if (v && v.on) { place(v.bctx, v); v.bctx.clearRect(0, 0, PW, hOf(doc.pages[v.i])); paintPage(v.bctx, doc.pages[v.i], skip, v.bmp); } }
// when scrolling moves outside the drawn part of a page, draw the new part
let rewinRaf = 0;
function rewindow() {
  if (rewinRaf) return;
  rewinRaf = requestAnimationFrame(() => {
    rewinRaf = 0; if (!doc || pinch || cur) return;
    const sr = scroller.getBoundingClientRect();
    for (const v of views) {
      if (!v.on || !v.win) continue;
      const pr = v.el.getBoundingClientRect();
      if (Math.abs(pr.width - v.win.pw) > 1) { allocate(v); continue; }
      const vx0 = Math.max(0, sr.left - pr.left), vy0 = Math.max(0, sr.top - pr.top), vx1 = Math.min(pr.width, sr.right - pr.left), vy1 = Math.min(v.win.ph, sr.bottom - pr.top);
      if (vx1 <= vx0 || vy1 <= vy0) continue;
      const w = v.win, edge = 60;
      if ((vx0 < w.x0 + edge && w.x0 > 0) || (vy0 < w.y0 + edge && w.y0 > 0) || (vx1 > w.x1 - edge && w.x1 < w.pw - 1) || (vy1 > w.y1 - edge && w.y1 < w.ph - 1)) allocate(v);
    }
  });
}
function buildPages() {
  for (const v of views) io.unobserve(v.el);
  views.length = 0; pagesEl.textContent = '';
  doc.pages.forEach((p, i) => {
    const el = document.createElement('div'); el.className = 'page'; el.style.aspectRatio = `${PW}/${hOf(p)}`;
    const base = document.createElement('canvas'), live = document.createElement('canvas'); live.className = 'live';
    el.append(base, live); pagesEl.append(el);
    const v = { el, base, live, bctx: base.getContext('2d'), lctx: live.getContext('2d', { desynchronized: true }), i, k: 1, on: false };
    views.push(v); bindInput(v); io.observe(el);
  });
  const add = document.createElement('button'); add.className = 'addtile';
  add.innerHTML = '<svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Add page';
  add.onclick = () => addPage(lastTpl()); pagesEl.append(add);
  layout(); updateCounter();
}
const lastTpl = () => { for (let i = doc.pages.length - 1; i >= 0; i--) if (!doc.pages[i].bg) return doc.pages[i].tpl; return 'ruled'; };
function addPage(tpl, at = doc.pages.length) {
  doc.pages.splice(at, 0, { tpl, strokes: [] }); undoStack = []; redoStack = []; syncUndo(); buildPages(); save();
  requestAnimationFrame(() => views[at].el.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}

/* =========================================================
   Input: Apple Pencil writes, finger scrolls
   ========================================================= */
/* Pencil writes. A finger scrolls the notebook (handled here, so the browser never
   steals a Pencil stroke to scroll). Palm touches are ignored while you write. */
let lastPenAt = 0, fscroll = null, inertia = 0;
// iPad/iPhone Safari: read the Pencil from touch events (touchType "stylus"). Its pointer events
// for the Pencil can be cut short mid-stroke, which turns a line into a trail of dots.
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function bindInput(v) {
  const cv = v.el;
  let rect = null;
  const at = (cx, cy, pr) => { const r = rect || cv.getBoundingClientRect(), k = PW / r.width; return [+((cx - r.left) * k).toFixed(2), +((cy - r.top) * k).toFixed(2), pr]; };

  const begin = (id, cx, cy, pr, sim, eraseKey) => {
    if (cur) return false;
    rect = cv.getBoundingClientRect(); stopScroll();
    closeAllPops(); if (currentPage !== v.i) { currentPage = v.i; updateCounter(); }
    const erase = tool === 'eraser' || eraseKey;
    const p = at(cx, cy, pr);
    const s = tool === 'hl' && !erase ? { t: 'hl', c: hlColor, w: hlW, pts: [p] } : { t: 'pen', k: penKind, c: penColor, w: penW, sim, pts: [p] };
    cur = { v, id, erase, removed: new Set(), s, pred: null, box: null };
    if (erase) eraseAt(p); else frame();
    return true;
  };
  const add = (cx, cy, pr) => {
    const p = at(cx, cy, pr), pts = cur.s.pts, l = pts[pts.length - 1];
    if (Math.abs(p[0] - l[0]) + Math.abs(p[1] - l[1]) < .3) { l[2] = Math.max(l[2], p[2]); return; }
    pts.push(p); if (cur.erase) eraseAt(p);
  };
  const finish = () => {
    const c = cur; cur = null; rect = null; cancelAnimationFrame(rafId); rafId = 0;
    const page = doc.pages[v.i];
    if (c.erase) { if (c.removed.size) change(v.i, page.strokes.filter(s => !c.removed.has(s))); return; }
    if (c.s.t === 'pen' && c.id[0] === 't' && !c.forced) c.s.sim = true;
    if (c.s.t === 'hl') straighten(c.s);
    change(v.i, [...page.strokes, c.s], c.s);   // bake first, then clear the live layer: no flicker
    v.lctx.clearRect(0, 0, PW, hOf(page));
  };
  const force = t => { const f = t.force; if (f > 0) { if (cur) cur.forced = true; return +pcurve(Math.min(1, f)).toFixed(3); } return .5; };

  /* ---------- touch events: Pencil and fingers on iPad ---------- */
  cv.addEventListener('touchstart', e => {
    if (e.cancelable) e.preventDefault();
    for (const t of e.changedTouches) {
      const stylus = t.touchType === 'stylus';
      if (stylus) { penSeen = true; lastPenAt = performance.now(); const f = t.force > 0; if (begin('t' + t.identifier, t.clientX, t.clientY, f ? +pcurve(Math.min(1, t.force)).toFixed(3) : .5, !f)) cur.forced = f; }
      else if (fingerDraws && !(penSeen && performance.now() - lastPenAt < 450)) begin('t' + t.identifier, t.clientX, t.clientY, .5, true);
    }
  }, { passive: false });
  cv.addEventListener('touchmove', e => {
    if (e.cancelable) e.preventDefault();
    for (const t of e.changedTouches) {
      if (cur && cur.v === v && cur.id === 't' + t.identifier) { if (t.touchType === 'stylus') { lastPenAt = performance.now(); const f = force(t); if (cur.forced && cur.s.sim) cur.s.sim = false; add(t.clientX, t.clientY, f); } else add(t.clientX, t.clientY, .5); }
    }
    if (cur && cur.v === v && !cur.erase) frame();
  }, { passive: false });
  const tend = e => {
    for (const t of e.changedTouches) {
      if (cur && cur.v === v && cur.id === 't' + t.identifier) { if (t.touchType === 'stylus') lastPenAt = performance.now(); finish(); }
    }
  };
  cv.addEventListener('touchend', tend); cv.addEventListener('touchcancel', tend);
  cv.addEventListener('contextmenu', e => e.preventDefault());

  /* ---------- pointer events: mouse, trackpad, and pens on other devices ---------- */
  cv.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch' || (IOS && e.pointerType === 'pen')) return; // handled by touch events
    if (e.pointerType === 'pen') { penSeen = true; lastPenAt = performance.now(); }
    e.preventDefault(); cv.setPointerCapture(e.pointerId);
    begin('p' + e.pointerId, e.clientX, e.clientY, e.pointerType === 'pen' ? pcurve(e.pressure || .5) : .5, e.pointerType !== 'pen', e.button === 5 || (e.buttons & 32));
  });
  cv.addEventListener('pointermove', e => {
    if (!cur || cur.v !== v || cur.id !== 'p' + e.pointerId) return;
    const evs = (e.getCoalescedEvents && e.getCoalescedEvents()) || [];
    for (const ev of evs.length ? evs : [e]) add(ev.clientX, ev.clientY, e.pointerType === 'pen' ? pcurve(ev.pressure || .5) : .5);
    if (!cur.erase) { const pr = e.getPredictedEvents ? e.getPredictedEvents() : []; cur.pred = pr.length ? pr.slice(0, 2).map(q => at(q.clientX, q.clientY, .5)) : null; frame(); }
  });
  const pend = e => { if (cur && cur.v === v && cur.id === 'p' + e.pointerId) finish(); };
  cv.addEventListener('pointerup', pend); cv.addEventListener('pointercancel', pend);
}
/* ---------- finger gestures: one finger scrolls, two fingers pinch to zoom ---------- */
let zoom = 1, pinch = null;
const fingers = new Map();
function fingerDown(id, x, y, size) {
  const now = performance.now();
  // palm rejection: ignore big contacts, touches while writing, and touches right after the Pencil lifts
  if (cur || size > 130 || (penSeen && now - lastPenAt < 350)) return;
  stopScroll(); fingers.set(id, { x, y });
  if (fingers.size === 1) fscroll = { id, x, y, t: now, vx: 0, vy: 0, moved: false };
  else if (fingers.size === 2) { fscroll = null; startPinch(); }
}
function fingerMove(id, x, y) {
  const f = fingers.get(id); if (!f) return;
  f.x = x; f.y = y;
  if (pinch) return updatePinch();
  if (!fscroll || fscroll.id !== id) return;
  const now = performance.now(), dx = x - fscroll.x, dy = y - fscroll.y, dt = Math.max(1, now - fscroll.t);
  if (cur || (penSeen && now - lastPenAt < 300)) return;
  if (!fscroll.moved && Math.hypot(dx, dy) < 4) return;
  fscroll.moved = true;
  scroller.scrollTop -= dy; scroller.scrollLeft -= dx;
  fscroll.vx = .8 * (dx / dt) + .2 * fscroll.vx; fscroll.vy = .8 * (dy / dt) + .2 * fscroll.vy; fscroll.x = x; fscroll.y = y; fscroll.t = now;
}
function fingerUp(id) {
  if (!fingers.has(id)) return; fingers.delete(id);
  if (pinch) { if (fingers.size < 2) endPinch(); return; }
  if (fscroll && fscroll.id === id) endFingerScroll();
}
function endFingerScroll() {
  let vx = fscroll.vx * 16, vy = fscroll.vy * 16; const stale = performance.now() - fscroll.t > 80; fscroll = null;
  if (stale || Math.hypot(vx, vy) < 1) return;
  const step = () => { scroller.scrollTop -= vy; scroller.scrollLeft -= vx; vx *= .95; vy *= .95; if (Math.hypot(vx, vy) > .4) inertia = requestAnimationFrame(step); else inertia = 0; };
  inertia = requestAnimationFrame(step);
}
const ZMIN = .6, ZMAX = 3;
{
  const mine = e => !e.target.closest('button, input, textarea, label, a');
  const isFinger = t => t.touchType !== 'stylus';
  scroller.addEventListener('touchstart', e => {
    if (!doc || !mine(e)) return;
    let handled = false;
    for (const t of e.changedTouches) {
      if (!isFinger(t)) continue;
      if (fingerDraws && e.target.closest('.page') && fingers.size === 0) continue; // finger-drawing mode: one finger draws
      fingerDown('t' + t.identifier, t.clientX, t.clientY, Math.max(t.radiusX || 0, t.radiusY || 0) * 2); handled = true;
    }
    if (handled && e.cancelable) e.preventDefault();
  }, { passive: false, capture: true });
  scroller.addEventListener('touchmove', e => {
    let handled = false;
    for (const t of e.changedTouches) if (fingers.has('t' + t.identifier)) { fingerMove('t' + t.identifier, t.clientX, t.clientY); handled = true; }
    if (handled && e.cancelable) e.preventDefault();
  }, { passive: false, capture: true });
  const up = e => { for (const t of e.changedTouches) fingerUp('t' + t.identifier); };
  scroller.addEventListener('touchend', up, { capture: true });
  scroller.addEventListener('touchcancel', up, { capture: true });
  // Safari reports pinches as gesture events too; use them when they arrive (they are very reliable on iPad)
  let g = null;
  scroller.addEventListener('gesturestart', e => {
    e.preventDefault(); if (!doc || cur) return;
    if (!pinch) { fingers.clear(); fingers.set('ga', { x: e.clientX - 50, y: e.clientY }); fingers.set('gb', { x: e.clientX + 50, y: e.clientY }); startPinch(); fingers.clear(); }
    g = { scale0: e.scale || 1 };
  }, { passive: false });
  scroller.addEventListener('gesturechange', e => {
    e.preventDefault(); if (!g || !pinch) return;
    const z = Math.min(ZMAX, Math.max(ZMIN, pinch.z0 * (e.scale || 1) / g.scale0));
    pinch.k = z / pinch.z0;
    pagesEl.style.transform = `translate(${pinch.tx}px,${pinch.ty}px) scale(${pinch.k})`; showZoom(z);
  }, { passive: false });
  scroller.addEventListener('gestureend', e => { e.preventDefault(); if (g && pinch) endPinch(); g = null; }, { passive: false });
  // block Safari's own page zoom anywhere in the app
  document.addEventListener('gesturestart', e => e.preventDefault(), { passive: false });
}
function startPinch() {
  const [a, b] = [...fingers.values()], r = scroller.getBoundingClientRect();
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const ox = scroller.scrollLeft + mx - r.left - pagesEl.offsetLeft, oy = scroller.scrollTop + my - r.top - pagesEl.offsetTop;
  pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx, my, ox, oy, z0: zoom, k: 1, tx: 0, ty: 0 };
  pagesEl.style.transformOrigin = `${ox}px ${oy}px`; pagesEl.style.willChange = 'transform';
}
function updatePinch() {
  const [a, b] = [...fingers.values()]; if (!b) return;
  const d = Math.hypot(a.x - b.x, a.y - b.y), z = Math.min(ZMAX, Math.max(ZMIN, pinch.z0 * d / pinch.d0));
  pinch.k = z / pinch.z0; pinch.tx = (a.x + b.x) / 2 - pinch.mx; pinch.ty = (a.y + b.y) / 2 - pinch.my;
  pagesEl.style.transform = `translate(${pinch.tx}px,${pinch.ty}px) scale(${pinch.k})`;
  showZoom(z);
}
function endPinch() {
  const p = pinch; pinch = null; fscroll = null;
  pagesEl.style.transform = ''; pagesEl.style.willChange = '';
  setZoom(p.z0 * p.k, p);
}
function setZoom(z, p) {
  const r = scroller.getBoundingClientRect();
  const old = zoom; zoom = Math.min(ZMAX, Math.max(ZMIN, z)); if (Math.abs(zoom - 1) < .04) zoom = 1;
  const k = zoom / old;
  // keep the point under the fingers where it was
  const ox = p ? p.ox : scroller.scrollLeft + scroller.clientWidth / 2 - pagesEl.offsetLeft, oy = p ? p.oy : scroller.scrollTop + scroller.clientHeight / 2 - pagesEl.offsetTop;
  const mx = p ? p.mx + p.tx - r.left : scroller.clientWidth / 2, my = p ? p.my + p.ty - r.top : scroller.clientHeight / 2;
  layout();
  scroller.scrollLeft = pagesEl.offsetLeft + ox * k - mx;
  scroller.scrollTop = pagesEl.offsetTop + oy * k - my;
  showZoom(zoom);
}
function showZoom(z) { const t = $('toast'); t.textContent = Math.round(z * 100) + '%'; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 900); }
function stopScroll() { if (inertia) cancelAnimationFrame(inertia); inertia = 0; }
// GoodNotes-style: a highlighter stroke that is nearly straight snaps to a perfectly straight line
function straighten(s) {
  const p = s.pts; if (p.length < 3) return;
  const a = p[0], b = p[p.length - 1], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy); if (L < 40) return;
  let maxd = 0; for (const q of p) maxd = Math.max(maxd, Math.abs((q[0] - a[0]) * dy - (q[1] - a[1]) * dx) / L);
  if (maxd > Math.max(5, L * .045)) return;
  const n = Math.max(2, Math.round(L / 8)); s.pts = Array.from({ length: n + 1 }, (_, i) => [+(a[0] + dx * i / n).toFixed(2), +(a[1] + dy * i / n).toFixed(2), .5]);
}
let rafId = 0;
function frame() { if (!rafId) rafId = requestAnimationFrame(drawLive); }
function drawLive() {
  rafId = 0; if (!cur || cur.erase) return;
  const { v, s } = cur; if (!v.on) return;
  const pts = cur.pred ? s.pts.concat(cur.pred) : s.pts, pad = widthOf(s) * (s.t === 'hl' ? 1 : 1.7) + 6;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  const box = [x0 - pad, y0 - pad, x1 + pad, y1 + pad], o = cur.box || box;
  const cx0 = Math.min(o[0], box[0]), cy0 = Math.min(o[1], box[1]), cx1 = Math.max(o[2], box[2]), cy1 = Math.max(o[3], box[3]);
  v.lctx.clearRect(cx0, cy0, cx1 - cx0, cy1 - cy0);
  cur.box = box;
  paintStroke(v.lctx, s, doc.pages[v.i].bg ? 'white' : doc.paper, false, cur.pred || []);
}
function eraseAt([x, y]) {
  const page = doc.pages[cur.v.i]; let hit = false;
  for (const s of page.strokes) if (!cur.removed.has(s) && hitStroke(s, x, y)) { cur.removed.add(s); hit = true; }
  if (hit) repaint(cur.v, cur.removed);
}
function hitStroke(s, x, y) {
  const r = ERASE_R + (s.t === 'hl' ? widthOf(s) / 2 : 2), r2 = r * r, p = s.pts;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[i + 1] || a, dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
    let t = L ? ((x - a[0]) * dx + (y - a[1]) * dy) / L : 0; t = Math.max(0, Math.min(1, t));
    const qx = a[0] + t * dx - x, qy = a[1] + t * dy - y; if (qx * qx + qy * qy < r2) return true;
  }
  return false;
}
function change(i, strokes, added) {
  undoStack.push({ i, before: doc.pages[i].strokes }); if (undoStack.length > 300) undoStack.shift(); redoStack = [];
  doc.pages[i].strokes = strokes;
  const v = views[i];
  if (added && v && v.on) { place(v.bctx, v); paintStroke(v.bctx, added, doc.pages[i].bg ? 'white' : doc.paper); } else repaint(v);
  syncUndo(); save();
}
function syncUndo() { $('undo').disabled = !undoStack.length; $('redo').disabled = !redoStack.length; }
function swapHistory(from, to) {
  const a = from.pop(); if (!a || !doc.pages[a.i]) return syncUndo();
  to.push({ i: a.i, before: doc.pages[a.i].strokes }); doc.pages[a.i].strokes = a.before; repaint(views[a.i]); syncUndo(); save();
  views[a.i] && !isVisible(views[a.i].el) && views[a.i].el.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
const isVisible = el => { const r = el.getBoundingClientRect(); return r.bottom > 60 && r.top < innerHeight - 60; };
$('undo').onclick = () => swapHistory(undoStack, redoStack);
$('redo').onclick = () => swapHistory(redoStack, undoStack);

/* =========================================================
   Tool palette
   ========================================================= */
function setTool(t) {
  tool = t;
  $('tPen').setAttribute('aria-pressed', t === 'pen'); $('tHl').setAttribute('aria-pressed', t === 'hl'); $('tEraser').setAttribute('aria-pressed', t === 'eraser');
  renderSwatches(); syncSizes();
}
$('tPen').onclick = () => { if (tool === 'pen') openPenPicker(); else setTool('pen'); }; $('tHl').onclick = () => setTool('hl'); $('tEraser').onclick = () => setTool('eraser');
function renderSwatches() {
  const box = $('swatches'); box.textContent = '';
  const list = tool === 'hl' ? HL_COLORS : PEN_COLORS, active = tool === 'hl' ? hlColor : penColor;
  for (const { c, n } of list) {
    const b = document.createElement('button'); b.className = 'sw'; b.style.setProperty('--c', c); b.setAttribute('aria-label', n); b.title = n;
    b.setAttribute('aria-pressed', tool !== 'eraser' && c === active); b.innerHTML = '<i></i>';
    b.onclick = () => { if (tool === 'hl') hlColor = c; else { penColor = c; if (tool === 'eraser') tool = 'pen'; } prefs.set('pen', penColor); prefs.set('hl', hlColor); setTool(tool); };
    box.append(b);
  }
  if (tool !== 'eraser') {
    const known = list.some(x => x.c === active), b = document.createElement('label'); b.className = 'sw custom'; b.title = 'Custom colour';
    b.setAttribute('aria-pressed', !known); b.style.setProperty('--c', known ? 'conic-gradient(#ff6500,#ffd84d,#1b7f5a,#1e3e62,#7a3ff2,#d7263d,#ff6500)' : active);
    b.innerHTML = '<i></i><input type="color" aria-label="Custom colour">'; const inp = b.querySelector('input'); inp.value = active;
    inp.oninput = () => { if (tool === 'hl') hlColor = inp.value; else penColor = inp.value; prefs.set('pen', penColor); prefs.set('hl', hlColor); document.documentElement.style.setProperty('--tc', penColor); syncSizes(); };
    inp.onchange = () => setTool(tool);
    box.append(b);
  }
  document.documentElement.style.setProperty('--tc', penColor); document.documentElement.style.setProperty('--hc', hlColor);
}
function openPenPicker() {
  const box = $('penKinds'); box.textContent = '';
  for (const p of PEN_KINDS) {
    const b = document.createElement('button'); b.className = 'pk'; b.setAttribute('aria-pressed', p.k === penKind);
    const c = document.createElement('canvas'); c.width = 240; c.height = 64; const g = c.getContext('2d'); g.scale(240 / 200, 64 / 52);
    const pts = []; for (let i = 0; i <= 60; i++) { const t = i / 60; pts.push([14 + t * 172, 28 + 13 * Math.sin(t * Math.PI * 2.2), .15 + .85 * Math.sin(Math.PI * t)]); }
    paintStroke(g, { t: 'pen', k: p.k, c: penColor, w: 3.4, sim: false, pts }, 'white');
    const tx = document.createElement('span'); tx.innerHTML = `<b>${p.n}</b><small>${p.d}</small>`;
    b.append(c, tx); b.onclick = () => { penKind = p.k; prefs.set('penKind', penKind); closeAllPops(); toast(p.n); };
    box.append(b);
  }
  openPop('penPop');
}
function syncSizes() {
  const hl = tool === 'hl', r = hl ? HL_RANGE : PEN_RANGE, w = hl ? hlW : penW, el = $('thick');
  el.min = r[0]; el.max = r[1]; el.step = hl ? 1 : .2; el.value = w; el.disabled = tool === 'eraser';
  const pct = (w - r[0]) / (r[1] - r[0]) * 100; el.style.setProperty('--pct', pct + '%');
  const d = $('thickDot'); const px = Math.max(3, Math.min(22, w * (hl ? .55 : 1.7) * .9));
  d.style.width = d.style.height = px + 'px'; d.style.background = hl ? hlColor : penColor; d.style.opacity = hl ? .7 : 1;
  $('thickVal').textContent = (hl ? w : w.toFixed(1));
}
$('thick').addEventListener('input', e => {
  const v = +e.target.value; if (tool === 'hl') hlW = v; else { penW = v; if (tool === 'eraser') tool = 'pen'; }
  prefs.set('penW', penW); prefs.set('hlW', hlW); syncSizes();
});

/* =========================================================
   Editor menus: templates, paper, pages
   ========================================================= */
function tplButtons(box, active, onPick, paper = doc ? doc.paper : 'white') {
  box.textContent = '';
  for (const t of TEMPLATES) {
    const b = document.createElement('button'); b.className = 'tp'; b.setAttribute('aria-pressed', t.id === active);
    b.append(thumb(t.id, paper), document.createTextNode(t.name)); b.onclick = () => onPick(t.id); box.append(b);
  }
}
function renderTplPickers() {
  const p = doc.pages[currentPage];
  tplButtons($('pageTpls'), p.bg ? null : p.tpl, id => { if (p.bg) { toast('This page is an imported document'); return; } p.tpl = id; repaint(views[currentPage]); renderTplPickers(); save(); });
  document.querySelectorAll('[data-paper]').forEach(b => b.setAttribute('aria-pressed', b.dataset.paper === doc.paper));
}
$('addPage').onclick = () => { tplButtons($('addTpls'), lastTpl(), id => { closeAllPops(); addPage(id, currentPage + 1); }); openPop('addPop'); };
$('more').onclick = () => openPop('morePop');
$('exportBtn').onclick = () => openPop('exportPop');
$('tplAll').onclick = () => { const t = doc.pages[currentPage].bg ? lastTpl() : doc.pages[currentPage].tpl; doc.pages.forEach(p => p.tpl = t); views.forEach(v => repaint(v)); save(); toast('Template applied to every page'); };
document.querySelectorAll('[data-paper]').forEach(b => b.onclick = () => { doc.paper = b.dataset.paper; views.forEach(v => repaint(v)); renderTplPickers(); save(); });
$('finger').onclick = () => { fingerDraws = !fingerDraws; prefs.set('finger', fingerDraws); syncFinger(); };
function syncFinger() { $('finger').setAttribute('aria-pressed', fingerDraws); document.body.classList.toggle('finger', fingerDraws); }
$('delPage').onclick = () => {
  closeAllPops();
  if (doc.pages.length === 1) { change(0, []); toast('Page cleared'); return; }
  if (!confirm(`Delete page ${currentPage + 1}? This can't be undone.`)) return;
  doc.pages.splice(currentPage, 1); undoStack = []; redoStack = []; syncUndo();
  currentPage = Math.min(currentPage, doc.pages.length - 1); buildPages(); save(); toast('Page deleted');
};
$('title').addEventListener('input', () => { doc.title = $('title').value; save(); });
$('title').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
function updateCounter() { if (doc) $('counter').textContent = `Page ${currentPage + 1} of ${doc.pages.length}`; }
scroller.addEventListener('scroll', () => {
  if (cur || !doc) return;
  rewindow();
  const mid = innerHeight / 2; let best = currentPage, bd = Infinity;
  views.forEach((v, i) => { const r = v.el.getBoundingClientRect(), d = Math.abs((r.top + r.bottom) / 2 - mid); if (d < bd) { bd = d; best = i; } });
  if (best !== currentPage) { currentPage = best; updateCounter(); }
}, { passive: true });

/* =========================================================
   Opening PDFs and images
   ========================================================= */
let pdfjsP;
const loadPdfJs = () => pdfjsP ||= new Promise((res, rej) => {
  if (window.pdfjsLib) return res(window.pdfjsLib);
  const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; res(window.pdfjsLib); };
  s.onerror = () => { pdfjsP = null; rej(new Error('Could not load the PDF reader. Check your connection.')); }; document.head.append(s);
});
const canvasBlob = (c, type = 'image/jpeg', q = .9) => new Promise(r => c.toBlob(r, type, q));
// returns pages [{tpl:'blank', bg, h, strokes:[]}]
async function filesToPages(files) {
  const out = [];
  for (const f of files) {
    if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
      const lib = await loadPdfJs();
      const pdf = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
      for (let n = 1; n <= pdf.numPages; n++) {
        busy(`Opening ${f.name} · page ${n} of ${pdf.numPages}`);
        const page = await pdf.getPage(n), vp0 = page.getViewport({ scale: 1 }), scale = 1700 / vp0.width, vp = page.getViewport({ scale });
        const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: g, viewport: vp }).promise;
        const id = await store.putImg(await canvasBlob(c)); out.push({ tpl: 'blank', bg: id, h: Math.round(PW * c.height / c.width), strokes: [] });
        c.width = c.height = 0; page.cleanup();
      }
      pdf.destroy();
    } else if (f.type.startsWith('image/')) {
      busy(`Opening ${f.name}`);
      const bmp = await createImageBitmap(f), k = Math.min(1, 2000 / bmp.width);
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
      const id = await store.putImg(await canvasBlob(c)); out.push({ tpl: 'blank', bg: id, h: Math.round(PW * c.height / c.width), strokes: [] });
    }
  }
  return out;
}
$('insertFile').onclick = () => { closeAllPops(); $('insertInput').click(); };
$('insertInput').onchange = async e => {
  const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
  try { const pages = await filesToPages(files); busy(''); if (!pages.length) return toast('Nothing to open in that file');
    doc.pages.splice(currentPage + 1, 0, ...pages); undoStack = []; redoStack = []; syncUndo(); buildPages(); save();
    requestAnimationFrame(() => views[currentPage + 1].el.scrollIntoView({ behavior: 'smooth', block: 'start' })); toast(`${pages.length} ${pages.length === 1 ? 'page' : 'pages'} added`);
  } catch (err) { busy(''); toast(err.message || 'Could not open that file'); }
};

/* =========================================================
   Export: PDF, PNG, backup
   ========================================================= */
async function pageCanvas(i, pxWidth) {
  const p = doc.pages[i], c = document.createElement('canvas'); c.width = pxWidth; c.height = Math.round(pxWidth * hOf(p) / PW);
  const g = c.getContext('2d'); g.scale(pxWidth / PW, pxWidth / PW);
  const bmp = p.bg ? await bitmapFor(p.bg, pxWidth, false) : null;
  paintPage(g, p, null, bmp); bmp && bmp.close && bmp.close(); return c;
}
let jspdfP;
const loadJsPDF = () => jspdfP ||= new Promise((res, rej) => {
  if (window.jspdf) return res(window.jspdf.jsPDF);
  const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.2/jspdf.umd.min.js';
  s.onload = () => res(window.jspdf.jsPDF); s.onerror = () => { jspdfP = null; rej(new Error('Could not load the PDF tool. Check your connection.')); }; document.head.append(s);
});
$('expPdf').onclick = async () => {
  closeAllPops(); busy('Making PDF…');
  try {
    const JsPDF = await loadJsPDF(); let pdf;
    for (let i = 0; i < doc.pages.length; i++) {
      busy(`Making PDF… page ${i + 1} of ${doc.pages.length}`); await new Promise(r => setTimeout(r));
      const hmm = 210 * hOf(doc.pages[i]) / PW, fmt = [210, hmm];
      if (!pdf) pdf = new JsPDF({ unit: 'mm', format: fmt, compress: true, orientation: hmm >= 210 ? 'portrait' : 'landscape' }); else pdf.addPage(fmt, hmm >= 210 ? 'portrait' : 'landscape');
      const c = await pageCanvas(i, 1654); pdf.addImage(c.toDataURL('image/jpeg', .9), 'JPEG', 0, 0, 210, hmm, undefined, 'FAST'); c.width = c.height = 0;
    }
    busy(''); await shareOrDownload(pdf.output('blob'), safeName(doc.title) + '.pdf');
  } catch (e) { busy(''); toast(e.message || 'Could not make the PDF'); }
};
$('expPng').onclick = async () => { closeAllPops(); const c = await pageCanvas(currentPage, 1654); c.toBlob(b => shareOrDownload(b, `${safeName(doc.title)} page ${currentPage + 1}.png`), 'image/png'); };
$('expJson').onclick = async () => {
  closeAllPops(); busy('Packing backup…');
  const images = {};
  for (const p of doc.pages) if (p.bg && !images[p.bg]) { const b = await store.getImg(p.bg); if (b) images[p.bg] = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); }); }
  busy(''); shareOrDownload(new Blob([JSON.stringify({ ...doc, images })], { type: 'application/json' }), safeName(doc.title) + ' backup.json');
};

/* =========================================================
   Home: the library of notebooks
   ========================================================= */
let lib = [], menuFor = null;
const fmtDate = t => { const d = new Date(t), now = new Date(); return d.toDateString() === now.toDateString() ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' }); };
async function renderHome() {
  lib = (await store.getLib()).sort((a, b) => (b.updated || 0) - (a.updated || 0));
  const q = $('search').value.trim().toLowerCase(), grid = $('grid'); grid.textContent = '';
  const nc = document.createElement('div'); nc.className = 'card newcard'; nc.tabIndex = 0;
  nc.innerHTML = '<div class="cover"><svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></div><div class="ct">New notebook</div>';
  nc.onclick = openNewSheet; grid.append(nc);
  const list = lib.filter(m => !q || (m.title || '').toLowerCase().includes(q));
  for (const m of list) {
    const c = document.createElement('div'); c.className = 'card'; c.tabIndex = 0;
    const cov = document.createElement('div'); cov.className = 'cover';
    if (m.cover) { const img = new Image(); img.src = m.cover; img.alt = ''; cov.append(img); }
    const t = document.createElement('div'); t.className = 'ct'; t.textContent = m.title || 'Untitled notes';
    const meta = document.createElement('div'); meta.className = 'cm'; meta.textContent = `${fmtDate(m.updated || Date.now())} · ${m.pages || 1} ${m.pages === 1 ? 'page' : 'pages'}`;
    const dots = document.createElement('button'); dots.className = 'dots'; dots.setAttribute('aria-label', 'Notebook options'); dots.innerHTML = '<svg class="i" viewBox="0 0 24 24"><circle cx="6" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="18" cy="12" r="1.2" fill="currentColor"/></svg>';
    dots.onclick = e => { e.stopPropagation(); showCardMenu(m, dots); };
    c.append(cov, dots, t, meta); c.onclick = () => openNotebook(m.id);
    c.onkeydown = e => { if (e.key === 'Enter') openNotebook(m.id); };
    grid.append(c);
  }
  if (!list.length && q) { const p = document.createElement('p'); p.className = 'empty-lib'; p.textContent = 'No notebooks match your search.'; grid.append(p); }
}
$('search').addEventListener('input', renderHome);
function showCardMenu(m, anchor) {
  menuFor = m; const r = anchor.getBoundingClientRect(), menu = $('cardMenu');
  menu.style.left = Math.min(innerWidth - 240, Math.max(10, r.right - 230)) + 'px'; menu.style.top = Math.min(innerHeight - 220, r.bottom + 6) + 'px';
  openPop('cardMenu');
}
$('cardMenu').querySelectorAll('[data-cm]').forEach(b => b.onclick = async () => {
  closeAllPops(); const m = menuFor; if (!m) return;
  if (b.dataset.cm === 'open') return openNotebook(m.id);
  if (b.dataset.cm === 'rename') { const t = prompt('Rename notebook', m.title || ''); if (t == null) return; const d = await store.loadNb(m.id); if (d) { d.title = t.trim() || 'Untitled notes'; await store.saveNb(m.id, d); } await store.saveMeta({ id: m.id, title: d ? d.title : t }); renderHome(); }
  if (b.dataset.cm === 'dup') { const d = await store.loadNb(m.id); if (!d) return; const id = store.uid(); d.title = (d.title || 'Untitled notes') + ' copy'; await store.saveNb(id, d); await store.saveMeta({ id, title: d.title, updated: Date.now(), pages: d.pages.length, cover: m.cover }); renderHome(); toast('Notebook duplicated'); }
  if (b.dataset.cm === 'del') { if (!confirm(`Delete “${m.title}”? This can't be undone.`)) return; await store.deleteNb(m.id); renderHome(); toast('Notebook deleted'); }
});

/* new notebook sheet */
let newTpl = 'ruled', newPaper = 'white';
function openNewSheet() {
  newTpl = prefs.get('newTpl', 'ruled'); newPaper = 'white'; $('newTitle').value = '';
  const draw = () => { tplButtons($('newTpls'), newTpl, id => { newTpl = id; draw(); }, newPaper); document.querySelectorAll('[data-np]').forEach(b => b.setAttribute('aria-pressed', b.dataset.np === newPaper)); };
  document.querySelectorAll('[data-np]').forEach(b => b.onclick = () => { newPaper = b.dataset.np; draw(); });
  draw(); $('newModal').classList.add('on'); setTimeout(() => $('newTitle').focus(), 250);
}
$('newBtn').onclick = openNewSheet;
$('newCancel').onclick = () => $('newModal').classList.remove('on');
$('newModal').addEventListener('pointerdown', e => { if (e.target === $('newModal')) $('newModal').classList.remove('on'); });
$('newTitle').addEventListener('keydown', e => { if (e.key === 'Enter') $('newCreate').click(); });
$('newCreate').onclick = async () => {
  prefs.set('newTpl', newTpl); prefs.set('newPaper', newPaper);
  const d = newDoc($('newTitle').value.trim() || 'Untitled notes', newPaper, newTpl), id = store.uid();
  await store.saveNb(id, d); await store.saveMeta({ id, title: d.title, updated: Date.now(), pages: 1 });
  $('newModal').classList.remove('on'); openNotebook(id, true);
};

/* importing from home: PDFs/images become a new notebook; .json backups are restored */
$('importBtn').onclick = () => $('importFile').click();
$('importFile').onchange = async e => {
  const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
  try {
    let opened = null;
    for (const f of files.filter(f => /json$/i.test(f.type) || /\.json$/i.test(f.name))) {
      const raw = JSON.parse(await f.text()); const d = migrate(raw); if (!d) throw new Error('That file is not a notebook backup');
      const map = {};
      for (const [old, url] of Object.entries(raw.images || {})) map[old] = await store.putImg(await (await fetch(url)).blob());
      d.pages.forEach(p => { if (p.bg) p.bg = map[p.bg] || null; if (!p.bg) delete p.bg; }); delete d.images;
      const id = store.uid(); await store.saveNb(id, d); await store.saveMeta({ id, title: d.title, updated: Date.now(), pages: d.pages.length }); opened = id;
    }
    const docs = files.filter(f => !(/json$/i.test(f.type) || /\.json$/i.test(f.name)));
    if (docs.length) {
      const pages = await filesToPages(docs); busy('');
      if (pages.length) { const d = { v: 2, title: docs[0].name.replace(/\.[^.]+$/, ''), paper: 'white', pages }, id = store.uid(); await store.saveNb(id, d); await store.saveMeta({ id, title: d.title, updated: Date.now(), pages: pages.length }); opened = id; }
    }
    busy(''); if (opened) openNotebook(opened, true); else toast('Nothing to open in that file');
  } catch (err) { busy(''); toast(err.message || 'Could not open that file'); }
};

/* switching between home and a notebook */
async function openNotebook(id, fresh) {
  closeAllPops(); busy('Opening…');
  const d = migrate(await store.loadNb(id)); busy('');
  if (!d) { toast('Could not open that notebook'); return renderHome(); }
  doc = d; nbId = id; undoStack = []; redoStack = []; currentPage = 0; zoom = 1; results = null; overrides.clear(); mathCache.clear(); textCache.clear();
  syncUndo(); $('title').value = doc.title;
  $('home').hidden = true; $('editor').hidden = false; prefs.set('last', id);
  buildPages(); scroller.scrollTop = 0;
  if (fresh) makeCover(id, doc);
}
async function goHome() {
  closeAllPops(); openStudio(false);
  if (doc) { await flushSave().catch(() => {}); for (const v of views) { release(v); io.unobserve(v.el); } views.length = 0; pagesEl.textContent = ''; }
  doc = null; nbId = null; prefs.set('last', null);
  $('editor').hidden = true; $('home').hidden = false; renderHome();
}
$('backBtn').onclick = goHome;
document.addEventListener('visibilitychange', () => { if (document.hidden && doc) flushSave().catch(() => {}); });

/* =========================================================
   ========================================================= */
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const waiters = new Map(); let nextId = 1;
const status = { math: { ready: false, error: null, files: {} }, text: { ready: false, error: null, files: {} } };
const readyWait = { math: [], text: [] };
worker.onmessage = ({ data }) => {
  if (data.type === 'progress') {
    const st = status[data.model]; const d = data.data; if (d.file && d.total) st.files[d.file] = [d.loaded || 0, d.total];
    const v = Object.values(st.files), got = v.reduce((a, b) => a + b[0], 0), all = v.reduce((a, b) => a + b[1], 0);
    st.pct = all > 1e6 ? Math.round(100 * got / all) : 0;
    if (studioOpen && converting && !st.ready) setProg(st.pct, `Downloading the ${data.model === 'math' ? 'maths' : 'handwriting'} reader (first time only) · ${st.pct}%`);
  } else if (data.type === 'ready') { status[data.model].ready = true; readyWait[data.model].splice(0).forEach(f => f.res()); }
  else if (data.type === 'result') { const w = waiters.get(data.id); if (w) { waiters.delete(data.id); w.res(data.text); } }
  else if (data.type === 'error') {
    if (data.id && waiters.has(data.id)) { const w = waiters.get(data.id); waiters.delete(data.id); w.rej(new Error(data.message)); }
    if (data.model === 'math' && !data.id) { status.math.error = data.message; readyWait.math.splice(0).forEach(f => f.rej(new Error(data.message))); }
    if (data.model === 'text') status.text.error = data.message;
  }
};
const mathReady = () => status.math.ready ? Promise.resolve() : status.math.error ? Promise.reject(new Error(status.math.error)) : new Promise((res, rej) => readyWait.math.push({ res, rej }));
function ask(msg, transfer) { const id = nextId++; return new Promise((res, rej) => { waiters.set(id, { res, rej }); worker.postMessage({ ...msg, id }, transfer); }); }

/* ---------- making images for the readers ---------- */
function drawPlain(c, s, w) {
  const p = s.pts; c.lineWidth = w; c.beginPath(); c.moveTo(p[0][0], p[0][1]);
  if (p.length === 1) c.lineTo(p[0][0] + .1, p[0][1]);
  for (let i = 1; i < p.length; i++) { const a = p[i - 1], b = p[i]; c.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); }
  c.lineTo(p[p.length - 1][0], p[p.length - 1][1]); c.stroke();
}
function rasterise(strokes, { maxSide = 1800, scale = 2, bold = 14, margin = 10 } = {}) {
  const b = bbox(strokes), W = b.x1 - b.x0 + 2 * margin, H = b.y1 - b.y0 + 2 * margin;
  const k = Math.min(scale, maxSide / Math.max(W, H));
  const c = document.createElement('canvas'); c.width = Math.max(8, Math.round(W * k)); c.height = Math.max(8, Math.round(H * k));
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.setTransform(k, 0, 0, k, (margin - b.x0) * k, (margin - b.y0) * k);
  g.strokeStyle = '#000'; g.lineCap = g.lineJoin = 'round';
  const hs = strokes.map(s => { const q = bbox([s]); return Math.max(q.y1 - q.y0, q.x1 - q.x0); }).filter(h => h > 10).sort((a, b) => a - b);
  const minW = (hs.length ? hs[hs.length >> 1] : 40) / bold;
  for (const s of strokes) drawPlain(g, s, Math.max(minW, Math.min(widthOf(s), 6) * 1.2));
  return { c, g };
}
function mathPixels(strokes) {
  const { c, g } = rasterise(strokes, { bold: 14 });
  const d = g.getImageData(0, 0, c.width, c.height).data, grey = new Uint8ClampedArray(c.width * c.height);
  for (let i = 0; i < grey.length; i++) grey[i] = d[i * 4];
  return preprocessGrey(grey, c.width, c.height);
}
function textImage(strokes) {
  const { c, g } = rasterise(strokes, { bold: 22, margin: 18, maxSide: 1600, scale: 1.4 });
  const d = g.getImageData(0, 0, c.width, c.height);
  return { rgba: d.data, w: c.width, h: c.height };
}
const mathCache = new Map(), textCache = new Map();
async function readMath(chunk) {
  const k = keyOf(chunk); if (mathCache.has(k)) return mathCache.get(k);
  const px = mathPixels(chunk); const t = tidyMath(await ask({ type: 'math', pixels: px }, [px.buffer])); mathCache.set(k, t); return t;
}
let textWarned = false;
async function readText(line) {
  if (textCache.has(line.key)) return textCache.get(line.key);
  const { rgba, w, h } = textImage(line.strokes);
  const t = cleanText(await ask({ type: 'text', rgba, w, h }, [rgba.buffer])); textCache.set(line.key, t); return t;
}
/* ---------- is this line words or maths? ---------- */
// Looks at the pen strokes themselves: joined-up (cursive) words are long strokes that loop up and down,
// maths is many short separate marks (digits, operators, fraction bars).
function strokeTextScore(line) {
  const ss = line.strokes; if (!ss.length) return 0;
  const lb = bbox(ss), lw = lb.x1 - lb.x0, lh = Math.max(1, lb.y1 - lb.y0);
  const info = ss.map(s => {
    const b = bbox([s]); let len = 0; for (let i = 1; i < s.pts.length; i++) len += Math.hypot(s.pts[i][0] - s.pts[i - 1][0], s.pts[i][1] - s.pts[i - 1][1]);
    return { w: b.x1 - b.x0, h: b.y1 - b.y0, len };
  });
  const hs = info.map(i => i.h).filter(h => h > 8).sort((a, b) => a - b), hMed = hs.length ? hs[hs.length >> 1] : 20;
  let cursiveW = 0, cursiveN = 0;
  for (const i of info) if (i.w > 1.4 * hMed && i.h > .35 * hMed && i.len > 1.9 * i.w) { cursiveW += i.w; cursiveN++; }
  let score = 0;
  if (cursiveN && cursiveW > .35 * lw) score += 3;          // joined-up handwriting
  else if (cursiveN) score += 1;
  const aspect = lw / lh;
  if (aspect > 4.5) score += 1;
  if (aspect > 8) score += 1;
  const density = ss.length / Math.max(1, lw / hMed);        // strokes per letter-width
  if (density < .9) score += 1;                              // few, long strokes
  if (density > 2.2) score -= 1;                             // lots of little marks: maths or print
  return score;
}
const strongMath = tex => /\\(frac|int|sum|sqrt|lim|prod|partial|infty|leq|geq|neq|approx|cdot|times|Delta|alpha|beta|sigma|mu|lambda|theta|pi)\b/.test(tex) || /[0-9]\s*[=+\-<>]\s*[0-9a-zA-Z]|[=<>]\s*[0-9]/.test(tex);
function wordy(text) {
  const t = (text || '').trim(); if (t.length < 3) return false;
  const words = t.split(/\s+/).filter(w => /[A-Za-z]{2,}/.test(w));
  const letters = (t.match(/[A-Za-z]/g) || []).length, vowels = (t.match(/[aeiouyAEIOUY]/g) || []).length;
  return letters / t.replace(/\s/g, '').length > .7 && vowels / Math.max(1, letters) > .2 && (words.length >= 2 || letters >= 5);
}
function warnText() { if (!textWarned) { textWarned = true; toast('Handwriting reader could not load, so text lines were read as maths'); } }
async function readLine(line, mode, forceKind) {
  const kind0 = forceKind || mode;
  if (kind0 === 'text') {
    try { return { kind: 'text', value: await readText(line) }; } catch { warnText(); }
  }
  const auto = kind0 === 'auto' && !forceKind;
  const sScore = auto ? strokeTextScore(line) : 0;
  // clearly joined-up writing: go straight to the handwriting reader
  if (auto && sScore >= 3 && !status.text.error) {
    try { const tx = await readText(line); if (tx) return { kind: 'text', value: tx }; } catch { warnText(); }
  }
  const parts = []; for (const ch of line.chunks) parts.push(await readMath(ch));
  const tex = parts.join(' \\qquad ');
  if (!auto || status.text.error) return { kind: 'math', value: tex };
  // unclear: ask both readers and keep the answer that makes more sense
  const textLike = looksLikeText(tex, line.aspect);
  if (sScore >= 1 || textLike || (!strongMath(tex) && line.aspect > 3)) {
    try {
      const tx = await readText(line);
      if (wordy(tx) && (!strongMath(tex) || sScore >= 2)) return { kind: 'text', value: tx, alt: tex };
    } catch { warnText(); }
  }
  return { kind: 'math', value: tex };
}

/* =========================================================
   LaTeX studio
   ========================================================= */
let style = { ...DEFAULT_STYLE, ...prefs.get('style', {}) };
let results = null, studioOpen = false, converting = false, runId = 0, srcDirty = false;
const overrides = new Map(); // line key -> { kind, value }
function setProg(pct, text) { $('prog').hidden = false; $('progFill').style.width = pct + '%'; $('progText').textContent = text; }
function openStudio(on) { studioOpen = on; $('modal').classList.toggle('on', on); if (!on) { runId++; converting = false; closeEditor(); } }
$('closeModal').onclick = () => openStudio(false);
$('tabs').querySelectorAll('button').forEach(b => b.onclick = () => {
  const src = b.dataset.tab === 'source';
  $('tabs').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
  $('sourcePane').hidden = !src; $('previewPane').hidden = src;
});
$('styleBtn').onclick = () => { const on = !document.querySelector('.studio').classList.contains('styled'); document.querySelector('.studio').classList.toggle('styled', on); $('styleBtn').setAttribute('aria-expanded', on); prefs.set('styleOpen', on); refreshPreviewSoon(); };
function syncStyleUI() {
  document.querySelectorAll('[data-set]').forEach(g => g.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(style[g.dataset.set]) === b.dataset.v)));
  document.querySelectorAll('[data-toggle]').forEach(b => b.setAttribute('aria-pressed', !!style[b.dataset.toggle]));
  document.querySelector('.studio').classList.toggle('slides', style.format === 'slides');
  $('author').value = style.author || '';
}
document.querySelectorAll('[data-set]').forEach(g => g.querySelectorAll('button').forEach(b => b.onclick = () => {
  const key = g.dataset.set, old = style[key]; style[key] = b.dataset.v; prefs.set('style', style); syncStyleUI();
  if (key === 'mode' && old !== style[key] && results) { overrides.clear(); convertAll(); return; }
  regenerate();
}));
document.querySelectorAll('[data-toggle]').forEach(b => b.onclick = () => { style[b.dataset.toggle] = !style[b.dataset.toggle]; prefs.set('style', style); syncStyleUI(); regenerate(); });
$('author').addEventListener('input', () => { style.author = $('author').value; prefs.set('style', style); regenerate(); });

function finalItems() {
  if (!results) return [];
  return results.map(lines => lines.map(L => { const o = overrides.get(L.key); return o ? { ...L, ...o } : L; }));
}
function regenerate() {
  if (!results) return;
  const items = finalItems();
  if (srcDirty) toast('LaTeX rebuilt from your notes and style');
  srcDirty = false; $('src').value = buildTex(items, style, doc.title);
  refreshPreview(items);
}
let rp = 0;
function refreshPreviewSoon() { cancelAnimationFrame(rp); rp = requestAnimationFrame(() => results && refreshPreview(finalItems())); }
function refreshPreview(items) { renderPreview($('doc'), items, style, doc.title, { onLine: openEditor }); }
new ResizeObserver(refreshPreviewSoon).observe($('previewPane'));
$('src').addEventListener('input', () => { srcDirty = true; });

async function convertAll() {
  const plan = doc.pages.map(splitPage);
  const total = plan.reduce((a, ls) => a + ls.length, 0);
  if (!total) { toast('Write something first'); return; }
  const id = ++runId; converting = true; openStudio(true); syncStyleUI();
  results = plan.map(lines => lines.map(L => ({ key: L.key, kind: 'wait', value: '' })));
  regenerate();
  try {
    if (!status.math.ready) { setProg(status.math.pct || 0, 'Getting the reader ready…'); await mathReady(); }
    let done = 0;
    for (let pi = 0; pi < plan.length; pi++) for (let li = 0; li < plan[pi].length; li++) {
      if (id !== runId) return;
      setProg(Math.round(100 * done / total), `Reading page ${pi + 1} of ${plan.length} · line ${li + 1} of ${plan[pi].length}`);
      const L = plan[pi][li], r = await readLine(L, style.mode);
      if (id !== runId) return;
      results[pi][li] = { key: L.key, line: L, ...r }; done++;
      regenerate();
    }
    setProg(100, `Done · ${total} ${total === 1 ? 'line' : 'lines'} read. Tap any line to fix it.`);
  } catch (e) {
    console.error(e);
    setProg(0, status.math.error ? 'Could not download the reader. Check your connection and try again.' : 'Something went wrong. Try again.');
  } finally { if (id === runId) converting = false; }
}
$('convertAll').onclick = () => { closeAllPops(); convertAll(); };
if (prefs.get('styleOpen', innerWidth > 1000)) { document.querySelector('.studio').classList.add('styled'); $('styleBtn').setAttribute('aria-expanded', true); }

/* ---------- line editor ---------- */
let editor = null;
function closeEditor() { if (editor) { editor.remove(); editor = null; } }
function openEditor(pi, li) {
  closeEditor();
  const L = finalItems()[pi][li]; if (!L || L.kind === 'wait') return;
  const raw = results[pi][li];
  const box = document.createElement('div'); box.className = 'edit';
  box.innerHTML = `<div class="er"><div class="seg"><button data-k="math">Maths</button><button data-k="text">Text</button></div><span class="sp"></span><button class="link" data-a="reread">Read again</button></div>
    <textarea spellcheck="false" autocapitalize="off" autocorrect="off" aria-label="Edit line"></textarea>
    <div class="er"><button class="link" data-a="cancel">Cancel</button><span class="sp"></span><button class="btn pri" data-a="save" style="flex:0 0 auto;height:40px">Save</button></div>`;
  const ta = box.querySelector('textarea'); ta.value = L.value; let kind = L.kind;
  const sync = () => box.querySelectorAll('[data-k]').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === kind));
  box.querySelectorAll('[data-k]').forEach(b => b.onclick = async () => {
    if (b.dataset.k === kind) return; kind = b.dataset.k; sync();
    if (raw.line) { ta.value = 'Reading…'; try { const r = await readLine(raw.line, kind, kind); ta.value = r.value; kind = r.kind; sync(); } catch { ta.value = L.value; } }
  });
  box.querySelector('[data-a=reread]').onclick = async () => {
    if (!raw.line) return; mathCache.clear(); textCache.delete(raw.key);
    ta.value = 'Reading…'; try { const r = await readLine(raw.line, kind, kind); ta.value = r.value; } catch { ta.value = L.value; }
  };
  box.querySelector('[data-a=cancel]').onclick = closeEditor;
  box.querySelector('[data-a=save]').onclick = () => { overrides.set(L.key, { kind, value: ta.value.trim() }); closeEditor(); regenerate(); };
  sync(); document.querySelector('.studio').append(box); editor = box; ta.focus();
}

/* ---------- studio exports ---------- */
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('LaTeX copied'); }
  catch { const ta = $('src'); ta.focus(); ta.select(); try { document.execCommand('copy'); toast('LaTeX copied'); } catch { toast('Select the text to copy'); } }
}
$('copyAll').onclick = () => copyText($('src').value);
$('download').onclick = () => shareOrDownload(new Blob([$('src').value], { type: 'text/x-tex' }), safeName(doc.title) + '.tex');
$('overleaf').onclick = () => { $('olSnip').value = $('src').value; $('olForm').submit(); };
$('printPdf').onclick = () => {
  if (!results) return;
  renderPrint($('printRoot'), finalItems(), style, doc.title);
  setTimeout(() => window.print(), 60);
};

/* =========================================================
   Start
   ========================================================= */
penColor = prefs.get('pen', penColor); hlColor = prefs.get('hl', hlColor); penW = prefs.get('penW', 3.6); hlW = prefs.get('hlW', 24); penKind = prefs.get('penKind', 'fountain'); fingerDraws = prefs.get('finger', false);
buildThemeSwitches(); setTool('pen'); syncFinger(); syncUndo();
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme(prefs.get('theme', 'auto')));
{
  await store.getLib();
  const last = prefs.get('last', null);
  if (last && (await store.loadNb(last))) await openNotebook(last); else await renderHome();
}
window.__ink = { get doc() { return doc; }, splitPage, mathPixels, openNotebook, goHome, strokeTextScore, strongMath, wordy };
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});
