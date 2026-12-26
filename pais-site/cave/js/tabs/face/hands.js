// Turning a model by hand: drag, tap and the slider's limits. Shared by the mask and the portrait.
export const MAX_TURN = 75;
const DRAG_START_PX = 4, DEGREES_ACROSS = 170;  // a drag the full width of the wall turns the model this far

/** Which way the model faces, in words, for screen readers. */
export function turnText(degrees) {
  const d = Math.round(Math.abs(degrees));
  return d < 3 ? "Facing you" : `Turned ${d} degrees, showing more of your ${degrees > 0 ? "right" : "left"} side`;
}

/** Drag sideways to turn, tap to pick. Vertical drags stay with the page, so phones can still scroll past. */
export function handleHands(wall, { turned, turnTo, at, hover, pick }) {
  let press = null;
  const spot = e => { const box = wall.getBoundingClientRect(); return [e.clientX - box.left, e.clientY - box.top]; };
  wall.addEventListener("pointerdown", e => {
    if (e.button || e.target.closest("button")) return;
    press = { id: e.pointerId, x: e.clientX, from: turned(), moved: false };
  });
  wall.addEventListener("pointermove", e => {
    if (press?.id === e.pointerId) {
      const dx = e.clientX - press.x;
      if (!press.moved && Math.abs(dx) < DRAG_START_PX) return;
      if (!press.moved) { press = { ...press, moved: true }; wall.setPointerCapture(e.pointerId); wall.classList.add("turning"); hover(null); }
      turnTo(press.from + dx / wall.clientWidth * DEGREES_ACROSS, { live: true });
    } else if (e.pointerType === "mouse") hover(e.target.closest("button") ? null : at(...spot(e)));
  });
  const release = e => {
    if (press?.id !== e.pointerId) return;
    if (!press.moved && e.type === "pointerup") pick(at(...spot(e)));
    press = null;
    wall.classList.remove("turning");
  };
  for (const type of ["pointerup", "pointercancel"]) wall.addEventListener(type, release);
  wall.addEventListener("pointerleave", () => hover(null));
}
