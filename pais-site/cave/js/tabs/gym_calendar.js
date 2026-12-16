// Gym tab calendar: one month at a time with that month's summary beside it (publisher gym_months.py).
// Tap any day to open its numbers underneath (gym_day.js). Opens on today.
import { h, num, day } from "../ui.js";
import { dayDetail, hm, val } from "./gym_day.js";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const longDate = iso => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
const monthLabel = m => new Date(`${m}-15T12:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" });
const hasData = row => row && [val(row, "steps"), val(row, "sleep_hours"), val(row, "resting_hr")].some(v => v);
const motion = () => matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";

function monthDates(month) {
  const [y, m] = month.split("-").map(Number);
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7;   // weeks start Monday
  const count = new Date(y, m, 0).getDate();
  return [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)];
}

function dayCell(date, ctx) {
  if (!date) return h("span", { class: "gcal-cell gcal-pad", "aria-hidden": "true" });
  const idx = ctx.index.get(date), row = ctx.rows[idx];
  const steps = val(row, "steps") || 0, sessions = ctx.g.workouts_by_day?.[date]?.length || 0;
  const empty = !hasData(row);
  const label = [longDate(date), empty ? "no band data" : `${num(steps)} steps`, sessions ? "trained" : null].filter(Boolean).join(", ");
  const cls = ["gcal-cell", empty && "empty", sessions && "trained", steps >= ctx.goal && "goal",
    date === ctx.today && "is-today", date === ctx.selected && "on"].filter(Boolean).join(" ");
  return h("button", { type: "button", class: cls, "aria-label": label, "aria-pressed": String(date === ctx.selected),
      disabled: idx == null, "data-date": date, onclick: () => ctx.select(date) },
    h("b", {}, Number(date.slice(8))),
    sessions ? h("i", { class: "gcal-dot", "aria-hidden": "true" }) : null,
    h("span", { class: "gcal-fill", "aria-hidden": "true" },
      h("i", { style: `transform: scaleX(${Math.min(1, steps / ctx.goal).toFixed(3)})` })));
}

function stat(label, value, sub) {
  return h("div", { class: "gcal-stat" }, h("span", { class: "kpi-label" }, label), h("b", {}, value), h("small", {}, sub));
}

function summary(m, ctx) {
  if (!m) return h("aside", { class: "gcal-sum" }, h("p", { class: "today-none" }, "No summary for this month yet."));
  const best = m.best_steps_day;
  return h("aside", { class: "gcal-sum", "aria-label": `${monthLabel(m.month)} summary` },
    h("p", { class: "today-kicker" }, m.partial ? "Month so far" : "Month in review"),
    h("p", { class: "gcal-headline" }, m.headline),
    h("div", { class: "gcal-stats" },
      stat("Days trained", num(m.training_days), `${num(m.training_days_per_week, 1)} a week · ${num(m.workout_minutes)} minutes`),
      stat("Steps a day", num(m.steps_avg), "days worn 8+ hours"),
      stat("Sleep", hm(m.sleep_avg), "a night"),
      stat("Resting heart rate", num(m.resting_hr_avg), "beats per minute"),
      stat("Heart rate variability", num(m.hrv_avg), "milliseconds"),
      stat("Active zone minutes", num(m.azm_total), "this month")),
    h("p", { class: "kpi-label gcal-notes-h" }, "What changed"),
    h("ul", { class: "gcal-notes" }, m.notes.map(n => h("li", {}, n))),
    best ? h("button", { type: "button", class: "gcal-best", onclick: () => ctx.select(best.date) },
      `Best day: ${day(best.date)}, ${num(best.steps)} steps →`) : null);
}

function legend(goal) {
  return h("p", { class: "gcal-legend" },
    h("span", {}, h("i", { class: "gcal-dot" }), "Trained"),
    h("span", {}, h("i", { class: "gcal-key-fill" }), `Steps toward ${num(goal)}`),
    h("span", {}, h("i", { class: "gcal-key-empty" }), "No band data"));
}

export function gymCalendar(g) {
  const rows = g.daily || [];
  const root = h("section", { class: "gcal", id: "gym-calendar", "aria-labelledby": "gcal-h" });
  if (!rows.length) return root;
  const index = new Map(rows.map((r, i) => [r.date, i]));
  const months = [...new Set(rows.map(r => r.date.slice(0, 7)))];
  const byMonth = new Map((g.months || []).map(m => [m.month, m]));
  const today = new Date().toLocaleDateString("en-CA");
  const home = index.has(today) ? today : rows.at(-1).date;
  const ctx = { g, rows, index, today, goal: g.goals?.steps_per_day || 10000, selected: home };
  let month = home.slice(0, 7);

  const draw = () => {
    const at = months.indexOf(month);
    root.replaceChildren(
      h("header", { class: "gcal-head" },
        h("button", { type: "button", class: "today-nav", "aria-label": "Previous month", disabled: at <= 0, onclick: () => goMonth(at - 1) }, "‹"),
        h("div", {}, h("p", { class: "today-kicker" }, "Calendar"), h("h2", { id: "gcal-h" }, monthLabel(month)),
          ctx.selected !== home ? h("button", { type: "button", class: "today-jump", onclick: () => ctx.select(home) }, "Back to today") : null),
        h("button", { type: "button", class: "today-nav", "aria-label": "Next month", disabled: at >= months.length - 1, onclick: () => goMonth(at + 1) }, "›")),
      h("div", { class: "gcal-body" },
        h("div", { class: "gcal-month" },
          h("div", { class: "gcal-weekdays", "aria-hidden": "true" }, WEEKDAYS.map(d => h("span", {}, d))),
          h("div", { class: "gcal-grid" }, monthDates(month).map(d => dayCell(d, ctx))),
          legend(ctx.goal)),
        summary(byMonth.get(month), ctx)),
      dayDetail(g, index.get(ctx.selected)));
  };
  const goMonth = i => {
    month = months[i];
    if (!ctx.selected.startsWith(month)) {
      const inMonth = rows.filter(r => r.date.startsWith(month));
      ctx.selected = (inMonth.findLast(hasData) || inMonth.at(-1)).date;
    }
    draw();
  };
  ctx.select = date => {
    ctx.selected = date;
    month = date.slice(0, 7);
    draw();
    root.querySelector(`.gcal-cell[data-date="${date}"]`)?.focus({ preventScroll: true });
    root.querySelector(".gcal-day")?.scrollIntoView({ behavior: motion(), block: "nearest" });
  };
  draw();
  return root;
}
