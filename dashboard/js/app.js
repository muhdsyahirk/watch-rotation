// ===== Watch of the Day — dashboard =====
// Gets today's JSON from n8n (through nginx) and fills in the page.
//
// Security note: every value from the sheet is inserted with textContent,
// never innerHTML. So even a watch named "<script>…" is shown as plain text
// and can't run as code (this prevents XSS).

const API = {
  today: "/webhook/watch", // GET:  read-only pick (Pick Watch node)
  wear: "/webhook/wear", // POST: logs what you wear ("Wear This" workflow)
};
const PLACEHOLDER = "images/watches/placeholder.svg";
const CASEBACKS = "images/casebacks/"; // caseback.jpg, caseback-2.jpg, caseback-3.png …
const HERO_SECONDS = matchMedia("(max-width: 600px)").matches ? 5 : 20; // seconds per hero photo: phone 5, desktop 20

let data = null; // the latest JSON from n8n
let pickerOpen = false; // true after clicking "Change watch"
let saving = false; // true while "Wear this" is being saved
let calMonth = null; // month shown in the wear calendar, e.g. '2026-12'
let loadId = 0; // goes up on every load/save, so late (outdated) replies are ignored

// ---------- small helpers ----------
const $ = (id) => document.getElementById(id);

// Make an element with an optional class and text.
function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
}

// A list row: label on the left, value on the right.
function row(label, value, valueClass) {
  const li = el("li");
  li.append(el("span", "", label), el("span", valueClass || "", value));
  return li;
}

const fmtDateTime = (d) =>
  d.toLocaleString("en-MY", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
const fmtDate = (s) =>
  new Date(s + "T00:00:00").toLocaleDateString("en-MY", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const fmtShort = (s) =>
  new Date(s).toLocaleString("en-MY", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
const ago = (d) =>
  d === null
    ? "never"
    : d === 0
      ? "today"
      : d === 1
        ? "yesterday"
        : `${d} days ago`;

// Change the page with a soft fade. Browsers without View Transitions just switch instantly.
function fade(change) {
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!document.startViewTransition || calm) {
    change();
    return Promise.resolve();
  }
  const t = document.startViewTransition(change);
  t.ready.catch(() => {}); // skipped animation (e.g. hidden tab) is fine
  return t.updateCallbackDone;
}

// Photos: try <ID>.jpg, then <ID>.png, then the placeholder.
function setPhoto(img, w) {
  const base = w.image.replace(/\.\w+$/, "");
  const sources = [`${base}.jpg`, `${base}.png`, PLACEHOLDER];
  const next = () => {
    if (sources.length) img.src = sources.shift();
  };
  img.alt = w.name;
  img.addEventListener("error", next);
  next();
}

function setStatus(message, isError = false) {
  const s = $("status");
  s.textContent = message;
  s.classList.toggle("error", isError);
}

// ---------- load ----------
// The loading skeleton is already in index.html, so it shows before this runs.
// Returns true if the page was updated, false if it failed, null if the reply was outdated.
async function load() {
  const id = ++loadId;
  const firstTime = !data;
  if (firstTime) setStatus("Loading…");
  try {
    const res = await fetch(API.today, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const fresh = await res.json();
    if (id !== loadId) return null;
    data = fresh;
    if (firstTime) {
      await fade(() => render(data));
      setStatus("");
    } else render(data);
    return true;
  } catch (err) {
    if (id !== loadId) return null;
    document.querySelectorAll(".skel").forEach((s) => s.remove()); // don't shimmer forever
    setStatus(
      `Couldn't load today's pick (${err.message}). Is n8n running?`,
      true,
    );
    return false;
  }
}

function render(d) {
  $("date").textContent = d.dateLabel;
  $("summary").textContent = summaryLine(d);
  renderWornToday(d);
  renderSuggestions(d);
  renderOther(d);
  renderWeather(d.weather);
  renderEvents(d.events);
  renderService(d.service);
  renderPower(d.power || []);
  renderInsights(d);
  renderRotation(d.rotation);
}

// "Rain likely · Hot day · Formal event"
function summaryLine(d) {
  const parts = [];
  if (d.weather.isRain) parts.push("Rain likely");
  if (d.weather.isHot) parts.push("Hot day");
  for (const e of d.events)
    for (const t of e.tags) parts.push(t[0].toUpperCase() + t.slice(1));
  return parts.length
    ? [...new Set(parts)].join(" · ")
    : "A quiet day, no special conditions";
}

// ---------- hero ----------
// Finds caseback.jpg, caseback-2.jpg, caseback-3.jpg … (or .png) and stops at the first missing number.
// On a wide screen a square photo is taller than the hero, so it glides from top to bottom
// (the next one from bottom to top). On a phone the whole photo already fits, so it stays still.
async function startHero() {
  const photos = [];
  const add = (src) => {
    const img = el("img");
    img.alt = "";
    img.src = src;
    $("hero-photos").append(img);
    photos.push(img);
  };

  for (let n = 1; ; n++) {
    const base = `${CASEBACKS}caseback${n === 1 ? "" : `-${n}`}`;
    const src = await firstImage([`${base}.jpg`, `${base}.png`]);
    if (!src) break;
    add(src);
  }
  if (!photos.length) add(`${CASEBACKS}placeholder.svg`);

  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const top = "translateY(0)";
  const bottom = "translateY(min(0px, 100cqh - 100%))"; // hero height − photo height, never below the top edge

  const play = (turn) => {
    const img = photos[turn % photos.length];
    photos.forEach((p) => p.classList.toggle("show", p === img));
    if (calm) return;
    const glide = img.animate(
      { transform: turn % 2 ? [bottom, top] : [top, bottom] },
      {
        duration: HERO_SECONDS * 1000,
        easing: "ease-in-out",
        fill: "forwards",
      },
    );
    glide.onfinish = () => play(turn + 1);
  };
  requestAnimationFrame(() => play(0));
}

// Returns the first image that really loads, or null.
async function firstImage(sources) {
  for (const src of sources) {
    const ok = await new Promise((done) => {
      const test = new Image();
      test.onload = () => done(true);
      test.onerror = () => done(false);
      test.src = src;
    });
    if (ok) return src;
  }
  return null;
}

// ---------- wearing today ----------
function renderWornToday(d) {
  const box = $("worn-today");
  const w = d.wornToday;
  box.replaceChildren();
  box.hidden = !w;
  $("picker").hidden = Boolean(w) && !pickerOpen; // already chosen → hide the suggestions
  if (!w) return;

  const btn = el(
    "button",
    "btn",
    pickerOpen ? "Keep this watch" : "Change watch",
  );
  btn.type = "button";
  btn.setAttribute("aria-controls", "picker");
  btn.setAttribute("aria-expanded", String(pickerOpen));
  btn.addEventListener("click", () => {
    pickerOpen = !pickerOpen;
    fade(() => renderWornToday(data));
  });

  box.append(
    el("p", "eyebrow", "Wearing today"),
    el("p", "worn-name", w.name),
    el("p", "worn-meta", runUntilText(w)),
    btn,
  );
}

// Shown while n8n is saving: the watch name, with a skeleton for the rest.
function renderSaving(w) {
  const box = $("worn-today");
  box.replaceChildren(
    el("p", "eyebrow", "Saving…"),
    el("p", "worn-name", w.name),
    el("span", "bone line worn-meta-bone"),
    el("span", "bone line worn-btn-bone"),
  );
  box.hidden = false;
  $("picker").hidden = true;
}

// Worn At + power reserve = expected to run until.
function runUntilText(w) {
  if (/quartz/i.test(w.movement || "")) return "Quartz, runs on its battery";
  if (!w.powerReserveH) return "Power reserve unknown";
  const start = w.wornAt ? new Date(w.wornAt) : null;
  if (!start || isNaN(start))
    return `Time not recorded · power reserve ${w.powerReserveH} h`;
  const until = new Date(start.getTime() + w.powerReserveH * 3600 * 1000);
  return `Put on ${fmtDateTime(start)} · expected to run until ${fmtDateTime(until)}`;
}

// ---------- top 3 suggestions ----------
function renderSuggestions(d) {
  const wrap = $("suggestions");
  wrap.replaceChildren();
  if (!d.top.length) {
    wrap.append(el("p", "muted", "No eligible watch today."));
    return;
  }

  const tpl = $("card-tpl");
  for (const w of d.top) {
    const card = tpl.content.firstElementChild.cloneNode(true);

    setPhoto(card.querySelector("img"), w);

    card.querySelector(".rank").textContent =
      w.rank === 1 ? "Top pick" : `Option ${w.rank}`;
    card.querySelector(".card-name").textContent = w.name;
    card.querySelector(".card-ref").textContent = [w.reference, w.role]
      .filter(Boolean)
      .join(" · ");
    card.querySelector(".match-num").textContent = `${w.match}%`;
    card.querySelector(".bar span").style.width = `${w.match}%`;

    const reasons = card.querySelector(".reasons");
    w.pros.forEach((p) => reasons.append(el("li", "pro", p)));
    w.cons.forEach((c) => reasons.append(el("li", "con", c)));

    const btn = card.querySelector(".btn");
    if (d.wornToday?.id === w.id) {
      btn.textContent = "Wearing";
      btn.disabled = true;
    }
    btn.addEventListener("click", () => wear(w.id));

    wrap.append(card);
  }
}

// ---------- "Wearing something else?" ----------
function renderOther(d) {
  const select = $("other-select");
  select.replaceChildren();
  for (const w of d.choices) {
    const opt = el("option", "", w.name);
    opt.value = w.id;
    select.append(opt);
  }
}
$("other-btn").addEventListener("click", () => wear($("other-select").value));

// ---------- side panels ----------
function renderWeather(w) {
  $("weather").replaceChildren(
    row("Rain chance", `${w.rainProb}%`, w.isRain ? "warn" : "ok"),
    row("Max temp", w.tmax !== null ? `${w.tmax}°C` : "–"),
    row(
      "Feels like",
      w.feels !== null ? `${w.feels}°C` : "–",
      w.isHot ? "warn" : "ok",
    ),
  );
}

function renderEvents(events) {
  const ul = $("events");
  ul.replaceChildren();
  if (!events.length) {
    ul.append(el("li", "muted", "No events today"));
    return;
  }
  for (const e of events) {
    const time =
      e.start && e.start.includes("T")
        ? new Date(e.start).toLocaleTimeString("en-MY", {
            hour: "numeric",
            minute: "2-digit",
          })
        : "All day";
    ul.append(row(e.summary, time, "muted"));
  }
}

function renderService(list) {
  const ul = $("service");
  ul.replaceChildren();
  if (!list.length) {
    ul.append(el("li", "muted", "No service data yet"));
    return;
  }
  const cls = { overdue: "bad", soon: "warn", ok: "ok" };
  for (const s of list) {
    const txt =
      s.daysLeft < 0 ? `overdue ${-s.daysLeft} d` : `due ${fmtDate(s.due)}`;
    ul.append(row(s.name, txt, cls[s.level]));
  }
}

function renderPower(list) {
  const ul = $("power");
  ul.replaceChildren();
  if (!list.length) {
    ul.append(el("li", "muted", "No watch logged yet"));
    return;
  }
  for (const w of list) {
    if (!w.stopsAt) {
      ul.append(row(w.name, "time unknown", "muted"));
      continue;
    } // log row without a Worn At time
    const running = new Date(w.stopsAt) > new Date();
    ul.append(
      row(
        w.name,
        `${running ? "stops" : "stopped"} ${fmtShort(w.stopsAt)}`,
        running ? "ok" : "muted",
      ),
    );
  }
}

function renderRotation(list) {
  const tbody = $("rotation");
  tbody.replaceChildren();
  for (const w of list) {
    const tr = el("tr");
    [w.id, w.name, w.status, w.timesWorn, ago(w.daysSince)].forEach((v) =>
      tr.append(el("td", "", v)),
    );
    tbody.append(tr);
  }
}

// ---------- wear calendar, neglected watch, stats ----------
// d.history = one entry per log row, oldest first: { date, id, pickedByN8n }
function renderInsights(d) {
  $("insights").hidden = !d.history;
  if (!d.history) return; // n8n is still running the older Pick Watch code
  if (!calMonth) calMonth = d.date.slice(0, 7);
  renderCalendar(d);
  renderNeglected(d);
  renderStats(d);
}

const watchById = (d, id) =>
  d.rotation.find((w) => w.id === id) || {
    id,
    name: id,
    image: `images/watches/${id}.jpg`,
  };

// { '2026-12-22': [row, row], … }
function groupByDay(history) {
  const days = {};
  for (const h of history) (days[h.date] ||= []).push(h);
  return days;
}

function renderCalendar(d) {
  const days = groupByDay(d.history);
  const [year, month] = calMonth.split("-").map(Number);
  const first = new Date(year, month - 1, 1);
  const daysInMonth = new Date(year, month, 0).getDate();
  const blanks = (first.getDay() + 6) % 7; // weeks start on Monday
  const detail = $("cal-detail");

  $("cal-month").textContent = first.toLocaleDateString("en-MY", {
    month: "long",
    year: "numeric",
  });
  $("cal-next").disabled = calMonth >= d.date.slice(0, 7);
  $("cal-prev").disabled =
    calMonth <= Object.keys(days).concat(d.date).sort()[0].slice(0, 7);

  const cells = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((t) =>
    el("span", "cal-dow", t),
  );
  for (let i = 0; i < blanks; i++) cells.push(el("span"));

  let worn = 0;
  for (let n = 1; n <= daysInMonth; n++) {
    const date = `${calMonth}-${String(n).padStart(2, "0")}`;
    const rows = days[date];
    const cell = el(rows ? "button" : "span", "cal-day");
    if (date === d.date) cell.classList.add("today");

    if (rows) {
      worn++;
      const w = watchById(d, rows[rows.length - 1].id); // changed your mind? the last one counts
      const text = `${fmtDate(date)}: ${rows.map((r) => watchById(d, r.id).name).join(" → ")}`;
      const img = el("img");
      setPhoto(img, w);
      img.alt = "";
      cell.type = "button";
      cell.setAttribute("aria-label", text);
      cell.append(img, el("span", "cal-id", w.id));
      cell.addEventListener("click", () => {
        document.querySelector(".cal-day.picked")?.classList.remove("picked");
        cell.classList.add("picked");
        detail.textContent = text;
      });
    }
    cell.append(el("span", "cal-num", n));
    cells.push(cell);
  }
  $("cal-grid").replaceChildren(...cells);
  detail.textContent = worn
    ? `${worn} ${worn === 1 ? "day" : "days"} logged. Click a day for details.`
    : "Nothing logged this month.";
}

function moveMonth(step) {
  const [y, m] = calMonth.split("-").map(Number);
  const t = new Date(y, m - 1 + step, 1);
  calMonth = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}`;
  renderCalendar(data);
}
$("cal-prev").addEventListener("click", () => moveMonth(-1));
$("cal-next").addEventListener("click", () => moveMonth(1));

// The owned watch you haven't worn for longest. Wishlist watches don't count.
function renderNeglected(d) {
  const wait = (w) => (w.daysSince === null ? Infinity : w.daysSince);
  const w = d.rotation
    .filter((x) => x.status === "Available" && x.id !== d.wornToday?.id)
    .reduce((a, b) => (!a || wait(b) > wait(a) ? b : a), null);
  if (!w) {
    $("neglected").replaceChildren(el("p", "muted", "None, well done!"));
    return;
  }

  const box = el("div", "neglected");
  const img = el("img");
  setPhoto(img, w);
  const text = el("div");
  text.append(
    el("p", "neglected-name", w.name),
    el(
      "p",
      "muted",
      w.daysSince === null ? "Never worn yet" : `Last worn ${ago(w.daysSince)}`,
    ),
  );
  box.append(img, text);
  $("neglected").replaceChildren(box);
}

function renderStats(d) {
  const lastRows = Object.values(groupByDay(d.history)).map(
    (rows) => rows[rows.length - 1],
  ); // one watch per day
  if (!lastRows.length) {
    $("stats").replaceChildren(
      el("li", "muted", "Log a watch to see your stats"),
    );
    return;
  }

  const count = {};
  for (const r of lastRows) count[r.id] = (count[r.id] || 0) + 1;
  const most = Math.max(...Object.values(count));
  const favourites = Object.keys(count).filter((id) => count[id] === most);
  const followed = lastRows.filter((r) => r.pickedByN8n).length;

  $("stats").replaceChildren(
    row(
      "Most worn",
      favourites.length > 1
        ? `${favourites.length}-way tie (${most}×)`
        : `${watchById(d, favourites[0]).name} (${most}×)`,
    ),
    row(
      "Followed the top pick",
      `${Math.round((followed / lastRows.length) * 100)}%`,
    ),
    row("Days logged", lastRows.length),
    row("Different watches worn", Object.keys(count).length),
  );
}

// ---------- "Wear this" ----------
// Sends only the watch ID. n8n sets the date, Worn At time and Picked by n8n,
// so the browser can't fake them.
async function wear(watchId) {
  const watch = data?.choices.find((w) => w.id === watchId);
  if (!watch || saving) return;
  saving = true;
  loadId++; // ignore any refresh that is still running
  setStatus("");
  const saveView = fade(() => renderSaving(watch)).then(() =>
    $("worn-today").scrollIntoView({ block: "nearest" }),
  );

  try {
    const res = await fetch(API.wear, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ watchId }),
    });
    const reply = await res.json().catch(() => null); // n8n explains errors, e.g. "This watch is not available."
    if (!res.ok)
      throw new Error(
        reply?.error || `HTTP ${res.status}. Is "Wear This" published in n8n?`,
      );

    // Saved. Show it now, then refresh the rest of the page quietly.
    data.wornToday = { ...watch, wornAt: reply?.wornAt || null };
    pickerOpen = false;
    await saveView;
    await fade(() => renderWornToday(data));
    setStatus("Saved. Enjoy your watch.");
    saving = false;
    if ((await load()) === false)
      setStatus(
        "Saved, but the rest of the page couldn't update. Please refresh.",
        true,
      );
  } catch (err) {
    await saveView;
    await fade(() => renderWornToday(data)); // back to the suggestions
    setStatus(`Couldn't save: ${err.message}`, true);
    saving = false;
  }
}

startHero();
load();
