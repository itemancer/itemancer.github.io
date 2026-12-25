// Fill the draft from a Dota 2 screenshot (strategy screen or in-game top bar).
// Everything runs on this device: the picture is never uploaded anywhere.
// Each of the 10 top-bar portraits is compared with every hero portrait
// (docs/heroes/sprite.jpg, made by tools/hero_portraits.py); the user then
// checks the result, marks their own hero and the positions.
(() => {
  const FW = 24, FH = 12;                     // compare at 24x12 pixels
  const BOX = [0.12, 0.08, 0.88, 0.72];       // part of a portrait used (skips edges and bottom icons)
  const FLAT = 2;                              // spread below this is a plain area, not a picture: don't blow it up
  const SURE = 0.5, GAP = 0.1;                 // below this score or margin, ask the user to check (calibrated for Lab features: 113/127 sure, 0 wrong on a phone photo)
  const LAYOUTS = BAR_LAYOUTS;                // top-bar slots, in photo-bar.js
  const small = Object.assign(document.createElement('canvas'), { width: FW, height: FH });
  const sctx = small.getContext('2d', { willReadFrequently: true });
  sctx.imageSmoothingEnabled = true; sctx.imageSmoothingQuality = 'high';
  let refs = null;

  // sRGB 0-255 -> CIE Lab. Lab separates brightness from colour, so a phone photo's
  // colour cast and the screen's moire hurt the match less (tested on a phone photo of
  // all 127 heroes: 123 right instead of 119).
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const fl = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  function lab(r, g, b, out, o) {
    const R = lin(r), G = lin(g), B = lin(b);
    const X = fl((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047), Y = fl(0.2126 * R + 0.7152 * G + 0.0722 * B), Z = fl((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
    out[o] = 116 * Y - 16; out[o + 1] = 500 * (X - Y); out[o + 2] = 200 * (Y - Z);
  }
  function feat(src, x, y, w, h, gray) {
    sctx.drawImage(src, x, y, w, h, 0, 0, FW, FH);
    const d = sctx.getImageData(0, 0, FW, FH).data, c = gray ? 1 : 3, n = FW * FH, v = new Float32Array(n * c);
    for (let i = 0; i < n; i++) {
      if (gray) v[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
      else lab(d[i * 4], d[i * 4 + 1], d[i * 4 + 2], v, i * 3);
    }
    // each channel: subtract its mean and divide by its spread (brightness and contrast drop out)
    for (let k = 0; k < c; k++) {
      let m = 0; for (let i = k; i < v.length; i += c) m += v[i]; m /= n;
      let q = 0; for (let i = k; i < v.length; i += c) { v[i] -= m; q += v[i] * v[i]; }
      q = Math.max(FLAT, Math.sqrt(q / n)); for (let i = k; i < v.length; i += c) v[i] /= q;
    }
    let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s) || 1;
    for (let i = 0; i < v.length; i++) v[i] /= s;
    return v;
  }
  function saturation(src, x, y, w, h) {
    sctx.drawImage(src, x, y, w, h, 0, 0, FW, FH);
    const d = sctx.getImageData(0, 0, FW, FH).data; let s = 0;
    for (let i = 0; i < d.length; i += 4) s += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
    return s / (FW * FH) / 255;
  }
  const loadImg = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });

  async function loadRefs() {
    if (refs) return refs;
    const [index, sheet] = await Promise.all([fetch('heroes/index.json').then((r) => r.json()), loadImg('heroes/sprite.jpg')]);
    const [tw, th] = index.tile;
    refs = [...index.heroes, ...(index.skins || [])].map((h, n) => {
      const x = (n % index.cols) * tw, y = Math.floor(n / index.cols) * th;
      const a = [x + BOX[0] * tw, y + BOX[1] * th, (BOX[2] - BOX[0]) * tw, (BOX[3] - BOX[1]) * th];
      return { name: h.name, color: feat(sheet, ...a, false), gray: feat(sheet, ...a, true) };
    });
    // Portraits the user corrected before (custom skins), kept only on this device.
    for (const l of learned()) refs.push({ name: l.hero, color: Float32Array.from(l.c), gray: Float32Array.from(l.g) });
    return refs;
  }

  const STEPS = {   // how far to look around each slot: a screenshot lines up, a photo doesn't
    exact: { dx: [-0.04, 0, 0.04], dy: [-0.04, 0, 0.04], z: [0.94, 1, 1.06] },
    bar: { dx: [-0.08, -0.04, 0, 0.04, 0.08], dy: [-0.1, -0.05, 0, 0.05, 0.1], z: [0.94, 1, 1.06] },
    loose: { dx: [-0.16, -0.08, 0, 0.08, 0.16], dy: [-0.36, -0.24, -0.12, 0, 0.12, 0.24, 0.36], z: [0.85, 1, 1.15] },
    one: { dx: [0], dy: [0], z: [1] },
    rank: { dx: [0], dy: [-0.2, 0, 0.2], z: [1] },   // quick look, to compare guessed bar positions
  };
  function matchSlot(img, [x0, y0, w, h], steps = STEPS.exact) {
    const gray = saturation(img, x0, y0, w, h) < 0.12;   // dead heroes are shown in grey
    const best = new Float32Array(refs.length).fill(-2);
    const cx0 = (BOX[0] + BOX[2]) / 2, cy0 = (BOX[1] + BOX[3]) / 2;
    for (const dx of steps.dx) for (const dy of steps.dy) for (const z of steps.z) {
      const hw = (BOX[2] - BOX[0]) / 2 * z, hh = (BOX[3] - BOX[1]) / 2 * z;
      const f = feat(img, x0 + (cx0 + dx - hw) * w, y0 + (cy0 + dy - hh) * h, 2 * hw * w, 2 * hh * h, gray);
      refs.forEach((r, k) => { const v = gray ? r.gray : r.color; let s = 0; for (let i = 0; i < f.length; i++) s += f[i] * v[i]; if (s > best[k]) best[k] = s; });
    }
    const byHero = new Map();
    refs.forEach((r, k) => { if (best[k] > (byHero.get(r.name) ?? -2)) byHero.set(r.name, best[k]); });
    const ranked = [...byHero].sort((a, b) => b[1] - a[1]);
    const [[hero, score], [, second]] = ranked;
    // features of the plain centre crop, saved if the user corrects this slot
    const a = [x0 + BOX[0] * w, y0 + BOX[1] * h, (BOX[2] - BOX[0]) * w, (BOX[3] - BOX[1]) * h];
    return { hero, score, gray, sure: score >= SURE && score - second >= GAP, byHero, c: feat(img, ...a, false), g: feat(img, ...a, true) };
  }

  // --- Learned portraits (custom skins): stored in this browser only ---
  // v2: features changed to Lab in Dec 2026, so portraits learned with the old features are dropped
  const LEARN_KEY = 'photoLearned2', LEARN_MAX = 80;
  function learned() { try { return JSON.parse(localStorage.getItem(LEARN_KEY)) || []; } catch { return []; } }
  function learn(items) {
    if (!items.length) return;
    const round = (v) => Array.from(v, (x) => Math.round(x * 1000) / 1000);
    const list = [...items.map((f) => ({ hero: f.hero, c: round(f.c), g: round(f.g) })), ...learned()].slice(0, LEARN_MAX);
    try { localStorage.setItem(LEARN_KEY, JSON.stringify(list)); } catch { /* storage full or blocked: skip */ }
    refs = null;   // rebuild with the new portraits next time
  }

  // --- Your own hero's name (text is the same whatever skin you use) ---
  // Read with Tesseract.js, which runs in this browser (its files come from jsdelivr).
  let ocrWorker = null;
  async function ocr() {
    if (ocrWorker) return ocrWorker;
    if (!window.Tesseract) await new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@7/dist/tesseract.min.js'; sc.onload = ok; sc.onerror = no; document.head.append(sc); });
    ocrWorker = await Tesseract.createWorker('eng');
    await ocrWorker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ-' " });
    return ocrWorker;
  }
  function textCrop(img, x, y, w, h, scale) {
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(w * scale), height: Math.round(h * scale) });
    const g = c.getContext('2d'); g.filter = 'grayscale(1) invert(1)'; g.imageSmoothingQuality = 'high';
    g.drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
    return c;
  }
  const norm = (t) => t.toUpperCase().replace(/[^A-Z]/g, '');
  function closest(text) {
    const t = norm(text); if (t.length < 3) return null;
    let best = null;
    for (const name of new Set(refs.map((r) => r.name))) {
      const n = norm(name);
      const d = t.includes(n) ? 0 : lev(t, n) - Math.max(0, t.length - n.length);
      const score = 1 - d / n.length;
      if (!best || score > best.score) best = { name, score };
    }
    return best && best.score >= 0.75 ? best.name : null;
  }
  function lev(a, b) {
    const d = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } }
    return d[b.length];
  }
  async function myHeroName(img, frame) {
    const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    const { scale: s, cx: c, top, layout } = frame || { scale: H / 1440, cx: W / 2, top: 0 };
    const left = Math.abs(c - W / 2) < 0.02 * W ? 0 : c - 1280 * s;   // left edge of the game (a window is taken as 16:9)
    const regions = [
      ['strategy', left + 300 * s, top + 205 * s, 800 * s, 70 * s, 1],   // "ENTERING BATTLE AS <HERO>"
      ['ingame', c - 560 * s, top + 1218 * s, 180 * s, 32 * s, 3],       // name above your portrait
    ].filter(([l, x, y, rw, rh]) => (!layout || l === layout) && x >= 0 && y >= 0 && x + rw <= W && y + rh <= H)
      .map(([, x, y, rw, rh, z]) => textCrop(img, x, y, rw, rh, z * Math.max(1, 1 / s)));
    if (!regions.length) return null;   // that part of the screen is not in the picture
    const w = await ocr();
    for (const r of regions) { const hit = closest((await w.recognize(r)).data.text); if (hit) return hit; }
    return null;
  }

  // Slots inside a box the user drew around the hero bar (first hero to last hero).
  function slotsInBox(L, [bx, by, bw, bh]) {
    const left = L.rad, right = L.dire + 4 * L.step + L.w, s = bw / (right - left);
    return ['rad', 'dire'].flatMap((side) => [0, 1, 2, 3, 4].map((i) => [bx + (L[side] + L.step * i - left) * s, by, L.w * s, bh]));
  }

  // A draft has 10 different heroes. Give each slot its best hero that no other slot
  // claims with a higher score (greedy over all slot-hero scores, best first). A slot
  // that had to take its 2nd-or-lower choice is marked "check".
  function unique(found) {
    const pairs = found.flatMap((f, i) => [...f.byHero].map(([hero, score]) => ({ i, hero, score })));
    pairs.sort((a, b) => b.score - a.score);
    const slotDone = new Set(), heroUsed = new Set();
    for (const p of pairs) {
      if (slotDone.has(p.i) || heroUsed.has(p.hero)) continue;
      slotDone.add(p.i); heroUsed.add(p.hero);
      const f = found[p.i];
      if (p.hero !== f.hero) { f.hero = p.hero; f.score = p.score; f.sure = false; }
      if (slotDone.size === found.length) break;
    }
    return found;
  }

  // Photo of a monitor: guess the bar from the health bars under the portraits (photo-bar.js),
  // then keep the Radiant and Dire rows whose portraits look most like heroes.
  function fromHealthBars(img, W, H) {
    if (typeof heroBarGuesses !== 'function') return null;
    const cw = Math.min(2000, W), k = W / cw;
    const c = Object.assign(document.createElement('canvas'), { width: cw, height: Math.round(H / k) });
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, c.width, c.height);
    const guesses = heroBarGuesses(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    // Portrait slots narrower than 2% of the photo are unit health bars on the map, not the hero bar
    const ok = (bs) => bs[0][2] >= 0.02 * W && bs.every(([x, y, w, h]) => x >= 0 && y >= 0 && x + w <= W && y + h <= H);
    const scored = (list) => list.map((b) => b.map((v) => v.map((n) => n * k))).filter(ok)
      .map((bs) => ({ bs, s: bs.reduce((t, bx) => t + matchSlot(img, bx, STEPS.rank).score, 0) }));
    // Radiant and Dire are picked together: same slot size (within 40%) and about the same height
    let best = null;
    for (const r of scored(guesses.rad)) for (const d of scored(guesses.dire)) {
      const ratio = d.bs[0][2] / r.bs[0][2];
      if (ratio < 0.7 || ratio > 1.4 || Math.abs(d.bs[0][1] - r.bs[4][1]) > 1.5 * r.bs[0][2] || d.bs[0][0] < r.bs[4][0]) continue;
      if (!best || r.s + d.s > best.s) best = { s: r.s + d.s, boxes: [...r.bs, ...d.bs] };
    }
    return best && best.boxes;
  }

  // Pixels of a part of the picture (all of it by default).
  function pixels(img, [x, y, w, h]) {
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(w), height: Math.round(h) });
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
    return g.getImageData(0, 0, c.width, c.height).data;
  }

  // Bar whose colour strips were cut off (a tight crop, or a box the user drew): the bar fills most
  // of the width and its top is near the top, so try the sizes and places that fit. Returns the best
  // place for each layout.
  function fitBar([bx, by, bw], img) {
    const score = (bar, slotsToTry) => { const b = barBoxes(bar); // a grey area looks a little like many dead heroes, so grey counts for less
      return slotsToTry.reduce((t, i) => { const m = matchSlot(img, b[i], STEPS.one); return t + m.score * (m.gray ? 0.6 : 1); }, 0); };
    const all = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], best = [];
    for (const [layout, L] of Object.entries(LAYOUTS)) {
      const left = L.rad, width = L.dire + 4 * L.step + L.w - left, list = [];
      const at = (scale, x, cut) => ({ layout, scale, cx: x - left * scale, top: by - (L.t + cut * (L.b - L.t)) * scale });
      for (let f = 1.03; f >= 0.84; f -= 0.01) {
        const scale = bw * f / width, room = bw * (1 - f), step = 0.12 * L.w * scale;
        for (let x = Math.min(0, room); x <= Math.max(0, room) + 1e-6; x += step) for (const cut of [-0.12, 0, 0.12]) {
          const bar = at(scale, bx + x, cut);
          list.push({ bar, s: score(bar, [0, 4, 5, 9]) });
        }
      }
      list.sort((a, b) => b.s - a.s);
      const top = list.slice(0, 10).map(({ bar }) => ({ bar, s: score(bar, all) })).sort((a, b) => b.s - a.s)[0];
      // small steps around the best one: a 1% size error moves the last hero by a tenth of its width
      for (let size = 0.08; size > 0.01; size /= 2) for (const [ds, dx, dy] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const w = L.w * top.bar.scale, scale = top.bar.scale * (1 + ds * size / 7);
        const bar = { layout, scale, cx: top.bar.cx + dx * size * w, top: top.bar.top + dy * size * w / 2 };
        const v = score(bar, all); if (v > top.s) { top.s = v; top.bar = bar; }
      }
      best.push(top);
    }
    return best.map((t) => t.bar);
  }

  // Where the hero bar is, tried from surest to slowest:
  // 1. the ten player colours (any size, any place)  2. full-screen layout
  // 3. a crop of just the bar  4. health bars, for a phone photo of the monitor
  async function detect(img, box) {
    await loadRefs();
    const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    let out = null;
    const strip = W > 5 * H;   // no screen is this wide: a crop of the bar
    const good = () => out && out.total / 10 >= 0.6;
    const tryBoxes = (layout, boxes, steps, frame = null) => {
      if (!boxes || boxes.some(([x, , w]) => x < -0.3 * w || x + 0.7 * w > W)) return;
      const found = unique(boxes.map((bx) => ({ ...matchSlot(img, bx, steps), box: bx })));
      const total = found.reduce((t, f) => t + f.score, 0);
      if (!out || total > out.total) out = { layout, total, found, frame };
    };
    const tryBar = (bar, steps) => bar && tryBoxes(bar.layout, barBoxes(bar), steps, bar);
    const area = box ? [Math.max(0, box[0]), Math.max(0, box[1]), Math.min(W - box[0], box[2]), Math.min(H - box[1], box[3])] : [0, 0, W, H];
    const bar = findColourBar(pixels(img, area), Math.round(area[2]), Math.round(area[3]));
    if (bar) tryBar({ ...bar, cx: bar.cx + area[0], top: bar.top + area[1] }, STEPS.bar);
    if (!box && !strip && !good()) for (const layout of Object.keys(LAYOUTS)) tryBar({ layout, scale: H / 1440, cx: W / 2, top: 0 }, STEPS.exact);
    if (!good() && (box || strip)) for (const b of fitBar(area, img)) tryBar(b, STEPS.loose);
    if (box) for (const [layout, L] of Object.entries(LAYOUTS)) { if (!good()) tryBoxes(layout, slotsInBox(L, box), STEPS.loose); }
    else if (!strip && !good()) tryBoxes('photo', fromHealthBars(img, W, H), STEPS.loose);
    return out;
  }

  // Positions 1-5 for one team: the assignment with the highest combined play share.
  function positions(heroes) {
    const share = (h, p) => Math.log((D.posShare?.[h]?.[p] || 0) + 0.01);
    let best = null;
    const perm = (rest, acc) => {
      if (!rest.length) { const s = acc.reduce((t, p, i) => t + share(heroes[i], p), 0); if (!best || s > best.s) best = { s, acc }; return; }
      rest.forEach((p, i) => perm([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, p]));
    };
    perm(['1', '2', '3', '4', '5'], []);
    return best.acc;
  }

  // --- UI ---
  const dlg = document.getElementById('photoDlg'), file = document.getElementById('photoFile');
  let current = null;

  function thumb(img, [x, y, w, h]) {
    const c = Object.assign(document.createElement('canvas'), { width: 96, height: 54 });
    c.getContext('2d').drawImage(img, x, y, w, h, 0, 0, 96, 54);
    return c.toDataURL('image/jpeg', 0.8);
  }

  function show(img, res) {
    const team = (k) => res.found.slice(k * 5, k * 5 + 5);
    const pos = [positions(team(0).map((f) => f.hero)), positions(team(1).map((f) => f.hero))];
    const meGuess = res.found.findIndex((f) => f.hero === state.you.hero);
    const row = (f, i) => `<div class="prow${f.sure ? '' : ' unsure'}">
      <img src="${thumb(img, f.box)}" alt="">
      <button type="button" class="phero" data-i="${i}" data-hero="${esc(f.hero)}" aria-label="Hero ${i + 1}: ${esc(f.hero)}, tap to change"><img src="${esc(heroImg(f.hero))}" alt=""><span>${esc(f.hero)}</span></button>
      <select data-i="${i}" data-f="pos" data-was="${pos[i < 5 ? 0 : 1][i % 5] || ''}" aria-label="Position">${['1', '2', '3', '4', '5'].map((p) => `<option${p === pos[i < 5 ? 0 : 1][i % 5] ? ' selected' : ''}>${p}</option>`).join('')}</select>
      <label class="me"><input type="radio" name="photoMe" value="${i}"${i === meGuess ? ' checked' : ''}> Me</label>
      ${f.sure ? '' : '<span class="chk">check</span>'}
    </div>`;
    document.getElementById('photoTeams').innerHTML =
      `<div class="pteam"><div class="label">Radiant (left)</div>${team(0).map((f, i) => row(f, i)).join('')}</div>` +
      `<div class="pteam"><div class="label">Dire (right)</div>${team(1).map((f, i) => row(f, i + 5)).join('')}</div>`;
    const unsure = res.found.filter((f) => !f.sure).length;
    document.getElementById('photoMsg').textContent = (unsure ? `${unsure} hero${unsure > 1 ? 'es' : ''} with an orange outline may be wrong (custom portraits are hard to read). ` : '') + 'Tap “Me” on your hero, fix positions if needed.' + (unsure >= 4 ? ' Many unsure: see “Tips for a good photo” under the photo buttons.' : '');
    // Many unsure (a hard photo): offer to drag a box around the bar instead of fixing each hero
    const mark = document.getElementById('photoMark');
    mark.hidden = unsure < 4;
    mark.onclick = () => { mark.hidden = true; markBar(img); };
    if (!dlg.open) dlg.showModal();
  }

  const msg = (t) => { document.getElementById('photoMsg').textContent = t; };
  const readBtn = document.getElementById('photoRead'), useBtn = document.getElementById('photoUse');

  async function run(blob, fromScreen = false) {
    msg('Reading the picture…');
    document.getElementById('photoTeams').innerHTML = '';
    readBtn.hidden = true; useBtn.hidden = false; document.getElementById('photoMark').hidden = true;
    if (!dlg.open) dlg.showModal();
    const url = URL.createObjectURL(blob);
    try {
      const img = await loadImg(url);
      current = await detect(img);
      // A photo of a monitor (or an odd screen size) doesn't line up: ask where the bar is.
      if (!current || current.total / 10 < 0.6) {
        if (!fromScreen) { markBar(img); return; }
        useBtn.hidden = true;
        msg('The 10 heroes are not in what you shared. Click “Read my screen” again during the strategy screen or a game, and pick the Dota 2 window.');
        return;
      }
      show(img, current);
      markMe(img, current);
    } catch (e) {
      useBtn.hidden = true;
      msg('Could not read this picture. Try a PNG or JPG.');
    } finally { URL.revokeObjectURL(url); }
  }

  // "Read my screen": the browser asks which window to share, one picture is taken from it and
  // sharing stops at once. Nothing is recorded or sent.
  const isBlack = (v) => { sctx.drawImage(v, 0, 0, FW, FH); return sctx.getImageData(0, 0, FW, FH).data.every((x, i) => i % 4 === 3 || x < 12); };
  const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
  async function readScreen() {
    let stream;
    const opts = { video: { displaySurface: 'window', frameRate: 5 }, audio: false, selfBrowserSurface: 'exclude' };
    if (window.CaptureController?.prototype.setFocusBehavior) {   // stay on this page after picking the window
      opts.controller = new CaptureController();
      try { opts.controller.setFocusBehavior('no-focus-change'); } catch { /* older browser: it switches to Dota, still works */ }
    }
    try { stream = await navigator.mediaDevices.getDisplayMedia(opts); } catch { return; }   // the user closed the browser's window list
    try {
      const v = Object.assign(document.createElement('video'), { srcObject: stream, muted: true });
      await v.play();
      // The first pictures can be black: wait up to 2 seconds for a real one
      for (let i = 0; i < 20 && (!v.videoWidth || isBlack(v)); i++) await pause(100);
      if (!v.videoWidth || isBlack(v)) {
        document.getElementById('photoTeams').innerHTML = ''; readBtn.hidden = useBtn.hidden = true; document.getElementById('photoMark').hidden = true;
        msg('Dota sent a black picture. In Dota: Settings → Video → Display mode → Borderless window, then try again. Or take a screenshot and paste it with Ctrl+V.');
        if (!dlg.open) dlg.showModal();
        return;
      }
      const c = Object.assign(document.createElement('canvas'), { width: v.videoWidth, height: v.videoHeight });
      c.getContext('2d').drawImage(v, 0, 0);
      stream.getTracks().forEach((t) => t.stop());
      await run(await new Promise((ok) => c.toBlob(ok)), true);
    } finally { stream.getTracks().forEach((t) => t.stop()); }
  }

  // Let the user drag a box around the 10 hero pictures, then read inside it.
  function markBar(img) {
    const W = img.naturalWidth, H = img.naturalHeight;
    const c = Object.assign(document.createElement('canvas'), { id: 'barCanvas', width: Math.min(W, 1600) });
    c.height = Math.round(H * c.width / W);
    const g = c.getContext('2d'), k = W / c.width;
    let box = null, start = null;
    const draw = () => {
      g.drawImage(img, 0, 0, c.width, c.height);
      if (box) { g.strokeStyle = '#f2a541'; g.lineWidth = Math.max(2, c.width / 400); g.strokeRect(...box); }
    };
    const at = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; };
    c.addEventListener('pointerdown', (e) => { start = at(e); c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointermove', (e) => {
      if (!start) return; const [x, y] = at(e);
      box = [Math.min(x, start[0]), Math.min(y, start[1]), Math.abs(x - start[0]), Math.abs(y - start[1])]; draw();
    });
    c.addEventListener('pointerup', () => { start = null; readBtn.hidden = !(box && box[2] > 20 && box[3] > 5); });
    const teams = document.getElementById('photoTeams'); teams.innerHTML = ''; teams.append(c); draw();
    document.getElementById('photoMark').hidden = true;
    msg('Couldn’t find the hero bar by itself. Drag a box around the 10 hero pictures at the top (first hero to last hero), then tap “Read this bar”.');
    useBtn.hidden = true; readBtn.hidden = true;
    readBtn.onclick = async () => {
      if (!box) return;
      readBtn.hidden = true; msg('Reading the bar…');
      current = await detect(img, box.map((v) => v * k));
      useBtn.hidden = false;
      show(img, current);
    };
  }

  // Hero buttons in the photo rows open the main page's grid picker.
  function setHero(i, name) {
    const b = dlg.querySelector(`.phero[data-i="${i}"]`);
    if (!b) return;
    b.dataset.hero = name;
    b.setAttribute('aria-label', `Hero ${i + 1}: ${name}, tap to change`);
    b.querySelector('img').src = heroImg(name);
    b.querySelector('span').textContent = name;
    const row = b.closest('.prow'); row.classList.remove('unsure'); row.querySelector('.chk')?.remove();
  }
  // Positions stay 1-5 unique per team: the teammate who had the chosen position takes the old one
  dlg.addEventListener('change', (ev) => {
    const sel = ev.target.closest('select[data-f="pos"]');
    if (!sel) return;
    const team = +sel.dataset.i < 5 ? 0 : 1;
    const mate = [...dlg.querySelectorAll('select[data-f="pos"]')].find((x) => x !== sel && (+x.dataset.i < 5 ? 0 : 1) === team && x.value === sel.value);
    if (mate) { mate.value = sel.dataset.was; mate.dataset.was = mate.value; }
    sel.dataset.was = sel.value;
  });
  dlg.addEventListener('click', (ev) => {
    const b = ev.target.closest('.phero');
    if (!b) return;
    const i = +b.dataset.i;
    const taken = new Set([...dlg.querySelectorAll('.phero')].filter((x) => x !== b).map((x) => x.dataset.hero));
    openHeroPicker(b.dataset.hero, taken, (name) => setHero(i, name));
  });

  async function markMe(img, res) {
    // Your hero: from the PC helper if it is paired and in a game (exact), else read the name (OCR).
    let name = (window.liveHero && window.liveHero()) || null;
    if (!name) { try { name = await myHeroName(img, res.frame); } catch { /* OCR unavailable offline: user marks Me */ } }
    if (!name || current !== res || !dlg.open) return;
    // your slot: where your hero scores best, preferring slots not already sure of another hero
    let at = -1, top = -9;
    res.found.forEach((f, i) => { const v = (f.byHero.get(name) ?? -2) + (f.sure && f.hero !== name ? -1 : 0); if (v > top) { top = v; at = i; } });
    if (at < 0) return;
    // if another row already shows this hero, swap the two so the draft stays unique
    const other = [...dlg.querySelectorAll('.phero')].find((x) => x.dataset.hero === name && +x.dataset.i !== at);
    const old = dlg.querySelector(`.phero[data-i="${at}"]`)?.dataset.hero;
    if (other && old) setHero(+other.dataset.i, old);
    setHero(at, name);
    const radio = dlg.querySelector(`input[name="photoMe"][value="${at}"]`); if (radio) radio.checked = true;
    const left = dlg.querySelectorAll('.prow.unsure').length;
    document.getElementById('photoMsg').textContent = `Found you: ${name}. ` + (left ? `${left} hero${left > 1 ? 'es' : ''} with an orange outline may be wrong. ` : '') + 'Fix positions if needed.';
  }

  function apply() {
    const pick = (i, f) => (f === 'hero' ? dlg.querySelector(`.phero[data-i="${i}"]`).dataset.hero : dlg.querySelector(`select[data-i="${i}"][data-f="${f}"]`).value);
    const me = dlg.querySelector('input[name="photoMe"]:checked');
    if (!me) { document.getElementById('photoMsg').textContent = 'Tap “Me” on your hero first.'; return; }
    const m = +me.value, mine = m < 5 ? [0, 1, 2, 3, 4] : [5, 6, 7, 8, 9], theirs = m < 5 ? [5, 6, 7, 8, 9] : [0, 1, 2, 3, 4];
    state.you = { hero: pick(m, 'hero'), pos: pick(m, 'pos') };
    state.allies = mine.filter((i) => i !== m).map((i) => ({ hero: pick(i, 'hero'), pos: pick(i, 'pos') }));
    state.enemies = theirs.map((i) => ({ hero: pick(i, 'hero'), pos: pick(i, 'pos') }));
    // remember portraits the user had to fix, so this skin is known next time
    learn(current.found.map((f, i) => ({ ...f, hero: pick(i, 'hero') })).filter((f, i) => f.hero !== current.found[i].hero || !current.found[i].sure));
    dlg.close(); writeHash(); renderSlots(); refresh();
  }

  const cam = document.getElementById('photoCam'), camBtn = document.getElementById('photoCamBtn');
  camBtn.hidden = !matchMedia('(pointer: coarse)').matches;   // phones and tablets
  const scrBtn = document.getElementById('photoScreenBtn');
  scrBtn.hidden = !navigator.mediaDevices?.getDisplayMedia || matchMedia('(pointer: coarse)').matches;   // computers only
  scrBtn.addEventListener('click', readScreen);
  document.getElementById('photoBtn').addEventListener('click', () => file.click());
  camBtn.addEventListener('click', () => cam.click());
  for (const input of [file, cam]) input.addEventListener('change', () => { if (input.files[0]) run(input.files[0]); input.value = ''; });
  document.getElementById('photoUse').addEventListener('click', apply);
  document.getElementById('photoCancel').addEventListener('click', () => dlg.close());
  document.addEventListener('paste', (ev) => {
    const item = [...(ev.clipboardData?.items || [])].find((x) => x.type.startsWith('image/'));
    if (item) { ev.preventDefault(); run(item.getAsFile()); }
  });
  window.photoDetect = detect;   // for testing in the console
})();
