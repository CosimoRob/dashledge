// AirPlay speakers through OwnTone, plus this Mac through the AirPlay Spotify helper.
//
// Every volume goes through capped(), so nothing here can pass a speaker's limit: not a fader,
// the master, a group, or a level changed somewhere else. Limits, names and groups live in this
// plugin's storage on this computer. OwnTone's own max_volume still applies on top.

const POLL = 2000;
const SETTLE = 6000;      // after turning on, a receiver may report a louder level of its own
const MOST_GROUPS = 16;

const text = v => (typeof v === 'string' ? v.trim().slice(0, 48) : '');
const known = v => typeof v === 'number' && Number.isFinite(v);
const percent = (v, low = 0) => Math.min(100, Math.max(low, Math.round(v)));
const object = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

const sources = {};
for (const c of dashledge.connections || []) {
  const kind = c.type === 'helper' ? 'helper' : 'owntone';
  if (!sources[kind]) sources[kind] = {kind, base: c.address, state: 'loading', error: '', tail: Promise.resolve(), polling: null, failures: 0};
}
const {owntone, helper} = sources;

let speakers = new Map();   // id: {id, name, on, vol, busy, guard}
let playing = false, mac = null, mix = null;

// ---- What this computer remembers ----

let prefs = object(dashledge.storage.get('speakers'));   // id: {name, limit, solo}
let groups = (g => (Array.isArray(g) ? g : []))(dashledge.storage.get('groups'));   // {id, name, mac, levels: {id: vol}}
const pref = id => object(prefs[id]);
const limitOf = id => (known(pref(id).limit) ? percent(pref(id).limit, 5) : 100);
const capped = (id, v) => Math.min(limitOf(id), percent(v));
const nameOf = s => text(pref(s.id).name) || s.name;

// ---- What the view sees ----

const on = () => [...speakers.values()].filter(s => s.on);
// Moving the master keeps the balance, so it stops where the first speaker reaches its limit.
function master() {
  const list = on(), value = Math.max(0, ...list.map(s => s.vol));
  const from = balance(list), top = Math.max(0, ...from.values());
  const most = top ? Math.min(100, ...list.filter(s => from.get(s.id) > 0).map(s => limitOf(s.id) / from.get(s.id) * top)) : Math.min(100, ...list.map(s => limitOf(s.id)));
  return {value, most: Math.max(value, Math.floor(most + 1e-6))};
}
function active(g) {
  const list = on(), ids = Object.keys(g.levels).filter(id => speakers.has(id));
  return ids.length > 0 && ids.length === list.length && list.every(s => known(g.levels[s.id]) && Math.abs(capped(s.id, g.levels[s.id]) - s.vol) <= 1) && (!mac || typeof g.mac !== 'boolean' || g.mac === mac.on);
}
let last = '';
function emit() {
  const data = {
    sources: Object.values(sources).map(s => ({kind: s.kind, state: s.state, error: s.error})),
    playing, mac: mac && {...mac},
    speakers: [...speakers.values()].map(s => ({id: s.id, name: nameOf(s), own: s.name, on: s.on, vol: s.vol, offset: s.offset, limit: limitOf(s.id), solo: pref(s.id).solo === true, busy: !!s.busy})),
    master: master(),
    groups: groups.map(g => ({id: g.id, name: g.name, active: active(g), levels: g.levels})),
  };
  const now = JSON.stringify(data);
  if (now !== last) { last = now; dashledge.emit(data); }
}

// ---- Requests ----

// One request at a time per connection, commands and polls alike.
function queued(s, job) {
  const run = s.tail.then(job, job);
  s.tail = run.catch(() => {});
  return run;
}
class Trouble extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
// The TV or speaker is showing a code that someone has to type here.
class NeedsCode extends Error {}
async function call(s, method, path, body) {
  let r;
  try {
    r = await fetch(s.base + path, {method, headers: {'Content-Type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body), timeout: 20});
  } catch {
    throw new Trouble(0, s === owntone ? 'OwnTone is not running on this Mac.' : 'The Spotify helper is not running on this Mac. Run install.sh again.');
  }
  if (r.status === 401 || r.status === 403) throw new Trouble(r.status, s === owntone ? 'OwnTone refused this request.' : 'The Spotify helper refused the key. Check it in the connection.');
  if (!r.ok) throw new Trouble(r.status, `${s === owntone ? 'OwnTone' : 'The Spotify helper'} answered with error ${r.status}.`);
  if (method !== 'GET' && s === owntone) return null;
  try { return await r.json(); } catch { throw new Trouble(r.status, 'The answer could not be read. Check the address.'); }
}
const put = (s, body) => call(owntone, 'PUT', 'api/outputs/' + s.id, body);

// ---- Speakers ----

async function level(s, v) {
  v = capped(s.id, v);
  if (s.guard) s.guard.vol = v;
  if (v !== s.vol) { await put(s, {volume: v}); s.vol = v; }
}
async function turnOff(s) {
  s.guard = null;
  await put(s, {selected: false});
  s.on = false;
}
// The level goes first, so a speaker never starts louder than its fader. OwnTone may lower it
// to the loudest speaker already playing, so it goes again once the speaker is on.
async function turnOn(s, v = s.vol) {
  // Speakers marked "one at a time" never play together.
  if (pref(s.id).solo) for (const o of on()) if (o !== s && pref(o.id).solo) await turnOff(o);
  if (s.on) return level(s, v);
  v = capped(s.id, v);
  await put(s, {volume: v});
  s.vol = v;
  s.busy = true; emit();
  try {
    await put(s, {selected: true});
    s.on = true;
    s.guard = {vol: v, until: Date.now() + SETTLE};
    await put(s, {volume: v});
  } catch (e) {
    // OwnTone answers 400 for a speaker without power and for one that wants a code.
    if (e.status === 400 && (await call(owntone, 'GET', 'api/outputs/' + s.id))?.needs_auth_key === true) {
      throw new NeedsCode(`${nameOf(s)} needs its pairing code. Switch it on by itself to enter it.`);
    }
    throw e.status === 400 || e.status === 500 ? new Error(`${nameOf(s)} did not turn on. Check that it has power.`) : e;
  } finally { s.busy = false; }
}

async function read() {
  const reply = await call(owntone, 'GET', 'api/outputs');
  if (!Array.isArray(reply?.outputs)) throw new Trouble(0, 'OwnTone gave an unexpected answer. Check the address.');
  const next = new Map();
  for (const o of reply.outputs) {
    const id = String(o?.id ?? '');
    if (!/^\d{1,20}$/.test(id)) continue;
    const s = speakers.get(id) || {id};
    Object.assign(s, {name: text(o.name) || 'Speaker', on: o.selected === true, vol: known(o.volume) ? percent(o.volume) : 0, offset: known(o.offset_ms) ? o.offset_ms : 0});
    next.set(id, s);
  }
  speakers = next;
  playing = (await call(owntone, 'GET', 'api/player'))?.state === 'play';
  for (const s of on()) {
    if (s.guard && Date.now() > s.guard.until) s.guard = null;
    const most = Math.min(limitOf(s.id), s.guard ? s.guard.vol : 100);
    if (s.vol > most) { await put(s, {volume: most}); s.vol = most; }
  }
}

// The balance the master keeps. Rounding at low levels would wear it away, so it is
// remembered until a level changes some other way.
function balance(list) {
  if (mix && mix.set.size === list.length && list.every(s => mix.set.get(s.id) === s.vol)) return mix.from;
  return new Map(list.map(s => [s.id, s.vol]));
}
async function moveMaster(v) {
  const list = on(), from = balance(list), top = Math.max(0, ...from.values());
  v = Math.min(percent(v), master().most);
  const set = new Map();
  for (const s of list) {
    const was = from.get(s.id), next = top ? was * v / top : v;
    set.set(s.id, capped(s.id, v && was ? Math.max(1, next) : next));
  }
  mix = null;
  for (const s of list) await level(s, set.get(s.id));
  mix = {from, set};
}

// ---- Commands ----

function command(name, run) {
  dashledge.onCommand(name, async args => {
    if (!owntone) throw new Error('Add an OwnTone connection first.');
    try { return (await queued(owntone, () => run(object(args)))) || {ok: true}; }
    catch (e) { throw new Error(typeof e?.message === 'string' && e.message ? e.message.slice(0, 200) : 'That did not work.'); }
    finally { emit(); }
  });
}
function find(id) {
  const s = speakers.get(String(id));
  if (!s) throw new Error('That speaker is gone.');
  return s;
}

command('set', async a => { if (known(a.vol)) await level(find(a.id), a.vol); });
// {pair: true} means the speaker is now showing a code, for 'pair' to pass on.
command('switch', async a => {
  const s = find(a.id);
  if (a.on !== true) return turnOff(s);
  try { await turnOn(s); } catch (e) { if (e instanceof NeedsCode) return {pair: true}; throw e; }
});
// OwnTone keeps the pairing, not the code, so each speaker asks once.
command('pair', async a => {
  const s = find(a.id), pin = String(a.pin ?? '');
  if (!/^\d{4,8}$/.test(pin)) throw new Error('A code has 4 to 8 digits.');
  try { await put(s, {pin}); }
  catch (e) {
    if (e.status !== 400) throw e;
    // A refused code is spent. Turning the speaker on again brings up a new one.
    try { await turnOn(s); return; }
    catch (again) { throw again instanceof NeedsCode ? new Error('That code was not accepted. Enter the new one now on the screen.') : again; }
  }
  await turnOn(s);
});
// OwnTone reads a speaker's timing only as it connects, so one that is on goes off and on again.
command('timing', async a => {
  const s = find(a.id);
  if (!known(a.ms)) return;
  const ms = Math.min(1000, Math.max(-1000, Math.round(a.ms)));
  if (ms === s.offset) return;
  await put(s, {offset_ms: ms});
  s.offset = ms;
  if (s.on) { const v = s.vol; await turnOff(s); await turnOn(s, v); }
});
command('master', async a => { if (known(a.vol)) await moveMaster(a.vol); });
command('off', async () => {
  await call(owntone, 'PUT', 'api/outputs/set', {outputs: []});
  for (const s of speakers.values()) { s.on = false; s.guard = null; }
});

// {id, name, limit, solo}: what this computer remembers about a speaker.
command('speaker', async a => {
  const s = find(a.id), p = {...pref(s.id)};
  if (typeof a.name === 'string') p.name = text(a.name);
  if (known(a.limit)) p.limit = percent(a.limit, 5);
  if (typeof a.solo === 'boolean') p.solo = a.solo;
  prefs = {...prefs, [s.id]: p};
  dashledge.storage.set('speakers', prefs);
  if (s.vol > limitOf(s.id)) await level(s, limitOf(s.id));
  if (p.solo && s.on && on().some(o => o !== s && pref(o.id).solo)) await turnOff(s);
});

command('group', async a => {
  const g = groups.find(x => x.id === a.id);
  if (!g) throw new Error('That group is gone.');
  const notes = [], keep = new Set();
  let solo = null;
  for (const [id, vol] of Object.entries(g.levels)) {
    const s = speakers.get(id);
    if (!s) { notes.push(`${text(pref(id).name) || text(g.names?.[id]) || 'A speaker'} is not on the network.`); continue; }
    if (pref(id).solo) {
      if (solo) { notes.push(`${nameOf(s)} stayed off. It never plays with ${nameOf(solo)}.`); continue; }
      solo = s;
    }
    keep.add(id);
    try { await turnOn(s, vol); } catch (e) { if (!e.status && !s.on && e instanceof Trouble) throw e; notes.push(e.message); }
  }
  // The rest go quiet last, so the music doesn't stop in between.
  if (keep.size) for (const s of on()) if (!keep.has(s.id)) await turnOff(s);
  if (mac && typeof g.mac === 'boolean' && g.mac !== mac.on) await setMac(g.mac).catch(e => notes.push(e.message));
  if (!on().length) throw new Error(notes[0] || 'No speaker in that group turned on.');
  return {ok: true, note: notes.join(' ')};
});

// {name} saves the speakers that are on, at their levels. {id} updates that group, {id, name} renames it.
command('save', async a => {
  const name = text(a.name), old = groups.find(g => (a.id ? g.id === a.id : g.name.toLowerCase() === name.toLowerCase()));
  if (a.id && !old) throw new Error('That group is gone.');
  if (!old && !name) throw new Error('Give the group a name.');
  let g = {...old, name: name || old.name};
  if (!a.id || !name) {
    const list = on();
    if (!list.length) throw new Error('Turn on the speakers for this group first.');
    g = {...g, levels: Object.fromEntries(list.map(s => [s.id, s.vol])), names: Object.fromEntries(list.map(s => [s.id, nameOf(s)])), mac: mac ? mac.on : undefined};
  }
  if (!old) {
    if (groups.length >= MOST_GROUPS) throw new Error(`${MOST_GROUPS} groups is the most. Delete one first.`);
    g.id = 'g' + (Math.max(0, ...groups.map(x => Number(x.id.slice(1)) || 0)) + 1);
  }
  groups = old ? groups.map(x => (x === old ? g : x)) : [...groups, g];
  dashledge.storage.set('groups', groups);
});
command('forget', async a => {
  groups = groups.filter(g => g.id !== a.id);
  dashledge.storage.set('groups', groups);
});

// ---- This Mac ----

function tidy(r) {
  if (typeof r?.mac !== 'boolean') throw new Trouble(0, 'The Spotify helper gave an unexpected answer. Check the address.');
  mac = {on: r.mac, playing: r.playing === true, error: typeof r.error === 'string' ? r.error.slice(0, 200) : ''};
}
const setMac = value => queued(helper, async () => tidy(await call(helper, 'POST', 'v1/state', {mac: value})));
dashledge.onCommand('mac', async a => {
  if (!helper) throw new Error('Add a This Mac connection first.');
  try { await setMac(a?.on === true); } finally { emit(); }
  return {ok: true};
});

// ---- Polling ----

// Whoever asks during an update waits for that one.
const poll = s => s && (s.polling ||= update(s).finally(() => { s.polling = null; }));
async function update(s) {
  try {
    await queued(s, s === owntone ? read : async () => tidy(await call(helper, 'GET', 'v1/state')));
    s.state = 'ok'; s.error = ''; s.failures = 0;
  } catch (e) {
    s.state = 'error'; s.error = e instanceof Trouble ? e.message : 'Something went wrong.';
    // One missed answer is no reason to clear the faders under a finger.
    if (++s.failures > 1) { if (s === owntone) { speakers = new Map(); playing = false; } else mac = null; }
  }
  emit();
}
dashledge.onCommand('refresh', async () => { await Promise.all([poll(owntone), poll(helper)]); return {ok: true}; });

emit();
poll(owntone); poll(helper);
setInterval(() => { poll(owntone); poll(helper); }, POLL);
