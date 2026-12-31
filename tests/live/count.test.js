// The counter: which names are sent, and that nothing else can be (docs/count.js). tests/browser/count.js tries it on the page
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const { clickName, changeName, COUNTED, CHANGED, device, visitGroup, nextVisit, stay } = require('../../docs/count.js');
const el = (selector, more = {}) => { const e = { dataset: {}, ...more, closest: (s) => (s === selector ? e : null) }; return e; };
const MIN = 60 * 1000;

test('a click on a counted part gives one short name', () => {
  assert.equal(clickName(el('[data-view]', { dataset: { view: 'midway' } })), 'tab-midway');
  assert.equal(clickName(el('[data-midway]', { dataset: { midway: 'npc_dota_hero_axe' } })), 'midway-axe');
  assert.equal(clickName(el('#photoUse')), 'use-this-draft');
  assert.equal(clickName(el('#lvSpeak', { checked: true })), 'spoken-tips-on');
  assert.deepEqual(['#lcGame', '#gsFull', '#gsSpeak'].map((x) => clickName(el(x))), ['game-screen', 'game-full-page', 'game-spoken-tips']);
  assert.equal(clickName(el('[data-feedback]', { dataset: { feedback: 'a-little' } })), 'feedback-a-little');
  assert.equal(clickName(el('a[href]', { hostname: 'liquipedia.net' })), 'link-liquipedia.net');
  assert.equal(changeName(el('#rank')), 'rank');
  assert.equal(clickName(el('p')), null);
});
test('names never hold what somebody typed or picked: only event heroes and link hosts come from the page', () => {
  const made = [...COUNTED, ...CHANGED].filter(([, name]) => typeof name !== 'string').map(([where, name]) => [where, String(name)]);
  assert.deepEqual(made.map(([w]) => w), ['[data-view]', '[data-midway]', '[data-build]', '#lvSpeak', 'details > summary', '[data-feedback]', 'a[href]']);
  for (const [, code] of made) assert.ok(!/\.value|textContent|href\b|search|hash/.test(code), code);
});
test('phone or computer stands in front', () => assert.deepEqual([device(true) + 'share', device(false) + 'share'], ['phone/share', 'computer/share']));
test('the names without a click are known ones', () => {
  const code = fs.readdirSync(path.join(__dirname, '../../docs')).filter((f) => /\.(js|html)$/.test(f) && f !== 'count.js').map((f) => fs.readFileSync(path.join(__dirname, '../../docs', f), 'utf8')).join('\n');
  assert.deepEqual([...code.matchAll(/countOnce(?:\?\.)?\((.*?)\);/g)].map((m) => m[1]).sort(),
    ["'draft-filled'", "'feedback-shown'", "'info-cards'", "'live-connected'", "'review-shown'", "s.win_team === s.team ? 'live-won' : 'live-lost', 'match ' + s.match_id"]);
});
test('a visit ends after 30 minutes away, and the number goes up by one', () => {
  const one = nextVisit(null, 0);
  assert.deepEqual(one, { n: 1, last: 0, sent: [], sec: {}, asked: false });
  const still = nextVisit({ ...one, sent: ['share'], sec: { all: 50 } }, 29 * MIN);
  assert.deepEqual([still.n, still.last, still.sent, still.sec], [1, 29 * MIN, ['share'], { all: 50 }]);
  const two = nextVisit({ ...still, asked: true }, 60 * MIN);
  assert.deepEqual(two, { n: 2, last: 60 * MIN, sent: [], sec: {}, asked: true });
  assert.deepEqual([1, 2, 3, 4, 9, 10, 400].map(visitGroup), ['1', '2', '3', '4-to-9', '4-to-9', '10-or-more', '10-or-more']);
});
test('minutes are counted once each, for the site and for the open tab', () => {
  let v = nextVisit(null, 0); const names = [];
  for (let i = 0; i < 6 * 6; i++) { const r = stay(v, i < 12 ? 'build' : 'live', 10); v = r.visit; names.push(...r.names); }   // 2 minutes Draft builds, 4 Live
  assert.deepEqual(names, ['stayed-1-min', 'on-build-1-min', 'on-live-1-min', 'stayed-5-min']);
  assert.deepEqual(v.sec, { all: 360, build: 120, live: 240 });
});
