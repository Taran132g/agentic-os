// Tabbed world shell shared by Life and the trading desk: snapshot loading, tabs, refresh, stale banner.
import { api, h, ago } from "./ui.js";

const REFRESH_MS = 5 * 60 * 1000;

export function startShell({ tabs, nav, view, stale, onShow = () => {}, numbering = i => `0${i + 1}`,
  loading = "Loading…", lost = err => `Signal lost: ${err}` }) {
  let current = null;
  let snapshot = null;

  const staleBanner = () => {
    if (!stale) return;
    stale.hidden = !snapshot?.stale;
    if (snapshot?.stale) stale.textContent = `The Mac last reported ${ago(snapshot.generated_at)}. Figures may be out of date until it's back online.`;
  };

  let pending = null;   // a tab picked before the snapshot arrived; shown once it does
  function show(tab) {
    if (!snapshot) { pending = tab; markSelected(tab); return; }  // never render a tab without data
    if (current && current !== tab) current.leave?.();  // e.g. stop live price polling
    current = tab;
    markSelected(tab);
    history.replaceState(null, "", `#${tab.id}`);
    const panel = h("div", { class: "panel", role: "tabpanel", "aria-label": tab.title || tab.label });
    try {
      tab.render(panel, snapshot, { speak: false });
    } catch (err) {
      panel.replaceChildren(h("section", { class: "card alert" }, h("p", { class: "err" }, lost(err.message))));
    }
    view.replaceChildren(panel);
    onShow(tab);
  }

  function markSelected(tab) {
    nav.querySelectorAll("[role=tab]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.id === tab.id)));
    const sel = [...nav.children].find(b => b.dataset.id === tab.id);  // on phones the strip scrolls; keep the open tab in view
    if (sel && (sel.offsetLeft < nav.scrollLeft || sel.offsetLeft + sel.offsetWidth > nav.scrollLeft + nav.clientWidth)) {
      nav.scrollLeft = sel.offsetLeft - 16;
    }
  }

  nav.replaceChildren(...tabs.map((t, i) => h("button", {
    class: "tab", role: "tab", type: "button", "data-id": t.id, "aria-selected": "false",
    onclick: () => { if (current !== t) show(t); },
  }, h("span", { class: "tab-num" }, numbering(i)), t.title || t.label)));
  addEventListener("keydown", e => {
    if (e.target.matches("input, select, textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
    const n = Number(e.key);
    if (n >= 1 && n <= tabs.length && current !== tabs[n - 1]) show(tabs[n - 1]);
  });

  const load = async () => { snapshot = await api("/snapshot"); staleBanner(); };
  view.replaceChildren(h("p", { class: "empty" }, loading));
  return load().then(() => {
    setInterval(async () => {
      try { await load(); if (current) show(current); } catch { /* keep last good data */ }
    }, REFRESH_MS);
    show(pending || tabs.find(t => `#${t.id}` === location.hash) || tabs[0]);
  }).catch(err => {
    if (err.message !== "locked") view.replaceChildren(h("section", { class: "card alert" }, h("p", { class: "err" }, lost(err.message))));
  });
}
