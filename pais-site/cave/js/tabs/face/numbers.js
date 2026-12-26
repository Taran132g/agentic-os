// Every number behind the current view as a plain table, for reading exactly or without the model.
import { h } from "../../ui.js";
import { MEASURES, PARTS, REGIONS, REGION_IDS, format, formatWidth, photoDate, portraitRows, seriesOf } from "./readings.js";

function columns(face, { mode, measure }) {
  if (mode === "interior") return Object.entries(PARTS).map(([id, p]) => ({ head: p.label, values: face.shape[id], show: formatWidth }));
  if (mode === "portrait") return portraitRows(face).map(r => ({ head: r.label, values: r.values, show: r.show }))
    .concat({ head: "Beard, rough", values: face.likeness.beard, show: v => `${Math.round(v * 100)}%` });
  const show = v => format(v, measure);
  return [{ head: "Whole face", values: seriesOf(face, measure, null), show },
    ...REGION_IDS.filter(id => seriesOf(face, measure, id)).map(id => ({ head: REGIONS[id], values: seriesOf(face, measure, id), show }))];
}

function titleOf({ mode, measure }) {
  if (mode === "interior") return "Face width, 100 is your typical photo";
  if (mode === "portrait") return "Everything the portrait is drawn from. Spots are per 10 cm², cheeks and jaw are 100 in your typical photo, and beard is a share of its usual fullness.";
  return `${MEASURES[measure].label}, ${MEASURES[measure].unit}`;
}

export function numbersTable(face, state) {
  const cols = columns(face, state), title = titleOf(state);
  return h("div", { class: "pp-scroll", tabindex: "0", role: "region", "aria-label": title }, h("table", { class: "fd-table" },
    h("caption", {}, title),
    h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Photo"), cols.map(c => h("th", { scope: "col" }, c.head)))),
    h("tbody", {}, face.photos.map((p, i) => h("tr", { class: state.photo === i ? "on" : "" }, h("th", { scope: "row" }, photoDate(p)),
      cols.map(c => h("td", {}, c.values[i] == null ? "–" : c.show(c.values[i]))))))));
}
