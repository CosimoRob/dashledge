const $ = id => document.getElementById(id);
const make = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt !== undefined) n.textContent = txt; return n; };
const press = (cls, txt, fn) => { const b = make('button', cls, txt); b.type = 'button'; b.addEventListener('click', fn); return b; };
const button = (txt, fn) => press('f-button', txt, fn);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const limit = (v, low, high) => Math.min(high, Math.max(low, v));
const rest = ms => new Promise(r => setTimeout(r, ms));
const T = [100, 161.803, 261.803, 423.607, 685.41], ARRIVE = 'cubic-bezier(.16,1,.3,1)';

let data = null, settings = {};
const tiles = new Map(), errors = new Map(), dismissed = new Set();

// Where the last touch was, as a part of the page's width: changes spread out from there.
let origin = 0;
addEventListener('pointerdown', e => { origin = e.clientX / innerWidth; }, true);
const spread = el => { const b = el.getBoundingClientRect(); return Math.min(T[3], Math.abs((b.left + b.width / 2) / innerWidth - origin) * T[4]); };

const speaker = id => data?.speakers.find(s => s.id === id);
const hidden = s => (settings.hidden || []).includes('*') || (settings.hidden || []).includes(s.id);
const visible = () => (data?.speakers || []).filter(s => !hidden(s));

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

// ---- One speaker ----

// The tile's size on Dashledge's reference canvas, whatever the display scales it by.
const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;
const size = () => ({w: innerWidth / scale(), h: innerHeight / scale()});
// A short tile has no height for faders, so they lie down.
const upright = () => settings.sliders !== 'horizontal' && size().h >= 330;

function tile(id) {
  const t = {id, el: make('article', 'light'), track: make('div', 'track'), fill: make('i', 'fill'), cap: make('i', 'cap'), level: make('span', 'level'), name: make('p', 'name'), value: 0, limit: 100, up: upright()};
  const keys = make('div', 'keys');
  t.power = press('f-switch', undefined, async () => {
    if (t.switching || !speaker(id)) return;
    // The switch answers the finger at once; the speaker takes a few seconds.
    const on = t.power.getAttribute('aria-checked') !== 'true';
    t.switching = true;
    t.power.setAttribute('aria-checked', String(on));
    t.el.classList.toggle('on', on);
    const reply = await command('switch', {id, on}, id);
    t.switching = false;
    render();
    if (reply?.pair) openPair(id);
  });
  t.power.setAttribute('role', 'switch');
  t.power.append(make('i'));
  keys.append(t.power);
  t.track.append(t.fill, t.cap, t.level);
  t.pump = pump(vol => command('set', {id, vol}, id), 160);
  // The finger's value shows at once; the speaker follows.
  t.touch = v => {
    v = Math.min(v, t.limit);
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
  t.level.textContent = v + '%';
  // The figure sits in the fill, or just above it when there is too little to sit in.
  const u = scale(), high = t.track.clientHeight * v / 100, sits = t.up ? high > 38 * u : t.track.clientWidth * v / 100 > 84 * u;
  t.el.classList.toggle('lit', sits);
  if (t.up) t.level.style.setProperty('--rise', sits ? 0 : high);
  Glow.set(t.id, themeColor('--f-accent'), t.el.classList.contains('on') ? v / 100 : 0);
  if (t.drag) { t.drag.setAttribute('aria-valuenow', v); t.drag.setAttribute('aria-valuetext', t.level.textContent); }
}

function bar(t) {
  t.range = make('input');
  Object.assign(t.range, {type: 'range', min: 0, max: 100, step: 1});
  t.range.dataset.edgeRange = '';
  t.range.addEventListener('input', () => { t.touch(Number(t.range.value)); t.range.value = t.value; });
  t.track.append(t.range);
  t.control = t.range;
}

// Dashledge's own sliders follow a finger sideways only, and drags on the display carry no
// pointermove. What does follow a finger up and down is a scrolling box, so a fader is one:
// its content is taller by the speaker's limit, and how far it is scrolled is the level. The
// scrolling ends at the limit, so a finger can't drag past it.
function fader(t) {
  const d = t.drag = t.control = make('div', 'drag');
  d.append(t.length = make('i'));
  d.tabIndex = 0;
  for (const [k, v] of Object.entries({role: 'slider', 'aria-orientation': 'vertical', 'aria-valuemin': 0, 'aria-valuemax': 100})) d.setAttribute(k, v);
  const room = () => d.scrollHeight - d.clientHeight;
  t.sync = () => {
    const top = Math.round(t.value / 100 * d.clientHeight);
    if (Math.abs(d.scrollTop - top) >= 1) { t.expect = top; d.scrollTop = top; }
  };
  d.addEventListener('scroll', () => {
    if (t.expect !== undefined && Math.abs(d.scrollTop - t.expect) < 2) { t.expect = undefined; return; }
    t.expect = undefined;
    if (room() > 0) t.touch(Math.round(limit(d.scrollTop / d.clientHeight, 0, 1) * 100));
  });
  const place = v => { v = limit(Math.round(v), 0, t.limit); t.touch(v); t.sync(); };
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
  // A wheel over the board moves the board, not whatever speaker is under it.
  d.addEventListener('wheel', e => { e.preventDefault(); $('board').scrollLeft += e.deltaX || e.deltaY; }, {passive: false});
  d.addEventListener('keydown', e => {
    const by = {ArrowUp: 5, ArrowRight: 5, ArrowDown: -5, ArrowLeft: -5, PageUp: 20, PageDown: -20, Home: -100, End: 100}[e.key];
    if (by) { e.preventDefault(); place(t.value + by); }
  });
  t.track.append(d);
  sizes.observe(d);
}
const sizes = new ResizeObserver(entries => { for (const e of entries) for (const t of tiles.values()) if (t.drag === e.target && !t.el.classList.contains('live')) { paint(t, t.value); t.sync(); } });

function drawTile(s) {
  let t = tiles.get(s.id);
  if (!t) tiles.set(s.id, t = tile(s.id));
  const error = errors.get(s.id);
  t.name.textContent = error?.message || (s.busy ? 'Turning on' : s.name);
  t.name.classList.toggle('fail', !!error);
  t.name.title = s.name;
  if (!t.switching) { t.power.setAttribute('aria-checked', String(s.on)); t.el.classList.toggle('on', s.on || s.busy); }
  t.power.setAttribute('aria-label', s.name);
  t.control.setAttribute('aria-label', 'Volume of ' + s.name);
  t.limit = s.limit;
  t.cap.hidden = s.limit >= 100;
  t.cap.style.setProperty('--limit', s.limit);
  if (t.drag) { t.length.style.height = 100 + s.limit + '%'; t.drag.setAttribute('aria-valuemax', s.limit); }
  if (Date.now() > (t.held || 0) && !t.pump.busy) {
    paint(t, s.vol);
    if (t.range) t.range.value = t.value;
  }
  return t.el;
}

// ---- Groups ----

async function play(g) {
  const reply = await command('group', {id: g.id});
  if (reply?.note) toast(reply.note);
}
function groupCard(g, order = 0) {
  const b = press('scene', undefined, () => play(g)), bars = make('span', 'bars');
  if (!document.querySelector(`[data-group="${CSS.escape(g.id)}"]`)) b.classList.add('enter');
  b.dataset.group = g.id;
  b.style.setProperty('--i', order);
  for (const vol of Object.values(g.levels)) { const i = make('i'); i.style.setProperty('--v', vol); bars.append(i); }
  b.append(bars, make('span', '', g.name));
  b.setAttribute('aria-pressed', String(g.active));
  return b;
}
async function saveGroup() {
  if (!data.speakers.some(s => s.on)) return toast('Turn on the speakers for this group first.');
  const name = await ask('Name this group', '');
  if (name) command('save', {name});
}
async function ask(title, value) {
  try { return (await Dashledge.keyboard.open({title, value, actionLabel: 'Save'}))?.trim() || null; }
  catch (e) { toast(e?.message || 'The keyboard did not open.'); return null; }
}

// ---- Pairing ----

let pairing = null, code = '', pairBusy = false;
function drawPair(hint) {
  if (hint) $('pairHint').textContent = hint;
  $('code').textContent = code.padEnd(4, '·');
  for (const b of $('pad').children) b.disabled = pairBusy;
  $('pairAgain').disabled = pairBusy;
  $('pairGo').disabled = pairBusy || code.length < 4;
}
const SHOWN = 'Type the code now on its screen.';
function openPair(id) {
  if ($('pair').open) return;
  pairing = id; code = ''; pairBusy = false;
  $('pairName').textContent = 'Pair ' + (speaker(id)?.name || 'this speaker');
  drawPair(SHOWN);
  $('setup').close();
  $('pair').showModal();
  $('pairName').focus();
}
function type(key) {
  if (pairBusy) return;
  code = key === 'back' ? code.slice(0, -1) : (code + key).slice(0, 8);
  drawPair();
}
// One request at a time: each one can change the code on the screen.
async function pairStep(name, args, wait) {
  const id = pairing;
  pairBusy = true; drawPair(wait);
  let reply, problem = '';
  try { reply = await Dashledge.command(name, {id, ...args}); } catch (e) { problem = e?.message || 'That did not work.'; }
  if (pairing !== id) return;
  pairBusy = false; code = '';
  if (problem || reply?.pair) return drawPair(problem || SHOWN);
  $('pair').close();
  toast((speaker(id)?.name || 'The speaker') + ' is paired and on.');
}
for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']) $('pad').append(button(k, () => type(k)));
{ const b = button('⌫', () => type('back')); b.setAttribute('aria-label', 'Delete a digit'); $('pad').append(b); }
const sendCode = () => { if (!pairBusy && code.length >= 4) pairStep('pair', {pin: code}, 'Pairing'); };
$('pairGo').addEventListener('click', sendCode);
$('pairAgain').addEventListener('click', () => pairStep('switch', {on: true}, 'Asking for a new code'));
$('pairCancel').addEventListener('click', () => $('pair').close());
$('pair').addEventListener('close', () => { pairing = null; code = ''; });
$('pair').addEventListener('keydown', e => {
  if (/^\d$/.test(e.key)) type(e.key);
  else if (e.key === 'Backspace') type('back');
  else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') sendCode();
});

// ---- Timing ----

let timed = null, ms = 0, timingTimer = 0, timingBusy = false;
const inWords = v => (v ? `${Math.abs(v)} ms ${v < 0 ? 'earlier' : 'later'}` : 'No correction');
function drawTiming() {
  $('timingNow').textContent = inWords(ms) + (timingTimer || timingBusy ? ' …' : '');
  for (const b of $('timingSteps').children) b.disabled = Math.abs(limit(ms + b.by, -1000, 1000) - ms) < 1;
}
function openTiming(id) {
  timed = id; ms = speaker(id).offset;
  $('timingName').textContent = 'Timing of ' + speaker(id).name;
  drawTiming();
  $('timing').showModal();
  $('timingName').focus();
}
// Several quick taps become one change, since each one reconnects the speaker.
async function applyTiming() {
  timingTimer = 0;
  if (timingBusy) return;
  const id = timed;
  timingBusy = true; drawTiming();
  while (timed === id && speaker(id) && ms !== speaker(id).offset && !timingTimer) if (!(await command('timing', {id, ms}))) { ms = speaker(id)?.offset ?? 0; break; }
  timingBusy = false; drawTiming();
}
for (const [label, by] of [['Earlier 50', -50], ['Earlier 10', -10], ['Later 10', 10], ['Later 50', 50]]) {
  const b = button(label, () => { ms = limit(ms + by, -1000, 1000); clearTimeout(timingTimer); timingTimer = setTimeout(applyTiming, 900); drawTiming(); });
  b.by = by;
  $('timingSteps').append(b);
}
$('timingClose').addEventListener('click', () => $('timing').close());
// Leaving early keeps the last change.
$('timing').addEventListener('close', () => {
  if (timingTimer) { clearTimeout(timingTimer); timingTimer = 0; command('timing', {id: timed, ms}); }
  timed = null;
});

// ---- Set up ----

let setupKey = '';
function drawSetup() {
  if (!$('setup').open) return;
  const key = JSON.stringify([data.groups, data.speakers.map(s => [s.id, s.name, s.own, s.limit, s.solo, s.offset, hidden(s)])]);
  if (key === setupKey) return;
  setupKey = key;
  $('groupRows').replaceChildren(...data.groups.map(g => {
    const row = make('div', 'row');
    let sure = false;
    const gone = button('Delete', () => {
      if (sure) return command('forget', {id: g.id});
      sure = true; gone.textContent = 'Tap again to delete';
      setTimeout(() => { sure = false; gone.textContent = 'Delete'; }, 3000);
    });
    row.append(make('b', '', g.name), button('Play', () => play(g)),
      button('Update to what is on now', async () => { if (await command('save', {id: g.id})) toast(g.name + ' updated.'); }),
      button('Rename', async () => { const name = await ask('Rename this group', g.name); if (name) command('save', {id: g.id, name}); }), gone);
    return row;
  }), button('Save what is on as a group', saveGroup));
  $('speakerRows').replaceChildren(...data.speakers.map(s => {
    const row = make('div', 'row'), title = make('b', '', s.name), steps = make('div', 'stepper'), solo = make('label', 'solo');
    if (s.own !== s.name || hidden(s)) title.append(' ', make('small', '', [s.own !== s.name && s.own, hidden(s) && 'hidden'].filter(Boolean).join(', ')));
    const move = by => command('speaker', {id: s.id, limit: limit(s.limit + by, 5, 100)});
    const less = button('−', () => move(-5)), more = button('+', () => move(5));
    less.disabled = s.limit <= 5; more.disabled = s.limit >= 100;
    less.setAttribute('aria-label', `Lower the limit of ${s.name}`); more.setAttribute('aria-label', `Raise the limit of ${s.name}`);
    steps.append(less, make('strong', '', s.limit + '%'), more);
    const only = press('f-switch', undefined, () => command('speaker', {id: s.id, solo: !s.solo}));
    only.setAttribute('role', 'switch'); only.setAttribute('aria-checked', String(s.solo)); only.setAttribute('aria-label', `${s.name}: one at a time`);
    only.append(make('i'));
    solo.append(make('small', '', 'One at a time'), only);
    row.append(title, button('Rename', async () => { const name = await ask('Name this speaker', s.name); if (name) command('speaker', {id: s.id, name}); }), button(s.offset ? 'Timing ' + (s.offset < 0 ? '−' : '+') + Math.abs(s.offset) : 'Timing', () => openTiming(s.id)), solo, steps);
    return row;
  }));
}
function openSetup() {
  setupKey = '';
  if (!$('setup').open) $('setup').showModal();
  drawSetup();
  $('setupName').focus();
}
$('open').addEventListener('click', openSetup);
$('showGroups').addEventListener('click', openSetup);
$('setupClose').addEventListener('click', () => $('setup').close());
$('setup').addEventListener('click', e => { if (e.target === $('setup')) $('setup').close(); });
$('look').addEventListener('click', () => Dashledge.settings.open().catch(e => toast(e.message)));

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

// Speakers that come into view fill from nothing.
let board = '';
function arrive(list) {
  const key = String(upright());
  if (key === board || !list.length) return;
  board = key;
  if (calm.matches) return;
  for (const s of list) {
    const t = tiles.get(s.id), delay = spread(t.el);
    if (t.el.getBoundingClientRect().left > innerWidth) continue;
    t.el.animate([{opacity: 0, transform: 'translateY(27.416px)'}, {}], {duration: T[3], delay: delay * .618, easing: ARRIVE, fill: 'backwards'});
    t.fill.animate([{transform: t.up ? 'translateY(100%)' : 'translateX(-100%)'}, {}], {duration: T[4], delay, easing: ARRIVE, fill: 'backwards'});
  }
}

// Each speaker that is on glows from where its fader stands.
function shine(list) {
  const rgb = themeColor('--f-accent');
  Glow.show(list.map(s => {
    const t = tiles.get(s.id), b = t.track.getBoundingClientRect();
    return {id: s.id, rgb, level: t.el.classList.contains('on') ? t.value / 100 : 0, x: (b.left + b.width / 2) / innerWidth, y: (b.top + b.height * (t.up ? .72 : .5)) / innerHeight,
      sx: limit(.42 / Math.sqrt(list.length), .05, .26), sy: Math.max(.3, b.height / innerHeight * .75)};
  }));
}
function themeColor(name) {
  const c = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
}

// Faders fill the board: one row while they are wide enough, then two, then whole pages of them.
function fit(count) {
  const board = $('board'), u = scale(), gap = parseFloat(getComputedStyle(board).columnGap) || 0;
  const least = 90 * u, best = 176 * u, one = !document.body.classList.contains('narrow');
  board.style.removeProperty('--col');
  if (!upright() || !count) { $('pager').hidden = true; document.body.classList.remove('two'); return; }
  $('pager').hidden = true;
  const stage = $('stage').clientWidth, room = one && $('strip').children.length ? stage * .618 : stage;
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

addEventListener('resize', () => render());

let noticeKey = '';
function drawNotices() {
  const live = data.sources.filter(s => s.state === 'error').map(s => ({...s, key: s.kind + s.error}));
  if (data.mac?.error) live.push({kind: 'helper', error: data.mac.error, key: 'mac' + data.mac.error});
  // A dismissed message may return only after its connection has worked or changed.
  for (const k of dismissed) if (!live.some(s => s.key === k)) dismissed.delete(k);
  const now = live.filter(s => !dismissed.has(s.key)), key = JSON.stringify(now);
  if (key === noticeKey) return;
  noticeKey = key;
  $('notices').replaceChildren(...now.map(s => {
    const n = make('div', 'notice');
    n.append(make('p', '', s.error), button('Try again', () => command('refresh', {})), button('Dismiss', () => { dismissed.add(s.key); render(); }));
    return n;
  }));
}

let stripKey = '', offered = '', masterHeld = 0, macBusy = false;
const masterPump = pump(vol => command('master', {vol}), 160);
function drawMaster(v) {
  const {most} = data.master, box = $('masterBar'), cap = box.querySelector('.cap');
  box.style.setProperty('--v', v);
  box.querySelector('.level').textContent = v + '%';
  box.classList.toggle('lit', box.clientWidth * v / 100 > 70 * scale());
  cap.hidden = most >= 100;
  cap.style.setProperty('--limit', most);
}

function render() {
  if (!data) return;
  const {w, h} = size(), body = document.body.classList;
  const root = document.documentElement.dataset, glow = {off: 0, soft: .55}[settings.glow] ?? 1;
  root.theme = settings.theme || 'midnight';
  root.corners = settings.corners || 'soft';
  root.glow = glow ? 'on' : 'off';
  Glow.theme(themeColor('--f-bg'), root.theme !== 'midnight', glow);
  body.toggle('across', !upright());
  body.toggle('low', h < 330);
  body.toggle('narrow', w < 760 && h >= 330);
  body.toggle('stack', w < 1000 && h >= 330);
  for (const [id, t] of tiles) if (t.up !== upright() || !speaker(id)) { if (t.drag) sizes.unobserve(t.drag); tiles.delete(id); }
  drawNotices();

  const list = visible(), on = data.speakers.filter(s => s.on), away = on.filter(hidden).length;
  $('master').hidden = !data.speakers.length;
  $('summary').textContent = !data.speakers.length ? '' : on.length ? `${on.length} on${away ? `, ${away} hidden` : ''} · ${data.playing ? 'Playing' : 'Nothing playing'}` : 'All off';
  $('allOff').disabled = !on.length;
  $('masterRange').disabled = !on.length;
  if (Date.now() > masterHeld && !masterPump.busy) { drawMaster(data.master.value); $('masterRange').value = data.master.value; }
  $('macSwitch').hidden = !data.mac;
  if (data.mac && !macBusy) $('macOn').setAttribute('aria-checked', String(data.mac.on));

  const slots = body.contains('narrow') ? Math.max(2, Math.floor(w / 150)) : Infinity, key = JSON.stringify([data.groups, slots]);
  if (key !== stripKey) {
    stripKey = key;
    const cards = data.groups.map(groupCard), room = slots - 1;
    $('strip').replaceChildren(...(cards.length > room ? [...cards.slice(0, room), button('More', openSetup)] : [...cards, button('Save group', saveGroup)]));
  }
  $('strip').hidden = !data.speakers.length;

  place($('board'), list.map(drawTile));
  $('stage').hidden = !data.speakers.length;
  const waiting = !data.speakers.length && data.sources.some(s => s.kind === 'owntone' && s.state === 'loading');
  $('loading').hidden = !waiting;
  $('empty').hidden = waiting || !!list.length || data.sources.some(s => s.kind === 'owntone' && s.state === 'error');
  $('empty').textContent = !data.sources.some(s => s.kind === 'owntone') ? 'Add an OwnTone connection to this widget first.' : data.speakers.length ? 'Every speaker is hidden. Open Set up to show some.' : 'No speakers found. Check that they have power and are on this network.';
  if (!$('empty').hidden) $('stage').hidden = true;
  // Last, once everything that shares the page has its size.
  if (!$('stage').hidden) fit(list.length);
  for (const t of tiles.values()) if (t.el.isConnected && !t.el.classList.contains('live')) { paint(t, t.value); t.sync?.(); }
  drawSetup();
  arrive(list);
  shine($('stage').hidden ? [] : list);

  // The names to choose from in this placement's settings.
  const options = data.speakers.map(s => ({value: s.id, label: s.name})), offer = JSON.stringify(options);
  if (options.length && offer !== offered) { offered = offer; Dashledge.settings.offer('hidden', options).catch(() => { offered = ''; }); }
}
{
  let sliding = 0;
  $('board').addEventListener('scroll', () => { clearTimeout(sliding); sliding = setTimeout(() => { if (data && !$('stage').hidden) shine(visible()); }, 90); });
}

$('allOff').addEventListener('click', () => command('off', {}));
$('macOn').addEventListener('click', async () => {
  if (macBusy) return;
  const on = $('macOn').getAttribute('aria-checked') !== 'true';
  macBusy = true;
  $('macOn').setAttribute('aria-checked', String(on));
  await command('mac', {on});
  macBusy = false;
  render();
});
$('masterRange').addEventListener('input', () => {
  const v = Math.min(Number($('masterRange').value), data.master.most);
  $('masterRange').value = v;
  masterHeld = Date.now() + 900;
  drawMaster(v);
  masterPump.push(v);
});

let stopped = '';
Dashledge.onData(({data: d, error}) => {
  if (d?.sources) data = d;
  if (error && error !== stopped) toast('Speakers stopped working: ' + error);
  stopped = error || '';
  render();
});
Dashledge.subscribe(state => { settings = state?.settings || {}; render(); });
Dashledge.settings.onRefresh?.(() => { offered = ''; command('refresh', {}); render(); });

// A sheen for each fader, painted once into a picture.
{
  const c = document.createElement('canvas');
  c.width = 1; c.height = 96;
  const g = c.getContext('2d'), image = g.createImageData(1, 96);
  for (let y = 0; y < 96; y++) image.data.set(y < 48 ? [255, 255, 255, 62 * (1 - y / 48) ** 1.6] : [16, 25, 54, 46 * ((y - 48) / 48) ** 1.6], y * 4);
  g.putImageData(image, 0, 0);
  document.documentElement.style.setProperty('--sheen', `url(${c.toDataURL()})`);
}
// While the speakers are being found, the Aperture draws itself once: frame, construction, curve, point.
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
