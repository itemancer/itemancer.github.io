// The event data file: every hero has builds and augments the page can show
const test = require('node:test');
const assert = require('node:assert/strict');
const d = require('../../docs/midway.json');

test('augments: three known ones per hero, one of the three kinds per item, texts for people', () => {
  assert.ok(Object.keys(d.heroes).length >= 28);
  for (const [hero, h] of Object.entries(d.heroes)) {
    assert.equal(h.augments.best.length, 3, hero);
    for (const a of h.augments.best) assert.ok(a.startsWith(hero.slice(14)) && d.augments.abilities[a]?.length === 3, a);
  }
  const items = Object.entries(d.augments.items);
  assert.ok(items.length >= 8);
  for (const [k, [kind, more]] of items) assert.ok(['stat', 'active', 'charge'].includes(kind) && more >= 0.02 && more < 0.3, k);
  for (const [key, name, text] of Object.values(d.augments.abilities)) assert.ok(/^[a-z_0-9]*$/.test(key) && name && !/_|undefined|NaN/.test(name + text), name + text);
});
