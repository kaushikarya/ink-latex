// Splitting a handwritten page into lines, and each line into pieces.
// Works in page units. Lines are found from gaps in the ink, then pieces of one
// expression that got separated (fraction parts, limits, dots, super/subscript rows) are joined back.

export function bbox(strokes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) for (const [x, y] of s.pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const h = 1.5; return { x0: x0 - h, y0: y0 - h, x1: x1 + h, y1: y1 + h };
}
export const keyOf = strokes => strokes.map(s => s.pts.length + ':' + s.pts[0][0] + ',' + s.pts[0][1] + ':' + s.pts[s.pts.length - 1][0]).join('|');

const median = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };

export function splitPage(page) {
  const strokes = page.strokes.filter(s => s.t !== 'hl');
  if (!strokes.length) return [];
  const items = strokes.map(s => { const b = bbox([s]); return { s, b, w: b.x1 - b.x0, h: b.y1 - b.y0 }; });
  const med = median(items.map(i => Math.max(i.w, i.h)).filter(v => v > 8)) || 24;   // typical symbol size
  const isBar = i => i.h < .3 * med && i.w > .7 * med;

  // 1) bands: runs of rows that have ink, separated by any clear gap
  items.sort((a, b) => a.b.y0 - b.b.y0);
  let bands = [];
  for (const it of items) {
    const B = bands[bands.length - 1];
    if (B && it.b.y0 <= B.y1 + .5) { B.items.push(it); B.y1 = Math.max(B.y1, it.b.y1); }
    else bands.push({ y0: it.b.y0, y1: it.b.y1, items: [it] });
  }
  const ext = B => { let x0 = Infinity, x1 = -Infinity; for (const i of B.items) { x0 = Math.min(x0, i.b.x0); x1 = Math.max(x1, i.b.x1); } B.x0 = x0; B.x1 = x1; return B; };
  bands.forEach(ext);
  const within = (B, x0, x1, frac) => { // share of B's ink width lying inside [x0,x1]
    let inside = 0, total = 0; for (const i of B.items) { total += i.w + 1; inside += Math.max(0, Math.min(i.b.x1, x1) - Math.max(i.b.x0, x0)) + (i.b.x0 >= x0 && i.b.x1 <= x1 ? 1 : 0); }
    return inside / total >= frac;
  };
  const merge = (i, j) => { const A = bands[i], B = bands[j]; A.items.push(...B.items); A.y0 = Math.min(A.y0, B.y0); A.y1 = Math.max(A.y1, B.y1); ext(A); bands.splice(j, 1); };

  // 2a) fraction bars: a flat stroke with ink right above AND right below it, inside its width.
  //     (a minus or equals sign has nothing stacked on it; another line's ink is never inside both sides)
  const bandOf = new Map(); bands.forEach(B => B.items.forEach(it => bandOf.set(it, B)));
  for (const bar of items) {
    if (!(bar.w > .8 * med && bar.h < Math.max(.3 * med, .16 * bar.w))) continue;
    const cx0 = bar.b.x0 - .1 * bar.w, cx1 = bar.b.x1 + .1 * bar.w, reach = .9 * med;
    const inside = it => { const c = (it.b.x0 + it.b.x1) / 2; return it !== bar && c > cx0 && c < cx1 && it.w < 1.05 * bar.w; };
    const above = items.filter(it => inside(it) && it.b.y1 <= bar.b.y0 + .2 * med && bar.b.y0 - it.b.y1 < reach && !(it.h < .3 * med && it.w > .5 * med));
    const below = items.filter(it => inside(it) && it.b.y0 >= bar.b.y1 - .2 * med && it.b.y0 - bar.b.y1 < reach && !(it.h < .3 * med && it.w > .5 * med));
    if (!above.length || !below.length) continue;
    // join every band touched by the bar, its numerator and its denominator
    const touched = new Set([bandOf.get(bar), ...above.map(it => bandOf.get(it)), ...below.map(it => bandOf.get(it))]);
    if (touched.size < 2) continue;
    const keep = [...touched].sort((p, q) => p.y0 - q.y0)[0];
    for (const T of touched) if (T !== keep) { keep.items.push(...T.items); keep.y0 = Math.min(keep.y0, T.y0); keep.y1 = Math.max(keep.y1, T.y1); T.items.forEach(it => bandOf.set(it, keep)); T.dead = true; }
    ext(keep);
  }
  bands = bands.filter(B => !B.dead).sort((p, q) => p.y0 - q.y0);
  // bands that now overlap vertically are one line
  const merged = [];
  for (const B of bands) { const P = merged[merged.length - 1]; if (P && B.y0 < P.y1 - .25 * Math.min(P.y1 - P.y0, B.y1 - B.y0)) { P.items.push(...B.items); P.y1 = Math.max(P.y1, B.y1); ext(P); } else merged.push(B); }
  bands = merged;

  // 2b) small pieces that belong to a neighbouring line
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < bands.length && !changed; i++) {
      const B = bands[i], up = bands[i - 1], dn = bands[i + 1], h = B.y1 - B.y0, w = B.x1 - B.x0;
      const gapUp = up ? B.y0 - up.y1 : Infinity, gapDn = dn ? dn.y0 - B.y1 : Infinity;
      // dots and tiny marks (i, j, dot accents, decimal points): join the closest neighbour
      if (h < .35 * med && w < .6 * med) {
        if (dn && gapDn < med && (gapDn <= gapUp || !up)) { merge(i, i + 1); changed = true; break; }
        if (up && gapUp < .8 * med) { merge(i - 1, i); changed = true; break; }
      }
      // limits under/over a big operator (sum, integral, product): join the operator's line
      const bigNear = (N, gap) => N && gap < .8 * med && B.items.length <= 6 && N.items.some(it => it.h > 1.25 * med && B.x0 > it.b.x0 - .6 * med && B.x1 < it.b.x1 + .6 * med && Math.abs((B.x0 + B.x1) / 2 - (it.b.x0 + it.b.x1) / 2) < .6 * Math.max(it.w, w));
      { const u = bigNear(up, gapUp), d = bigNear(dn, gapDn);
        if (u && (!d || gapUp <= gapDn)) { merge(i - 1, i); changed = true; break; }
        if (d) { merge(i, i + 1); changed = true; break; } }
      // a small row tucked against a wider line (limits under lim/sum, raised or lowered bits)
      const sym = median(B.items.map(i => Math.max(i.w, i.h)).filter(v => v > 4)) || med;
      const small = sym < .8 * med || h < .6 * med;
      if (small) {
        const d = dn && gapDn < .8 * med && within(B, dn.x0, dn.x1, .9) && w < .75 * (dn.x1 - dn.x0);
        const u = up && gapUp < .8 * med && within(B, up.x0, up.x1, .9) && w < .75 * (up.x1 - up.x0);
        if (u && (!d || gapUp <= gapDn)) { merge(i - 1, i); changed = true; break; }
        if (d) { merge(i, i + 1); changed = true; break; }
      }
    }
  }

  // 3) pieces inside a line: split where there is a wide horizontal gap
  const gapX = Math.max(70, Math.min(200, med * 3.5));
  return bands.map(L => {
    const its = [...L.items].sort((a, b) => a.b.x0 - b.b.x0), chunks = [];
    for (const it of its) {
      const C = chunks[chunks.length - 1];
      if (C && it.b.x0 <= C.x1 + gapX) { C.strokes.push(it.s); C.x1 = Math.max(C.x1, it.b.x1); } else chunks.push({ x1: it.b.x1, strokes: [it.s] });
    }
    const all = L.items.map(it => it.s);
    return { strokes: all, chunks: chunks.map(c => c.strokes), aspect: (L.x1 - L.x0) / Math.max(1, L.y1 - L.y0), key: keyOf(all) };
  });
}
