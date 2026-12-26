const $ = id => document.getElementById(id);
const make = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt !== undefined) n.textContent = txt; return n; };
const press = (cls, txt, fn) => { const b = make('button', cls, txt); b.type = 'button'; b.addEventListener('click', fn); return b; };
const button = (txt, fn) => press('dl-button', txt, fn);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const limit = (v, low, high) => Math.min(high, Math.max(low, v));
const rest = ms => new Promise(r => setTimeout(r, ms));

const COLORS = [['Red', 0, 100], ['Coral', 12, 78], ['Orange', 28, 100], ['Yellow', 50, 100], ['Lime', 85, 90], ['Green', 125, 100],
  ['Teal', 170, 100], ['Sky', 198, 75], ['Blue', 232, 100], ['Violet', 268, 85], ['Magenta', 305, 90], ['Rose', 342, 60]];
const WHITES = [['Candle', 2200, '#ffb765'], ['Warm', 2700, '#ffd09a'], ['Soft', 3300, '#ffdfbb'], ['Neutral', 4000, '#ffe9d2'], ['Cool', 5000, '#f4f3ff'], ['Daylight', 6500, '#dfe8ff']];

let data = null, room = '*', settings = {}, target = null, swept = false;
const tiles = new Map(), errors = new Map(), dismissed = new Set();

const tint = ({h, s}) => `hsl(${h} 100% ${100 - s / 2}%)`;
const channels = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
function whiteOf(k) {
  const i = limit(WHITES.findIndex(w => w[1] >= k), 1, WHITES.length - 1), [a, b] = [WHITES[k > 6500 ? WHITES.length - 2 : i - 1], WHITES[k > 6500 ? WHITES.length - 1 : i]];
  const x = limit((k - a[1]) / (b[1] - a[1]), 0, 1), to = channels(b[2]);
  return `rgb(${channels(a[2]).map((c, n) => Math.round(c + (to[n] - c) * x)).join()})`;
}
const css = l => (l.color ? tint(l.color) : whiteOf(l.k || 2700));

// Lights that can't be reached never sit among the ones that can.
const rooms = () => (data?.rooms || []).map(r => ({...r, lights: r.lights.filter(l => l.online)})).filter(r => r.lights.length);
const unique = list => [...new Map(list.map(l => [l.id, l])).values()];
const visible = () => unique(rooms().filter(r => (room === '*' ? !r.zone : r.id === room)).flatMap(r => r.lights));
const light = id => (data?.rooms || []).flatMap(r => r.lights).find(l => l.id === id);
const lost = () => [
  ...(data?.rooms || []).filter(r => !r.zone).flatMap(r => r.lights.filter(l => !l.online).map(l => ({id: l.id, name: l.name, where: r.name}))),
  ...(data?.climates || []).filter(c => !c.online).map(c => ({id: 'c' + c.i, name: c.name, where: 'Thermostat'})),
];
const climates = () => (data?.climates || []).filter(c => c.online);

// A message about one action goes away by itself. Messages about a connection follow its state.
let toastTimer = 0;
function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 5000);
}
function fault(id, message) {
  clearTimeout(errors.get(id)?.timer);
  errors.set(id, {message, timer: setTimeout(() => { errors.delete(id); render(); }, 6000)});
}
async function command(name, args, id) {
  try { return await Dashledge.command(name, args); }
  catch (e) {
    const message = e?.message || 'That did not work.';
    if (id) fault(id, message); else toast(message);
    render();
  }
}

// While a finger moves, send the newest value, one request at a time.
function pump(send, gap) {
  let next, busy = false;
  return {
    get busy() { return busy; },
    async push(value) {
      next = value;
      if (busy) return;
      busy = true;
      while (next !== undefined) { const now = next; next = undefined; await send(now); await rest(gap); }
      busy = false;
      render();
    },
  };
}

// ---- One light ----

const POWER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v9M6.6 6.8a8 8 0 1 0 10.8 0"/></svg>';
const upright = () => settings.sliders !== 'horizontal';

function tile(id) {
  const t = {el: make('article', 'light'), track: make('div', 'track'), fill: make('i', 'fill'), level: make('span', 'level'), name: make('p', 'name'), value: 0, up: upright()};
  const keys = make('div', 'keys');
  t.power = press('power', undefined, () => { const l = light(id); if (l) command('set', {id, on: !l.on}, id); });
  t.power.setAttribute('role', 'switch');
  t.power.append(new DOMParser().parseFromString(POWER.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'), 'image/svg+xml').documentElement);
  t.dot = press('dot', undefined, () => openPicker(id, t.dot));
  t.dot.append(make('i'));
  keys.append(t.power, t.dot);
  t.track.append(t.fill, t.level);
  t.pump = pump(v => command('set', v ? {id, bri: v} : {id, on: false}, id), id && light(id)?.govee ? 700 : 160);
  // The finger's value shows at once; the light follows.
  t.touch = v => {
    t.held = Date.now() + 700;
    t.el.classList.add('live');
    clearTimeout(t.settle);
    t.settle = setTimeout(() => { t.el.classList.remove('live'); render(); }, 720);
    if (v === t.value) return;
    paint(t, v);
    t.pump.push(v);
  };
  if (t.up) fader(t); else bar(t);
  t.el.append(...(t.up ? [t.track, keys, t.name] : [t.name, keys, t.track]));
  return t;
}

function paint(t, v) {
  t.value = v;
  t.fill.style.setProperty('--v', v);
  t.level.textContent = v ? v + '%' : 'Off';
  t.el.classList.toggle('lit', v > (t.up ? 9 : 14));
  if (t.drag) { t.drag.setAttribute('aria-valuenow', v); t.drag.setAttribute('aria-valuetext', t.level.textContent); }
}

function bar(t) {
  t.range = make('input');
  Object.assign(t.range, {type: 'range', min: 0, max: 100, step: 1});
  t.range.dataset.edgeRange = '';
  t.range.addEventListener('input', () => t.touch(Number(t.range.value)));
  t.track.append(t.range);
  t.control = t.range;
}

// Dashledge's own sliders follow a finger sideways only, and drags on the display carry no
// pointermove. What does follow a finger up and down is a scrolling box, so a fader is one:
// its content is twice its height, and how far it is scrolled is the level.
function fader(t) {
  const d = t.drag = t.control = make('div', 'drag');
  d.append(make('i'));
  d.tabIndex = 0;
  for (const [k, v] of Object.entries({role: 'slider', 'aria-orientation': 'vertical', 'aria-valuemin': 0, 'aria-valuemax': 100})) d.setAttribute(k, v);
  const room = () => d.scrollHeight - d.clientHeight;
  t.sync = () => {
    const top = Math.round(t.value / 100 * room());
    if (Math.abs(d.scrollTop - top) >= 1) { t.expect = top; d.scrollTop = top; }
  };
  d.addEventListener('scroll', () => {
    if (t.expect !== undefined && Math.abs(d.scrollTop - t.expect) < 2) { t.expect = undefined; return; }
    t.expect = undefined;
    if (room() > 0) t.touch(Math.round(limit(d.scrollTop / room(), 0, 1) * 100));
  });
  const place = v => { v = limit(Math.round(v), 0, 100); t.touch(v); t.sync(); };
  let from = null;
  d.addEventListener('pointerdown', e => {
    from = {y: e.clientY, top: d.scrollTop, moved: false};
    if (e.isTrusted && e.pointerType === 'mouse') d.setPointerCapture(e.pointerId);
  });
  d.addEventListener('pointermove', e => {
    if (!from || e.pointerType !== 'mouse') return;
    if (Math.abs(e.clientY - from.y) > 4) from.moved = true;
    if (from.moved) d.scrollTop = from.top + from.y - e.clientY;
  });
  d.addEventListener('pointerup', e => {
    if (from && !from.moved && Math.abs(e.clientY - from.y) < 12) {
      const box = d.getBoundingClientRect();
      place((box.bottom - e.clientY) / box.height * 100);
    }
    from = null;
  });
  d.addEventListener('pointercancel', () => { from = null; });
  // A wheel over the board moves the board, not whatever light is under it.
  d.addEventListener('wheel', e => { e.preventDefault(); $('board').scrollLeft += e.deltaX || e.deltaY; }, {passive: false});
  d.addEventListener('keydown', e => {
    const by = {ArrowUp: 5, ArrowRight: 5, ArrowDown: -5, ArrowLeft: -5, PageUp: 20, PageDown: -20, Home: -100, End: 100}[e.key];
    if (by) { e.preventDefault(); place(t.value + by); }
  });
  t.track.append(d);
  sizes.observe(d);
}
const sizes = new ResizeObserver(entries => { for (const e of entries) for (const t of tiles.values()) if (t.drag === e.target && !t.el.classList.contains('live')) t.sync(); });

function drawTile(l, index) {
  let t = tiles.get(l.id);
  if (!t) tiles.set(l.id, t = tile(l.id));
  const error = errors.get(l.id);
  t.name.textContent = error?.message || l.name;
  t.name.classList.toggle('fail', !!error);
  t.name.title = l.name;
  t.power.setAttribute('aria-checked', String(l.on));
  t.power.setAttribute('aria-label', l.name);
  t.dot.setAttribute('aria-label', 'Color of ' + l.name);
  t.dot.hidden = !l.can.color && !l.can.k;
  t.control.setAttribute('aria-label', 'Brightness of ' + l.name);
  t.control.style.pointerEvents = l.can.bri ? '' : 'none';
  t.el.style.setProperty('--c', css(l));
  // After a scene, the levels move across the board one after another.
  t.el.style.setProperty('--wait', swept ? Math.min(index, 16) * 35 + 'ms' : '0ms');
  if (Date.now() > (t.held || 0) && !t.pump.busy) {
    paint(t, l.on ? l.bri || 100 : 0);
    if (!l.can.bri) t.level.textContent = l.on ? 'On' : 'Off';
    if (t.range) t.range.value = t.value;
  }
  return t.el;
}

// ---- Thermostat ----

const climateTiles = new Map();
const fahrenheit = () => settings.units !== 'c';
const shown = c => (c === null || c === undefined ? '--' : fahrenheit() ? String(Math.round(c * 9 / 5 + 32)) : (Math.round(c * 2) / 2).toFixed(1));
// One step on the scale the person reads, back in Celsius.
const step = (c, by) => (fahrenheit() ? (Math.round(c * 9 / 5 + 32) + by - 32) * 5 / 9 : Math.round(c * 2) / 2 + by / 2);
const MODE = {heat: 'Heat', cool: 'Cool', auto: 'Auto', off: 'Off'};

function climateTile(i) {
  const id = 'c' + i;
  const t = {el: make('article', 'climate'), b: make('b'), small: make('small'), temp: make('p', 'temp'), modes: make('div', 'modes'), pending: {}, timer: 0, sending: 0, steppers: {}, modeKey: ''};
  t.send = async change => {
    t.sending++;
    await command('climate', {i, ...change}, id);
    t.sending--;
    if (!t.timer && !t.sending) t.pending = {};
    render();
  };
  const sets = make('div', 'sets'), top = make('div');
  for (const kind of ['heat', 'cool']) {
    const box = make('div', 'stepper ' + kind), value = make('strong');
    const nudge = by => {
      const c = climates().find(x => x.i === i);
      if (!c) return;
      t.pending[kind] = limit(step(t.pending[kind] ?? c[kind], by), ...c.limits[kind]);
      clearTimeout(t.timer);
      // Several quick taps become one change.
      t.timer = setTimeout(() => { t.timer = 0; const {heat, cool} = t.pending; t.send({heat, cool}); }, 700);
      render();
    };
    const less = button('−', () => nudge(-1)), more = button('+', () => nudge(1));
    less.setAttribute('aria-label', 'Lower ' + kind); more.setAttribute('aria-label', 'Raise ' + kind);
    box.append(make('span', '', kind === 'heat' ? 'Heat to' : 'Cool to'), less, value, more);
    t.steppers[kind] = {box, value, less, more};
    sets.append(box);
  }
  top.append(t.b, t.small);
  t.el.append(top, t.temp, sets, t.modes);
  return t;
}

function drawClimate(c) {
  let t = climateTiles.get(c.i);
  if (!t) climateTiles.set(c.i, t = climateTile(c.i));
  const error = errors.get('c' + c.i);
  t.el.dataset.running = c.running || '';
  t.b.textContent = c.name;
  t.small.classList.toggle('fail', !!error);
  t.small.textContent = error?.message || {heating: 'Heating now', cooling: 'Cooling now', fan: 'Fan on', idle: 'Holding'}[c.running] || (c.mode === 'off' ? 'Off' : 'On');
  t.temp.textContent = shown(c.temp) + '°';
  t.temp.setAttribute('aria-label', 'Now ' + shown(c.temp) + ' degrees');
  for (const kind of ['heat', 'cool']) {
    const s = t.steppers[kind], value = t.pending[kind] ?? c[kind];
    s.box.hidden = c[kind] === null || (c.mode !== kind && c.mode !== 'auto');
    s.value.textContent = shown(value) + '°';
    s.less.disabled = value <= c.limits[kind][0] + .01;
    s.more.disabled = value >= c.limits[kind][1] - .01;
  }
  const key = JSON.stringify([c.modes, c.mode]);
  if (key !== t.modeKey) {
    t.modeKey = key;
    t.modes.replaceChildren(...c.modes.map(m => {
      const b = press('tab', MODE[m], () => { clearTimeout(t.timer); t.timer = 0; t.pending = {}; t.send({mode: m}); });
      b.setAttribute('aria-pressed', String(m === c.mode));
      return b;
    }));
  }
  return t.el;
}

// ---- Scenes ----

async function recall(args) {
  swept = true;
  await command('scene', args);
  setTimeout(() => { swept = false; }, 1500);
}
function sceneCard(s) {
  const b = press('scene', undefined, () => recall({id: s.id})), colors = make('span', 'colors');
  colors.style.padding = 0;
  for (const c of s.colors.length ? s.colors : ['#333b38']) { const i = make('i'); i.style.background = c; colors.append(i); }
  b.append(colors, make('span', '', s.name));
  b.setAttribute('aria-pressed', String(s.active));
  return b;
}
const sceneRooms = () => rooms().map(r => ({...r, scenes: (data?.scenes || []).filter(s => s.room === r.id)})).filter(r => r.scenes.length);

const own = new Map();   // a Govee light's own scenes, once fetched
async function ownScenes(id) {
  if (own.has(id)) return;
  own.set(id, null);
  const list = await command('scenes', {light: id});
  if (Array.isArray(list)) own.set(id, list); else own.delete(id);
  drawOwn(id);
}
function drawOwn(id) {
  if (target !== id) return;
  const list = own.get(id);
  $('own').hidden = !id.length || !light(id)?.govee || (Array.isArray(list) && !list.length);
  $('ownList').replaceChildren(...(list ? [...list].sort((a, b) => b.mine - a.mine).map(x => {
    const b = press('scene text', undefined, () => recall({light: id, index: x.index}));
    b.append(make('span', '', x.name));
    return b;
  }) : [make('p', 'dl-caption', 'Loading')]));
}

// ---- Color ----

const canvasFor = (c, w, h) => { const r = Math.min(2, devicePixelRatio || 1); c.width = Math.max(1, Math.round(w * r)); c.height = Math.max(1, Math.round(h * r)); return c.getContext('2d'); };
// Drawn once, as pixels: gradients that repaint are slow inside Dashledge.
function paintWheel() {
  const c = $('wheel').querySelector('canvas'), size = c.clientWidth;
  if (!size || c.dataset.size === String(size)) return;
  c.dataset.size = size;
  const g = canvasFor(c, size, size), n = c.width, image = g.createImageData(n, n), mid = n / 2;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = x - mid, dy = y - mid, s = Math.min(1, Math.hypot(dx, dy) / mid), h = (Math.atan2(dy, dx) / Math.PI * 3 + 6) % 6, at = (y * n + x) * 4;
    [5, 3, 1].forEach((k, i) => { const q = (k + h) % 6; image.data[at + i] = 255 * (1 - s * Math.max(0, Math.min(q, 4 - q, 1))); });
    image.data[at + 3] = 255;
  }
  g.putImageData(image, 0, 0);
}
function ramp(row, color) {
  const c = $(row).querySelector('canvas'), key = c.clientWidth + color(.5) + color(1);
  if (!c.clientWidth || c.dataset.key === key) return;
  c.dataset.key = key;
  const g = canvasFor(c, c.clientWidth, c.clientHeight), n = 90;
  for (let i = 0; i < n; i++) { g.fillStyle = color(i / (n - 1)); g.fillRect(Math.floor(i * c.width / n), 0, Math.ceil(c.width / n) + 1, c.height); }
}

// The picker works on one light, or on every light in view.
let picked = {h: 30, s: 80}, choosing = 0;
const targetLights = () => (target === 'room' ? visible() : [light(target)].filter(Boolean));
const paintPump = pump(change => (target === 'room' ? command('room', {id: room, ...change}) : target && command('set', {id: target, ...change}, target)), 200);
function choose(change) {
  choosing = Date.now() + 1200;
  if (change.color) picked = change.color;
  showPicked(change.k ? whiteOf(change.k) : tint(picked), !change.k);
  if (change.k) $('white').value = change.k;
  paintPump.push(change);
}
function showPicked(color, onWheel) {
  $('pickNow').style.setProperty('--c', color);
  const radius = $('wheel').clientWidth / 2, a = picked.h * Math.PI / 180, d = picked.s / 100 * radius;
  $('thumb').style.setProperty('--c', color);
  $('thumb').style.transform = `translate(${Math.cos(a) * d}px,${Math.sin(a) * d}px)`;
  $('thumb').hidden = !onWheel;
  $('hue').value = picked.h; $('sat').value = picked.s;
  ramp('satRow', x => tint({h: picked.h, s: x * 100}));
}

function openPicker(id, from) {
  target = id;
  choosing = 0;
  $('pickFail').textContent = '';
  const dialog = $('picker');
  drawPicker();
  // It grows out of the button that opened it.
  const a = from.getBoundingClientRect();
  dialog.style.setProperty('--fx', a.left + a.width / 2 - innerWidth / 2 + 'px');
  dialog.style.setProperty('--fy', a.top + a.height / 2 - innerHeight / 2 + 'px');
  if (!dialog.open) dialog.showModal();
  $('pickName').focus();
  paintWheel();
  ramp('hueRow', x => tint({h: x * 359, s: 100}));
  const l = targetLights()[0];
  if (l?.govee && id !== 'room') { drawOwn(id); ownScenes(id); }
  drawPicker();
}
const closePicker = () => { if ($('picker').open) $('picker').close(); };
$('picker').addEventListener('close', () => { target = null; });
$('pickClose').addEventListener('click', closePicker);
$('picker').addEventListener('click', e => { if (e.target === $('picker')) closePicker(); });

function drawPicker() {
  if (!target) return;
  const list = targetLights().filter(l => l.online);
  if (!list.length) return closePicker();
  const l = list.find(x => x.on && x.color) || list.find(x => x.on) || list[0];
  const color = list.some(x => x.can.color), whites = list.map(x => x.can.k).filter(Boolean), style = settings.picker || 'both';
  $('pickName').textContent = target === 'room' ? (room === '*' ? 'All lights' : rooms().find(r => r.id === room)?.name || 'Lights') : l.name;
  $('wheel').hidden = !color || style === 'swatches';
  $('hueRow').hidden = $('satRow').hidden = !color || style === 'swatches';
  $('whiteRow').hidden = !whites.length;
  $('swatches').hidden = style === 'wheel';
  for (const b of $('swatches').children) b.hidden = b.dataset.kind === 'color' ? !color : !whites.length;
  $('blink').hidden = target === 'room' || !l.can.blink;
  $('loop').hidden = target === 'room' || !l.can.loop || !l.can.color;
  $('loop').setAttribute('aria-pressed', String(l.loop));
  $('own').hidden = target === 'room' || !l.govee || (Array.isArray(own.get(target)) && !own.get(target).length);
  $('pickFail').textContent = errors.get(target)?.message || '';
  if (whites.length) {
    const low = Math.min(...whites.map(k => k[0])), high = Math.max(...whites.map(k => k[1]));
    $('white').min = low; $('white').max = high;
    ramp('whiteRow', x => whiteOf(low + x * (high - low)));
  }
  if (Date.now() < choosing || paintPump.busy) return;
  if (l.color) picked = l.color;
  if (l.k) $('white').value = l.k;
  showPicked(css(l), !!l.color);
}

const swatch = (kind, name, color, change) => {
  const b = press('swatch', undefined, () => choose(change));
  b.dataset.kind = kind; b.style.setProperty('--c', color); b.setAttribute('aria-label', name); b.title = name;
  return b;
};
$('swatches').append(...COLORS.map(([n, h, s]) => swatch('color', n, tint({h, s}), {color: {h, s}})), ...WHITES.map(([n, k, c]) => swatch('white', n, c, {k})));
$('hue').addEventListener('input', () => choose({color: {h: Number($('hue').value), s: Math.max(picked.s, 1)}}));
$('sat').addEventListener('input', () => choose({color: {h: picked.h, s: Number($('sat').value)}}));
$('white').addEventListener('input', () => choose({k: Number($('white').value)}));
$('blink').addEventListener('click', () => command('set', {id: target, blink: true}, target));
$('loop').addEventListener('click', () => { const l = light(target); if (l) command('set', {id: target, loop: !l.loop}, target); });
{
  // A tap places the color. A mouse can drag it; a finger on the display drops it where it lifts.
  let on = false;
  const at = e => {
    const box = $('wheel').getBoundingClientRect(), x = e.clientX - box.left - box.width / 2, y = e.clientY - box.top - box.height / 2;
    choose({color: {h: Math.round((Math.atan2(y, x) * 180 / Math.PI + 360) % 360), s: Math.round(Math.min(1, Math.hypot(x, y) / (box.width / 2)) * 100)}});
  };
  $('wheel').addEventListener('pointerdown', e => { on = true; if (e.isTrusted) $('wheel').setPointerCapture(e.pointerId); at(e); });
  $('wheel').addEventListener('pointermove', e => { if (on) { $('wheel').classList.add('dragging'); at(e); } });
  document.addEventListener('pointerup', e => { if (on) at(e); on = false; $('wheel').classList.remove('dragging'); });
  document.addEventListener('pointercancel', () => { on = false; $('wheel').classList.remove('dragging'); });
}

// ---- The page ----

// Replace children only when they differ, so a touch in progress keeps its element,
// and slide the ones that moved.
function place(parent, nodes) {
  if (nodes.length === parent.children.length && nodes.every((n, i) => parent.children[i] === n)) return;
  const before = calm.matches ? null : new Map([...parent.children].map(n => [n, n.getBoundingClientRect()]));
  parent.replaceChildren(...nodes);
  if (before?.size) for (const n of nodes) {
    const was = before.get(n), now = n.getBoundingClientRect();
    if (was && (was.left !== now.left || was.top !== now.top)) n.animate([{transform: `translate(${was.left - now.left}px,${was.top - now.top}px)`}, {transform: 'none'}], {duration: 380, easing: 'cubic-bezier(.22,.9,.28,1)'});
  }
  for (const t of tiles.values()) if (t.drag && t.el.isConnected) t.sync();
}

function go(id) { room = id; $('board').scrollTo(0, 0); $('strip').scrollTo(0, 0); $('page').scrollTo(0, 0); render(); }

let tabKey = '', noticeKey = '', stripKey = '', pageKey = '', masterHeld = 0;
const masterPump = pump(v => command('room', {id: room, bri: v}), 250);

function drawTabs(missing) {
  const list = [{id: '*', name: 'All'}, ...rooms()];
  if (data.scenes?.length) list.push({id: 'scenes', name: 'Scenes'});
  if (missing.length) list.push({id: 'lost', name: `Unreachable ${missing.length}`, quiet: true});
  if (!list.some(r => r.id === room)) room = '*';
  const key = JSON.stringify([room, list.map(r => [r.id, r.name])]);
  if (key !== tabKey) {
    tabKey = key;
    $('tabs').replaceChildren($('marker') || marker, ...list.map(r => {
      const b = press('tab' + (r.quiet ? ' quiet' : ''), r.name, () => go(r.id));
      b.setAttribute('aria-pressed', String(r.id === room));
      return b;
    }));
    const on = $('tabs').querySelector('[aria-pressed=true]');
    marker.style.width = on.offsetWidth + 'px';
    marker.style.transform = `translateX(${on.offsetLeft}px)`;
    marker.style.opacity = 1;
  }
}
const marker = $('marker');

function drawNotices() {
  const live = data.sources.filter(s => ['pair', 'pairing', 'error'].includes(s.state)).map(s => ({...s, key: `${s.i} ${s.state} ${s.error}`}));
  // A dismissed message may return only after its connection has worked or changed.
  for (const k of dismissed) if (!live.some(s => s.key === k)) dismissed.delete(k);
  const shownNow = live.filter(s => !dismissed.has(s.key)), key = JSON.stringify(shownNow);
  if (key === noticeKey) return;
  noticeKey = key;
  $('notices').replaceChildren(...shownNow.map(s => {
    const label = s.name || `${{hue: 'Hue Bridge', govee: 'Govee', nest: 'Nest'}[s.kind]}${s.kind === 'hue' ? ' at ' + s.host : ''}`;
    const n = make('div', 'notice' + (s.state === 'error' || s.error ? '' : ' calm'));
    n.append(make('p', '', s.state === 'pairing' ? `Press the round button on the ${label} now.` : s.state === 'pair' && !s.error ? `${label} is not paired. Tap Pair, then press its round button.` : `${label}: ${s.error}`));
    if (s.state === 'pair') n.append(button('Pair', () => command('pair', {i: s.i})));
    if (s.state === 'error') n.append(button('Try again', () => command('refresh', {})));
    if (s.state !== 'pairing') n.append(button('Dismiss', () => { dismissed.add(s.key); render(); }));
    return n;
  }));
}

function drawPage(missing) {
  const key = JSON.stringify(room === 'scenes' ? [room, sceneRooms().map(r => [r.name, r.scenes])] : [room, missing]);
  if (key === pageKey) return;
  pageKey = key;
  if (room === 'scenes') {
    $('page').replaceChildren(...sceneRooms().map(r => {
      const g = make('div', 'group'), wrap = make('div', 'wrap');
      wrap.append(...r.scenes.map(sceneCard));
      g.append(make('h2', '', r.name), wrap);
      return g;
    }));
  } else {
    const hint = make('div', 'hint');
    hint.append(make('p', '', 'These have no power or no signal. Check the wall switch first. Each one returns to its room by itself.'), button('Look again', () => command('refresh', {})));
    $('page').replaceChildren(hint, ...missing.map(l => { const n = make('div', 'lost'); n.append(make('b', '', l.name), make('span', '', l.where)); return n; }));
  }
}

function render() {
  if (!data) return;
  document.body.classList.toggle('across', !upright());
  for (const [id, t] of tiles) if (t.up !== upright() || !light(id)) { if (t.drag) sizes.unobserve(t.drag); tiles.delete(id); }
  const missing = lost();
  drawTabs(missing);
  drawNotices();

  const special = room === 'scenes' || room === 'lost', list = special ? [] : visible(), lit = list.filter(l => l.on);
  $('page').hidden = !special;
  if (special) drawPage(missing); else pageKey = '';
  $('master').hidden = !list.length;
  $('summary').textContent = `${lit.length} of ${list.length} on`;
  $('roomColor').hidden = !list.some(l => l.can.color || l.can.k);
  $('roomColor').style.setProperty('--c', css(lit.find(l => l.color) || lit[0] || {}));
  if (Date.now() > masterHeld && !masterPump.busy) {
    const v = lit.length ? Math.round(lit.reduce((n, l) => n + (l.bri || 100), 0) / lit.length) : 0;
    $('roomBar').style.setProperty('--v', v);
    $('roomRange').value = v;
  }

  const strip = special || room === '*' ? [] : (data.scenes || []).filter(s => s.room === room), key = JSON.stringify(strip);
  if (key !== stripKey) { stripKey = key; const {scrollLeft: x, scrollTop: y} = $('strip'); $('strip').replaceChildren(...strip.map(sceneCard)); $('strip').scrollTo(x, y); }

  const heat = room === '*' ? climates().map(drawClimate) : [];
  $('stage').hidden = special;
  document.body.classList.toggle('one', !special && room !== '*');
  place($('board'), [...heat, ...list.map(drawTile)]);
  for (const t of tiles.values()) if (t.drag && t.el.isConnected && !t.el.classList.contains('live')) t.sync();

  const nothing = !special && !list.length && !heat.length;
  if (nothing) $('stage').hidden = true;
  $('loading').hidden = !nothing || !data.sources.some(s => s.state === 'loading');
  $('empty').hidden = !nothing || !$('loading').hidden || data.sources.some(s => s.state !== 'ok');
  $('empty').textContent = missing.length ? 'None of your lights can be reached right now. Open Unreachable to see them.' : 'No lights found. Add them in the Hue or Govee Home app first.';
  drawPicker();
}

$('roomOn').addEventListener('click', () => command('room', {id: room, on: true}));
$('roomOff').addEventListener('click', () => command('room', {id: room, on: false}));
$('roomColor').addEventListener('click', () => openPicker('room', $('roomColor')));
$('roomRange').addEventListener('input', () => {
  masterHeld = Date.now() + 900;
  $('roomBar').style.setProperty('--v', $('roomRange').value);
  masterPump.push(Number($('roomRange').value));
});

let stopped = '';
Dashledge.onData(({data: d, error}) => {
  if (d?.sources) data = {...d, rooms: d.rooms.map(r => ({...r, lights: r.lights.map(l => ({...l, govee: r.kind === 'govee'}))}))};
  if (error && error !== stopped) toast('Lights stopped working: ' + error);
  stopped = error || '';
  render();
});
Dashledge.subscribe(state => { settings = state?.settings || {}; render(); });
