const $ = id => document.getElementById(id);
const make = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt !== undefined) n.textContent = txt; return n; };
const svg = (tag, set, txt) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in set) n.setAttribute(k, set[k]); if (txt !== undefined) n.textContent = txt; return n; };
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const limit = (v, low, high) => Math.min(high, Math.max(low, v));
const T = [100, 161.803, 261.803, 423.607, 685.41], ARRIVE = 'cubic-bezier(.16,1,.3,1)';
const none = v => v === null || v === undefined;

let data = null, settings = {}, sentKey = '', open = '', arrived = false;

// ---- Units. Readings arrive in °C, m/s, mm and hPa. ----
const metric = () => settings.units === 'metric';
const WIND = {mph: [2.23694, 'mph'], knots: [1.94384, 'knots'], kmh: [3.6, 'km/h'], ms: [1, 'm/s']};
const windUnit = () => WIND[settings.wind] || WIND.mph;
const show = {
  temp: v => (metric() ? v : v * 9 / 5 + 32), inTemp: v => (metric() ? v : v * 9 / 5 + 32), hum: v => v, inHum: v => v, uv: v => v, solar: v => v,
  wind: v => v * windUnit()[0], gust: v => v * windUnit()[0],
  pool: v => (metric() ? v : v * 9 / 5 + 32), rain: v => (metric() ? v : v / 25.4), pressure: v => (metric() ? v : v / 33.8639),
};
const DIGITS = {temp: 0, inTemp: 0, inHum: 0, pool: 0, hum: 0, uv: 0, solar: 0, wind: 0, gust: 0, rain: 2, pressure: 2};
const digits = k => (metric() ? {...DIGITS, temp: 1, inTemp: 1, pool: 1, rain: 1, pressure: 0} : DIGITS)[k];
const unit = k => ({temp: '°', inTemp: '°', pool: '°', hum: '%', inHum: '%', uv: '', solar: ' W/m²', wind: ' ' + windUnit()[1], gust: ' ' + windUnit()[1], rain: metric() ? ' mm' : ' in', pressure: metric() ? ' hPa' : ' inHg'})[k];
const num = (k, v) => { if (none(v)) return '--'; const s = show[k](v).toFixed(digits(k)); return s === '-0' ? '0' : s; };
const say = (k, v) => num(k, v) + unit(k);
const clock = t => (t ? new Date(t).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}) : '--');
const NAMES = {temp: 'Temperature', pool: 'Pool', wind: 'Wind', rain: 'Rain today', solar: 'Sun', uv: 'UV index', pressure: 'Pressure', hum: 'Humidity', inTemp: 'Indoors', inHum: 'Indoor humidity'};
const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

// ---- What the sky is doing ----
function outlook() {
  const n = data.now, s = data.station, now = Date.now();
  const placed = s && !none(s.lat) && !none(s.lon), hour = new Date().getHours() + new Date().getMinutes() / 60;
  // Without coordinates, a plain 6:30 to 18:30 day stands in.
  const times = placed ? Sun.times(now, s.lat, s.lon) : null, alt = placed ? Sun.altitude(now, s.lat, s.lon) : 55 * Math.sin((hour - 6.5) / 12 * Math.PI);
  const across = times?.rise && times.set ? (now - times.rise) / (times.set - times.rise) : (hour - 6.5) / 12;
  // How much of a clear sky's sunlight reaches the sensor (Haurwitz). Too low a sun says nothing.
  let clear = null;
  if (alt > 8 && !none(n.solar)) { const h = Math.sin(alt * Math.PI / 180); clear = limit(n.solar / (1098 * h * Math.exp(-.057 / h)), 0, 1.1); }
  const wet = n.rate > 0 ? limit(.35 + n.rate / 12, 0, 1) : 0, cloud = Math.max(wet ? 1 : 0, clear === null ? .28 : limit((.92 - clear) / .62, .04, 1));
  let says = alt <= -6 ? 'Dry Night' : alt < 8 ? (across < .5 ? 'Early Light' : 'Last Light') : clear === null ? 'Dry' : clear > .72 ? 'Sunny' : clear > .42 ? 'Partly Sunny' : 'Cloudy';
  if (n.wind >= 8 || n.gust >= 13) says = 'Windy';
  if (n.rate > 0) says = n.rate < 2.5 ? 'Light Rain' : n.rate < 7.6 ? 'Rain' : 'Heavy Rain';
  return {alt, across, times, wet, cloud, says};
}

// ---- Small pieces ----
// Digits that change roll the way the number went.
function roll(el, text) {
  const was = el.dataset.text;
  if (was === text) return;
  el.dataset.text = text; el.classList.add('roll');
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
const figure = (el, k, v) => { const s = num(k, v) + '|' + unit(k); if (el.dataset.said === s) return; el.dataset.said = s; el.replaceChildren(num(k, v) + (unit(k) === '°' ? '°' : ''), ...(unit(k) === '°' ? [] : [make('small', '', unit(k).trim())])); };
const facts = (el, list) => el.replaceChildren(...list.filter(x => x[1]).map(([a, b]) => { const d = make('div'); d.append(make('dt', '', a), make('dd', '', b)); return d; }));

// ---- The last day ----
const col = k => data.fields.indexOf(k) + 1;
// Which channel is the pool: the one chosen in settings, else a thermometer that reports no humidity,
// else the only wired probe. Null when there is none to show.
function poolId() {
  if (settings.pool === 'off') return null;
  if (settings.pool && settings.pool !== 'auto') return settings.pool;
  const c = data.now?.channels, wired = Object.keys(c?.all || {}).filter(k => k[0] === 'p');
  return c?.bare[0] || (wired.length === 1 ? wired[0] : null);
}
const series = k => { if (k === 'pool') return (data.probes?.[poolId()] || []).map(r => [r[0] * 1000, show.pool(r[1]), r[1]]); const c = col(k); return data.samples.filter(r => !none(r[c])).map(r => [r[0] * 1000, show[k](r[c]), r[c]]); };
function today(k) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const list = series(k).filter(p => p[0] >= start.getTime()).map(p => p[2]);
  if (!none(data.now[k])) list.push(data.now[k]);
  return list.length ? {high: Math.max(...list), low: Math.min(...list)} : null;
}
// A chart that fills `box`, drawn at its real size so type and strokes stay true.
function chart(box, k, {small = false, water = false} = {}) {
  const w = box.clientWidth, h = box.clientHeight, list = series(k), u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;
  if (w < 40 || h < 30 || list.length < 2) { box.replaceChildren(...(small || w < 40 ? [] : [make('p', 'line', 'The curve starts once a few readings are in.')])); return null; }
  const end = Date.now(), start = end - 86400000, also = k === 'wind' ? series('gust') : [], all = [...list, ...also].map(p => p[1]);
  let low = Math.min(...all), high = Math.max(...all);
  const least = {temp: 6, inTemp: metric() ? 2 : 4, inHum: 10, pool: metric() ? 2 : 4, hum: 10, wind: 4, rain: metric() ? 2 : .1, pressure: metric() ? 4 : .12, solar: 50, uv: 2}[k], pad = Math.max(0, least - (high - low)) / 2;
  low -= pad; high += pad;
  if (['wind', 'rain', 'solar', 'uv'].includes(k)) { high += Math.min(0, low) ? -low : 0; low = 0; }
  // Water keeps some depth under its lowest point.
  if (water) low -= (high - low) * .5;
  const left = small ? 0 : 52 * u, foot = 24 * u, top = (small ? 24 : 14) * u, right = small ? 12 * u : 14 * u;
  const X = t => left + (t - start) / (end - start) * (w - left - right), Y = v => top + (1 - (v - low) / (high - low || 1)) * (h - top - foot);
  const line = pts => pts.map((p, i) => `${i && p[0] - pts[i - 1][0] < 5400000 ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join('');
  const pts = list.filter(p => p[0] >= start), s = svg('svg', {viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true'});
  if (!pts.length) return null;
  if (!small) for (let i = 0; i < 4; i++) { const v = low + (high - low) * i / 3; s.append(svg('line', {class: 'grid', x1: left, x2: w - right, y1: Y(v), y2: Y(v)}), svg('text', {x: left - 8 * u, y: Y(v) + 5 * u, 'text-anchor': 'end'}, v.toFixed(k === 'temp' ? 0 : k === 'pool' || k === 'inTemp' ? 1 : digits(k)))); }
  const every = w < 200 * u ? 12 : w < 520 * u ? 6 : 3, tick = new Date(start); tick.setMinutes(0, 0, 0);
  for (let i = 0; i < 26; i++) { const t = tick.getTime() + i * 3600000, d = new Date(t); if (t < start || d.getHours() % every || X(t) < left + 14 * u || X(t) > w - 24 * u) continue; s.append(svg('text', {x: X(t), y: h - 5 * u, 'text-anchor': 'middle'}, d.toLocaleTimeString([], {hour: 'numeric'}))); }
  const path = line(pts);
  s.append(svg('path', {class: water ? 'under water' : 'under', d: `M${X(pts[0][0])} ${h - foot}` + path.replace(/M/g, 'L') + `L${X(pts.at(-1)[0])} ${h - foot}Z`}));
  if (also.length) s.append(svg('path', {class: 'also', d: line(also.filter(p => p[0] >= start))}));
  s.append(svg('path', {class: 'trace', d: path, pathLength: 1}));
  if (small) for (const [p] of [[pts.reduce((a, b) => (b[1] > a[1] ? b : a))], [pts.reduce((a, b) => (b[1] < a[1] ? b : a))]]) {
    s.append(svg('circle', {class: 'dot', cx: X(p[0]), cy: Y(p[1]), r: 3.4 * u}), svg('text', {x: limit(X(p[0]), 14 * u, w - 20 * u), y: Y(p[1]) - 10 * u, 'text-anchor': 'middle'}, say(k, p[2])));
  }
  const last = pts.at(-1);
  s.append(svg('circle', {class: 'dot now', cx: X(last[0]), cy: Y(last[1]), r: 5 * u}));
  box.replaceChildren(s);
  return {pts, X, Y, s, u, h, foot, top};
}

// ---- Dials, drawn once and then moved ----
const field = windfield(document.querySelector('.wind canvas'));
{
  const c = $('compass');
  for (let i = 0; i < 72; i++) c.append(svg('line', {class: 'tick' + (i % 18 ? '' : ' main'), x1: 120, x2: 120, y1: 6, y2: i % 18 ? (i % 9 ? 12 : 16) : 20, transform: `rotate(${i * 5} 120 120)`}));
  [['N', 120, 40], ['E', 205, 126], ['S', 120, 211], ['W', 35, 126]].forEach(([t, x, y]) => c.append(svg('text', {x, y, 'text-anchor': 'middle', style: 'font-size:15px;fill:var(--f-ink)'}, t)));
  const needle = svg('g', {id: 'needle'});
  // The pointer sits where the wind comes from and points the way it blows.
  needle.append(svg('path', {d: 'M120 34 111 8 120 13 129 8Z'}), svg('circle', {cx: 120, cy: 229, r: 4}));
  c.append(needle);
  const g = $('gauge');
  for (let i = 0; i < 51; i++) g.append(svg('line', {class: 'mark', x1: 120, x2: 120, y1: 8, y2: 26, transform: `rotate(${-125 + i * 5} 120 120)`}));
}
let turned = 0;
function drawWind(n) {
  const calmAir = none(n.wind) || n.wind < .3;
  figure($('speed'), 'wind', n.wind);
  if (!none(n.dir)) { turned += ((n.dir - turned) % 360 + 540) % 360 - 180; $('needle').style.transform = `rotate(${turned}deg)`; }
  $('needle').style.opacity = none(n.dir) ? 0 : calmAir ? .38 : 1;
  $('gust').textContent = [calmAir ? 'Calm' : none(n.dir) ? '' : 'From ' + POINTS[Math.round(n.dir / 22.5) % 16], none(n.gust) ? '' : 'gusts ' + num('gust', n.gust)].filter(Boolean).join(', ');
  field(settings.motion === false || calmAir || none(n.dir) ? null : {count: Math.round(limit(16 + n.wind * 5, 16, 70)), pace: limit(.18 + n.wind * .16, .2, 2.4), toward: (n.dir + 180) * Math.PI / 180, color: getComputedStyle(document.documentElement).getPropertyValue('--f-bright').trim(), width: 1.8});
}
function drawRain(n, sky) {
  figure($('rained'), 'rain', n.rain);
  const total = none(n.rain) ? 0 : show.rain(n.rain), full = (metric() ? [8, 20, 40, 100, 200, 400] : [.4, 1, 2, 4, 8, 20]).find(v => v >= total * 1.05) || total * 1.2;
  document.querySelector('.tube .fill').style.setProperty('--v', total ? Math.max(2, total / full * 100) : -2);
  document.querySelector('.ticks').replaceChildren(...[.25, .5, .75].map(k => { const t = make('span', '', String(+(full * k).toFixed(2))); t.style.setProperty('--at', k * 100 + '%'); return t; }));
  $('rate').textContent = n.rate > 0 ? `${say('rain', n.rate)}/hr` : !none(n.hour) && n.hour > 0 ? `${say('rain', n.hour)} this hour` : 'Not raining';
  $('sofar').replaceChildren(...[['Month', n.month], ['Year', n.year]].filter(x => !none(x[1])).flatMap(([a, v]) => [make('span', '', a), make('span', '', num('rain', v))]));
  rainfall(settings.motion === false || !(n.rate > 0) || !sky ? null : {count: Math.round(limit(70 + n.rate * 22, 80, 420)), lean: limit((n.wind || 0) / 14, 0, .8) * (n.dir > 180 ? 1 : -1), color: getComputedStyle(document.documentElement).getPropertyValue(settings.theme === 'midnight' || !settings.theme ? '--f-architecture-text' : '--f-cerulean').trim(), width: 1.4});
}
function drawSun(n, o) {
  const a = $('arc'), box = a.parentElement, w = Math.max(80, box.clientWidth), h = Math.max(40, box.clientHeight), night = o.alt < -.833;
  a.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const before = night && o.times?.rise && Date.now() < o.times.rise;
  $('rise').textContent = o.times?.rise ? 'Up ' + clock(night && !before ? o.times.rise + 86400000 : o.times.rise) : '';
  $('set').textContent = o.times?.set ? 'Down ' + clock(o.times.set) : '';
  const t = limit(o.across, 0, 1), rx = Math.min(w / 2 - 16, (h - 26) * 2.2), ry = h - 26, x = w / 2 - rx * Math.cos(t * Math.PI), y = h - 10 - ry * Math.sin(t * Math.PI), d = `M${w / 2 - rx} ${h - 10}A${rx} ${ry} 0 0 1 ${w / 2 + rx} ${h - 10}`;
  const key = w + 'x' + h;
  if (a.dataset.day !== key) {
    a.dataset.day = key;
    a.replaceChildren(svg('line', {class: 'ground', x1: 0, x2: w, y1: h - 10, y2: h - 10}), svg('path', {class: 'path', d}), svg('path', {class: 'gone', d}), svg('circle', {id: 'disc', r: 11}));
  }
  // Arc length grows a little unevenly on an ellipse, so it is measured rather than assumed.
  const gone = a.querySelector('.gone'), len = gone.getTotalLength();
  let lo = 0, hi = len; for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (gone.getPointAtLength(m).x < x) lo = m; else hi = m; }
  gone.style.strokeDasharray = `${len}`; gone.style.strokeDashoffset = len - lo;
  a.querySelector('#disc').style.display = night ? 'none' : '';
  if (night) gone.style.strokeDashoffset = len;
  a.querySelector('#disc').setAttribute('cx', x); a.querySelector('#disc').setAttribute('cy', y);
  const uv = n.uv, word = none(uv) ? '' : uv < 3 ? 'low' : uv < 6 ? 'moderate' : uv < 8 ? 'high' : uv < 11 ? 'very high' : 'extreme';
  $('uv').textContent = night ? '' : none(uv) ? say('solar', n.solar) : `UV ${Math.round(uv)}, ${word}`;
}
const PHASES = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
function drawMoon() {
  const now = Date.now(), p = Sun.moon(now), r = 50, k = Math.cos(p * 2 * Math.PI), side = p < .5 ? 1 : 0, lit = Math.round((1 - k) * 50);
  // The four named moments last about a day and a half. The shapes between them last a week.
  const near = [0, .25, .5, .75].findIndex(q => Math.abs(((p - q) % 1 + 1.5) % 1 - .5) < .026), name = near >= 0 ? PHASES[near * 2] : PHASES[Math.floor(p * 4) * 2 + 1];
  for (const id of ['moon', 'mini']) {
    $(id).replaceChildren(svg('circle', {class: 'moon-dark', cx: 60, cy: 60, r}), svg('path', {class: 'moon-lit', d: `M60 ${60 - r}A${r} ${r} 0 0 ${side} 60 ${60 + r}A${Math.abs(k) * r} ${r} 0 0 ${(k > 0) === (side === 1) ? 0 : 1} 60 ${60 - r}`}));
    // South of the equator the moon is seen the other way up.
    $(id).style.transform = data.station?.lat < 0 ? 'rotate(180deg)' : '';
  }
  $('phase').textContent = $('miniSays').textContent = name;
  const full = p < .5 && name !== 'Full moon' || p > .974, next = Sun.nextMoon(now, full ? .5 : 0), date = next && new Date(next).toLocaleDateString([], {month: 'short', day: 'numeric'});
  $('lit').textContent = `${lit}% lit${date ? `, ${full ? 'full' : 'new'} ${date}` : ''}`;
}
function drawPressure(n) {
  figure($('hpa'), 'pressure', n.pressure);
  const at = v => Math.round(limit((v - 970) / 75, 0, 1) * 50), past = series('pressure').findLast(p => p[0] < Date.now() - 10800000 && p[0] > Date.now() - 14400000)?.[2];
  const now = none(n.pressure) ? -1 : at(n.pressure), was = none(past) ? now : at(past), moved = none(past) || none(n.pressure) ? null : n.pressure - past;
  document.querySelectorAll('#gauge .mark').forEach((m, i) => { m.classList.toggle('aim', i === now); m.classList.toggle('lit', now >= 0 && i !== now && i >= Math.min(was, now) && i <= Math.max(was, now)); m.style.setProperty('--d', Math.min(T[3], Math.abs(i - now) * 24) + 'ms'); });
  $('trend').textContent = moved === null ? '' : Math.abs(moved) < 1 ? 'Steady' : (moved > 0 ? 'Rising' : 'Falling') + (Math.abs(moved) > 3 ? ' fast' : '');
}
function drawPool(n) {
  if ($('pool').hidden) return;
  figure($('poolTemp'), 'pool', n.pool);
  const past = series('pool')[0], moved = past && !none(n.pool) && past[0] < Date.now() - 72000000 ? show.pool(n.pool) - past[1] : null, by = moved === null ? 0 : Math.abs(moved).toFixed(metric() ? 1 : 0);
  $('poolSays').textContent = none(n.pool) ? 'No reading' : moved === null ? '' : Number(by) ? `${moved > 0 ? 'Up' : 'Down'} ${by}° from yesterday` : 'Same as yesterday';
  chart($('poolChart'), 'pool', {small: true, water: true});
}
const KINDS = {temp: v => say('temp', v), percent: v => Math.round(v) + '%', dust: v => v + ' µg/m³', ppm: v => Math.round(v) + ' ppm', count: v => String(Math.round(v))};
function drawInside(n) {
  figure($('inTemp'), 'temp', n.inTemp);
  figure($('inHum'), 'inHum', n.inHum);
  const more = n.extras.filter(x => !x.id || x.id !== poolId()).slice(0, 3).flatMap(x => [make('span', '', x.label), make('span', '', KINDS[x.kind](x.value))]);
  $('more').replaceChildren(...more);
  if ($('inChart').offsetParent) chart($('inChart'), 'inTemp', {small: true});
}

// ---- The day, up close ----
let live = null;
function drawDetail() {
  if (!open) return;
  const range = today(open), n = data.now;
  $('detailName').textContent = NAMES[open];
  $('picked').textContent = 'Tap the curve for a time';
  for (const b of $('tabs').children) { b.hidden = b.dataset.k === 'pool' && !poolId(); b.setAttribute('aria-pressed', String(b.dataset.k === open)); }
  $('tabs').querySelector('[aria-pressed=true]')?.scrollIntoView({block: 'nearest', inline: 'center'});
  live = chart($('plot'), open);
  facts($('sums'), open === 'rain' ? [['This hour', say('rain', n.hour)], ['This storm', say('rain', n.event)], ['Week', say('rain', n.week)], ['Month', say('rain', n.month)], ['Year', say('rain', n.year)]].filter(x => !x[1].startsWith('--'))
    : [['Now', say(open, n[open])], ['High today', range && say(open, range.high)], ['Low today', range && !['wind', 'solar', 'uv'].includes(open) && say(open, range.low)], ['Gust today', open === 'wind' && today('gust') && say('gust', today('gust').high)], ['Dew point', open === 'hum' && !none(n.dew) && say('temp', n.dew)]]);
}
function openDetail(k, from) {
  const b = from.getBoundingClientRect();
  open = k;
  $('detail').style.setProperty('--fx', b.left + b.width / 2 - innerWidth / 2 + 'px'); $('detail').style.setProperty('--fy', b.top + b.height / 2 - innerHeight / 2 + 'px');
  if (!$('detail').open) $('detail').showModal();
  $('detailName').focus();
  drawDetail();
}
$('tabs').append(...Object.entries(NAMES).map(([k, name]) => { const b = make('button', 'f-tab', name); b.type = 'button'; b.dataset.k = k; b.addEventListener('click', () => { open = k; drawDetail(); }); return b; }));
$('plot').addEventListener('pointerup', e => {
  if (!live) return;
  const x = e.clientX - $('plot').getBoundingClientRect().left, p = live.pts.reduce((a, b) => (Math.abs(live.X(b[0]) - x) < Math.abs(live.X(a[0]) - x) ? b : a));
  live.s.querySelectorAll('.pick').forEach(m => m.remove());
  live.s.append(svg('line', {class: 'pick grid', x1: live.X(p[0]), x2: live.X(p[0]), y1: live.top, y2: live.h - live.foot, style: 'stroke:var(--f-ink)'}), svg('circle', {class: 'pick dot', cx: live.X(p[0]), cy: live.Y(p[1]), r: 6 * live.u}));
  $('picked').textContent = `${say(open, p[2])} at ${clock(p[0])}`;
});
$('close').addEventListener('click', () => $('detail').close());
$('detail').addEventListener('click', e => { if (e.target === $('detail')) $('detail').close(); });
$('detail').addEventListener('close', () => { open = ''; live = null; });
for (const b of document.querySelectorAll('[data-show]')) b.addEventListener('click', () => openDetail(b.dataset.show, b));
document.querySelectorAll('.tile').forEach((t, i) => t.style.setProperty('--i', i));

// ---- The page ----
function notice() {
  const late = data.now?.time && Date.now() / 1000 - data.now.time > 900, box = $('notice'), b = box.querySelector('button');
  const setup = data.state === 'setup';
  const words = setup ? 'Add your Application Key from ecowitt.net to see your station.' : data.state === 'error' ? data.error : late ? `Your station last reported at ${clock(data.now.time * 1000)}.` : '';
  box.hidden = !words;
  box.querySelector('p').textContent = words;
  const keys = setup || /settings/.test(words);
  b.textContent = keys ? 'Open settings' : 'Try again';
  b.onclick = () => (keys ? Dashledge.settings.open() : Dashledge.command('refresh', {}).catch(() => {}));
}
function render() {
  const u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1, w = innerWidth / u, h = innerHeight / u;
  const root = document.documentElement.dataset, sky = {off: 0, soft: .5}[settings.sky] ?? 1;
  root.theme = settings.theme || 'midnight'; root.corners = settings.corners || 'soft'; root.sky = sky ? 'on' : 'off';
  const low = h < 330;
  document.body.classList.toggle('low', low); document.body.classList.toggle('third', !low && w < 760); document.body.classList.toggle('half', !low && w >= 760 && w < 1400);
  Sky.theme(getComputedStyle(document.documentElement).getPropertyValue('--f-bg').trim().match(/\w\w/g).map(x => parseInt(x, 16)), root.theme !== 'midnight', sky);
  if (!data) return;
  notice();
  $('board').hidden = !data.now;
  $('wait').hidden = !!data.now || data.state !== 'loading';
  if (!data.now) return;
  const n = data.now, o = outlook(), range = today('temp'), pool = poolId();
  n.pool = pool ? n.channels?.all[pool] ?? null : null;
  $('pool').hidden = !pool;
  document.body.classList.toggle('swim', !!pool);
  if (open === 'pool' && !pool) $('detail').close();
  Sky.set({alt: o.alt, x: limit(o.across, -.1, 1.1) * .8 + .1, cloud: o.cloud, wet: o.wet});
  $('name').textContent = data.station?.name || '';
  $('when').textContent = n.time ? clock(n.time * 1000) : '';
  if ($('says').dataset.said !== o.says) { $('says').dataset.said = o.says; $('says').replaceChildren(o.says, make('i', '', '.')); }
  roll($('temp'), none(n.temp) ? '--' : Math.round(show.temp(n.temp)) + '°');
  $('temp').setAttribute('aria-label', 'Outside, ' + say('temp', n.temp));
  const small = low || w < 1400;
  facts($('facts'), [['Feels like', !none(n.feels) && say('temp', n.feels)], ['High', range && say('temp', range.high)], ['Low', range && say('temp', range.low)], ['Humidity', !none(n.hum) && say('hum', n.hum)], ['Dew point', !small && !none(n.dew) && say('temp', n.dew)], ['Indoors', small && !none(n.inTemp) && say('temp', n.inTemp) + (none(n.inHum) ? '' : ', ' + say('hum', n.inHum))], ['Pressure', small && pool && !low && !none(n.pressure) && say('pressure', n.pressure)]]);
  drawWind(n); drawRain(n, sky); drawSun(n, o); drawMoon(); drawPressure(n); drawInside(n); drawPool(n);
  if (!arrived) { arrived = true; $('board').classList.add('arrive'); setTimeout(() => $('board').classList.remove('arrive'), 1200); }
  chart($('curve'), 'temp', {small: true});
  // A refresh leaves a time the user picked alone.
  if (open && !live?.s.querySelector('.pick')) drawDetail();
}
function setup() {
  const key = JSON.stringify([settings.app, settings.mac]);
  if (!settings.app || key === sentKey) return;
  sentKey = key;
  Dashledge.command('setup', {app: settings.app, mac: settings.mac || '', offset: new Date().getTimezoneOffset()}).catch(() => { sentKey = ''; });
}
let sizing = 0;
addEventListener('resize', () => { clearTimeout(sizing); sizing = setTimeout(render, 80); });
// The sun moves between readings.
setInterval(render, 60000);
Dashledge.onData(({data: d}) => { if (d?.state) { data = d; render(); setup(); } });
Dashledge.subscribe(state => { settings = state?.settings || {}; render(); setup(); });
