// FUND & JOURNAL tab: TNFund NAV since the founding, monthly returns, and every closed trade
// with why it was closed (reasons live in pais-batcave/data/trade_notes.json on the Mac).
import { h, card, head, money, pct, num, when, day, lineChart, errorCard } from "/cave/js/ui.js";

const SYMBOL_SUFFIX = /USDT$|\.s$/;
const sideTag = side => h("span", { class: `tag ${side}` }, side);
const signed = v => h("span", { class: v >= 0 ? "up" : "down" }, money(v));

function kpis(s) {
  const stat = (label, value, sub, cls = "") => card(label, h("div", {},
    h("div", { class: `kpi-value ${cls}` }, value), sub ? h("div", { class: "kpi-sub" }, sub) : null), { cls: "kpi-card" });
  return h("div", { class: "grid g-4" },
    stat("Each $1 is now worth", `$${num(s.nav_per_unit, 2)}`, "every $1 in Yubit at the start, grown by trading alone"),
    stat("Trading return", pct(s.since_inception_twr_pct, 1), "since the start; money moved in or out doesn't count",
      s.since_inception_twr_pct >= 0 ? "up" : "down"),
    stat("Worst dip", pct(s.max_drawdown_pct, 1), "biggest fall from a high before recovering", "down"),
    stat("In Yubit now", money(s.equity_usd), s.last_snapshot_ts ? `futures + CFD incl. open trades · read ${when(s.last_snapshot_ts)}` : null));
}

function months(m) {
  const entries = Object.entries(m || {});
  if (!entries.length) return null;
  const label = month => new Date(`${month}-01T12:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  return card("Trading return by month", h("div", {}, h("div", { class: "month-strip" }, entries.map(([month, ret]) =>
    h("div", { class: "month-cell" }, h("span", { class: "kpi-label" }, label(month)),
      h("strong", { class: ret >= 0 ? "up" : "down" }, pct(ret, 1))))),
    h("p", { class: "kpi-sub" }, "The first month only counts from the day the fund started.")));
}

function journalRow(t) {
  const size = t.account === "cfd" ? `${num(t.qty, 2)} lot` : num(t.qty, t.qty < 1 ? 3 : 1);
  return h("article", { class: `jr ${t.net_pnl > 0 ? "won" : "lost"}` },
    h("div", { class: "jr-main" },
      h("div", { class: "jr-title" }, h("strong", {}, t.symbol.replace(SYMBOL_SUFFIX, "")), sideTag(t.side),
        h("span", { class: "jr-meta" }, `${t.account === "cfd" ? "CFD" : `${num(t.leverage)}×`} · ${size}`)),
      h("div", { class: "jr-when" }, `Closed ${when(t.closed_at)}`)),
    h("div", { class: "jr-prices mono" }, `${num(t.entry, t.entry < 10 ? 5 : 2)} → ${num(t.exit, t.exit < 10 ? 5 : 2)}`),
    h("div", { class: "jr-pnl mono" }, signed(t.net_pnl), h("small", { class: t.return_pct >= 0 ? "up" : "down" }, pct(t.return_pct, 2))),
    h("p", { class: t.reason ? "jr-reason" : "jr-reason none" }, t.reason || "No reason logged yet. Tell Claude why you closed it."));
}

// Real Yubit reads make the line. Hourly estimates between reads can't see trades placed since the last
// read, so they drift and snap back at the next one; only the newest, if it's past the last read, shows (as a live dot).
const ESTIMATE_SOURCE = "yubit_mark";
function navLine(nav) {
  const point = (p, est = false) => ({ label: when(p.t), value: p.nav, est });
  const real = nav.filter(p => p.source !== ESTIMATE_SOURCE);
  const last = nav.at(-1);
  const tail = last && last.source === ESTIMATE_SOURCE ? [point(last, true)] : [];
  return real.map(p => point(p)).concat(tail);
}

export default {
  id: "fund", label: "FUND & JOURNAL", title: "Fund & journal",
  render(view, snap) {
    const f = snap?.fund;
    if (!f || f.status !== "ok") {
      view.append(errorCard("Fund", f?.error || "The fund ledger hasn't been published yet."));
      return;
    }
    const s = f.summary;
    const navPoints = navLine(f.nav);
    view.append(
      head("TNFund", "FUND", "Fund & trade journal",
        `How your trading has done since ${day(f.since)}, counting only trading gains and losses (transfers in or out are left out), `
        + "and every trade you've closed since then with why you closed it."),
      kpis(f.stats),
      h("div", { class: "grid g-hero fund-row" },
        card("What $1 from the start is worth over time", lineChart(navPoints, { label: "Value of $1 from the start", ref: 1, format: v => `$${num(v, 2)}` }), { cls: "hud" }),
        months(f.monthly_returns_pct)),
      card(`Trade journal · ${s.trades} closed`,
        h("div", {},
          h("p", { class: "jr-summary mono" }, `${s.won} won · ${s.trades - s.won} lost · net `, signed(s.net_pnl)),
          h("div", { class: "journal" }, f.closed_trades.map(journalRow))),
        { cls: "hud" }));
  },
};
