// The face dashboard on the skin tracker's page. Exterior is the finish (spots, redness, shine, texture by region),
// Interior is the structure (face width and the body fat range), Portrait is Taran's own face drawn from the same numbers.
// Everything comes from the published `face` block.
import { h } from "../../ui.js";
import { createStage } from "./stage.js";
import { STRONGER, createPortrait } from "./portrait.js";
import { portraitFoot, portraitNotes, portraitReadout } from "./portrait_panel.js";
import { surfaceReadout, shapeReadout, surfaceLegend, carePlan, bodyFat } from "./panel.js";
import { comingUp } from "./coming.js";
import { numbersTable } from "./numbers.js";
import { stepper, timeline } from "./timeline.js";
import { MEASURES, PARTS, REGION_IDS, format, formatWidth, photoDate, reading, scaleOf, seriesOf, shareOf, widthScale } from "./readings.js";

const PLAY_MS = 1100, PLAY_EASE_MS = 260;
const MODES = {
  exterior: { name: "Exterior", what: "The finish: spots, redness, shine, texture", ready: () => true },
  interior: { name: "Interior", what: "The structure: face width and body fat", ready: face => Boolean(face.shape) },
  portrait: { name: "Portrait", what: "Your own face, changing photo by photo", ready: face => Boolean(face.likeness) },
};
const FIRST_VIEW = { mode: "exterior", measure: "spots", part: "index", row: "spots", photo: null, region: null, dots: false, strong: false };

// Kept for the whole visit, because the page re-renders itself every few minutes.
let state = FIRST_VIEW, built = { key: "", node: null };

const localToday = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, "0")).join("-"); };

/** Swap a section's contents without losing the keyboard user's place. */
function fill(node, children) {
  const key = node.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  node.replaceChildren(...children.flat().filter(Boolean));
  if (key) node.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

const choice = (key, on, label, onclick, extra = "") => h("button", { type: "button", class: `fd-choice ${extra}`, "data-key": key, "aria-pressed": String(on), onclick }, label);

/** What to look at in this view, on the right of the view picker. */
const VIEWS = {
  exterior: (face, set) => ["Measure", Object.keys(MEASURES).filter(id => face.measures[id]).map(id => choice(`measure-${id}`, state.measure === id, MEASURES[id].label, () => set({ measure: id }))),
    state.measure === "spots" && face.spot_map.length ? choice("dots", state.dots, "Show each spot", () => set({ dots: !state.dots }), "fd-toggle") : null],
  interior: (face, set) => ["Part", Object.entries(PARTS).map(([id, p]) => choice(`part-${id}`, state.part === id, p.label, () => set({ part: id })))],
  portrait: (face, set) => ["How strongly to draw it", choice("strong", state.strong, `Color and shine ${STRONGER}× stronger`, () => set({ strong: !state.strong }), "fd-toggle")],
};

function controls(face, set) {
  const [label, ...views] = VIEWS[state.mode](face, set), latest = face.photos.length - 1;
  // The portrait opens on a real photo, because the average hides the changes it is there to show.
  const open = id => set({ mode: id, photo: id === "portrait" ? state.photo ?? latest : state.photo });
  const modes = Object.entries(MODES).filter(([, m]) => m.ready(face)).map(([id, m]) =>
    choice(`mode-${id}`, state.mode === id, h("span", {}, h("strong", {}, m.name), h("small", {}, m.what)), () => open(id), "fd-mode"));
  return [h("div", { class: "fd-modes", role: "group", "aria-label": "View" }, modes), h("div", { class: "fd-views", role: "group", "aria-label": label }, ...views)];
}

function stageView(face, scale) {
  const { mode, measure, region, part, photo } = state, dots = state.dots && measure === "spots";
  const values = Object.fromEntries(REGION_IDS.map(id => [id, reading(seriesOf(face, measure, id), photo)]));
  const widths = { cheek: reading(face.shape?.cheek, photo), jaw: reading(face.shape?.jaw, photo) };
  return { mode, measure, region, part, photo, dots, widths,
    shares: Object.fromEntries(REGION_IDS.map(id => [id, values[id] == null ? null : shareOf(values[id], scale)])),
    texts: Object.fromEntries(REGION_IDS.map(id => [id, format(values[id], measure)])),
    widthTexts: { cheek: `Cheeks ${formatWidth(widths.cheek)}`, jaw: `Jaw ${formatWidth(widths.jaw)}` } };
}

function footText(face) {
  if (state.mode === "portrait") return portraitFoot(face, state, STRONGER);
  const when = state.photo == null ? `average of ${face.photos.length} photos` : photoDate(face.photos[state.photo]);
  if (state.mode === "interior") return [`Face width, ${when}`, "Contour lines show the shape. Width changes are drawn at twice their real size so you can see them."];
  const label = MEASURES[state.measure].label;
  return state.dots && state.measure === "spots"
    ? [`Every counted red spot, ${state.photo == null ? `all ${face.photos.length} photos together` : when}`, "Placed where they sat on your face."]
    : [`${label}, ${when}`, "Striped areas aren't measured, because hair or creases would fool the count."];
}

const GENERIC = "A generic face, not a scan of yours. It faces you, so your right side is on the left. Don't compare left with right yet: which side got more light changes from photo to photo.";
const DRAWN = "Drawn from measurements of your photos. It faces you, so your right side is on the left. Don't compare left with right yet: which side got more light changes from photo to photo.";

function skeleton() {
  const part = cls => h("div", { class: cls });
  const parts = { controls: part("fd-controls"), walls: part("fd-walls"), scrub: part("fd-scrub"), now: part("fd-now"), legend: part("fd-legend-slot"), turn: h("label", { class: "fd-turn" }), caption: h("p", { class: "fd-generic" }),
    readout: part("fd-readout"), time: part("fd-time"), care: part("fd-care"), coming: part("fd-coming"), numbers: part("fd-numbers") };
  const node = h("section", { class: "fd", "aria-labelledby": "fd-heading" },
    h("h3", { id: "fd-heading", class: "sr-only" }, "Your face, photo by photo"),
    parts.controls,
    h("div", { class: "fd-top" },
      h("figure", { class: "fd-stage" }, parts.walls, parts.scrub,
        h("figcaption", { class: "fd-foot" }, parts.now, h("div", { class: "fd-tools" }, parts.legend, parts.turn), parts.caption)),
      h("div", { class: "fd-side" }, parts.readout, parts.time)),
    h("div", { class: "fd-under" }, parts.care, parts.coming),
    h("details", { class: "fd-details" }, h("summary", {}, "All the numbers in this view"), parts.numbers));
  return { node, parts };
}

/** The mask and the portrait take turns on the wall. The portrait is only built when someone first opens it. */
function gallery(face, parts, { onRegion, onPart, onPhoto }) {
  const mask = createStage(face, { onRegion, onPart }), steps = h("div");
  let portrait = null, shown = null;
  parts.walls.append(mask.wall);

  function open() {
    if (portrait) return portrait;
    portrait = createPortrait(face, { onPhoto });
    parts.walls.append(portrait.wall);
    parts.scrub.append(portrait.scrubber, h("div", { class: "fd-scrub-ends mono", "aria-hidden": "true" }, [face.photos[0], face.photos.at(-1)].map(p => h("span", {}, photoDate(p)))), steps);
    return portrait;
  }

  function show(stage) {
    if (shown === stage) return;
    shown = stage;
    const own = stage === portrait;
    mask.wall.hidden = own;
    if (portrait) portrait.wall.hidden = !own;
    parts.scrub.hidden = !own;
    parts.turn.hidden = !stage.slider;
    parts.turn.replaceChildren(h("span", {}, "Turn"), stage.slider ?? "");
    parts.caption.textContent = own ? DRAWN : GENERIC;
  }

  return { hover: mask.hover, steps,
    update({ playing, view }) {
      const own = state.mode === "portrait", stage = own ? open() : mask;
      show(stage);
      if (own) stage.update(state, playing ? { ease: PLAY_EASE_MS } : {}); else stage.update(view);
    } };
}

/** The changing text around the wall for each view. */
function panels(face, { set, hover }) {
  const scale = scaleOf(face, state.measure), dots = state.dots && state.measure === "spots";
  return {
    exterior: () => ({ legend: surfaceLegend(scale, state.measure, dots), under: carePlan(face, state),
      readout: surfaceReadout(face, state, scale, { onRegion: id => set({ region: id === state.region ? null : id }), onHover: hover }) }),
    interior: () => ({ legend: null, under: bodyFat(face), readout: shapeReadout(face, state, widthScale(face.shape), { onPart: id => set({ part: id }) }) }),
    portrait: () => ({ legend: null, under: portraitNotes(face), readout: portraitReadout(face, state, { onRow: id => set({ row: id }) }) }),
  }[state.mode]();
}

function build(face) {
  let timer = 0;
  const { node, parts } = skeleton();
  const stop = () => { clearInterval(timer); timer = 0; };
  const apply = change => { state = { ...state, ...change }; render(); };
  const set = change => { stop(); apply(change); };
  const onPhoto = photo => set({ photo: photo === state.photo ? null : photo });
  const walls = gallery(face, parts, { onRegion: id => set({ region: id === state.region ? null : id }), onPart: id => set({ part: id }), onPhoto: photo => set({ photo }) });

  function play() {
    if (timer) { stop(); return render(); }
    const last = face.photos.length - 1;
    timer = setInterval(() => {
      if (!node.isConnected || state.photo >= last) { stop(); return render(); }
      apply({ photo: state.photo + 1 });
    }, PLAY_MS);
    apply({ photo: 0 });
  }

  function render() {
    const own = state.mode === "portrait", playing = Boolean(timer), [now, how] = footText(face), { legend, under, readout } = panels(face, { set, hover: walls.hover });
    const steps = stepper(face, state.photo, { set, playing, onPlay: play });
    fill(parts.controls, controls(face, set));
    fill(parts.now, [h("strong", {}, now), h("span", {}, how)]);
    fill(parts.legend, [legend]);
    fill(parts.readout, readout);
    fill(parts.time, timeline(face, state, { onPhoto, steps: own ? null : steps }));
    fill(walls.steps, own ? [steps] : []);  // beside the face, so the changes can be watched while stepping
    fill(parts.care, under);
    fill(parts.coming, comingUp(face, state, localToday(), { onPhoto }));
    fill(parts.numbers, [numbersTable(face, state)]);
    walls.update({ playing, view: own ? null : stageView(face, scaleOf(face, state.measure)) });
  }

  render();
  return node;
}

/** What can no longer be shown after new data arrives falls back to the first view. */
function checked(face) {
  return { ...state, mode: MODES[state.mode].ready(face) ? state.mode : "exterior", measure: face.measures[state.measure] ? state.measure : Object.keys(face.measures)[0],
    photo: state.photo != null && state.photo < face.photos.length ? state.photo : null };
}

/** The dashboard for this data. The same data gives back the same element, so a page refresh doesn't restart it. */
export function faceDashboard(face) {
  const key = JSON.stringify(face);
  if (key !== built.key) {
    state = checked(face);
    built = { key, node: build(face) };
  }
  return built.node;
}
