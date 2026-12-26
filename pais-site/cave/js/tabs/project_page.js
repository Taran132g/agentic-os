// One ML project, explained: how it relates to Taran, what it found, the charts, how it works and what's next.
// Text and numbers come from the project's own page.json (publisher/project_page.py), never from this file.
import { h } from "../ui.js";
import { projectChart } from "./project_charts.js";

const CONFIDENCE = { solid: "Solid", rough: "Rough", early: "Early" };

let dashboard = null;

/** The skin tracker's 3D dashboard, loaded only on its page. The plain charts stand in if it can't load. */
function faceSlot(page) {
  if (dashboard) return h("div", { class: "pp-face" }, dashboard(page.face));
  const slot = h("div", { class: "pp-face" }, h("p", { class: "pp-face-wait" }, "Setting up the model…"));
  import("./face/dashboard.js").then(m => { dashboard = m.faceDashboard; slot.replaceChildren(dashboard(page.face)); })
    .catch(err => { console.error("The face dashboard could not load", err); slot.replaceChildren(...[chartsBlock(page)].filter(Boolean)); });
  return slot;
}

const paragraphs = list => list.map(t => h("p", {}, t));

function block(title, children, cls = "") {
  return h("section", { class: `pp-block ${cls}` }, h("h3", {}, title), children);
}

function findingsBlock(findings) {
  return block("What it found", h("ol", { class: "pp-findings" }, findings.map(f => h("li", {},
    h("span", { class: `pp-conf pp-conf-${f.confidence}` }, CONFIDENCE[f.confidence]),
    h("div", {}, h("h4", {}, f.head), h("p", {}, f.body))))));
}

const chartsBlock = page => page.charts.length ? block("The numbers", h("div", { class: "pp-charts" }, page.charts.map(projectChart))) : null;

function side(p, page, progress) {
  return h("aside", { class: "pp-side" },
    progress,
    page.need_from_you.length ? h("div", { class: "pp-need" }, h("h3", {}, "Needs you"), h("ul", {}, page.need_from_you.map(t => h("li", {}, t)))) : null,
    page.next.length ? h("div", { class: "pp-next" }, h("h3", {}, "What's next"), h("ol", {}, page.next.map(t => h("li", {}, t)))) : null,
    h("p", { class: "mlp-folder mono" }, p.folder));
}

/** `kicker` and `progress` are built by the caller, so the card and the page always show the same numbers. */
export function projectPage(p, { kicker, progress, onBack }) {
  const page = p.page;
  return h("article", { class: "pp" },
    h("button", { type: "button", class: "pp-back", onclick: onBack }, h("span", { "aria-hidden": "true" }, "← "), "All ML projects"),
    h("header", { class: "pp-head" },
      h("p", { class: "ml-kicker" }, kicker),
      h("h2", { tabindex: "-1" }, p.title),
      page.tagline ? h("p", { class: "pp-tagline" }, page.tagline) : null),
    page.face ? faceSlot(page) : null,
    h("div", { class: "pp-body" },
      h("div", { class: "pp-main" },
        page.why_you.length ? block("How it relates to you", paragraphs(page.why_you), "pp-you") : null,
        page.findings.length ? findingsBlock(page.findings) : null,
        page.face ? null : chartsBlock(page),
        page.what.length ? block("What it is", paragraphs(page.what)) : null,
        page.how.length ? block("How it works", h("ol", { class: "pp-how" }, page.how.map(s => h("li", {}, h("strong", {}, s.step), h("span", {}, s.detail))))) : null,
        page.limits.length ? block("What it can't tell you", h("ul", { class: "pp-limits" }, page.limits.map(t => h("li", {}, t)))) : null,
        page.career ? block("How to talk about it", h("p", {}, page.career)) : null),
      side(p, page, progress)));
}
