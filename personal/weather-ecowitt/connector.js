// Reads one Ecowitt station from Ecowitt's cloud (API v3) once a minute.
// Dashledge adds the API Key to each request; this script never sees it. The Application Key
// comes from the widget's settings and is kept in this plugin's storage on this computer.
const EVERY = 60 * 1000, STEP = 300, DAY = 86400;
const UNITS = 'temp_unitid=1&pressure_unitid=3&wind_speed_unitid=6&rainfall_unitid=12&solar_irradiance_unitid=16';
const base = dashledge.connection?.address || '';
const kept = dashledge.storage.get('keys') || {};
let app = kept.app || '', mac = kept.mac || '', offset = kept.offset || 0;
let station = null, now = null, error = '', state = app ? 'loading' : 'setup';
let samples = dashledge.storage.get('samples') || [], filled = false, busy = false, waitUntil = 0, stopped = false, failures = 0, round = 0;

const none = v => v === null || v === undefined;
const text = v => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 120) : '');
const seconds = () => Math.floor(Date.now() / 1000);

class WeatherError extends Error {
  constructor(message, {stop = false, wait = 0} = {}) { super(message); this.stop = stop; this.wait = wait; }
}

async function ask(path, params = '') {
  let r, body;
  try {
    r = await fetch(`${base}api/v3/device/${path}?application_key=${encodeURIComponent(app)}${params && '&' + params}`, {timeout: 20});
  } catch { throw new WeatherError('Ecowitt did not answer. Check the internet connection.'); }
  if (!r.ok) throw new WeatherError(`Ecowitt answered with error ${r.status}.`);
  try { body = await r.json(); } catch { throw new WeatherError('The answer could not be read. The address should be https://api.ecowitt.net/'); }
  const code = Number(body?.code);
  if (code === 0) return body.data;
  if (code === 40010 || code === 40017) throw new WeatherError('Ecowitt refused the Application Key in this widget’s settings. Copy it again, and check that the two keys are not swapped.', {stop: true});
  if (code === 40011 || code === 40018) throw new WeatherError('Ecowitt refused the API Key in the connection. Copy it again. The Application Key is fine.', {stop: true});
  if (code === 40012 || code === 40019) throw new WeatherError('Ecowitt does not know that MAC address. Check it in this widget’s settings.', {stop: true});
  if (code === -1 || code === 45001) throw new WeatherError('Ecowitt is busy. Trying again shortly.', {wait: 3 * 60 * 1000});
  throw new WeatherError('Ecowitt: ' + (text(body?.msg) || 'error ' + code));
}

// Every reading is kept in °C, m/s, mm, hPa and W/m², whatever unit the reply names.
function number(v, unit = '') {
  if (v === null || v === undefined || v === '' || v === '-') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const u = String(unit).toLowerCase().replace(/\s/g, '');
  if (u.includes('℉') || u.endsWith('f')) return (n - 32) * 5 / 9;
  if (u === 'mph') return n * .44704;
  if (u === 'km/h') return n / 3.6;
  if (u === 'knots' || u === 'kn') return n * .514444;
  if (u === 'inhg') return n * 33.8639;
  if (u === 'mmhg') return n * 1.33322;
  if (u === 'in' || u === 'in/hr' || u === 'in/h') return n * 25.4;
  return n;
}
const read = f => (f && typeof f === 'object' ? number(f.value, f.unit) : null);

// Sensors past the usual set, named the way their owner would.
// Temperature channels, any of which may be the pool: a1 to a8 are the numbered sensors, p1 to p8 the wired probes.
// `bare` lists the numbered ones with no humidity, which is how a floating pool thermometer reads.
function channels(d) {
  const all = {}, bare = [];
  for (let n = 1; n <= 8; n++) {
    const a = d['temp_and_humidity_ch' + n], p = d['temp_ch' + n];
    if (!none(read(a?.temperature))) { all['a' + n] = read(a.temperature); if (none(read(a.humidity))) bare.push('a' + n); }
    if (!none(read(p?.temperature))) all['p' + n] = read(p.temperature);
  }
  return {all, bare};
}
function extras(d) {
  const out = [], add = (label, value, kind, id) => { if (value !== null && out.length < 24) out.push({label, value, kind, ...(id && {id})}); };
  for (const [key, g] of Object.entries(d)) {
    if (!g || typeof g !== 'object') continue;
    const ch = key.match(/ch(\d+)$/)?.[1] || '';
    if (/^temp_and_humidity_ch/.test(key)) { add('Sensor ' + ch, read(g.temperature), 'temp', 'a' + ch); add(`Sensor ${ch} humidity`, read(g.humidity), 'percent', 'a' + ch); }
    else if (/^temp_ch/.test(key)) add('Probe ' + ch, read(g.temperature), 'temp', 'p' + ch);
    else if (/^soil_ch/.test(key)) add('Soil ' + ch, read(g.soilmoisture), 'percent');
    else if (/^leaf_ch/.test(key)) add('Leaf ' + ch, read(g.leaf_wetness), 'percent');
    else if (/^pm25_ch/.test(key)) add('PM2.5 ' + ch, read(g.pm25), 'dust');
    else if (key === 'lightning') { add('Lightning today', read(g.count), 'count'); }
    else if (key === 'indoor_co2') add('Indoor CO2', read(g.co2), 'ppm');
  }
  return out;
}

function parse(d) {
  // The WS90 has a haptic rain sensor, which Ecowitt reports apart from a tipping gauge.
  const rain = d.rainfall_piezo || d.rainfall || {}, o = d.outdoor || {}, w = d.wind || {}, s = d.solar_and_uvi || {};
  const time = Math.max(0, ...[o.temperature, w.wind_speed, d.pressure?.relative, d.indoor?.temperature].map(f => Number(f?.time) || 0));
  return {
    time, temp: read(o.temperature), feels: read(o.feels_like), dew: read(o.dew_point), hum: read(o.humidity),
    inTemp: read(d.indoor?.temperature), inHum: read(d.indoor?.humidity),
    wind: read(w.wind_speed), gust: read(w.wind_gust), dir: read(w.wind_direction),
    rate: read(rain.rain_rate), hour: read(rain['1_hour'] || rain.hourly), rain: read(rain.daily), event: read(rain.event), week: read(rain.weekly), month: read(rain.monthly), year: read(rain.yearly),
    pressure: read(d.pressure?.relative), solar: read(s.solar), uv: read(s.uvi), extras: extras(d), channels: channels(d),
  };
}

// The last day, one row every 5 minutes: [time, temp, humidity, wind, gust, rain today, pressure, sun, UV, indoor temperature, indoor humidity].
const FIELDS = ['temp', 'hum', 'wind', 'gust', 'rain', 'pressure', 'solar', 'uv', 'inTemp', 'inHum'];
const short = v => (v === null || v === undefined ? null : Math.round(v * 100) / 100);
function keep(rows) {
  const bySlot = new Map(samples.map(r => [Math.floor(r[0] / STEP), r]));
  for (const r of rows) if (r.slice(1).some(v => v !== null)) bySlot.set(Math.floor(r[0] / STEP), r);
  const oldest = seconds() - DAY - STEP;
  samples = [...bySlot.values()].filter(r => r[0] > oldest && r[0] < seconds() + STEP).sort((a, b) => a[0] - b[0]).slice(-300);
  dashledge.storage.set('samples', samples);
}

// The same day for each temperature channel: {a1: [[time, value], …]}. Six at most, likeliest pool first.
let probes = dashledge.storage.get('probes') || {}, asked = new Set();
function keepProbes(more) {
  const oldest = seconds() - DAY - STEP;
  for (const [id, list] of Object.entries(more)) {
    const bySlot = new Map([...(probes[id] || []), ...list].map(r => [Math.floor(r[0] / STEP), r]));
    probes[id] = [...bySlot.values()].filter(r => r[0] > oldest && r[0] < seconds() + STEP && !none(r[1])).sort((a, b) => a[0] - b[0]).slice(-300);
  }
  for (const id in probes) if (!probes[id].some(r => r[0] > oldest)) delete probes[id];
  dashledge.storage.set('probes', probes);
}
const likeliest = c => [...new Set([...c.bare, ...Object.keys(c.all).filter(k => k[0] === 'p'), ...Object.keys(c.all)])].slice(0, 6);
const span = () => `mac=${encodeURIComponent(station.mac)}&start_date=${encodeURIComponent(stamp(seconds() - DAY + STEP))}&end_date=${encodeURIComponent(stamp(seconds()))}&cycle_type=5min`;
async function backfillProbes(ids) {
  const want = ids.filter(id => !asked.has(id) && !(probes[id]?.length > 200));
  ids.forEach(id => asked.add(id));
  if (!want.length) return false;
  const group = id => (id[0] === 'a' ? 'temp_and_humidity_ch' : 'temp_ch') + id.slice(1);
  try {
    const d = await ask('history', `${span()}&call_back=${want.map(group).join()}&${UNITS}`);
    if (!d || Array.isArray(d)) return false;
    keepProbes(Object.fromEntries(want.map(id => { const f = d[group(id)]?.temperature; return [id, Object.entries(f?.list || {}).map(([t, v]) => [Number(t), short(number(v, f.unit))])]; })));
    return true;
  } catch (e) { console.warn('No channel history: ' + text(e.message)); return false; }
}

// Fill in the hours before this plugin was running. Without them, the curves just start now.
const stamp = t => new Date((t - offset * 60) * 1000).toISOString().slice(0, 19).replace('T', ' ');
async function backfill(piezo) {
  filled = true;
  if (samples.length && samples[0][0] < seconds() - DAY * .9 && samples.filter(r => !none(r[FIELDS.length])).length > 200) return;
  try {
    const d = await ask('history', `${span()}&call_back=${piezo ? 'rainfall_piezo' : 'rainfall'},outdoor,indoor,wind,pressure,solar_and_uvi&${UNITS}`);
    if (!d || Array.isArray(d)) return;
    const rain = d.rainfall_piezo || d.rainfall, at = {temp: d.outdoor?.temperature, hum: d.outdoor?.humidity, wind: d.wind?.wind_speed, gust: d.wind?.wind_gust, rain: rain?.daily, pressure: d.pressure?.relative, solar: d.solar_and_uvi?.solar, uv: d.solar_and_uvi?.uvi, inTemp: d.indoor?.temperature, inHum: d.indoor?.humidity};
    const rows = new Map();
    FIELDS.forEach((f, i) => { for (const [t, v] of Object.entries(at[f]?.list || {})) {
      if (!rows.has(t)) rows.set(t, [Number(t), ...FIELDS.map(() => null)]);
      rows.get(t)[i + 1] = short(number(v, at[f].unit));
    } });
    keep([...rows.values()].filter(r => r[0] > 0));
  } catch (e) { console.warn('No history: ' + text(e.message)); }
}

async function findStation() {
  const list = (await ask('list', 'limit=50&page=1'))?.list;
  const all = Array.isArray(list) ? list.filter(x => x && x.mac) : [], wanted = mac.toUpperCase();
  const s = wanted ? all.find(x => String(x.mac).toUpperCase() === wanted) : all.find(x => Number(x.type) === 1) || all[0];
  if (!s && !wanted) throw new WeatherError('No station is registered to this ecowitt.net account yet.', {wait: 10 * 60 * 1000});
  const place = n => (n === null || n === undefined || n === '' || !Number.isFinite(Number(n)) ? null : Number(n));
  station = {mac: s ? String(s.mac) : wanted, name: text(s?.name) || 'Weather station', lat: place(s?.latitude), lon: place(s?.longitude)};
  if (!station.lat && !station.lon) station.lat = station.lon = null;
}

function emit() {
  dashledge.emit({state, error, station: station && {name: station.name, lat: station.lat, lon: station.lon}, now, samples, probes, fields: FIELDS});
}

async function poll() {
  if (busy || stopped || !app || Date.now() < waitUntil) return;
  busy = true;
  const mine = round;
  try {
    if (!station) await findStation();
    const d = await ask('real_time', `mac=${encodeURIComponent(station.mac)}&call_back=all&${UNITS}`);
    if (mine !== round) return;
    // An empty list is Ecowitt's way of saying the station has stopped reporting.
    if (!d || Array.isArray(d) || !Object.keys(d).length) throw new WeatherError('Your station is not reporting to Ecowitt. Check its power and Wi-Fi.');
    now = parse(d);
    state = 'ok'; error = ''; failures = 0;
    if (now.time) keep([[now.time, ...FIELDS.map(f => short(now[f]))]]);
    const ids = likeliest(now.channels);
    if (now.time) keepProbes(Object.fromEntries(ids.map(id => [id, [[now.time, short(now.channels.all[id])]]])));
    emit();
    if (!filled) { await backfill(!!d.rainfall_piezo); if (mine === round) emit(); }
    if (mine === round && await backfillProbes(ids) && mine === round) emit();
  } catch (e) {
    if (mine !== round) return;
    failures++;
    state = 'error'; error = text(e.message) || 'Something went wrong.'; stopped = !!e.stop;
    waitUntil = Date.now() + (e.wait || Math.min(10 * 60 * 1000, 30000 * failures));
    emit();
  } finally { busy = false; if (mine !== round) poll(); }
}

dashledge.onCommand('setup', args => {
  const next = {app: text(args?.app), mac: text(args?.mac).replace(/-/g, ':'), offset: Number(args?.offset) || 0};
  if (!next.app) return {ok: false};   // another placement may hold the key
  if (next.app === app && next.mac === mac) { offset = next.offset; return {ok: true}; }
  if (next.mac !== mac) { samples = []; probes = {}; }
  asked = new Set();
  ({app, mac, offset} = next);
  dashledge.storage.set('keys', next);
  station = null; now = null; error = ''; state = 'loading'; stopped = false; waitUntil = 0; failures = 0; filled = false; round++;
  emit(); poll();
  return {ok: true};
});
dashledge.onCommand('refresh', () => { stopped = false; waitUntil = 0; poll(); return {ok: true}; });

emit();
poll();
setInterval(poll, EVERY);
