// 03 JOB — end goal: a Summer 2027 internship offer, tracked straight from Gmail
// (application confirmations, assessments, interviews, rejections, offers).
import { h, card, head, num, day, when, ago, meter, barChart, table } from "../ui.js";
import { readAloud } from "../alfred.js";

const STAGE_LABEL = { submitted: "Applied", assessment: "Assessment", interview: "Interview", rejected: "Rejected", offer: "Offer" };
const STAGE_CLASS = { submitted: "", assessment: "flag", interview: "long", rejected: "short", offer: "long" };

const stageTag = stage => h("span", { class: `tag ${STAGE_CLASS[stage] || ""}` }, STAGE_LABEL[stage] || stage);

function notConnected(j) {
  return card("Gmail not connected", h("div", {},
    h("p", { class: "err" }, j.error),
    h("ol", { class: "how" },
      h("li", {}, "Go to myaccount.google.com/apppasswords and create an app password named PAIS."),
      h("li", {}, "Put it in ~/agentic_os/.env as GMAIL_APP_PASSWORD (replace the old one)."),
      h("li", {}, "This tab fills in within 30 minutes."))), { cls: "alert" });
}

const TOPIC = { models: "Models", research: "Research", industry: "Industry", tools: "Tools", policy: "Policy", jobs: "Jobs" };
const httpsLink = (url, text) => /^https:\/\//.test(url || "") ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, text) : text;

// Morning AI newsletter (Mac scout → snapshot.ai_news) with a read-aloud button.
// Kept outside the card so the 5-minute data refresh (which re-renders the tab) doesn't orphan playback.
let stop = null;

function newsCard(snap) {
  const n = snap.ai_news || {};
  if (n.status !== "ok") {
    return card("AI Brief", h("p", { class: "empty" }, "Today's AI newsletter lands around 6:30am, once the Mac is awake."));
  }
  const items = n.stories.map(s => h("li", { class: "news-item" },
    h("div", { class: "news-meta" }, h("span", { class: "tag flag" }, TOPIC[s.topic] || s.topic || "AI"), h("span", { class: "muted" }, [s.source, s.published && day(s.published)].filter(Boolean).join(" · "))),
    h("h3", { class: "news-title" }, httpsLink(s.url, s.title)),
    h("p", {}, s.summary),
    s.why ? h("p", { class: "news-why" }, h("b", {}, "Why it matters: "), s.why) : null));
  const videos = (n.learn?.videos || []).filter(v => /^https:\/\/www\.youtube\.com\/watch\?v=/.test(v.url));
  const learn = n.learn ? h("div", { class: "news-learn" }, h("span", { class: "kpi-label" }, "Learn today"),
    h("strong", {}, httpsLink(n.learn.url, n.learn.title)), h("span", {}, n.learn.why),
    videos.length ? h("ul", { class: "learn-videos" }, ...videos.map(v => h("li", {},
      h("a", { href: v.url, target: "_blank", rel: "noopener noreferrer" }, "▶ ", v.title),
      v.channel ? h("span", { class: "muted" }, ` · ${v.channel}`) : null))) : null) : null;
  const btn = h("button", { class: "btn", type: "button", "aria-pressed": String(!!stop) }, stop ? "■ Stop" : "🔊 Listen");
  const reset = () => { stop = null; btn.textContent = "🔊 Listen"; btn.setAttribute("aria-pressed", "false"); items.forEach(li => li.classList.remove("reading")); };
  btn.addEventListener("click", () => {
    if (stop) { stop(); return; }
    btn.textContent = "■ Stop";
    btn.setAttribute("aria-pressed", "true");
    const mark = li => () => { items.forEach(x => x.classList.toggle("reading", x === li)); li.scrollIntoView({ block: "nearest", behavior: "smooth" }); };
    stop = readAloud([
      { text: `Your AI brief for ${new Date(`${n.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}. ${n.headline}.` },
      ...n.stories.map((s, i) => ({ text: `${s.title}. ${s.summary} ${s.why ? `Why it matters: ${s.why}` : ""}`, onstart: mark(items[i]) })),
      ...(n.learn ? [{ text: `One thing to learn today: ${n.learn.title}. ${n.learn.why}` }] : []),
    ], { onend: reset });
  });
  return card(`AI Brief · ${day(n.date)}`, h("div", {},
    n.headline ? h("p", { class: "news-headline" }, n.headline) : null,
    h("ol", { class: "news" }, items), learn), { action: btn });
}

export default {
  id: "job", label: "JOB",
  leave() { if (stop) stop(); },  // stop reading when switching tabs
  render(view, snap) {
    const j = snap.job || {};
    const g = j.goals || {};
    view.append(head("End goal", j.days_to_deadline != null ? `${j.days_to_deadline} days left` : "Summer 2027", j.target || "Land the internship",
      j.status === "ok" ? `Tracked from Gmail · last scan ${ago(j.scanned_at)} · deadline ${day(j.deadline)}` : `Deadline ${day(j.deadline)}`));
    view.append(h("div", { style: "margin-bottom:14px" }, newsCard(snap)));
    if (j.status === "gmail_error") {
      view.append(notConnected(j));
      return "I can't reach your Gmail, sir. The app password needs replacing.";
    }
    if (j.status !== "ok") {
      view.append(card("Job", h("p", { class: "err" }, j.error || "No data yet.")));
      return "The job tracker isn't reporting, sir.";
    }
    const c = j.counts;
    view.append(h("div", { class: "grid g-3" },
      card("Applications", meter("Confirmed by email", num(c.applications), num(g.applications_goal), c.applications / (g.applications_goal || 1),
        { sub: `${num(j.applied_this_week)} this week · ${num(c.active)} still open` }), { cls: "hud" }),
      card("Interviews", meter("Reached", num(c.interviews), num(g.interviews_goal), c.interviews / (g.interviews_goal || 1),
        { sub: `${num(c.assessments)} assessments · ${num(c.rejections)} rejections` }), { cls: "hud" }),
      card("Offers", meter("Received", num(c.offers), num(g.offers_goal), c.offers / (g.offers_goal || 1),
        { sub: c.offers >= (g.offers_goal || 1) ? "Mission accomplished." : "The one that counts." }), { cls: "hud" })));
    const weekly = (j.weekly || []).map((w, i, arr) => ({ label: `Week of ${day(w.week)}`, value: w.applied, current: i === arr.length - 1 }));
    view.append(h("div", { class: "grid g-hero", style: "margin-top:14px" },
      card("Latest from your inbox", (j.recent || []).length
        ? table(["When", "Company", "Update", "Subject"], j.recent.map(e => [day(e.date), h("strong", {}, e.company), stageTag(e.stage), e.subject]))
        : h("p", { class: "empty" }, "No application emails in the last 6 months.")),
      card("New applications per week", h("div", {}, barChart(weekly, { label: "Applications per week", format: v => `${v} applications` }),
        h("div", { class: "axis-note" }, h("span", {}, day(j.weekly?.[0]?.week)), h("span", {}, "this week"))))));
    view.append(h("div", { style: "margin-top:14px" }, card(`Every company · ${(j.companies || []).length}`, (j.companies || []).length
      ? table(["Company", "Status", "Furthest stage", "Last email", "Latest subject"],
        j.companies.map(r => [h("strong", {}, r.company), stageTag(r.stage), STAGE_LABEL[r.reached], when(r.last), r.subject]))
      : h("p", { class: "empty" }, "Nothing yet."))));
    return c.interviews
      ? `${c.interviews} interviews reached, sir, and ${c.active} applications still open.`
      : `${c.applications} applications confirmed and ${c.active} still open, sir. The first interview is the one to chase.`;
  },
};
