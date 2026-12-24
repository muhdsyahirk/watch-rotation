// ===== Pick Watch — JSON version =====
// Scores every eligible watch for today and returns JSON for the dashboard.
// This node is READ-ONLY: it never writes to the sheet.
// Logging is done later by the separate "Wear this" (POST) webhook.

// ---------- settings ----------
const CONFIG = {
  INCLUDE_SAMPLES: true, // true = wishlist ("Sample") watches can be picked (good for testing)
  RAIN_PROB: 60, // % rain probability that counts as a rainy day
  HOT_FEELS: 34, // "feels like" max temp (°C) that counts as a hot day
  SERVICE_WARN_DAYS: 90, // warn this many days before a service is due
  TOP_N: 3, // how many suggestions the dashboard shows
  IMAGE_DIR: "images/watches/", // the dashboard looks for <ID>.jpg here
};

// Every point value lives here, so the "max possible score" always matches the rules.
const PTS = {
  SWIM_SAFE: 5,
  DRESS: 6,
  NOT_DRESS: -2,
  GMT: 6,
  TOUGH_TRAVEL: 2,
  ACTIVE_ROLE: 4,
  ACTIVE_LEATHER: -3,
  RAIN_NO_LEATHER: 2,
  RAIN_LEATHER: -4,
  RAIN_WR100: 1,
  HOT_MICROADJUST: 2,
  HOT_LIGHT: 1,
  HOT_LEATHER: -2,
  NEVER_WORN: 10,
  ROTATION_MAX_DAYS: 30,
  ROTATION_DIVISOR: 3,
  WORN_YESTERDAY: -100,
};

const TZ = "Asia/Kuala_Lumpur";
const now = $now.setZone(TZ);
const today = now.toFormat("yyyy-MM-dd");
const yesterday = now.minus({ days: 1 }).toFormat("yyyy-MM-dd");

// ---------- helpers ----------
function parseDate(v) {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v === "number")
    return new Date(Date.UTC(1899, 11, 30) + v * 86400000); // Sheets serial number
  const s = String(v).trim();
  let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)))
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); // yyyy-mm-dd
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)))
    return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])); // d/m/yyyy
  return null;
}
const iso = (d) => (d ? d.toISOString().slice(0, 10) : "");
const todayD = parseDate(today);
const daysBetween = (a, b) => Math.round((b - a) / 86400000);
const yes = (v) =>
  String(v || "")
    .trim()
    .toUpperCase()
    .startsWith("Y");
const num = (v) => {
  const n = parseFloat(String(v ?? "").replace(/,/g, ""));
  return isNaN(n) ? null : n;
};
const has = (v, word) =>
  String(v || "")
    .toLowerCase()
    .includes(word.toLowerCase());
const statusOf = (w) => String(w.Status || "").trim();
const isEligible = (w) =>
  statusOf(w) === "Available" ||
  (CONFIG.INCLUDE_SAMPLES && statusOf(w) === "Sample");

// The watch details the dashboard needs (same shape everywhere).
const card = (w) => ({
  id: w.ID,
  name: `${w.Brand || ""} ${w.Nickname || w.Reference || ""}`.trim(),
  brand: w.Brand || "",
  reference: w.Reference || "",
  nickname: w.Nickname || "",
  role: w.Role || "",
  status: statusOf(w),
  movement: w.Movement || "",
  powerReserveH: num(w["Power Reserve (h)"]),
  image: `${CONFIG.IMAGE_DIR}${w.ID}.jpg`,
});

// ---------- inputs ----------
const watches = $("Read Collection")
  .all()
  .map((i) => i.json)
  .filter((w) => w.ID);
const log = $("Read Log")
  .all()
  .map((i) => i.json)
  .filter((r) => r.Date && r["Watch ID"])
  .map((r) => ({ ...r, _date: iso(parseDate(r.Date)) }));
const wx = $("Get Weather").first().json || {};
const events = $("Get Calendar Events")
  .all()
  .map((i) => i.json)
  .filter((e) => e.summary);

// ---------- weather ----------
const rainProb = wx.daily?.precipitation_probability_max?.[0] ?? 0;
const feels = wx.daily?.apparent_temperature_max?.[0] ?? null;
const tmax = wx.daily?.temperature_2m_max?.[0] ?? null;
const isRain = rainProb >= CONFIG.RAIN_PROB;
const isHot = feels !== null && feels >= CONFIG.HOT_FEELS;

// ---------- calendar -> needs ----------
const RULES = [
  {
    re: /interview|wedding|dinner|\bdate\b|formal|majlis|kenduri|presentation/i,
    need: "Dress",
    label: "formal event",
  },
  {
    re: /flight|travel|trip|airport|overseas/i,
    need: "Travel",
    label: "travel",
  },
  {
    re: /hike|hiking|gym|\brun\b|futsal|badminton|\bsports?\b/i,
    need: "Active",
    label: "active day",
  },
  {
    re: /swim|beach|\bpool\b|snorkel|\bdive\b/i,
    need: "Swim",
    label: "water activity",
  },
];
const needs = new Set();
const eventList = events.map((e) => {
  const tags = RULES.filter((r) => r.re.test(e.summary));
  tags.forEach((r) => needs.add(r.need));
  return {
    summary: e.summary,
    start: e.start?.dateTime || e.start?.date || "",
    tags: tags.map((r) => r.label),
  };
});

// ---------- max possible score for TODAY's conditions ----------
// Best case for each active condition. Used for match % = score ÷ maxScore.
let maxScore = Math.max(
  PTS.NEVER_WORN,
  PTS.ROTATION_MAX_DAYS / PTS.ROTATION_DIVISOR,
);
if (needs.has("Swim")) maxScore += PTS.SWIM_SAFE;
if (needs.has("Dress")) maxScore += PTS.DRESS;
if (needs.has("Travel")) maxScore += Math.max(PTS.GMT, PTS.TOUGH_TRAVEL); // GMT and "tough" don't stack
if (needs.has("Active")) maxScore += PTS.ACTIVE_ROLE;
if (isRain) maxScore += PTS.RAIN_NO_LEATHER + PTS.RAIN_WR100;
if (isHot) maxScore += PTS.HOT_MICROADJUST + PTS.HOT_LIGHT;

// ---------- wear history ----------
const lastWorn = {},
  lastWornAt = {},
  timesWorn = {};
const lastBeforeToday = {}; // used for scoring, so the picks don't change after you log a watch
for (const r of log) {
  const id = r["Watch ID"];
  timesWorn[id] = (timesWorn[id] || 0) + 1;
  if (!lastWorn[id] || r._date >= lastWorn[id]) {
    // same day twice: the later row wins
    lastWorn[id] = r._date;
    lastWornAt[id] = r["Worn At"] || null;
  }
  if (r._date < today && r._date > (lastBeforeToday[id] || ""))
    lastBeforeToday[id] = r._date;
}
const yesterdayIds = new Set(
  log.filter((r) => r._date === yesterday).map((r) => r["Watch ID"]),
);
const todayRows = log.filter((r) => r._date === today);
const lastToday = todayRows[todayRows.length - 1] || null; // if you changed your mind, the last row wins

// ---------- scoring ----------
const eligible = watches.filter(isEligible);
const scored = [];
for (const w of eligible) {
  const wr = num(w["Water Resistance (m)"]) ?? 0;
  const strap = String(w["Strap Material"] || "");
  const leather = has(strap, "leather") || has(strap, "nubuck");
  const weight = num(w["Weight (g)"]);
  let score = 0;
  const pros = [],
    cons = [];

  if (needs.has("Swim")) {
    if (wr < 100 || !yes(w["Screw-down Crown"]) || leather) continue; // hard rule: skip this watch
    score += PTS.SWIM_SAFE;
    pros.push("safe for swimming");
  }
  if (needs.has("Dress")) {
    if (has(w.Role, "Dress")) {
      score += PTS.DRESS;
      pros.push("dressy for your event");
    } else {
      score += PTS.NOT_DRESS;
      cons.push("not a dress watch");
    }
  }
  if (needs.has("Travel")) {
    if (has(w.Complications, "GMT") || has(w.Role, "GMT")) {
      score += PTS.GMT;
      pros.push("GMT for travel");
    } else if (!leather && wr >= 100) {
      score += PTS.TOUGH_TRAVEL;
      pros.push("tough enough for travel");
    }
  }
  if (needs.has("Active")) {
    if (["Sport", "Diver", "Field"].some((r) => has(w.Role, r))) {
      score += PTS.ACTIVE_ROLE;
      pros.push("built for activity");
    }
    if (leather) {
      score += PTS.ACTIVE_LEATHER;
      cons.push("leather strap on an active day");
    }
  }
  if (isRain) {
    if (leather) {
      score += PTS.RAIN_LEATHER;
      cons.push("leather in the rain");
    } else {
      score += PTS.RAIN_NO_LEATHER;
      pros.push("no leather in the rain");
    }
    if (wr >= 100) score += PTS.RAIN_WR100;
  }
  if (isHot) {
    if (leather) {
      score += PTS.HOT_LEATHER;
      cons.push("leather on a hot day");
    }
    if (yes(w.Microadjust)) {
      score += PTS.HOT_MICROADJUST;
      pros.push("microadjust for hot wrists");
    }
    if (weight !== null && weight <= 130) score += PTS.HOT_LIGHT;
  }

  // rotation
  const lw = lastBeforeToday[w.ID];
  const daysSince = lw ? daysBetween(parseDate(lw), todayD) : null;
  if (yesterdayIds.has(w.ID)) {
    score += PTS.WORN_YESTERDAY;
    cons.push("worn yesterday");
  } else if (daysSince === null) {
    score += PTS.NEVER_WORN;
    pros.push("never worn yet");
  } else {
    score += Math.min(daysSince, PTS.ROTATION_MAX_DAYS) / PTS.ROTATION_DIVISOR;
    if (daysSince >= 7) pros.push(`not worn for ${daysSince} days`);
  }

  const match = Math.round(
    (Math.min(Math.max(score, 0), maxScore) / maxScore) * 100,
  );
  scored.push({
    w,
    score: Math.round(score * 10) / 10,
    match,
    pros,
    cons,
    daysSince,
  });
}

// Highest score first. Ties: longest unworn first, then by ID so the order is stable.
const unworn = (d) => (d === null ? Infinity : d);
scored.sort(
  (a, b) =>
    b.score - a.score ||
    unworn(b.daysSince) - unworn(a.daysSince) ||
    String(a.w.ID).localeCompare(String(b.w.ID)),
);

const top = scored.slice(0, CONFIG.TOP_N).map((s, i) => ({
  rank: i + 1,
  ...card(s.w),
  score: s.score,
  match: s.match,
  pros: s.pros,
  cons: s.cons,
  daysSince: s.daysSince,
}));

// ---------- what you're wearing today (if already logged) ----------
let wornToday = null;
if (lastToday) {
  const w = watches.find((x) => x.ID === lastToday["Watch ID"]);
  wornToday = {
    ...(w
      ? card(w)
      : { id: lastToday["Watch ID"], name: lastToday["Watch ID"] }),
    pickedByN8n: yes(lastToday["Picked by n8n (Y/N)"]),
    wornAt: lastToday["Worn At"] || null, // new log column, filled by the "Wear this" webhook
  };
}

// ---------- collection health ----------
const service = [];
for (const w of watches) {
  if (statusOf(w) === "Sample") continue; // wishlist watches don't need servicing
  const base =
    parseDate(w["Last Service Date"]) || parseDate(w["Purchase Date"]);
  const yrs = num(w["Service Interval (yrs)"]);
  if (base && yrs) {
    const due = new Date(base);
    due.setUTCFullYear(due.getUTCFullYear() + Math.floor(yrs));
    const left = daysBetween(todayD, due);
    service.push({
      ...card(w),
      due: iso(due),
      daysLeft: left,
      level:
        left < 0 ? "overdue" : left <= CONFIG.SERVICE_WARN_DAYS ? "soon" : "ok",
    });
  }
}
service.sort((a, b) => a.daysLeft - b.daysLeft);

// ---------- power reserve ----------
// Every mechanical watch in the log, with its expected stop time (Worn At + power reserve).
const power = [];
for (const w of watches) {
  const pr = num(w["Power Reserve (h)"]);
  if (!pr || !lastWorn[w.ID] || has(w.Movement, "quartz")) continue;
  const start = Date.parse(lastWornAt[w.ID] || "");
  power.push({
    ...card(w),
    stopsAt: isNaN(start) ? null : new Date(start + pr * 3600000).toISOString(),
  });
}
power.sort((a, b) =>
  String(b.stopsAt || "").localeCompare(String(a.stopsAt || "")),
); // longest-running first

const rotation = watches.map((w) => {
  const lw = lastWorn[w.ID];
  return {
    ...card(w),
    timesWorn: timesWorn[w.ID] || 0,
    lastWorn: lw || null,
    daysSince: lw ? daysBetween(parseDate(lw), todayD) : null,
  };
});

// Every wear, oldest first (for the wear calendar and stats).
// The sort is stable, so two watches on the same day keep their log order.
const history = log
  .filter((r) => r._date)
  .map((r) => ({
    date: r._date,
    id: r["Watch ID"],
    pickedByN8n: yes(r["Picked by n8n (Y/N)"]),
  }))
  .sort((a, b) => a.date.localeCompare(b.date));

// ---------- output ----------
return [
  {
    json: {
      generatedAt: now.toISO(),
      date: today,
      dateLabel: now.toFormat("cccc, d LLL yyyy"),
      weather: { rainProb, tmax, feels, isRain, isHot },
      events: eventList,
      conditions: [...needs],
      maxScore,
      topPickId: top[0]?.id || null, // the "Wear this" webhook uses this for Picked by n8n = Y/N
      top,
      wornToday,
      choices: eligible.map(card).sort((a, b) => a.name.localeCompare(b.name)), // "Wearing something else?" dropdown
      service,
      power,
      rotation,
      history,
    },
  },
];
