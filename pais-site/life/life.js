// getpais.company — the Life world: a daylight field journal with Job, Gym and Academics.
import { buildGate, signedIn, signOut } from "/cave/js/gate.js";
import { startShell } from "/cave/js/shell.js";
import job from "/cave/js/tabs/job.js";
import gym from "/cave/js/tabs/gym.js";
import academics from "/cave/js/tabs/academics.js";

const TABS = [
  { ...job, title: "Job hunt" },
  { ...gym, title: "Gym" },
  { ...academics, title: "Academics" },
];
const ROMAN = ["i", "ii", "iii", "iv", "v"];
const $ = id => document.getElementById(id);

function hello(now = new Date()) {
  const hour = now.getHours();
  const part = hour < 5 ? "Up late" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  return `${part}, Taran.`;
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
