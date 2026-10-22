// Six-character authenticator gate shared by getpais.company (Life) and trade.getpais.company.
import { api, h } from "./ui.js";

const CODE_LEN = 6;

/** Wire the code cells inside `cells`; resolves `onSuccess` after the API accepts a code. */
export function buildGate({ cells, form, prompt, onArm = () => {}, onKey = () => {}, onFail = () => {},
  onSuccess, messages = {} }) {
  const msg = { verifying: "Checking…", denied: "That code didn't work. Try the current one.", ...messages };
  const inputs = Array.from({ length: CODE_LEN }, (_, i) =>
    h("input", { maxlength: "1", autocapitalize: "characters", spellcheck: "false", inputmode: "text",
      "aria-label": `Character ${i + 1} of ${CODE_LEN}`, autocomplete: i === 0 ? "one-time-code" : "off" }));
  const clean = text => (text || "").replace(/[^0-9a-z]/gi, "").toUpperCase();
  const code = () => inputs.map(i => i.value).join("");
  cells.replaceChildren(...inputs);

  let armed = false;
  const arm = () => { if (!armed) { armed = true; onArm(); } };
  const fillFrom = (start, chars) => {
    chars.split("").slice(0, CODE_LEN - start).forEach((c, k) => { inputs[start + k].value = c; });
    inputs[Math.min(start + chars.length, CODE_LEN - 1)].focus();
    if (code().length === CODE_LEN) submit(code());
  };
  inputs.forEach((input, i) => {
    input.addEventListener("focus", arm);
    input.addEventListener("input", () => {
      const chars = clean(input.value);
      input.value = "";
      if (chars) { onKey(); fillFrom(i, chars); }
    });
    input.addEventListener("keydown", e => {
      if (e.key === "Backspace" && !input.value && i > 0) { inputs[i - 1].value = ""; inputs[i - 1].focus(); }
      if (e.key === "ArrowLeft" && i > 0) inputs[i - 1].focus();
      if (e.key === "ArrowRight" && i < CODE_LEN - 1) inputs[i + 1].focus();
    });
    input.addEventListener("paste", e => { e.preventDefault(); fillFrom(0, clean(e.clipboardData.getData("text"))); });
  });
  form.addEventListener("submit", e => { e.preventDefault(); if (code().length === CODE_LEN) submit(code()); });

  async function submit(value) {
    inputs.forEach(i => { i.disabled = true; });
    const before = prompt.textContent;
    prompt.textContent = msg.verifying;
    try {
      await api("/login", { method: "POST", body: JSON.stringify({ code: value }), lockOn401: false });
      cells.classList.add("good");
      onSuccess();
    } catch (err) {
      onFail();
      cells.classList.remove("bad");
      void cells.offsetWidth;  // restart the shake animation
      cells.classList.add("bad");
      prompt.textContent = err.message.includes("Lockdown") ? err.message : msg.denied;
      inputs.forEach(i => { i.disabled = false; i.value = ""; });
      inputs[0].focus();
      if (!prompt.textContent) prompt.textContent = before;
    }
  }
  return { focus: () => inputs[0].focus() };
}

/** True when the shared getpais session cookie is valid. */
export const signedIn = () => api("/session").then(s => Boolean(s.authenticated)).catch(() => false);

export async function signOut() {
  await fetch("/api/cave/logout", { method: "POST" }).catch(() => {});
  location.hash = "";
  location.reload();
}
