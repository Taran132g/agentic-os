// Gym tab: one day's numbers (opened from the calendar in gym_calendar.js), each compared with the 30 days before it.
import { h, num } from "../ui.js";

const BASELINE_DAYS = 30;
const RUNNING_TOTALS = new Set(["steps", "active_zone_min", "calories", "wear_hours"]);   // still growing during today
// [key, label, format, direction (+1 higher is better, -1 lower is better, 0 neutral)]
const TILES = [
  ["steps", "Steps", v => num(v), 1],
  ["sleep_hours", "Sleep", v => hm(v), 1],
  ["readiness", "Readiness", v => `${num(v)}/100`, 1],
  ["resting_hr", "Resting heart rate", v => `${num(v)} bpm`, -1],
  ["hrv_ms", "Heart rate variability", v => `${num(v)} ms`, 1],
  ["active_zone_min", "Active zone minutes", v => num(v), 1],
  ["calories", "Calories burned", v => num(v), 0],
  ["wear_hours", "Band worn", v => hm(v), 0],
];

export function hm(hours) {
  if (hours == null) return "—";
  const m = Math.round(hours * 60);
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

function clock(hoursAfterMidnight) {
  if (hoursAfterMidnight == null || hoursAfterMidnight === "") return null;
  const mins = Math.round(((Number(hoursAfterMidnight) % 24) + 24) % 24 * 60);
  const h24 = Math.floor(mins / 60), m = mins % 60;
  return `${h24 % 12 || 12}:${String(m).padStart(2, "0")} ${h24 < 12 ? "AM" : "PM"}`;
}

export const val = (row, key) => {
  const raw = row?.[key];   // recorded steps, matching what the Fitbit app shows
  return raw === "" || raw == null ? null : Number(raw);
};

function baseline(rows, idx, key) {
  const prior = rows.slice(Math.max(0, idx - BASELINE_DAYS), idx).map(r => val(r, key)).filter(v => v != null);
  return prior.length >= 5 ? prior.reduce((a, b) => a + b, 0) / prior.length : null;
}

function tile(row, rows, idx, [key, label, fmt, dir], isToday) {
  const v = val(row, key);
  if (isToday && RUNNING_TOTALS.has(key) && v != null) {
    return h("div", { class: "today-tile" }, h("span", { class: "kpi-label" }, label),
      h("span", { class: "today-value" }, fmt(v)), h("span", { class: "today-delta" }, "So far today"));
  }
  const base = v == null ? null : baseline(rows, idx, key);
  let delta = null;
  if (base) {
    const pct = (v - base) / base * 100;
    const good = dir === 0 ? null : pct * dir >= 0;
    delta = h("span", { class: `today-delta ${good == null ? "" : good ? "up" : "down"}` },
      `${pct >= 0 ? "▲" : "▼"} ${num(Math.abs(pct), 0)}% vs your usual`);
  }
  return h("div", { class: `today-tile${v == null ? " no-data" : ""}` },
    h("span", { class: "kpi-label" }, label),
    h("span", { class: "today-value" }, v == null ? "—" : fmt(v)),
    delta || h("span", { class: "today-delta" }, v == null ? "No reading" : "Building your baseline"));
}

function workoutsFor(list) {
  if (!list?.length) return h("p", { class: "today-none" }, "No workouts recorded this day.");
  return h("ul", { class: "today-workouts" }, list.map(w => h("li", {},
    h("b", {}, w.activity), ` · ${w.start || ""} · ${num(w.minutes)} min`,
    w.avg_hr ? ` · avg ${num(w.avg_hr)} bpm` : "",
    h("small", {}, w.source === "detected" ? "detected from heart rate" : "logged by the band"))));
}

export function dayDetail(g, idx) {
  const rows = g.daily, row = rows[idx];
  const isToday = row.date === new Date().toLocaleDateString("en-CA");
  const d = new Date(`${row.date}T12:00:00`);
  const sleepLine = [clock(row.bed_clock) && `In bed ${clock(row.bed_clock)}`, clock(row.wake_clock) && `up ${clock(row.wake_clock)}`]
    .filter(Boolean).join(", ");
  return h("article", { class: "gcal-day", "aria-live": "polite", "aria-labelledby": "gcal-day-h" },
    h("header", {},
      h("p", { class: "today-kicker" }, isToday ? "Today, so far" : d.toLocaleDateString(undefined, { weekday: "long" })),
      h("h3", { id: "gcal-day-h" }, d.toLocaleDateString(undefined, { month: "long", day: "numeric" })),
      sleepLine ? h("p", { class: "kpi-sub" }, sleepLine) : null),
    h("div", { class: "today-grid" }, TILES.map(t => tile(row, rows, idx, t, isToday))),
    h("div", { class: "today-foot" }, h("span", { class: "kpi-label" }, "Workouts"), workoutsFor(g.workouts_by_day?.[row.date])));
}
