// 02 TRADING — monthly return goal on the Yubit account, marked to live prices.
// The daily Yubit run supplies balance + positions (and one equity point per day);
// between runs every number is re-marked at live prices so they always agree:
// equity = balance + Σ open P/L, MTD = equity / month start − 1.
import { say } from "../alfred.js";
import { equityCard, destroy as destroyChart } from "../equity_tv.js";
import { api, h, card, head, money, num, pct, meter, table, when, ago, day, errorCard } from "../ui.js";

const POLL_MS = 20_000;  // balances, prices and the live equity line all refresh on this beat
const CARD_PADDING = 56;  // main + card padding per side (desktop); CSS scales the rest
let timer = null;
let live = null;
let coinbase = null;  // {…summary} or {error}
let firstDraw = true;  // build the chart once per visit; later draws reuse it (keeps zoom/scroll)

// Traders whose calls you follow. Dr. Profit's Telegram calls also feed the PAIS listener on Oracle.
const SOURCES = [
  { name: "Dr. Profit", handle: "DrProfitCrypto", note: "Swing calls on BTC and majors; his Telegram signals feed your Dr. Profit listener." },
  { name: "DiligentPlane", handle: "DiligentPlane", note: "" },
  { name: "No Limit Gains", handle: "NoLimitGains", note: "" },
  { name: "Jason Pizzino", handle: "jasonpizzino", note: "Macro and market-cycle takes." },
  { name: "Kevin Xu", handle: "kevinxu", note: "" },
];


// Whole-portfolio view: Yubit (live if priced) + Coinbase, against the combined month start.
function portfolio(r, y) {
  const cb = coinbase && !coinbase.error ? coinbase : null;
  if (!cb || cb.month_start == null || r.month_start == null) {
    return { combined: false, ...y, month_start: r.month_start, yubit: y };
  }
  const start = r.month_start + cb.month_start;
  const equity = (y.equity || 0) + cb.total;
  const target = r.target_pct || 20;
  const withdrawn = r.external_out || 0;  // money taken out of the portfolio still counts as earned
  const mtd = ((equity + withdrawn) / start - 1) * 100;
  const targetBalance = start * (1 + target / 100);
  return {
    combined: true, yubit: y, coinbase: cb, month_start: start, equity, mtd_pct: mtd,
    unrealized_pnl: (y.unrealized_pnl || 0) + (cb.unrealized_pnl || 0),
    progress: mtd / target, hit: mtd >= target, target_balance: targetBalance,
    remaining_usd: Math.max(0, targetBalance - equity - withdrawn), positions: y.positions,
  };
}

function liveBadge(r) {
  if (!live) return h("span", { class: "live-badge off" }, `Last real read ${ago(r.as_of)}`);
  return h("span", { class: "live-badge" }, h("i", { class: "light ok" }), `LIVE · priced ${new Date(live.priced_at).toLocaleTimeString()}`);
}

function hero(r, v) {
  return h("section", { class: `card roi-hero ${v.hit ? "win" : ""}` },
    h("div", {},
      h("div", { class: "kpi-label" }, `${v.combined ? "Entire portfolio" : "Yubit"} · ${new Date(`${r.month}-01T12:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" })} · month to date`),
      h("div", { class: `kpi-value hero ${v.mtd_pct >= 0 ? "up" : "down"}` }, pct(v.mtd_pct, 2)),
      h("div", { class: "kpi-sub" }, v.hit
        ? `Goal of +${r.target_pct}% cleared by ${num(v.mtd_pct - r.target_pct, 1)} points.`
        : `${money(v.remaining_usd)} to go · ${r.days_left} days left`),
      h("div", { style: "margin-top:10px" }, liveBadge(r))),
    h("div", { class: "roi-meter" },
      meter("Progress to goal", pct(v.mtd_pct, 1), `+${r.target_pct}%`, v.progress, { sub: `Target balance ${money(v.target_balance)}` })));
}

function tiles(r, v) {
  const tile = (label, value, sub, cls = "") => card(label, h("div", {},
    h("div", { class: `kpi-value ${cls}` }, value), sub ? h("div", { class: "kpi-sub" }, sub) : null));
  return h("div", { class: "grid g-4" },
    tile("Month start", money(v.month_start),
      v.combined ? `Yubit ${money(r.month_start, 0)} + Coinbase ${money(v.coinbase.month_start, 0)}` : `from ${r.month_start_source}`),
    tile("Equity", money(v.equity), v.combined ? (live ? "Yubit live + Coinbase" : "Yubit daily read + Coinbase") : (live ? "balance + live open P/L" : "at last daily read")),
    tile("Open P/L", money(v.unrealized_pnl), `${(v.positions || []).length} Yubit positions${v.combined ? " + Coinbase" : ""}`, (v.unrealized_pnl || 0) >= 0 ? "up" : "down"),
    tile("Target balance", money(v.target_balance), v.hit ? "reached" : `${money(v.remaining_usd)} to go`));
}

// Money moved between accounts isn't a gain or loss: add back what an account sent, subtract what it received.
function transferNote(r) {
  const t = r.transfers || [];
  if (!t.length) return null;
  return h("p", { class: "kpi-sub" }, t.map(x =>
    `${day(x.date)}: moved ${money(x.amount)} from ${x.from} to ${x.to}. ${x.note || ""}`).join(" "),
    " Returns add back money sent out and subtract money received, so moving money is never a gain or loss.");
}

function accountsCard(r, v) {
  if (!v.combined) return null;
  const out = r.transfers_out || 0;
  const row = (name, start, now, flow) => {
    const ret = ((now + flow) / start - 1) * 100;
    return [h("strong", {}, name), money(start), money(now),
      flow ? h("span", { class: "muted" }, `${flow > 0 ? "+" : "−"}${money(Math.abs(flow))} ${flow > 0 ? "sent" : "received"}`) : "—",
      h("span", { class: ret >= 0 ? "up" : "down" }, pct(ret))];
  };
  return card("All trading accounts", h("div", {}, table(["Account", "Month start", "Now", "Transfers", "Return"], [
    row("Yubit", r.month_start, v.yubit.equity, out),
    row("Coinbase", v.coinbase.month_start, v.coinbase.total, r.coinbase_transfers_out ?? -out),
    [h("strong", {}, "Combined"), h("strong", {}, money(v.month_start)), h("strong", {}, money(v.equity)),
      r.external_out ? h("span", { class: "muted" }, `+${money(r.external_out)} withdrawn`) : "internal",
      h("strong", { class: v.mtd_pct >= 0 ? "up" : "down" }, pct(v.mtd_pct))],
  ], { numeric: [1, 2, 3, 4] }), transferNote(r)), { cls: "hud" });
}

function coinbaseCard() {
  if (!coinbase) return card("Coinbase", h("p", { class: "empty" }, "Loading Coinbase…"));
  if (coinbase.error) return card("Coinbase", h("p", { class: "err" }, coinbase.error), { cls: "alert" });
  const c = coinbase;
  const stat = (label, value, cls = "") => h("div", {}, h("div", { class: "kpi-label" }, label), h("div", { class: `kpi-value ${cls}` }, value));
  return card(`Coinbase · ${c.portfolio} portfolio`, h("div", {},
    h("div", { class: "grid g-4" }, stat("Total", money(c.total)), stat("Cash", money(c.cash)),
      stat("Stocks", money(c.stocks)), stat("Open P/L", money(c.unrealized_pnl), c.unrealized_pnl >= 0 ? "up" : "down")),
    h("div", { style: "margin-top:14px" }, table(["Holding", "Type", "Qty", "Avg cost", "Price", "Value", "P/L"],
      c.holdings.map(x => [h("strong", {}, x.name), x.kind, x.kind === "cash" ? "—" : num(x.qty, x.kind === "crypto" ? 6 : 2),
        x.avg_entry ? money(x.avg_entry) : "—", x.price ? money(x.price) : "—", money(x.value),
        x.kind === "cash" ? "—" : h("span", { class: x.unrealized_pnl >= 0 ? "up" : "down" }, money(x.unrealized_pnl))]),
      { numeric: [2, 3, 4, 5, 6] })),
    c.excluded ? h("p", { class: "kpi-sub" }, `Total is yours only: ${money(c.total_raw)} in the account minus ${money(c.excluded)} that isn't yours`) : null,
    h("p", { class: "kpi-sub" }, `View-only key · refreshed ${new Date(c.as_of).toLocaleTimeString()}`
      + (c.derivatives ? ` · ${c.derivatives} futures positions` : ""))), { cls: "hud" });
}

function sourcesCard() {
  return card("Signal sources", h("div", { class: "sources" }, SOURCES.map(src =>
    h("a", { class: "source", href: `https://x.com/${src.handle}`, target: "_blank", rel: "noopener noreferrer" },
      h("span", { class: "source-name" }, src.name),
      h("span", { class: "mono source-handle" }, `@${src.handle} ↗`),
      src.note ? h("span", { class: "kpi-sub" }, src.note) : null))));
}

function positionsTable(positions) {
  return table(["Symbol", "Side", "Qty", "Entry", "Mark", "Lev", "Open P/L", "Stop", "Target"],
    positions.map(p => [
      h("span", {}, h("strong", {}, p.symbol.replace(/USDT$/, "")), " ", h("span", { class: "muted" }, p.account)),
      h("span", { class: `tag ${p.side}` }, p.side),
      num(p.qty, 4), num(p.entry, 2),
      h("span", { title: p.marked_live ? "live price" : "last Yubit read" }, num(p.mark, 2), p.marked_live === false ? " *" : ""),
      p.leverage ? `${num(p.leverage)}×` : "—",
      h("span", { class: (p.upnl || 0) >= 0 ? "up" : "down" }, `${money(p.upnl)}${p.upnl_pct != null ? ` (${pct(p.upnl_pct)})` : ""}`),
      p.sl == null ? h("span", { class: "tag flag" }, "no stop") : num(p.sl, 2),
      p.tp == null ? "—" : num(p.tp, 2)]),
    { numeric: [2, 3, 4, 5, 6, 7, 8] });
}

// Exit options per open position, written by the daily Yubit brief (data/exit_plans.json on the Mac).
const short = s => s.replace(/USDT$|\.s$/, "");

function stopDistance(pos) {
  if (!pos || pos.sl == null || pos.mark == null) return null;
  const d = (pos.mark - pos.sl) / pos.mark * 100 * (pos.side === "short" ? -1 : 1);
  return `stop ${pct(-d)} away`;
}

function exitPosition(plan, pos) {
  return h("div", { class: "outlook-src" },
    h("div", { class: "outlook-src-head" },
      h("span", { class: "source-name" }, h("strong", {}, short(plan.symbol)), pos ? ` ${pos.account}` : ""),
      pos ? h("span", { class: (pos.upnl || 0) >= 0 ? "up mono" : "down mono" }, money(pos.upnl))
        : h("span", { class: "tag flag" }, "closed?")),
    h("p", { class: "kpi-sub" }, h("strong", {}, plan.headline), pos && stopDistance(pos) ? ` · ${stopDistance(pos)}` : ""),
    h("p", { class: "mono outlook-levels" }, plan.levels),
    h("ul", { class: "report" }, plan.options.map(o => h("li", {}, h("strong", {}, `${o.label}: `), o.detail))));
}

// Grouped exit map (exit_plans.json "groups"): positions that move together share one ladder of
// stop / take-profit levels, so a whole group is exited or scaled out on the same day.
const level = v => typeof v === "number" ? num(v, v < 2 ? 4 : v < 1000 ? 2 : 0) : v;
const pnlAt = v => v == null ? null
  : typeof v === "number" ? h("span", { class: v >= 0 ? "up" : "down" }, money(v, 0)) : h("span", { class: "up" }, `+$${v}`);

// One row per symbol: live mark + summed open P/L (COIN can be held in two lots).
function bySymbolLive(positions) {
  const out = {};
  for (const p of positions || []) {
    const cur = out[p.symbol] || { mark: p.mark, upnl: 0 };
    out[p.symbol] = { mark: p.mark ?? cur.mark, upnl: cur.upnl + (p.upnl || 0) };
  }
  return out;
}

function worldCard(w) {
  return card("The world · what moves all of it", h("div", {},
    h("p", { class: "kpi-sub" }, h("strong", {}, w.headline)),
    table(["Driver", "Now", "What it does to your book"], w.drivers.map(d => [
      h("strong", {}, d.name), h("span", { class: "mono" }, d.now), h("span", { class: "kpi-sub" }, d.effect)]))), { cls: "hud" });
}

function ladderTable(g, live) {
  const cols = g.ladder.columns || g.members;
  const cell = (r, s) => h("span", {}, h("span", { class: "mono" }, level(r.levels[s])), h("br"), pnlAt(r.pnl?.[s]));
  const rows = g.ladder.rows.map(r => [
    h("span", {}, h("strong", {}, r.label), r.action ? h("br") : null, r.action ? h("span", { class: "kpi-sub" }, r.action) : null),
    ...cols.map(s => r.levels[s] == null ? "—" : cell(r, s)),
    ...(cols.length > 1 ? [pnlAt(r.total)] : [])]);
  const isManual = cols.some(s => live[s]?.manual);
  const nowRow = [h("span", {}, h("strong", {}, isManual ? "Now" : "Now (live)"), isManual ? h("br") : null,
      isManual ? h("span", { class: "kpi-sub" }, "* as entered; live after next sync") : null),
    ...cols.map(s => !live[s] ? h("span", { class: "tag flag" }, "closed?")
      : h("span", { title: live[s].manual ? `as entered ${live[s].as_of}; live after the next Yubit sync` : "" },
        h("span", { class: "mono" }, level(live[s].mark)), live[s].manual ? h("span", { class: "muted" }, " *") : null, h("br"), pnlAt(live[s].upnl))),
    ...(cols.length > 1 ? [pnlAt(cols.reduce((t, s) => t + (live[s]?.upnl || 0), 0))] : [])];
  // "Now" sits between the downside rows (stop, breakeven) and the take-profits.
  const firstProfit = g.ladder.rows.findIndex(r => parseFloat(r.total ?? Object.values(r.pnl || {})[0]) > 0);
  rows.splice(firstProfit < 0 ? rows.length : firstProfit, 0, nowRow);
  const numeric = cols.map((_, i) => i + 1).concat(cols.length > 1 ? [cols.length + 1] : []);
  return table(["Level", ...cols.map(short), ...(cols.length > 1 ? ["Group"] : [])], rows, { numeric });
}

function groupBlock(g, live) {
  const total = g.members.reduce((t, s) => t + (live[s]?.upnl || 0), 0);
  return h("div", { class: "outlook-src exit-group" },
    h("div", { class: "outlook-src-head" },
      h("span", { class: "source-name" }, h("strong", {}, g.name), h("span", { class: "muted" }, ` · keyed to ${short(g.driver)}`)),
      pnlAt(Math.round(total))),
    h("p", { class: "kpi-sub" }, h("strong", {}, g.headline), " ", g.corr),
    ladderTable(g, live),
    h("ul", { class: "report" }, g.triggers.map(t => h("li", {}, h("strong", {}, `${t.when} → `), t.then))),
    g.notes ? h("ul", { class: "report muted" }, Object.entries(g.notes).map(([s, n]) => h("li", {}, h("strong", {}, `${short(s)}: `), n))) : null);
}

// The plan in one card: what to do in each scenario, before each event, and what's still unset.
function planCard(p) {
  const today = new Date().toLocaleDateString("en-CA");
  const events = (p.before_events || []).filter(e => e.date >= today);
  return card("Game plan", h("div", {},
    h("p", { class: "kpi-sub" }, h("strong", {}, p.headline)),
    h("div", { class: "plan-scenarios" }, p.scenarios.map(s => h("div", { class: `outlook-src plan-${s.tone}` },
      h("div", { class: "outlook-src-head" }, h("strong", { class: s.tone === "flag" ? "" : s.tone }, s.name)),
      h("p", { class: "kpi-sub" }, `When ${s.when}`),
      h("ul", { class: "report" }, s.do.map(d => h("li", {}, d)))))),
    events.length ? h("div", { style: "margin-top:14px" }, h("p", { class: "eyebrow" }, "Before the events"),
      h("ul", { class: "report" }, events.map(e => h("li", {}, h("strong", {}, `${day(e.date)}: `), e.item)))) : null,
    p.todo?.length ? h("div", { style: "margin-top:14px" }, h("p", { class: "eyebrow" }, "Still open"),
      h("ul", { class: "report" }, p.todo.map(t => h("li", {}, h("span", { class: "tag flag" }, "to do"), " ", t)))) : null),
    { cls: "hud" });
}

function exitMap(x, positions) {
  // Positions opened after the last Yubit read carry their own entry-time numbers ("manual") until the next sync.
  const manual = Object.assign({}, ...x.groups.map(g => g.manual || {}));
  const live = { ...Object.fromEntries(Object.entries(manual).map(([s, m]) => [s, { ...m, manual: true }])), ...bySymbolLive(positions) };
  return h("div", { class: "exit-stack" },
    x.plan ? planCard(x.plan) : null,
    x.world ? worldCard(x.world) : null,
    card("Exit map · positions that move together exit together", h("div", {},
      h("p", { class: "kpi-sub" }, x.summary),
      h("div", { class: "exit-groups" }, x.groups.map(g => groupBlock(g, live))),
      x.links?.length ? h("div", { style: "margin-top:14px" }, h("p", { class: "eyebrow" }, "How the groups connect"),
        h("ul", { class: "report" }, x.links.map(l => h("li", {}, h("strong", {}, `${l.between}: `), l.how)))) : null,
      h("p", { class: "kpi-sub" }, `Levels from the exit map ${when(x.as_of)}. "Now" rows and group P/L refresh every 20 seconds.`)),
      { cls: "hud" }));
}

function exitCard(x, positions) {
  const title = "Exit options";
  if (!x || x.status !== "ok") return card(title, h("p", { class: "empty" }, "Written by the next daily Yubit brief."));
  if (x.groups?.length) return exitMap(x, positions);
  const bySymbol = Object.fromEntries((positions || []).map(p => [p.symbol, p]));
  return card(title, h("div", {},
    h("p", { class: "kpi-sub" }, x.summary),
    h("div", { class: "sources", style: "margin-top:14px" }, x.positions.map(p => exitPosition(p, bySymbol[p.symbol]))),
    h("p", { class: "kpi-sub" }, `From the daily brief ${when(x.as_of)}. Live P/L and stop distance refresh every 20 seconds.`)), { cls: "hud" });
}

const DAY_MS = 86_400_000;

function calendarRow(e, held) {
  const days = Math.round((new Date(`${e.date}T12:00:00`) - Date.now()) / DAY_MS);
  const soon = days <= 7 ? h("span", { class: "tag flag" }, days <= 0 ? "today" : `${days}d`) : h("span", { class: "muted" }, `${days}d`);
  const hits = e.affects.filter(s => held.has(s));
  return [
    h("span", {}, day(e.date), " ", soon),
    h("span", {}, e.event, e.time ? h("span", { class: "muted" }, ` · ${e.time}`) : null, e.status !== "confirmed" ? h("span", { class: "muted" }, ` (${e.status})`) : null),
    held.size > 1 && hits.length === held.size ? h("span", { class: "tag" }, "all positions")
      : h("span", {}, hits.map(s => h("span", { class: "tag", style: "margin:0 4px 4px 0" }, short(s)))),
    h("span", { class: "kpi-sub" }, e.note)];
}

function calendarCard(x, positions) {
  const title = "Calendar · events that move your positions";
  if (!x || x.status !== "ok" || !x.calendar?.length) return card(title, h("p", { class: "empty" }, "Written by the next daily Yubit brief."));
  const held = new Set((positions || []).map(p => p.symbol));
  const today = new Date().toLocaleDateString("en-CA");  // local YYYY-MM-DD
  const upcoming = x.calendar.filter(e => e.date >= today && e.affects.some(s => held.has(s)));
  if (!upcoming.length) return card(title, h("p", { class: "empty" }, "Nothing scheduled for what you hold."));
  return card(title, table(["When", "Event", "Affects", "Why it matters"], upcoming.map(e => calendarRow(e, held))));
}

function draw(view, snap) {
  if (!snap) { view.replaceChildren(h("p", { class: "empty" }, "Loading the desk…")); return; }
  const r = snap.roi || {};
  view.replaceChildren();
  view.append(head("Trading", `+${r.target_pct ?? 20}% / month`, "The trading floor",
    r.as_of ? `Daily Yubit audit read the account ${when(r.as_of)}. Prices refresh every 20 seconds.` : null));
  if (r.status === "error") { view.append(errorCard("Trading", r.error)); return; }
  if (r.status !== "ok" || r.month_start == null) {
    view.append(card("Trading", h("p", { class: "empty" }, "Waiting on the next daily Yubit run for a month-start figure.")));
    return;
  }
  // One consistent set of numbers: live if we have prices, otherwise the daily read.
  const y = live
    ? { ...live, equity: live.equity_usd }
    : { equity: r.equity, unrealized_pnl: r.unrealized_pnl, positions: r.positions, mtd_pct: r.mtd_pct,
        progress: r.progress, hit: r.hit, target_balance: r.target_balance, remaining_usd: r.remaining_usd };
  const v = portfolio(r, y);
  view.append(hero(r, v));
  if (live?.flags?.length) {
    view.append(h("div", { style: "margin-top:14px" }, card("Heads up", h("ul", { class: "report" }, live.flags.map(f => h("li", {}, f))), { cls: "alert" })));
  }
  view.append(h("div", { style: "margin-top:14px" }, tiles(r, v)));
  const accounts = accountsCard(r, v);
  if (accounts) view.append(h("div", { style: "margin-top:14px" }, accounts));
  view.append(h("div", { style: "margin-top:14px" }, equityCard(v, { first: firstDraw })));
  view.append(h("p", { class: "kpi-sub chart-note" }, "History is rebuilt from Yubit fills and ledgers at 5-minute prices (1-minute for the last few days), "
    + "pinned to each real daily read, plus Coinbase (a straight-line estimate before Sep 29). "
    + "Transfers between your accounts don't move this line."));
  firstDraw = false;
  view.append(h("div", { class: "grid g-hero", style: "margin-top:14px" },
    card(`Yubit open positions · ${(v.positions || []).length}`, h("div", {}, positionsTable(v.positions || []),
      live?.unpriced?.length ? h("p", { class: "kpi-sub" }, `* no live price for ${live.unpriced.join(", ")}; showing the last Yubit read`) : null)),
    // Yubit only, every row: past months exist only for Yubit, so the live row must match them.
    card("Months · Yubit account", (r.history || []).length
      ? table(["Month", "Start", "End", "Return"], r.history.map(m => m.month === r.month && v.yubit?.equity != null && r.month_start
        ? [`${m.month} (now)`, money(r.month_start, 0), money(v.yubit.equity, 0), pct(((v.yubit.equity + (r.transfers_out || 0)) / r.month_start - 1) * 100)]
        : [m.month, money(m.start, 0), money(m.end, 0), pct(m.return_pct)]), { numeric: [1, 2, 3] })
      : h("p", { class: "empty" }, "History starts this month."))));
  view.append(h("div", { style: "margin-top:14px" }, exitCard(snap.exit_plans, v.positions)));
  view.append(h("div", { style: "margin-top:14px" }, calendarCard(snap.exit_plans, v.positions)));
  view.append(h("div", { style: "margin-top:14px" }, coinbaseCard()));
  view.append(h("div", { style: "margin-top:14px" }, sourcesCard()));
}

function line(r, v) {
  if (v.mtd_pct == null) return "I'll have this month's figures after the next morning run, sir.";
  const tail = `${v.combined ? "across the whole portfolio " : ""}${live ? "at live prices" : "as of this morning's read"}`;
  return v.hit
    ? `You're up ${Math.round(v.mtd_pct)} percent this month ${tail}, sir. The 20 percent goal is behind you.`
    : `Up ${v.mtd_pct.toFixed(1)} percent this month ${tail}, with ${r.days_left} days left.`;
}

let announce = false;

async function refresh(view, snap) {
  const [liveRes, cbRes] = await Promise.allSettled([api("/live"), api("/coinbase")]);
  if ([liveRes, cbRes].some(r => r.status === "rejected" && r.reason?.message === "locked")) return;
  live = liveRes.status === "fulfilled" ? liveRes.value : null;  // fall back to the daily read, never mixed numbers
  coinbase = cbRes.status === "fulfilled" ? cbRes.value : { error: cbRes.reason?.message || "Coinbase unavailable" };
  if (!view.isConnected) return;
  draw(view, snap);
  if (announce) {
    announce = false;
    const r = snap?.roi || {};
    const y = live ? { ...live, equity: live.equity_usd } : { ...r };
    say(line(r, portfolio(r, y)));
  }
}

export default {
  id: "trading", label: "TRADING",
  render(view, snap, { speak = true } = {}) {
    firstDraw = true;
    draw(view, snap);
    announce = speak;  // spoken after the first live price, so Alfred matches the screen
    refresh(view, snap);
    clearInterval(timer);
    timer = setInterval(() => { if (!document.hidden) refresh(view, snap); }, POLL_MS);
    return null;
  },
  leave() {
    clearInterval(timer);
    timer = null;
    destroyChart();
  },
};
