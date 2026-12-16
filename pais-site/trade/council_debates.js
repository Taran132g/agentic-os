// Council tab · DEBATES: each followed trader argues the question through a persona grounded in
// their own posts and graded record; a news agent supplies the shared facts; consensus = weight x
// stance x conviction (Dr. Profit floor 30%). Debates only run when Taran asks Claude.
// Data: snapshot.council.debates + .debate_backtest (pais-batcave/publisher/council.py).
import { h, card, num, when } from "/cave/js/ui.js";

const short = name => name.replace(/^Trader /, "").replace(/ \(VIP\)$/, "");
const signed = (v, dp = 2) => `${v >= 0 ? "+" : ""}${num(v, dp)}`;
const lean = v => v >= 0.15 ? ["long", "long"] : v <= -0.15 ? ["short", "short"] : ["split", ""];

export function debateSummary(d) {
  const [label, cls] = lean(d.consensus);
  return h("div", { class: "db-mini" }, h("span", { class: `tag ${cls}` }, `council ${label} ${signed(d.consensus)}`),
    d.verdict?.action ? h("span", {}, d.verdict.action) : null);
}

function gauge(v) {
  return h("div", { class: "db-gauge-wrap" },
    h("div", { class: "cc-gauge", role: "img", "aria-label": `consensus ${num(v, 2)}` }, h("b", { style: `left:${(v + 1) * 50}%` })),
    h("div", { class: "db-scale mono" }, h("span", {}, "−1 short"), h("strong", {}, signed(v)), h("span", {}, "long +1")));
}

function voiceRow(v) {
  const cls = v.stance === "long" ? "long" : v.stance === "short" ? "short" : "";
  return h("li", { class: `db-voice ${v.has_history ? "" : "quiet"}` },
    h("div", { class: "db-who" }, h("strong", {}, short(v.trader)), h("span", { class: "kpi-sub mono" }, `${Math.round((v.weight || 0) * 100)}%`)),
    h("div", { class: "db-stance" }, h("span", { class: `tag ${cls}` }, v.stance),
      v.has_history ? h("div", { class: "cr-bar", title: `conviction ${num(v.conviction, 1)}` }, h("i", { style: `width:${v.conviction * 100}%` })) : null),
    h("p", { class: "db-reason" }, v.reason,
      v.has_history && (v.entry || v.stop || v.target)
        ? h("span", { class: "kpi-sub mono" }, ` · entry ${v.entry ?? "—"} · stop ${v.stop ?? "—"} · target ${v.target ?? "—"}`) : null));
}

function debateCard(d) {
  const v = d.verdict || {};
  const lv = d.news?.levels || {};
  const st = d.news?.structure || {};
  return h("article", { class: "db", id: `debate-${d.id}` },
    h("header", { class: "db-head" }, h("strong", { class: "db-asset" }, d.asset),
      v.conviction ? h("span", { class: `tag ${v.conviction === "high" ? "long" : v.conviction === "low" ? "" : "flag"}` }, `${v.conviction} conviction`) : null,
      h("span", { class: "kpi-sub mono" }, `agreement ${Math.round((d.agreement || 0) * 100)}%`),
      h("span", { class: "kpi-sub mono db-when" }, when(d.created))),
    h("p", { class: "db-q" }, d.question),
    gauge(d.consensus),
    v.action ? h("div", { class: "db-verdict" }, h("span", { class: "kpi-label" }, "Verdict"), h("strong", {}, v.action),
      v.summary ? h("p", {}, v.summary) : null) : null,
    h("ol", { class: "db-voices" }, (d.voices || []).map(voiceRow)),
    h("dl", { class: "ct-bias db-meta" },
      v.dissent ? [h("dt", {}, "Dissent"), h("dd", {}, v.dissent)] : null,
      v.change_mind ? [h("dt", {}, "Changes it"), h("dd", {}, v.change_mind)] : null,
      lv.last ? [h("dt", {}, "Levels"), h("dd", { class: "mono" }, `last ${num(lv.last, 2)} · zone A ${num(lv.zone_a, 2)} · B ${num(lv.zone_b, 2)} · RSI ${num(lv.rsi14, 0)}`)] : null,
      st.funding_rate != null ? [h("dt", {}, "Perps"), h("dd", { class: "mono" },
        `funding ${(st.funding_rate * 100).toFixed(4)}% · OI $${num((st.open_interest_usd || 0) / 1e9, 2)}B · L/S ${(st.long_short_ratio_7d || [])[0] ?? "—"}`)] : null),
    d.news?.headlines?.length ? h("details", { class: "sg-raw" }, h("summary", {}, `News (${d.news.headlines.length})`),
      h("ul", { class: "db-news" }, d.news.headlines.map(n => h("li", {}, n.title)))) : null);
}

function backtestCard(bt) {
  if (!bt) return null;
  const row = (label, s) => h("tr", {}, h("td", {}, label), h("td", { class: "num" }, String(s.took ?? s.n)),
    h("td", { class: `num ${(s.took_avg_r ?? s.avg_r) >= 0 ? "up" : "down"}` }, s.took_avg_r != null || s.avg_r != null ? `${signed(s.took_avg_r ?? s.avg_r)}R` : "—"),
    h("td", { class: "num" }, s.took_win != null || s.win != null ? `${Math.round((s.took_win ?? s.win) * 100)}%` : "—"),
    h("td", { class: "num" }, s.skipped_avg_r != null ? `${signed(s.skipped_avg_r)}R (${s.skipped})` : "—"));
  return card(`Backtest · ${bt.n} past calls replayed`, h("div", {},
    h("div", { class: "tbl-wrap" }, h("table", { class: "cl-table" },
      h("thead", {}, h("tr", {}, ["Strategy", "Trades", "Avg R", "Win", "Avg R of skipped"].map((t, i) => h("th", { class: i ? "num" : "" }, t)))),
      h("tbody", {}, row("Take every call", bt.take_all), row("Council agrees", bt.council),
        row("Weighted vote (no AI)", bt.weighted_vote), row("Dr. Profit persona agrees", bt.dr_profit_persona)))),
    h("p", { class: "kpi-sub" }, `Replayed as of each call: personas only saw earlier posts, records only counted calls graded 14+ days before, `
      + `weights were trust priors, no news. "Agrees" = consensus × direction ≥ ${bt.agree_threshold}. Small sample: read as a direction, not proof.`)));
}

export function debatesSection(c) {
  const debates = c.debates || [];
  return h("div", { class: "desk-stack" },
    backtestCard(c.debate_backtest),
    card("Council debates", debates.length ? h("div", { class: "db-list" }, debates.map(debateCard))
      : h("p", { class: "empty" }, "No debates yet. Ask Claude: “run a council debate on BTC”."),
    { cls: "hud", action: h("span", { class: "kpi-sub" }, "Run only when you ask Claude") }));
}
