// Council tab · SIGNALS: trader posts Claude flagged as a new trade idea or a change to one of
// Taran's positions (the same ones that reach Telegram). Live from the Oracle API, not the
// snapshot, so a signal shows up within a minute. "Take trade" logs it to taken_trades.json.
import { h, card, num, when, api } from "/cave/js/ui.js";
import { debateSummary } from "/trade/council_debates.js";

const short = name => name.replace(/^Trader /, "").replace(/ \(VIP\)$/, "");
const n = v => v == null ? "—" : num(v, v < 10 ? 4 : 2);
const KIND = { new_trade: ["New trade", "long"], position_update: ["Your position", "flag"] };

function field(id, label, value) {
  return h("label", { class: "sg-field", for: id }, h("span", { class: "kpi-label" }, label),
    h("input", { id, class: "mono", value: value ?? "", inputmode: "decimal", autocomplete: "off" }));
}

function signalCard(s, redraw, debates) {
  const [kindLabel, kindCls] = KIND[s.kind] || [s.kind, ""];
  const d = s.decision;
  const status = h("p", { class: "kpi-sub sg-status", role: "status" });
  const form = h("form", { class: "sg-form", hidden: true },
    field(`sg-entry-${s.id}`, "Your entry", s.entry), field(`sg-stop-${s.id}`, "Stop", s.stop),
    field(`sg-size-${s.id}`, "Size (qty)", ""), field(`sg-note-${s.id}`, "Note", ""),
    h("button", { class: "sg-btn primary", type: "submit" }, "Log trade"));
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const v = id => form.querySelector(`#sg-${id}-${CSS.escape(s.id)}`).value;
    status.textContent = "Logging…";
    try {
      redraw(await api(`/signals/${encodeURIComponent(s.id)}/take`, { method: "POST",
        body: JSON.stringify({ entry: v("entry"), stop: v("stop"), size: v("size"), note: v("note") }) }));
    } catch (err) { status.textContent = `Didn't log: ${err.message}`; }
  });
  const debate = debates.find(d => d.signal_id === s.id);
  const ask = `Run a council debate on signal ${s.id} (${s.asset} ${s.side || ""} from ${short(s.trader)})`;
  const requestDebate = async () => {
    navigator.clipboard?.writeText(ask).catch(() => {});   // must run inside the click, before any await
    try {
      redraw(await api(`/signals/${encodeURIComponent(s.id)}/debate`, { method: "POST" }));
    } catch (err) { status.textContent = `Didn't flag it: ${err.message}`; }
  };
  const debateLine = debate ? h("div", { class: "sg-debate" }, debateSummary(debate),
    h("a", { href: "#council", class: "kpi-sub", onclick: e => { e.preventDefault(); document.querySelector('.dn-btn[data-id="debates"]')?.click(); } }, "See the debate →"))
    : s.debate_requested ? h("div", { class: "sg-debate" }, h("span", { class: "tag flag" }, "debate requested"),
      h("span", { class: "kpi-sub" }, "Ask Claude: "), h("code", { class: "mono sg-ask" }, ask))
      : h("button", { class: "sg-btn", type: "button", onclick: requestDebate }, "Debate this");
  const dismiss = async () => {
    try { redraw(await api(`/signals/${encodeURIComponent(s.id)}/dismiss`, { method: "POST" })); }
    catch (err) { status.textContent = `Didn't dismiss: ${err.message}`; }
  };
  const actions = d?.status === "open"
    ? h("div", { class: "sg-actions" }, h("span", { class: "tag long" }, `✓ taken @ ${n(d.entry)}`),
      d.size ? h("span", { class: "kpi-sub mono" }, `size ${d.size}`) : null, d.note ? h("span", { class: "kpi-sub" }, d.note) : null)
    : d?.status === "dismissed"
      ? h("div", { class: "sg-actions" }, h("span", { class: "kpi-sub" }, "Dismissed"),
        h("button", { class: "sg-btn", type: "button", onclick: () => { form.hidden = false; } }, "Take it anyway"))
      : h("div", { class: "sg-actions" },
        h("button", { class: "sg-btn primary", type: "button", onclick: () => { form.hidden = !form.hidden; } }, "Take trade"),
        h("button", { class: "sg-btn", type: "button", onclick: dismiss }, "Dismiss"));
  return h("article", { class: `sg ${s.kind} ${d ? `decided ${d.status}` : ""}` },
    h("header", { class: "sg-head" },
      h("span", { class: `tag ${kindCls}` }, kindLabel),
      h("strong", {}, short(s.trader)),
      s.weight ? h("span", { class: "kpi-sub mono" }, `weight ${Math.round(s.weight * 100)}%`) : null,
      h("span", { class: "kpi-sub mono sg-when" }, when(s.date))),
    h("div", { class: "sg-call mono" },
      h("strong", {}, `${s.asset || "?"} ${(s.side || "").toUpperCase()}`),
      s.kind === "new_trade" ? ` · entry ${n(s.entry)}${s.entry_high ? `–${n(s.entry_high)}` : ""} · stop ${n(s.stop)} · targets ${(s.targets || []).map(n).join(" / ") || "—"}`
        : ` · ${s.action || "update"}${s.affects?.length ? ` · affects ${s.affects.join(", ")}` : ""}`),
    s.summary ? h("p", { class: "sg-summary" }, s.summary) : null,
    h("details", { class: "sg-raw" }, h("summary", {}, "Original post"), h("p", {}, s.text)),
    actions, debateLine, form, status);
}

export function signalsSection(c) {
  const debates = c?.debates || [];
  const body = h("div", { class: "sg-list" }, h("p", { class: "empty" }, "Loading signals…"));
  const redraw = data => {
    const open = data.taken || [];
    body.replaceChildren(
      open.length ? h("div", { class: "sg-taken" }, h("span", { class: "kpi-label" }, `Taken from signals · ${open.length} open`),
        h("div", { class: "cc-votes" }, open.map(t => h("span", { class: "cc-vote long" },
          `${t.asset} ${t.side} @ ${n(t.entry)} · ${short(t.trader)}`)))) : null,
      ...(data.signals.length ? data.signals.map(s => signalCard(s, redraw, debates))
        : [h("p", { class: "empty" }, "No signals yet. The next trader post that's a new trade or touches your positions lands here and on Telegram.")]));
  };
  api("/signals").then(redraw).catch(err => body.replaceChildren(h("p", { class: "err" }, `Signal lost: ${err.message}`)));
  return card("Signals", h("div", { class: "desk-stack" },
    h("p", { class: "kpi-sub" }, "Only posts that are a new trade idea or change something you hold. Take trade logs it as yours; "
      + "updates to a taken trade then count as your position."), body), { cls: "hud" });
}
