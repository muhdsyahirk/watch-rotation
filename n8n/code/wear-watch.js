// ===== Check Request ("Wear this") =====
// Decides whether the clicked watch may be logged, and builds the log row.
// The browser only sends { watchId }. Everything else is decided here.

const TZ = 'Asia/Kuala_Lumpur';
const now = $now.setZone(TZ);

const request = $('Wear Webhook').first().json;
const picks = $("Get Today's Picks").first().json; // same JSON the dashboard uses

// One output shape for every case. The Respond node sends `status` and `reply`.
const answer = (status, reply, row = null) =>
  [{ json: { shouldLog: row !== null, status, reply, row } }];

// ---------- 1. check the request ----------
const type = String(request.headers?.['content-type'] || '').toLowerCase();
if (!type.startsWith('application/json')) {
  return answer(415, { ok: false, error: 'Send JSON.' }); // blocks plain HTML forms on other sites
}

const watchId = request.body?.watchId;
if (typeof watchId !== 'string') {
  return answer(400, { ok: false, error: 'watchId is missing.' });
}

const watch = (picks.choices || []).find(w => w.id === watchId); // allowlist: eligible watches only
if (!watch) {
  return answer(400, { ok: false, error: 'This watch is not available.' });
}

// ---------- 2. same watch clicked twice today? ----------
if (picks.wornToday?.id === watchId) {
  return answer(200, { ok: true, alreadyLogged: true, watchId, name: watch.name, wornAt: picks.wornToday.wornAt });
}

// ---------- 3. build the log row ----------
// Text starting with = + - @ could run as a formula in Google Sheets.
// A leading apostrophe tells Sheets "this is only text".
const safeText = s => (/^\s*[=+\-@]/.test(s) ? `'${s}` : s);

const { rainProb, feels } = picks.weather || {};
const wornAt = now.toISO();

// The keys must match the headers in the `log` tab exactly.
const row = {
  'Date': now.toFormat('yyyy-MM-dd'),
  'Watch ID': watch.id,
  'Picked by n8n (Y/N)': watch.id === picks.topPickId ? 'Y' : 'N',
  'Weather': `Rain ${rainProb ?? '?'}%, feels ${feels ?? '?'}°C`,
  'Event': safeText((picks.events || []).map(e => e.summary).join(', ')),
  'Notes': '',
  'Worn At': wornAt,
};

return answer(200, { ok: true, alreadyLogged: false, watchId, name: watch.name, wornAt }, row);
