// Where the sun is, from the station's own coordinates. Standard low-precision solar formulas.
const Sun = (() => {
  const R = Math.PI / 180, day = t => t / 86400000 - 10957.5;
  function altitude(t, lat, lon) {
    const d = day(t), M = R * (357.5291 + .98560028 * d), L = M + R * (1.9148 * Math.sin(M) + .02 * Math.sin(2 * M) + 282.9372), e = R * 23.4397;
    const dec = Math.asin(Math.sin(e) * Math.sin(L)), ra = Math.atan2(Math.sin(L) * Math.cos(e), Math.cos(L)), H = R * (280.16 + 360.9856235 * d + lon) - ra;
    return Math.asin(Math.sin(lat * R) * Math.sin(dec) + Math.cos(lat * R) * Math.cos(dec) * Math.cos(H)) / R;
  }
  // Sunrise and sunset on the local day that holds t. Null where the sun does not cross.
  function times(t, lat, lon) {
    const start = new Date(t); start.setHours(0, 0, 0, 0);
    let rise = null, set = null, last = altitude(start.getTime(), lat, lon) + .833;
    for (let m = 5; m <= 1440; m += 5) {
      const at = start.getTime() + m * 60000, now = altitude(at, lat, lon) + .833, cross = at - 300000 * now / (now - last);
      if (last < 0 && now >= 0) rise ??= cross;
      if (last >= 0 && now < 0) set ??= cross;
      last = now;
    }
    return {rise, set};
  }
  // Part of the lunar month gone by, from the moon's angle to the sun: 0 new, 0.5 full.
  function moon(t) {
    const d = day(t), D = R * (297.8502 + 12.19074912 * d), M = R * (357.5291 + .98560028 * d), N = R * (134.9634 + 13.06499295 * d);
    const angle = D / R + 6.289 * Math.sin(N) - 2.1 * Math.sin(M) + 1.274 * Math.sin(2 * D - N) + .658 * Math.sin(2 * D) + .214 * Math.sin(2 * N);
    return ((angle / 360) % 1 + 1) % 1;
  }
  // The next time the moon is at that part of its month, to the hour.
  function nextMoon(t, part) {
    const gap = x => ((moon(x) - part) % 1 + 1.5) % 1 - .5;
    for (let h = 1; h < 24 * 31; h++) { const x = t + h * 3600000; if (gap(x) >= 0 && gap(x - 3600000) < 0) return x; }
    return null;
  }
  return {altitude, times, moon, nextMoon};
})();
