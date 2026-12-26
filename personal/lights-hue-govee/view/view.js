const $ = id => document.getElementById(id);
const make = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt !== undefined) n.textContent = txt; return n; };
const button = (txt, fn) => { const b = make('button', 'dl-button', txt); b.type = 'button'; b.addEventListener('click', fn); return b; };

const COLORS = [['Red', 0, 100], ['Orange', 25, 100], ['Yellow', 50, 100], ['Green', 120, 100], ['Teal', 170, 100], ['Sky', 200, 80], ['Blue', 235, 100], ['Purple', 275, 90], ['Pink', 320, 80], ['Rose', 345, 60]];
const WHITES = [['Candle', 2200, '#ffb765'], ['Warm', 2700, '#ffd09a'], ['Neutral', 4000, '#ffe9d2'], ['Cool', 5000, '#f4f3ff'], ['Daylight', 6500, '#dfe8ff']];

let data = null, room = '*', picking = null, note = '';
const tiles = new Map();
const dragging = new Set();
const errors = new Map();

const css = l => {
  if (l.color) return `hsl(${l.color.h} 100% ${100 - l.color.s / 2}%)`;
  const near = WHITES.reduce((a, b) => Math.abs(b[1] - (l.k || 2700)) < Math.abs(a[1] - (l.k || 2700)) ? b : a);
  return near[2];
};
const rooms = () => data?.rooms || [];
const visible = () => rooms().filter(r => room === '*' || r.id === room).flatMap(r => r.lights);
const light = id => rooms().flatMap(r => r.lights).find(l => l.id === id);

async function set(id, change) {
  errors.delete(id);
  try { await Dashledge.command('set', {id, ...change}); }
  catch (e) { errors.set(id, e?.message || 'That did not work.'); }
  render();
}
async function setRoom(on) {
  note = '';
  try { await Dashledge.command('room', {id: room, on}); }
  catch (e) { note = e?.message || 'Some lights did not answer.'; }
  render();
}

function tile(id) {
  const el = make('article', 'dl-panel light'), top = make('div', 'top'), name = make('div', 'name');
  const b = make('b'), small = make('small'), sw = make('button', 'switch'), bottom = make('div', 'bottom');
  const range = make('input'), dot = make('button', 'dot');
  sw.type = dot.type = 'button';
  sw.setAttribute('role', 'switch'); sw.append(make('i')); dot.append(make('i'));
  Object.assign(range, {type: 'range', min: 1, max: 100, step: 1});
  range.dataset.edgeRange = '';
  name.append(b, small); top.append(name, sw); bottom.append(range, dot); el.append(top, bottom);
  sw.addEventListener('click', () => { const l = light(id); if (l) set(id, {on: !l.on}); });
  let timer = 0;
  const show = () => { range.style.setProperty('--p', range.value + '%'); small.textContent = range.value + '%'; };
  const send = () => { clearTimeout(timer); timer = 0; set(id, {bri: Number(range.value)}).finally(() => { if (!timer) { dragging.delete(id); render(); } }); };
  range.addEventListener('input', () => { dragging.add(id); show(); clearTimeout(timer); timer = setTimeout(send, 250); });
  range.addEventListener('change', () => { if (timer) send(); });
  dot.addEventListener('click', () => { picking = id; $('pickFail').textContent = ''; render(); $('pickClose').focus(); });
  return {el, b, small, sw, bottom, range, dot};
}

function drawTile(l) {
  let t = tiles.get(l.id);
  if (!t) tiles.set(l.id, t = tile(l.id));
  const error = errors.get(l.id);
  t.el.classList.toggle('off', !l.on);
  t.el.classList.toggle('gone', !l.online);
  t.b.textContent = l.name;
  t.sw.setAttribute('aria-checked', String(l.on));
  t.sw.setAttribute('aria-label', l.name);
  t.small.classList.toggle('fail', !!error);
  t.range.hidden = !l.can.bri;
  t.dot.hidden = !l.can.color && !l.can.k;
  t.bottom.hidden = t.range.hidden && t.dot.hidden;
  t.dot.setAttribute('aria-label', 'Color of ' + l.name);
  t.range.setAttribute('aria-label', 'Brightness of ' + l.name);
  t.dot.style.setProperty('--c', css(l));
  if (!dragging.has(l.id)) {
    t.range.value = l.bri || 1;
    t.range.style.setProperty('--p', (l.on ? l.bri || 0 : 0) + '%');
    t.small.textContent = error || (!l.online ? 'Not reachable' : !l.on ? 'Off' : l.bri ? l.bri + '%' : 'On');
  }
  return t.el;
}

// Replace children only when they differ, so a touch in progress keeps its element.
function place(parent, nodes) {
  if (nodes.length !== parent.children.length || nodes.some((n, i) => parent.children[i] !== n)) parent.replaceChildren(...nodes);
}

// ---- Thermostat ----

const climates = () => data?.climates || [];
const climateTiles = new Map();
let units = 'f';
const shown = c => (c === null || c === undefined ? '--' : units === 'f' ? String(Math.round(c * 9 / 5 + 32)) : (Math.round(c * 2) / 2).toFixed(1));
// One step on the scale the person reads, back in Celsius.
const step = (c, by) => (units === 'f' ? (Math.round(c * 9 / 5 + 32) + by - 32) * 5 / 9 : Math.round(c * 2) / 2 + by / 2);
const MODE = {heat: 'Heat', cool: 'Cool', auto: 'Auto', off: 'Off'};

function climateTile(i) {
  const el = make('article', 'dl-panel climate'), info = make('div', 'info');
  const t = {el, b: make('b'), small: make('small'), temp: make('p', 'temp'), modes: make('div', 'modes'), sets: make('div', 'sets'), pending: {}, timer: 0, sending: 0, error: '', steppers: {}, modeKey: ''};
  const send = async change => {
    t.error = ''; t.sending++;
    try { await Dashledge.command('climate', {i, ...change}); } catch (e) { t.error = e?.message || 'The thermostat did not accept that.'; }
    t.sending--;
    if (!t.timer && !t.sending) t.pending = {};
    render();
  };
  t.send = send;
  for (const kind of ['heat', 'cool']) {
    const box = make('div', 'stepper ' + kind), label = make('span', 'dl-caption', MODE[kind]), value = make('strong');
    const nudge = by => {
      const c = climates().find(x => x.i === i);
      if (!c) return;
      const [low, high] = c.limits[kind];
      t.pending[kind] = Math.min(high, Math.max(low, step(t.pending[kind] ?? c[kind], by)));
      clearTimeout(t.timer);
      // Several quick taps become one change.
      t.timer = setTimeout(() => { t.timer = 0; const {heat, cool} = t.pending; send({heat, cool}); }, 700);
      render();
    };
    const less = button('−', () => nudge(-1)), more = button('+', () => nudge(1));
    less.setAttribute('aria-label', 'Lower ' + kind); more.setAttribute('aria-label', 'Raise ' + kind);
    box.append(label, less, value, more);
    t.steppers[kind] = {box, value, less, more};
    t.sets.append(box);
  }
  info.append(t.b, t.small);
  el.append(info, t.temp, t.sets, t.modes);
  return t;
}

function drawClimate(c) {
  let t = climateTiles.get(c.i);
  if (!t) climateTiles.set(c.i, t = climateTile(c.i));
  t.el.classList.toggle('gone', !c.online);
  t.el.dataset.running = c.running || '';
  t.b.textContent = c.name;
  t.small.classList.toggle('fail', !!t.error);
  t.small.textContent = t.error || (!c.online ? 'Not reachable' : {heating: 'Heating', cooling: 'Cooling', fan: 'Fan on', idle: 'Idle'}[c.running] || MODE[c.mode] || 'On');
  t.temp.textContent = shown(c.temp) + '°';
  t.temp.setAttribute('aria-label', 'Now ' + shown(c.temp) + ' degrees');
  for (const kind of ['heat', 'cool']) {
    const s = t.steppers[kind], value = t.pending[kind] ?? c[kind];
    s.box.hidden = c[kind] === null || (c.mode !== kind && c.mode !== 'auto');
    s.value.textContent = shown(value) + '°';
    s.less.disabled = !c.online || value <= c.limits[kind][0] + .01;
    s.more.disabled = !c.online || value >= c.limits[kind][1] - .01;
  }
  const key = JSON.stringify([c.modes, c.mode, c.online]);
  if (key !== t.modeKey) {
    t.modeKey = key;
    t.modes.replaceChildren(...c.modes.map(m => {
      const b = button(MODE[m], () => { clearTimeout(t.timer); t.timer = 0; t.pending = {}; t.send({mode: m}); });
      b.setAttribute('aria-pressed', String(m === c.mode)); b.disabled = !c.online;
      return b;
    }));
  }
  return t.el;
}

let tabKey = '', noticeKey = '';
function render() {
  if (!data) return;
  if (room !== '*' && room !== 'climate' && !rooms().some(r => r.id === room) || room === 'climate' && !climates().length) room = '*';
  const list = visible(), total = rooms().reduce((n, r) => n + r.lights.length, 0);

  const key = JSON.stringify([room, climates().length > 0, rooms().map(r => [r.id, r.name])]);
  if (key !== tabKey) {
    tabKey = key;
    $('tabs').replaceChildren(...[{id: '*', name: 'All'}, ...rooms(), ...(climates().length ? [{id: 'climate', name: 'Climate'}] : [])].map(r => {
      const b = button(r.name, () => { room = r.id; note = ''; render(); });
      b.setAttribute('aria-pressed', String(r.id === room));
      return b;
    }));
  }
  $('tabs').hidden = !total;
  $('summary').hidden = $('roomOn').hidden = $('roomOff').hidden = !list.length;
  $('summary').textContent = `${list.filter(l => l.on && l.online).length} of ${list.length} on`;

  const next = JSON.stringify([data.sources, note]);
  if (next !== noticeKey) {
    noticeKey = next;
    const rows = [];
    const row = (msg, bad, action) => { const n = make('div', 'dl-panel notice'); n.append(make('p', bad ? 'fail' : '', msg)); if (action) n.append(action); rows.push(n); };
    for (const s of data.sources) {
      const label = s.name || {hue: 'Hue Bridge', govee: 'Govee', nest: 'Nest'}[s.kind];
      if (s.state === 'pair') row(s.error || `${label}: tap Pair, then press the round button on the Bridge.`, !!s.error, button('Pair', () => Dashledge.command('pair', {i: s.i}).catch(() => {})));
      if (s.state === 'pairing') row('Press the round button on the Hue Bridge now.', false);
      if (s.state === 'error') row(`${label}: ${s.error}`, true, button('Retry', () => Dashledge.command('refresh', {}).catch(() => {})));
    }
    if (note) row(note, true);
    $('notices').replaceChildren(...rows);
  }

  const heat = room === '*' || room === 'climate' ? climates().map(drawClimate) : [];
  place($('grid'), [...heat, ...list.map(drawTile)]);
  for (const id of tiles.keys()) if (!light(id)) { tiles.delete(id); dragging.delete(id); errors.delete(id); }
  $('loading').hidden = !!total || !!heat.length || !data.sources.some(s => s.state === 'loading');
  $('empty').hidden = !!total || !!heat.length || !data.sources.length || data.sources.some(s => s.state !== 'ok');
  $('empty').textContent = 'No lights found. Add them in the Hue or Govee Home app first.';

  const l = picking && light(picking);
  if (!l) picking = null;
  $('picker').hidden = !l;
  if (l) {
    $('pickName').textContent = l.name;
    $('colorPart').hidden = !l.can.color;
    $('whitePart').hidden = !l.can.k;
    $('pickFail').textContent = errors.get(l.id) || '';
  }
}

const swatch = (name, color, change) => {
  const b = make('button', 'swatch');
  b.type = 'button'; b.style.setProperty('--c', color); b.setAttribute('aria-label', name);
  b.addEventListener('click', () => { if (picking) set(picking, change); });
  return b;
};
$('colors').append(...COLORS.map(([n, h, s]) => swatch(n, `hsl(${h} 100% ${100 - s / 2}%)`, {color: {h, s}})));
$('whites').append(...WHITES.map(([n, k, c]) => swatch(n, c, {k})));
$('pickClose').addEventListener('click', () => { picking = null; render(); });
$('picker').addEventListener('click', e => { if (e.target === $('picker')) { picking = null; render(); } });
$('roomOn').setAttribute('aria-label', 'Lights on'); $('roomOff').setAttribute('aria-label', 'Lights off');
$('roomOn').addEventListener('click', () => setRoom(true));
$('roomOff').addEventListener('click', () => setRoom(false));

Dashledge.onData(({data: d, error}) => {
  if (d?.sources) data = d;
  note = error ? 'The Lights connector stopped: ' + error : note.startsWith('The Lights connector') ? '' : note;
  render();
});

Dashledge.subscribe(state => { units = state?.settings?.units === 'c' ? 'c' : 'f'; render(); });
