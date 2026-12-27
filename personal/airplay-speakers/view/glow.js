// The room behind the controls, lit by the lights themselves.
// A small canvas (about 128 points wide) is computed point by point and stretched over the page,
// so there are no gradients to repaint. It draws only while something is changing, then stops.
const Glow = (() => {
  const canvas = document.getElementById('glow'), g = canvas.getContext('2d');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const pools = new Map(), waves = [];
  let W = 0, H = 0, image, sum, grain, base = [11, 18, 41], paper = false, strength = 1, running = false, last = 0;

  function resize() {
    const w = 128, h = Math.max(24, Math.min(110, Math.round(128 * innerHeight / Math.max(1, innerWidth))));
    if (w === W && h === H) return;
    W = canvas.width = w; H = canvas.height = h;
    image = g.createImageData(W, H);
    sum = new Float32Array(W * H * 3);
    // Half a step of noise hides banding on a dark ground.
    grain = Float32Array.from({length: W * H}, () => Math.random() - .5);
  }
  function frame(now) {
    const dt = Math.min(80, now - last || 33); last = now;
    let moving = false;
    sum.fill(0);
    for (const [id, p] of pools) {
      const k = calm.matches ? 1 : 1 - Math.exp(-dt / 170);
      let rest = 0;
      for (let i = 0; i < 3; i++) { p.now[i] += (p.goal[i] - p.now[i]) * k; rest = Math.max(rest, Math.abs(p.goal[i] - p.now[i])); }
      p.x += (p.gx - p.x) * k; p.y += (p.gy - p.y) * k;
      p.pulse = calm.matches ? 0 : p.pulse * Math.exp(-dt / 240);
      if (rest > .004 || p.pulse > .01 || Math.abs(p.gx - p.x) > .002) moving = true;
      else if (p.gone) { pools.delete(id); continue; }
      const gain = 1 + p.pulse, [r, gr, b] = p.now;
      if (r + gr + b < .004) continue;
      const sx = p.sx * (1 + p.pulse * .25) * W, sy = p.sy * (1 + p.pulse * .25) * H, cx = p.x * W, cy = p.y * H;
      const x0 = Math.max(0, Math.floor(cx - 2.6 * sx)), x1 = Math.min(W, Math.ceil(cx + 2.6 * sx));
      const y0 = Math.max(0, Math.floor(cy - 2.6 * sy)), y1 = Math.min(H, Math.ceil(cy + 2.6 * sy));
      if (x1 <= x0 || y1 <= y0) continue;   // a light on another page
      const across = new Float32Array(x1 - x0);
      for (let x = x0; x < x1; x++) across[x - x0] = Math.exp(-(((x + .5 - cx) / sx) ** 2));
      for (let y = y0; y < y1; y++) {
        const down = Math.exp(-(((y + .5 - cy) / sy) ** 2)) * gain;
        for (let x = x0, at = (y * W + x0) * 3; x < x1; x++, at += 3) { const v = down * across[x - x0]; sum[at] += r * v; sum[at + 1] += gr * v; sum[at + 2] += b * v; }
      }
    }
    for (let i = waves.length - 1; i >= 0; i--) {
      const w = waves[i], t = (now - w.start) / 1108;   // T(5): the longest a sequence may take
      if (t >= 1) { waves.splice(i, 1); moving = true; continue; }
      if (t < 0) { moving = true; continue; }
      moving = true;
      // A bright front, and the scene's colors washing in behind it.
      const reach = (1 - (1 - t) ** 1.8) * w.far, fade = Math.min(1, (1 - t) * 1.8), ratio = H / W;
      for (let y = 0, at = 0; y < H; y++) for (let x = 0; x < W; x++, at += 3) {
        const dx = (x + .5) / W - w.x, dy = ((y + .5) / H - w.y) * ratio, d = Math.sqrt(dx * dx + dy * dy), e = d - reach;
        if (e > .1) continue;
        const v = (e > 0 ? Math.exp(-((e / .04) ** 2)) : .35 + .65 * Math.exp(e / .09)) * fade * 1.1, c = w.colors[Math.min(w.colors.length - 1, Math.floor((Math.atan2(dy, dx) / Math.PI / 2 + .5) * w.colors.length))];
        sum[at] += c[0] * v; sum[at + 1] += c[1] * v; sum[at + 2] += c[2] * v;
      }
    }
    const px = image.data;
    for (let i = 0, s = 0, d = 0; i < W * H; i++, s += 3, d += 4) {
      if (paper) {
        // On a light ground, light tints the paper instead of adding to it.
        const most = Math.max(sum[s], sum[s + 1], sum[s + 2], .0001), a = (1 - Math.exp(-most * 1.1)) * .5 * strength;
        for (let c = 0; c < 3; c++) px[d + c] = base[c] + (sum[s + c] / most * 255 - base[c]) * a + grain[i];
      } else for (let c = 0; c < 3; c++) px[d + c] = base[c] + (1 - Math.exp(-sum[s + c] * .85)) * 118 * strength + grain[i] * 1.6;
      px[d + 3] = 255;
    }
    g.putImageData(image, 0, 0);
    if (moving && !document.hidden) requestAnimationFrame(frame); else { running = false; last = 0; }
  }
  function wake() { if (!strength || running || !W) return; running = true; requestAnimationFrame(frame); }

  return {
    // The page's ground color, whether it is light, and how strong the glow is (0 turns it off).
    theme(rgb, light, amount) {
      if (String([rgb, light, amount]) === String([base, paper, strength])) return;
      base = rgb; paper = light; strength = amount;
      canvas.hidden = !amount;
      wake();
    },
    // Lights in view: [{id, x, y, sx, sy, rgb (0 to 255), level (0 to 1)}], positions as parts of the page.
    show(list) {
      resize();
      const seen = new Set();
      for (const l of list) {
        seen.add(l.id);
        let p = pools.get(l.id);
        if (!p) pools.set(l.id, p = {now: [0, 0, 0], goal: [0, 0, 0], pulse: 0, x: l.x, y: l.y});
        Object.assign(p, {gx: l.x, gy: l.y, sx: l.sx, sy: l.sy, gone: false});
        this.set(l.id, l.rgb, l.level);
      }
      for (const [id, p] of pools) if (!seen.has(id)) { p.goal = [0, 0, 0]; p.gone = true; }
      wake();
    },
    set(id, rgb, level) {
      const p = pools.get(id);
      if (!p) return;
      // Perceived light, not wattage: low levels still show.
      const v = level > 0 ? .16 + .84 * level ** 1.3 : 0;
      p.goal = rgb.map(c => (c / 255) ** 1.6 * v);
      wake();
    },
    pulse(id) { const p = pools.get(id); if (p && !calm.matches) { p.pulse = 1; wake(); } },
    wave(x, y, colors) {
      if (calm.matches || !strength) return;
      waves.push({x, y, far: 1.25, colors: colors.map(c => c.map(v => (v / 255) ** 1.6)), start: performance.now()});
      if (waves.length > 3) waves.shift();
      wake();
    },
  };
})();
