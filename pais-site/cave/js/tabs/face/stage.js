// The stage: a plaster mask on a museum wall. Exterior colors its surface by region; Interior draws it like an
// architect's elevation, with width lines. This mask is a generic face; the one shaped like Taran is in portrait.js.
import { h } from "../../ui.js";
import { buildMesh, SPANS } from "./mesh.js";
import { createRenderer } from "./renderer.js";
import { createGlide } from "./glide.js";
import { MAX_TURN, handleHands, turnText } from "./hands.js";
import { MASK_COLORS, clay } from "./palette.js";
import { REGIONS, REGION_IDS } from "./readings.js";

const RAD = Math.PI / 180, REST_TURN = 0, INTRO_TURN = 38, NARROW_PX = 560, WIDTH_DRAWN = 2, LABEL_FACING = 0.15;
const FRAME = { exterior: [11.5, -0.55], interior: [12.7, -1.35] };  // [half height in cm, height at the middle]
const DIMENSIONS = { eyes: 0.055, jaw: 0.885, cheek: 0.96 };          // where each width line sits, as a share of the wall
const CHANNELS = [["yaw", 1], ["frame", 2], ["width", 2], ["showFill", 1], ["contours", 1], ["spotAlpha", 1], ["fill", 18], ["seen", 6], ["gloss", 6], ["grain", 6], ["picked", 6]];

const pack = look => CHANNELS.flatMap(([key]) => look[key]);
function unpack(values) {
  let at = 0;
  return Object.fromEntries(CHANNELS.map(([key, size]) => { const part = values.slice(at, at += size); return [key, size === 1 ? part[0] : part]; }));
}

let shared;
/** One mask for the whole visit: browsers cap how many WebGL canvases a page may open. Null when WebGL is missing. */
function model() {
  if (shared !== undefined) return shared;
  try {
    const canvas = h("canvas", { class: "fd-canvas", "aria-hidden": "true" }), mesh = buildMesh(), renderer = createRenderer(canvas, mesh);
    shared = renderer && { canvas, mesh, renderer };
  } catch (err) {
    console.error("The 3D mask could not start", err);
    shared = null;
  }
  return shared;
}

function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

/** The same widening the shader does, so labels stay on the skin. */
function widen([x, y, z], [cheek, jaw]) {
  const step = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const down = step(-6.1, -2.9, y), low = jaw + (cheek - jaw) * down;
  const reach = (1 - step(-1.6, 2.4, y)) * step(1.6, 5.4, Math.abs(x));
  return [x * (1 + (low - 1) * reach), y, z];
}

const drawnWidth = value => value == null ? 1 : 1 + (value / 100 - 1) * WIDTH_DRAWN;
const each = make => REGION_IDS.map(make);

/** What the mask should look like for the current view, before easing. */
function lookFor(view, yaw, hovered) {
  const inside = view.mode === "interior", dots = view.dots && !inside;
  const share = each(id => view.shares[id] ?? 0), seen = each(id => view.shares[id] == null ? 0 : 1);
  return {
    yaw, frame: FRAME[view.mode], width: inside ? [drawnWidth(view.widths.cheek), drawnWidth(view.widths.jaw)] : [1, 1],
    showFill: inside || dots ? 0 : 1, contours: inside ? 1 : 0, spotAlpha: dots ? 1 : 0,
    fill: share.flatMap(clay), seen,
    gloss: share.map((s, i) => view.measure === "shine" && seen[i] && !inside ? 0.25 + 0.75 * s : 0),
    grain: share.map((s, i) => view.measure === "texture" && seen[i] && !inside ? 0.3 + 0.7 * s : 0),
    picked: each(id => inside ? 0 : view.region === id ? 1 : hovered === id ? 0.6 : 0),
  };
}

function buildCallouts(onRegion) {
  return Object.fromEntries(REGION_IDS.map(id => {
    const value = h("strong", {}), chip = h("i", { class: "fd-chip", "aria-hidden": "true" });
    const button = h("button", { type: "button", class: `fd-callout fd-at-${id}`, onclick: () => onRegion(id) }, h("span", { class: "fd-callout-name" }, REGIONS[id]), h("span", { class: "fd-callout-value" }, chip, value));
    return [id, { button, value, chip, line: svg("path", { class: "fd-lead" }), dot: svg("circle", { class: "fd-lead-dot", r: 3 }) }];
  }));
}

function buildDimensions(onPart) {
  return Object.fromEntries(Object.keys(DIMENSIONS).map(id => {
    const text = h("span", {});
    const label = id === "eyes" ? h("p", { class: "fd-dim" }, text) : h("button", { type: "button", class: "fd-dim", onclick: () => onPart(id) }, text);
    return [id, { label, text, line: svg("path", { class: "fd-dim-line" }) }];
  }));
}

/** Which region is under a point on the wall, or null. Uses the coarse mesh, which is plenty for a fingertip. */
function regionAt({ mesh, renderer }, x, y) {
  const seen = new Map(), at = i => { if (!seen.has(i)) seen.set(i, renderer.project(mesh.points[i])); return seen.get(i); };
  const { tris, region } = mesh.coarse;
  let best = null;
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [at(tris[t]), at(tris[t + 1]), at(tris[t + 2])];
    if (!a) return null;
    const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (Math.abs(area) < 1e-9) continue;
    const v = ((x - a.x) * (c.y - a.y) - (c.x - a.x) * (y - a.y)) / area, w = ((b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y)) / area;
    if (v < 0 || w < 0 || v + w > 1) continue;
    const depth = a.depth * (1 - v - w) + b.depth * v + c.depth * w;
    if (!best || depth < best.depth) best = { depth, region: region[t / 3] };
  }
  return best && best.region >= 0 ? REGION_IDS[best.region] : null;
}

export function createStage(face, { onRegion, onPart }) {
  const three = model(), callouts = buildCallouts(onRegion), dims = buildDimensions(onPart);
  const lines = svg("svg", { class: "fd-lines", "aria-hidden": "true" },
    svg("g", { class: "fd-leads" }, ...REGION_IDS.flatMap(id => [callouts[id].line, callouts[id].dot])),
    svg("g", { class: "fd-dims" }, ...Object.values(dims).map(d => d.line)));
  const wall = h("div", { class: `fd-wall${three ? "" : " flat"}` }, three?.canvas, three ? lines : null, REGION_IDS.map(id => callouts[id].button), Object.values(dims).map(d => d.label),
    three ? null : h("p", { class: "fd-nogl" }, "This browser can't draw the 3D model, so here are its numbers."));
  const slider = h("input", { type: "range", min: -MAX_TURN, max: MAX_TURN, step: 5, value: REST_TURN, "aria-label": "Turn the model" });
  if (!three) return flatStage(wall, callouts, dims);

  const { mesh, renderer, canvas } = three;
  const spots = face.spot_map.map(([photo, x, y, mm]) => ({ photo, mm, ...mesh.locate(x, y) })).filter(s => s.point);
  let view = null, size = { w: 0, h: 0, edges: {} }, hovered = null, yaw = REST_TURN, spotKey = "", glide = null;

  function measure() {
    const w = wall.clientWidth, hgt = wall.clientHeight;
    if (!w || !hgt) return;
    const edges = Object.fromEntries(REGION_IDS.map(id => {
      const b = callouts[id].button, leftSide = b.offsetLeft + b.offsetWidth / 2 < w / 2;
      return [id, { x: leftSide ? b.offsetLeft + b.offsetWidth + 8 : b.offsetLeft - 8, y: b.offsetTop + b.offsetHeight / 2 }];
    }));
    size = { w, h: hgt, edges, narrow: w < NARROW_PX };
    wall.classList.toggle("narrow", size.narrow);
    renderer.resize(w, hgt);
    glide?.redraw();
  }

  const onWall = point => { const p = renderer.project(point); return { x: p.x * size.w, y: p.y * size.h }; };

  function placeCallouts() {
    for (const id of REGION_IDS) {
      const { button, line, dot } = callouts[id], { point, normal } = mesh.anchors[id], at = onWall(point);
      const away = renderer.facing(normal) < LABEL_FACING || regionAt(three, at.x / size.w, at.y / size.h) !== id;  // turned away, or behind the nose
      button.style.setProperty("--x", `${at.x.toFixed(1)}px`);
      button.style.setProperty("--y", `${at.y.toFixed(1)}px`);
      for (const node of [button, line, dot]) node.classList.toggle("away", away);
      line.setAttribute("d", `M${size.edges[id].x} ${size.edges[id].y}L${at.x.toFixed(1)} ${at.y.toFixed(1)}`);
      dot.setAttribute("cx", at.x.toFixed(1)); dot.setAttribute("cy", at.y.toFixed(1));
    }
  }

  function placeDimensions(look) {
    for (const [id, { label, line }] of Object.entries(dims)) {
      const [a, b] = SPANS[id].map(i => onWall(widen(mesh.points[i], look.width))), y = DIMENSIONS[id] * size.h, past = id === "eyes" ? -6 : 6;
      line.setAttribute("d", `M${a.x} ${a.y}V${y + past}M${b.x} ${b.y}V${y + past}M${a.x} ${y}H${b.x}M${a.x - 4} ${y + 4}l8 -8M${b.x - 4} ${y + 4}l8 -8`);
      label.style.setProperty("--x", `${((a.x + b.x) / 2).toFixed(1)}px`);
      label.style.setProperty("--y", `${y.toFixed(1)}px`);
    }
  }

  function draw(values) {
    const look = unpack(values);
    renderer.draw({ ...look, yaw: look.yaw * RAD, colors: MASK_COLORS });
    if (!size.w || !view) return;
    if (view.mode === "interior") placeDimensions(look); else placeCallouts();
  }

  const retarget = options => glide?.to(pack(lookFor(view, yaw, hovered)), options);

  function turnTo(degrees, { live = false } = {}) {
    yaw = Math.min(MAX_TURN, Math.max(-MAX_TURN, degrees));
    slider.value = String(yaw);
    slider.setAttribute("aria-valuetext", turnText(yaw));
    if (live) glide.set(0, yaw); else retarget();
  }

  function hover(id) { if (id !== hovered) { hovered = id; if (view?.mode === "exterior") { wall.classList.toggle("over", Boolean(id)); retarget({ ease: 45 }); } } }

  handleHands(wall, {
    turned: () => yaw, turnTo,
    at: (x, y) => view?.mode === "exterior" ? regionAt(three, x / size.w, y / size.h) : null,
    hover, pick: id => { if (id) onRegion(id); },
  });
  slider.addEventListener("input", () => turnTo(Number(slider.value)));
  new ResizeObserver(measure).observe(wall);
  renderer.onRestore(() => glide?.redraw());

  return {
    wall, slider, hover,
    update(next) {
      const first = !view, moved = view?.mode !== next.mode;
      view = next;
      describe(wall, callouts, dims, view);
      if (moved) measure();
      const key = `${view.photo}`;
      if (key !== spotKey) { spotKey = key; renderer.setSpots(view.photo == null ? spots : spots.filter(s => s.photo === view.photo)); }
      if (!first) return retarget({ ease: moved ? 130 : 80 });
      slider.setAttribute("aria-valuetext", turnText(yaw));
      glide = createGlide(pack(lookFor(view, INTRO_TURN, null)), draw);
      retarget({ ease: 260 });
    },
  };
}

/** Text and states on the wall, the same with or without the 3D mask. */
function describe(wall, callouts, dims, view) {
  wall.dataset.mode = view.mode;
  wall.classList.toggle("dots", view.dots && view.mode === "exterior");
  for (const id of REGION_IDS) {
    const { button, value, chip } = callouts[id], share = view.shares[id];
    value.textContent = view.texts[id];
    button.classList.toggle("unseen", share == null);
    button.setAttribute("aria-pressed", String(view.region === id));
    chip.style.background = share == null ? "" : `rgb(${clay(share).map(c => Math.round(c * 255)).join(" ")})`;
  }
  dims.eyes.text.textContent = "Between your eyes: the ruler";
  for (const id of ["cheek", "jaw"]) {
    dims[id].text.textContent = view.widthTexts[id];
    dims[id].label.setAttribute("aria-pressed", String(view.part === id));
    dims[id].line.classList.toggle("on", view.part === id);
  }
}

const flatStage = (wall, callouts, dims) => ({ wall, slider: null, hover() {}, update: view => describe(wall, callouts, dims, view) });
