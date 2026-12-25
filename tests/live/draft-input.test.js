// Tests for hero search and draft links in docs/shared.js. Run: node --test "tests/live/*.test.js"
const test = require('node:test');
const assert = require('node:assert/strict');
const { searchHeroes, cleanDraft } = require('../../docs/shared.js');
const HEROES = require('../../docs/heroes/index.json').heroes.map((h) => h.name).sort();

test('search: first letters, nicknames, spaces and hyphens', () => {
  const first = { wk: 'Wraith King', qop: 'Queen of Pain', cm: 'Crystal Maiden', sf: 'Shadow Fiend', am: 'Anti-Mage', 'anti mage': 'Anti-Mage', antimage: 'Anti-Mage', pa: 'Phantom Assassin',
    furion: "Nature's Prophet", natures: "Nature's Prophet", np: "Nature's Prophet", wisp: 'Io', kotl: 'Keeper of the Light', lc: 'Legion Commander', LION: 'Lion', 'king': 'Monkey King', es: 'Earthshaker' };
  for (const [q, want] of Object.entries(first)) assert.equal(searchHeroes(HEROES, q)[0], want, q);
  assert.deepEqual(searchHeroes(HEROES, 'zzzz'), []);
  assert.equal(searchHeroes(HEROES, '  ').length, HEROES.length);
  assert.ok(searchHeroes(HEROES, 'es').includes('Earth Spirit') && searchHeroes(HEROES, 'rage') !== null);
});
test('links: any case works, unknown heroes, repeats and bad positions are dropped', () => {
  assert.deepEqual(cleanDraft([{ hero: 'lion', pos: '4' }, { hero: 'Foo', pos: '1' }, { hero: 'Lion', pos: '5' }, { hero: 'Axe', pos: '9' }, { hero: '<img>', pos: '1' }, { hero: '', pos: '' }], HEROES),
    [{ hero: 'Lion', pos: '4' }, { hero: '', pos: '' }, { hero: '', pos: '' }, { hero: 'Axe', pos: '' }, { hero: '', pos: '' }, { hero: '', pos: '' }]);
});
