// Council tab · BRIEF: the 8:00 trader brief (the same text sent to Telegram), split into its
// emoji sections; the part about Taran's positions is highlighted.
// Data: snapshot.council.brief (pais-batcave/publisher/council.py ← trader_watch brief_state.json).
import { h, card, when } from "/cave/js/ui.js";

const SECTION_MARK = /^(🆕|🧭|📌|👀)\s*(.*)$/u;

function sections(text) {
  const out = [];
  for (const line of (text || "").split("\n")) {
    const m = line.match(SECTION_MARK);
    if (m) out.push({ icon: m[1], title: m[2], lines: [] });
    else if (line.trim()) {
      if (!out.length) out.push({ icon: "", title: "", lines: [] });
      out.at(-1).lines.push(line);
    }
  }
  return out;
}

export function briefSection(c) {
  const b = c.brief;
  if (!b?.text) return card("Trader brief", h("p", { class: "empty" }, "No brief yet. It lands at 8:00 each morning."));
  return card(`Trader brief · ${when(b.at)}`,
    h("div", { class: "cb-sections" }, sections(b.text).map(s =>
      h("section", { class: `cb-sec ${s.icon === "📌" ? "mine" : ""}` },
        s.title ? h("h3", { class: "cb-title" }, s.title) : null,
        s.lines.map(l => h("p", {}, l))))),
    { cls: "hud", action: b.posts ? h("span", { class: "kpi-sub" }, `${b.posts} new posts`) : null });
}
