// Items winners buy against this draft (docs/shared.js draftBuys, withDraftBuys)
const test = require('node:test');
const assert = require('node:assert');
const { draftBuys, withDraftBuys } = require('../../docs/shared.js');
const row = (item, enemy_hero, usual_share, shift, avg_minute = '36') => ({ item, enemy_hero, usual_share: String(usual_share), shift: String(shift), avg_minute });
const foes = (...n) => n.map((hero) => ({ hero, pos: '1' }));
const rows = [row('Monkey King Bar', 'Phantom Assassin', 0.1, 1.74), row('Monkey King Bar', 'Windranger', 0.1, 1.1),
  row('Silver Edge', 'Bristleback', 0.3, 2.0, '24'), row('Shadow Blade', 'Bristleback', 0.3, 1.6, '18'), row('Nullifier', 'Necrophos', 0.02, 1.3)];

test('draft counters: strong ones are listed with their share, weak ones are not', () => {
  assert.deepEqual(draftBuys(rows, foes('Lion')), []);
  const [mkb, ...rest] = draftBuys(rows, foes('Phantom Assassin', 'Lion', 'Windranger'));
  assert.equal(rest.length, 0);
  assert.equal(mkb.item, 'Monkey King Bar'); assert.equal(mkb.min, 36); assert.equal(mkb.usual, 0.1);
  assert.ok(Math.abs(mkb.share - 0.4837) < 0.001, mkb.share);          // 0.75 x (1.74 + 1.1) in log-odds
  assert.deepEqual(mkb.vs, ['Phantom Assassin', 'Windranger']);         // strongest reason first
  assert.deepEqual(draftBuys(rows, foes('Necrophos')), []);             // 2% -> 5%: a real shift, still rare
});

test('draft counters: only the finished item is listed when its part counters too', () => {
  const got = draftBuys(rows, foes('Bristleback'), { 'Shadow Blade': ['Silver Edge'] }).map((x) => x.item);
  assert.deepEqual(got, ['Silver Edge']);
});

test('draft counters join the build at their minute, once, and leave the original row alone', () => {
  const b = { hero: 'Sven', item_1: 'Magic Wand (4m)', item_2: 'Blink Dagger (20m)', item_3: 'Satanic (40m)', item_4: '' };
  const out = withDraftBuys(b, [{ item: 'Monkey King Bar', min: 36 }, { item: 'Blink Dagger', min: 18 }, { item: 'Nullifier', min: null }]);
  assert.deepEqual([out.item_1, out.item_2, out.item_3, out.item_4, out.item_5],
    ['Magic Wand (4m)', 'Blink Dagger (20m)', 'Monkey King Bar (36m)', 'Satanic (40m)', 'Nullifier']);
  assert.equal(b.item_3, 'Satanic (40m)');
  assert.equal(withDraftBuys(b, []), b);
});
