// Turns the published `face` block into the numbers the dashboard shows. No page code here, so Node can check it.

/** Right and left are Taran's own. The model faces the viewer, so the right side of the face is on the left. */
export const REGIONS = {
  forehead: "Forehead", nose: "Nose", cheek_right: "Right cheek", cheek_left: "Left cheek",
  beardline_right: "Right beard line", beardline_left: "Left beard line",
};
export const REGION_IDS = Object.keys(REGIONS);

export const MEASURES = {
  spots: { label: "Red spots", unit: "per 10 cm²", short: "", means: "Small patches redder than the skin around them." },
  red: { label: "Redness", unit: "of skin", short: "%", means: "Share of skin that is redder than its surroundings." },
  shine: { label: "Shine", unit: "of skin", short: "%", means: "Share of skin with a bright, colorless highlight. Oil does that, and so does a lamp." },
  texture: { label: "Texture", unit: "contrast", short: "", means: "Fine light and dark contrast at the size of pores." },
};

export const PARTS = {
  index: { label: "Whole width", means: "Cheeks and jaw together, measured against the distance between your eyes." },
  cheek: { label: "Cheeks", means: "Width at the back of the cheeks, measured against the distance between your eyes." },
  jaw: { label: "Jaw", means: "Width at the corners of the jaw, measured against the distance between your eyes." },
};

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const TOP_SHARE = 0.92, FLOOR_SHARE = 0.6, DAY_MS = 864e5;

const noon = iso => new Date(`${iso}T12:00:00`);
export const shortDate = iso => noon(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
export const photoDate = photo => `${photo.approx ? "about " : ""}${shortDate(photo.date)}`;
const addDays = (iso, days) => {
  const d = new Date(noon(iso).getTime() + days * DAY_MS);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n, i) => String(n).padStart(i ? 2 : 4, "0")).join("-");
};

export const known = values => (values || []).filter(v => v != null);
export const average = values => {
  const list = known(values);
  return list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;
};

/** One photo's value, or the average of every photo when `photo` is null. */
export const reading = (values, photo) => values ? (photo == null ? average(values) : values[photo] ?? null) : null;

export const seriesOf = (face, measure, region) => region ? face.measures[measure]?.regions[region] : face.measures[measure]?.whole;

const roundStep = v => { const mag = 10 ** Math.floor(Math.log10(v)); return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(m => m * mag).find(s => s >= v - 1e-9); };

function scaleFor(values) {
  const all = known(values).sort((a, b) => a - b);
  const high = roundStep(all[Math.floor((all.length - 1) * TOP_SHARE)] || 1), most = all.at(-1) ?? 1;
  const starts = all[0] > high * 0.15 ? Math.floor(all[0] * 10) / 10 : 0;
  return { lo: starts, hi: high, over: most > high };
}

/** One fixed scale per measure, so a color means the same thing in every photo. The top few readings share the darkest clay. */
export function scaleOf(face, measure) {
  const { whole, regions } = face.measures[measure];
  return scaleFor([whole, ...Object.values(regions)].flat());
}

export const widthScale = shape => {
  const all = known([shape.cheek, shape.jaw, shape.index].flat());
  return { lo: Math.floor(Math.min(...all) / 5) * 5, hi: Math.ceil(Math.max(...all) / 5) * 5, over: false };
};

export const shareOf = (value, { lo, hi }) => Math.min(1, Math.max(0, (value - lo) / (hi - lo || 1)));

export function format(value, measure) {
  if (value == null) return "Not measured";
  const { short } = MEASURES[measure], dp = value >= 9.95 ? 0 : value > 0 && value < 0.1 ? 2 : 1;
  return `${value.toFixed(value === 0 ? 0 : dp)}${short}`;
}
export const formatWidth = value => value == null ? "Not measured" : value.toFixed(0);

/** Whole-face readings behind the portrait, skin first and then width, each with a scale of its own. */
export function portraitRows(face) {
  const skin = Object.keys(MEASURES).filter(id => face.measures[id]?.whole).map(id => ({ ...MEASURES[id], id, skin: true, values: face.measures[id].whole,
    scale: scaleFor(face.measures[id].whole), swing: face.measures[id].swing, verdict: face.measures[id].verdict, show: v => format(v, id) }));
  const widths = face.shape ? ["cheek", "jaw"].map(id => ({ ...PARTS[id], id, unit: "100 is your typical photo", short: "", skin: false, values: face.shape[id],
    scale: widthScale(face.shape), swing: null, verdict: face.shape.verdict, show: formatWidth })) : [];
  return [...skin, ...widths];
}
export const portraitRow = (face, id) => { const rows = portraitRows(face); return rows.find(r => r.id === id) || rows[0]; };

/** The span of photo-to-photo wobble, for the band on the timeline. */
export const bandOf = swing => swing ? { lo: swing[0], hi: swing[1] } : null;

const FRAMES = 8, KEEP_PAST = 2, WEEK = 7;

/** Photo days ahead: day 0 first, then every Sunday. A frame is filled by the last photo taken before the next one. */
export function photoDays(face, today) {
  if (!face.weekly_from) return [];
  const start = face.routine.find(r => !r.until && r.date < face.weekly_from && /photo/i.test(r.label))?.date;
  const dates = start ? [start] : [];
  let next = face.weekly_from;
  while (dates.length < FRAMES || dates[dates.length - FRAMES + KEEP_PAST] < today) { dates.push(next); next = addDays(next, WEEK); }
  const shown = dates.slice(-FRAMES), ends = shown.slice(1).concat(next);
  const frames = shown.map((date, i) => {
    const inside = face.photos.map((p, k) => ({ ...p, k })).filter(p => p.date >= date && p.date < ends[i]);
    return { date, photo: inside.length ? inside.at(-1).k : null, missed: !inside.length && ends[i] <= today };
  });
  const upNext = frames.findIndex(f => f.photo == null && !f.missed);
  return frames.map((f, i) => ({ ...f, next: i === upNext, notes: notesFor(face.routine, shown, i) }));
}

function notesFor(routine, dates, i) {
  const date = dates[i], before = dates[i - 1] || addDays(date, -WEEK);
  return routine.flatMap(r => {
    if (r.date > before && r.date <= date) return [{ label: r.date === date ? r.label : `${shortDate(r.date)}: ${r.label}`, during: Boolean(r.until) }];
    return r.until && r.date <= date && date <= r.until ? [{ label: "", during: true }] : [];
  });
}
