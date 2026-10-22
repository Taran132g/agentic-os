// Calendar section of the desk: dated events that move what you hold, with your planned move for each day,
// then the macro drivers behind the whole book and how the exit groups connect.
import { h, card } from "../../ui.js";
import { short } from "./exits.js";

const DAY_MS = 86_400_000;
const SOON_DAYS = 7;

const today = () => new Date().toLocaleDateString("en-CA");  // local YYYY-MM-DD
const daysUntil = date => Math.round((new Date(`${date}T12:00:00`) - new Date(`${today()}T12:00:00`)) / DAY_MS);

/** Upcoming dates with events touching a held symbol (or a planned move), oldest first. */
export function upcomingDays(x, positions) {
  if (!x || x.status !== "ok") return [];
  const held = new Set((positions || []).map(p => p.symbol));
  const t = today();
  const byDate = new Map();
  const slot = d => byDate.get(d) || byDate.set(d, { date: d, events: [], moves: [] }).get(d);
  for (const e of x.calendar || []) if (e.date >= t && e.affects.some(s => held.has(s))) slot(e.date).events.push(e);
  for (const m of x.plan?.before_events || []) if (m.date >= t) slot(m.date).moves.push(m.item);
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).map(d => ({ ...d, held }));
}

function dayLabel(date) {
  const n = daysUntil(date);
  const name = new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  return { name, rel: n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`, soon: n <= SOON_DAYS, today: n <= 0 };
}

function affects(e, held) {
  const hits = e.affects.filter(s => held.has(s));
  if (held.size > 1 && hits.length === held.size) return h("span", { class: "tag flag" }, "everything");
  return hits.map(s => h("span", { class: "tag" }, short(s)));
}

function dayBlock(d) {
  const l = dayLabel(d.date);
  return h("li", { class: `cal-day ${l.today ? "is-today" : l.soon ? "is-soon" : ""}` },
    h("div", { class: "cal-date" }, h("strong", {}, l.name), h("span", { class: "mono" }, l.rel)),
    h("div", { class: "cal-body" },
      d.events.map(e => h("div", { class: "cal-event" },
        h("div", { class: "cal-event-head" },
          e.time ? h("span", { class: "mono cal-time" }, e.time) : null,
          h("strong", {}, e.event),
          e.status !== "confirmed" ? h("span", { class: "muted" }, ` (${e.status})`) : null),
        h("div", { class: "cal-affects" }, affects(e, d.held)),
        e.note ? h("p", { class: "kpi-sub" }, e.note) : null)),
      d.moves.map(m => h("p", { class: "cal-move" }, h("span", { class: "eyebrow" }, "Your move "), m))));
}

function calendarCard(x, positions) {
  const days = upcomingDays(x, positions);
  const title = "Calendar · events that move your positions";
  if (!x || x.status !== "ok") return card(title, h("p", { class: "empty" }, "Written by the next Yubit trading sync."));
  if (!days.length) return card(title, h("p", { class: "empty" }, "Nothing scheduled for what you hold."));
  return card(title, h("ol", { class: "cal" }, days.map(dayBlock)), { cls: "hud" });
}

function worldCard(w) {
  return card("The world · what moves all of it", h("div", {},
    h("p", { class: "plan-headline" }, w.headline),
    h("div", { class: "drivers" }, w.drivers.map(d => h("article", { class: "driver" },
      h("span", { class: "kpi-label" }, d.name),
      h("span", { class: "driver-now mono" }, d.now),
      h("p", { class: "kpi-sub" }, d.effect))))));
}

function linksCard(links) {
  return card("How the groups connect", h("dl", { class: "links" }, links.flatMap(l => [h("dt", {}, l.between), h("dd", {}, l.how)])));
}

export function calendarSection(x, positions) {
  return [
    calendarCard(x, positions),
    x?.world ? worldCard(x.world) : null,
    x?.links?.length ? linksCard(x.links) : null,
  ].filter(Boolean);
}
