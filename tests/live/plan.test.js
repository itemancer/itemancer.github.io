// The Recommended build (docs/plan.js) on Juggernaut pos 1, frozen from the data of Dec 25, 2026
const test = require('node:test');
const assert = require('node:assert/strict');
const { planner } = require('../../docs/plan.js');
const { items, hero: h, foes } = require('./plan_juggernaut.json');
const P = planner(items);
const names = (p) => p.steps.map((s) => s.item);
const foe = (...n) => foes.filter((f) => n.includes(f.hero));

test('gold still needed: parts you hold are used up, boots make room for better boots', () => {
  assert.equal(P.buy([], 'manta').need, P.cost('manta'));
  const r = P.buy(['yasha', 'magic_wand'], 'manta');
  assert.equal(r.need, P.cost('manta') - P.cost('yasha'));
  assert.deepEqual(r.own, ['magic_wand', 'manta']);
  assert.deepEqual(P.buy(['power_treads', 'bfury'], 'travel_boots').own, ['bfury', 'travel_boots']);
});

test('before a game: every item is paid for by the usual gold, in order, none twice', () => {
  for (const style of ['bfury', 'mjollnir']) for (const enemies of [[], foes]) {
    const p = P.plan(h, enemies, { style });
    assert.ok(p.steps.length >= 4 && p.steps.length <= 6, names(p).join());
    let spent = P.value(h.start.map(([k]) => k)), t = 0;
    for (const s of p.steps) { spent += s.need; assert.ok(P.gold(h, s.min) >= spent, `${s.item} at ${s.min}`); assert.ok(s.min >= t); t = s.min; }
    assert.equal(new Set(names(p)).size, p.steps.length);
    assert.equal(p.steps[0].item, style);
    assert.ok(!(names(p).includes('bfury') && names(p).includes('mjollnir')), 'two builds mixed: ' + names(p));   // 0.4% of winners own both
  }
});

test('early items: Boots of Speed and a part before the finished boots, nothing that is a starting item', () => {
  assert.deepEqual(P.early(h).map(([k, , of]) => [k, of]), [['boots', 'power_treads'], ['gloves', 'power_treads']]);
  const at = (start, skip) => P.early({ ...h, start }, skip).map(([k, m]) => k + m).join();
  assert.equal(at([['magic_wand', 5], ['power_treads', 16]]), 'boots7,gloves13');
  assert.equal(at([['ring_of_basilius', 7], ['arcane_boots', 12]]), 'boots6');            // the part is on the timeline already
  assert.equal(at([['power_treads', 9]], ['gloves']), 'boots5');
  assert.equal(at([['magic_wand', 5]]), '');
  assert.ok(P.early(h).every(([k, m]) => items[k].qual !== 'consumable' && m < h.start.find(([x]) => x === 'power_treads')[1]));
});

test('a loose part is never a goal of its own', () => {
  const part = { ...h, voc: [...h.voc, ['hyperstone', 0.98, 12]], coh: [...h.coh.map((r) => [...r, 0]), Array(h.voc.length + 1).fill(0)] };
  assert.equal(items.hyperstone.qual, 'secret_shop');
  assert.ok(!P.rank(part, [], [], 12, 1).some(([, k]) => k === 'hyperstone'));
});

test('styles add up to 100% and move with the draft', () => {
  const st = P.styles(h, foes);
  assert.ok(Math.abs(st.reduce((s, x) => s + x.here, 0) - 1) < 1e-9);
  assert.equal(st[0].item, 'bfury');
  const pushed = P.styles(h, [{ hero: 'X', shift: { mjollnir: 3 } }]);
  assert.deepEqual([pushed[0].item, pushed[0].vs], ['mjollnir', 'X']);
});

test('swaps: an evasive enemy offers Monkey King Bar; "Use" takes it and says for what', () => {
  const p = P.plan(h, foes, { style: 'bfury' }), s = p.steps.find((x) => x.or && x.or.item === 'monkey_king_bar');
  assert.equal(s.or.vs, 'Phantom Assassin');
  assert.ok(s.or.here >= 1.35 * s.or.usual);
  assert.ok(P.plan(h, [], { style: 'bfury' }).steps.every((x) => !x.or && !x.instead));       // no enemies, no swaps
  const q = P.plan(h, foes, { style: 'bfury', swap: { [s.item]: 'monkey_king_bar' } });
  assert.equal(q.steps.find((x) => x.item === 'monkey_king_bar').chosen, s.item);
  assert.ok(q.steps.every((x) => !x.or || x.or.item !== 'monkey_king_bar'));                  // taken: not offered again
});

test('live: gold in the pocket is "now", more gold is earlier, less is later', () => {
  const own = ['wraith_band', 'magic_wand', 'power_treads', 'bfury'];
  const at = (gold) => P.plan(h, foe('Tiny'), { live: { t: 20, gold, own, had: own } });
  const [poor, rich] = [at(300), at(6000)];
  assert.equal(poor.steps[0].now, false);
  assert.equal(rich.steps[0].now, true);
  assert.ok(rich.pace > poor.pace && rich.steps.at(-1).min <= poor.steps.at(-1).min);
  assert.ok(!names(poor).some((k) => own.includes(k) || k === 'mjollnir'));
});

test('live: lane items come first while it is early, other boots count, eaten items stay owned', () => {
  const live = (t, own, had = own) => P.plan(h, [], { style: 'bfury', live: { t, gold: 600, own, had } });
  assert.deepEqual(names(live(0, [])).slice(0, 4), ['wraith_band', 'magic_wand', 'power_treads', 'bfury']);
  for (const s of live(0, []).steps.filter((x) => x.small)) assert.ok(!s.now && s.min >= h.start.find(([k]) => k === s.item)[1]);   // 600 gold at 0:00 is for the starting items
  assert.ok(live(1, []).steps[0].now);
  assert.ok(!names(live(9, ['arcane_boots', 'magic_wand'])).includes('power_treads'));
  assert.ok(!names(live(9, ['power_treads'], ['wraith_band', 'magic_wand', 'power_treads'])).includes('wraith_band'));   // sold: not again
  assert.ok(!names(live(25, ['power_treads', 'bfury'])).includes('magic_wand'));                                        // too late for it
  assert.ok(!names(live(40, ['bfury', 'manta', 'ultimate_scepter_2'])).includes('ultimate_scepter'));
});

test('live: the item named as next stays when another one is nearly as good', () => {
  const own = ['power_treads', 'bfury'], live = { t: 20, gold: 0, own, had: own };
  const r = P.rank(h, own, [], 20, 1), [a, b] = r;
  assert.equal(P.rank(h, own, [], 20, 1, null, b[1])[0][1], Math.log(a[0] / b[0]) < 0.5 ? b[1] : a[1]);
  assert.equal(P.plan(h, [], { live, keep: P.plan(h, [], { live }).steps[0].item }).steps[0].item, a[1]);
});

test('likely enemy items: more with time, parts give way to the finished item, the draft counts, none early', () => {
  const rows = [{ item: 'yasha', pick: 0.6, minute: 18 }, { item: 'manta', pick: 0.6, minute: 24 }, { item: 'bfury', pick: 0.8, minute: 15 }, { item: 'monkey_king_bar', pick: 0.4, minute: 33 }, { item: 'power_treads', pick: 0.9, minute: 8 }];
  const at = (t, foes = []) => P.likely(rows, foes, t).map((x) => x.item), p = (t, k, foes = []) => P.likely(rows, foes, t).find((x) => x.item === k)?.p || 0;
  assert.deepEqual(at(5), []);
  assert.deepEqual(at(22), ['bfury', 'yasha']);
  assert.deepEqual(at(35).slice(0, 2), ['bfury', 'manta']);           // Yasha is inside Manta
  assert.ok(p(35, 'bfury') > p(16, 'bfury'));
  assert.ok(p(45, 'monkey_king_bar', foe('Phantom Assassin')) > p(45, 'monkey_king_bar'));
});

test('counters: a likely enemy item counts by its chance, a confirmed one fully and once', () => {
  const { counterScores } = require('../../docs/shared.js');
  const T = { rules: new Map(), itemRules: new Map([['Butterfly', [{ item: 'Monkey King Bar', weight: '1.5', reason: 'Evasion' }]]]), vsEnemy: new Map(), withAlly: new Map() };
  const s = (bought, likely) => counterScores('Juggernaut', '1', [], [], null, T, bought, likely)[0]?.[1];
  assert.equal(s([], [{ name: 'Butterfly', p: 0.8 }]).pts, 1.5 * 0.8);
  assert.deepEqual([...s([], [{ name: 'Butterfly', p: 0.8 }]).why.get('Evasion')], ['Butterfly (likely)']);
  assert.equal(s(['Butterfly'], [{ name: 'Butterfly', p: 0.8 }]).pts, 1.5);
});

test('best mid-game item: any big one of minutes 15 to 30, against others of its minute, without those you own', () => {
  const r = (item, minute, lift, pick = 0.5) => ({ item, minute, lift, pick });
  const rows = [r('bfury', 15, 0.03), r('manta', 24, 0.05), r('blink', 27, 0.08), r('butterfly', 31, 0.3), r('skadi', 25, 0.2, 0.05), r('magic_wand', 16, 0.5)];
  assert.deepEqual([P.bestMid(rows).item, P.bestMid(rows).minute], ['blink', 27]);      // the 3rd big item can win; 31 min, rare and cheap ones cannot
  assert.ok(P.bestMid(rows).extra < 0.08);                                               // the usual gain of that minute is taken off
  assert.equal(P.bestMid(rows, ['swift_blink']).item, 'bfury');                          // Blink is inside Swift Blink; Battle Fury beats its minute, Manta does not
  assert.equal(P.bestMid([r('butterfly', 31, 0.3)]), null);
  assert.equal(P.bestMid(rows, ['butterfly'], [30, 60]), null);                          // late game: its own window
  assert.equal(P.bestMid([...rows, r('skadi', 80, 0.3)], [], [30, 60]).item, 'butterfly');
  assert.ok(P.bestMid([r('skadi', 55, 0.3)], [], [30, 60]).extra < 0.15);                // past the last known minute: the last value
});

test('counters: short reason that covers most enemies, details per enemy', () => {
  const { counterView, shortReason } = require('../../docs/shared.js');
  const why = new Map([['Jumps on you', new Set(['Tiny'])], ['Avalanche: BKB blocks it', new Set(['Tiny'])], ['Lightning Bolt and Nimbus: BKB blocks it', new Set(['Zeus'])], ['Magic damage from Toss', new Set(['Tiny'])]]);
  const v = counterView({ why });
  assert.equal(v.text, 'Blocks their spells');
  assert.deepEqual(v.who, [['Tiny', 'jumps on you, Avalanche, Toss'], ['Zeus', 'Lightning Bolt and Nimbus']]);
  assert.equal(counterView({ why: new Map() }).text, 'Wins more in these matchups');
  // every reason in the data has a short version of its own
  const known = ['Hard to catch', 'Physical damage', 'Tanky, heals or regenerates', 'X: healing; Spirit Vessel or Skadi cuts it', 'X: a basic dispel removes it', 'X: illusions or summons; area damage clears them', "X: Linken's blocks it",
    'X: invisibility; detection reveals it', 'X: passive; Silver Edge breaks it', 'X: evasion; true strike ignores it', 'Magic burst', 'Stuns and disables', 'Debuff immunity; physical damage and piercing stuns still land', 'Blocks one spell; pop it with a cheap targeted item first',
    'Illusions; area damage clears them', 'Healing; Spirit Vessel or Skadi cuts it', 'Ghost form; a dispel on them ends it', 'Evasion; true strike ignores it', 'Invisibility; detection reveals it', 'Reflects targeted spells; dispel it before casting',
    "Targeted control; Linken's Sphere blocks it", 'Silence or root; a basic dispel removes it', 'Cuts your healing; a basic dispel removes it', 'Regenerates health; Spirit Vessel or Skadi cuts it', 'Returns your damage; Black King Bar stops it'];
  assert.equal(shortReason('Cuts your healing; a basic dispel removes it'), 'Removes their healing cut');
  assert.equal(shortReason('Regenerates health; Spirit Vessel or Skadi cuts it'), 'Cuts their healing');
  for (const r of known) assert.notEqual(shortReason(r), r.split(';')[0], r);
});

test('counters: the best answer to an item you tapped is always in the list', () => {
  const { counterPicks } = require('../../docs/shared.js');
  const row = (item, who) => [item, { why: new Map([['r', new Set([who])]]) }];
  const all = [...'ABCDEFGHIJ'].map((x) => row(x, 'Axe')).concat([row('Abyssal', 'Black King Bar'), row('Second', 'Black King Bar')]);
  const p = counterPicks(all, ['Black King Bar']);
  assert.deepEqual(p.map((x) => x[0]), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'Abyssal']);
  assert.deepEqual(p.filter((x) => x[2].length).map((x) => [x[0], x[2]]), [['Abyssal', ['Black King Bar']]]);
  assert.equal(counterPicks(all, []).length, 8);
  assert.equal(counterPicks(all, ['Yasha']).length, 8);
});
