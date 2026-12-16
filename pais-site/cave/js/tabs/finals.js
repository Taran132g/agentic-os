// Finals schedule + prep plan, rendered at the top of the ACADEMICS tab until the term ends.
// Data: ~/pais-batcave/data/finals.json from a Canvas sync → snapshot.finals (behind login, never static).
import { h, card } from "../ui.js";

const localIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const noon = iso => new Date(`${iso.slice(0, 10)}T12:00:00`);
const daysTo = iso => Math.round((noon(iso) - noon(localIso())) / 86400000);
const dayName = iso => noon(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const safeLink = (url, text) => /^https:\/\//.test(url || "") ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, text) : text;

function countdown(iso) {
  const n = daysTo(iso);
  return n < 0 ? "Done" : n === 0 ? "TODAY" : n === 1 ? "Tomorrow" : `${n} days`;
}

function examCard(x) {
  const n = daysTo(x.start);
  return card(x.what, h("div", {},
    h("div", { class: "kpi-label" }, `${x.course} · ${x.weight}`),
    h("div", { class: `kpi-value ${n >= 0 && n <= 2 ? "alarm" : ""}` }, countdown(x.start)),
    h("div", { class: "kpi-sub" }, `${dayName(x.start)} · ${x.time}`),
    h("div", { class: "kpi-sub" }, h("strong", {}, x.where)),
    h("p", { class: "fx-fine" }, x.note)), { cls: `hud ${n < 0 ? "fx-past" : ""}` });
}

function standingCard(rows) {
  return card("Where you stand", h("ul", { class: "fx-stand" }, rows.map(r => h("li", { class: `fx-${r.tone}` },
    h("div", { class: "fx-stand-top" }, h("strong", {}, r.course), h("span", { class: "mono" }, r.now)),
    h("div", { class: "fx-fine" }, r.left),
    h("div", { class: "fx-need" }, r.need)))));
}

function dontMissCard(items) {
  const today = localIso();
  return card("Don't miss", h("ul", { class: "fx-checks" }, items.map(i => h("li", { class: i.date && i.date < today ? "fx-gone" : i.key ? "fx-key" : "" },
    h("span", { class: "mono fx-when" }, i.date ? dayName(i.date) : "Anytime"),
    h("span", {}, i.text)))));
}

function daysCard(days) {
  const today = localIso();
  return card("Day by day", h("ol", { class: "fx-days" }, days.map(d => h("li", { class: d.date === today ? "fx-today" : d.date < today ? "fx-gone" : "" },
    h("div", { class: "fx-date" }, h("strong", {}, noon(d.date).toLocaleDateString(undefined, { weekday: "short" })),
      h("span", { class: "mono" }, noon(d.date).toLocaleDateString(undefined, { month: "short", day: "numeric" })),
      d.date === today ? h("span", { class: "tag flag" }, "Today") : null),
    h("ul", { class: "fx-items" }, d.items.map(i => h("li", { class: i.key ? "fx-key" : "" },
      h("span", { class: "fx-course mono" }, i.c), h("span", {}, i.t))))))));
}

function splitBar(split) {
  const total = split.reduce((s, [, pts]) => s + pts, 0);
  return h("div", { class: "fx-split", role: "img", "aria-label": split.map(([n, p]) => `${n} ${p} points`).join(", ") },
    h("div", { class: "fx-split-bar" }, split.map(([, pts], i) => h("div", { class: `fx-seg fx-seg-${i}`, style: `flex:${pts}` }))),
    h("div", { class: "fx-split-legend mono" }, split.map(([name, pts], i) => h("span", { class: `fx-seg-${i}` }, `${name} ${Math.round(pts / total * 100)}`))));
}

function guideCard(g) {
  return card(`${g.course} · ${g.when}`, h("div", { class: "fx-guide" },
    h("p", { class: "fx-format" }, g.format),
    g.split ? splitBar(g.split) : null,
    g.lever ? h("p", { class: "fx-lever" }, h("b", {}, "Biggest lever: "), g.lever) : null,
    g.groups.map((grp, i) => h("details", { class: "fx-group", open: i === 0 },
      h("summary", {}, grp.title),
      h("ul", {}, grp.items.map(t => h("li", {}, t))))),
    g.practice ? h("div", {}, h("div", { class: "dg-label" }, "Practice from"), h("ul", { class: "fx-practice" }, g.practice.map(t => h("li", {}, t)))) : null,
    g.link ? h("p", { class: "fx-fine" }, safeLink(g.link[1], g.link[0])) : null,
    g.help ? h("p", { class: "fx-fine" }, g.help) : null,
    g.folder ? h("p", { class: "fx-fine mono" }, `Files: ${g.folder}`) : null));
}

export function nextFinal(f) {
  if (!f || f.status !== "ok") return null;
  return f.exams.find(x => daysTo(x.start) >= 0) || null;
}

export function finalsSection(f) {
  if (!f || f.status !== "ok" || daysTo(f.ends) < -2) return null;  // gone two days after the last deadline
  return h("div", { class: "fx" },
    h("div", { class: "dg-label" }, `Finals · ${f.term}`),
    h("div", { class: "grid g-3" }, f.exams.map(examCard)),
    h("p", { class: "fx-crunch" }, f.no_exam, " ", h("b", {}, f.crunch)),
    h("div", { class: "grid g-hero", style: "margin-top:14px" }, daysCard(f.days),
      h("div", { class: "fx-stack" }, standingCard(f.standing), dontMissCard(f.dont_miss))),
    h("div", { class: "fx-guides" }, f.guides.map(guideCard)),
    h("p", { class: "muted fx-fine" }, `${f.source} Updated ${f.updated}.`));
}
