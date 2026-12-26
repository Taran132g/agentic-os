// The chart under the readings, and the buttons that step through the photos. The same for all three views.
import { h } from "../../ui.js";
import { trend } from "../project_charts.js";
import { MEASURES, PARTS, REGIONS, bandOf, photoDate, portraitRow, seriesOf } from "./readings.js";

const weighIns = face => face.weights.map(w => ({ date: w.date, label: `${w.lb} lb` }));

/** The one series on the chart. `swing` is only known for whole-face readings, so the rest go without the band. */
const SERIES = {
  exterior(face, { measure, region }) {
    const { label, short } = MEASURES[measure], ofRegion = region && seriesOf(face, measure, region);
    return { title: `${label} over time, ${ofRegion ? REGIONS[region].toLowerCase() : "whole face"}`, unit: short, marks: [],
      values: ofRegion || seriesOf(face, measure, null), swing: ofRegion ? null : face.measures[measure].swing };
  },
  interior: (face, { part }) => ({ title: `${PARTS[part].label} over time`, unit: "", marks: weighIns(face), values: face.shape[part], swing: part === "index" ? face.shape.swing : null }),
  portrait(face, { row }) {
    const { label, short, values, swing, skin } = portraitRow(face, row);
    return { title: `${label} over time${skin ? ", whole face" : ""}`, unit: short, marks: skin ? [] : weighIns(face), values, swing };
  },
};

/** How to read the chart, kept off the plot so the line never runs through it. */
function timelineKey(face, banded) {
  return h("p", { class: "fd-key" },
    banded ? h("span", {}, h("i", { class: "fd-key-band", "aria-hidden": "true" }), "Usual photo-to-photo swing") : null,
    face.photos.some(p => p.approx) ? h("span", {}, h("i", { class: "fd-key-approx", "aria-hidden": "true" }), "Rough date") : null);
}

/** The heading and the chart. `steps` go between them, or are left out when they sit somewhere else. */
export function timeline(face, state, { onPhoto, steps = null }) {
  const { title, values, unit, swing, marks } = SERIES[state.mode](face, state);
  const points = face.photos.map((p, i) => ({ date: p.date, approx: p.approx, value: values[i], key: i })).filter(p => p.value != null);
  return [h("h4", { class: "fd-title" }, title), steps,
    trend({ points, unit, band: bandOf(swing), selected: state.photo, onPick: onPhoto, marks }), timelineKey(face, Boolean(swing))];
}

/** Steps through the photos in order; `null` is the average of them all. */
export function stepper(face, photo, { set, playing, onPlay }) {
  const last = face.photos.length - 1;
  const button = (key, label, off, onclick, text) => h("button", { type: "button", class: "fd-step", "data-key": key, "aria-label": label, disabled: off, onclick }, text);
  return h("div", { class: "fd-steps", role: "group", "aria-label": "Choose a photo" },
    button("prev", "Previous photo", photo === 0, () => set({ photo: photo == null ? last : photo - 1 }), "←"),
    h("span", { class: "fd-steps-now", "aria-live": playing ? "off" : "polite" }, photo == null ? `All ${last + 1} photos` : `${photoDate(face.photos[photo])}, ${photo + 1} of ${last + 1}`),
    button("next", "Next photo", photo === last, () => set({ photo: photo == null ? 0 : photo + 1 }), "→"),
    button("play", playing ? "Stop playing" : "Play through every photo", false, onPlay, playing ? "Stop" : "Play"),
    button("all", "Average of all photos", photo == null, () => set({ photo: null }), "Average"));
}
