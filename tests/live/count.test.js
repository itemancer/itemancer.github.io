// The click counter: which names are sent, and that nothing else can be (docs/count.js)
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const { clickName, COUNTED } = require('../../docs/count.js');
const page = ['index.html', 'midway.js'].map((f) => fs.readFileSync(path.join(__dirname, '../../docs', f), 'utf8')).join('\n');
const el = (selector, dataset = {}) => ({ closest: (s) => (s === selector ? { dataset } : null) });

test('a click on a counted part gives one short name', () => {
  assert.equal(clickName(el('[data-view]', { view: 'midway' })), 'tab-midway');
  assert.equal(clickName(el('[data-midway]', { midway: 'npc_dota_hero_axe' })), 'midway-axe');
  assert.equal(clickName(el('#photoUse')), 'use-this-draft');
  assert.equal(clickName(el('a[href^="https://apps.microsoft.com/"]')), 'microsoft-store');
});
test('other clicks are not counted', () => assert.equal(clickName(el('#share')), null));
test('every counted button is really on the page', () => {
  for (const [where] of COUNTED) {
    const text = where.startsWith('#') ? `id="${where.slice(1)}"` : where.startsWith('[') ? where.slice(1, -1) + '="' : where.match(/"(.+)"/)[1];
    assert.ok(page.includes(text), where);
  }
});
