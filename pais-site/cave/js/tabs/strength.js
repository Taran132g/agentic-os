// Strength log on the Gym tab: log a set from the phone, see PRs, and how each lift stacks up.
// Comparisons: percentile among raw powerlifting competitors matched on bodyweight + age (OpenPowerlifting,
// squat/bench/deadlift), and a gym tier + estimated percentile among people who train (every lift).
import { h, card, num, day, lineChart, api } from "../ui.js";

const LB = 2.20462;
const IN_PER_CM = 1 / 2.54;
const TIER_NAMES = ["Beginner", "Novice", "Intermediate", "Advanced", "Elite"];
const GROUPS = [
  ["Barbell", ["bench", "incline_smith", "squat", "deadlift", "ohp"]],
  ["Bodyweight", ["pullup", "dip"]],
  ["Machines & cables", ["pulldown", "row", "pushdown"]],
  ["Strongman events", ["log", "axle_dl", "farmers", "yoke", "stone", "sandbag"]],
];
const BODYWEIGHT_KINDS = new Set(["reps", "weighted_bw"]);
const today = () => new Date().toLocaleDateString("en-CA");   // YYYY-MM-DD in local time

const show = (kg, unit, dp = 0) => kg == null ? "—" : `${num(unit === "lb" ? kg * LB : kg, dp)} ${unit}`;
const ordinal = n => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

function logForm(s, redraw) {
  const unit = s.profile.unit;
  const kindOf = id => s.catalog.find(c => c.id === id)?.kind;
  const status = h("p", { class: "lift-status", role: "status" });
  const lift = h("select", { name: "lift", "aria-label": "Lift" }, GROUPS.map(([label, ids]) =>
    h("optgroup", { label }, ids.filter(id => kindOf(id)).map(id => h("option", { value: id }, s.catalog.find(c => c.id === id).label)))));
  const weightLabel = h("span", {});
  const weight = h("input", { name: "weight", type: "number", inputmode: "decimal", step: "0.5" });
  const reps = h("input", { name: "reps", type: "number", inputmode: "numeric", min: "1", max: "200", value: "5", required: true, "aria-label": "Reps" });
  const date = h("input", { name: "date", type: "date", value: today(), max: today(), "aria-label": "Date" });
  const syncWeight = () => {
    const bw = BODYWEIGHT_KINDS.has(kindOf(lift.value));
    weightLabel.textContent = bw ? `Added weight (${unit})` : `Weight (${unit})`;
    weight.min = bw ? "0" : "1";
    weight.required = !bw;
    weight.placeholder = bw ? "0 = bodyweight" : unit;
    weight.setAttribute("aria-label", weightLabel.textContent);
  };
  lift.addEventListener("change", syncWeight);
  const button = h("button", { type: "submit", class: "lift-go" }, "Log set");
  const form = h("form", { class: "lift-form", onsubmit: async e => {
    e.preventDefault();
    button.disabled = true;
    status.textContent = "Saving…";
    try {
      const next = await api("/lifts/sets", { method: "POST", body: JSON.stringify({
        lift: lift.value, weight: weight.value || 0, reps: reps.value, date: date.value, unit }) });
      const label = s.catalog.find(c => c.id === lift.value)?.label;
      redraw(next, `Logged ${label}: ${weight.value || 0} ${unit} × ${reps.value}.`, lift.value);
    } catch (err) {
      status.textContent = `Didn't save: ${err.message}`;
      button.disabled = false;
    }
  } },
    h("label", {}, h("span", {}, "Lift"), lift),
    h("label", {}, weightLabel, weight),
    h("label", {}, h("span", {}, "Reps"), reps),
    h("label", {}, h("span", {}, "Date"), date),
    button);
  return { node: h("div", {}, form, status), status, lift, sync: syncWeight };
}

// Headline number + what it means, per lift kind
function headline(l, unit, bwKg) {
  const b = l.best_set;
  const set = `${b.weight > 0 ? `${num(b.weight, b.weight % 1 ? 1 : 0)} ${b.unit}` : "bodyweight"} × ${b.reps}`;
  if (l.kind === "reps") return { big: `${num(l.best)} reps`, small: " best set", sub: b.weight > 0 ? `with ${b.weight} ${b.unit} added` : "bodyweight" };
  if (l.kind === "weighted_bw") return { big: `+${show(l.best - bwKg, unit)}`, small: " est. 1-rep max, added", sub: `from ${set} · ${show(l.best, unit)} total with you` };
  if (l.kind === "event") return { big: show(l.best, unit), small: " top weight", sub: `heaviest: ${set}` };
  return { big: show(l.best, unit), small: " est. 1-rep max", sub: `from ${set}` };
}

function nextLine(l, unit, bwKg) {
  const t = l.tier;
  if (!t.next) return `${t.tier}. Top of the gym scale.`;
  const at = t.cut_unit === "reps" ? `${num(t.next_at)} reps`
    : l.kind === "weighted_bw" ? `+${show(t.next_at - bwKg, unit)} added` : show(t.next_at, unit);
  return `${t.tier}. ${t.next} starts at ${at}.`;
}

function ladder(t) {
  return h("div", { class: "lift-ladder", role: "img", "aria-label": `Gym tier: ${t.tier}` },
    TIER_NAMES.map((name, i) => h("span", { class: `rung${i < t.level ? " on" : ""}` }, h("i", {}), h("small", {}, name))));
}

function competitorLine(c, unit) {
  if (!c) return null;
  const pick = c.age || c.all;
  const who = c.age ? `aged ${pick.age}` : "of all ages";
  const rank = pick.percentile < 1 ? "Below the 1st" : ordinal(pick.percentile);
  return h("div", { class: "lift-comp" },
    h("p", {}, h("b", {}, "Powerlifting meets · "), `${rank} percentile among ${num(pick.n)} raw competitors ${who} at ${pick.band}.`),
    h("p", { class: "kpi-sub" }, `Their median is ${show(pick.median_kg, unit)}; the top 10% lift ${show(pick.p90_kg, unit)}+. Competitors are the strongest sliver of lifters, so this is a tough yardstick.`));
}

function liftRow(l, unit, bwKg) {
  const t = l.tier, top = headline(l, unit, bwKg);
  const chartVal = v => l.best_unit === "reps" ? v : unit === "lb" ? v * LB : v;
  return h("article", { class: `lift-row tier-${t.level}` },
    h("header", {},
      h("div", { class: "lift-row-top" }, h("h3", {}, l.label),
        h("span", { class: "lift-pct", title: "Estimated percentile among people who train" }, `${ordinal(t.gym_percentile)} pct`)),
      h("div", { class: "lift-best" }, top.big, h("small", {}, top.small)),
      h("p", { class: "kpi-sub" }, `${top.sub} · ${day(l.best_set.date)}${t.ratio ? ` · ${num(t.ratio, 2)}× bodyweight` : ""}`)),
    ladder(t),
    h("p", { class: "lift-next" }, nextLine(l, unit, bwKg)),
    competitorLine(l.competitors, unit),
    l.prs.length > 1 ? lineChart(l.prs.map(p => ({ label: day(p.date), value: chartVal(p.value) })),
      { label: `${l.label} personal records`, format: v => l.best_unit === "reps" ? `${num(v)} reps` : `${num(v)} ${unit}` }) : null);
}

function recentTable(s, redraw, say) {
  if (!s.recent.length) return h("p", { class: "empty" }, "No sets yet. Log your first one above.");
  const label = id => s.catalog.find(c => c.id === id)?.label || id;
  return h("div", { class: "table-wrap" }, h("table", { class: "tbl lift-recent" },
    h("thead", {}, h("tr", {}, ["Date", "Lift", "Weight", "Reps", ""].map(x => h("th", {}, x)))),
    h("tbody", {}, s.recent.map(r => h("tr", {},
      h("td", {}, day(r.date)), h("td", {}, label(r.lift)),
      h("td", { class: "num" }, r.weight > 0 ? `${num(r.weight, r.weight % 1 ? 1 : 0)} ${r.unit}` : "bodyweight"),
      h("td", { class: "num" }, r.reps),
      h("td", {}, h("button", { class: "lift-del", type: "button", "aria-label": `Delete ${label(r.lift)} set from ${day(r.date)}`,
        onclick: async e => {
          const btn = e.currentTarget;
          btn.disabled = true;
          try { redraw(await api(`/lifts/sets/${encodeURIComponent(r.id)}`, { method: "DELETE" }), "Set deleted."); }
          catch (err) { btn.disabled = false; say(`Didn't delete: ${err.message}`); }
        } }, "Remove")))))));
}

function profileForm(s, redraw, say) {
  const p = s.profile;
  const bwShown = p.unit === "lb" ? p.bodyweight_kg * LB : p.bodyweight_kg;
  const bw = h("input", { type: "number", inputmode: "decimal", step: "0.1", value: bwShown.toFixed(1), "aria-label": "Bodyweight" });
  const age = h("input", { type: "number", inputmode: "numeric", min: "13", max: "100", value: p.age ?? "", "aria-label": "Age" });
  const height = h("input", { type: "number", inputmode: "decimal", step: "0.5", value: p.height_cm ? (p.height_cm * IN_PER_CM).toFixed(1) : "", "aria-label": "Height in inches" });
  const unit = h("select", { "aria-label": "Units" }, ["lb", "kg"].map(u => h("option", { value: u, selected: u === p.unit }, u)));
  const sex = h("select", { "aria-label": "Compare against" }, [["M", "men"], ["F", "women"]].map(([v, t]) => h("option", { value: v, selected: v === p.sex }, t)));
  return h("form", { class: "lift-profile", onsubmit: async e => {
    e.preventDefault();
    try {
      redraw(await api("/lifts/profile", { method: "POST", body: JSON.stringify({
        bodyweight: bw.value, unit: unit.value, sex: sex.value, age: age.value, height_in: height.value }) }), "Saved your numbers.");
    } catch (err) { say(`Didn't save: ${err.message}`); }
  } },
    h("label", {}, h("span", {}, "Bodyweight"), bw), h("label", {}, h("span", {}, "Units"), unit),
    h("label", {}, h("span", {}, "Age"), age), h("label", {}, h("span", {}, "Height (in)"), height),
    h("label", {}, h("span", {}, "Compare against"), sex), h("button", { type: "submit" }, "Save"));
}

export function strengthSection(initial, onChange = () => {}) {
  const root = h("section", { class: "strength", id: "gym-strength", "aria-labelledby": "strength-h" });
  const draw = (s, message = "", keepLift = null) => {
    root.replaceChildren();
    if (!s || s.status !== "ok") {
      root.append(card("Strength", h("p", { class: "empty" }, "The strength log isn't reachable right now.")));
      return;
    }
    if (s.athletic) onChange(s.athletic);
    const unit = s.profile.unit, bwKg = s.profile.bodyweight_kg;
    const form = logForm(s, draw);
    const say = msg => { form.status.textContent = msg; };
    if (message) say(message);
    if (keepLift) form.lift.value = keepLift;
    form.sync();
    const order = GROUPS.flatMap(([, ids]) => ids);
    const sorted = [...s.lifts].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    root.append(
      h("h2", { id: "strength-h", class: "section-h" }, "Strength"),
      card("Log a set", form.node, { cls: "hud" }),
      h("div", { class: "lift-board" }, sorted.length ? sorted.map(l => liftRow(l, unit, bwKg))
        : [h("p", { class: "empty" }, "Your PRs and how they compare will show up here after your first set.")]),
      h("div", { class: "grid g-hero", style: "margin-top:14px" },
        card(`Recent sets · ${num(s.total_sets)} logged`, recentTable(s, draw, say)),
        card("Your numbers", h("div", {}, profileForm(s, draw, say),
          h("p", { class: "panel-note" }, "Powerlifting percentiles: OpenPowerlifting, raw lifters, each person's best at your bodyweight and age group (squat, bench, deadlift only). "
            + "Gym tiers and \"pct\" badges are rough estimates of how people who train compare, not a dataset. "
            + "Estimated 1-rep max uses the Epley formula; sets over 12 reps don't count toward it (pull-ups are rated by reps).")))));
  };
  draw(initial);
  return root;
}
