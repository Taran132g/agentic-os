// ML projects inside the CAREER tab: how far each project is. Each project's own Claude Code session keeps a
// progress.json in its folder; the Mac publisher reads them every few minutes (publisher/ml_projects.py).
// Data: snapshot.ml_projects. The percent is the share of the current milestone that's done.
import { h } from "../ui.js";
import { daysTo, countdown } from "./career_plan.js";
import { projectPage } from "./project_page.js";

const STATE_LABEL = {
  active: "Building", planned: "Planned", paused: "Paused", done: "Done",
  missing: "No progress file yet", unreadable: "Progress file unreadable",
};
const OFF = new Set(["missing", "unreadable"]);

const fmtDay = iso => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const current = p => (p.milestones || [])[p.milestone_index];
const pctOf = p => current(p)?.pct ?? p.pct ?? 0;

function bar(pct, label, mini = false) {
  return h("div", {
    class: `mlp-bar${mini ? " mlp-mini" : ""}`, role: "progressbar",
    "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pct), "aria-label": label,
  }, h("i", { style: `transform:scaleX(${pct / 100})` }));
}

function timing(p) {
  if (p.status === "planned" && p.started) {
    const n = daysTo(p.started);
    return n > 0 ? `Starts ${fmtDay(p.started)}, ${countdown(n)}` : "Ready to start";
  }
  const m = current(p);
  if (!m?.due) return "";
  const n = daysTo(m.due);
  return n < 0 ? `${m.name} was due ${fmtDay(m.due)}` : `${m.name} due ${fmtDay(m.due)}, ${countdown(n)}`;
}

function freshness(p) {
  const n = p.days_since_update;
  if (n == null || p.status === "planned") return "";
  return n <= 0 ? "updated today" : n === 1 ? "updated yesterday" : `updated ${n} days ago`;
}

/** Compact rows for the overview card: title, bar, percent. */
export function projectRows(mp) {
  const list = (mp.projects || []).filter(p => !OFF.has(p.status));
  if (!list.length) return h("p", { class: "empty" }, "No ML projects are reporting yet.");
  return h("ul", { class: "mlp-rows" }, list.map(p => h("li", { class: p.status === "planned" ? "mlp-planned" : "" },
    h("span", {}, p.title),
    bar(pctOf(p), `${p.title}: ${pctOf(p)}%`, true),
    h("span", { class: "mono" }, p.status === "planned" ? fmtDay(p.started) : `${pctOf(p)}%`))));
}

const kickerOf = (p, m) => `${STATE_LABEL[p.status] || p.status}${m ? ` · ${m.name}` : ""}`;

function taskList(m) {
  return m?.tasks?.length ? h("ul", { class: "mlp-tasks" }, m.tasks.map(t =>
    h("li", { class: t.pct >= 100 ? "done" : "" }, h("span", {}, t.t), h("span", { class: "mono" }, `${t.pct}%`)))) : null;
}

function projectCard(p, onOpen) {
  if (OFF.has(p.status)) {
    return h("article", { class: "mlp-card mlp-off" },
      h("p", { class: "ml-kicker" }, STATE_LABEL[p.status]), h("h3", {}, p.title), h("p", { class: "mlp-folder mono" }, p.folder));
  }
  const m = current(p), pct = pctOf(p);
  const meta = [timing(p), freshness(p)].filter(Boolean).join(" · ");
  return h("article", { class: `mlp-card mlp-${p.status}` },
    h("header", { class: "mlp-top" },
      h("div", {}, h("p", { class: "ml-kicker" }, kickerOf(p, m)), h("h3", {}, p.title)),
      h("strong", { class: "mlp-pct" }, `${pct}%`)),
    bar(pct, `${p.title}: ${pct}% of ${m ? m.name : "the project"} done`),
    meta ? h("p", { class: "mlp-meta" }, meta) : null,
    p.note ? h("p", { class: "mlp-note" }, p.note) : null,
    taskList(m),
    h("div", { class: "mlp-foot" },
      p.page ? h("button", { type: "button", class: "cr-open", "aria-label": `Open the ${p.title} page`, onclick: () => onOpen(p.id) },
        "Open project page", h("span", { "aria-hidden": "true" }, " →")) : null,
      h("p", { class: "mlp-folder mono" }, p.folder)));
}

/** The project's own page, or null when that project has none (yet). */
export function openedProject(mp, id, onBack) {
  const p = (mp.projects || []).find(x => x.id === id && x.page);
  if (!p) return null;
  const m = current(p), pct = pctOf(p);
  const progress = h("div", { class: "pp-progress" },
    h("div", { class: "pp-progress-top" }, h("strong", { class: "mlp-pct" }, `${pct}%`), h("span", { class: "mlp-meta" }, [timing(p), freshness(p)].filter(Boolean).join(" · "))),
    bar(pct, `${p.title}: ${pct}% of ${m ? m.name : "the project"} done`),
    p.note ? h("p", { class: "mlp-note" }, p.note) : null,
    taskList(m));
  return projectPage(p, { kicker: kickerOf(p, m), progress, onBack });
}

/** Full view at the top of the ML projects section. */
export function projectsSection(mp, onOpen) {
  const n = mp.checkpoint ? daysTo(mp.checkpoint) : null;
  return h("div", { class: "mlp" },
    h("div", { class: "mlp-head" },
      h("p", { class: "ml-intro" }, "Each project runs in its own terminal and updates its own progress file. The percent is how much of the current milestone is done; this page picks up changes within a few minutes."),
      mp.checkpoint ? h("div", { class: "ml-decide" }, h("span", { class: "kpi-label" }, "Checkpoint"),
        h("strong", {}, fmtDay(mp.checkpoint)), h("span", { class: "muted" }, n < 0 ? "passed" : countdown(n))) : null),
    h("div", { class: "mlp-grid" }, (mp.projects || []).map(p => projectCard(p, onOpen))));
}
