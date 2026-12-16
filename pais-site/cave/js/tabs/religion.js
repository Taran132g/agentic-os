// RELIGION & PHILOSOPHY — a listen-first, step-by-step path through Sikhi and philosophy.
// Data: ~/pais-batcave/data/religion.json → snapshot.religion (behind login, never static).
// Which steps are done and which videos are watched are per-device conveniences in localStorage; the page works without it.
import { h, card, head } from "../ui.js";

const DONE_KEY = "pais-rp-done";
const WATCHED_KEY = "pais-rp-watched";
const safeLink = (url, text) => /^https:\/\//.test(url || "") ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, text) : text;

function readSet(key) {
  try { return new Set(JSON.parse(localStorage.getItem(key) || "[]")); } catch { return new Set(); }
}
function saveSet(key, set) {
  try { localStorage.setItem(key, JSON.stringify([...set])); } catch { /* private window: progress just isn't remembered */ }
}
const toggled = (done, id) => done.has(id) ? new Set([...done].filter(x => x !== id)) : new Set([...done, id]);
export const currentIndex = (steps, done) => { const i = steps.findIndex(s => !done.has(s.id)); return i < 0 ? steps.length : i; };

function dailyCard(daily) {
  return card(daily.title, h("div", {},
    h("ol", { class: "rp-daily" }, daily.items.map(i => h("li", {}, h("span", {}, i.t),
      i.link ? h("span", { class: "rp-daily-link" }, safeLink(i.link[1], `${i.link[0]} ↗`)) : null))),
    daily.note ? h("p", { class: "rp-fine" }, daily.note) : null), { cls: "rp-daily-card" });
}

function wordsCard(words) {
  return card("Words to know", h("dl", { class: "rp-words" }, words.flatMap(([w, d]) => [h("dt", {}, w), h("dd", {}, d)])));
}

function resource(r) {
  return h("li", {},
    h("span", { class: "tag rp-kind" }, r.kind),
    h("span", { class: "rp-res" }, h("strong", {}, safeLink(r.url, r.title)), r.by ? h("span", { class: "muted" }, ` · ${r.by}`) : null,
      r.note ? h("span", { class: "rp-fine rp-res-note" }, r.note) : null));
}

function videoItem(v, onToggle) {
  const box = h("input", { type: "checkbox", class: "rp-check", "aria-label": `Watched: ${v.title}`, onchange: () => onToggle(v.id) });
  const node = h("li", { class: "rp-video" },
    h("label", { class: "rp-check-hit" }, box),
    h("span", { class: "rp-res" }, h("strong", {}, safeLink(v.url, `${v.title} ↗`)), v.by ? h("span", { class: "muted" }, ` · ${v.by}`) : null,
      v.note ? h("span", { class: "rp-fine rp-res-note" }, v.note) : null),
    h("span", { class: "rp-vtag" }));
  return { node, box };
}

// The first unwatched video is "Next up", so the list always says where to start.
function paintVideos(list, items, count, watched) {
  const next = list.findIndex(v => !watched.has(v.id));
  items.forEach(({ node, box }, i) => {
    const seen = watched.has(list[i].id);
    box.checked = seen;
    node.classList.toggle("rp-watched", seen);
    node.classList.toggle("rp-next", i === next);
    node.querySelector(".rp-vtag").textContent = seen ? "Watched" : i === next ? "Next up" : list[i].pick ? "Top 3" : "";
  });
  count.textContent = `${list.filter(v => watched.has(v.id)).length} of ${list.length} watched`;
}

function videosCard(videos, steps) {
  const groups = videos.groups.filter(g => g.items?.length);
  const list = groups.flatMap(g => g.items);
  const stepLabel = id => { const i = steps.findIndex(s => s.id === id); return i < 0 ? "" : `Step ${i + 1} · ${steps[i].title}`; };
  const count = h("span", { class: "rp-vcount", "aria-live": "polite" });
  let watched = readSet(WATCHED_KEY);
  const onToggle = id => { watched = toggled(watched, id); saveSet(WATCHED_KEY, watched); paintVideos(list, items, count, watched); };
  const items = list.map(v => videoItem(v, onToggle));
  const nodeOf = new Map(list.map((v, i) => [v, items[i].node]));
  paintVideos(list, items, count, watched);
  return card(videos.title || "Videos", h("div", {},
    videos.note ? h("p", { class: "rp-why" }, videos.note) : null,
    h("div", { class: "rp-vgroups" }, groups.map(g => h("div", {},
      h("div", { class: "dg-label" }, g.label || stepLabel(g.step)),
      h("ul", { class: "rp-videos" }, g.items.map(v => nodeOf.get(v))))))),
    { cls: "rp-videos-card", action: count });
}

function stepItem(step, i, onToggle) {
  const button = h("button", { class: "rp-mark", type: "button", "aria-pressed": "false", onclick: () => onToggle(step.id) });
  const node = h("li", { class: "rp-step", "data-id": step.id },
    h("details", {},
      h("summary", {},
        h("span", { class: "rp-num", "aria-hidden": "true" }, i + 1),
        h("span", { class: "rp-sum" }, h("strong", { class: "rp-title" }, step.title), h("span", { class: "rp-when" }, step.when)),
        h("span", { class: "rp-state" })),
      h("div", { class: "rp-body" },
        h("p", { class: "rp-why" }, step.why),
        h("div", { class: "dg-label" }, "Do this"),
        h("ul", { class: "rp-do" }, step.do.map(t => h("li", {}, t))),
        step.listen?.length ? [h("div", { class: "dg-label" }, "Listen and watch"), h("ul", { class: "rp-listen" }, step.listen.map(resource))] : null,
        step.think ? h("p", { class: "rp-think" }, h("b", {}, "Think about: "), step.think) : null,
        h("div", { class: "rp-foot" },
          h("p", { class: "rp-fine" }, h("b", {}, "Done when: "), step.done_when),
          button))));
  return { node, button, details: node.firstChild };
}

// Repaint classes, labels and the progress strip in place, so focus stays on the button just pressed.
function paint(steps, items, strip, done, { openCurrent }) {
  const now = currentIndex(steps, done);
  items.forEach(({ node, button, details }, i) => {
    const isDone = done.has(steps[i].id);
    node.classList.toggle("rp-done", isDone);
    node.classList.toggle("rp-now", i === now);
    node.querySelector(".rp-num").textContent = isDone ? "✓" : i + 1;
    node.querySelector(".rp-state").textContent = isDone ? "Done" : i === now ? "You're here" : "";
    button.setAttribute("aria-pressed", String(isDone));
    button.textContent = isDone ? "Done ✓ · undo" : "Mark done";
    if (openCurrent && i === now) details.open = true;
  });
  strip.segs.forEach((seg, i) => { seg.className = done.has(steps[i].id) ? "on" : i === now ? "now" : ""; });
  strip.text.textContent = now >= steps.length ? "Every step done. Keep going with step 7 for as long as you like."
    : `Step ${now + 1} of ${steps.length} · ${steps[now].title}`;
}

export default {
  id: "religion", label: "RELIGION & PHILOSOPHY",
  render(view, snap) {
    const g = snap.religion;
    view.append(head("Sikhi & philosophy", "Listen first", "Religion & Philosophy", g?.lede || "A step-by-step path through Sikhi and philosophy."));
    if (!g || g.status !== "ok" || !g.steps?.length) {
      view.append(card("Guide", h("p", { class: "empty" }, "The guide hasn't reached the site yet. Ask Claude to publish data/religion.json.")));
      return "The guide isn't here yet, sir.";
    }
    const steps = g.steps;
    let done = readSet(DONE_KEY);
    const strip = { segs: steps.map(() => h("i")), text: h("p", { class: "rp-progress-text", "aria-live": "polite" }) };
    const onToggle = id => {
      done = toggled(done, id);
      saveSet(DONE_KEY, done);
      const item = items.find(x => x.node.dataset.id === id);
      if (done.has(id)) item.details.open = false;  // finished: fold it away and open the next step
      paint(steps, items, strip, done, { openCurrent: true });
      if (!item.details.open) items[currentIndex(steps, done)]?.details.querySelector("summary").focus();  // keep keyboard focus on the page
    };
    const items = steps.map((s, i) => stepItem(s, i, onToggle));
    paint(steps, items, strip, done, { openCurrent: true });

    view.append(
      h("div", { class: "rp-progress" }, h("div", { class: "rp-segs", "aria-hidden": "true" }, strip.segs), strip.text),
      g.daily ? dailyCard(g.daily) : null,
      h("div", { class: "grid g-hero", style: "margin-top:14px" },
        card("Step by step", h("ol", { class: "rp-steps" }, items.map(x => x.node))),
        g.words?.length ? wordsCard(g.words) : h("div")),
      g.videos?.groups?.length ? videosCard(g.videos, steps) : null,
      h("p", { class: "muted rp-fine" }, `Updated ${g.updated}. Checkmarks are saved on this device only.`));
    const now = currentIndex(steps, done);
    return now >= steps.length ? "You've done every step, sir. Keep going." : `You're on step ${now + 1}, sir: ${steps[now].title.toLowerCase()}.`;
  },
};
