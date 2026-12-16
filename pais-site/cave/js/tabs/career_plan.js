// The 2027 career plan inside the CAREER tab: year timeline, deadlines, phase checklists, metrics, rules.
// Data: ~/pais-batcave/data/career.json → snapshot.career (behind login, never static).
// Ticked plan items are a per-device convenience in localStorage; the page works without it.
import { h, card } from "../ui.js";

const DONE_KEY = "pais-career-done";
const DAY_MS = 86400000;
const KIND_LABEL = { ml: "ML project", money: "Money", event: "Event", td: "TD" };
const SRC_LABEL = { edit: "edited", new: "added" };

const localIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const noon = iso => new Date(`${iso.slice(0, 10)}T12:00:00`);
export const daysTo = iso => Math.round((noon(iso) - noon(localIso())) / DAY_MS);
const fmt = (iso, opts = { month: "short", day: "numeric" }) => noon(iso).toLocaleDateString(undefined, opts);

export function fmtRange(d) {
  if (!d.end) return fmt(d.date);
  const sameMonth = d.date.slice(0, 7) === d.end.slice(0, 7);
  return sameMonth ? `${fmt(d.date)}–${noon(d.end).getDate()}` : `${fmt(d.date)} – ${fmt(d.end)}`;
}

export function countdown(n) {
  if (n < 0) return "done";
  return n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`;
}

export function readDone() {
  try { return new Set(JSON.parse(localStorage.getItem(DONE_KEY) || "[]")); } catch { return new Set(); }
}
function saveDone(set) {
  try { localStorage.setItem(DONE_KEY, JSON.stringify([...set])); } catch { /* private window: ticks just aren't remembered */ }
}

// Where today sits in the plan: inside a phase, before the first, or past the last.
export function phaseNow(phases, today = localIso()) {
  const i = phases.findIndex(p => today >= p.start && today <= p.end);
  if (i >= 0) return { state: "in", phase: phases[i], index: i };
  const next = phases.findIndex(p => today < p.start);
  return next >= 0 ? { state: "before", phase: phases[next], index: next } : { state: "after", phase: phases.at(-1), index: phases.length - 1 };
}

// Deadlines still ahead (a multi-day event counts until its last day).
export const upcoming = (deadlines, n = Infinity) => deadlines.filter(d => daysTo(d.end || d.date) >= 0).slice(0, n);

const srcTag = src => SRC_LABEL[src] ? h("span", { class: `cr-src cr-src-${src}`, title: "Claude's change after dropping Piontrix" }, SRC_LABEL[src]) : null;

// A checklist of plan items. Ticking one updates its row and the phase's "n of m" in place.
export function itemList(items, done, onChange = () => {}) {
  return h("ul", { class: "cr-items" }, items.map(it => {
    const box = h("input", { type: "checkbox", class: "cr-check", "aria-label": `Done: ${it.t}` });
    box.checked = done.has(it.id);
    const row = h("li", { class: `cr-item${box.checked ? " cr-done" : ""}` },
      h("label", { class: "cr-check-hit" }, box),
      h("div", { class: "cr-item-body" },
        h("span", {}, it.t, " ", srcTag(it.src)),
        it.sub ? h("ul", { class: "cr-sub" }, it.sub.map(s => h("li", {}, s))) : null));
    box.addEventListener("change", () => {
      if (box.checked) done.add(it.id); else done.delete(it.id);
      saveDone(done);
      row.classList.toggle("cr-done", box.checked);
      onChange();
    });
    return row;
  }));
}

// The year as one rail: phase bands, every dated deadline as a tick, and a marker for today.
export function timeline(c) {
  const from = noon(c.built).getTime(), to = noon(c.phases.at(-1).end).getTime();
  const pos = iso => Math.min(100, Math.max(0, (noon(iso).getTime() - from) / (to - from) * 100));
  const now = phaseNow(c.phases);
  const today = localIso();
  const bands = c.phases.map((p, i) => h("div", {
    class: `cr-band${p.end < today ? " cr-past" : ""}${i === now.index && now.state === "in" ? " cr-now" : ""}${i === now.index && now.state === "before" ? " cr-next" : ""}`,
    style: `left:${pos(p.start)}%;width:${pos(p.end) - pos(p.start)}%`,
  }, h("span", {}, p.name.replace(" 2027", ""))));
  const ticks = c.deadlines.map(d => h("i", {
    class: `cr-tick cr-k-${d.kind}${daysTo(d.end || d.date) < 0 ? " cr-past" : ""}${d.flag ? " cr-flag" : ""}`,
    style: `left:${pos(d.date)}%`, title: `${fmtRange(d)} · ${d.what}${d.flag ? ` · ${d.flag}` : ""}`,
  }));
  const months = [];
  const built = noon(c.built);
  for (let m = new Date(built.getFullYear(), built.getMonth() + 1, 1, 12); m.getTime() <= to; m = new Date(m.getFullYear(), m.getMonth() + 1, 1, 12)) {
    months.push(h("span", { style: `left:${pos(localIso(m))}%` }, m.toLocaleDateString(undefined, { month: "short" })));
  }
  const label = `Plan timeline from ${fmt(c.built)} to ${fmt(c.phases.at(-1).end)}: ${c.phases.map(p => `${p.name} ${p.theme}`).join("; ")}.`;
  return h("div", { class: "cr-timeline" },
    h("div", { class: "cr-rail", role: "img", "aria-label": label },
      bands, ticks,
      today <= c.phases.at(-1).end ? h("div", { class: "cr-today", style: `left:${pos(today)}%` }) : null),
    h("div", { class: "cr-months", "aria-hidden": "true" }, months),
    h("div", { class: "cr-legend", "aria-hidden": "true" }, h("span", {}, h("i", { class: "cr-today-key" }), "Today"),
      Object.entries(KIND_LABEL).map(([k, l]) => h("span", {}, h("i", { class: `cr-tick cr-k-${k}` }), l))));
}

export function deadlineList(deadlines, { all = false } = {}) {
  const list = all ? deadlines : upcoming(deadlines, 5);
  if (!list.length) return h("p", { class: "empty" }, "Nothing dated left in the plan.");
  return h("ol", { class: "cr-dates" }, list.map(d => {
    const n = daysTo(d.end || d.date), start = daysTo(d.date);
    const when = n < 0 ? "done" : start <= 0 && d.end ? "on now" : countdown(start);
    return h("li", { class: `${n < 0 ? "cr-past" : ""}${d.flag ? " cr-flagged" : ""}` },
      h("span", { class: "cr-date mono" }, fmtRange(d)),
      h("span", { class: "cr-what" }, h("strong", {}, d.what), h("span", { class: `cr-kind cr-k-${d.kind}` }, KIND_LABEL[d.kind] || d.kind),
        d.flag ? h("span", { class: "cr-warn" }, d.flag) : d.note ? h("span", { class: "cr-note" }, d.note) : null),
      h("span", { class: `cr-when${start >= 0 && start <= 14 ? " cr-soon" : ""}` }, when));
  }));
}

// Monthly review questions recur, so they're a plain list rather than ticks.
export function metricList(metrics) {
  return h("ul", { class: "cr-metrics" }, metrics.map(m => h("li", {}, m.t, " ", srcTag(m.src),
    m.was ? h("span", { class: "cr-note" }, `Was: ${m.was}`) : null)));
}

function phaseCard(p, done, state) {
  const count = h("span", { class: "cr-count mono" });
  const paint = () => { count.textContent = `${p.items.filter(i => done.has(i.id)).length} of ${p.items.length}`; };
  paint();
  const badge = state === "in" ? "Now" : state === "before" ? "Up next" : null;
  return h("section", { class: `cr-phase${state === "in" ? " cr-now" : state === "before" ? " cr-next" : ""}` },
    h("header", { class: "cr-phase-head" },
      h("div", {}, h("p", { class: "cr-span" }, `${p.name} · ${p.span}`, badge ? h("span", { class: "tag flag" }, badge) : null),
        h("h3", {}, p.theme, p.theme_was ? h("s", { class: "cr-was", title: "Before Piontrix came out" }, p.theme_was) : null)),
      count),
    itemList(p.items, done, paint));
}

export function planSection(c) {
  const done = readDone();
  const now = phaseNow(c.phases);
  const removed = h("details", { class: "cr-removed" },
    h("summary", {}, `Removed with Piontrix · ${c.removed.length} lines`),
    h("ul", {}, c.removed.map(r => h("li", {}, r))));
  return h("div", { class: "cr-plan" },
    h("blockquote", { class: "cr-thesis" }, h("p", {}, c.thesis.t, " ", srcTag(c.thesis.src)),
      c.thesis.was ? h("footer", {}, c.thesis.was) : null),
    h("p", { class: "cr-fine" }, "Untagged lines are yours, word for word. ", h("span", { class: "cr-src cr-src-edit" }, "edited"), " and ",
      h("span", { class: "cr-src cr-src-new" }, "added"), " mark my changes after dropping Piontrix. Ticks save on this device."),
    h("div", { class: "cr-phases" }, c.phases.map((p, i) => phaseCard(p, done, i === now.index ? now.state : p.end < localIso() ? "past" : ""))),
    h("div", { class: "grid g-hero", style: "margin-top:14px" },
      card("Every date in the plan", deadlineList(c.deadlines, { all: true })),
      h("div", { class: "cr-stack" },
        card("Review monthly", metricList(c.metrics)),
        card("Rules", h("ol", { class: "cr-rules" }, c.rules.map(r => h("li", {}, r)))))),
    removed,
    h("p", { class: "cr-fine" }, `${c.source} Updated ${c.updated}.`));
}
