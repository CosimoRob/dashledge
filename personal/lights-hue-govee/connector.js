// Philips Hue (local bridge, v1 API over HTTP) and Govee (cloud Platform API) in one list,
// plus a Nest thermostat through the Nest helper on this computer.
// Behavior adapted from LumoBar's HueClient and GoveeLightProvider (MIT, see LICENSE).
//
// Hue v1 carries the app key in the URL, so Dashledge's saved credential can't be used for
// it. The key comes from pairing and lives in this plugin's storage on this computer.
// Govee's key is saved in Dashledge, which adds it to requests. This file never sees it.

const HUE_POLL = 5000;
const GOVEE_LIST = 10 * 60 * 1000;
const GOVEE_MIN_POLL = 60 * 1000;   // per light
const GOVEE_SPACING = 15 * 1000;    // between any two state reads, to stay well under daily quotas
const HOLD = 8000;                  // a fresh command wins over older readings this long
const PAIR_FOR = 30 * 1000;

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(n))));
const text = v => (typeof v === 'string' ? v.slice(0, 120) : '');
const later = ms => new Promise(r => setTimeout(r, ms));
const known = v => typeof v === 'number' && Number.isFinite(v);

// Two connections to the same place would only repeat each other's lights and messages.
const once = new Set();
const sources = (dashledge.connections || []).filter(c => {
  const id = `${c.type} ${c.address}`;
  return !once.has(id) && once.add(id);
}).map((c, i) => ({
  i, base: c.address, kind: c.type === 'govee' || c.type === 'nest' ? c.type : 'hue', climate: null, hold: 0, scenes: [], shades: new Map(), active: {}, name: text(c.name),
  state: 'loading', error: '', lights: new Map(), rooms: [], tail: Promise.resolve(),
  polling: false, backoff: 0, failures: 0, listAt: 0, turn: 0, pairing: false, stop: false,
}));

function emit() {
  const rooms = [];
  for (const s of sources) {
    const lights = [...s.lights.values()].map(l => ({id: `${s.i}:${l.key}`, name: l.name, on: l.on, online: l.online, bri: l.bri, color: l.color, k: l.k, loop: !!l.loop, can: l.can}));
    const byKey = new Map(lights.map(l => [l.id.slice(l.id.indexOf(':') + 1), l]));
    const placed = new Set();
    for (const r of s.rooms) {
      const items = r.lights.map(k => byKey.get(k)).filter(Boolean);
      if (!r.zone) items.forEach(l => placed.add(l.id));
      if (items.length) rooms.push({id: `${s.i}:${r.key}`, name: r.name, kind: s.kind, zone: !!r.zone, lights: items});
    }
    const rest = lights.filter(l => !placed.has(l.id));
    if (rest.length) rooms.push({id: `${s.i}:*`, name: s.kind === 'govee' ? 'Govee' : 'Other Hue', kind: s.kind, lights: rest});
  }
  dashledge.emit({
    sources: sources.map(s => ({i: s.i, kind: s.kind, name: s.name, host: s.base.replace(/^https?:\/\/|\/$/g, ''), state: s.state, error: s.error})),
    climates: sources.filter(s => s.climate).map(s => ({i: s.i, ...s.climate, online: s.climate.online && s.state === 'ok'})),
    rooms,
    scenes: sources.flatMap(s => s.scenes.map(x => ({id: `${s.i}:${x.key}`, name: x.name, room: `${s.i}:${x.group}`, colors: s.shades.get(x.key)?.colors || [], active: s.active[x.group] === x.key}))),
  });
}

// One request at a time per connection, commands and polls alike.
function queued(s, job) {
  const run = s.tail.then(job, job);
  s.tail = run.catch(() => {});
  return run;
}

class LightError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

async function call(s, method, path, body) {
  let r;
  try {
    r = await fetch(s.base + path, {method, headers: {'Content-Type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body), timeout: 10});
  } catch {
    throw new LightError('offline', {hue: 'The Hue Bridge did not answer. Check its address.', govee: 'Govee did not answer. Check the internet connection.', nest: 'The Nest helper is not running on this Mac. Run install.sh again.'}[s.kind]);
  }
  if (s.kind === 'nest' && !r.ok) {
    const reply = await r.json().catch(() => null);
    if (r.status === 401) throw new LightError('auth', 'The Nest helper refused the key. Check it in the connection.');
    throw new LightError('device', text(reply?.error) || 'The Nest helper had a problem.');
  }
  if (r.status === 429) throw new LightError('limit', 'Govee is limiting requests. Trying again in 5 minutes.');
  if (r.status === 401 || r.status === 403) throw new LightError('auth', s.kind === 'govee' ? 'Govee refused the API key. Check it in the connection.' : 'The Hue Bridge refused this request.');
  if (!r.ok) throw new LightError('http', `${s.kind === 'hue' ? 'The Hue Bridge' : 'Govee'} answered with error ${r.status}.`);
  try { return await r.json(); } catch { throw new LightError('http', 'The answer could not be read. Check the address.'); }
}

function failed(s, e) {
  s.failures++;
  s.state = e.kind === 'pair' ? 'pair' : 'error';
  s.error = e.kind === 'pair' ? '' : text(e.message) || 'Something went wrong.';
  s.backoff = Date.now() + (e.kind === 'limit' ? 5 * 60 * 1000 : Math.min(60000, 5000 * s.failures));
  s.stop = e.kind === 'pair' || e.kind === 'auth';   // until Pair or Retry
}

function worked(s) { s.state = 'ok'; s.error = ''; s.failures = 0; s.backoff = 0; s.stop = false; }

// ---- Hue ----

const keys = () => { const k = dashledge.storage.get('hueKeys'); return k && typeof k === 'object' ? k : {}; };
const hueKey = s => keys()[s.base] || '';

// Hue v1 reports errors as HTTP 200 with a list.
function hueCheck(reply) {
  if (!Array.isArray(reply)) return reply;
  const error = reply.find(x => x && x.error)?.error;
  if (!error) return reply;
  if (error.type === 1) throw new LightError('pair', 'Pair with the Hue Bridge again.');
  if (error.type === 101) throw new LightError('button', 'Press the button on the Bridge.');
  throw new LightError('device', 'Hue: ' + text(error.description));
}
const hue = async (s, method, path, body) => {
  const key = hueKey(s);
  if (!key) throw new LightError('pair', 'Pair with the Hue Bridge first.');
  try {
    return hueCheck(await call(s, method, `api/${encodeURIComponent(key)}/${path}`, body));
  } catch (e) {
    // A key the Bridge no longer knows is no use to any connection.
    if (e.kind === 'pair') { const all = keys(); delete all[s.base]; dashledge.storage.set('hueKeys', all); }
    throw e;
  }
};

function hueLight(key, d, old) {
  const st = d.state || {}, ctl = d.capabilities?.control || {};
  const l = old || {key, hold: 0};
  l.name = text(d.name) || 'Light ' + key;
  l.online = st.reachable !== false;
  l.can = {bri: known(st.bri), color: known(st.hue) && known(st.sat), loop: typeof st.effect === 'string', blink: typeof st.alert === 'string',
    k: known(st.ct) ? [Math.ceil(1e6 / (ctl.ct?.max || 500) / 100) * 100, Math.floor(1e6 / (ctl.ct?.min || 153) / 100) * 100] : null};
  if (Date.now() < l.hold) return l;
  l.on = !!st.on;
  l.loop = st.effect === 'colorloop';
  l.bri = known(st.bri) ? clamp(st.bri / 254 * 100, 1, 100) : null;
  const white = st.colormode === 'ct';
  l.color = l.can.color && !white ? {h: clamp(st.hue / 65535 * 360, 0, 360), s: clamp(st.sat / 254 * 100, 0, 100)} : null;
  l.k = l.can.k && (white || !l.can.color) && st.ct ? clamp(1e6 / st.ct, 1500, 9000) : null;
  return l;
}

async function pollHue(s) {
  const lights = await hue(s, 'GET', 'lights');
  if (Date.now() - s.listAt > 60000) {
    const groups = await hue(s, 'GET', 'groups');
    s.rooms = Object.entries(groups || {}).filter(([, g]) => g?.type === 'Room' || g?.type === 'Zone')
      .map(([key, g]) => ({key, zone: g.type === 'Zone', name: text(g.name) || 'Room', lights: (g.lights || []).map(String)}))
      .sort((a, b) => a.zone - b.zone || a.name.localeCompare(b.name));
    await listScenes(s);
    s.listAt = Date.now();
  }
  const next = new Map();
  for (const [key, d] of Object.entries(lights || {})) next.set(key, hueLight(key, d || {}, s.lights.get(key)));
  s.lights = next;
  await shadeScenes(s);
}

async function listScenes(s) {
  const scenes = await hue(s, 'GET', 'scenes');
  const rooms = new Set(s.rooms.map(r => r.key));
  s.scenes = Object.entries(scenes || {})
    // `recycle` marks the ones apps make for themselves and the Bridge may delete.
    .filter(([, x]) => x && x.type === 'GroupScene' && x.recycle !== true && rooms.has(String(x.group)))
    .map(([key, x]) => ({key, name: text(x.name) || 'Scene', group: String(x.group), stamp: text(x.lastupdated)}))
    .sort((a, b) => a.name.localeCompare(b.name));
  const live = new Set(s.scenes.map(x => x.key));
  for (const key of s.shades.keys()) if (!live.has(key)) s.shades.delete(key);
}

// A scene's colors come only with its details, one request each: a few per poll.
async function shadeScenes(s) {
  const due = s.scenes.filter(x => s.shades.get(x.key)?.stamp !== x.stamp).slice(0, 6);
  for (const x of due) {
    let colors = [];
    try {
      const d = await hue(s, 'GET', `scenes/${encodeURIComponent(x.key)}`);
      colors = [...new Set(Object.values(d?.lightstates || {}).filter(l => l && l.on !== false).map(shade).filter(Boolean))].slice(0, 6);
    } catch (e) { if (e.kind !== 'device' && e.kind !== 'http') throw e; }
    s.shades.set(x.key, {stamp: x.stamp, colors});
  }
}

const hex = rgb => '#' + rgb.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
function shade(st) {
  if (known(st.ct)) return st.ct > 400 ? '#ffb765' : st.ct > 320 ? '#ffd09a' : st.ct > 230 ? '#ffe9d2' : st.ct > 180 ? '#f4f3ff' : '#dfe8ff';
  if (known(st.hue) && known(st.sat)) return hex([5, 3, 1].map(n => { const k = (n + st.hue / 65535 * 6) % 6; return 1 - st.sat / 254 * Math.max(0, Math.min(k, 4 - k, 1)); }));
  const [x, y] = Array.isArray(st.xy) ? st.xy : [];
  if (!known(x) || !known(y) || y <= 0) return null;
  const X = x / y, Z = (1 - x - y) / y;
  const rgb = [X * 1.656492 - .354851 - Z * .255038, -X * .707196 + 1.655397 + Z * .036152, X * .051713 - .121364 + Z * 1.01153].map(v => Math.max(0, v));
  const top = Math.max(...rgb) || 1;
  return hex(rgb.map(v => { v /= top; return v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055; }));
}

function hueBody(c) {
  const body = {};
  if (c.on !== undefined) body.on = c.on;
  if (c.bri !== undefined) { body.on = true; body.bri = clamp(c.bri / 100 * 254, 1, 254); }
  if (c.color) { body.on = true; body.hue = clamp(c.color.h / 360 * 65535, 0, 65535); body.sat = clamp(c.color.s / 100 * 254, 0, 254); }
  if (c.k !== undefined) { body.on = true; body.ct = clamp(1e6 / c.k, 153, 500); }
  if (c.loop !== undefined) { if (c.loop) body.on = true; body.effect = c.loop ? 'colorloop' : 'none'; }
  if (c.blink) body.alert = 'select';
  return body;
}
const setHue = (s, l, c) => hue(s, 'PUT', `lights/${encodeURIComponent(l.key)}/state`, hueBody(c));

async function pair(s) {
  if (s.pairing) return;
  s.pairing = true; s.state = 'pairing'; s.error = ''; emit();
  const end = Date.now() + PAIR_FOR;
  let message = 'The Bridge button was not pressed in time. Tap Pair to try again.';
  while (Date.now() < end) {
    try {
      const reply = hueCheck(await queued(s, () => call(s, 'POST', 'api', {devicetype: 'dashledge_lights#computer'})));
      const key = Array.isArray(reply) && reply.find(x => x?.success?.username)?.success.username;
      if (typeof key !== 'string') throw new LightError('http', 'The Bridge gave an unexpected answer.');
      dashledge.storage.set('hueKeys', {...keys(), [s.base]: key});
      s.pairing = false; s.state = 'loading'; s.listAt = 0; s.stop = false; s.backoff = 0;
      emit();
      await poll(s);
      return;
    } catch (e) {
      if (e.kind !== 'button') { message = text(e.message) || 'Pairing failed.'; break; }
    }
    await later(1500);
  }
  s.pairing = false; s.state = 'pair'; s.error = message; s.stop = true; emit();
}

// ---- Govee ----

const T = 'devices.capabilities.';
let seq = 0;
const requestId = () => `dashledge-${Date.now()}-${++seq}`;
async function govee(s, method, path, payload) {
  const r = await call(s, method, 'router/api/v1/' + path, payload && {requestId: requestId(), payload});
  if (r?.code !== undefined && r.code !== 200) {
    if (r.code === 429) throw new LightError('limit', 'Govee is limiting requests. Trying again in 5 minutes.');
    if (r.code === 401) throw new LightError('auth', 'Govee refused the API key. Check it in the connection.');
    throw new LightError('device', 'Govee: ' + (text(r.message || r.msg) || 'error ' + r.code));
  }
  return r;
}

async function listGovee(s) {
  const {data} = await govee(s, 'GET', 'user/devices');
  if (!Array.isArray(data)) throw new LightError('http', 'Govee gave an unexpected answer. Check the address.');
  const next = new Map();
  for (const d of data) {
    const caps = Array.isArray(d.capabilities) ? d.capabilities : [];
    const cap = name => caps.find(c => c?.instance === name);
    if (!cap('powerSwitch') || (d.type ? d.type !== 'devices.types.light' : !cap('colorRgb'))) continue;
    const key = String(d.device), range = cap('colorTemperatureK')?.parameters?.range;
    const l = s.lights.get(key) || {key, on: false, online: true, bri: null, color: null, k: null, hold: 0, readAt: 0};
    l.sku = d.sku;
    l.name = text(d.deviceName) || text(d.sku) || 'Govee light';
    l.can = {bri: !!cap('brightness'), color: !!cap('colorRgb'), k: range ? [Number(range.min) || 2000, Number(range.max) || 9000] : null};
    next.set(key, l);
  }
  s.lights = next;
  s.listAt = Date.now();
}

async function readGovee(s, l) {
  l.readAt = Date.now();
  const r = await govee(s, 'POST', 'device/state', {sku: l.sku, device: l.key});
  if (Date.now() < l.hold) return;
  for (const c of r?.payload?.capabilities || []) {
    const v = c?.state?.value;
    if (c.instance === 'online') l.online = v !== false;
    if (c.instance === 'powerSwitch' && known(v)) l.on = v === 1;
    if (c.instance === 'brightness' && known(v)) l.bri = clamp(v, 1, 100);
    if (c.instance === 'colorRgb' && known(v)) l.color = v > 0 ? toHue(v) : null;
    if (c.instance === 'colorTemperatureK' && known(v)) l.k = v > 0 ? v : null;
  }
  if (l.k) l.color = null;
}

async function pollGovee(s) {
  const first = !s.listAt;
  if (Date.now() - s.listAt > GOVEE_LIST) await listGovee(s);
  const all = [...s.lights.values()];
  if (first) { s.state = 'ok'; emit(); }
  const wait = Math.max(GOVEE_MIN_POLL, all.length * GOVEE_SPACING);
  const due = all.filter(l => !l.readAt || Date.now() - l.readAt >= wait).sort((a, b) => a.readAt - b.readAt);
  // Every light once at the start, then one per turn.
  const reading = due.filter(l => !l.readAt);
  if (!reading.length && due.length && Date.now() - s.turn >= GOVEE_SPACING) reading.push(due[0]);
  for (const l of reading) {
    s.turn = Date.now();
    // One light Govee can't read says nothing about the others.
    try { await readGovee(s, l); } catch (e) { if (e.kind !== 'device' && e.kind !== 'http') throw e; }
  }
}

async function setGovee(s, l, c) {
  const send = (type, instance, value) => govee(s, 'POST', 'device/control', {sku: l.sku, device: l.key, capability: {type: T + type, instance, value}});
  if (c.on !== undefined) await send('on_off', 'powerSwitch', c.on ? 1 : 0);
  if (c.bri !== undefined) await send('range', 'brightness', clamp(c.bri, 1, 100));
  if (c.color) await send('color_setting', 'colorRgb', toRgb(c.color));
  if (c.k !== undefined) await send('color_setting', 'colorTemperatureK', clamp(c.k, l.can.k[0], l.can.k[1]));
}

// Fetched only when someone opens a light's scenes, and kept.
async function goveeScenes(s, l) {
  if (l.scenes) return l.scenes;
  const found = [];
  for (const path of ['device/scenes', 'device/diy-scenes']) {
    let r;
    try { r = await queued(s, () => govee(s, 'POST', path, {sku: l.sku, device: l.key})); }
    catch (e) { if (e.kind === 'device' || e.kind === 'http') continue; throw e; }
    for (const c of r?.payload?.capabilities || []) {
      for (const o of Array.isArray(c?.parameters?.options) ? c.parameters.options : []) {
        if (o?.name && o.value !== undefined && found.length < 300) found.push({name: text(o.name), mine: path.includes('diy'), send: {type: c.type, instance: c.instance, value: o.value}});
      }
    }
  }
  return (l.scenes = found);
}

function toRgb({h, s}) {
  const f = n => { const k = (n + h / 60) % 6; return Math.round(255 * (1 - s / 100 * Math.max(0, Math.min(k, 4 - k, 1)))); };
  return (f(5) << 16) | (f(3) << 8) | f(1);
}
function toHue(rgb) {
  const r = rgb >> 16 & 255, g = rgb >> 8 & 255, b = rgb & 255;
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return {h: Math.round(h * 60) % 360, s: max ? Math.round(d / max * 100) : 0};
}

// ---- Nest ----

function tidy(s, r) {
  if (!r || typeof r !== 'object' || typeof r.paired !== 'boolean') throw new LightError('http', 'The Nest helper gave an unexpected answer. Check the address.');
  if (!r.paired) { s.climate = null; throw new LightError('device', 'No thermostat is paired yet. Run install.sh again.'); }
  const n = v => (known(v) ? v : null);
  const range = (v, d) => (Array.isArray(v) && known(v[0]) && known(v[1]) ? [v[0], v[1]] : d);
  s.climate = {name: text(r.name) || 'Thermostat', online: r.online === true, temp: n(r.temp), mode: text(r.mode), running: text(r.running) || null,
    modes: (Array.isArray(r.modes) ? r.modes : []).filter(m => ['heat', 'cool', 'auto', 'off'].includes(m)),
    heat: n(r.heat), cool: n(r.cool), limits: {heat: range(r.limits?.heat, [10, 32]), cool: range(r.limits?.cool, [10, 32])}};
}

async function pollNest(s) {
  const r = await call(s, 'GET', 'v1/thermostat');
  if (Date.now() >= s.hold) tidy(s, r);
}

dashledge.onCommand('climate', async args => {
  const s = sources[Number(args?.i)];
  if (s?.kind !== 'nest') throw new Error('That thermostat is gone.');
  const body = {};
  if (['heat', 'cool', 'auto', 'off'].includes(args.mode)) body.mode = args.mode;
  if (known(args.heat)) body.heat = args.heat;
  if (known(args.cool)) body.cool = args.cool;
  try {
    await queued(s, async () => { tidy(s, await call(s, 'POST', 'v1/thermostat', body)); s.hold = Date.now() + 3000; });
  } catch (e) { emit(); throw new Error(text(e.message) || 'The thermostat did not accept that.'); }
  emit();
  return {ok: true};
});

// ---- All ----

async function poll(s) {
  if (s.polling || s.pairing) return;
  s.polling = true;
  try {
    await queued(s, () => ({hue: pollHue, govee: pollGovee, nest: pollNest}[s.kind](s)));
    worked(s);
  } catch (e) { failed(s, e); }
  s.polling = false;
  emit();
}

function find(id) {
  const [i, ...rest] = String(id).split(':');
  return {s: sources[Number(i)], key: rest.join(':')};
}

function clean(args, can) {
  const c = {};
  if (typeof args.on === 'boolean') c.on = args.on;
  if (known(args.bri) && can.bri) c.bri = clamp(args.bri, 1, 100);
  if (args.color && known(args.color.h) && known(args.color.s) && can.color) c.color = {h: clamp(args.color.h, 0, 360), s: clamp(args.color.s, 0, 100)};
  if (known(args.k) && can.k) c.k = clamp(args.k, can.k[0], can.k[1]);
  if (typeof args.loop === 'boolean' && can.loop) c.loop = args.loop;
  if (args.blink === true && can.blink) c.blink = true;
  return c;
}

function apply(l, c) {
  if (Object.keys(c).every(k => k === 'blink')) return;
  l.hold = Date.now() + HOLD;
  if (c.on !== undefined) l.on = c.on; else if (c.loop !== false) l.on = true;
  if (c.loop !== undefined) l.loop = c.loop;
  else if (c.color || c.k !== undefined) l.loop = false;
  if (c.bri !== undefined) l.bri = c.bri;
  if (c.color) { l.color = c.color; l.k = null; }
  if (c.k !== undefined) { l.k = c.k; l.color = null; }
}

async function change(s, l, args) {
  const c = clean(args, l.can);
  if (!Object.keys(c).length) return;
  try {
    await queued(s, () => (s.kind === 'hue' ? setHue(s, l, c) : setGovee(s, l, c)));
    apply(l, c);
    if (!c.blink) for (const r of s.rooms) if (r.lights.includes(l.key)) delete s.active[r.key];
  } catch (e) {
    if (e.kind === 'pair' || e.kind === 'auth' || e.kind === 'limit') failed(s, e);
    emit();
    throw new Error(text(e.message) || 'That did not work.');
  }
}

dashledge.onCommand('set', async args => {
  const {s, key} = find(args?.id), l = s?.lights.get(key);
  if (!l) throw new Error('That light is gone.');
  await change(s, l, args);
  emit();
  return {ok: true};
});

// A whole room, or {id: '*'} for every light: {on} switches it. Dimming or coloring changes
// the lights that are on, as the Hue app does, or turns them all on when none is.
dashledge.onCommand('room', async args => {
  const all = args?.id === '*', {s: only, key} = find(args?.id);
  const jobs = [];
  for (const s of sources) {
    if (!all && only !== s) continue;
    const room = s.rooms.find(r => r.key === key);
    const placed = new Set(s.rooms.filter(r => !r.zone).flatMap(r => r.lights));
    const mine = [...s.lights.values()].filter(l => l.online && (all || (room ? room.lights.includes(l.key) : key === '*' && !placed.has(l.key))));
    if (!mine.length) continue;
    const lit = mine.filter(l => l.on), switching = typeof args.on === 'boolean';
    const targets = switching || !lit.length ? mine : lit;
    // One group request covers a Hue room when every reachable light takes part.
    if (s.kind === 'hue' && (all || room) && targets.length === mine.length) {
      const can = {bri: mine.some(l => l.can.bri), color: mine.some(l => l.can.color), k: mine.some(l => l.can.k) ? [2000, 6500] : null};
      const c = clean(args, can);
      if (!Object.keys(c).length) continue;
      jobs.push(queued(s, () => hue(s, 'PUT', `groups/${all ? 0 : encodeURIComponent(room.key)}/action`, hueBody(c))).then(() => {
        for (const l of mine) { const own = clean(args, l.can); if (Object.keys(own).length) apply(l, own); }
        if (all) s.active = {}; else delete s.active[room.key];
      }));
    } else for (const l of targets) jobs.push(change(s, l, args));
  }
  const results = await Promise.allSettled(jobs);
  emit();
  const bad = results.filter(r => r.status === 'rejected');
  if (bad.length) throw new Error(text(bad[0].reason?.message) || 'Some lights did not answer.');
  return {ok: true};
});

// {id} recalls a Hue scene. {light, index} plays one of a Govee light's own scenes.
dashledge.onCommand('scene', async args => {
  const {s, key} = find(args?.id ?? args?.light);
  try {
    if (s?.kind === 'hue') {
      const scene = s.scenes.find(x => x.key === key);
      if (!scene) throw new Error('That scene is gone.');
      await queued(s, () => hue(s, 'PUT', `groups/${encodeURIComponent(scene.group)}/action`, {scene: scene.key}));
      const room = s.rooms.find(r => r.key === scene.group);
      for (const l of s.lights.values()) if (room?.lights.includes(l.key)) l.hold = 0;
      for (const r of s.rooms) if (r.lights.some(k => room?.lights.includes(k))) delete s.active[r.key];
      s.active[scene.group] = scene.key;
      emit();
      // The Bridge reports the new levels a moment later.
      await later(700);
      await poll(s);
    } else {
      const l = s?.lights.get(key), chosen = l?.scenes?.[Number(args.index)];
      if (!chosen) throw new Error('That scene is gone.');
      await queued(s, () => govee(s, 'POST', 'device/control', {sku: l.sku, device: l.key, capability: chosen.send}));
      l.on = true; l.hold = Date.now() + HOLD;
      emit();
    }
  } catch (e) { throw new Error(text(e.message) || 'The scene did not start.'); }
  return {ok: true};
});

dashledge.onCommand('scenes', async args => {
  const {s, key} = find(args?.light), l = s?.lights.get(key);
  if (s?.kind !== 'govee' || !l) return [];
  try { return (await goveeScenes(s, l)).map((x, index) => ({index, name: x.name, mine: x.mine})); }
  catch (e) { throw new Error(text(e.message) || 'Govee did not list the scenes.'); }
});

dashledge.onCommand('pair', args => {
  const s = sources[Number(args?.i)];
  if (s?.kind === 'hue') pair(s).catch(e => console.warn('Pairing stopped: ' + e.kind));
  return {ok: true};
});

dashledge.onCommand('refresh', () => {
  for (const s of sources) if (!s.pairing && (s.state !== 'pair' || hueKey(s))) { s.backoff = 0; s.stop = false; s.listAt = 0; poll(s); }
  return {ok: true};
});

emit();
for (const s of sources) poll(s);
setInterval(() => {
  for (const s of sources) {
    // Paired through another widget meanwhile: the old message no longer holds.
    if (s.kind === 'hue' && s.state === 'pair' && !s.pairing && hueKey(s)) { s.stop = false; s.backoff = 0; }
    if (!s.stop && Date.now() >= s.backoff) poll(s);
  }
}, HUE_POLL);
