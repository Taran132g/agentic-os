// 04 GYM — training and recovery from the Fitbit Air (weekly Google Health Takeout import).
// Workouts are detected from heart rate, steps are corrected for time the band was off, and every label is
// spelled out in plain words (no HRV / bpm / AZM) so the page reads at a glance.
import { h, card, head, num, day, meter, barChart, lineChart, table, errorCard } from "../ui.js";

const TONE_LABEL = { act: "Do this", watch: "Keep an eye on", good: "On track" };
// [key, label, unit, decimals, direction: +1 higher is better, -1 lower is better]
const MARKERS = [
  ["hrv_ms", "Heart rate variability", "milliseconds", 0, 1],
  ["resting_hr", "Resting heart rate", "beats per minute", 1, -1],
  ["readiness", "Daily Readiness", "out of 100", 0, 1],
];
const LOAD_COPY = {
  under: "Lighter than your usual. Fitness builds in the 0.8 to 1.3 range.",
  optimal: "Right where fitness builds without overdoing it.",
  high: "Ramping up fast. Hold steady before adding more.",
  very_high: "A big spike. This is when injuries and burnout happen.",
};
const hours = v => v == null ? "—" : `${num(v, 1)} hours`;

function awaiting(g) {
  const goals = g.goals || {};
  return [
    card("Weekly targets", h("div", { class: "grid g-4" },
      [["Workouts", `${goals.workouts_per_week} a week`], ["Active zone minutes", `${goals.active_zone_min_per_week} a week`],
        ["Steps", `${num(goals.steps_per_day)} a day`], ["Sleep", `${goals.sleep_hours} hours a night`]].map(([l, v]) =>
        h("div", {}, h("div", { class: "kpi-label" }, l), h("div", { class: "kpi-value" }, v))))),
    h("div", { style: "margin-top:14px" }, card("How your data gets here", h("ol", { class: "how" },
      h("li", {}, "Every Sunday, Claude downloads the ready Google Health export from Takeout and requests the next one."),
      h("li", {}, "Your Mac imports it: daily numbers, plus workouts detected from your heart rate."),
      h("li", {}, "This tab fills in within 15 minutes of the import.")))),
  ];
}

function recoveryStrip(rec) {
  return h("div", { class: "grid g-3 coach-recovery" }, MARKERS.filter(([k]) => rec[k]).map(([k, label, unit, dp, dir]) => {
    const m = rec[k], better = m.change_pct * dir >= 0;
    return h("div", { class: "coach-marker" },
      h("div", { class: "kpi-label" }, label),
      h("div", { class: "kpi-value" }, num(m.recent, dp), h("small", {}, ` ${unit}`)),
      h("div", { class: `kpi-sub ${better ? "up" : "coach-down"}` },
        `${m.change_pct > 0 ? "+" : ""}${num(m.change_pct, 0)}% vs your normal of ${num(m.baseline, dp)}`));
  }));
}

function coachCard(coach) {
  if (!coach || !(coach.insights || []).length) return null;
  const items = h("ol", { class: "coach-list" }, coach.insights.map(i => h("li", { class: `coach-item coach-${i.tone}` },
    h("div", { class: "coach-tag" }, TONE_LABEL[i.tone] || i.tone),
    h("h3", {}, i.title),
    h("p", { class: "coach-finding" }, i.finding),
    h("p", { class: "coach-action" }, h("b", {}, "→ "), i.action))));
  const lede = h("p", { class: "kpi-sub" }, "Your last 7 days compared with your own normal. Fix the top items first.");
  return card("Coach's read", h("div", {}, coach.recovery ? recoveryStrip(coach.recovery) : null, lede, items), { cls: "hud coach" });
}

function stat(label, value, sub) {
  return h("div", { class: "panel-stat" }, h("div", { class: "kpi-label" }, label),
    h("div", { class: "kpi-value" }, value), sub ? h("div", { class: "kpi-sub" }, sub) : null);
}

function sleepPanel(s) {
  if (!s) return null;
  const bars = s.nights.map((n, i, arr) => ({ label: `${day(n.date)}: in bed ${n.bed}, up ${n.wake}`, value: n.hours || 0, current: i === arr.length - 1 }));
  return card("Sleep schedule · last 2 weeks", h("div", {},
    h("div", { class: "grid g-3" },
      stat("Usual bedtime", s.avg_bedtime, `Varies by about ${s.bedtime_spread_min} minutes either way`),
      stat("Usual wake time", s.avg_wake || "—"),
      stat("Sleep debt", hours(s.sleep_debt_hours), `Short of ${s.goal_hours} hours a night, over ${s.debt_nights} nights`)),
    h("p", { class: "panel-cap" }, "Hours asleep each night · gold line = your goal"),
    barChart(bars, { goal: s.goal_hours, label: "Hours asleep per night", format: v => `${num(v, 1)} hours` })));
}

function loadPanel(l) {
  if (!l) return null;
  return card("Training load balance", h("div", {},
    stat("This week vs your 4-week average", `${num(l.ratio, 2)}×`, l.label),
    h("p", { class: `panel-note load-${l.band}` }, LOAD_COPY[l.band]),
    lineChart(l.history.map(p => ({ label: day(p.date), value: p.ratio })), { label: "Training load balance", ref: 1, format: v => `${num(v, 2)}×` })));
}

function fitnessPanel(f) {
  if (!f) return null;
  return card("Cardio fitness score (VO2 max)", h("div", {},
    stat("Latest", num(f.latest, 1), `${f.change >= 0 ? "Up" : "Down"} ${num(Math.abs(f.change), 1)} since ${day(f.since)}`),
    h("p", { class: "panel-note" }, "How much oxygen your body can use during hard effort. Higher is fitter; it rises with regular cardio."),
    lineChart(f.history.map(p => ({ label: day(p.date), value: p.value })), { label: "Cardio fitness score", format: v => num(v, 1) })));
}

function tempPanel(t) {
  if (!t) return null;
  const hot = t.deviation_c >= 0.5;
  return card("Nightly skin temperature", h("div", {},
    stat(`Night of ${day(t.date)}`, `${t.deviation_c > 0 ? "+" : ""}${num(t.deviation_c, 1)} °C`, "Compared with your normal"),
    h("p", { class: `panel-note ${hot ? "load-very_high" : ""}` }, hot
      ? "Running hot. This often comes a day or two before getting sick, or after alcohol or a late meal."
      : "Within your normal range. A jump of half a degree or more is an early warning sign of illness."),
    lineChart(t.history.map(p => ({ label: day(p.date), value: p.deviation_c })), { label: "Skin temperature vs normal", ref: 0, format: v => `${v > 0 ? "+" : ""}${num(v, 1)} °C` })));
}

function wearPanel(w) {
  if (!w) return null;
  return card("Band wear · last 2 weeks", h("div", { class: "grid g-3" },
    stat("Worn while awake", hours(w.avg_hours_worn), "Average per day"),
    stat("Days left out", num(w.days_left_out), `Under 8 waking hours of data, out of ${w.days}`),
    stat("Steps a day", num(w.steps_estimated_avg), `${num(w.steps_recorded_avg)} recorded; the rest filled in for time the band was off, at your own pace`)));
}

function workoutTable(list) {
  if (!list.length) return h("p", { class: "empty" }, "No workouts found yet. Keep the band on while you train and they'll show up here automatically.");
  return table(["Date", "Start", "Workout", "Minutes", "Average heart rate (beats per minute)", "Peak heart rate (beats per minute)", "How it was tracked"],
    list.map(x => [day(x.date), x.start || "—", h("strong", {}, x.activity),
      num(x.minutes), x.avg_hr ? num(x.avg_hr) : "—", x.max_hr ? num(x.max_hr) : "—",
      x.source === "detected" ? (x.named_by_log ? "Detected · named by your log" : "Detected from heart rate") : "Logged on the band"]),
    { numeric: [3, 4, 5] });
}

export default {
  id: "gym", label: "GYM",
  render(view, snap) {
    const g = snap.gym || {};
    view.append(head("Training", "Fitbit Air", "Gym tracker & goals",
      g.status === "ok" ? `${g.days_logged} days of data · most recent ${day(g.latest?.date)}` : "Waiting on the first Fitbit export."));
    if (g.status === "error") { view.append(errorCard("Gym", g.error)); return "The Fitbit feed is down, sir."; }
    if (g.status !== "ok") {
      view.append(...awaiting(g));
      return "No readings yet, sir. Your first Fitbit export arrives after Sunday's sync.";
    }
    const w = g.this_week, goals = g.goals, p = g.progress, panels = g.coach?.panels || {};
    // Meters cover the 7 days ending at the last full day in the latest export (data arrives weekly).
    const span = w.end ? `${day(w.week)} – ${day(w.end)}` : "This week";
    const coach = coachCard(g.coach);
    if (coach) view.append(h("div", { style: "margin-bottom:14px" }, coach));
    view.append(h("div", { class: "grid g-4" },
      card("Workouts", meter(span, num(w.workouts), num(goals.workouts_per_week), p.workouts, { sub: `${num(w.workout_minutes)} minutes trained · walks not counted` }), { cls: "hud" }),
      card("Active zone minutes", meter(span, num(w.azm), num(goals.active_zone_min_per_week), p.azm, { sub: "Minutes with your heart rate up" }), { cls: "hud" }),
      card("Steps", meter(`Daily average · ${span}`, num(w.steps_avg), num(goals.steps_per_day), p.steps, { sub: `${g.steps_streak} days in a row at goal` }), { cls: "hud" }),
      card("Sleep", meter(`Nightly average · ${span}`, hours(w.sleep_avg), `${goals.sleep_hours} hours`, p.sleep), { cls: "hud" })));
    const sleep = sleepPanel(panels.sleep_schedule), wear = wearPanel(panels.wear);
    if (sleep) view.append(h("div", { style: "margin-top:14px" }, sleep));
    const trio = [loadPanel(panels.training_load), fitnessPanel(panels.cardio_fitness), tempPanel(panels.skin_temperature)].filter(Boolean);
    if (trio.length) view.append(h("div", { class: "grid g-3", style: "margin-top:14px" }, ...trio));
    if (wear) view.append(h("div", { style: "margin-top:14px" }, wear));
    const weeks = g.weeks.map((wk, i, arr) => ({ label: `Week of ${day(wk.week)}`, value: wk.workouts, current: i === arr.length - 1 }));
    const azm = g.weeks.map((wk, i, arr) => ({ label: `Week of ${day(wk.week)}`, value: wk.azm, current: i === arr.length - 1 }));
    view.append(h("div", { class: "grid g-hero", style: "margin-top:14px" },
      card("Workouts per week · gold means goal met", barChart(weeks, { goal: goals.workouts_per_week, label: "Workouts per week", format: v => `${v} workouts` })),
      card("Active zone minutes per week", barChart(azm, { goal: goals.active_zone_min_per_week, label: "Active zone minutes per week", format: v => `${v} minutes` }))));
    view.append(h("div", { style: "margin-top:14px" }, card("Recent workouts", workoutTable(g.workouts || []))));
    const top = g.coach?.insights?.[0];
    if (top?.tone === "act") return `${top.title}, sir. ${top.action.split(". ")[0]}.`;
    const left = Math.max(0, goals.workouts_per_week - w.workouts);
    return left ? `${w.workouts} workouts this week, sir. ${left} more to hit your target.` : "Weekly training target met, sir. Well done.";
  },
};
