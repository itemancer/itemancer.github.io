// Find the in-game hero bar in a photo of a monitor, from the health bars under the portraits.
// Each hero's green (Radiant) or red (Dire) health bar starts at the left edge of its portrait,
// so a row of equally spaced bars gives the slot positions, size and tilt.
// heroBarGuesses returns a few guesses, best first; photo.js keeps the one whose portraits
// match heroes best. Pure function on RGBA pixels, so it is tested in Node (tests/photo).

// Slots between the start of Radiant's 5th portrait and Dire's 1st (in-game layout at 1440p: 691 / 82.4 - 4)
const BAR_GAP = 4.386;
const PORTRAIT_H = 46 / 82.4;   // portrait height per slot step
const PORTRAIT_W = 82 / 82.4;

// Horizontal bars of one colour: runs of matching pixels, joined across neighbouring rows.
function colourBars(mask, W, H, sc) {
  const minLen = Math.max(6, 10 * sc), maxGap = Math.max(2, 3 * sc), bars = [];
  let open = [];
  for (let y = 0; y < H; y++) {
    const runs = [];
    let start = -1, prev = -10;
    for (let x = 0; x <= W; x++) {
      const on = x < W && mask[y * W + x];
      if (on) { if (start < 0 || x - prev > maxGap) { if (start >= 0 && prev - start >= minLen) runs.push([start, prev]); start = x; } prev = x; }
    }
    if (start >= 0 && prev - start >= minLen) runs.push([start, prev]);
    const next = [];
    for (const [x0, x1] of runs) {
      const b = open.find((o) => Math.min(o.x1, x1) - Math.max(o.x0, x0) > 0.6 * Math.min(o.x1 - o.x0, x1 - x0));
      if (b) { b.y1 = y; b.x0s.push(x0); b.x1s.push(x1); b.x0 = x0; b.x1 = x1; next.push(b); open = open.filter((o) => o !== b); }
      else { const nb = { y0: y, y1: y, x0s: [x0], x1s: [x1], x0, x1 }; bars.push(nb); next.push(nb); }
    }
    // bars not continued on this row stay open for one more row (blur, moire)
    open = next.concat(open.filter((o) => o.y1 >= y - Math.max(1, sc)));
  }
  const med = (a) => { const s = [...a].sort((p, q) => p - q); return s[s.length >> 1]; };
  return bars.map((b) => ({ y: (b.y0 + b.y1) / 2, h: b.y1 - b.y0 + 1, x0: med(b.x0s), x1: med(b.x1s) }))
    .filter((b) => b.h <= 16 * sc && b.x1 - b.x0 >= 3 * b.h);
}

// Rows of 3+ equally spaced bars: { n, step, x0, y0, slope, span, barh } (x0/y0 = first bar found).
function barRows(bars) {
  bars = [...bars].sort((a, b) => a.x0 - b.x0);
  const found = new Map();
  for (let i = 0; i < bars.length; i++) for (let k2 = i + 1; k2 < bars.length; k2++) {
    const p = bars[i], q = bars[k2];
    for (const k of [1, 2, 3, 4]) {
      const d = (q.x0 - p.x0) / k;
      if (d < 8 || Math.abs(q.y - p.y) > 0.2 * d * k) continue;
      const slope = (q.y - p.y) / (q.x0 - p.x0), hits = new Map();
      for (const b of bars) {
        const j = (b.x0 - p.x0) / d, jr = Math.round(j);
        if (Math.abs(j - jr) < 0.12 && Math.abs(b.y - (p.y + slope * (b.x0 - p.x0))) < 0.1 * d && b.x1 - b.x0 <= 1.05 * d
          && (!hits.has(jr) || Math.abs(j - jr) < hits.get(jr).e)) hits.set(jr, { e: Math.abs(j - jr), b });
      }
      const js = [...hits.keys()].sort((a, b) => a - b);
      if (js.length < 3 || js[js.length - 1] - js[0] > 4) continue;
      const widths = js.map((j) => hits.get(j).b.x1 - hits.get(j).b.x0).sort((a, b) => a - b);
      if (widths[widths.length >> 1] < 0.5 * d) continue;   // bars too short for this spacing: it skips slots
      // least-squares line through the bars: x and y against slot index
      const n = js.length, mj = js.reduce((t, j) => t + j, 0) / n;
      const fit = (f) => { const m = js.reduce((t, j) => t + f(hits.get(j).b), 0) / n; let num = 0, den = 0; for (const j of js) { num += (j - mj) * (f(hits.get(j).b) - m); den += (j - mj) ** 2; } const s = num / den; return [s, m - s * mj]; };
      const [st, xa] = fit((b) => b.x0), [sl, ya] = fit((b) => b.y);
      const row = { n, step: st, x0: xa + st * js[0], y0: ya + sl * js[0], slope: sl, span: js[n - 1] - js[0],
        barh: js.map((j) => hits.get(j).b.h).sort((a, b) => a - b)[n >> 1] };
      const key = `${Math.round(row.x0)}|${Math.round(row.step)}`;
      if (!found.has(key) || found.get(key).n < n) found.set(key, row);
    }
  }
  return [...found.values()].sort((a, b) => b.n - a.n || a.step - b.step).slice(0, 12);
}

// 5 portrait boxes [x, y, w, h] for a row, starting `first` slots from its first bar.
function teamBoxes(r, first, step = r.step, x0 = r.x0, y0 = r.y0) {
  return [0, 1, 2, 3, 4].map((i) => {
    const k = first + i, x = x0 + step * k, yBar = y0 + r.slope * k - r.barh / 2;
    return [x, yBar - PORTRAIT_H * step, PORTRAIT_W * step, PORTRAIT_H * step];
  });
}

// Guesses for the 10 portrait boxes, in the pixel coordinates of the image given.
// Returns { rad: [[box x5], ...], dire: [[box x5], ...] }, each list best first.
function heroBarGuesses(rgba, W, H) {
  const sc = W / 1000;
  const green = new Uint8Array(W * H), red = new Uint8Array(W * H);
  for (let i = 0, p = 0; i < W * H; i++, p += 4) {
    const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
    green[i] = g > 110 && g - r > 50 && g - b > 50 ? 1 : 0;
    red[i] = r > 110 && r - g > 65 && r - b > 45 ? 1 : 0;
  }
  const gs = barRows(colourBars(green, W, H, sc)), rs = barRows(colourBars(red, W, H, sc));
  const rad = [], dire = [], seen = new Set();
  const add = (list, boxes) => { const k = boxes.map((b) => b.map(Math.round).join(',')).join(';'); if (!seen.has(k)) { seen.add(k); list.push(boxes); } };
  // 1. Both teams found: windows of 5 slots whose gap matches the layout
  const pairs = [];
  for (const g of gs) for (const r of rs) {
    if (!(r.step / g.step > 0.7 && r.step / g.step < 1.4)) continue;
    const st = (g.step + r.step) / 2;
    if (Math.abs(r.y0 - g.y0) > 1.5 * st) continue;
    for (let gf = -(4 - g.span); gf <= 0; gf++) for (let rf = -(4 - r.span); rf <= 0; rf++) {
      const gap = (r.x0 + r.step * rf - (g.x0 + g.step * (gf + 4))) / st;
      if (gap < 1) continue;
      pairs.push({ score: g.n + r.n - 2 * Math.abs(gap - BAR_GAP), g, gf, r, rf });
    }
  }
  pairs.sort((a, b) => b.score - a.score);
  for (const p of pairs.slice(0, 4)) { add(rad, teamBoxes(p.g, p.gf)); add(dire, teamBoxes(p.r, p.rf)); }
  // 2. One team found: every window of its own row, and the other team placed by the layout
  for (const [rows, isRad] of [[gs, true], [rs, false]]) {
    for (const r of rows.filter((x) => x.n >= 3).slice(0, 2)) {
      for (let f = -(4 - r.span); f <= 0; f++) {
        add(isRad ? rad : dire, teamBoxes(r, f));
        for (const gapK of [BAR_GAP - 0.5, BAR_GAP, BAR_GAP + 0.5]) for (const z of [0.9, 1, 1.1]) {
          const st = r.step * z, shift = isRad ? (f + 4) * r.step + gapK * st : f * r.step - (gapK + 4) * st;
          const other = teamBoxes({ ...r, step: st }, 0, st, r.x0 + shift, r.y0 + r.slope * (isRad ? f + 4 + gapK : f - gapK - 4));
          add(isRad ? dire : rad, other);
        }
      }
    }
  }
  return { rad: rad.slice(0, 24), dire: dire.slice(0, 24) };
}

// --- Find the hero bar from the player colours ---
// Dota draws a strip above each portrait in a fixed colour per player, always in this order.
// Ten such strips at the layout's spacing appear nowhere else, so they give the bar's place and
// size in any picture: a window, a cropped picture, two monitors, any screen size.
const PLAYER_COLOURS = [[52, 118, 255], [103, 255, 192], [192, 0, 192], [243, 240, 12], [255, 108, 0],
  [254, 135, 195], [162, 181, 72], [102, 217, 247], [0, 132, 34], [165, 106, 0]];
// Portrait slots at 1440p, x from the middle of the game, y from its top. strip = bottom edge of the colour strip.
const BAR_LAYOUTS = {
  ingame: { rad: -554, dire: 137, step: 82.4, w: 82, t: 4, b: 50, strip: 5 },
  strategy: { rad: -997, dire: 182, step: 165, w: 150, t: 8, b: 95, strip: 7 },
};
const slotX = (L, i) => (i < 5 ? L.rad + L.step * i : L.dire + L.step * (i - 5));

// 5 bits per channel -> player number 1-10, or 0. Brightness is ignored, so a strip blended with
// the dark line under it (small pictures) still counts.
let colourLut = null;
function playerLut() {
  if (colourLut) return colourLut;
  const refs = PLAYER_COLOURS.map((c) => c.map((v) => v / Math.max(...c)));
  colourLut = new Uint8Array(32768);
  for (let i = 0; i < 32768; i++) {
    const c = [i >> 10, (i >> 5) & 31, i & 31].map((v) => v * 8 + 4), m = Math.max(...c);
    if (m < 60) continue;
    let best = 0.2, at = 0;
    refs.forEach((r, k) => { const d = Math.hypot(c[0] / m - r[0], c[1] / m - r[1], c[2] / m - r[2]); if (d < best && m > 0.4 * Math.max(...PLAYER_COLOURS[k])) { best = d; at = k + 1; } });
    colourLut[i] = at;
  }
  return colourLut;
}

// Best hero bar in the picture: { layout, scale, cx, top, votes } or null. scale 1 = 1440p,
// cx = middle of the game, top = top edge of the game, all in pixels of this picture.
function findColourBar(rgba, W, H, minVotes = 6) {
  const lut = playerLut(), minLen = 7;
  let best = null;
  for (let y = 0; y < H; y++) {
    const runs = [];
    let cur = 0, start = 0;
    for (let x = 0, p = y * W * 4; x <= W; x++, p += 4) {
      const k = x < W ? lut[((rgba[p] >> 3) << 10) | ((rgba[p + 1] >> 3) << 5) | (rgba[p + 2] >> 3)] : 0;
      if (k === cur) continue;
      if (cur && x - start >= minLen) runs.push({ k: cur - 1, m: (start + x) / 2, n: x - start });
      cur = k; start = x;
    }
    if (runs.length < minVotes || new Set(runs.map((r) => r.k)).size < minVotes) continue;
    if (runs.length > 150) { runs.sort((a, b) => b.n - a.n); runs.length = 150; }
    for (const a of runs) for (const b of runs) {
      if (b.k <= a.k || b.m <= a.m) continue;
      for (const [layout, L] of Object.entries(BAR_LAYOUTS)) {
        const at = (i) => slotX(L, i) + L.w / 2;
        const s = (b.m - a.m) / (at(b.k) - at(a.k)), len = L.w * s;
        if (a.n < 0.45 * len || a.n > 1.15 * len || b.n < 0.45 * len || b.n > 1.15 * len) continue;
        const cx = a.m - at(a.k) * s, hit = new Map();
        for (const r of runs) {
          const e = Math.abs(r.m - (cx + at(r.k) * s));
          if (e < 0.15 * len && r.n > 0.45 * len && r.n < 1.15 * len && !(hit.get(r.k)?.e <= e)) hit.set(r.k, { e, m: r.m });
        }
        if (hit.size < minVotes || hit.size < (best?.votes || 0)) continue;
        // straight line through the strips found: x = cx + scale * layout x
        const ks = [...hit.keys()], n = ks.length;
        const mu = ks.reduce((t, k) => t + at(k), 0) / n, mx = ks.reduce((t, k) => t + hit.get(k).m, 0) / n;
        let num = 0, den = 0; for (const k of ks) { num += (at(k) - mu) * (hit.get(k).m - mx); den += (at(k) - mu) ** 2; }
        const scale = num / den, c = mx - scale * mu;
        const err = ks.reduce((t, k) => t + Math.abs(hit.get(k).m - c - scale * at(k)), 0) / n / len;
        // same bar one row lower: keep its lowest row, that is the strip's bottom edge
        const lower = best && best.layout === layout && y - best.y <= 2 && Math.abs(best.scale - scale) < 0.03 * scale;
        if (!best || n > best.votes || (n === best.votes && (lower ? y > best.y || err < best.err : err < best.err)))
          best = { layout, scale, cx: c, votes: n, y, err };
      }
    }
  }
  if (!best) return null;
  return { layout: best.layout, scale: best.scale, cx: best.cx, votes: best.votes, top: best.y + 1 - BAR_LAYOUTS[best.layout].strip * best.scale };
}

// The 10 portrait boxes [x, y, w, h] for a bar found above.
function barBoxes({ layout, scale: s, cx, top }) {
  const L = BAR_LAYOUTS[layout];
  return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => [cx + slotX(L, i) * s, top + L.t * s, L.w * s, (L.b - L.t) * s]);
}

if (typeof module !== 'undefined') module.exports = { heroBarGuesses, colourBars, barRows, BAR_GAP, findColourBar, barBoxes, BAR_LAYOUTS, PLAYER_COLOURS };
