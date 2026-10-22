// Exit plan section of the desk (data/exit_plans.json → snapshot.exit_plans).
// Groups of positions that move together share one ladder of stop / take-profit levels.
// Levels are hand-written at each Yubit trading sync; "Now" and P/L are live.
import { h, card, money, num, pct, when, ago } from "../../ui.js";

const HOUR_MS = 3_600_000;
const STALE_HOURS = 24;
const RAIL_PAD = 0.08;  // share of the price range left empty at each end of the rail

const openGroups = new Map();  // group id → open?  (survives the 20 s redraws)

export const short = s => s.replace(/USDT$|\.s$/, "");
const level = v => typeof v === "number" ? num(v, v < 2 ? 4 : v < 1000 ? 2 : 0) : v;
const toNum = v => typeof v === "number" ? v : v == null ? NaN : parseFloat(String(v).replace(/[~,$+]/g, ""));
const pnlAt = v => v == null ? null
  : typeof v === "number" ? h("span", { class: v >= 0 ? "up" : "down" }, money(v, 0)) : h("span", { class: "up" }, `+$${v}`);
const toneOf = v => (Number.isNaN(toNum(v)) ? 0 : toNum(v)) < 0 ? "stop" : toNum(v) > 0 ? "tp" : "be";

/** symbol → {mark, upnl, manual?}: live Yubit positions win; "manual" entries cover positions opened after the last read. */
export function liveBySymbol(x, positions) {
  const out = {};
  for (const g of x?.groups || []) for (const [s, m] of Object.entries(g.manual || {})) out[s] = { ...m, manual: true };
  const seen = new Set();
  for (const p of positions || []) {
    const cur = seen.has(p.symbol) ? out[p.symbol] : { upnl: 0 };
    seen.add(p.symbol);
    out[p.symbol] = { mark: p.mark ?? cur.mark, upnl: cur.upnl + (p.upnl || 0) };  // COIN can be held in two lots
  }
  return out;
}

/** symbol → group name, for tagging rows in the positions table. */
export function groupOf(x) {
  const out = {};
  for (const g of x?.groups || []) for (const s of g.members) out[s] = g.name;
  return out;
}

/** How far the plan has drifted from the book: age, members no longer held, positions with no plan. */
export function planHealth(x, positions) {
  if (!x?.groups?.length) return null;
  const held = new Set((positions || []).map(p => p.symbol));
  const live = liveBySymbol(x, positions);
  const planned = new Set(x.groups.flatMap(g => g.members));
  const ageH = (Date.now() - new Date(x.as_of)) / HOUR_MS;
  const gone = [...planned].filter(s => !live[s]);
  const unplanned = [...held].filter(s => !planned.has(s));
  return { ageH, gone, unplanned, stale: ageH > STALE_HOURS || gone.length > 0 || unplanned.length > 0 };
}

function healthBanner(x, health, positions) {
  if (!health?.stale) return null;
  const side = Object.fromEntries((positions || []).map(p => [p.symbol, p.side]));
  const bits = [];
  if (health.gone.length) bits.push(h("li", {}, h("strong", {}, "No longer held: "), health.gone.map(short).join(", "), ". Their columns are hidden below."));
  if (health.unplanned.length) bits.push(h("li", {}, h("strong", {}, "No exit plan yet: "),
    health.unplanned.map(s => `${short(s)} ${side[s] || ""}`.trim()).join(", "), "."));
  return h("section", { class: "card plan-health", role: "status" },
    h("div", { class: "ph-head" },
      h("span", { class: "tag flag" }, "Out of date"),
      h("strong", {}, `Levels written ${when(x.as_of)} (${ago(x.as_of)})`)),
    bits.length ? h("ul", { class: "report" }, bits) : null,
    h("p", { class: "kpi-sub" }, "Ask for a Yubit trading sync to rewrite the levels for what you hold now."));
}

// ---------------- game plan ----------------

function planCard(p) {
  return card("Game plan", h("div", {},
    h("p", { class: "plan-headline" }, p.headline),
    h("div", { class: "plan-scenarios" }, p.scenarios.map(s => h("article", { class: `scenario plan-${s.tone}` },
      h("h3", { class: `scenario-name ${s.tone === "flag" ? "warn" : s.tone}` }, s.name),
      h("p", { class: "scenario-when" }, h("span", { class: "eyebrow" }, "When "), s.when),
      h("ul", { class: "report" }, s.do.map(d => h("li", {}, d)))))),
    p.todo?.length ? h("div", { class: "plan-todo" },
      h("p", { class: "eyebrow" }, `Still open · ${p.todo.length}`),
      h("ul", { class: "todo" }, p.todo.map(t => h("li", {}, h("i", { "aria-hidden": "true" }), t)))) : null),
    { cls: "hud" });
}

// ---------------- one group ----------------

/** P/L of a ladder row across the columns on screen (held members only). */
function rowPnl(r, cols) {
  const vals = cols.map(s => r.pnl?.[s]);
  if (vals.every(v => typeof v === "number")) return vals.reduce((a, b) => a + b, 0);
  return cols.length === 1 ? vals[0] : null;
}

// Horizontal price rail for the group's key symbol: stop, breakeven, take-profits and where price is now.
function rail(g, cols, live) {
  const sym = cols.includes(g.driver) ? g.driver : cols[0];
  const pts = g.ladder.rows
    .map(r => ({ label: r.label.split(" · ")[0], price: toNum(r.levels[sym]), tone: toneOf(r.pnl?.[sym]) }))
    .filter(p => Number.isFinite(p.price));
  const now = live[sym]?.mark;
  if (pts.length < 2) return null;
  const prices = pts.map(p => p.price).concat(now ?? []);
  const lo = Math.min(...prices), hi = Math.max(...prices), span = hi - lo || 1;
  const at = v => `${(RAIL_PAD + (1 - 2 * RAIL_PAD) * (v - lo) / span) * 100}%`;
  const be = pts.find(p => p.tone === "be") || pts.find(p => p.tone === "tp");
  const split = be ? at(be.price) : "50%";
  const sorted = [...pts].sort((a, b) => a.price - b.price);
  const stop = pts.find(p => p.tone === "stop");
  const dir = stop && be ? Math.sign(be.price - stop.price) || 1 : 1;
  const nextTp = now == null ? null : pts.filter(p => p.tone === "tp" && (p.price - now) * dir > 0)
    .sort((a, b) => Math.abs(a.price - now) - Math.abs(b.price - now))[0];
  const dist = p => `${level(p.price)} (${pct((p.price / now - 1) * 100)})`;
  return h("div", { class: "rail-wrap" },
    h("div", { class: "rail", role: "img",
      "aria-label": `${short(sym)} now ${level(now)}; ${sorted.map(p => `${p.label} ${level(p.price)}`).join(", ")}` },
      h("div", { class: `rail-track ${dir < 0 ? "inv" : ""}`, style: `--split:${split}` }),  // shorts lose above breakeven
      sorted.map((p, i) => h("div", { class: `rail-tick ${p.tone} lane-${i % 2}`, style: `left:${at(p.price)}` },
        h("span", { class: "rail-label" }, p.label, h("b", {}, level(p.price))))),
      now != null ? h("div", { class: "rail-now", style: `left:${at(now)}` },
        h("span", { class: "rail-label" }, "Now ", h("b", {}, level(now)), live[sym]?.manual ? " *" : "")) : null),
    now != null ? h("p", { class: "rail-dist mono" },
      h("strong", {}, short(sym)), " ",
      !stop ? h("span", { class: "warn" }, "no stop")
        : (now - stop.price) * dir <= 0 ? h("span", { class: "tag short" }, `past the stop ${level(stop.price)}`)
        : h("span", { class: "down" }, `stop ${dist(stop)}`),
      " · ",
      nextTp ? h("span", { class: "up" }, `${nextTp.label} ${dist(nextTp)}`) : h("span", { class: "muted" }, "every take-profit passed")) : null);
}

function ladder(g, cols, live) {
  const multi = cols.length > 1;
  const cell = (r, s) => r.levels[s] == null ? h("td", { class: "num muted" }, "—")
    : h("td", { class: "num" }, h("span", { class: "lv" }, level(r.levels[s])), pnlAt(r.pnl?.[s]));
  const rows = g.ladder.rows.map(r => {
    const total = rowPnl(r, cols);
    return h("tr", { class: `lad-${toneOf(total ?? r.total)}` },
      h("th", { scope: "row" }, h("strong", {}, r.label), r.action ? h("span", { class: "lad-action" }, r.action) : null),
      cols.map(s => cell(r, s)),
      multi ? h("td", { class: "num lad-total" }, pnlAt(total)) : null);
  });
  const manual = cols.some(s => live[s]?.manual);
  const nowRow = h("tr", { class: "lad-now" },
    h("th", { scope: "row" }, h("strong", {}, "Now"), h("span", { class: "lad-action" }, manual ? "* as entered; live after the next sync" : "live")),
    cols.map(s => h("td", { class: "num" }, h("span", { class: "lv" }, level(live[s].mark), live[s].manual ? " *" : ""), pnlAt(live[s].upnl))),
    multi ? h("td", { class: "num lad-total" }, pnlAt(cols.reduce((t, s) => t + (live[s].upnl || 0), 0))) : null);
  // "Now" sits between the downside rows (stop, breakeven) and the take-profits.
  const firstProfit = g.ladder.rows.findIndex(r => toNum(rowPnl(r, cols) ?? r.total) > 0);
  rows.splice(firstProfit < 0 ? rows.length : firstProfit, 0, nowRow);
  return h("div", { class: "table-wrap" }, h("table", { class: "ladder" },
    h("thead", {}, h("tr", {}, h("th", {}, "Level"), cols.map(s => h("th", { class: "num" }, short(s))), multi ? h("th", { class: "num" }, "Group") : null)),
    h("tbody", {}, rows)));
}

function stat(label, value, sub) {
  return h("div", { class: "xg-stat" }, h("span", { class: "kpi-label" }, label), h("span", { class: "xg-val mono" }, value), sub ? h("span", { class: "kpi-sub" }, sub) : null);
}

function groupBlock(g, live) {
  const cols = (g.ladder.columns || g.members).filter(s => live[s]);
  const gone = g.members.filter(s => !live[s]);
  const open = openGroups.has(g.id) ? openGroups.get(g.id) : cols.length > 0;
  const total = cols.reduce((t, s) => t + (live[s].upnl || 0), 0);
  const stopRow = g.ladder.rows.find(r => toneOf(rowPnl(r, cols) ?? r.total) === "stop");
  const tpRow = g.ladder.rows.find(r => toneOf(rowPnl(r, cols) ?? r.total) === "tp");
  const summary = h("summary", { class: "xg-sum" },
    h("div", { class: "xg-title" },
      h("span", { class: "xg-chev", "aria-hidden": "true" }),
      h("strong", {}, g.name),
      h("span", { class: "muted" }, `keyed to ${short(g.driver)}`),
      h("span", { class: "xg-members" },
        cols.map(s => h("span", { class: "tag" }, short(s))),
        gone.map(s => h("span", { class: "tag gone", title: "not held any more" }, short(s))))),
    cols.length ? h("div", { class: "xg-stats" },
      stat("Open P/L", pnlAt(Math.round(total))),
      stopRow ? stat("At stop", pnlAt(rowPnl(stopRow, cols))) : stat("At stop", h("span", { class: "warn" }, "none")),
      tpRow ? stat(tpRow.label.split(" · ")[0], pnlAt(rowPnl(tpRow, cols))) : null)
      : h("span", { class: "muted xg-closed" }, "Nothing held · closed since this plan was written"));
  return h("details", { class: `xgroup ${cols.length ? "" : "is-closed"}`, open: open || null,
    ontoggle: e => openGroups.set(g.id, e.currentTarget.open) },
    summary,
    h("div", { class: "xg-body" },
      h("p", { class: "xg-headline" }, g.headline),
      g.corr ? h("p", { class: "kpi-sub xg-corr" }, g.corr) : null,
      cols.length ? rail(g, cols, live) : null,
      cols.length ? ladder(g, cols, live) : null,
      g.triggers?.length ? h("div", { class: "ifthen" },
        h("p", { class: "eyebrow" }, "Triggers"),
        h("dl", {}, g.triggers.flatMap(t => [h("dt", {}, h("span", { class: "if" }, "If"), t.when), h("dd", {}, t.then)]))) : null,
      g.notes ? h("details", { class: "xg-notes" },
        h("summary", {}, `Position notes · ${Object.keys(g.notes).length}`),
        h("ul", { class: "report" }, Object.entries(g.notes).map(([s, n]) =>
          h("li", { class: live[s] ? "" : "muted" }, h("strong", {}, `${short(s)}: `), n)))) : null));
}

// ---------------- section ----------------

const held = (g, live) => g.members.some(s => live[s]) ? 1 : 0;

export function exitSection(x, positions) {
  if (!x || x.status !== "ok") return [card("Exit plan", h("p", { class: "empty" }, "Written by the next Yubit trading sync."))];
  if (!x.groups?.length) return [card("Exit plan", h("p", { class: "kpi-sub" }, x.summary || "No groups in this plan yet."))];
  const live = liveBySymbol(x, positions);
  const health = planHealth(x, positions);
  return [
    healthBanner(x, health, positions),
    x.plan ? planCard(x.plan) : null,
    card("Exit map · positions that move together exit together", h("div", {},
      x.summary ? h("details", { class: "xg-notes" }, h("summary", {}, "How the book is built"), h("p", { class: "kpi-sub" }, x.summary)) : null,
      // Groups with nothing held left sink to the bottom.
      h("div", { class: "exit-groups" }, [...x.groups].sort((a, b) => held(b, live) - held(a, live)).map(g => groupBlock(g, live))),
      h("p", { class: "kpi-sub" }, `Levels ${when(x.as_of)}. "Now" and P/L refresh every 20 seconds.`)), { cls: "hud" }),
  ].filter(Boolean);
}
