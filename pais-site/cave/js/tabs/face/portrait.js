// The portrait: a cast shaped from the measurements of Taran's own photos, with skin, beard and width moving from one
// photo to the next. It is drawn from numbers. No photo is on the site, and it can't show anything that wasn't measured.
import { h } from "../../ui.js";
import { buildMesh } from "./mesh.js";
import { createGlide } from "./glide.js";
import { MAX_TURN, handleHands, turnText } from "./hands.js";
import { MASK_COLORS } from "./palette.js";
import { paintBeard, paintFeatures } from "./portrait_paint.js";
import { createPortraitRenderer } from "./portrait_renderer.js";
import { shiftColor, skinLayers } from "./portrait_skin.js";
import { REGION_IDS, average, photoDate, reading, scaleOf, seriesOf, shareOf } from "./readings.js";

const RAD = Math.PI / 180, INTRO_TURN = -32, FRAME = [10.7, -0.35];
export const STRONGER = 3;
const RED_STEP = [0, 7, 0], SPOT_SHIFT = [-9, 17, 5], SPOT_ALPHA = 0.85;  // [lighter, redder, yellower]
const GRAIN = [0.16, 0.5];                                                // how rough the skin is drawn, lowest to highest texture
const CHANNELS = ["yaw", "photo", "average", "cheek", "jaw", "beard", "strength"];

const toRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);

function colorsOf(tones) {
  const tone = toRgb(tones.skin), redder = shiftColor(tone, RED_STEP);
  return { tone, redStep: redder.map((c, i) => c - tone[i]), plaster: MASK_COLORS.plaster, spot: shiftColor(tone, SPOT_SHIFT), spotAlpha: SPOT_ALPHA };
}

let kept = { key: "", model: null };
/** One portrait for the whole visit, rebuilt only when the measurements change. Null when WebGL is missing. */
function modelOf(face) {
  const key = JSON.stringify([face.likeness, face.spot_map]);
  if (kept.key === key) return kept.model;
  kept.model?.canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
  kept = { key, model: buildModel(face) };
  return kept.model;
}

function buildModel({ likeness, spot_map: spotMap }) {
  try {
    const canvas = h("canvas", { class: "fd-canvas", "aria-hidden": "true" }), mesh = buildMesh(likeness.shape);
    const spots = spotMap.map(([photo, x, y, mm]) => ({ photo, mm, ...mesh.locate(x, y) })).filter(s => s.point);
    const paint = { features: paintFeatures(likeness), beard: paintBeard(likeness) };
    const renderer = createPortraitRenderer(canvas, { mesh, paint, skin: skinLayers(likeness), spots });
    return renderer && { canvas, renderer, colors: colorsOf(likeness.tones) };
  } catch (err) {
    console.error("The 3D portrait could not start", err);
    return null;
  }
}

/** Each region's drawn roughness in one photo. Regions that weren't measured get the photo's own middle. */
function grainFor(face, photo) {
  if (!face.measures.texture) return REGION_IDS.map(() => GRAIN[0]);
  const scale = scaleOf(face, "texture"), values = REGION_IDS.map(id => reading(seriesOf(face, "texture", id), photo)), middle = average(values);
  return values.map(v => v ?? middle).map(v => v == null ? GRAIN[0] : GRAIN[0] + (GRAIN[1] - GRAIN[0]) * shareOf(v, scale));
}

/** What the portrait should look like, before easing. A width that couldn't be measured is drawn at the usual size. */
function lookFor(face, { photo, strong }, yaw) {
  const last = face.photos.length - 1, share = part => (reading(face.shape?.[part], photo) ?? 100) / 100;
  const values = { yaw, photo: photo ?? last, average: photo == null ? 1 : 0, cheek: share("cheek"), jaw: share("jaw"),
    beard: reading(face.likeness.beard, photo) ?? 1, strength: strong ? STRONGER : 1 };
  return [...CHANNELS.map(key => values[key]), ...grainFor(face, photo)];
}

function unpack(values) {
  const look = Object.fromEntries(CHANNELS.map((key, i) => [key, values[i]]));
  return { ...look, yaw: look.yaw * RAD, width: [look.cheek, look.jaw], grain: values.slice(CHANNELS.length), frame: FRAME };
}

const range = attrs => h("input", { type: "range", ...attrs });

/** `onPhoto(i)` runs when the scrubber moves. The scrubber lives here because replacing it mid-drag would drop the drag. */
export function createPortrait(face, { onPhoto }) {
  const model = modelOf(face), last = face.photos.length - 1, date = h("p", { class: "fd-date", "aria-hidden": "true" });
  const wall = h("div", { class: `fd-wall${model ? "" : " flat"}`, "data-mode": "portrait" }, model?.canvas, date,
    model ? null : h("p", { class: "fd-nogl" }, "This browser can't draw the 3D portrait, so here are its numbers."));
  const scrubber = range({ min: 0, max: last, step: 1, value: last, "data-key": "scrub", "aria-label": "Photo" });
  scrubber.addEventListener("input", () => onPhoto(Number(scrubber.value)));

  function describe({ photo }) {
    const text = photo == null ? `Average of ${last + 1} photos` : photoDate(face.photos[photo]);
    date.replaceChildren(h("strong", {}, text), photo == null ? "" : h("span", {}, `${photo + 1} of ${last + 1}`));
    if (photo != null) scrubber.value = String(photo);
    scrubber.setAttribute("aria-valuetext", photo == null ? text : `${text}, ${photo + 1} of ${last + 1}`);
    scrubber.classList.toggle("idle", photo == null);
  }
  if (!model) return { wall, scrubber, slider: null, update: describe };

  const slider = range({ min: -MAX_TURN, max: MAX_TURN, step: 5, value: 0, "aria-label": "Turn the portrait", "aria-valuetext": turnText(0) });
  let view = null, yaw = 0, glide = null;
  const draw = values => model.renderer.draw({ ...unpack(values), colors: model.colors });

  function turnTo(degrees, { live = false } = {}) {
    yaw = Math.min(MAX_TURN, Math.max(-MAX_TURN, degrees));
    slider.value = String(yaw);
    slider.setAttribute("aria-valuetext", turnText(yaw));
    if (live) glide?.set(0, yaw); else glide?.to(lookFor(face, view, yaw));
  }

  handleHands(wall, { turned: () => yaw, turnTo, at: () => null, hover() {}, pick() {} });
  slider.addEventListener("input", () => turnTo(Number(slider.value)));
  new ResizeObserver(() => {
    if (!wall.clientWidth || !wall.clientHeight) return;
    model.renderer.resize(wall.clientWidth, wall.clientHeight);
    glide?.redraw();
  }).observe(wall);
  model.renderer.onRestore(() => glide?.redraw());

  return {
    wall, scrubber, slider,
    /** `ease` is how long the face takes to settle into the next photo, in ms. */
    update(next, { ease = 140 } = {}) {
      view = next;
      describe(view);
      const first = !glide;
      glide ??= createGlide(lookFor(face, view, INTRO_TURN), draw);
      glide.to(lookFor(face, view, yaw), { ease: first ? 260 : ease });
    },
  };
}
