// What sits beside and below the portrait: the readings it is drawn from, and an honest list of how it is made.
import { h } from "../../ui.js";
import { row, spanText } from "./panel.js";
import { visibleShare } from "./portrait_skin.js";
import { known, photoDate, portraitRow, portraitRows } from "./readings.js";

export function portraitReadout(face, state, { onRow }) {
  const { photo } = state, picked = portraitRow(face, state.row), when = spanText(face, photo);
  return [
    h("h4", { class: "fd-title" }, picked.label, h("small", {}, picked.unit)),
    h("p", { class: "fd-means" }, picked.means),
    h("p", { class: "fd-verdict" }, picked.verdict),
    h("div", { class: "fd-rows", role: "group", "aria-label": "What the portrait is drawn from" },
      h("div", { class: "fd-rows-head mono wide", "aria-hidden": "true" }, "Dots are photos, the bar is their average. Each line has its own scale."),
      portraitRows(face).map(r => row({ key: r.id, name: r.label, values: r.values, photo, scale: r.scale, show: r.show, on: r.id === picked.id, pick: () => onRow(r.id), when }))),
  ];
}

/** What is on the wall right now, and anything about this photo that had to be filled in. */
export function portraitFoot(face, { photo, strong }, stronger) {
  const size = strong ? `Color and shine are drawn ${stronger} times stronger than measured. Width and spots are not.` : "Color, shine, width and spots are drawn as strong as they measured.";
  if (photo == null) return [`Your face, average of ${face.photos.length} photos`, `${strong ? size : "Color, shine and width are averages."} Spots are left out, because each one belongs to one photo.`];
  const seen = Math.round(visibleShare(face.likeness, photo) * 100);
  const turned = face.shape && face.shape.cheek[photo] == null ? "You weren't facing the camera, so your usual width is drawn." : "";
  const hidden = seen < 100 ? `This photo shows ${seen}% of the skin the others usually do. The rest is drawn plain.` : "";
  return [`Your face, ${photoDate(face.photos[photo])}`, [size, turned, hidden].filter(Boolean).join(" ")];
}

const madeOf = face => [
  ["Shape", `The middle of ${known(face.shape?.cheek).length || face.photos.length} front-on photos, taken from 468 points on each. It should look like you, but it isn't a scan.`],
  ["Changes with each photo", "Every counted red spot, where it sat and at its size. Cheek and jaw width. Redness and shine, read in 4 mm squares."],
  ["Rough", "Beard amount, and how grainy the skin looks. The grain follows the texture number. It isn't a map of your pores."],
  ["Held still", "Skin tone and lighting. The light in your photos changed too much for a change in tone to mean anything."],
  ["Between photos", "While it plays, one photo blends into the next. The in-between moments weren't measured."],
  ["Not here", "Any actual photo of you. Those stay on your Mac, and this is drawn from the numbers."],
];

export function portraitNotes(face) {
  return [
    h("h4", { class: "fd-title" }, "How this face is made"),
    h("p", { class: "fd-means" }, "It only shows photos you've taken. It doesn't guess at what comes next."),
    h("dl", { class: "fd-made" }, madeOf(face).map(([name, text]) => h("div", {}, h("dt", {}, name), h("dd", {}, text)))),
  ];
}
