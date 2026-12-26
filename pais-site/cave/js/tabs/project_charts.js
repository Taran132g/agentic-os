// Charts for the ML project pages, drawn from page.json data: a dated trend with ranges, ranked bars with ranges,
// and one small bar row per series for month-by-month shares. Labels are HTML, so they stay readable on phones.
import { h, num } from "../ui.js";

const DAY_MS = 864e5;
const TICKS = 4;
const time = iso => new Date(`${iso}T12:00:00`).getTime();
const shortDay = iso => new Date(time(iso)).toLocaleDateString(undefined, { month: "short", day: "numeric" });

const decimals = span => span >= 20 ? 0 : span >= 2 ? 1 : 2;

/** Hours after midnight (1.5) → "1:30 AM"; negative values are the evening before. */
function clock(hours) {
  const m = ((Math.round(hours * 60) % 1440) + 1440) % 1440, hour = Math.floor(m / 60);
  return `${hour % 12 || 12}:${String(m % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

function formatter(chart, span) {
  if (chart.format === "clock") return clock;
  const unit = chart.unit || "";
  const tail = !unit ? "" : unit === "%" ? "%" : ` ${unit}`;
  return v => `${num(v, decimals(span))}${tail}`;
}

/** Evenly spaced round values covering lo..hi. */
function niceTicks(lo, hi) {
  const raw = (hi - lo) / TICKS || 1, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw);
  const first = Math.floor(lo / step), last = Math.ceil(hi / step);
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toFixed(6)));
}

function monthStarts(from, to) {
  const out = [], d = new Date(from);
  d.setDate(1); d.setHours(12, 0, 0, 0); d.setMonth(d.getMonth() + 1);
  while (d.getTime() <= to) { out.push(new Date(d)); d.setMonth(d.getMonth() + 1); }
  return out;
}

/** With `onPick(key)`, dots become choices and the one whose key is `selected` stands out. `marks` are dated notes along the top. */
export function trend(chart) {
  const pts = chart.points, band = chart.band;
  const all = pts.flatMap(p => [p.value, p.lo ?? p.value, p.hi ?? p.value]).concat(band ? [band.lo, band.hi] : []);
  const lo = Math.min(...all), hi = Math.max(...all);
  const ticks = niceTicks(lo, hi), floor = ticks[0], top = ticks.at(-1), fmt = formatter(chart, top - floor);
  const t0 = time(pts[0].date) - 3 * DAY_MS, t1 = time(pts.at(-1).date) + 3 * DAY_MS;
  const x = iso => (time(iso) - t0) / (t1 - t0) * 100;
  const y = v => (v - floor) / (top - floor || 1) * 100;
  const line = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  line.setAttribute("viewBox", "0 0 100 100");
  line.setAttribute("preserveAspectRatio", "none");
  line.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
  path.setAttribute("points", pts.map(p => `${x(p.date)},${100 - y(p.value)}`).join(" "));
  line.append(path);
  const months = monthStarts(t0, t1), marks = (chart.marks || []).filter(m => time(m.date) >= t0 && time(m.date) <= t1);
  return h("div", { class: "pp-trend" },
    h("div", { class: "pp-y mono", "aria-hidden": "true" }, ticks.map(v => h("span", { style: `bottom:${y(v)}%` }, fmt(v)))),
    h("div", { class: "pp-plot" },
      ticks.map(v => h("i", { class: "pp-grid", style: `bottom:${y(v)}%` })),
      band ? h("div", { class: "pp-band", style: `bottom:${y(band.lo)}%;height:${y(band.hi) - y(band.lo)}%` }, band.label ? h("span", {}, band.label) : null) : null,
      marks.map(m => h("i", { class: `pp-mark${x(m.date) > 70 ? " left" : ""}`, style: `left:${x(m.date)}%` }, h("span", {}, m.label))),
      pts.length > 1 ? line : null,
      pts.map(p => p.lo == null ? null : h("i", { class: "pp-whisk", style: `left:${x(p.date)}%;bottom:${y(p.lo)}%;height:${y(p.hi) - y(p.lo)}%` })),
      pts.map(p => {
        const when = `${p.approx ? "about " : ""}${shortDay(p.date)}`;
        const range = p.lo == null ? "" : ` (${fmt(p.lo)} to ${fmt(p.hi)})`;
        const text = `${when}: ${fmt(p.value)}${range}`;
        const side = x(p.date) > 60 ? " left" : x(p.date) < 40 ? " right" : "";
        const pick = chart.onPick ? { "aria-pressed": String(p.key === chart.selected), "data-key": `dot-${p.key}`, onclick: () => chart.onPick(p.key) } : {};
        return h("button", { type: "button", class: `pp-dot${p.approx ? " approx" : ""}${side}`, style: `left:${x(p.date)}%;bottom:${y(p.value)}%`, "aria-label": text, "data-tip": text, ...pick });
      })),
    h("div", { class: "pp-x mono", "aria-hidden": "true" }, months.map(d =>
      h("span", { style: `left:${(d.getTime() - t0) / (t1 - t0) * 100}%` }, d.toLocaleDateString(undefined, { month: "short" })))));
}

function bars(chart) {
  const items = chart.items;
  const ends = items.flatMap(i => [i.value, i.lo ?? i.value, i.hi ?? i.value]);
  const lo = Math.min(0, ...ends), hi = Math.max(0, ...ends), span = hi - lo || 1;
  const fmt = formatter(chart, Math.max(...ends.map(Math.abs))), at = v => (v - lo) / span * 100;
  return h("ul", { class: "pp-bars" }, items.map(i => h("li", {},
    h("span", { class: "pp-bar-label" }, i.label),
    h("span", { class: "pp-bar-track", "aria-hidden": "true" },
      h("i", { class: "pp-bar-fill", style: `left:${at(Math.min(0, i.value))}%;width:${Math.abs(i.value) / span * 100}%` }),
      i.lo == null ? null : h("i", { class: "pp-bar-range", style: `left:${at(i.lo)}%;width:${(i.hi - i.lo) / span * 100}%` })),
    h("span", { class: "pp-bar-value mono" }, h("strong", {}, fmt(i.value)), i.lo == null ? null : h("small", {}, `${fmt(i.lo)} to ${fmt(i.hi)}`)))));
}

function groups(chart) {
  const max = Math.max(...chart.series.flatMap(s => s.values), 0) || 1;
  const fmt = formatter(chart, 100);
  return h("div", { class: "pp-scroll" }, h("table", { class: "pp-groups" },
    h("thead", {}, h("tr", {}, h("th", { scope: "col" }, h("span", { class: "sr-only" }, "Area")), chart.groups.map(g => h("th", { scope: "col" }, g)))),
    h("tbody", {}, chart.series.map(s => {
      const peak = Math.max(...s.values);
      return h("tr", {}, h("th", { scope: "row" }, s.label), s.values.map(v =>
        h("td", { class: v === peak ? "peak" : "" },
          h("span", { class: "pp-col", "aria-hidden": "true" }, h("i", { style: `transform:scaleY(${v / max})` })), h("span", { class: "mono" }, fmt(v)))));
    }))));
}

const DRAW = { trend, bars, groups };

/** One chart with its title, plain-English verdict and note. */
export function projectChart(chart) {
  const draw = DRAW[chart.kind];
  if (!draw) return null;
  return h("figure", { class: `pp-chart pp-${chart.kind}-fig` },
    h("figcaption", {}, h("h4", {}, chart.title), chart.verdict ? h("p", { class: "pp-verdict" }, chart.verdict) : null),
    draw(chart),
    chart.note ? h("p", { class: "pp-note" }, chart.note) : null);
}
