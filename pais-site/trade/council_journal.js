// Council tab · TRADE JOURNAL: every Yubit trade Taran closed since the fund started, with why
// he closed it. Data: snapshot.fund.closed_trades (reasons from pais-batcave/data/trade_notes.json).
import { h, card, num, pct, money, when } from "/cave/js/ui.js";

function filterSelect(id, label, options, onChange) {
  const select = h("select", { id, class: "mono" }, h("option", { value: "" }, label), options.map(o => h("option", { value: o }, o)));
  select.addEventListener("change", onChange);
  return select;
}

function journalRow(t) {
  const size = t.account === "cfd" ? `${num(t.qty, 2)} lot` : num(t.qty, t.qty < 1 ? 3 : 1);
  return h("article", { class: `jr ${t.net_pnl > 0 ? "won" : "lost"}` },
    h("div", { class: "jr-main" },
      h("div", { class: "jr-title" }, h("strong", {}, t.symbol.replace(/USDT$|\.s$/, "")), h("span", { class: `tag ${t.side}` }, t.side),
        h("span", { class: "jr-meta" }, `${t.account === "cfd" ? "CFD" : `${num(t.leverage)}×`} · ${size}`)),
      h("div", { class: "jr-when" }, `Closed ${when(t.closed_at)}`)),
    h("div", { class: "jr-prices mono" }, `${num(t.entry, t.entry < 10 ? 5 : 2)} → ${num(t.exit, t.exit < 10 ? 5 : 2)}`),
    h("div", { class: "jr-pnl mono" }, h("span", { class: t.net_pnl >= 0 ? "up" : "down" }, money(t.net_pnl)),
      h("small", { class: t.return_pct >= 0 ? "up" : "down" }, pct(t.return_pct, 2))),
    h("p", { class: t.reason ? "jr-reason" : "jr-reason none" }, t.reason || "No reason logged yet. Tell Claude why you closed it."));
}

export function journalSection(snap) {
  const f = snap?.fund;
  if (!f || f.status !== "ok") return card("Trade journal", h("p", { class: "err" }, f?.error || "The trade ledger hasn't been published yet."));
  const trades = f.closed_trades || [];
  const list = h("div", { class: "journal" });
  const select = filterSelect("jr-filter", "All markets", [...new Set(trades.map(t => t.symbol.replace(/USDT$|\.s$/, "")))].sort(), () => fill());
  const fill = () => list.replaceChildren(...trades.filter(t => !select.value || t.symbol.replace(/USDT$|\.s$/, "") === select.value).map(journalRow));
  fill();
  const s = f.summary;
  return card(`Trade journal · ${s.trades} closed`, h("div", {},
    h("p", { class: "jr-summary mono" }, `${s.won} won · ${s.trades - s.won} lost · net `,
      h("span", { class: s.net_pnl >= 0 ? "up" : "down" }, money(s.net_pnl))),
    list), { cls: "hud", action: h("label", { class: "cl-filter" }, select) });
}
