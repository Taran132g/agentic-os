// "In the running" on the Job hunt tab: every application that got past "applied" (an assessment or
// interview invite, or an offer). Gmail knows a round was offered, not whether Taran finished it, so the
// status is his to set: your move / done, waiting / next round / closed / hide. Saved on Oracle.
import { h, card, day, api } from "../ui.js";

const STATUS = [
  ["invited", "Your move"],
  ["waiting", "Done · waiting"],
  ["next", "Next round"],
  ["dead", "Closed"],
  ["hidden", "Hide"],
];
const GROUPS = [
  ["next", "Moved on", "You're through. Prep for the next round."],
  ["waiting", "Done, waiting to hear", "Ball's in their court. Quiet for 3+ weeks usually means a silent no."],
  ["invited", "Your move", "A round was offered. Do it, or mark it done if you already have."],
];
const QUIET_DAYS = 21;
// Saves made since this snapshot was fetched. Tab switches re-render from the cached snapshot, so without
// this a change would appear to undo itself until the next refresh brings the server's copy.
const savedSince = new WeakMap();

const quiet = d => d == null ? "" : d === 0 ? "today" : d === 1 ? "1 day ago" : `${d} days ago`;

function statusPicker(r, save) {
  return h("div", { class: "ip-status", role: "group", "aria-label": `Status for ${r.company}` },
    STATUS.map(([value, label]) => h("button", {
      type: "button", class: `ip-chip${r.status === value ? " on" : ""}`, "aria-pressed": String(r.status === value),
      onclick: () => r.status !== value && save({ key: r.key, status: value, note: r.note }),
    }, label)));
}

function noteField(r, save) {
  const input = h("input", { type: "text", class: "ip-note", value: r.note, maxlength: "200",
    placeholder: "Note (what round, who you talked to…)", "aria-label": `Note for ${r.company}` });
  input.addEventListener("change", () => save({ key: r.key, status: r.status, note: input.value }));
  return input;
}

function item(r, save) {
  const stale = r.status === "waiting" && r.days_quiet >= QUIET_DAYS;
  return h("li", { class: `ip-row ip-${r.status}` },
    h("div", { class: "ip-top" },
      h("strong", { class: "ip-co" }, r.company),
      h("span", { class: "tag flag" }, r.round),
      r.gmail_stage === "rejected" ? h("span", { class: "tag short" }, "Gmail: rejected") : null,
      h("span", { class: `ip-when${stale ? " stale" : ""}` },
        r.source === "manual" ? `added ${day(r.last)}` : `last email ${quiet(r.days_quiet)}`)),
    r.subject ? h("p", { class: "ip-subject muted" }, r.subject) : null,
    noteField(r, save),
    statusPicker(r, save));
}

function addForm(save) {
  const company = h("input", { name: "company", required: true, maxlength: "80", placeholder: "Company", "aria-label": "Company" });
  const round = h("input", { name: "round", maxlength: "40", placeholder: "Round (e.g. Phone screen)", "aria-label": "Round" });
  return h("form", { class: "ip-add", onsubmit: e => {
    e.preventDefault();
    save({ company: company.value, round: round.value, status: "waiting" }, "/job/in-play/add");
  } }, company, round, h("button", { type: "submit", class: "btn ghost" }, "Add one Gmail missed"));
}

export function inPlayCard(snap) {
  const body = h("div", { class: "ip" });
  const status = h("p", { class: "lift-status", role: "status" });

  const draw = list => {
    const live = list.filter(r => !["dead", "hidden"].includes(r.status));
    const closed = list.filter(r => r.status === "dead");
    const hidden = list.filter(r => r.status === "hidden");
    body.replaceChildren(
      h("div", { class: "ip-tally" }, GROUPS.map(([s, title]) => {
        const n = live.filter(r => r.status === s).length;
        return h("span", { class: `ip-count ip-${s}` }, h("b", {}, n), ` ${title.toLowerCase()}`);
      })),
      ...GROUPS.map(([s, title, hint]) => {
        const group = live.filter(r => r.status === s);
        return group.length ? h("section", { class: "ip-group" },
          h("h3", { class: "ip-head" }, title, h("span", { class: "muted" }, ` · ${group.length}`)),
          h("p", { class: "ip-hint muted" }, hint),
          h("ul", { class: "ip-list" }, group.map(r => item(r, save)))) : null;
      }),
      live.length ? null : h("p", { class: "empty" }, "Nothing open right now. Every round so far is closed."),
      closed.length || hidden.length ? h("details", { class: "ip-closed" },
        h("summary", {}, `Closed ${closed.length}${hidden.length ? ` · hidden ${hidden.length}` : ""}`),
        h("ul", { class: "ip-list" }, [...closed, ...hidden].map(r => item(r, save)))) : null,
      addForm(save),
      status);
  };

  async function save(payload, path = "/job/in-play") {
    status.textContent = "Saving…";
    try {
      const res = await api(path, { method: "POST", body: JSON.stringify(payload) });
      savedSince.set(snap, res.in_play);
      draw(res.in_play);
      status.textContent = "Saved.";
    } catch (err) {
      status.textContent = `Didn't save: ${err.message}`;
    }
  }

  draw(savedSince.get(snap) || snap.job?.in_play || []);
  return card("In the running", body, { cls: "in-play" });
}
