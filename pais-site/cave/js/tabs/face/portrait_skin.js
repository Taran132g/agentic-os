// Turns each photo's coarse redness and shine grids into bytes the portrait's shader can blend between.
// No page code here, so Node can check it.

const DIGITS = 35, USUAL = 0.5;  // a cell counts as usually visible when at least half the photos show it
const byte = share => Math.round(Math.min(1, Math.max(0, share)) * 255);
const readAt = (grid, i) => !grid || grid[i] === "-" ? null : parseInt(grid[i], 36) / DIGITS;

function meanAt(grids, i) {
  const seen = grids.map(g => readAt(g, i)).filter(v => v != null);
  return seen.length ? seen.reduce((a, b) => a + b, 0) / seen.length : 0;
}

const NEAR = [[0, 0, 4], [-1, 0, 2], [1, 0, 2], [0, -1, 2], [0, 1, 2], [-1, -1, 1], [1, -1, 1], [-1, 1, 1], [1, 1, 1]], FADE_CELLS = 3;
function around(values, size, i) {
  const x = i % size, y = Math.floor(i / size);
  return NEAR.map(([dx, dy, w]) => [x + dx, y + dy, w]).filter(([cx, cy]) => cx >= 0 && cy >= 0 && cx < size && cy < size)
    .map(([cx, cy, w]) => [values[cy * size + cx], w]);
}
const weighted = pairs => pairs.reduce((sum, [v, w]) => sum + (v ?? 0) * w, 0) / (pairs.reduce((sum, [, w]) => sum + w, 0) || 1);

/** Seen cells are evened out with their seen neighbors. Unseen skin is plain, reached over a few cells instead of a hard edge. */
function softened(values, size) {
  const seen = values.map((v, i) => v == null ? null : weighted(around(values, size, i).filter(([n]) => n != null)));
  return Array.from({ length: FADE_CELLS }).reduce(now => now.map((v, i) => values[i] == null ? weighted(around(now, size, i)) : v), seen);
}

/** One layer per photo and the average of them all last. Red channel: redness, green: shine. */
export function skinLayers({ grid, red, shine }) {
  const cells = grid * grid, photos = shine.length, data = new Uint8Array(cells * 4 * (photos + 1)), every = Array.from({ length: cells }, (_, i) => i);
  for (let p = 0; p <= photos; p++) {
    const [redness, shiny] = [red, shine].map(grids => softened(every.map(i => p === photos ? meanAt(grids, i) : readAt(grids[p], i)), grid));
    for (const i of every) data.set([byte(redness[i]), byte(shiny[i]), 0, 255], (p * cells + i) * 4);
  }
  return { size: grid, layers: photos + 1, data };
}

/** Share of the usually visible skin that this photo shows. */
export function visibleShare({ shine }, photo) {
  const now = shine[photo], usual = [...(shine.find(Boolean) || "")].map((_, i) => shine.filter(g => readAt(g, i) != null).length >= shine.length * USUAL);
  const all = usual.filter(Boolean).length;
  return all ? usual.filter((u, i) => u && readAt(now, i) != null).length / all : 0;
}

const WHITE = [0.95047, 1, 1.08883];
const TO_XYZ = [[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.072175], [0.0193339, 0.119192, 0.9503041]];
const FROM_XYZ = [[3.2404542, -1.5371385, -0.4985314], [-0.969266, 1.8760108, 0.041556], [0.0556434, -0.2040259, 1.0572252]];
const times = (matrix, v) => matrix.map(row => row.reduce((sum, c, i) => sum + c * v[i], 0));
const toLinear = c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const fromLinear = c => c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
const labCurve = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
const labCurveBack = t => t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787;

/** A color moved by [lighter, redder, yellower] in CIELAB, the units skin-tracker measures redness in. Shares of 1 in and out. */
export function shiftColor(rgb, [dl, da, db]) {
  const [x, y, z] = times(TO_XYZ, rgb.map(toLinear)).map((v, i) => labCurve(v / WHITE[i]));
  const fy = y + dl / 116, moved = [fy + (x - y) + da / 500, fy, fy - (y - z) - db / 200];
  return times(FROM_XYZ, moved.map((v, i) => labCurveBack(v) * WHITE[i])).map(c => fromLinear(Math.min(1, Math.max(0, c))));
}
