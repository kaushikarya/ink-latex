// Shared preprocessing, a port of Texo-web's imageProcessor.ts.
// Input: greyscale pixels (0 = black ink, 255 = white paper), width, height.
// Output: Float32Array of 384*384 normalised values for the model.
export const SIZE = 384;
const MEAN = 0.7931, STD = 0.1738;

export function preprocessGrey(grey, w, h) {
  // 1. Invert if the image looks like light ink on dark paper
  let dark = 0;
  for (let i = 0; i < grey.length; i++) if (grey[i] < 200) dark++;
  let g = grey;
  if (dark >= grey.length - dark) {
    g = new Uint8ClampedArray(grey.length);
    for (let i = 0; i < grey.length; i++) g[i] = 255 - grey[i];
  }
  // 2. Crop to the ink
  let mx = -Infinity, mn = Infinity;
  for (let i = 0; i < g.length; i++) { if (g[i] > mx) mx = g[i]; if (g[i] < mn) mn = g[i]; }
  let x0 = 0, y0 = 0, x1 = w - 1, y1 = h - 1;
  if (mx !== mn) {
    let minX = w, minY = h, maxX = 0, maxY = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = ((g[y * w + x] - mn) / (mx - mn)) * 255;
      if (v < 200) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    }
    if (maxX > minX && maxY > minY) { x0 = minX; y0 = minY; x1 = maxX; y1 = maxY; }
  }
  const cw = x1 - x0, ch = y1 - y0; // Texo crops width = max-min (exclusive of last px)
  // 3. Fit inside 384x384, keep aspect
  let scale = SIZE / Math.min(cw, ch);
  let nw = Math.round(cw * scale), nh = Math.round(ch * scale);
  if (nw > SIZE || nh > SIZE) { const r = Math.min(SIZE / nw, SIZE / nh); nw = Math.round(nw * r); nh = Math.round(nh * r); }
  nw = Math.max(1, nw); nh = Math.max(1, nh);
  // area-average resample (good for shrinking), bilinear-ish for growing
  const out = new Float32Array(SIZE * SIZE); // padded with 0 (black), as in Texo
  const padX = Math.floor((SIZE - nw) / 2), padY = Math.floor((SIZE - nh) / 2);
  const sx = cw / nw, sy = ch / nh;
  for (let y = 0; y < nh; y++) {
    const fy0 = y0 + y * sy, fy1 = fy0 + sy;
    for (let x = 0; x < nw; x++) {
      const fx0 = x0 + x * sx, fx1 = fx0 + sx;
      let sum = 0, wsum = 0;
      const iy0 = Math.floor(fy0), iy1 = Math.max(iy0 + 1, Math.ceil(fy1));
      const ix0 = Math.floor(fx0), ix1 = Math.max(ix0 + 1, Math.ceil(fx1));
      for (let yy = iy0; yy < iy1; yy++) {
        const wy = Math.min(fy1, yy + 1) - Math.max(fy0, yy) || 1;
        const cy = Math.min(h - 1, yy);
        for (let xx = ix0; xx < ix1; xx++) {
          const wx = Math.min(fx1, xx + 1) - Math.max(fx0, xx) || 1;
          const ww = Math.max(wx, 1e-3) * Math.max(wy, 1e-3);
          sum += g[cy * w + Math.min(w - 1, xx)] * ww; wsum += ww;
        }
      }
      out[(y + padY) * SIZE + (x + padX)] = sum / wsum;
    }
  }
  // 4. Normalise
  for (let i = 0; i < out.length; i++) out[i] = (out[i] / 255 - MEAN) / STD;
  return out;
}
