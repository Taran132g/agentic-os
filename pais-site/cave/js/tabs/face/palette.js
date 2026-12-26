// Colors for the plaster mask. One clay hue from light to dark means low to high, on the model and in the legend.
const CLAY = ["#d6a282", "#c0805d", "#a35f3e", "#823f26", "#582416"];
const PLASTER = "#ece5d6", INK = "#2a241d", SPOT = "#a02c1c";

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
const STOPS = CLAY.map(rgb);

export const MASK_COLORS = { plaster: rgb(PLASTER), ink: rgb(INK), spot: rgb(SPOT) };
export const CLAY_GRADIENT = `linear-gradient(90deg, ${CLAY.join(", ")})`;

/** 0 to 1 → a clay color as red, green and blue shares. */
export function clay(share) {
  const at = Math.min(1, Math.max(0, share)) * (STOPS.length - 1), i = Math.min(STOPS.length - 2, Math.floor(at));
  return STOPS[i].map((c, k) => c + (STOPS[i + 1][k] - c) * (at - i));
}

export const css = color => `rgb(${color.map(c => Math.round(c * 255)).join(" ")})`;
