// CAREER — the 2027 plan on one page: where you are in the year, what's next, and condensed job hunt,
// academics and ML project cards that each open into their full view (the old Job hunt and Academics tabs).
// Data: snapshot.career (~/pais-batcave/data/career.json), snapshot.job (Oracle Gmail scan),
// snapshot.academics / degree / grades / finals (Canvas + hand-kept degree plan), snapshot.ml_projects (progress.json per project).
import { h, card, head, num, day } from "../ui.js";
import { renderJob, stopReading } from "./job.js";
import { renderAcademics, nextExam } from "./academics.js";
import { timeline, deadlineList, itemList, readDone, phaseNow, upcoming, planSection, daysTo, countdown, metricList } from "./career_plan.js";
import { mlSection, readStars } from "./career_ml.js";
import { projectRows, projectsSection, openedProject } from "./career_projects.js";

const SECTIONS = [["overview", "Overview"], ["plan", "2027 plan"], ["job", "Job hunt"], ["academics", "Academics"], ["ml", "ML projects"]];
const GPA_FLOOR = 3.0;
let section = "overview";  // survives the 5-minute data refresh; a fresh page load opens on the overview
let project = null;        // the ML project whose own page is open, if any

/** Pick what the tab shows: a section, and for ML projects optionally one project's page. */
export function openSection(id, projectId = null) {
  if (!SECTIONS.some(([s]) => s === id)) return;
  section = id;
  project = id === "ml" ? projectId : null;
}

let redraw = null;         // set while the tab is on screen
let listScroll = 0;        // where the project list was, so closing a page returns there

/** Redraw after the hash changed (Back button). False when the tab isn't on screen. */
export function refresh() { redraw?.(); return Boolean(redraw); }

const hashNow = () => ["#career", section !== "overview" && section, project].filter(Boolean).join("/");

const openBtn = (id, label, go) => h("button", { type: "button", class: "cr-open", onclick: () => go(id) }, label, h("span", { "aria-hidden": "true" }, " →"));

function stat(label, value, sub) {
  return h("div", { class: "cr-stat" }, h("span", { class: "kpi-label" }, label), h("strong", {}, value), sub ? h("span", { class: "cr-stat-sub" }, sub) : null);
}

function jobDrawer(snap, c, go) {
  const j = snap.job || {}, k = j.counts || {}, s = c.secured;
  const live = (j.in_play || []).filter(r => !["dead", "hidden"].includes(r.status));
  const yourMove = live.filter(r => r.status === "invited").length;
  const toStart = daysTo(s.start);
  return card("Job hunt", h("div", { class: "cr-drawer" },
    h("div", { class: "cr-secured" },
      h("span", { class: "kpi-label" }, "Summer 2027 · secured"),
      h("strong", {}, s.title),
      h("span", {}, `${s.where} · ${day(s.start)} – ${day(s.end)}`),
      h("span", { class: "cr-stat-sub" }, toStart > 0 ? `Starts ${countdown(toStart)}` : daysTo(s.end) >= 0 ? "On now" : "Done")),
    j.status === "ok" ? h("div", { class: "cr-stats" },
      stat("Applied", num(k.applications)), stat("Interviews", num(k.interviews)), stat("Offers", num(k.offers))) : h("p", { class: "cr-fine" }, "The Gmail tracker isn't reporting right now."),
    live.length ? h("p", { class: "cr-fine" }, `${live.length} still in the running${yourMove ? ` · ${yourMove} waiting on you` : ""}.`) : null,
    openBtn("job", "Open job hunt", go)), { cls: "cr-card" });
}

function gpaGauge(gpa) {
  const lo = 2.5, hi = 4.0, at = v => `${(v - lo) / (hi - lo) * 100}%`;
  return h("div", { class: "cr-gpa", role: "img", "aria-label": `GPA ${gpa}, floor ${GPA_FLOOR}` },
    h("div", { class: "cr-gpa-track" }, h("div", { class: `cr-gpa-fill${gpa < GPA_FLOOR ? " low" : ""}`, style: `width:${at(Math.min(gpa, hi))}` }),
      h("i", { class: "cr-gpa-floor", style: `left:${at(GPA_FLOOR)}` })),
    h("div", { class: "cr-gpa-scale mono", "aria-hidden": "true" }, h("span", {}, lo.toFixed(1)), h("span", { style: `left:${at(GPA_FLOOR)}` }, `floor ${GPA_FLOOR.toFixed(1)}`), h("span", {}, hi.toFixed(1))));
}

function academicsDrawer(snap, go) {
  const d = snap.degree || {}, g = snap.grades || {}, next = nextExam(snap);
  const grades = g.status === "ok" ? g.grades : [];
  return card("Academics", h("div", { class: "cr-drawer" },
    d.status === "ok" ? h("div", { class: "cr-stats" },
      stat("GPA", String(d.gpa), "Protect ≥ 3.0"), stat("Credits", `${num(d.after_petitions)}/${d.required}`, `Graduate ${d.grad_target}`)) : null,
    d.status === "ok" ? gpaGauge(Number(d.gpa)) : null,
    next ? h("p", { class: "cr-next-exam" }, h("span", { class: "kpi-label" }, "Next exam"),
      h("span", {}, h("strong", {}, next.course), ` ${next.title} · `, h("span", { class: next.days <= 3 ? "cr-soon" : "" }, countdown(next.days)))) : null,
    grades.length ? h("ul", { class: "cr-grades" }, grades.map(x => h("li", {},
      h("span", {}, x.course), h("span", { class: "cr-grade-bar" }, h("i", { style: `transform:scaleX(${Math.min((x.score || 0) / 100, 1)})` })),
      h("span", { class: "mono" }, x.score == null ? "—" : `${num(x.score, 0)}%`)))) : null,
    grades.length ? h("p", { class: "cr-fine" }, `${g.term} grades as of ${day(g.synced_at)}.`) : null,
    openBtn("academics", "Open academics", go)), { cls: "cr-card" });
}

function projectsDrawer(mp, go) {
  const building = (mp.projects || []).filter(p => p.status === "active");
  const n = mp.checkpoint ? daysTo(mp.checkpoint) : null;
  return card("ML projects", h("div", { class: "cr-drawer" },
    h("div", { class: "cr-stats" }, stat("Building", String(building.length)), stat("Avg done", `${mp.active_avg_pct ?? 0}%`),
      mp.checkpoint ? stat("Checkpoint", day(mp.checkpoint), n < 0 ? "passed" : countdown(n)) : null),
    projectRows(mp),
    openBtn("ml", "Open ML projects", go)), { cls: "cr-card" });
}

function mlDrawer(snap, c, go) {
  if (snap.ml_projects?.status === "ok") return projectsDrawer(snap.ml_projects, go);
  const ml = c.ml, stars = readStars(), n = ml.decide_by ? daysTo(ml.decide_by) : null;
  const picked = ml.ideas.filter(i => stars.has(i.id));
  return card("ML project", h("div", { class: "cr-drawer" },
    h("div", { class: "cr-stats" }, stat("Ideas", String(ml.ideas.length)), stat("Shortlisted", String(picked.length)),
      n === null ? null : stat("Pick by", day(ml.decide_by), n < 0 ? "date passed" : countdown(n))),
    picked.length
      ? h("ul", { class: "cr-picks" }, picked.map(i => h("li", {}, "★ ", i.title)))
      : h("ul", { class: "cr-picks cr-muted" }, ml.ideas.slice(0, 3).map(i => h("li", {}, i.title))),
    h("p", { class: "cr-fine" }, picked.length ? "Your shortlist." : "Nothing starred yet. The top three by score are above."),
    openBtn("ml", "Open ML ideas", go)), { cls: "cr-card" });
}

function phaseCard(c) {
  const now = phaseNow(c.phases), p = now.phase, done = readDone();
  const title = now.state === "in" ? `This quarter · ${p.name}` : now.state === "before" ? `Starting soon · ${p.name}` : `Last phase · ${p.name}`;
  const sub = now.state === "before" ? `Starts ${countdown(daysTo(p.start))}` : `${p.span} · ends ${day(p.end)}`;
  return card(title, h("div", {}, h("p", { class: "cr-phase-theme" }, p.theme, h("span", { class: "cr-stat-sub" }, ` · ${sub}`)), itemList(p.items, done)), { cls: "cr-card" });
}

function overview(snap, c, go) {
  return h("div", { class: "cr-overview" },
    h("section", { class: "cr-year" },
      h("div", { class: "cr-year-head" }, h("h2", { class: "section-h" }, "The year"), h("p", { class: "cr-thesis-short" }, c.thesis.short)),
      timeline(c)),
    h("div", { class: "grid g-hero cr-row" },
      card("Next up", deadlineList(c.deadlines), { cls: "cr-card", action: openBtn("plan", "Whole plan", go) }),
      phaseCard(c)),
    h("div", { class: "grid g-3 cr-row" }, jobDrawer(snap, c, go), academicsDrawer(snap, go), mlDrawer(snap, c, go)),
    h("div", { class: "grid g-hero cr-row" },
      card("Review monthly", metricList(c.metrics), { cls: "cr-card" }),
      card("Rules", h("ol", { class: "cr-rules" }, c.rules.map(r => h("li", {}, r))), { cls: "cr-card" })));
}

function sectionNav(go) {
  return h("nav", { class: "cr-nav", "aria-label": "Career sections" }, SECTIONS.map(([id, label]) =>
    h("button", { type: "button", "data-id": id, "aria-current": section === id ? "page" : null, onclick: () => go(id) }, label)));
}

export default {
  id: "career", label: "CAREER",
  leave() { stopReading(); redraw = null; },
  render(view, snap) {
    redraw = null;
    const c = snap.career || {};
    if (c.status !== "ok") {
      view.append(head("Career", "2027", "The plan", "The career plan hasn't reached the site yet. It comes from ~/pais-batcave/data/career.json."));
      return "The career plan isn't loaded, sir.";
    }
    const now = phaseNow(c.phases);
    const code = now.state === "before" ? `${now.phase.name.replace(" 2027", "")} in ${daysTo(now.phase.start)} days`
      : now.state === "in" ? `${now.phase.name} · ${now.phase.theme}` : "Plan complete";
    const body = h("div", { class: "cr-body" });
    let line = "";
    const go = (id, projectId = null) => {
      if (section === "job" && id !== "job") stopReading();
      const opening = projectId && projectId !== project;
      if (opening && !project) listScroll = scrollY;
      openSection(id, projectId);
      history[opening ? "pushState" : "replaceState"](null, "", hashNow());  // so Back closes a project page
      drawAndPlace();
    };
    const nav = sectionNav(go);
    let shown = project;
    const drawAndPlace = () => {
      const closed = shown && !project && section === "ml";
      shown = project;
      nav.querySelectorAll("button").forEach(b => b.setAttribute("aria-current", b.dataset.id === section ? "page" : "false"));
      draw();
      if (closed) scrollTo({ top: listScroll, behavior: "instant" });
      else if (body.getBoundingClientRect().top < 0) body.scrollIntoView({ block: "start", behavior: "instant" });
      if (project) body.querySelector(".pp-head h2")?.focus({ preventScroll: true });
    };
    const draw = () => {
      body.replaceChildren();
      const page = section === "ml" && project && openedProject(snap.ml_projects || {}, project, () => go("ml"));
      if (page) { body.append(page); return; }
      const title = SECTIONS.find(([id]) => id === section)[1];
      if (section !== "overview") body.append(h("h2", { class: "section-h" }, title));
      if (section === "overview") body.append(overview(snap, c, go));
      if (section === "plan") body.append(planSection(c));
      if (section === "job") line = renderJob(body, snap);
      if (section === "academics") line = renderAcademics(body, snap);
      if (section === "ml") {
        if (snap.ml_projects?.status === "ok") body.append(projectsSection(snap.ml_projects, id => go("ml", id)), h("h2", { class: "section-h ml-pool-h" }, "Idea pool"));
        body.append(mlSection(c.ml));
      }
    };
    view.append(head("Career", code, "The 2027 plan", c.profile), nav, body);
    draw();
    redraw = drawAndPlace;
    if (section !== "overview") history.replaceState(null, "", hashNow());
    const next = upcoming(c.deadlines, 1)[0];
    return line || (next ? `Next on the plan, sir: ${next.what}, ${countdown(daysTo(next.date))}.` : "The plan is on track, sir.");
  },
};
