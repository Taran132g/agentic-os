// COUNCIL tab: the six Telegram traders Taran follows, weighted into one read per market and
// checked against his live Yubit book. Sections: Brief · Signals · Debates · Leaderboard · Weight network · My positions ·
// Risk · Stops · Trade journal. (Brief and feed live in Telegram / the Claude chat.)
// Data: snapshot.council (pais-batcave/publisher/council.py) + snapshot.roi.positions (Yubit).
import { h, card, head, num, money, ago, errorCard } from "/cave/js/ui.js";
import { riskSection, stopsSection, syncedAt } from "/trade/council_risk.js";
import { journalSection } from "/trade/council_journal.js";
import { signalsSection } from "/trade/council_signals.js";
import { debatesSection } from "/trade/council_debates.js";
import { briefSection } from "/trade/council_brief.js";

const PRIORITY = "Dr. Profit (VIP)";
const SVG_NS = "http://www.w3.org/2000/svg";
const LEAN = 0.15;
const short = name => name.replace(/^Trader /, "").replace(/ \(VIP\)$/, "");
const signedR = r => r == null ? "—" : `${r >= 0 ? "+" : ""}${num(r, 2)}R`;

// ---------- shared maths ----------
const STOCKS = new Set(["NVDA", "COIN", "CRCL", "MSTR", "TSLA", "AAPL", "MSFT", "AMZN", "GOOGL", "META", "PLTR", "HOOD",
  "AMD", "COHR", "CRDO", "MRNA", "SNDK", "ORCL", "AVGO", "TSM", "NFLX", "SHOP", "IBM", "SPCX", "PYPL"]);
const ALIAS = { XAU: "Gold", GOLD: "Gold", XAG: "Gold", WTI: "Oil", OIL: "Oil", CL: "Oil", SP500: "Indices", SPX: "Indices", NAS100: "Indices" };
function marketOf(symbol) {   // mirrors publisher/council.py market_of
  let s = symbol.toUpperCase().split(".")[0];
  for (const suf of ["USDT", "USD"]) if (s.endsWith(suf) && s.length > suf.length) s = s.slice(0, -suf.length);
  if (s === "BTC" || s === "ETH") return s;
  return ALIAS[s] || (STOCKS.has(s) ? "Stocks" : "Alts");
}

// Weighted mean of the traders who have a view on the market; coverage = their share of total weight.
function consensus(c) {
  const w = Object.fromEntries(c.ranking.map(r => [r.name, r.weight]));
  const out = {};
  for (const [m, by] of Object.entries(c.stances || {})) {
    const names = Object.keys(by);
    const cover = names.reduce((a, n) => a + (w[n] || 0), 0);
    out[m] = { value: cover ? names.reduce((a, n) => a + (w[n] || 0) * by[n], 0) / cover : 0, cover, by };
  }
  return out;
}

// ---------- leaderboard ----------
function spark(eq) {
  if (!eq?.length) return h("span", { class: "kpi-sub" }, "—");
  const w = 96, ht = 28, lo = Math.min(0, ...eq), hi = Math.max(0, ...eq), span = hi - lo || 1;
  const x = i => (i / Math.max(1, eq.length - 1)) * (w - 4) + 2, y = v => ht - 3 - ((v - lo) / span) * (ht - 6);
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${w} ${ht}`);
  svg.setAttribute("class", "cl-spark");
  svg.setAttribute("aria-hidden", "true");
  const tone = eq.at(-1) >= 0 ? "var(--ok)" : "var(--danger)";
  svg.innerHTML = `<line x1="0" x2="${w}" y1="${y(0)}" y2="${y(0)}" style="stroke:var(--edge-2)"/>`
    + `<polyline fill="none" style="stroke:${tone};stroke-width:1.6" points="${eq.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")}"/>`
    + `<circle r="2.4" cx="${x(eq.length - 1)}" cy="${y(eq.at(-1))}" style="fill:${tone}"/>`;
  return svg;
}

function leaderboard(c) {
  const top = Math.max(...c.ranking.map(r => r.weight));
  const rows = c.ranking.map((r, i) => {
    const graded = c.ranked && r.graded != null;
    const cell = (v, cls = "") => h("td", { class: `num ${cls}` }, v);
    return h("tr", { class: r.name === PRIORITY ? "priority" : "" },
      h("td", { class: "cl-rank" }, String(i + 1)),
      h("td", {}, h("div", { class: "cl-name" }, h("strong", {}, r.name),
        r.name === PRIORITY ? h("span", { class: "tag flag" }, "★ priority") : null,
        graded && r.graded < 15 ? h("span", { class: "tag" }, "small sample") : null,
        graded && r.graded === 0 ? h("span", { class: "tag" }, "levels in charts only") : null)),
      cell(graded ? num(r.graded) : "—"),
      cell(graded && r.graded ? `${Math.round(r.win * 100)}%` : "—"),
      cell(graded && r.graded ? num(r.avg_r, 2) : "—"),
      cell(graded && r.graded ? signedR(r.expectancy) : "—", graded && r.graded ? (r.expectancy >= 0 ? "up" : "down") : ""),
      h("td", {}, graded && r.calls ? h("div", { class: "cl-meter" }, h("div", { class: "cr-bar" }, h("i", { style: `width:${Math.round(r.match * 100)}%` })),
        h("span", { class: "mono" }, `${Math.round(r.match * 100)}%`)) : "—"),
      h("td", {}, spark(r.equity)),
      followedCell(c.copied?.[r.name]),
      h("td", {}, h("div", { class: "cl-meter" }, h("div", { class: `cr-bar ${r.name === PRIORITY ? "gold" : ""}` }, h("i", { style: `width:${(r.weight / top) * 100}%` })),
        h("strong", { class: "mono" }, `${Math.round(r.weight * 100)}%`))));
  });
  if (c.me?.graded) rows.unshift(meRow(c.me));
  const note = c.ranked
    ? `${c.ranking.reduce((a, r) => a + (r.graded || 0), 0)} calls graded against real hourly prices, stop first when a candle hits both. `
      + `No stop given → 2× daily-range stop. Re-ranked Sundays · last ${ago(c.ranking_at)}.`
    : "Ranking pending: weights are your trust priors until the first graded run finishes.";
  return card("Leaderboard", h("div", {},
    h("div", { class: "tbl-wrap" }, h("table", { class: "cl-table" },
      h("thead", {}, h("tr", {}, ["", "Trader", "Calls", "Win", "Avg R", "Expectancy", "Style match", "Equity", "You following", "Weight"]
        .map((t, i) => h("th", { class: (i >= 2 && i <= 5) || i === 8 ? "num" : "" }, t)))),
      h("tbody", {}, rows))),
    h("p", { class: "kpi-sub" }, note),
    h("p", { class: "kpi-sub" }, "Your row is graded like a trader's stop-less call: R = your move ÷ 2× the daily range when you entered "
      + "(your real risk per trade isn't recorded). \"You following\" = your P&L on closed trades opened within 24h after that trader called the same asset and side.")), { cls: "hud" });
}

function followedCell(f) {
  if (!f) return h("td", { class: "num kpi-sub" }, "—");
  return h("td", { class: "num cl-stack" }, h("span", { class: f.net >= 0 ? "up" : "down" }, money(f.net)),
    h("small", { class: "kpi-sub" }, `${f.trades} trade${f.trades === 1 ? "" : "s"} · ${f.won} won`));
}

function meRow(m) {
  const cell = (v, cls = "") => h("td", { class: `num ${cls}` }, v);
  return h("tr", { class: "me" },
    h("td", { class: "cl-rank" }, "★"),
    h("td", {}, h("div", { class: "cl-name" }, h("strong", {}, "You (Yubit)"), h("span", { class: "tag long" }, "your trades"))),
    cell(num(m.graded)), cell(`${Math.round(m.win * 100)}%`), cell(num(m.avg_r, 2)),
    cell(signedR(m.expectancy), m.expectancy >= 0 ? "up" : "down"),
    h("td", {}, h("div", { class: "cl-meter" }, h("div", { class: "cr-bar" }, h("i", { style: "width:100%" })), h("span", { class: "mono" }, "100%"))),
    h("td", {}, spark(m.equity)),
    h("td", { class: "num kpi-sub" }, "—"),
    h("td", { class: "kpi-sub" }, "not a voter"));
}

// ---------- weight network ----------
function network(c, cons, positions) {
  const traders = c.ranking;
  const markets = (c.markets || []).filter(m => cons[m] || positions.some(p => marketOf(p.symbol) === m));
  const W = 980, rowT = 70, rowM = 78, rowP = 84;
  const H = Math.max(traders.length * rowT, markets.length * rowM, positions.length * rowP) + 60;
  const ty = i => 50 + i * rowT + (H - 60 - traders.length * rowT) / 2;
  const my = i => 50 + i * rowM + (H - 60 - markets.length * rowM) / 2;
  const py = i => 50 + i * rowP + (H - 60 - positions.length * rowP) / 2;
  const X = [140, 490, 830];
  let s = "";
  traders.forEach((t, i) => markets.forEach((m, j) => {
    const st = cons[m]?.by[t.name];
    if (st == null) return;
    const tone = st >= 0 ? "var(--ok)" : "var(--danger)";
    s += `<path d="M${X[0] + 80},${ty(i)} C${X[0] + 230},${ty(i)} ${X[1] - 180},${my(j)} ${X[1] - 34},${my(j)}" fill="none" style="stroke:${tone};stroke-opacity:.55;stroke-width:${Math.max(0.8, t.weight * Math.abs(st) * 26).toFixed(1)}"/>`;
  }));
  positions.forEach((p, k) => {
    const j = markets.indexOf(marketOf(p.symbol));
    if (j < 0) return;
    const v = cons[markets[j]]?.value ?? 0;
    s += `<path d="M${X[1] + 34},${my(j)} C${X[1] + 160},${my(j)} ${X[2] - 150},${py(k)} ${X[2] - 80},${py(k)}" fill="none" style="stroke:var(--hud);stroke-opacity:.6;stroke-width:${(1 + Math.abs(v) * 7).toFixed(1)}"/>`;
  });
  const txt = (x, y, body, style, anchor = "start") => `<text x="${x}" y="${y}" text-anchor="${anchor}" style="${style}">${body}</text>`;
  const label = "font:600 13px var(--font-sans, Inter, sans-serif);fill:var(--ink)";
  const mono = c2 => `font:11px var(--font-mono);fill:${c2}`;
  traders.forEach((t, i) => {
    const pri = t.name === PRIORITY;
    s += `<rect x="${X[0] - 90}" y="${ty(i) - 20}" width="170" height="40" rx="6" style="fill:var(--plate-3);stroke:${pri ? "var(--signal)" : "var(--edge-2)"};stroke-width:${pri ? 2 : 1}"/>`
      + txt(X[0] - 78, ty(i) - 3, short(t.name), label) + txt(X[0] - 78, ty(i) + 13, `w ${Math.round(t.weight * 100)}%`, mono(pri ? "var(--signal)" : "var(--ink-2)"));
  });
  markets.forEach((m, j) => {
    const v = cons[m]?.value;
    const tone = v == null ? "var(--ink-2)" : v > LEAN ? "var(--ok)" : v < -LEAN ? "var(--danger)" : "var(--ink-2)";
    s += `<circle cx="${X[1]}" cy="${my(j)}" r="34" style="fill:var(--plate);stroke:${tone};stroke-width:2.5"/>`
      + txt(X[1], my(j) - 2, m, "font:700 14px var(--font-sans, Inter, sans-serif);fill:var(--ink)", "middle")
      + txt(X[1], my(j) + 15, v == null ? "no view" : `${v >= 0 ? "+" : ""}${num(v, 2)}`, mono(tone), "middle");
  });
  positions.forEach((p, k) => {
    const [act] = positionVerdict(p, cons);
    s += `<rect x="${X[2] - 80}" y="${py(k) - 22}" width="200" height="44" rx="6" style="fill:var(--plate-3);stroke:var(--edge-2)"/>`
      + txt(X[2] - 68, py(k) - 4, `${p.symbol.replace(/USDT$|\.s$/, "")} ${p.side}`, label)
      + txt(X[2] - 68, py(k) + 13, act, mono("var(--hud)"));
  });
  s += [["TRADERS", X[0] - 90], ["MARKETS", X[1] - 30], ["YOUR YUBIT BOOK", X[2] - 80]]
    .map(([t, x]) => txt(x, 18, t, "font:600 11px var(--font-mono);letter-spacing:.12em;fill:var(--ink-2)")).join("");
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("class", "cn-svg");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Traders feed weighted votes into markets, which map onto your open positions");
  svg.innerHTML = s;
  return card("Weight network", h("div", {},
    h("p", { class: "kpi-sub" }, "Line thickness = trader weight × conviction; green long, red short. Markets sum the votes; blue lines carry the read onto each open position."),
    h("div", { class: "tbl-wrap" }, svg)), { cls: "hud" });
}

// ---------- my positions ----------
function positionVerdict(p, cons) {
  const read = cons[marketOf(p.symbol)];
  const dir = p.side === "short" ? -1 : 1;
  if (!p.sl) return ["SET A STOP", "short"];
  if (!read) return ["NO COVERAGE", ""];
  const agree = read.value * dir;
  return agree >= LEAN ? ["HOLD", "long"] : agree <= -LEAN ? ["TRIM / CLOSE", "short"] : ["SPLIT · YOUR CALL", ""];
}

function myPositions(c, cons, positions) {
  if (!positions.length) return card("My positions vs the council", h("p", { class: "empty" }, "Flat: no open Yubit positions in the last sync."));
  return card("My positions vs the council", h("div", { class: "cp-list" }, positions.map(p => {
    const m = marketOf(p.symbol);
    const read = cons[m];
    const [act, cls] = positionVerdict(p, cons);
    const dir = p.side === "short" ? -1 : 1;
    const voters = read ? Object.entries(read.by) : [];
    return h("article", { class: "cp" },
      h("div", { class: "cp-id" }, h("h3", {}, `${p.symbol.replace(/USDT$|\.s$/, "")} ${p.side}`),
        h("span", { class: "kpi-sub" }, `${p.account === "cfd" ? "CFD" : `${num(p.leverage)}×`} · ${num(p.qty, p.qty < 1 ? 3 : 2)} · ${m}`),
        h("dl", { class: "ct-bias" },
          h("dt", {}, "entry"), h("dd", { class: "mono" }, num(p.entry, p.entry < 10 ? 5 : 2)),
          h("dt", {}, "mark"), h("dd", { class: "mono" }, num(p.mark, p.mark < 10 ? 5 : 2)),
          h("dt", {}, "stop"), h("dd", { class: `mono ${p.sl ? "" : "down"}` }, p.sl ? num(p.sl, p.sl < 10 ? 5 : 2) : "NONE"),
          h("dt", {}, "uPnL"), h("dd", { class: `mono ${p.upnl >= 0 ? "up" : "down"}` }, money(p.upnl)))),
      h("div", { class: "cp-act" }, h("span", { class: `tag ${cls} cp-verdict` }, act),
        read ? h("p", { class: "kpi-sub" }, `${m} council ${read.value >= 0 ? "+" : ""}${num(read.value, 2)} · ${Math.round(read.cover * 100)}% weight with a view`) : null,
        h("div", { class: "cc-votes" }, voters.map(([n, s]) => h("span", { class: `cc-vote ${s * dir > LEAN ? "long" : s * dir < -LEAN ? "short" : "flat"}` },
          `${short(n)} ${s * dir > LEAN ? "agrees" : s * dir < -LEAN ? "against" : "flat"}`)))),
      h("p", { class: "cp-why" }, !p.sl ? "No stop on Yubit. Set one before anything else; the council read is secondary."
        : !read ? `None of your traders has called ${m} in the last 10 days, so the council can't back this. Manage it on your own plan.`
          : act === "HOLD" ? "The weighted council leans your way. Keep the stop where it is."
            : act === "TRIM / CLOSE" ? "The weighted council leans against this position. Cut size or tighten the stop."
              : "The council is split here. No edge from the traders either way."));
  })));
}

// ---------- tab ----------
const SECTIONS = [["brief", "Brief"], ["signals", "Signals"], ["debates", "Debates"], ["board", "Leaderboard"], ["network", "Weight network"], ["positions", "My positions"],
  ["risk", "Risk"], ["stops", "Stops"], ["journal", "Trade journal"]];
let section = "signals";

export default {
  id: "council", label: "COUNCIL", title: "Council",
  render(view, snap) {
    const c = snap?.council;
    if (!c || c.status !== "ok") {
      view.append(errorCard("Council", c?.error || "Trader watch hasn't been published yet."));
      return;
    }
    const cons = consensus(c);
    const positions = snap?.roi?.positions || [];
    const build = {
      brief: () => briefSection(c), signals: () => signalsSection(c), debates: () => debatesSection(c), board: () => leaderboard(c), network: () => network(c, cons, positions),
      positions: () => myPositions(c, cons, positions),
      risk: () => riskSection(c), stops: () => stopsSection(c),
      journal: () => journalSection(snap),
    };
    const body = h("div", { class: "desk-stack" });
    const nav = h("nav", { class: "desk-nav", "aria-label": "Council sections" });
    const show = id => {
      section = id;
      nav.querySelectorAll(".dn-btn").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.id === id)));
      body.replaceChildren(build[id]());
    };
    const flagged = positions.filter(p => !p.sl).length;
    nav.append(...SECTIONS.map(([id, label]) => h("button", { class: "dn-btn", type: "button", "data-id": id, onclick: () => show(id) },
      label, id === "stops" && flagged ? h("span", { class: "dn-badge warn" }, String(flagged)) : null)));
    view.append(
      head("Telegram", "COUNCIL", "Trader council",
        `Who to trust, how their votes add up, and what that means for your Yubit book. ${syncedAt(c)}`),
      nav, body);
    show(section);
  },
};
