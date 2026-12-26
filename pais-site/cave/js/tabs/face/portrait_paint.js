// Paints the features that have no shape of their own on the mesh (eyes, brows, lips, nostrils, beard) onto the flat
// face layout. Everything is drawn from landmarks, four flat colors and a coarse hair grid. No photo is involved.
import { LAYOUT } from "./base_mesh.js";

const SIZE = 1024, DETAIL = 2, LAYOUT_UNITS = 10000, SEED = 7;  // drawn in 1024 units on a sheet twice as fine
const BROW_STROKES = 5200, BEARD_STROKES = 60000, BEARD_TOP = 0.56, HAIR_FLOOR = 0.04;
const BROW_RANGE = [0.27, 0.64], BEARD_RANGE = [0.12, 0.86];    // the hair share drawn as bare skin, and as full hair
const SHADE_SIZE = 128, BEARD_SHADE = 0.62, BROW_SHADE = 0.6;  // the soft tone under the hairs
const EYES = [
  { upper: [33, 246, 161, 160, 159, 158, 157, 173, 133], lower: [133, 155, 154, 153, 145, 144, 163, 7, 33], crease: [247, 30, 29, 27, 28, 56, 190], side: -1 },
  { upper: [263, 466, 388, 387, 386, 385, 384, 398, 362], lower: [362, 382, 381, 380, 374, 373, 390, 249, 263], crease: [467, 260, 259, 257, 258, 286, 414], side: 1 },
];
const BROW_AREA = { left: 0.19, right: 0.485, top: 0.2, bottom: 0.36 };  // the right brow; the left one mirrors it
const LIPS_OUTER = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
const LIPS_LINE = [61, 78, 81, 13, 311, 308, 291], LIPS_UPPER = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 308, 311, 13, 81, 78];
const LIP_COVER = 0.52;  // some skin shows through, or it looks like lipstick
const NOSTRILS = [[79, 20, 60, 166], [309, 250, 290, 392]];

const at = i => [LAYOUT[2 * i] / LAYOUT_UNITS * SIZE, LAYOUT[2 * i + 1] / LAYOUT_UNITS * SIZE];
const rgba = (hex, alpha) => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(" ")} / ${alpha})`;

/** The same sequence every time, so the hairs don't jump between visits. */
function randomFrom(seed) {
  let a = seed;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function sheet(size) {
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
  canvas.width = canvas.height = size;
  ctx.scale(size / SIZE, size / SIZE);
  return [canvas, ctx];
}

/** Soft edges, by painting small and scaling up, because Safari has no canvas blur. */
function softly(ctx, shrink, paint) {
  const [small, smallCtx] = sheet(SIZE / shrink);
  paint(smallCtx);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small, 0, 0, SIZE, SIZE);
}

/** A smooth curve through the points. */
function curve(ctx, points, closed = false) {
  const n = points.length, pick = i => closed ? points[(i + n) % n] : points[Math.min(n - 1, Math.max(0, i))];
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [p0, p1, p2, p3] = [pick(i - 1), pick(i), pick(i + 1), pick(i + 2)];
    ctx.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
  }
  if (closed) ctx.closePath();
}

function line(ctx, ids, color, width, lift = 0) {
  curve(ctx, ids.map(at).map(([x, y]) => [x, y - lift]));
  Object.assign(ctx, { strokeStyle: color, lineWidth: width, lineCap: "round" });
  ctx.stroke();
}

function disc(ctx, x, y, rx, ry, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

function paintEye(ctx, eye, iris, tones) {
  const ring = [...eye.upper, ...eye.lower.slice(1, -1)].map(at), [x, y, rx, ry] = iris.map(v => v * SIZE);
  ctx.save();
  curve(ctx, ring, true);
  ctx.fillStyle = "#d8cdc1";
  ctx.fill();
  ctx.clip();
  disc(ctx, x, y, rx, ry, "#1d1614");
  disc(ctx, x, y, rx * 0.9, ry * 0.9, tones.iris);
  disc(ctx, x, y + ry * 0.35, rx * 0.62, ry * 0.42, "rgb(120 84 62 / 0.28)");
  disc(ctx, x, y, rx * 0.42, ry * 0.42, "#0d0a09");
  disc(ctx, x - rx * 0.34, y - ry * 0.34, rx * 0.17, ry * 0.17, "rgb(255 255 255 / 0.9)");
  line(ctx, eye.upper, "rgb(40 22 16 / 0.4)", 13);  // the lid's shadow on the eye
  ctx.restore();
  softly(ctx, 4, small => line(small, eye.crease.slice(1), "rgb(70 38 28 / 0.42)", 6));
  line(ctx, eye.lower, "rgb(92 50 40 / 0.45)", 2.2);
  line(ctx, eye.upper, "rgb(34 22 18 / 0.92)", 3.6);
}

function fillShape(ctx, ids, color) {
  curve(ctx, ids.map(at), true);
  ctx.fillStyle = color;
  ctx.fill();
}

function paintLips(ctx, tones) {
  softly(ctx, 4, small => {
    fillShape(small, LIPS_OUTER, rgba(tones.lips, LIP_COVER));
    fillShape(small, LIPS_UPPER, "rgb(50 16 16 / 0.16)");
  });
  line(ctx, LIPS_LINE, "rgb(48 20 18 / 0.8)", 3.4);
}

const paintNostrils = ctx => softly(ctx, 4, small => { for (const ids of NOSTRILS) fillShape(small, ids, "rgb(38 18 14 / 0.9)"); });

/** How much hair sits at a spot on the layout, 0 to 1. Both sides are averaged, because one was lit harder in the photos. */
function hairField({ hair, grid }) {
  const cell = (cx, cy) => {
    const x = Math.min(grid - 1, Math.max(0, cx)), y = Math.min(grid - 1, Math.max(0, cy)), read = c => parseInt(hair[y * grid + c], 36) / 35 || 0;
    return (read(x) + read(grid - 1 - x)) / 2;
  };
  return (px, py) => {
    const x = px / SIZE * grid - 0.5, y = py / SIZE * grid - 0.5, i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j;
    return (cell(i, j) * (1 - u) + cell(i + 1, j) * u) * (1 - v) + (cell(i, j + 1) * (1 - u) + cell(i + 1, j + 1) * u) * v;
  };
}

const ramp = ([low, high], v) => { const t = Math.min(1, Math.max(0, (v - low) / (high - low))); return t * t * (3 - 2 * t); };

/** A soft tone under the hairs, so they read as a beard and not as separate lines. */
function shade(ctx, color, amount) {
  const [small, smallCtx] = sheet(SHADE_SIZE), image = smallCtx.createImageData(SHADE_SIZE, SHADE_SIZE), step = SIZE / SHADE_SIZE;
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  for (let i = 0; i < SHADE_SIZE ** 2; i++) image.data.set([r, g, b, 255 * amount((i % SHADE_SIZE + 0.5) * step, (Math.floor(i / SHADE_SIZE) + 0.5) * step)], i * 4);
  smallCtx.putImageData(image, 0, 0);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small, 0, 0, SIZE, SIZE);
}

function hairStroke(ctx, [x, y], angle, length, width, color) {
  const bend = angle + 0.35, tip = [x + Math.cos(angle) * length, y + Math.sin(angle) * length];
  Object.assign(ctx, { strokeStyle: color, lineWidth: width, lineCap: "round" });
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(x + Math.cos(bend) * length * 0.5, y + Math.sin(bend) * length * 0.5, ...tip);
  ctx.stroke();
}

/** Brow hairs stand up at the inner end and lie flat toward the temple. `side` is -1 for the right brow. */
function paintBrow(ctx, side, tones, thickness, random) {
  const { left, right, top, bottom } = BROW_AREA;
  for (let i = 0; i < BROW_STROKES; i++) {
    const inward = random(), across = left + inward * (right - left), y = (top + random() * (bottom - top)) * SIZE;
    const x = (side < 0 ? across : 1 - across) * SIZE;
    if (random() > thickness(x, y)) continue;
    const lean = inward ** 2.4 * 1.15 - 0.1, angle = (side < 0 ? Math.PI + lean : -lean) + (random() - 0.5) * 0.3;
    hairStroke(ctx, [x, y], angle, 13 + random() * 12, 0.9 + random() * 1.1, rgba(tones.hair, 0.5 + random() * 0.45));
  }
}

/** Everything but the beard. Clear where bare skin shows. */
export function paintFeatures(likeness) {
  const [canvas, ctx] = sheet(SIZE * DETAIL), random = randomFrom(SEED), density = hairField(likeness);
  const brows = (x, y) => y < BEARD_TOP * SIZE ? ramp(BROW_RANGE, density(x, y)) : 0;
  shade(ctx, likeness.tones.hair, (x, y) => brows(x, y) * BROW_SHADE);
  paintNostrils(ctx);
  paintLips(ctx, likeness.tones);
  EYES.forEach((eye, i) => paintEye(ctx, eye, likeness.irises[i], likeness.tones));
  for (const side of [-1, 1]) paintBrow(ctx, side, likeness.tones, brows, random);
  return canvas;
}

/** Hairs fall away from the middle of the face, more so toward the jaw's corners. */
function beardAngle(x, random) {
  const side = (x / SIZE - 0.5) * 2;
  return Math.PI / 2 - side * 0.75 + (random() - 0.5) * 0.5;
}

/** The beard at its fullest, on its own sheet, so each photo can show its own amount. */
export function paintBeard(likeness) {
  const [canvas, ctx] = sheet(SIZE * DETAIL), random = randomFrom(SEED + 1), density = hairField(likeness);
  const thickness = (x, y) => y < BEARD_TOP * SIZE ? 0 : ramp(BEARD_RANGE, density(x, y));
  shade(ctx, likeness.tones.hair, (x, y) => thickness(x, y) * BEARD_SHADE);
  for (let i = 0; i < BEARD_STROKES; i++) {
    const x = random() * SIZE, y = (BEARD_TOP + random() * (1 - BEARD_TOP)) * SIZE, d = thickness(x, y);
    if (d < HAIR_FLOOR || random() > d) continue;
    hairStroke(ctx, [x, y], beardAngle(x, random), 7 + random() * 8, 0.6 + random() * 0.7, rgba(likeness.tones.hair, 0.3 + (0.25 + random() * 0.4) * d));
  }
  ctx.globalCompositeOperation = "destination-out";  // keep the lips clear
  softly(ctx, 4, small => fillShape(small, LIPS_OUTER, "#000"));
  return canvas;
}
