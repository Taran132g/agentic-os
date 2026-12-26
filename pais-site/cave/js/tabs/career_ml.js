// ML project ideas inside the CAREER tab: each idea scored on real data, real users, recruiting signal and
// whether it fits an 18-credit spring, with the details one tap away.
// Data: snapshot.career.ml. Starred ideas are a per-device shortlist in localStorage; the page works without it.
import { h } from "../ui.js";
import { daysTo, countdown } from "./career_plan.js";

const STAR_KEY = "pais-ml-shortlist";
const safeLink = (url, text) => /^https:\/\//.test(url || "") ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, text) : text;

export function readStars() {
  try { return new Set(JSON.parse(localStorage.getItem(STAR_KEY) || "[]")); } catch { return new Set(); }
}
function saveStars(set) {
  try { localStorage.setItem(STAR_KEY, JSON.stringify([...set])); } catch { /* private window: the shortlist just isn't remembered */ }
}

function dots(score, label) {
  return h("span", { class: "ml-dots", role: "img", "aria-label": `${label}: ${score} of 3` },
    [1, 2, 3].map(i => h("i", { class: i <= score ? "on" : "" })));
}

function scoreRow(idea, criteria) {
  return h("dl", { class: "ml-scores" }, criteria.flatMap(([k, label]) => [h("dt", {}, label), h("dd", {}, dots(idea.scores[k], label))]));
}

function detail(label, body) {
  return h("div", { class: "ml-detail" }, h("dt", {}, label), h("dd", {}, body));
}

function ideaCard(idea, criteria, stars, rank) {
  const star = h("button", { type: "button", class: "ml-star" });
  const node = h("article", { class: "ml-idea" },
    h("header", { class: "ml-head" },
      h("span", { class: "ml-rank", "aria-hidden": "true" }, String(rank).padStart(2, "0")),
      h("div", {}, h("p", { class: "ml-kicker" }, idea.kicker), h("h3", {}, idea.title)),
      star),
    h("p", { class: "ml-pitch" }, idea.pitch),
    scoreRow(idea, criteria),
    h("p", { class: "ml-why" }, h("b", {}, "Why you: "), idea.why),
    h("details", { class: "ml-more" },
      h("summary", {}, "Data, users, first two weeks, risk"),
      h("dl", { class: "ml-details" },
        detail("Data", idea.data),
        detail("Users", idea.users),
        detail("The ML", idea.ml),
        detail("First two weeks", h("ol", {}, idea.first.map(f => h("li", {}, f)))),
        detail("Risk", idea.risk),
        idea.links?.length ? detail("Links", h("span", { class: "ml-links" }, idea.links.map(([t, u]) => safeLink(u, `${t} ↗`)))) : null)));
  const paint = () => {
    const on = stars.has(idea.id);
    star.textContent = on ? "★ Shortlisted" : "☆ Shortlist";
    star.setAttribute("aria-pressed", String(on));
    node.classList.toggle("ml-starred", on);
  };
  star.addEventListener("click", () => {
    if (stars.has(idea.id)) stars.delete(idea.id); else stars.add(idea.id);
    saveStars(stars);
    paint();
  });
  paint();
  return node;
}

export function mlSection(ml) {
  const stars = readStars();
  const n = ml.decide_by ? daysTo(ml.decide_by) : null;
  return h("div", { class: "ml" },
    h("div", { class: "ml-top" },
      h("p", { class: "ml-intro" }, ml.intro),
      n === null ? null : h("div", { class: "ml-decide" }, h("span", { class: "kpi-label" }, "Pick by"),
        h("strong", {}, new Date(`${ml.decide_by}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })),
        h("span", { class: "muted" }, n < 0 ? "past the date you set" : countdown(n)))),
    h("p", { class: "ml-lean" }, h("b", {}, ml.status === "picked" ? "Next up · " : "My lean · "), ml.lean),
    h("div", { class: "ml-grid" }, ml.ideas.map((idea, i) => ideaCard(idea, ml.criteria, stars, i + 1))));
}
