// 02 TRADING — monthly return goal on the Yubit account, marked to live prices.
// The daily Yubit run supplies balance + positions (and one equity point per day);
// between runs every number is re-marked at live prices so they always agree:
// equity = balance + Σ open P/L, MTD = equity / month start − 1.
import { say } from "../alfred.js";
import { equityCard, destroy as destroyChart } from "../equity_tv.js";
import { api, h, card, head, money, num, pct, meter, table, when, ago, day, errorCard } from "../ui.js";
import { exitSection, groupOf, planHealth, short } from "./desk/exits.js";
import { calendarSection, upcomingDays } from "./desk/calendar.js";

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

const DESK_KEY = "pais-desk-section";
const SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "exits", label: "Exit plan" },
  { id: "calendar", label: "Calendar" },
  { id: "accounts", label: "Accounts" },
];
const SOON_DAYS = 7;
const savedSection = () => { try { return localStorage.getItem(DESK_KEY) || "overview"; } catch { return "overview"; } };
let section = savedSection();

function stopCell(p) {
  if (p.sl == null) return h("span", { class: "tag flag" }, "no stop");
  if (p.mark == null) return num(p.sl, 2);
  const away = (p.side === "short" ? p.sl / p.mark - 1 : 1 - p.sl / p.mark) * 100;
  return h("span", {}, num(p.sl, 2), h("br"), h("span", { class: "muted" }, `${num(away, 1)}% away`));
}

// Held positions in exit-map group order, so the table reads in the same order as the plan.
function positionsTable(positions, x) {
  const groups = groupOf(x);
  const order = (x?.groups || []).map(g => g.name);
  const rank = p => groups[p.symbol] ? order.indexOf(groups[p.symbol]) : order.length;
  const rows = [...positions].sort((a, b) => rank(a) - rank(b) || (b.notional || 0) - (a.notional || 0));
  return table(["Position", "Side", "Qty", "Entry", "Mark", "Open P/L", "Stop", "Target"],
    rows.map(p => [
      h("span", { class: "pos-name" }, h("strong", {}, short(p.symbol)),
        h("span", { class: "muted" }, ` ${p.account}${p.leverage ? ` · ${num(p.leverage)}×` : ""}`), h("br"),
        groups[p.symbol] ? h("span", { class: "pos-group" }, groups[p.symbol]) : h("span", { class: "pos-group none" }, "no exit plan")),
      h("span", { class: `tag ${p.side}` }, p.side),
      num(p.qty, 4), num(p.entry, 2),
      h("span", { title: p.marked_live ? "live price" : "last Yubit read" }, num(p.mark, 2), p.marked_live === false ? " *" : ""),
      h("span", { class: (p.upnl || 0) >= 0 ? "up" : "down" }, money(p.upnl), p.upnl_pct != null ? h("br") : null,
        p.upnl_pct != null ? h("span", { class: "muted" }, pct(p.upnl_pct)) : null),
      stopCell(p),
      p.tp == null ? "—" : num(p.tp, 2)]),
    { numeric: [2, 3, 4, 5, 6, 7] });
}

function monthsCard(r, v) {
  // Yubit only, every row: past months exist only for Yubit, so the live row must match them.
  return card("Months · Yubit account", (r.history || []).length
    ? table(["Month", "Start", "End", "Return"], r.history.map(m => m.month === r.month && v.yubit?.equity != null && r.month_start
      ? [`${m.month} (now)`, money(r.month_start, 0), money(v.yubit.equity, 0), pct(((v.yubit.equity + (r.transfers_out || 0)) / r.month_start - 1) * 100)]
      : [m.month, money(m.start, 0), money(m.end, 0), pct(m.return_pct)]), { numeric: [1, 2, 3] })
    : h("p", { class: "empty" }, "History starts this month."));
}

function overview(r, v, snap) {
  const out = [hero(r, v)];
  if (live?.flags?.length) out.push(card("Heads up", h("ul", { class: "report" }, live.flags.map(f => h("li", {}, f))), { cls: "alert" }));
  out.push(tiles(r, v), equityCard(v, { first: firstDraw }),
    h("p", { class: "kpi-sub chart-note" }, "Rebuilt from Yubit fills and ledgers, pinned to each real daily read, plus Coinbase. "
      + "Moving money between your accounts doesn't move this line."));
  firstDraw = false;
  out.push(card(`Open positions · ${(v.positions || []).length} on Yubit`, h("div", {}, positionsTable(v.positions || [], snap.exit_plans),
    live?.unpriced?.length ? h("p", { class: "kpi-sub" }, `* no live price for ${live.unpriced.join(", ")}; showing the last Yubit read`) : null)));
  return out;
}

function accounts(r, v) {
  return [accountsCard(r, v), h("div", { class: "grid g-hero" }, coinbaseCard(), monthsCard(r, v)), sourcesCard()];
}

function sectionNav(view, snap, v) {
  const health = planHealth(snap.exit_plans, v.positions);
  const soon = upcomingDays(snap.exit_plans, v.positions)
    .filter(d => (new Date(`${d.date}T12:00:00`) - Date.now()) / 86_400_000 <= SOON_DAYS).length;
  const badge = {
    exits: health?.stale ? h("span", { class: "dn-badge warn", title: "plan out of date" }, "!") : null,
    calendar: soon ? h("span", { class: "dn-badge", title: `${soon} days with events this week` }, soon) : null,
  };
  return h("nav", { class: "desk-nav", "aria-label": "Desk sections" }, SECTIONS.map(s => h("button", {
    type: "button", class: "dn-btn", "aria-pressed": String(s.id === section),
    onclick: () => {
      if (s.id === section) return;
      if (section === "overview") { destroyChart(); firstDraw = true; }
      section = s.id;
      try { localStorage.setItem(DESK_KEY, section); } catch { /* private mode */ }
      draw(view, snap);
    },
  }, s.label, badge[s.id])));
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
  if (!SECTIONS.some(s => s.id === section)) section = "overview";
  const body = section === "exits" ? exitSection(snap.exit_plans, v.positions)
    : section === "calendar" ? calendarSection(snap.exit_plans, v.positions)
    : section === "accounts" ? accounts(r, v)
    : overview(r, v, snap);
  view.append(sectionNav(view, snap, v), h("div", { class: "desk-stack" }, body.filter(Boolean)));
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
