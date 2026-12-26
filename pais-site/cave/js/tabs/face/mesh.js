// Turns a low-poly face into a smooth mask: two rounds of Loop subdivision, region weights,
// normals, a cavity map for shading, and a rim so it reads as an object with thickness.
import { REGION_IDS, POSITIONS, LAYOUT, TRIANGLES, TRIANGLE_REGION } from "./base_mesh.js";

const ROUNDS = 2, BORDER_ROUNDS = 7;
const RIM_STEPS = [[0.1, 0.18], [0.02, 0.62], [-0.25, 1.25]];  // [cm outward, cm back] for each ring behind the edge
const UNITS_PER_CM = 1000, LAYOUT_UNITS = 10000;
const MIDLINE_IDS = ["forehead", "nose"];

/** Landmarks the shape numbers are measured between (same ones skin-tracker uses). `eyes` is the fixed ruler. */
export const SPANS = { eyes: [33, 263], cheek: [132, 361], jaw: [172, 397] };

const edgeKey = (a, b) => a < b ? a * 1e6 + b : b * 1e6 + a;

/** Every edge with the corner opposite it in each neighbouring triangle; one corner means it is on the outline. */
function edgeMap(tris) {
  const edges = new Map();
  for (let t = 0; t < tris.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = tris[t + k], b = tris[t + (k + 1) % 3], key = edgeKey(a, b);
      const edge = edges.get(key);
      if (edge) edge.opposite.push(tris[t + (k + 2) % 3]);
      else edges.set(key, { a, b, opposite: [tris[t + (k + 2) % 3]] });
    }
  }
  return edges;
}

function neighbours(count, edges) {
  const all = Array.from({ length: count }, () => []), outline = Array.from({ length: count }, () => []);
  for (const { a, b, opposite } of edges.values()) {
    all[a].push(b); all[b].push(a);
    if (opposite.length === 1) { outline[a].push(b); outline[b].push(a); }
  }
  return { all, outline };
}

const mix = (points, terms) => [0, 1, 2].map(k => terms.reduce((sum, [i, w]) => sum + points[i][k] * w, 0));

/** Loop's rule for a corner that already exists. */
function movedCorner(points, i, near) {
  const edge = near.outline[i];
  if (edge.length === 2) return mix(points, [[i, 0.75], [edge[0], 0.125], [edge[1], 0.125]]);
  const n = near.all[i].length, beta = n === 3 ? 3 / 16 : 3 / (8 * n);
  return mix(points, [[i, 1 - n * beta], ...near.all[i].map(j => [j, beta])]);
}

function movedMiddle(points, { a, b, opposite }) {
  if (opposite.length < 2) return mix(points, [[a, 0.5], [b, 0.5]]);
  return mix(points, [[a, 0.375], [b, 0.375], [opposite[0], 0.125], [opposite[1], 0.125]]);
}

/** One round: each triangle becomes four. Original corners keep their index, so landmarks still work after. */
function subdivide({ points, flat, tris, region }) {
  const edges = edgeMap(tris), near = neighbours(points.length, edges), middle = new Map();
  const nextPoints = points.map((_, i) => movedCorner(points, i, near)), nextFlat = flat.slice();
  for (const [key, edge] of edges) {
    middle.set(key, nextPoints.length);
    nextPoints.push(movedMiddle(points, edge));
    nextFlat.push([0, 1].map(k => (flat[edge.a][k] + flat[edge.b][k]) / 2));
  }
  const nextTris = [], nextRegion = [];
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
    const [ab, bc, ca] = [middle.get(edgeKey(a, b)), middle.get(edgeKey(b, c)), middle.get(edgeKey(c, a))];
    nextTris.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    const r = region[t / 3];
    nextRegion.push(r, r, r, r);
  }
  return { points: nextPoints, flat: nextFlat, tris: nextTris, region: nextRegion };
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = v => { const l = Math.hypot(...v) || 1; return v.map(c => c / l); };

function normalsOf(points, tris) {
  const sums = points.map(() => [0, 0, 0]);
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
    const n = cross(sub(points[b], points[a]), sub(points[c], points[a]));
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) sums[i][k] += n[k];
  }
  return sums.map(unit);
}

function smooth(values, near, rounds) {
  let out = values;
  for (let r = 0; r < rounds; r++) {
    const from = out;
    out = from.map((v, i) => v.map((c, k) => (c + near[i].reduce((s, j) => s + from[j][k], 0) / near[i].length) / 2));
  }
  return out;
}

/** How much of each corner belongs to each of the six regions, softened so the borders curve instead of zigzag. */
function regionWeights(count, tris, region, near) {
  const sums = Array.from({ length: count }, () => new Array(REGION_IDS.length + 1).fill(0));
  region.forEach((r, t) => {
    for (let k = 0; k < 3; k++) {
      const row = sums[tris[t * 3 + k]];
      row[REGION_IDS.length] += 1;
      if (r >= 0) row[r] += 1;
    }
  });
  return smooth(sums.map(row => row.slice(0, REGION_IDS.length).map(v => v / row[REGION_IDS.length])), near, BORDER_ROUNDS);
}

/** Above 0 in creases (beside the nose, eye sockets, between the lips), below 0 on ridges. */
function cavityOf(points, normals, near) {
  const raw = points.map((p, i) => {
    const mean = [0, 1, 2].map(k => near[i].reduce((s, j) => s + points[j][k], 0) / near[i].length);
    const reach = near[i].reduce((s, j) => s + Math.hypot(...sub(points[j], p)), 0) / near[i].length;
    return [sub(mean, p).reduce((s, d, k) => s + d * normals[i][k], 0) / (reach || 1)];
  });
  return smooth(raw, near, 2).map(v => v[0]);
}

/** The outline as an ordered loop of corner indices. */
function outlineLoop(outline) {
  const start = outline.findIndex(n => n.length === 2), loop = [start];
  let previous = -1, at = start;
  for (;;) {
    const next = outline[at].find(i => i !== previous && (i !== start || loop.length > 2));
    if (next === undefined || next === start) return loop;
    loop.push(next);
    previous = at; at = next;
  }
}

function addRim(mesh, outline) {
  const loop = outlineLoop(outline), n = loop.length;
  const middle = [0, 1].map(k => loop.reduce((s, i) => s + mesh.points[i][k], 0) / n);
  let ring = loop;
  for (const [out, back] of RIM_STEPS) {
    const first = mesh.points.length;
    for (const i of loop) {
      const p = mesh.points[i], away = unit([p[0] - middle[0], p[1] - middle[1], 0]);
      mesh.points.push([p[0] + away[0] * out, p[1] + away[1] * out, p[2] - back]);
      mesh.normals.push(unit([away[0], away[1], out > 0.05 ? 0.45 : -0.1]));
      mesh.flat.push(mesh.flat[i]);
      mesh.weights.push(new Array(REGION_IDS.length).fill(0));
      mesh.cavity.push(0);
    }
    const before = ring, next = loop.map((_, k) => first + k);
    next.forEach((v, k) => {
      const m = (k + 1) % n;
      mesh.tris.push(before[k], v, before[m], before[m], v, next[m]);
    });
    ring = next;
  }
}

/** Where a point on the flat face map (0 to 1 each way) lands on the mask, or null when it is off the face. */
function locator({ points, flat, tris, normals }, faceTris) {
  return (x, y) => {
    for (let t = 0; t < faceTris; t += 3) {
      const ids = [tris[t], tris[t + 1], tris[t + 2]], [a, b, c] = ids.map(i => flat[i]);
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (Math.abs(area) < 1e-12) continue;
      const v = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / area;
      const w = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / area;
      if (v < -1e-6 || w < -1e-6 || v + w > 1 + 1e-6) continue;
      const share = [[ids[0], 1 - v - w], [ids[1], v], [ids[2], w]];
      return { point: mix(points, share), normal: unit(mix(normals, share)) };
    }
    return null;
  };
}

/** The spot on the skin nearest each region's middle that still faces forward, for labels and leader lines.
 *  The forehead and nose sit on the midline, so their labels hold on whichever way the mask turns. */
function anchorsOf({ points, normals, weights }) {
  return Object.fromEntries(REGION_IDS.map((id, r) => {
    const reach = MIDLINE_IDS.includes(id) ? 0.15 : Infinity;
    const inside = points.map((_, i) => i).filter(i => weights[i][r] > 0.6 && normals[i][2] > 0.5 && Math.abs(points[i][0]) < reach);
    const middle = [0, 1, 2].map(k => inside.reduce((s, i) => s + points[i][k], 0) / inside.length);
    const near = inside.reduce((best, i) => Math.hypot(...sub(points[i], middle)) < Math.hypot(...sub(points[best], middle)) ? i : best, inside[0]);
    return [id, { point: points[near], normal: normals[near] }];
  }));
}

const triples = (list, scale, size) => Array.from({ length: list.length / size }, (_, i) => Array.from({ length: size }, (_, k) => list[i * size + k] / scale));

/** Everything the renderer and labels need. Positions are in cm: x right, y up, z toward the viewer.
 *  `shape` is thousandths of a cm for each landmark, in the order of `POSITIONS`; leave it out for the generic face. */
export function buildMesh(shape = POSITIONS) {
  let mesh = { points: triples(shape, UNITS_PER_CM, 3), flat: triples(LAYOUT, LAYOUT_UNITS, 2), tris: TRIANGLES, region: TRIANGLE_REGION };
  const coarse = { tris: TRIANGLES, region: TRIANGLE_REGION };
  for (let i = 0; i < ROUNDS; i++) mesh = subdivide(mesh);
  const near = neighbours(mesh.points.length, edgeMap(mesh.tris));
  const normals = normalsOf(mesh.points, mesh.tris);
  mesh = { ...mesh, normals, cavity: cavityOf(mesh.points, normals, near.all), weights: regionWeights(mesh.points.length, mesh.tris, mesh.region, near.all) };
  const faceTris = mesh.tris.length, facePoints = mesh.points.length, anchors = anchorsOf(mesh);
  addRim(mesh, near.outline);
  return {
    points: mesh.points, anchors, coarse,
    positions: new Float32Array(mesh.points.flat()), normals: new Float32Array(mesh.normals.flat()), cavity: new Float32Array(mesh.cavity),
    weightsA: new Float32Array(mesh.weights.flatMap(w => w.slice(0, 3))), weightsB: new Float32Array(mesh.weights.flatMap(w => w.slice(3, 6))),
    flat: new Float32Array(mesh.flat.flat()), rim: new Float32Array(mesh.points.map((_, i) => i < facePoints ? 0 : 1)),
    indices: new Uint16Array(mesh.tris), locate: locator(mesh, faceTris),
  };
}
