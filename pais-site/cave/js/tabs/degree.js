// Degree audit + semester plan, rendered inside the ACADEMICS tab.
// Data: hand-maintained ~/pais-batcave/data/degree.json → snapshot.degree (behind login, never static).
import { h, card, num } from "../ui.js";

const STATUS = {
  counts: ["Counts", "ok"], sub: ["Sub · petition", "hud"], te: ["Tech elective · petition", "hud"],
  ask: ["Not counted · ask", "warn"], ld: ["Late drop", "mute"], ip: ["In progress", "hud"],
  drop: ["Dropping", "bad"], critical: ["Critical path", "warn"], planned: ["Planned", "plan"], optional: ["Optional", "mute"],
  waitlist: ["Closed · waitlisted", "bad"], backup: ["Backup · swap out", "mute"],
  enrolled: ["Enrolled", "ok"], pending: ["Override pending", "warn"],
};

function course([code, title, cr, grade, status]) {
  const [label, tone] = STATUS[status] || [status, ""];
  return h("li", { class: `dg-course dg-${tone}`, title: label },
    h("div", { class: "dg-row" }, h("strong", {}, code), h("span", { class: "mono" }, grade || (cr ? `${cr} cr` : ""))),
    h("div", { class: "dg-title" }, title),
    h("div", { class: "dg-status" }, label));
}

function termCol(t) {
  const cr = t.courses.filter(c => !["ld", "drop", "backup", "pending", "waitlist"].includes(c[4])).reduce((s, c) => s + c[2], 0);
  return h("div", { class: `dg-term dg-${t.kind}${t.optional ? " dg-optional" : ""}` },
    h("div", { class: "dg-term-head" }, h("span", {}, t.term), h("span", { class: "mono" }, `${cr} cr`)),
    h("ul", {}, t.courses.map(course)));
}

function meter(d) {
  const seg = (from, to, cls) => h("div", { class: `dg-seg ${cls}`, style: `left:${from / d.required * 100}%;width:${(to - from) / d.required * 100}%` });
  return h("div", {},
    h("div", { class: "dg-meter" }, seg(0, d.counted_now, "now"), seg(d.counted_now, d.after_petitions, "pet"), seg(d.after_petitions, d.if_221_311, "ask")),
    h("div", { class: "dg-legend mono" },
      h("span", { class: "now" }, `${d.counted_now} counted`), h("span", { class: "pet" }, `+${d.after_petitions - d.counted_now} petitions`),
      h("span", { class: "ask" }, `+${d.if_221_311 - d.after_petitions} if 221/311`), h("span", {}, `${d.required} needed`)));
}

export function degreeSection(d) {
  if (!d || d.status !== "ok") return null;
  const left = d.required - d.after_petitions;
  return h("div", { style: "margin-top:14px", class: "grid" },
    h("div", { class: "grid g-3" },
      card("Degree credits", h("div", {}, h("div", { class: "kpi-label" }, "After petitions"),
        h("div", { class: "kpi-value" }, `${num(d.after_petitions)} / ${d.required}`), h("div", { class: "kpi-sub" }, `${left} left · GPA ${d.gpa}`)), { cls: "hud" }),
      card("Graduation", h("div", {}, h("div", { class: "kpi-label" }, "Target"),
        h("div", { class: "kpi-value" }, d.grad_target), h("div", { class: "kpi-sub" }, d.grad_note || "")), { cls: "hud" }),
      card("To do", h("ol", { class: "how" }, d.todo.map(t => h("li", {}, t))), { cls: "hud" })),
    card(`${d.program} · plan without STAT 319`, h("div", {},
      meter(d),
      h("div", { class: "dg-label" }, "History"),
      h("div", { class: "dg-terms" }, d.terms.filter(t => t.kind !== "plan").map(termCol)),
      h("div", { class: "dg-label" }, `Plan · ${d.grad_target}`),
      h("div", { class: "dg-terms" }, d.terms.filter(t => t.kind === "plan").map(termCol)),
      h("p", { class: "muted dg-note" }, d.note, ` Updated ${d.updated}.`))));
}
