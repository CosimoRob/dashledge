const $ = id => document.getElementById(id);
const make = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt !== undefined) n.textContent = txt; return n; };
const press = (cls, txt, fn) => { const b = make('button', cls, txt); b.type = 'button'; b.addEventListener('click', fn); return b; };
const button = (txt, fn) => press('f-button', txt, fn);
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
const rgbOf = l => (l.color ? [5, 3, 1].map(n => { const q = (n + l.color.h / 60) % 6; return 255 * (1 - l.color.s / 100 * Math.max(0, Math.min(q, 4 - q, 1))); }) : rgbText(whiteOf(l.k || 2700)));
const rgbText = c => (c[0] === '#' ? channels(c) : c.match(/[\d.]+/g).slice(0, 3).map(Number));
const T = [100, 161.803, 261.803, 423.607, 685.41], ARRIVE = 'cubic-bezier(.16,1,.3,1)';
// Where the last touch was, as a part of the page's width: changes spread out from there.
let origin = 0;
addEventListener('pointerdown', e => { origin = e.clientX / innerWidth; }, true);
const spread = el => { const b = el.getBoundingClientRect(); return Math.min(T[3], Math.abs((b.left + b.width / 2) / innerWidth - origin) * T[4]); };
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

// The tile's size on Dashledge's reference canvas, whatever the display scales it by.
const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;
const size = () => ({w: innerWidth / scale(), h: innerHeight / scale()});
// A short tile has no height for faders, so its lights lie down.
const upright = () => settings.sliders !== 'horizontal' && size().h >= 330;

function tile(id) {
  const t = {id, el: make('article', 'light'), track: make('div', 'track'), fill: make('i', 'fill'), level: make('span', 'level'), name: make('p', 'name'), value: 0, up: upright()};
  const keys = make('div', 'keys');
  t.power = press('f-switch', undefined, () => {
    const l = light(id);
    if (!l) return;
    // The light answers the finger at once; the next reading confirms it.
    const on = t.power.getAttribute('aria-checked') !== 'true';
    t.held = Date.now() + 900;
    t.power.setAttribute('aria-checked', String(on));
    t.el.style.setProperty('--wait', '0ms');
    paint(t, on ? l.bri || 100 : 0);
    if (on) Glow.pulse(id);
    command('set', {id, on}, id).then(() => setTimeout(render, 950));
  });
  t.power.setAttribute('role', 'switch');
  t.power.append(make('i'));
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
  t.el.classList.toggle('on', v > 0);
  // The figure sits in the light's color, or just above it when there is too little to sit in.
  const u = scale(), high = t.track.clientHeight * v / 100, sits = t.up ? high > 38 * u : t.track.clientWidth * v / 100 > 84 * u;
  t.el.classList.toggle('lit', v > 0 && sits);
  if (t.up) t.level.style.setProperty('--rise', v > 0 && !sits ? high : 0);
  const l = light(t.id);
  if (l) {
    const rgb = t.rgb || rgbOf(l);
    Glow.set(t.id, rgb, v / 100);
    // Deep colors take light figures.
    t.el.classList.toggle('deep', [.2126, .7152, .0722].reduce((n, k, i) => n + k * (rgb[i] / 255) ** 2.2, 0) < .2);
  }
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
const sizes = new ResizeObserver(entries => { for (const e of entries) for (const t of tiles.values()) if (t.drag === e.target && !t.el.classList.contains('live')) { paint(t, t.value); t.sync(); } });

function drawTile(l) {
  let t = tiles.get(l.id);
  if (!t) tiles.set(l.id, t = tile(l.id));
  const error = errors.get(l.id);
  t.name.textContent = error?.message || l.name;
  t.name.classList.toggle('fail', !!error);
  t.name.title = l.name;
  if (Date.now() > (t.held || 0)) t.power.setAttribute('aria-checked', String(l.on));
  t.power.setAttribute('aria-label', l.name);
  t.dot.setAttribute('aria-label', 'Color of ' + l.name);
  t.dot.hidden = !l.can.color && !l.can.k;
  t.control.setAttribute('aria-label', 'Brightness of ' + l.name);
  t.control.style.pointerEvents = l.can.bri ? '' : 'none';
  if (!(target && Date.now() < choosing)) { t.el.style.setProperty('--c', css(l)); t.rgb = rgbOf(l); }
  // After a scene, the levels change outward from the card that was tapped.
  t.el.style.setProperty('--wait', swept && t.el.isConnected ? spread(t.el) + 'ms' : '0ms');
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
    box.append(make('span', 'f-label', kind === 'heat' ? 'Heat to' : 'Cool to'), less, value, more);
    t.steppers[kind] = {box, value, less, more};
    sets.append(box);
  }
  top.append(t.b, t.small);
  const face = make('div', 'face');
  t.marks = dial(face);
  face.append(t.temp);
  t.el.append(top, face, sets, t.modes);
  return t;
}

const LOW = 10, HIGH = 290 / 9, MARKS = 61;   // 50 to 90 °F
function dial(face) {
  const box = make('div', 'dial'), marks = [], node = (tag, set) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in set) n.setAttribute(k, set[k]); return n; };
  const svg = node('svg', {viewBox: '0 0 214 214', 'aria-hidden': 'true'});
  for (let i = 0; i < MARKS; i++) marks.push(node('line', {x1: 107, x2: 107, y1: 5, y2: 21, transform: `rotate(${-130 + i * 260 / (MARKS - 1)} 107 107)`}));
  svg.append(...marks); box.append(svg); face.append(box);
  box.style.setProperty('--warm', WHITES[0][2]);
  return marks;
}
function turnDial(t, c, aims) {
  const at = v => (v === undefined ? null : Math.round(limit((v - LOW) / (HIGH - LOW), 0, 1) * (MARKS - 1)));
  const now = at(c.temp ?? LOW), heat = at(aims.heat), cool = at(aims.cool);
  t.marks.forEach((m, i) => {
    const warm = heat !== null && heat > now && i >= now && i <= heat, cold = cool !== null && cool < now && i <= now && i >= cool;
    m.classList.toggle('lit', warm || cold || i === now);
    m.classList.toggle('warm', warm);
    m.classList.toggle('aim', i === heat || i === cool);
    m.style.setProperty('--d', (warm || cold ? Math.min(Math.abs(i - now) * 24, T[3]) : 0) + 'ms');
  });
}
// Digits that change roll the way the number went.
function roll(el, text) {
  const was = el.dataset.text;
  if (was === text) return;
  el.dataset.text = text;
  const up = parseFloat(text) >= parseFloat(was), same = was?.length === text.length;
  el.replaceChildren(...[...text].map((ch, i) => {
    const cell = make('span', '', ch);
    if (!same || was[i] === ch || calm.matches) return cell;
    const now = make('i', '', ch), old = make('i', '', was[i]);
    now.style.cssText = 'display:inline-block;font-style:normal';
    old.style.cssText = 'position:absolute;left:0;top:0;font-style:normal';
    old.setAttribute('aria-hidden', 'true');
    cell.replaceChildren(now, old);
    now.animate([{transform: `translateY(${up ? 100 : -100}%)`}, {transform: 'none'}], {duration: T[3], easing: ARRIVE});
    old.animate([{transform: 'none'}, {transform: `translateY(${up ? -100 : 100}%)`}], {duration: T[3], easing: ARRIVE, fill: 'forwards'}).finished.then(() => old.remove(), () => {});
    return cell;
  }));
}

function drawClimate(c) {
  let t = climateTiles.get(c.i);
  if (!t) climateTiles.set(c.i, t = climateTile(c.i));
  const error = errors.get('c' + c.i);
  t.el.dataset.running = c.running || '';
  t.b.textContent = c.name;
  t.small.classList.toggle('fail', !!error);
  t.small.textContent = error?.message || {heating: 'Heating now', cooling: 'Cooling now', fan: 'Fan on', idle: 'Holding'}[c.running] || (c.mode === 'off' ? 'Off' : 'On');
  roll(t.temp, shown(c.temp) + '°');
  const aims = {};
  t.temp.setAttribute('aria-label', 'Now ' + shown(c.temp) + ' degrees');
  for (const kind of ['heat', 'cool']) {
    const s = t.steppers[kind], value = t.pending[kind] ?? c[kind];
    s.box.hidden = c[kind] === null || (c.mode !== kind && c.mode !== 'auto');
    if (!s.box.hidden) { aims[kind] = value; roll(s.value, shown(value) + '°'); }
    s.less.disabled = value <= c.limits[kind][0] + .01;
    s.more.disabled = value >= c.limits[kind][1] - .01;
  }
  turnDial(t, c, aims);
  const key = JSON.stringify([c.modes, c.mode]);
  if (key !== t.modeKey) {
    t.modeKey = key;
    t.modes.replaceChildren(...c.modes.map(m => {
      const b = press('f-tab', MODE[m], () => { clearTimeout(t.timer); t.timer = 0; t.pending = {}; t.send({mode: m}); });
      b.setAttribute('aria-pressed', String(m === c.mode));
      return b;
    }));
  }
  return t.el;
}

// ---- Scenes ----

async function recall(args, from, colors) {
  swept = true;
  const b = from?.getBoundingClientRect();
  if (b && colors?.length) Glow.wave((b.left + b.width / 2) / innerWidth, (b.top + b.height / 2) / innerHeight, colors.map(rgbText));
  await command('scene', args);
  setTimeout(() => { swept = false; }, 1500);
}
function sceneCard(s, order = 0) {
  const b = press('scene', undefined, () => recall({id: s.id}, b, s.colors)), colors = make('span', 'colors');
  // Only a card that was not on the page arrives; a refreshed one just changes.
  if (!document.querySelector(`[data-scene="${CSS.escape(s.id)}"]`)) b.classList.add('enter');
  b.dataset.scene = s.id;
  b.style.setProperty('--i', order);
  colors.style.padding = 0;
  for (const c of s.colors.length ? s.colors : ['var(--f-soft)']) { const i = make('i'); i.style.background = c; colors.append(i); }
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
  }) : [make('p', '', 'Loading')]));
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
  // The lights on the board and in the room take the color as it is chosen.
  for (const l of targetLights()) {
    const t = tiles.get(l.id);
    if (!t || target === 'room' && !l.on || !(change.color ? l.can.color : l.can.k)) continue;
    const next = change.color ? {color: change.color} : {k: change.k};
    t.el.style.setProperty('--c', css(next)); t.rgb = rgbOf(next);
    Glow.set(t.id, t.rgb, (t.value || 60) / 100);
  }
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

let nth = 0;
const swatch = (kind, name, color, change) => {
  const b = press('swatch', undefined, () => choose(change));
  b.dataset.kind = kind; b.style.setProperty('--i', nth++); b.style.setProperty('--c', color); b.setAttribute('aria-label', name); b.title = name;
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
    if (was && (was.left !== now.left || was.top !== now.top)) n.animate([{transform: `translate(${was.left - now.left}px,${was.top - now.top}px)`}, {transform: 'none'}], {duration: 423.607, easing: 'cubic-bezier(.16,1,.3,1)'});
  }
  for (const t of tiles.values()) if (t.drag && t.el.isConnected) t.sync();
}

// Lights that come into view fill from nothing, outward from the tap that brought them.
let board = '';
function arrive(list) {
  const key = room + '|' + upright();
  if (key === board) return;
  board = key;
  if (calm.matches) return;
  for (const l of list) {
    const t = tiles.get(l.id), delay = spread(t.el);
    if (t.el.getBoundingClientRect().left > innerWidth) continue;
    t.el.animate([{opacity: 0, transform: 'translateY(27.416px)'}, {}], {duration: T[3], delay: delay * .618, easing: ARRIVE, fill: 'backwards'});
    t.fill.animate([{transform: t.up ? 'translateY(100%)' : 'translateX(-100%)'}, {}], {duration: T[4], delay, easing: ARRIVE, fill: 'backwards'});
    if (l.on) setTimeout(() => Glow.pulse(l.id), delay);
  }
}

// Each light shines from where its fader stands. On the other pages they share the width.
function shine(list) {
  const here = room !== 'scenes' && room !== 'lost', all = (here ? list : unique(rooms().filter(r => !r.zone).flatMap(r => r.lights))).slice(0, 48);
  Glow.show(all.map((l, i) => {
    const t = here && tiles.get(l.id), b = t && t.el.isConnected ? t.track.getBoundingClientRect() : null;
    const at = b ? {x: (b.left + b.width / 2) / innerWidth, y: (b.top + b.height * (t.up ? .72 : .5)) / innerHeight} : {x: (i + .5) / all.length, y: 1};
    return {id: l.id, rgb: t?.rgb || rgbOf(l), level: t ? t.value / 100 : l.on ? (l.bri || 100) / 100 : 0, ...at, sx: limit(.42 / Math.sqrt(all.length), .05, .26), sy: b ? Math.max(.3, b.height / innerHeight * .75) : .8};
  }));
}
const themeColor = name => rgbText(getComputedStyle(document.documentElement).getPropertyValue(name).trim());

function go(id) { room = id; $('board').scrollTo(0, 0); $('strip').scrollTo(0, 0); $('page').scrollTo(0, 0); render(); }

let tabKey = '', noticeKey = '', stripKey = '', pageKey = '', masterHeld = 0;
const masterPump = pump(v => command('room', {id: room, bri: v}), 250);

// Every room is always one tap away: the tabs that fit, then the rest under More.
function drawTabs(missing) {
  const list = [{id: '*', name: 'All', first: 1}, ...rooms().map(r => ({id: r.id, name: r.name, note: `${r.lights.filter(l => l.on).length} of ${r.lights.length} on`}))];
  if (data.scenes?.length) list.push({id: 'scenes', name: 'Scenes', first: 1});
  if (missing.length) list.push({id: 'lost', name: `Unreachable ${missing.length}`, first: 1});
  if (!list.some(r => r.id === room)) room = '*';
  const width = $('tabs').clientWidth, key = JSON.stringify([room, width, scale(), fontsIn, list.map(r => [r.id, r.name])]);
  if (key !== tabKey && width) {
    tabKey = key;
    const tab = r => { const b = press('f-tab', r.name, () => go(r.id)); b.setAttribute('aria-pressed', String(r.id === room)); return b; };
    const more = press('f-tab', 'More', () => openPlaces(list)), all = list.map(tab);
    more.setAttribute('aria-haspopup', 'dialog');
    $('tabs').replaceChildren(marker, ...all, more);
    const gap = parseFloat(getComputedStyle($('tabs')).columnGap) || 0, wide = all.map(b => b.offsetWidth + gap), total = wide.reduce((n, w) => n + w, 0);
    if (total - gap <= width) more.remove();
    else {
      let left = width - more.offsetWidth;
      const keep = new Set(), order = list.map((r, i) => i).sort((x, y) => (list[y].id === room) - (list[x].id === room) || (list[y].first || 0) - (list[x].first || 0) || x - y);
      for (const i of order) { if (wide[i] > left) break; left -= wide[i]; keep.add(i); }
      all.forEach((b, i) => { if (!keep.has(i)) b.remove(); });
      more.textContent = `More ${list.length - keep.size}`;
      while ($('tabs').scrollWidth > width && $('tabs').children.length > 3) [...$('tabs').children].reverse().find(b => b !== more && b !== marker && b.getAttribute('aria-pressed') !== 'true').remove();
    }
    const on = $('tabs').querySelector('[aria-pressed=true]');
    marker.style.width = on.offsetWidth + 'px';
    marker.style.transform = `translateX(${on.offsetLeft}px)`;
    marker.style.opacity = 1;
  }
}
function openPlaces(list) {
  $('placesList').replaceChildren(...list.map(r => {
    const b = press('f-button', undefined, () => { $('places').close(); go(r.id); });
    b.append(make('span', '', r.name)); if (r.note) b.append(make('span', 'f-label', r.note));
    b.setAttribute('aria-pressed', String(r.id === room));
    return b;
  }));
  $('places').showModal();
  $('placesName').focus();
}
$('placesClose').addEventListener('click', () => $('places').close());
$('places').addEventListener('click', e => { if (e.target === $('places')) $('places').close(); });

// Faders fill the board: one row while they are wide enough, then two, then whole pages of them.
function fit(count) {
  const board = $('board'), u = scale(), gap = parseFloat(getComputedStyle(board).columnGap) || 0;
  const least = 90 * u, best = 176 * u, one = document.body.classList.contains('one') && !document.body.classList.contains('narrow');
  board.style.removeProperty('--col');
  if (!upright() || !count) { $('pager').hidden = true; document.body.classList.remove('two'); return; }
  $('pager').hidden = true;
  const stage = $('stage').clientWidth, room = one && $('strip').children.length ? stage * .618 : stage - ($('side').children.length && !(document.body.classList.contains('one')) ? $('side').offsetWidth + 17 * u : 0);
  const widthFor = (cols, space) => (space - gap * (cols - 1)) / cols;
  const tall = board.clientHeight >= 400 * u;
  let rows = 1, cols = count, w = widthFor(cols, room);
  if (w < least && tall) { rows = 2; cols = Math.ceil(count / 2); w = widthFor(cols, room); }
  if (w < least) {
    $('pager').hidden = false;
    const space = room - 61.5 * u, per = Math.max(1, Math.floor((space + gap) / (least + gap)));
    w = widthFor(per, space);
  }
  w = Math.floor(Math.min(w, best));
  document.body.classList.toggle('two', rows === 2);
  board.style.setProperty('--rows', rows);
  board.style.setProperty('--col', w + 'px');
  board.style.setProperty('--need', $('pager').hidden ? cols * (w + gap) - gap + 'px' : room - 61.5 * u + 'px');
  pagerState();
}
function pagerState() {
  const b = $('board');
  $('back').disabled = b.scrollLeft < 2;
  $('next').disabled = b.scrollLeft > b.scrollWidth - b.clientWidth - 2;
}
const turn = by => {
  const b = $('board'), gap = parseFloat(getComputedStyle(b).columnGap) || 0;
  b.scrollTo({left: Math.round(b.scrollLeft / (b.clientWidth + gap) + by) * (b.clientWidth + gap), behavior: calm.matches ? 'instant' : 'smooth'});
};
$('next').addEventListener('click', () => turn(1));
$('back').addEventListener('click', () => turn(-1));
$('board').addEventListener('scroll', pagerState);

let fontsIn = false;
document.fonts?.ready.then(() => { fontsIn = true; render(); });
addEventListener('resize', () => render());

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
  const {w, h} = size();
  const root = document.documentElement.dataset, glow = {off: 0, soft: .55}[settings.glow] ?? 1;
  root.theme = settings.theme || 'midnight';
  root.corners = settings.corners || 'soft';
  root.glow = glow ? 'on' : 'off';
  Glow.theme(themeColor('--f-bg'), root.theme !== 'midnight', glow);
  document.body.classList.toggle('tall', h - (w < 1200 ? 160 : 100) >= 400);
  document.body.classList.toggle('across', !upright());
  document.body.classList.toggle('low', h < 330);
  document.body.classList.toggle('narrow', w < 760 && h >= 330);
  document.body.classList.toggle('stack', w < 1200 && h >= 330);
  for (const [id, t] of tiles) if (t.up !== upright() || !light(id)) { if (t.drag) sizes.unobserve(t.drag); tiles.delete(id); }
  const missing = lost();
  if (room !== '*' && room !== 'scenes' && room !== 'lost' && !rooms().some(r => r.id === room)) room = '*';
  if (room === 'scenes' && !data.scenes?.length || room === 'lost' && !missing.length) room = '*';
  drawNotices();

  const special = room === 'scenes' || room === 'lost', list = special ? [] : visible(), lit = list.filter(l => l.on);
  $('page').hidden = !special;
  if (special) drawPage(missing); else pageKey = '';
  $('master').hidden = !list.length;
  $('summary').textContent = `${lit.length} of ${list.length} on`;
  $('roomColor').hidden = !list.some(l => l.can.color || l.can.k);
  drawTabs(missing);
  $('roomColor').style.setProperty('--c', css(lit.find(l => l.color) || lit[0] || {}));
  if (Date.now() > masterHeld && !masterPump.busy) {
    const v = lit.length ? Math.round(lit.reduce((n, l) => n + (l.bri || 100), 0) / lit.length) : 0;
    $('roomBar').style.setProperty('--v', v);
    $('roomRange').value = v;
  }

  const strip = special || room === '*' ? [] : (data.scenes || []).filter(s => s.room === room), slots = document.body.classList.contains('narrow') ? Math.max(2, Math.floor(w / 150)) : Infinity, key = JSON.stringify([strip, slots]);
  if (key !== stripKey) { stripKey = key; const {scrollLeft: x, scrollTop: y} = $('strip'); $('strip').replaceChildren(...(strip.length > slots ? [...strip.slice(0, slots - 1).map(sceneCard), button(`${strip.length - slots + 1} more`, () => go('scenes'))] : strip.map(sceneCard))); $('strip').scrollTo(x, y); }

  const heat = room === '*' ? climates().map(drawClimate) : [];
  $('stage').hidden = special;
  document.body.classList.toggle('one', !special && room !== '*');
  place($('side'), heat);
  const lights = list.map(drawTile);
  place($('board'), lights);

  for (const t of tiles.values()) if (t.drag && t.el.isConnected && !t.el.classList.contains('live')) t.sync();

  const nothing = !special && !list.length && !heat.length;
  if (nothing) $('stage').hidden = true;
  $('loading').hidden = !nothing || !data.sources.some(s => s.state === 'loading');
  $('empty').hidden = !nothing || !$('loading').hidden || data.sources.some(s => s.state !== 'ok');
  $('empty').textContent = missing.length ? 'None of your lights can be reached right now. Open Unreachable to see them.' : 'No lights found. Add them in the Hue or Govee Home app first.';
  // Last, once everything that shares the page has its size.
  if (!special) fit(list.length);
  for (const t of tiles.values()) if (t.el.isConnected && !t.el.classList.contains('live')) { const said = t.level.textContent; paint(t, t.value); t.level.textContent = said; t.sync?.(); }
  drawPicker();
  arrive(list);
  shine(list);
}
{
  let sliding = 0;
  $('board').addEventListener('scroll', () => { clearTimeout(sliding); sliding = setTimeout(() => { if (data && !$('stage').hidden) shine(visible()); }, 90); });
}

// A whole room turns on or off as one wave from the button.
function roomSwitch(on) {
  for (const l of visible()) {
    const t = tiles.get(l.id);
    if (!t || l.on === on) continue;
    const wait = spread(t.el);
    t.held = Date.now() + 1500;
    t.el.style.setProperty('--wait', wait + 'ms');
    t.power.setAttribute('aria-checked', String(on));
    paint(t, on ? l.bri || 100 : 0);
    if (on) setTimeout(() => Glow.pulse(l.id), wait);
  }
  command('room', {id: room, on}).then(() => setTimeout(render, 1550));
}
$('roomOn').addEventListener('click', () => roomSwitch(true));
$('roomOff').addEventListener('click', () => roomSwitch(false));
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

// A sheen for the light in each fader, painted once into a picture.
{
  const c = document.createElement('canvas');
  c.width = 1; c.height = 96;
  const g = c.getContext('2d'), image = g.createImageData(1, 96);
  for (let y = 0; y < 96; y++) image.data.set(y < 48 ? [255, 255, 255, 62 * (1 - y / 48) ** 1.6] : [16, 25, 54, 46 * ((y - 48) / 48) ** 1.6], y * 4);
  g.putImageData(image, 0, 0);
  document.documentElement.style.setProperty('--sheen', `url(${c.toDataURL()})`);
}
// While the lights are being found, the Aperture draws itself once: frame, construction, curve, point.
if (!calm.matches) for (const svg of document.querySelectorAll('.aperture svg')) {
  const [frame, lines, curve] = svg.querySelectorAll('rect,path'), point = svg.querySelector('circle');
  for (const [n, delay, duration] of [[frame, 0, T[4]], [lines, T[2], T[3]], [curve, T[3], T[4]]]) {
    n.setAttribute('pathLength', 1);
    n.style.strokeDasharray = 1;
    n.animate([{strokeDashoffset: 1}, {strokeDashoffset: 0}], {duration, delay, easing: 'cubic-bezier(.65,0,.35,1)', fill: 'backwards'});
  }
  point.style.transformBox = 'fill-box'; point.style.transformOrigin = 'center';
  point.animate([{transform: 'scale(0)'}, {transform: 'none'}], {duration: T[2], delay: T[3] + T[4], easing: ARRIVE, fill: 'backwards'});
}
