// ===== Watch Rotation: iPhone widget (Scriptable) =====
// Reads the same JSON as the dashboard and shows today's watch.
// READ-ONLY: this script never logs a watch. The dashboard does that.
//
// Tapping the widget (set "When Interacting" to "Run Script") opens the
// dashboard inside Scriptable. Closing it updates the widget.
//
// At home:  gets the live pick and saves a copy on the phone.
// Outside:  shows the saved copy, clearly marked with its time or date.

// ---------- settings ----------
// Your laptop's address on the home Wi-Fi: the same one you open in Safari.
const BASE_URL = "http://YOUR-LAPTOP-IP:8088";

const TIMEOUT_SECONDS = 8; // stop waiting if the laptop doesn't answer
const REFRESH_MINUTES = 30; // the earliest iOS may refresh; it decides the real time
const PHOTO_PX = 430; // photos are shrunk to this size, because widgets get little memory
const REFRESH_PHOTOS = false; // changed a photo? Set to true, run once, then set back to false

// Same colours as the dashboard: [light mode, dark mode]
const color = (light, dark) => Color.dynamic(new Color(light), new Color(dark));
const COLORS = {
  bg: color("#f7f3ea", "#1a1712"),
  ink: color("#221e18", "#f3ecdd"),
  muted: color("#7d7568", "#a59b8a"),
  gold: color("#b0905a", "#c9a96e"),
};
const serif = (size) => new Font("Baskerville", size); // already on every iPhone

// Bigger iPhones have bigger widgets, so the photo grows with the screen.
const screen = Device.screenSize();
const screenHeight = Math.max(screen.width, screen.height);
const bySize = (large, medium, small) =>
  screenHeight >= 890 ? large : screenHeight >= 840 ? medium : small;

// ---------- files saved on the phone ----------
const fm = FileManager.local();
const folder = fm.joinPath(fm.documentsDirectory(), "watch-rotation");
if (!fm.fileExists(folder)) fm.createDirectory(folder, true);
const pickFile = fm.joinPath(folder, "pick.json");
// Keep only safe characters, because the ID becomes part of a file name.
const photoFile = (id) =>
  fm.joinPath(folder, `${String(id).replace(/[^\w-]/g, "")}-${PHOTO_PX}.jpg`);

// ---------- dates ----------
const two = (n) => String(n).padStart(2, "0");
const dayOf = (d) =>
  `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const timeOf = (d) => `${two(d.getHours())}:${two(d.getMinutes())}`;
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const shortDate = (ymd) => {
  const [, month, day] = ymd.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]}`;
};

// ---------- 1. get the data ----------
async function fetchData() {
  const req = new Request(`${BASE_URL}/webhook/watch`);
  req.timeoutInterval = TIMEOUT_SECONDS;
  const text = await req.loadString();

  const status = req.response.statusCode;
  if (status !== 200) {
    const error = new Error(`n8n error ${status}`);
    error.fromServer = true; // the laptop answered, but something is wrong there
    throw error;
  }

  // On another Wi-Fi, this address could belong to a different device.
  const data = JSON.parse(text);
  if (!data?.date || !Array.isArray(data.top)) throw new Error("Not my JSON");
  return data;
}

// Keep only what the widget shows. Calendar events are never saved on the phone.
function toPick(data) {
  const worn = Boolean(data.wornToday);
  const watch = data.wornToday || data.top[0];
  if (!watch) return null; // nothing is suitable today (e.g. a swim day)
  return {
    date: data.date,
    savedAt: new Date().toISOString(),
    worn,
    id: watch.id,
    title: watch.nickname || watch.reference || watch.name,
    brand: watch.brand || "",
    match: worn ? null : watch.match,
    reason: worn ? "" : watch.pros?.[0] || "",
    rain: data.weather?.rainProb ?? null,
    feels: data.weather?.feels ?? null,
  };
}

function readSavedPick() {
  try {
    return JSON.parse(fm.readString(pickFile));
  } catch {
    return null; // no saved pick yet, or the file is damaged
  }
}

// Always gives back { pick, live, error }, so the widget never crashes when offline.
async function getPick() {
  try {
    const data = await fetchData();
    // Full-size photos could crash a widget, so only the app downloads them.
    if (config.runsInApp) await savePhotos(data);
    const pick = toPick(data);
    if (pick) fm.writeString(pickFile, JSON.stringify(pick));
    return { pick, live: true, error: null };
  } catch (error) {
    console.warn(`Using the saved pick: ${error.message}`);
    return { pick: readSavedPick(), live: false, error };
  }
}

// ---------- 2. photos ----------
async function savePhotos(data) {
  const ids = new Set((data.choices || []).map((w) => w.id));
  if (data.wornToday) ids.add(data.wornToday.id);
  for (const id of ids) {
    if (!REFRESH_PHOTOS && fm.fileExists(photoFile(id))) continue; // already saved
    const photo = await downloadPhoto(id);
    if (photo) fm.writeImage(photoFile(id), cropSquare(photo));
    console.log(`${id}: ${photo ? "photo saved" : "no photo"}`);
  }
}

// Tries .jpg, then .png, like the dashboard does.
async function downloadPhoto(id) {
  for (const ext of ["jpg", "png"]) {
    try {
      const url = `${BASE_URL}/images/watches/${encodeURIComponent(id)}.${ext}`;
      const req = new Request(`${url}?v=${Date.now()}`); // new address every time = no old cached photo
      req.timeoutInterval = TIMEOUT_SECONDS;
      const image = await req.loadImage();
      if (req.response.statusCode === 200) return image;
    } catch {
      // not found: try the next file type
    }
  }
  return null;
}

// Shrinks the photo and keeps its centre, like CSS object-fit: cover.
function cropSquare(image) {
  const { width, height } = image.size;
  const scale = PHOTO_PX / Math.min(width, height);
  const w = width * scale;
  const h = height * scale;
  const ctx = new DrawContext();
  ctx.size = new Size(PHOTO_PX, PHOTO_PX);
  ctx.respectScreenScale = false;
  ctx.opaque = true;
  ctx.setFillColor(Color.white()); // behind transparent PNGs
  ctx.fillRect(new Rect(0, 0, PHOTO_PX, PHOTO_PX));
  ctx.drawImageInRect(
    image,
    new Rect((PHOTO_PX - w) / 2, (PHOTO_PX - h) / 2, w, h),
  );
  return ctx.getImage();
}

// ---------- 3. words ----------
function labelFor({ pick, live }) {
  // An old pick must never look like today's pick.
  if (!live && pick.date !== dayOf(new Date())) {
    return `${pick.worn ? "Worn" : "Pick for"} ${shortDate(pick.date)}`;
  }
  return pick.worn ? "Wearing today" : "Today's pick";
}

function footerFor({ pick, live, error }) {
  if (error?.fromServer) return error.message;
  if (!live) {
    const saved = new Date(pick.savedAt);
    const isToday = dayOf(saved) === dayOf(new Date());
    return `Saved ${isToday ? timeOf(saved) : shortDate(dayOf(saved))}`;
  }
  const parts = [];
  if (pick.rain !== null) parts.push(`Rain ${pick.rain}%`);
  if (pick.feels !== null) parts.push(`Feels ${Math.round(pick.feels)}°`);
  return parts.join(" · ");
}

function emptyMessage({ live, error }) {
  if (live) return "No suitable watch today";
  if (error?.fromServer) return error.message;
  return "No saved pick yet. Connect to your home Wi-Fi first.";
}

// ---------- 4. draw ----------
function addText(parent, text, font, textColor, lines = 1) {
  const t = parent.addText(text);
  t.font = font;
  if (textColor) t.textColor = textColor;
  t.lineLimit = lines;
  t.minimumScaleFactor = 0.7; // shrink a long name before cutting it
  return t;
}

function addPhoto(parent, id, size) {
  const file = photoFile(id);
  if (!fm.fileExists(file)) return;
  const img = parent.addImage(fm.readImage(file));
  img.imageSize = new Size(size, size);
  img.cornerRadius = 6;
}

function drawSmall(widget, result) {
  const { pick } = result;
  widget.setPadding(12, 14, 12, 14);
  const top = widget.addStack();
  addPhoto(top, pick.id, bySize(66, 58, 50));
  top.addSpacer();
  if (pick.match !== null) {
    addText(top, `${pick.match}%`, serif(22), COLORS.gold);
  }
  widget.addSpacer();
  const label = labelFor(result).toUpperCase();
  addText(widget, label, Font.mediumSystemFont(10), COLORS.gold);
  addText(widget, pick.title, serif(20), COLORS.ink);
  addText(widget, footerFor(result), Font.systemFont(11), COLORS.muted);
}

function drawMedium(widget, result) {
  const { pick } = result;
  widget.setPadding(14, 14, 14, 14);
  const row = widget.addStack();
  row.centerAlignContent();
  addPhoto(row, pick.id, bySize(142, 130, 116));
  row.addSpacer(14);
  const column = row.addStack();
  column.layoutVertically();
  const label = labelFor(result).toUpperCase();
  addText(column, label, Font.mediumSystemFont(11), COLORS.gold);
  column.addSpacer(2);
  addText(column, pick.title, serif(24), COLORS.ink, 2);
  if (pick.brand) {
    addText(column, pick.brand, Font.systemFont(14), COLORS.muted);
  }
  column.addSpacer(6);
  if (pick.match !== null) {
    addText(column, `${pick.match}% match`, Font.mediumSystemFont(14), COLORS.ink);
  }
  if (pick.reason) {
    addText(column, pick.reason, Font.systemFont(13), COLORS.ink);
  }
  addText(column, footerFor(result), Font.systemFont(12), COLORS.muted);
  row.addSpacer();
}

// Lock screen: iOS chooses the colours, so only text is used.
function drawLockScreen(widget, result) {
  const { pick } = result;
  addText(widget, labelFor(result), Font.systemFont(11));
  addText(widget, pick.title, Font.semiboldSystemFont(15));
  const last = pick.match !== null ? `${pick.match}% match` : pick.brand;
  if (last) addText(widget, last, Font.systemFont(11));
}

function createWidget(result, family) {
  const widget = new ListWidget();
  const isLockScreen = family.startsWith("accessory");
  if (!isLockScreen) widget.backgroundColor = COLORS.bg;
  // No widget.url here: it would override "Run Script" and jump to Safari.
  widget.refreshAfterDate = new Date(Date.now() + REFRESH_MINUTES * 60 * 1000);

  if (!result.pick) {
    const textColor = isLockScreen ? null : COLORS.muted;
    addText(widget, emptyMessage(result), Font.systemFont(12), textColor, 4);
  } else if (family === "accessoryInline") {
    addText(widget, `${labelFor(result)}: ${result.pick.title}`, Font.systemFont(12));
  } else if (isLockScreen) {
    drawLockScreen(widget, result);
  } else if (family === "small") {
    drawSmall(widget, result);
  } else {
    drawMedium(widget, result);
  }
  return widget;
}

// ---------- 5. dashboard (only inside the app) ----------
async function laptopAnswers() {
  try {
    const req = new Request(BASE_URL);
    req.timeoutInterval = TIMEOUT_SECONDS;
    await req.loadString();
    return req.response.statusCode === 200;
  } catch {
    return false; // away from home, or the laptop is off
  }
}

// ---------- run ----------
if (config.runsInApp && (await laptopAnswers())) {
  await Safari.openInApp(BASE_URL, false); // waits here until you close the page
}

// This runs after the dashboard closes, so a watch you just logged is included.
const result = await getPick();
const widget = createWidget(result, config.widgetFamily || "medium");
Script.setWidget(widget);
if (config.runsInApp) await widget.presentMedium(); // shows the updated widget
Script.complete();
