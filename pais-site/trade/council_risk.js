// Council tab · RISK and STOPS sections. Data: snapshot.council.scenarios / .stops / .alerts
// (pais-batcave/publisher/council_risk.py). Scenario assumption: crypto + crypto stocks move
// the same % as BTC; oil, gold and indices hold.
import { h, card, num, money, when } from "/cave/js/ui.js";

const strip = s => s.replace(/USDT$|\.s$/, "");
const dp = v => (v != null && v < 10 ? 4 : 2);

export function riskSection(c) {
  const sc = c.scenarios;
  if (!sc?.rows?.length) return card("If BTC drops", h("p", { class: "empty" }, "No open BTC-linked positions."));
  const acct = sc.accounts || {};
  const banner = h("div", { class: "rk-banner" },
    h("div", {}, h("span", { class: "kpi-label" }, "Futures wallet wiped"),
      h("strong", { class: "kpi-value down" }, sc.futures_liq_btc ? `BTC ≈ ${num(sc.futures_liq_btc)}` : "not within 100%"),
      h("span", { class: "kpi-sub" }, sc.futures_liq_drop_pct ? `a ${num(sc.futures_liq_drop_pct, 1)}% drop from ${num(sc.btc)} · equity ${money(acct.futures_equity)}` : "")),
    h("div", {}, h("span", { class: "kpi-label" }, "CFD stop-out (margin < 50%)"),
      h("strong", { class: "kpi-value warn" }, sc.cfd_stop_out_btc ? `BTC ≈ ${num(sc.cfd_stop_out_btc)}` : "no BTC-linked CFD risk"),
      h("span", { class: "kpi-sub" }, sc.cfd_stop_out_drop_pct ? `a ${num(sc.cfd_stop_out_drop_pct, 1)}% drop · equity ${money(acct.cfd_equity)}` : "")));
  const rows = sc.rows.map(r => h("tr", { class: r.futures_liquidated ? "rk-dead" : r.label ? "rk-level" : "" },
    h("td", { class: "num" }, `−${num(r.drop_pct, r.drop_pct % 1 ? 1 : 0)}%`),
    h("td", { class: "num" }, num(r.btc)),
    h("td", {}, r.label || ""),
    h("td", { class: "num down" }, money(r.pnl)),
    h("td", { class: `num ${r.futures_equity <= 0 ? "down" : ""}` }, money(r.futures_equity)),
    h("td", { class: "num" }, money(r.cfd_equity)),
    h("td", {}, r.futures_liquidated ? h("span", { class: "tag short" }, "futures liquidated")
      : r.cfd_stopped_out ? h("span", { class: "tag flag" }, "CFD stop-out") : h("span", { class: "kpi-sub" }, "survives"))));
  return card("If BTC drops", h("div", { class: "desk-stack" }, banner,
    h("div", { class: "tbl-wrap" }, h("table", { class: "cl-table" },
      h("thead", {}, h("tr", {}, ["Drop", "BTC", "Level", "Open P&L change", "Futures equity", "CFD equity", ""]
        .map((t, i) => h("th", { class: [0, 1, 3, 4, 5].includes(i) ? "num" : "" }, t)))),
      h("tbody", {}, rows))),
    h("p", { class: "kpi-sub" }, "Assumes ETH, alts, COIN and CRCL fall the same % as BTC (they usually fall harder), oil and gold don't move. "
      + "Liquidation ≈ futures equity below ~0.5% of open notional; Yubit's exact maintenance tiers vary.")), { cls: "hud" });
}

export function stopsSection(c) {
  const rows = c.stops || [];
  if (!rows.length) return card("Stops checklist", h("p", { class: "empty" }, "Flat: no open positions."));
  const missing = rows.filter(r => !r.stop);
  const total = rows.reduce((a, r) => a + (r.risk_from_mark || 0), 0);
  return card("Stops checklist", h("div", { class: "desk-stack" },
    h("p", { class: "lede-sm" }, missing.length
      ? `${missing.length} of ${rows.length} positions have no stop on Yubit. If every stop below hits from here: ${money(total)}.`
      : `Every position has a stop. If all of them hit from here: ${money(total)}.`),
    h("ol", { class: "sk-list" }, rows.map(r => h("li", { class: `sk ${r.stop ? "set" : "missing"}` },
      h("span", { class: "sk-check", "aria-hidden": "true" }, r.stop ? "✓" : "!"),
      h("div", { class: "sk-id" }, h("strong", {}, `${strip(r.symbol)} ${r.side}`),
        h("span", { class: "kpi-sub mono" }, `mark ${num(r.mark, dp(r.mark))} · entry ${num(r.entry, dp(r.entry))}`)),
      h("div", { class: "sk-level" },
        r.stop ? h("span", {}, "Stop set ", h("strong", { class: "mono" }, num(r.stop, dp(r.stop))))
          : r.suggested ? h("span", {}, h("span", { class: "tag short" }, "no stop"), " set it at ", h("strong", { class: "mono" }, num(r.suggested, dp(r.suggested))),
            h("span", { class: "kpi-sub" }, ` (${levelName(r)})`))
            : h("span", {}, h("span", { class: "tag short" }, "no stop"), h("span", { class: "kpi-sub" }, " no Watchlist level below the mark: pick one")),
      ),
      h("div", { class: "sk-risk mono" }, r.risk_from_mark != null ? h("span", {}, h("span", { class: "down" }, money(r.risk_from_mark)), h("small", { class: "kpi-sub" }, " from here")) : "—",
        r.loss_vs_entry != null ? h("small", { class: "kpi-sub" }, ` · ${money(r.loss_vs_entry)} vs entry`) : null)))),
    alertsNote(c.alerts)), { cls: "hud" });
}

function levelName(r) {
  const z = r.zone || {};
  if (r.suggested === z.zone_a) return "Watchlist Zone A";
  if (r.suggested === z.zone_b) return "Watchlist Zone B";
  if (r.suggested === z.invalid) return "Watchlist invalid line";
  return "Watchlist level";
}

function alertsNote(alerts) {
  if (!alerts?.length) return null;
  return h("div", { class: "sk-alerts" },
    h("span", { class: "kpi-label" }, "Telegram alerts armed"),
    h("p", { class: "kpi-sub" }, "The server checks prices every 2 minutes and messages @ultimate_traderbot once when any of these is crossed:"),
    h("div", { class: "cc-votes" }, alerts.map(a => h("span", { class: "cc-vote short" },
      `${strip(a.symbol)} ${a.side === "long" ? "≤" : "≥"} ${num(a.level, dp(a.level))}`))));
}

export const syncedAt = c => c.yubit_as_of ? `Yubit read ${when(c.yubit_as_of)}` : "";
