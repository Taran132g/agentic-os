// Eases a list of numbers toward a goal, one frame at a time. A new goal takes over mid-move, so nothing has to finish first.
const SETTLED = 0.0004, LONGEST_FRAME_MS = 64;
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** `draw(values)` runs once per frame while anything is still moving. `ease` is how quickly it settles, in ms. */
export function createGlide(start, draw) {
  let now = [...start], goal = [...start], pace = 80, frame = 0, last = 0;

  function step(t) {
    const passed = Math.min(LONGEST_FRAME_MS, last ? t - last : 16), share = 1 - Math.exp(-passed / pace);
    last = t;
    now = now.map((v, i) => Math.abs(goal[i] - v) < SETTLED ? goal[i] : v + (goal[i] - v) * share);
    draw(now);
    frame = now.some((v, i) => v !== goal[i]) ? requestAnimationFrame(step) : 0;
  }

  function redraw() { if (!frame) { last = 0; frame = requestAnimationFrame(step); } }

  return {
    redraw,
    get goal() { return goal; },
    to(next, { ease = 80, jump = false } = {}) {
      goal = [...next]; pace = ease;
      if (jump || calm()) now = [...next];
      redraw();
    },
    /** Move one value straight to where the hand is, without disturbing the rest. */
    set(i, value) {
      goal = goal.with(i, value); now = now.with(i, value);
      redraw();
    },
  };
}
