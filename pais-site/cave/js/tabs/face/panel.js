// What sits beside and below the stage: every reading on one scale, the care plan for a region, and the body fat range.
import { h } from "../../ui.js";
import { DAYS, MEASURES, PARTS, REGIONS, REGION_IDS, average, format, formatWidth, known, photoDate, reading, seriesOf, shareOf, shortDate } from "./readings.js";
import { CLAY_GRADIENT } from "./palette.js";

const DAY_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];
const FAT_SCALE = { lo: 5, hi: 30 };

export const spanText = (face, photo) => photo == null ? `average of ${face.photos.length} photos` : photoDate(face.photos[photo]);

/** Values under the scale line: low end, middle and top, with a plus when a few readings go past the top. */
function scaleTicks(scale, show) {
  const middle = (scale.lo + scale.hi) / 2;
  return [show(scale.lo), show(middle), `${show(scale.hi)}${scale.over ? "+" : ""}`];
}

function strip(values, photo, scale) {
  if (!values) return h("span", { class: "fd-strip none", "aria-hidden": "true" });
  const at = v => `left:${(shareOf(v, scale) * 100).toFixed(1)}%`, middle = average(values);
  return h("span", { class: "fd-strip", "aria-hidden": "true" },
    known(values).map(v => h("i", { class: "fd-bead", style: at(v) })),
    middle == null ? null : h("i", { class: "fd-average", style: at(middle) }),
    photo != null && values[photo] != null ? h("i", { class: "fd-now-bead", style: at(values[photo]) }) : null);
}

/** One reading: its name, every photo as a dot on the scale, and the value for the picked photo. */
export function row({ key, name, values, photo, scale, show, on, pick, hover, when }) {
  const text = show(reading(values, photo));
  return h("button", { type: "button", class: `fd-row${values ? "" : " unseen"}`, "data-key": `row-${key}`, "aria-pressed": String(on), "aria-label": `${name}: ${text}, ${when}`, onclick: pick,
    onmouseenter: () => hover?.(true), onmouseleave: () => hover?.(false) },
    h("span", { class: "fd-row-name" }, name), strip(values, photo, scale), h("span", { class: "fd-row-value" }, text));
}

const scaleHead = ticks => h("div", { class: "fd-rows-head mono", "aria-hidden": "true" }, h("span", {}, "Dots are photos, the bar is their average"), h("span", { class: "fd-ticks" }, ticks.map(t => h("span", {}, t))));

export function surfaceReadout(face, state, scale, { onRegion, onHover }) {
  const { measure, photo, region } = state, about = MEASURES[measure], show = v => format(v, measure), when = spanText(face, photo);
  const line = (key, name, values, on, pick, hover) => row({ key, name, values, photo, scale, show, on, pick, hover, when });
  return [
    h("h4", { class: "fd-title" }, about.label, h("small", {}, about.unit)),
    h("p", { class: "fd-means" }, about.means),
    h("p", { class: "fd-verdict" }, face.measures[measure].verdict),
    h("div", { class: "fd-rows", role: "group", "aria-label": `${about.label} by region` },
      scaleHead(scaleTicks(scale, show)),
      line("whole", "Whole face", seriesOf(face, measure, null), region == null, () => onRegion(null)),
      REGION_IDS.map(id => line(id, REGIONS[id], seriesOf(face, measure, id), region === id, () => onRegion(id), on => onHover(on ? id : null)))),
  ];
}

export function shapeReadout(face, state, scale, { onPart }) {
  const { part, photo } = state, when = spanText(face, photo);
  return [
    h("h4", { class: "fd-title" }, "Face width", h("small", {}, "100 is your typical photo")),
    h("p", { class: "fd-means" }, PARTS[part].means),
    h("p", { class: "fd-verdict" }, face.shape.verdict),
    h("div", { class: "fd-rows", role: "group", "aria-label": "Face width by part" },
      scaleHead(scaleTicks(scale, formatWidth)),
      Object.entries(PARTS).map(([id, p]) => row({ key: id, name: p.label, values: face.shape[id], photo, scale, show: formatWidth, on: part === id, pick: () => onPart(id), when }))),
  ];
}

export function surfaceLegend(scale, measure, dots) {
  if (dots) return h("p", { class: "fd-legend dots" }, h("i", { "aria-hidden": "true" }), "One red spot. Bigger dots are bigger spots.");
  return h("div", { class: "fd-legend" }, h("i", { class: "fd-ramp", style: `background:${CLAY_GRADIENT}`, "aria-hidden": "true" }),
    h("div", { class: "fd-ticks mono" }, scaleTicks(scale, v => format(v, measure)).map(t => h("span", {}, t))));
}

function week(days) {
  return h("span", { class: "fd-week" }, h("span", { class: "sr-only" }, days.join(", ")),
    DAYS.map((d, i) => h("i", { class: days.includes(d) ? "on" : "", "aria-hidden": "true" }, DAY_LETTERS[i])));
}

/** `starts` is a planned date. Once a product really starts, skin-tracker drops it and says so in the note. */
function product(p, measure) {
  const helps = p.measures.includes(measure);
  return h("li", { class: helps ? "helps" : "" },
    h("div", { class: "fd-product-top" }, h("strong", {}, p.name), helps ? h("span", { class: "fd-helps" }, `for ${MEASURES[measure].label.toLowerCase()}`) : null),
    h("div", { class: "fd-product-when" }, p.days.length ? week(p.days) : null, h("span", {}, p.when, p.starts ? `, planned from ${shortDate(p.starts)}` : "")),
    p.note ? h("p", {}, p.note) : null);
}

/** The products aimed at the picked region, or the whole plan when nothing is picked. */
export function carePlan(face, { region, measure }) {
  const list = region ? face.products.filter(p => p.regions.includes(region)) : face.products;
  return [
    h("h4", { class: "fd-title" }, region ? `Your plan for the ${REGIONS[region].toLowerCase()}` : "Your plan, all of it"),
    region && face.region_notes[region] ? h("p", { class: "fd-region-note" }, face.region_notes[region]) : h("p", { class: "fd-means" }, "Pick an area on the face to see only what's aimed at it."),
    h("ul", { class: "fd-products" }, list.map(p => product(p, measure))),
  ];
}

/** Body fat as overlapping ranges, never a single number, plus the weigh-ins it leans on. */
export function bodyFat(face) {
  if (!face.body_fat) return [];
  const at = v => shareOf(v, FAT_SCALE) * 100, last = face.body_fat.ranges.length - 1;
  return [
    h("h4", { class: "fd-title" }, "Body fat range"),
    h("p", { class: "fd-means" }, face.body_fat.verdict),
    h("ul", { class: "fd-fat" }, face.body_fat.ranges.map((r, i) => h("li", { class: i === last ? "total" : "" },
      h("span", {}, r.label),
      h("span", { class: "fd-fat-track", "aria-hidden": "true" }, h("i", { style: `left:${at(r.lo)}%;width:${at(r.hi) - at(r.lo)}%` })),
      h("strong", {}, `${r.lo} to ${r.hi}%`)))),
    face.weights.length ? h("p", { class: "fd-weights" }, h("strong", {}, "Weigh-ins: "), face.weights.map(w => `${w.lb} lb on ${shortDate(w.date)}`).join(", "), ".") : null,
  ];
}
