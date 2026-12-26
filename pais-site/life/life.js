// getpais.company — the Life world: a daylight field journal with Career (plan, job hunt, academics,
// ML project), Gym and Religion & Philosophy.
import { buildGate, signedIn, signOut } from "/cave/js/gate.js";
import { startShell } from "/cave/js/shell.js";
import career, { openSection, refresh } from "/cave/js/tabs/career.js";
import gym from "/cave/js/tabs/gym.js";
import religion from "/cave/js/tabs/religion.js";

const TABS = [
  { ...career, title: "Career" },
  { ...gym, title: "Gym" },
  { ...religion, title: "Religion & Philosophy" },
];
// Job hunt and Academics now live inside Career; old links (#job, #academics), #career/<section> and
// #career/ml/<project> open there.
const LEGACY = { job: "job", academics: "academics" };
const ROMAN = ["i", "ii", "iii", "iv", "v"];
const $ = id => document.getElementById(id);

function hello(now = new Date()) {
  const hour = now.getHours();
  const part = hour < 5 ? "Up late" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  return `${part}, Taran.`;
}

function routeHash() {
  const [tab, sub, project] = location.hash.slice(1).split("/");
  const target = LEGACY[tab] || (tab === "career" ? sub : null);
  if (target) { openSection(target, project); history.replaceState(null, "", "#career"); }
}

/** Back or Forward between a project page and the list. */
function onHistory() {
  const [tab, sub, project] = location.hash.slice(1).split("/");
  if (tab !== "career") return;
  openSection(sub || "overview", project);
  if (!refresh()) $("tabs").querySelector('[data-id="career"]')?.click();
}

function openJournal(fromLogin) {
  const gate = $("gate");
  const life = $("life");
  life.hidden = false;
  void life.offsetWidth;  // commit the hidden→shown style so the fade runs (rAF never fires in background tabs)
  life.classList.add("on");
  if (fromLogin) {
    gate.classList.add("opening");
    setTimeout(() => { gate.hidden = true; }, 700);
  } else {
    gate.hidden = true;
  }
  $("mast-date").textContent = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  $("lock").addEventListener("click", signOut);
  routeHash();
  addEventListener("popstate", onHistory);
  startShell({
    tabs: TABS, nav: $("tabs"), view: $("view"), stale: $("stale"),
    numbering: i => `No. ${ROMAN[i]}`,
    loading: "Opening today's page…",
    lost: err => `This page didn't load: ${err}`,
  });
}

document.addEventListener("pais:locked", () => location.reload());
$("gate-hello").textContent = hello();

signedIn().then(ok => {
  if (ok) { openJournal(false); return; }
  const gate = buildGate({
    cells: $("cells"), form: $("gate-form"), prompt: $("gate-prompt"),
    onSuccess: () => openJournal(true),
    messages: { verifying: "Turning the page…", denied: "That code didn't match. Try the one showing now." },
  });
  gate.focus();
});
