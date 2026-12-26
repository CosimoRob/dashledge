// The sky behind the readings: the sun's real height, and the cloud the station's own sun sensor implies.
// Computed point by point on a small canvas and stretched, so there are no gradients to repaint.
// It draws only while it is changing. Rain and wind are drawn apart from it, and only while they blow.
const Sky = (() => {
  const canvas = document.getElementById('sky'), g = canvas.getContext('2d'), calm = matchMedia('(prefers-reduced-motion: reduce)');
  // Height of the sun: color overhead, color at the horizon.
  const HOURS = [[-18, [6, 10, 26], [13, 22, 50]], [-9, [11, 18, 50], [34, 44, 104]], [-3, [24, 34, 92], [150, 84, 104]], [2, [30, 58, 138], [226, 140, 92]], [10, [22, 72, 150], [104, 160, 206]], [35, [14, 74, 150], [58, 146, 204]]];
  const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  function hours(alt) {
    const i = HOURS.findIndex(h => h[0] >= alt);
    if (i <= 0) return (i ? HOURS[HOURS.length - 1] : HOURS[0]).slice(1);
    const [a, b] = [HOURS[i - 1], HOURS[i]], k = (alt - a[0]) / (b[0] - a[0]);
    return [mix(a[1], b[1], k), mix(a[2], b[2], k)];
  }
  // Smooth noise for the cloud, fixed so the same sky looks the same.
  const hash = (x, y) => { const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return n - Math.floor(n); };
  const noise = (x, y) => { const i = Math.floor(x), j = Math.floor(y), s = t => t * t * (3 - 2 * t), u = s(x - i), v = s(y - j); return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v; };
  let W = 0, H = 0, image, cloudAt, grain, base = [11, 18, 41], paper = false, amount = 1, goal = null, shown = null, running = false, last = 0;

  function resize() {
    const w = 192, h = Math.max(36, Math.min(160, Math.round(192 * innerHeight / Math.max(1, innerWidth))));
    if (w === W && h === H) return false;
    W = canvas.width = w; H = canvas.height = h;
    image = g.createImageData(W, H);
    cloudAt = Float32Array.from({length: W * H}, (_, i) => { const x = i % W / 26, y = Math.floor(i / W) / 11; return noise(x, y) * .55 + noise(x * 2.1 + 7, y * 2.1) * .28 + noise(x * 4.3, y * 4.3 + 3) * .17; });
    grain = Float32Array.from({length: W * H}, () => (Math.random() - .5) * 1.6);
    return true;
  }
  function draw() {
    const {alt, x: sx, cloud, wet} = shown, [top, low] = hours(alt), px = image.data, day = Math.max(0, Math.min(1, (alt + 6) / 16));
    const sy = 1.02 - Math.max(-.2, Math.min(1, alt / 62)) * .92, warm = Math.max(0, 1 - Math.abs(alt - 1) / 11), sun = mix([255, 244, 220], [255, 168, 92], warm), ratio = H / W;
    const grey = mix([20, 26, 48], [128, 146, 172], day);
    for (let y = 0, i = 0; y < H; y++) {
      const v = (y + .5) / H, k = v ** 1.5, r = top[0] + (low[0] - top[0]) * k, gr = top[1] + (low[1] - top[1]) * k, b = top[2] + (low[2] - top[2]) * k;
      for (let x = 0; x < W; x++, i++) {
        const d = Math.hypot((x + .5) / W - sx, (v - sy) * ratio), veil = Math.max(0, Math.min(1, (cloudAt[i] - (.86 - cloud * .72)) * 3.4)) * Math.min(1, .3 + cloud);
        const shine = alt > -8 ? (Math.exp(-((d / .022) ** 2)) * (1 - cloud * .9) + .42 * Math.exp(-d / .11) * (1 - cloud * .6)) * Math.max(0, Math.min(1, (alt + 8) / 10)) : 0;
        const lit = [r, gr, b].map((c, n) => { c += (grey[n] - c) * veil * .8; c += (sun[n] - c) * Math.min(1, shine); return c * (1 - wet * .34); });
        for (let n = 0; n < 3; n++) {
          // Light themes keep a pale page and let the sky tint it.
          const c = paper ? base[n] + (Math.min(255, lit[n] * 1.25 + 40) - base[n]) * .42 * amount : base[n] + (lit[n] * .8 - base[n]) * amount;
          px[i * 4 + n] = c + grain[i];
        }
        px[i * 4 + 3] = 255;
      }
    }
    g.putImageData(image, 0, 0);
  }
  function frame(now) {
    const dt = Math.min(80, now - last || 33); last = now;
    let far = 0;
    for (const k in goal) { const step = calm.matches ? 1 : 1 - Math.exp(-dt / 420); far = Math.max(far, Math.abs(goal[k] - shown[k]) / (k === 'alt' ? 60 : 1)); shown[k] += (goal[k] - shown[k]) * step; }
    draw();
    if (far > .002 && !document.hidden) requestAnimationFrame(frame); else { running = false; last = 0; }
  }
  function wake() { if (amount && goal && !running) { running = true; requestAnimationFrame(frame); } }
  addEventListener('resize', () => { if (goal && resize()) wake(); });
  return {
    theme(rgb, light, strength) {
      if (String([rgb, light, strength]) === String([base, paper, amount])) return;
      base = rgb; paper = light; amount = strength; canvas.hidden = !strength; wake();
    },
    // alt: the sun's height in degrees. x: how far across its day it is. cloud and wet: 0 to 1.
    set(next) {
      const sized = resize(), same = goal && Object.keys(next).every(k => Math.abs(next[k] - goal[k]) < .002);
      goal = next;
      // The first sky rises into place from a little earlier in its day.
      shown ??= calm.matches ? {...next} : {...next, alt: next.alt - 14, x: next.x - .06};
      if (!same || sized) wake();
    },
  };
})();

// Moving air: short strokes on a canvas, at most 30 frames a second, and none at all when nothing moves.
function strokes(canvas, spec) {
  const g = canvas.getContext('2d'), calm = matchMedia('(prefers-reduced-motion: reduce)');
  let on = null, bits = [], last = 0, running = false;
  function frame(now) {
    if (!on || document.hidden || !canvas.isConnected) { running = false; g.clearRect(0, 0, canvas.width, canvas.height); return; }
    requestAnimationFrame(frame);
    if (now - last < 30) return;
    const dt = Math.min(.08, (now - last) / 1000 || .033), r = Math.min(1.5, devicePixelRatio || 1), w = Math.round(canvas.clientWidth * r), h = Math.round(canvas.clientHeight * r);
    last = now;
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; bits = []; }
    while (bits.length < on.count) bits.push(spec.born(w, h, on, true));
    bits.length = on.count;
    g.clearRect(0, 0, w, h);
    g.strokeStyle = on.color; g.lineCap = 'round'; g.lineWidth = on.width * r;
    for (const shade of [.25, .5, .85]) {
      g.globalAlpha = shade; g.beginPath();
      bits.forEach((b, i) => { if (b.shade !== shade) return; if (spec.move(b, dt, w, h, on, r)) b = bits[i] = Object.assign(spec.born(w, h, on, false), {shade}); spec.line(g, b, w, h, on, r); });
      g.stroke();
    }
    g.globalAlpha = 1;
  }
  return next => {
    on = calm.matches ? null : next;
    if (on && !running) { running = true; last = 0; requestAnimationFrame(frame); }
  };
}
const SHADES = [.25, .5, .85];
const rainfall = strokes(document.getElementById('rain'), {
  born: (w, h, on, first) => ({x: Math.random() * w * 1.3 - w * .15, y: first ? Math.random() * h : -Math.random() * h * .2, z: .6 + Math.random() * .8, shade: SHADES[Math.floor(Math.random() * 3)]}),
  move: (b, dt, w, h, on, r) => { const v = 900 * b.z * r * dt; b.y += v; b.x += v * on.lean; return b.y > h; },
  line: (g, b, w, h, on, r) => { const n = 26 * b.z * r; g.moveTo(b.x, b.y); g.lineTo(b.x - n * on.lean, b.y - n); },
});
const windfield = canvas => strokes(canvas, {
  // Positions run along the wind (a) and across it (c), as parts of the dial's radius.
  born: (w, h, on, first) => ({c: Math.random() * 1.7 - .85, a: first ? Math.random() * 2 - 1 : -1, z: .7 + Math.random() * .6, shade: SHADES[Math.floor(Math.random() * 3)]}),
  move: (b, dt, w, h, on) => { b.a += on.pace * b.z * dt; return b.a > Math.sqrt(1 - b.c * b.c); },
  line: (g, b, w, h, on, r) => {
    const R = Math.min(w, h) / 2 * .74, edge = Math.sqrt(1 - b.c * b.c), from = Math.max(-edge, b.a - .1 - on.pace * .12), to = Math.max(from, b.a), t = on.toward, at = a => [w / 2 + R * (a * Math.sin(t) + b.c * Math.cos(t)), h / 2 + R * (-a * Math.cos(t) + b.c * Math.sin(t))];
    if (b.a < -edge || Math.abs(b.c) < .36 && b.a > -.46 && b.a < .56) return;   // clear air behind the figure
    g.moveTo(...at(from)); g.lineTo(...at(to));
  },
});
