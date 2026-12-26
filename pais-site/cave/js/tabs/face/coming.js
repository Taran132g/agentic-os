// The empty frames waiting for photo days: day 0, then every Sunday, with what changes in the routine along the way.
import { h } from "../../ui.js";
import { photoDays, shortDate } from "./readings.js";

const stateOf = f => f.photo != null ? "Taken" : f.missed ? "No photo" : f.next ? "Next photo" : "";

function frame(f, selected, onPhoto) {
  const state = stateOf(f), inside = [h("strong", {}, shortDate(f.date)), state ? h("span", {}, state) : null];
  const cls = `fd-frame${f.photo != null ? " taken" : ""}${f.next ? " next" : ""}`;
  return h("li", { class: f.notes.some(n => n.during) ? "during" : "" },
    f.photo != null
      ? h("button", { type: "button", class: cls, "data-key": `frame-${f.date}`, "aria-pressed": String(selected === f.photo), onclick: () => onPhoto(f.photo) }, inside)
      : h("div", { class: cls }, inside),
    f.notes.filter(n => n.label).map(n => h("p", {}, n.label)));
}

export function comingUp(face, { photo }, today, { onPhoto }) {
  const frames = photoDays(face, today);
  if (!frames.length) return [];
  return [
    h("h4", { class: "fd-title" }, "Photo days"),
    h("p", { class: "fd-means" }, "Every Sunday, same spot and same light. That is what will show a real change, because the old photos can't."),
    h("ol", { class: "fd-frames" }, frames.map(f => frame(f, photo, onPhoto))),
  ];
}
