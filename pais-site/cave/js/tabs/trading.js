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
let firstDraw = true;  // build the chart once per visit; later draws reuse it (keeps zoom/scroll)

// Traders whose calls you follow. Dr. Profit's Telegram calls also feed the PAIS listener on Oracle.
const SOURCES = [
  { name: "Dr. Profit", handle: "DrProfitCrypto", note: "Swing calls on BTC and majors; his Telegram signals feed your Dr. Profit listener." },
  { name: "DiligentPlane", handle: "DiligentPlane", note: "" },
  { name: "No Limit Gains", handle: "NoLimitGains", note: "" },
  { name: "Jason Pizzino", handle: "jasonpizzino", note: "Macro and market-cycle takes." },
  { name: "Kevin Xu", handle: "kevinxu", note: "" },
];


// Money Taran added to (+) or took out of (−) Yubit by time `ms`. Dollar figures are shown net of it,
// so a deposit never looks like trading profit; percentages stay on the real capital.
function addedBy(r, ms = Date.now()) {
  return (r.capital_flows || []).reduce((sum, f) => (Date.parse(f.at) <= ms ? sum + f.amount : sum), 0);
}

const monthStartMs = month => new Date(`${month}-01T00:00:00`).getTime();

// Yubit account view (live if priced). Equity, month start and target are net of money added;
// MTD, progress and "to go" come from the real numbers, so they don't change.
function yubitView(r, y) {
  const added = addedBy(r);
  const equity = y.equity == null ? null : y.equity - added;
  return {
    ...y, yubit: y, added, equity,
    month_start: r.month_start == null ? null : r.month_start - addedBy(r, monthStartMs(r.month)),
    target_balance: equity == null || y.remaining_usd == null ? y.target_balance - added : equity + y.remaining_usd,
  };
}

function addedNote(r, ms) {
  const a = addedBy(r, ms);
  return a ? ` · excludes ${money(Math.abs(a))} ${a > 0 ? "you added" : "you took out"}` : "";
}

function liveBadge(r) {
  if (!live) return h("span", { class: "live-badge off" }, `Last real read ${ago(r.as_of)}`);
  return h("span", { class: "live-badge" }, h("i", { class: "light ok" }), `LIVE · priced ${new Date(live.priced_at).toLocaleTimeString()}`);
}

function hero(r, v) {
  return h("section", { class: `card roi-hero ${v.hit ? "win" : ""}` },
    h("div", {},
      h("div", { class: "kpi-label" }, `Yubit · ${new Date(`${r.month}-01T12:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" })} · month to date`),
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
    tile("Month start", money(v.month_start), `from ${r.month_start_source}${addedNote(r, monthStartMs(r.month))}`),
    tile("Equity", money(v.equity), `${live ? "balance + live open P/L" : "at last daily read"}${addedNote(r)}`),
    tile("Open P/L", money(v.unrealized_pnl), `${(v.positions || []).length} Yubit positions`, (v.unrealized_pnl || 0) >= 0 ? "up" : "down"),
    tile("Target balance", money(v.target_balance), v.hit ? "reached" : `${money(v.remaining_usd)} to go`));
}

// Money moved in or out of Yubit isn't a gain or loss: returns add back what left and subtract what came in.
function transferNote(r) {
  const t = (r.transfers || []).filter(x => x.from === "yubit" || x.to === "yubit");
  if (!t.length) return null;
  return h("p", { class: "kpi-sub" }, t.map(x =>
    `${day(x.date)}: ${money(x.amount)} ${x.to === "yubit" ? "moved into" : "moved out of"} Yubit.`).join(" "),
    " Returns add back money moved out and subtract money moved in, so it's never a gain or loss.");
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
  // Yubit only. Dollar columns are net of money added by then; returns use the real numbers.
  const next = m => { const [y, mo] = m.split("-").map(Number); return monthStartMs(mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`); };
  return card("Months · Yubit account", (r.history || []).length
    ? table(["Month", "Start", "End", "Return"], r.history.map(m => {
      const start = m.start - addedBy(r, monthStartMs(m.month));
      if (m.month === r.month && v.yubit?.equity != null && r.month_start) {
        return [`${m.month} (now)`, money(start, 0), money(v.equity, 0), pct(((v.yubit.equity + (r.transfers_out || 0)) / r.month_start - 1) * 100)];
      }
      return [m.month, money(start, 0), money(m.end - addedBy(r, next(m.month) - 1), 0), pct(m.return_pct)];
    }), { numeric: [1, 2, 3] })
    : h("p", { class: "empty" }, "History starts this month."));
}

function overview(r, v, snap) {
  const out = [hero(r, v)];
  if (live?.flags?.length) out.push(card("Heads up", h("ul", { class: "report" }, live.flags.map(f => h("li", {}, f))), { cls: "alert" }));
  out.push(tiles(r, v), equityCard(v, { first: firstDraw }),
    h("p", { class: "kpi-sub chart-note" }, "Yubit futures + CFD equity, rebuilt from Yubit fills and ledgers and pinned to each real read. "
      + `Shown net of money you moved in or out (${money(v.added)} net: `
      + (r.capital_flows || []).map(f => `${f.amount > 0 ? "+" : "−"}${money(Math.abs(f.amount), 0)} on ${day(f.at)}`).join(", ")
      + "), so the line is trading only."));
  firstDraw = false;
  out.push(card(`Open positions · ${(v.positions || []).length} on Yubit`, h("div", {}, positionsTable(v.positions || [], snap.exit_plans),
    live?.unpriced?.length ? h("p", { class: "kpi-sub" }, `* no live price for ${live.unpriced.join(", ")}; showing the last Yubit read`) : null)));
  return out;
}

function accounts(r, v) {
  const moves = transferNote(r);
  return [monthsCard(r, v), moves ? card("Money in and out of Yubit", moves) : null, sourcesCard()];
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
  const v = yubitView(r, y);
  if (!SECTIONS.some(s => s.id === section)) section = "overview";
  const body = section === "exits" ? exitSection(snap.exit_plans, v.positions)
    : section === "calendar" ? calendarSection(snap.exit_plans, v.positions)
    : section === "accounts" ? accounts(r, v)
    : overview(r, v, snap);
  view.append(sectionNav(view, snap, v), h("div", { class: "desk-stack" }, body.filter(Boolean)));
}

function line(r, v) {
  if (v.mtd_pct == null) return "I'll have this month's figures after the next morning run, sir.";
  const tail = live ? "at live prices" : "as of this morning's read";
  return v.hit
    ? `You're up ${Math.round(v.mtd_pct)} percent this month ${tail}, sir. The 20 percent goal is behind you.`
    : `Up ${v.mtd_pct.toFixed(1)} percent this month ${tail}, with ${r.days_left} days left.`;
}

let announce = false;

async function refresh(view, snap) {
  const [liveRes] = await Promise.allSettled([api("/live")]);
  if (liveRes.status === "rejected" && liveRes.reason?.message === "locked") return;
  live = liveRes.status === "fulfilled" ? liveRes.value : null;  // fall back to the daily read, never mixed numbers
  if (!view.isConnected) return;
  draw(view, snap);
  if (announce) {
    announce = false;
    const r = snap?.roi || {};
    const y = live ? { ...live, equity: live.equity_usd } : { ...r };
    say(line(r, yubitView(r, y)));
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
