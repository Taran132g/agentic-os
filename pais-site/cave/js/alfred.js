// Alfred: the butler console. Types each line on screen and speaks it with a British voice.
import { sfx } from "./audio.js";

const TYPE_MS = 18;
const PREFERRED_VOICES = ["Daniel", "Google UK English Male", "Arthur", "Oliver"];

let voiceOn = true;
let voice = null;
let typingTimer = null;

function pickVoice() {
  const voices = speechSynthesis.getVoices();
  voice = PREFERRED_VOICES.map(n => voices.find(v => v.name.startsWith(n))).find(Boolean)
    || voices.find(v => v.lang === "en-GB") || null;
}
if ("speechSynthesis" in window) {
  pickVoice();
  speechSynthesis.addEventListener("voiceschanged", pickVoice);
}

export function setVoice(on) {
  voiceOn = on;
  if (!on && "speechSynthesis" in window) speechSynthesis.cancel();
}

function speak(text) {
  if (!voiceOn || !("speechSynthesis" in window)) return;
  const box = document.getElementById("alfred");
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  if (voice) u.voice = voice;
  u.lang = "en-GB";
  u.rate = 0.96;
  u.pitch = 0.88;
  u.onstart = () => box.classList.add("speaking");
  u.onend = u.onerror = () => box.classList.remove("speaking");
  speechSynthesis.speak(u);
}

export function say(text, { silent = false } = {}) {
  const box = document.getElementById("alfred");
  const out = document.getElementById("alfred-said");
  if (!box || !out) return;  // pages without the butler console (trade, life) stay quiet
  box.hidden = false;
  box.classList.remove("idle");
  clearInterval(typingTimer);
  out.textContent = "";
  let i = 0;
  typingTimer = setInterval(() => {
    out.textContent = text.slice(0, ++i);
    if (i % 3 === 0 && !voiceOn) sfx.tick();
    if (i >= text.length) {
      clearInterval(typingTimer);
      box.classList.add("idle");
    }
  }, TYPE_MS);
  if (!silent) speak(text);
}

export function greeting(now = new Date()) {
  const h = now.getHours();
  if (h < 5) return "Burning the midnight oil again, Master Taran.";
  if (h < 12) return "Good morning, Master Taran. The Batcomputer is at your disposal.";
  if (h < 18) return "Good afternoon, Master Taran. Everything is where you left it.";
  return "Good evening, Master Taran. Gotham awaits.";
}

// Read a longer piece aloud (e.g. the AI Brief), independent of the Alfred voice toggle since
// the user asked for it explicitly. parts: [{ text, onstart? }]. Chrome silently cuts utterances
// after ~15 s, so each part is split into sentences and queued. Returns a stop() function.
export function readAloud(parts, { onend } = {}) {
  if (!("speechSynthesis" in window)) { onend?.(); return () => {}; }
  speechSynthesis.cancel();
  let stopped = false;
  const queue = parts.flatMap(p => (p.text.match(/[^.!?]+[.!?]*\s*/g) || [p.text])
    .map((sentence, i) => ({ text: sentence.trim(), onstart: i === 0 ? p.onstart : null }))).filter(q => q.text);
  queue.forEach((q, i) => {
    const u = new SpeechSynthesisUtterance(q.text);
    if (voice) u.voice = voice;
    u.lang = "en-GB";
    u.rate = 1.0;
    u.pitch = 0.9;
    if (q.onstart) u.onstart = q.onstart;
    if (i === queue.length - 1) u.onend = u.onerror = () => { if (!stopped) onend?.(); };
    speechSynthesis.speak(u);
  });
  if (!queue.length) onend?.();
  return () => { stopped = true; speechSynthesis.cancel(); onend?.(); };
}
