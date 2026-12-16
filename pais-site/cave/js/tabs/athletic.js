// Athleticism score card: a dial with the blended score, then each part on a 0-100 track with an
// "average person" marker at 50, so it's obvious what's carrying the score and what's holding it back.
import { h, num } from "../ui.js";

const SVG = "http://www.w3.org/2000/svg";
const RADIUS = 52;
const ARC = Math.PI * RADIUS * 1.5;   // a 270° dial

function svg(tag, attrs, ...kids) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
}

function dial(score, band) {
  const fill = ARC * Math.min(100, Math.max(0, score)) / 100;
  const arc = attrs => svg("circle", { cx: 60, cy: 60, r: RADIUS, fill: "none", "stroke-linecap": "round",
    transform: "rotate(135 60 60)", ...attrs });
  return h("div", { class: "ath-dial", role: "img", "aria-label": `Athleticism score ${score} out of 100: ${band}` },
    svg("svg", { viewBox: "0 0 120 120", "aria-hidden": "true" },
      arc({ class: "ath-track", "stroke-dasharray": `${ARC} 999` }),
      arc({ class: "ath-fill", "stroke-dasharray": `${fill} 999` })),
    h("div", { class: "ath-readout" }, h("b", {}, score), h("small", {}, "out of 100")));
}

const ordinal = n => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

function part(c, weakest) {
  return h("li", { class: `ath-part${c.id === weakest ? " weakest" : ""}` },
    h("div", { class: "ath-part-head" },
      h("span", { class: "ath-part-name" }, c.label),
      h("span", { class: "ath-part-pct" }, `${ordinal(c.percentile)} percentile`)),
    h("div", { class: "ath-track-bar", role: "img", "aria-label": `${c.label}: ${c.percentile} out of 100` },
      h("i", { style: `transform: scaleX(${(c.percentile / 100).toFixed(3)})` }), h("span", { class: "ath-avg", title: "Average person" })),
    h("p", { class: "ath-part-sub" }, `${c.value} · counts for ${num(c.weight * 100)}% of the score`),
    c.detail ? h("ul", { class: "ath-chips", "aria-label": "Each lift's estimated percentile" },
      c.detail.map(([p, label]) => h("li", { class: p < 40 ? "low" : "" }, `${label} ${p}`))) : null,
    h("p", { class: "ath-src" }, c.source));
}

export function athleticCard(a) {
  if (!a || a.status !== "ok") {
    return h("section", { class: "ath", id: "gym-athletic" },
      h("h2", { class: "section-h" }, "Athleticism"),
      h("p", { class: "empty" }, "Log a lift or wait for the next Fitbit sync to see your score."));
  }
  const weakest = a.components.find(c => c.id === a.weakest);
  const lowLifts = weakest?.id === "strength" ? weakest.detail.filter(([p]) => p < 40).map(([p, label]) => `${label.toLowerCase()} (${ordinal(p)})`) : [];
  const who = `${a.sex === "F" ? "women" : "men"}${a.age ? ` around ${a.age}` : ""}`;
  return h("section", { class: "ath", id: "gym-athletic", "aria-labelledby": "ath-h" },
    h("div", { class: "ath-hero" },
      dial(a.score, a.band),
      h("div", { class: "ath-copy" },
        h("p", { class: "today-kicker" }, "Athleticism score"),
        h("h2", { id: "ath-h" }, a.band),
        h("p", {}, `Roughly better than ${a.score}% of ${who}, blending strength with what your Fitbit measures.`),
        weakest ? h("p", { class: "ath-lever" }, h("b", {}, "Biggest lever: "), `${weakest.label} (${ordinal(weakest.percentile)} percentile)`,
          lowLifts.length ? `, mostly your ${lowLifts.join(" and ")}.` : ".") : null,
        a.missing?.length ? h("p", { class: "kpi-sub" }, `Not included yet: ${a.missing.join(", ")}.`) : null)),
    h("ol", { class: "ath-parts" }, a.components.map(c => part(c, a.weakest))),
    h("p", { class: "panel-note" }, "This is an estimate, not a lab test. Only the powerlifting comparisons on your lift cards come from a real dataset; "
      + "the rest use approximate published norms or rough strength standards, as each line says."));
}
