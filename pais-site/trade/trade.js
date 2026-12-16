// trade.getpais.company — the trading world. "Welcome, Trader." entry (TNFund style), then the desk:
// the paperMoney fund run with Trading Council v2 (default), and the Yubit account desk.
import { buildGate, signedIn, signOut } from "/cave/js/gate.js";
import { startShell } from "/cave/js/shell.js";
import trading from "/cave/js/tabs/trading.js";
import fund from "/trade/paper_fund.js";

// The Telegram trader council (trade/council*.js) was scrapped 2026-11-30, so its tab is off the floor.
const TABS = [fund, { ...trading, title: "Yubit" }];
const STAGE_MS = [120, 600, 1400];      // letterbox, title, call to action — same beats as TNFund
const IRIS_MS = 1100;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = id => document.getElementById(id);

// ---------- sound + voice (only after a click, so browsers allow it) ----------
function boom() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  try {
    const ac = new Ctx();
    const now = ac.currentTime;
    const out = ac.createDynamicsCompressor();
    out.connect(ac.destination);
    const tone = (type, from, to, peak, end, start = now) => {
      const o = ac.createOscillator();
      const g = ac.createGain();
      o.type = type;
      o.frequency.setValueAtTime(from, start);
      o.frequency.exponentialRampToValueAtTime(to, start + end * 0.5);
      g.gain.setValueAtTime(0, start);
      g.gain.linearRampToValueAtTime(peak, start + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, start + end);
      o.connect(g).connect(out);
      o.start(start);
      o.stop(start + end + 0.05);
    };
    tone("sine", 55, 28, 0.55, 1.1);              // sub-bass thud
    tone("triangle", 110, 55, 0.2, 0.9);          // body
    tone("sine", 880, 1760, 0.12, 0.5, now + 1.1); // confirmation sting
  } catch { /* audio unavailable */ }
}

function welcomeVoice() {
  if (!("speechSynthesis" in window)) return;
  const speak = voices => {
    const u = new SpeechSynthesisUtterance("Welcome, Trader.");
    u.pitch = 0.6;
    u.rate = 0.82;
    u.voice = voices.find(v => /daniel|david|google uk english male|alex|fred/i.test(v.name))
      || voices.find(v => v.lang.startsWith("en")) || null;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  };
  const voices = speechSynthesis.getVoices();
  if (voices.length) speak(voices);
  else speechSynthesis.addEventListener("voiceschanged", () => speak(speechSynthesis.getVoices()), { once: true });
}

// ---------- the desk ----------
let deskOpen = false;
function openDesk() {
  if (deskOpen) return;
  deskOpen = true;
  const entry = $("entry");
  $("desk").hidden = false;
  if (reduceMotion) entry.hidden = true;
  else {
    entry.classList.add("leaving");
    setTimeout(() => { entry.hidden = true; }, IRIS_MS);
  }
  const tick = () => { $("clock").textContent = new Date().toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }); };
  tick();
  setInterval(tick, 1000);
  $("lock").addEventListener("click", signOut);
  startShell({ tabs: TABS, nav: $("tabs"), view: $("view"), stale: $("stale"), loading: "Connecting to the desk…" });
}

function enterWithFanfare() {
  boom();
  welcomeVoice();
  openDesk();
}

// ---------- entry ----------
function runEntry(session) {
  const entry = $("entry");
  $("entry-date").textContent = new Date().toISOString().slice(0, 10);
  if (reduceMotion) entry.classList.add("s1", "s2", "s3");
  else STAGE_MS.forEach((ms, i) => setTimeout(() => entry.classList.add(`s${i + 1}`), ms));

  let gateShown = false;
  const showGate = () => {
    gateShown = true;
    entry.classList.add("gating");
    $("gate-form").hidden = false;
    $("entry-cta-text").textContent = "Enter your authenticator code";
    buildGate({
      cells: $("cells"), form: $("gate-form"), prompt: $("gate-prompt"),
      onSuccess: enterWithFanfare,
      messages: { verifying: "Verifying…", denied: "Access denied. Use the code showing now." },
    }).focus();
  };
  const go = async e => {
    if (gateShown || e.target.closest(".entry-gate")) return;
    if (await session) enterWithFanfare();
    else showGate();
  };
  entry.addEventListener("click", go);
  entry.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(e); } });
  entry.focus();
}

document.addEventListener("pais:locked", () => location.reload());
runEntry(signedIn());
