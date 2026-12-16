// FUND tab: the $100k paperMoney fund from the Investing & Trading Plan, run with Trading Council v2.
// Long-term book (80k, no timing) + trading book (20k, council candidates gated by the plan's trend rule).
// Data: snapshot.paper_fund ← pais-batcave/publisher/paper_fund.py ← ~/trading-council/dashboard.py.
// Read-only: nothing here places orders.
import { h, card, head, money, num, pct, table, day, ago, errorCard } from "/cave/js/ui.js";

const KEY = "pais-fund-section";
const SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "longterm", label: "Long-term" },
  { id: "trading", label: "Trading book" },
  { id: "council", label: "Council" },
  { id: "risk", label: "Risk" },
  { id: "graduation", label: "Graduation" },
];
const SVG_NS = "http://www.w3.org/2000/svg";
const saved = () => { try { return localStorage.getItem(KEY) || "overview"; } catch { return "overview"; } };
let section = saved();

const signed = (v, fmt) => v == null ? "—" : `${v >= 0 ? "+" : "−"}${fmt(Math.abs(v))}`;
const usd = v => signed(v, x => money(x, 0));
const tone = v => (v ?? 0) >= 0 ? "up" : "down";

function tile(label, value, sub, cls = "") {
  return card(label, h("div", {}, h("div", { class: `kpi-value ${cls}` }, value), sub ? h("div", { class: "kpi-sub" }, sub) : null));
}

// Fund vs SPY, both as dollars from the same $100k start. Two lines, shared scale.
function compareChart(points) {
  const W = 600, H = 150, P = 10;
  const vals = points.flatMap(p => [p.equity, p.spy]);
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const x = i => P + (i / Math.max(points.length - 1, 1)) * (W - P * 2);
  const y = v => H - P - ((v - lo) / span) * (H - P * 2);
  const s = document.createElementNS(SVG_NS, "svg");
  s.setAttribute("viewBox", `0 0 ${W} ${H}`);
  s.setAttribute("class", "spark pf-chart");
  s.setAttribute("preserveAspectRatio", "none");
  s.setAttribute("role", "img");
  s.setAttribute("aria-label", "Fund value vs SPY since inception");
  const line = (key, style) => {
    const pl = document.createElementNS(SVG_NS, "polyline");
    pl.setAttribute("points", points.map((p, i) => `${x(i)},${y(p[key])}`).join(" "));
    pl.setAttribute("style", `fill:none;vector-effect:non-scaling-stroke;${style}`);
    s.append(pl);
  };
  const start = document.createElementNS(SVG_NS, "line");
  Object.entries({ x1: 0, x2: W, y1: y(points[0].equity), y2: y(points[0].equity) }).forEach(([k, v]) => start.setAttribute(k, v));
  start.setAttribute("style", "stroke:var(--edge-2);stroke-dasharray:4 4;vector-effect:non-scaling-stroke");
  s.append(start);
  line("spy", "stroke:var(--muted);stroke-width:1.5;stroke-dasharray:5 4");
  line("equity", "stroke:var(--hud);stroke-width:2.2");
  return s;
}

function overview(f) {
  const a = f.account, t = f.trading, r = f.risk, c = f.candidates;
  const vsSpy = a.spy_pct == null ? null : a.pnl_pct - a.spy_pct;
  const hero = h("section", { class: "card roi-hero" },
    h("div", {},
      h("div", { class: "kpi-label" }, `Paper fund · since ${day(f.inception.date)} · ${money(f.inception.capital, 0)} start`),
      h("div", { class: `kpi-value hero ${tone(a.pnl)}` }, money(a.total, 0)),
      h("div", { class: "kpi-sub" },
        h("span", { class: tone(a.pnl) }, `${usd(a.pnl)} (${pct(a.pnl_pct, 2)})`),
        ` · SPY ${pct(a.spy_pct, 2)} · `,
        h("span", { class: tone(vsSpy) }, vsSpy == null ? "" : `${vsSpy >= 0 ? "ahead of" : "behind"} SPY by ${num(Math.abs(vsSpy), 2)} pts`))),
    h("div", { class: "pf-legend" },
      h("span", {}, h("i", { class: "pf-key fund" }), "Fund"), h("span", {}, h("i", { class: "pf-key spy" }), "SPY, same $100k")));
  const actions = [
    ...f.long_term.rows.filter(x => x.rebalance).map(x => `Rebalance ${x.ticker}: ${signed(x.drift, v => num(v, 1))} pts off target`),
    ...f.long_term.tranches.slice(0, 1).map(x => `Long-term ${x.note}: buy ${money(x.amount, 0)} on ${day(x.date)} (on schedule, no timing)`),
    ...t.rows.filter(x => x.action).map(x => `${x.ticker}: ${x.action}`),
    ...(c?.rows || []).filter(x => !x.skip.length).map(x => `Candidate ${x.ticker}: limit ${num(x.entry, 2)}, stop ${num(x.stop, 2)}, ${x.shares} sh`),
    ...(r.net_beta_ok ? [] : [`Net beta ${num(r.net_beta, 2)} is outside 0.3–1.2`]),
    ...(t.action !== "normal" ? [`Drawdown breaker: ${t.action}`] : []),
  ];
  return [
    hero,
    card("Fund vs SPY", h("div", {}, compareChart(f.history),
      h("p", { class: "kpi-sub chart-note" }, "Daily closes, rebuilt from current holdings. The dashed grey line is SPY bought with the same $100k."))),
    h("div", { class: "grid g-4" },
      tile("Long-term book", money(a.long_term, 0), `${money(f.long_term.capital, 0)} plan · no stops`),
      tile("Trading book", money(a.trading, 0), `${usd(t.unrealized)} open · breaker ${t.action}`, tone(t.unrealized)),
      tile("Heat", `${num(t.heat_pct, 1)}%`, `${money(t.heat, 0)} at risk · cap ${t.heat_cap_pct}%`, t.heat_pct > t.heat_cap_pct ? "down" : ""),
      tile("Net beta", num(r.net_beta, 2), `target 0.3–1.2 · gross ${num(r.gross_x, 2)}×`, r.net_beta_ok ? "" : "down")),
    card("This week's to-do", actions.length
      ? h("ul", { class: "pf-todo" }, actions.map(x => h("li", {}, x)))
      : h("p", { class: "empty" }, "Nothing to do. Let the plan work.")),
    card("Coming up (half risk within 2 trading days)", f.events.length
      ? table(["Date", "Event"], f.events.map(e => [day(e.date), e.name]))
      : h("p", { class: "empty" }, "No events logged for the next two weeks. Add CPI / FOMC / NFP to config/events.json.")),
  ];
}

function driftBar(d) {
  const w = Math.min(Math.abs(d) / 10, 1) * 50;
  return h("span", { class: "pf-drift", title: `${num(d, 1)} pts` },
    h("i", { class: d >= 0 ? "over" : "under", style: `width:${w}%;${d >= 0 ? "left:50%" : `right:50%`}` }));
}

function longTerm(f) {
  const lt = f.long_term;
  return [
    card("Long-term book · bought on schedule, never timed", h("div", {},
      table(["ETF", "Shares", "Price", "Value", "Weight", "Target", "Drift", ""],
        lt.rows.map(x => [h("strong", {}, x.ticker), num(x.shares), num(x.price, 2), money(x.value, 0), `${num(x.weight, 1)}%`,
          `${num(x.target, 0)}%`, h("span", { class: x.rebalance ? "down" : "" }, `${signed(x.drift, v => num(v, 1))} pts`), driftBar(x.drift)]),
        { numeric: [1, 2, 3, 4, 5, 6] }),
      h("p", { class: "kpi-sub" }, `Rebalance a slice only when it drifts ${lt.drift_pts}+ points. The council never touches this book.`))),
    card("Cash waiting for tranches", h("div", {},
      h("p", {}, `${num(lt.parked_shares)} SGOV parked = ${money(lt.parked_value, 0)} (earning T-bill rates, not counted in drift).`),
      lt.tranches.length ? table(["Date", "Amount", "What"], lt.tranches.map(x => [day(x.date), money(x.amount, 0), x.note]), { numeric: [1] })
        : h("p", { class: "empty" }, "All tranches deployed."))),
  ];
}

function tradingBook(f) {
  const t = f.trading;
  return [
    h("div", { class: "grid g-4" },
      tile("Equity", money(t.equity, 0), `peak ${money(t.peak, 0)} · DD ${num(t.dd_pct, 1)}%`),
      tile("Open P/L", usd(t.unrealized), `${t.open}/${t.max_open} positions`, tone(t.unrealized)),
      tile("Heat", `${num(t.heat_pct, 1)}%`, `cap ${t.heat_cap_pct}% (${money(t.capital * t.heat_cap_pct / 100, 0)})`),
      tile("Gross", `${num(t.gross_x, 2)}×`, `cap ${t.gross_cap_x}× the book`)),
    card("Open positions", t.rows.length ? table(["Ticker", "Side", "Shares", "Entry", "Stop", "Target", "Now", "R", "Open P/L", "Action"],
      t.rows.map(p => [h("strong", {}, p.ticker), h("span", { class: `tag ${p.side}` }, p.side), num(p.shares), num(p.entry, 4),
        num(p.stop, 4), num(p.target, 4), num(p.price, 4), h("span", { class: tone(p.r) }, `${signed(p.r, v => num(v, 2))}R`),
        h("span", { class: tone(p.pnl) }, usd(p.pnl)), p.action ? h("span", { class: "tag flag" }, p.action) : "—"]),
      { numeric: [2, 3, 4, 5, 6, 7, 8] }) : h("p", { class: "empty" }, "No open trades.")),
    card("Drawdown breakers (from the book's peak)", table(["Drawdown", "Action", "Now"],
      f.rules.breakers.map(b => [`−${b.dd_pct}%`, b.action, t.dd_pct >= b.dd_pct ? h("span", { class: "down" }, "TRIGGERED") : "—"]))),
  ];
}

const SHADOW_NAMES = {
  trend_macro: "Trend + macro veto", council: "Council", debate: "Trend + debate filter", single: "Single agent",
  trend_vix: "Trend + VIX rule (no AI)", trend_macro_fear: "Trend + macro veto + skip extreme fear",
};
const T_MIN_WEEKS = 8;   // a t-stat on fewer weeks is noise; the switching rule itself waits for 26
const inR = v => v == null ? "—" : `${signed(v, x => num(x, 2))}R`;
const hitPct = v => v == null ? "—" : `${num(v * 100, 0)}%`;

// Every system on the same forward calls, traded with the real rules, simplest first (selection.rows order).
function systemsTable(f) {
  const ts = f.trade_sim, sel = f.selection;
  const rows = sel.rows.map(r => {
    const x = ts[r.key] || {};
    const name = h("span", {}, r.live ? h("strong", {}, r.label) : r.label, " ",
      r.live ? h("span", { class: "tag long" }, "live") : null, r.meta ? h("span", { class: "tag" }, "meta") : null);
    const vs = r.live ? "—" : h("span", { class: tone(r.gap_r_per_week) }, r.gap_r_per_week == null ? "—" : `${inR(r.gap_r_per_week)}/wk`);
    const t = r.weeks >= T_MIN_WEEKS && r.t != null ? num(r.t, 1) : "—";
    return r.meta
      ? [name, r.llm_calls, r.weeks, "—", "—", "—", `${inR(x.total_r)} total`, "—", vs, t]
      : [name, r.llm_calls, x.weeks ?? r.weeks, x.trades ?? "—", hitPct(x.win), inR(x.exp_r), pct(x.ret_pct, 1),
        x.max_dd_pct == null ? "—" : `${num(x.max_dd_pct, 1)}%`, vs, t];
  });
  const status = { collecting: `Collecting: ${sel.weeks}/${sel.min_weeks} weeks. No switch before then.`,
    keep: "Keep the live system: nothing is clearly better.", switch: `Switch to ${sel.pick}: clearly ahead of the live system.` }[sel.status];
  return card("Systems · forward calls traded with the real rules", h("div", {},
    table(["System", "AI calls/name", "Weeks", "Trades", "Win", "Per trade", "Book", "Max DD", "vs live", "t"], rows,
      { numeric: [1, 2, 3, 4, 5, 6, 7, 8, 9] }),
    h("p", { class: "kpi-sub" }, `${status} Rule set before any forward data: after 26 weeks, switch only if a system beats the live one by 2+ standard errors of paired weekly P&L, and then to the simplest such system. t shows after ${T_MIN_WEEKS} weeks.`),
    h("p", { class: "kpi-sub" }, "27-name backtest, real rules, 2.5R: trend + macro veto +0.45R/trade, council +0.42R, trend rule +0.32R, single agent +0.22R. None statistically separable.")));
}

function hedgeCard(f) {
  const hg = f.trade_sim?.hedge;
  if (!hg?.weeks) return null;
  const labels = Object.fromEntries(f.selection.rows.map(r => [r.key, r.label]));
  const liveR = Object.values(f.trade_sim[f.selection.live]?.weekly_r || {}).reduce((a, b) => a + b, 0);
  const weights = Object.entries(hg.weights).sort((a, b) => b[1] - a[1]);
  const top = Math.max(...weights.map(([, w]) => w), 1e-9);
  return card("Hedge meta-system · weights it would use now", h("div", {},
    h("ul", { class: "pf-weights" }, weights.map(([k, w]) => h("li", {},
      h("span", {}, labels[k] || k),
      h("span", { class: "pf-bar", "aria-hidden": "true" }, h("i", { style: `width:${num(w / top * 100, 0)}%` })),
      h("span", { class: "num" }, `${num(w * 100, 0)}%`)))),
    h("p", { class: "kpi-sub" }, `${hg.weeks} weeks: Hedge ${inR(hg.total_r)} vs live ${inR(liveR)}. It splits the $200 risk across every system, with weights learned only from earlier weeks. A shadow: never traded, never switched to.`)));
}

function council(f) {
  const c = f.candidates, s = f.scoreboard, sel = f.selection;
  const status = x => x.skip.length ? h("span", { class: "tag flag" }, `skip: ${x.skip.join(", ")}`) : h("span", { class: "tag long" }, "candidate");
  const tracks = Object.entries(f.track).map(([k, v]) => [k, `${v.hits}/${v.n}`, v.n ? `${num(v.hits / v.n * 100, 0)}%` : "no record yet"]);
  const scored = (sel?.rows || []).filter(r => !r.meta && s[r.key]);
  const board = !s.weeks ? h("p", { class: "empty" }, "No scored weeks yet. This week's calls get graded next Sunday.")
    : table(["System", "Weeks", "Calls", "Hit", "Avg week", "Cumulative"],
      scored.map(r => { const x = s[r.key]; return [r.live ? h("strong", {}, r.label) : r.label, x.weeks ?? s.weeks, x.calls, hitPct(x.hit), pct(x.avg_weekly_pct, 2), pct(x.cum_pct, 1)]; }),
      { numeric: [1, 2, 3, 4, 5] });
  return [
    card(c ? `Candidates · live: ${c.live_label || "Council v2"} · run ${day(c.date)}` : "Candidates", !c ? h("p", { class: "empty" }, "Run weekly.py to get this week's sheet.") : h("div", {},
      h("p", { class: "kpi-sub" }, `Half-risk events: ${c.events_near.join(", ") || "none"} · breaker ${c.breaker} · max ${c.max_new_per_day} new trades a day · limit entry + OCO bracket (GTC)`
        + (c.market_filter_on ? " · SPY under its 200-day: no new equity longs" : "")),
      c.rows.length ? table(["Ticker", "Setup", "Limit", "Stop", "Target", "Shares", "Risk", "Conviction", "Status"],
        c.rows.map(x => [h("span", {}, h("strong", {}, x.ticker), x.sector ? h("br") : null, x.sector ? h("span", { class: "muted" }, x.sector) : null),
          x.entry_type, num(x.entry, 2), h("span", { title: x.stop_basis || "2xATR" }, num(x.stop, 2), h("br"), h("span", { class: "muted" }, x.stop_basis || "2xATR")), num(x.target, 2), num(x.shares),
          money(x.risk, 0), num(x.conviction, 2), status(x)]), { numeric: [2, 3, 4, 5, 6, 7] })
        : h("p", { class: "empty" }, "No trend-aligned longs this week."),
      h("div", { class: "pf-why" }, c.rows.map(x => h("p", {}, h("strong", {}, `${x.ticker}: `), x.rationale))),
      h("p", { class: "kpi-sub" }, `Passed: ${c.passed.map(p => `${p.ticker} (${p.why || `${p.trend}, PM ${p.pm}`})`).join(", ")}`))),
    c?.shadows ? card("What the other systems would buy (shadows, never traded)", table(["System", "Would buy, before sizing and caps"],
      Object.entries(c.shadows).map(([k, v]) => [SHADOW_NAMES[k] || k, v.length ? v.join(", ") : h("span", { class: "muted" }, "nothing")]))) : null,
    f.trade_sim && sel ? systemsTable(f) : null,
    hedgeCard(f),
    card("Forward scoreboard · close to close", h("div", {}, board,
      h("p", { class: "kpi-sub" }, "Every call held one week, equal weight per name. A rougher view than the trade-rule table above."))),
    card("Analyst track records fed to the PM", table(["Analyst", "Right", "Hit rate"], tracks, { numeric: [1, 2] })),
  ];
}

function risk(f) {
  const r = f.risk;
  return [
    card("Exposure (vols and betas re-estimated every refresh)", table(["Holding", "Net $", "Vol (1y)", "Beta to SPY"],
      r.rows.map(x => [h("strong", {}, x.ticker), h("span", { class: x.net < 0 ? "down" : "" }, money(x.net, 0)), `${num(x.vol, 0)}%`, num(x.beta, 2)]),
      { numeric: [1, 2, 3] })),
    card("Whole account", h("div", {},
      h("p", {}, "Net beta ", h("strong", { class: r.net_beta_ok ? "" : "down" }, num(r.net_beta, 2)), " (plan: 0.3–1.2) · gross ",
        h("strong", {}, `${num(r.gross_x, 2)}×`), " (cap 1.2×)"),
      h("p", { class: "kpi-sub" }, "Highest 6-month correlations: ", r.top_corr.map(c => `${c.a}/${c.b} ${num(c.corr, 2)}`).join(" · ")))),
  ];
}

function graduation(f) {
  const g = f.graduation;
  return [
    h("div", { class: "grid g-4" },
      tile("Closed trades", num(g.closed), `${g.open} open`),
      tile("Expectancy", g.expectancy_r == null ? "—" : `${signed(g.expectancy_r, v => num(v, 2))}R`, "goal ≥ +0.2R", tone(g.expectancy_r)),
      tile("Max drawdown", `${num(g.max_dd_pct, 1)}%`, "goal < 15%"),
      tile("Rules followed", g.rules_followed_pct == null ? "—" : `${num(g.rules_followed_pct, 0)}%`, "goal ≥ 90%")),
    card(`Graduation test · deadline ${day(g.deadline)}`, h("ul", { class: "pf-checks" },
      Object.entries(g.checks).map(([k, ok]) => h("li", { class: ok ? "ok" : "" }, h("i", { "aria-hidden": "true" }, ok ? "✓" : "○"), k)),
      h("li", {}, h("i", { "aria-hidden": "true" }, "○"), "risk-adjusted result beats SPY (checked monthly)"))),
    h("p", { class: "kpi-sub" }, "Pass all five and real money starts at 5% of investable cash (plan §5b). Fail and keep paper trading: that's the lab doing its job."),
  ];
}

const BUILD = { overview, longterm: longTerm, trading: tradingBook, council, risk, graduation };

function nav(view, snap) {
  return h("nav", { class: "desk-nav", "aria-label": "Fund sections" }, SECTIONS.map(s => h("button", {
    type: "button", class: "dn-btn", "aria-pressed": String(s.id === section),
    onclick: () => {
      if (s.id === section) return;
      section = s.id;
      try { localStorage.setItem(KEY, section); } catch { /* private mode */ }
      draw(view, snap);
    },
  }, s.label)));
}

function draw(view, snap) {
  const f = snap?.paper_fund;
  view.replaceChildren(head("Fund", "paperMoney · $100k", "The trading floor",
    f?.status === "ok" ? `Prices from ${day(f.prices_as_of)} · refreshed ${ago(f.generated_at)} · holdings as of ${day(f.holdings_as_of)}. Read-only: you place every order.` : null));
  if (!f || f.status !== "ok") { view.append(errorCard("Fund", f?.error || "The fund hasn't been published yet.")); return; }
  if (!SECTIONS.some(s => s.id === section)) section = "overview";
  view.append(nav(view, snap), h("div", { class: "desk-stack" }, BUILD[section](f).filter(Boolean)));
}

export default {
  id: "fund", label: "FUND", title: "Fund",
  render(view, snap) { draw(view, snap); },
};
