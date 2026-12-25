// Tests for findColourBar in docs/photo-bar.js: the hero bar found from the ten player colours,
// at any size and place. The pictures are drawn here, so no real screenshot is stored.
// Run: node --test "tests/photo/*.test.js"
const test = require('node:test');
const assert = require('node:assert/strict');
const { findColourBar, barBoxes, BAR_LAYOUTS, PLAYER_COLOURS } = require('../../docs/photo-bar.js');

// A noisy picture with the strips of a bar: scale 1 = 1440p, cx = middle of the game, top = its top edge
function picture(W, H, bar, skip = []) {
  const px = new Uint8Array(W * H * 4);
  let seed = 7;
  for (let i = 0; i < W * H * 4; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; px[i] = i % 4 === 3 ? 255 : 30 + ((seed >> 16) % 160); }
  if (bar) {
    const L = BAR_LAYOUTS[bar.layout], s = bar.scale;
    PLAYER_COLOURS.forEach((c, i) => {
      if (skip.includes(i)) return;
      const x = bar.cx + ((i < 5 ? L.rad : L.dire - 5 * L.step) + L.step * i) * s;
      for (let y = Math.max(0, Math.round(bar.top)); y < bar.top + L.strip * s; y++) for (let k = Math.round(x + 0.1 * L.w * s); k < x + 0.9 * L.w * s; k++) if (k >= 0 && k < W) px.set([...c, 255], (y * W + k) * 4);
    });
  }
  return px;
}
function check(W, H, bar, skip) {
  const got = findColourBar(picture(W, H, bar, skip), W, H);
  assert.ok(got, 'bar found');
  assert.equal(got.layout, bar.layout);
  const w = BAR_LAYOUTS[bar.layout].w * bar.scale;
  barBoxes(got).forEach(([x, y], i) => {
    const [ex, ey] = barBoxes(bar)[i];
    assert.ok(Math.abs(x - ex) < 0.06 * w, `slot ${i + 1}: x ${x.toFixed(1)}, want ${ex.toFixed(1)}`);
    assert.ok(Math.abs(y - ey) <= 1.5, `slot ${i + 1}: y ${y.toFixed(1)}, want ${ey.toFixed(1)}`);
  });
}

for (const layout of ['ingame', 'strategy']) {
  test(`${layout}: full screen`, () => check(2560, 300, { layout, scale: 1, cx: 1280, top: 0 }));
  test(`${layout}: a small window in the corner of a bigger screen`, () => check(1920, 700, { layout, scale: 0.4, cx: 1300, top: 320 }));
  test(`${layout}: just the bar`, () => check(layout === 'ingame' ? 1130 : 2030, 60, { layout, scale: 1, cx: layout === 'ingame' ? 570 : 1015, top: 0 }));
  test(`${layout}: four strips hidden (a window or the mouse on top)`, () => check(1920, 200, { layout, scale: 0.75, cx: 960, top: 20 }, [1, 4, 6, 8]));
}
test('too few strips: no bar', () => assert.equal(findColourBar(picture(1920, 200, { layout: 'ingame', scale: 0.75, cx: 960, top: 20 }, [1, 2, 4, 6, 8]), 1920, 200), null));
test('a picture without Dota: no bar', () => assert.equal(findColourBar(picture(1000, 400, null), 1000, 400), null));
