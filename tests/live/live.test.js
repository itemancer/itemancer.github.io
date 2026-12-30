// Tests for docs/live-core.js with a helper state (same shape as helper/state.go State)
// and the frozen site data from tests/review/data. Run: node --test "tests/live/*.test.js"
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({ console });
for (const f of ['shared.js', 'review-core.js', 'live-core.js']) {
  const file = path.join(__dirname, '..', '..', 'docs', f);
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
}
const { reviewTables, liveAdvice, nextItemText, defaultPos, parseCSV } = ctx;
const DATA = path.join(__dirname, '..', 'review', 'data');
const consts = JSON.parse(fs.readFileSync(path.join(DATA, 'constants.json'), 'utf8'));
const files = fs.readdirSync(DATA).filter((f) => f !== 'constants.json').map((f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')));
const rowsOf = (t) => files.flatMap((x) => (x[t] ? parseCSV(x[t]) : []));
const T = { ...reviewTables(rowsOf), heroByNpc: {}, itemByKey: {}, posShare: { Lion: { 4: 0.3, 5: 0.6 } } };
for (const h of Object.values(consts.heroes)) T.heroByNpc[h.name] = h.localized_name;
for (const [k, it] of Object.entries(consts.items)) T.itemByKey[k] = it.dname;
const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'state_lion.json'), 'utf8'));

test('default position is the hero\'s most played one', () => {
  assert.equal(defaultPos('Lion', T), '5');
  assert.equal(defaultPos('Nobody', T), '1');
});

// A plan as planFor in index.html gives it (docs/plan.js steps)
const step = (item, min, more = {}) => ({ item, min, need: 2000, now: false, small: false, via: null, or: null, ...more });
const planOf = (...steps) => ({ h: { voc: [['blink', 0.9, 14], ['glimmer_cape', 0.5, 22]], start: [['magic_wand', 4]] }, steps });

test('live advice: bought items with their time, then the plan, and what to say about it', () => {
  const a = liveAdvice(state, { ...T, plan: planOf(step('glimmer_cape', 27, { or: { item: 'force_staff', vs: 'Tiny' } }), step('aether_lens', 33, { via: ['void_stone', 30] })) }, '4');
  assert.equal(a.hero, 'Lion');
  assert.deepEqual(JSON.parse(JSON.stringify(a.core.filter((c) => c.state === 'done').map((c) => [c.item, c.at]))), [['Blink Dagger', 725], ['Magic Wand', 300]]);
  assert.equal(nextItemText(a), 'Next: Glimmer Cape around 27 min. Or Force Staff against Tiny.');
  assert.equal(ctx.thenText(a), 'Aether Lens around 33 min, starting with Void Stone');
  const now = liveAdvice(state, { ...T, plan: planOf(step('glimmer_cape', 25, { now: true })) }, '4');
  assert.equal(nextItemText(now), 'Buy Glimmer Cape now: you have the gold.');
  assert.equal(nextItemText(liveAdvice(state, { ...T, plan: planOf() }, '4')), 'No more big items to suggest for this build.');
  assert.equal(nextItemText(liveAdvice({ ...state, hero: '' }, T, '4')), 'Waiting for your hero…');
  assert.match(nextItemText(liveAdvice(state, T, '4')), /^No build data for Lion at pos 4/);
});

test('spoken tips: next item once, again when the gold is there, done with its timing, nothing outside a game', () => {
  const tips = (...x) => [...vm.runInContext('spokenTips', ctx)(...x)];
  const at = (s, ...steps) => liveAdvice({ ...state, ...s }, { ...T, plan: planOf(...steps) }, '4'), said = new Set();
  const items = ['magic_wand', '', '', '', '', ''], early = { clock: 700, items, backpack: [], bought: { magic_wand: 300 } };
  const a1 = at(early, step('blink', 14));
  assert.deepEqual(tips(null, a1, said), ['Next item: Blink Dagger, around 14 minutes.']);      // the Wand is old news
  assert.deepEqual(tips(a1, a1, said), []);
  const a2 = at({ ...early, clock: 960 }, step('blink', 16, { now: true }));
  assert.deepEqual(tips(a1, a2, said), ['You have the gold for Blink Dagger.']);
  const a3 = at({ clock: 1080, items: ['blink', ...items], backpack: [], bought: { magic_wand: 300, blink: 1080 } }, step('glimmer_cape', 24, { or: { item: 'force_staff', vs: 'Tiny' } }));
  assert.deepEqual(tips(a2, a3, said), ['Blink Dagger done, 4 minutes behind usual.', 'Next item: Glimmer Cape, or Force Staff against Tiny, around 24 minutes.']);
  assert.deepEqual(tips(null, { ...a1, phase: 'strategy' }, new Set()), []);
});

test('the first minute: starting items first, then the first item of the plan', () => {
  const tips = (...x) => [...vm.runInContext('spokenTips', ctx)(...x)];
  const at = (clock) => liveAdvice({ ...state, clock, items: [], backpack: [], bought: {} }, { ...T, start: ['Tango', 'Iron Branch'], plan: planOf(step('magic_wand', 5), step('blink', 14)) }, '4'), said = new Set();
  for (const clock of [-80, 0, 59]) assert.deepEqual([nextItemText(at(clock)), ctx.thenText(at(clock))], ['Start with Tango, Iron Branch.', 'Magic Wand around 5 min']);
  assert.deepEqual([nextItemText(at(60)), ctx.thenText(at(60))], ['Next: Magic Wand around 5 min.', 'Blink Dagger around 14 min']);
  assert.deepEqual(tips(null, { ...at(-80), phase: 'pregame' }, said), ['Start with Tango, Iron Branch.']);
  assert.equal(nextItemText({ ...at(0), start: ['Iron Branch x4', 'Tango', 'Circlet x2', 'Gauntlets of Strength x2'] }), 'Start with 4 Iron Branches, Tango, 2 Circlets, 2 Gauntlets of Strength.');
  assert.deepEqual(tips(null, at(70), said), ['Next item: Magic Wand, around 5 minutes.']);
});

test('slots full: sell or backpack the cheapest held item; Shard and upgrades need no slot', () => {
  const T2 = { ...T, itemCost: { 'Magic Wand': 450, 'Tranquil Boots': 925, 'Blink Dagger': 2250, 'Glimmer Cape': 1950, 'Force Staff': 2200, 'Ghost Scepter': 1500 },
    itemInto: { 'Force Staff': ['Hurricane Pike'], 'Dragon Lance': ['Hurricane Pike'] },
    finalRows: [{ hero: 'Lion', pos: '4', item: 'Blink Dagger', held_share: '0.9' }, { hero: 'Lion', pos: '4', item: 'Magic Wand', held_share: '0.2' }] };
  const full = { ...state, items: ['blink', 'magic_wand', 'tranquil_boots', 'glimmer_cape', 'force_staff', 'ghost'] };
  const room = vm.runInContext('makeRoom', ctx);
  assert.equal(room(full, T2, 'Lion', '4', 'Aether Lens').item, 'Magic Wand');      // cheapest first
  assert.equal(room(state, T2, 'Lion', '4', 'Aether Lens'), null);                  // a slot is free
  assert.equal(room(full, T2, 'Lion', '4', "Aghanim's Shard"), null);               // the Shard has its own slot
  assert.equal(room(full, T2, 'Lion', '4', 'Hurricane Pike'), null);                // built from the held Force Staff
  assert.equal(vm.runInContext('needsSlot', ctx)(full, T2, 'Aether Lens'), true);
});

test('slots full: never offers Aegis, Cheese, Refresher Shard, Moon Shard, Rapier or Gem for selling', () => {
  const T2 = { ...T, itemByKey: { ...T.itemByKey, aegis: 'Aegis of the Immortal', cheese: 'Cheese', moon_shard: 'Moon Shard', gem: 'Gem of True Sight' },
    itemCost: { 'Aegis of the Immortal': 0, Cheese: 0, 'Moon Shard': 4000, 'Gem of True Sight': 900, 'Magic Wand': 450, 'Glimmer Cape': 1950 } };
  const room = vm.runInContext('makeRoom', ctx);
  const full = { ...state, items: ['aegis', 'cheese', 'item_refresher_shard', 'moon_shard', 'gem', 'glimmer_cape'] };
  assert.equal(room(full, T2, 'Lion', '4', 'Aether Lens').item, 'Glimmer Cape');    // the only sellable one
  assert.equal(room({ ...full, items: ['aegis', 'cheese', 'item_refresher_shard', 'moon_shard', 'gem', 'rapier'] }, T2, 'Lion', '4', 'Aether Lens'), null);
});

test('talent: said one level early, best win rate, skipped once picked', () => {
  const rows = [{ hero: 'Lion', pos: '4', tier: '10', talent: 'A', games: '100', win_rate: '0.52' }, { hero: 'Lion', pos: '4', tier: '10', talent: 'B', games: '100', win_rate: '0.55' },
    { hero: 'Lion', pos: '4', tier: '15', talent: 'C', games: '0', win_rate: '' }, { hero: 'Lion', pos: '4', tier: '15', talent: 'D', games: '50', win_rate: '0.5' }];
  const T2 = { ...T, talents: new Map([['Lion|4', rows]]) };
  const tip = vm.runInContext('talentTip', ctx);
  assert.equal(tip({ level: 8 }, T2, 'Lion', '4'), null);
  assert.equal(tip({ level: 9 }, T2, 'Lion', '4').talent, 'B');
  assert.equal(tip({ level: 14, talents: [2] }, T2, 'Lion', '4').talent, 'D');   // 10 done; 15 only D has stats
  assert.equal(tip({ level: 12, talents: [1] }, T2, 'Lion', '4'), null);         // 10 done, 15 not close yet
  const said = new Set();
  const a = { phase: 'playing', core: [], next: null, talent: { tier: 10, talent: 'B' }, neutral: null };
  assert.deepEqual([...vm.runInContext('spokenTips', ctx)(null, a, said)], ['Level 10 talent coming up: take B.']);
  assert.equal(vm.runInContext('spokenTips', ctx)(null, a, said).length, 0);     // once
});

test('neutral: best per tier by clock, and how the held one compares', () => {
  const rows = [{ hero: 'Lion', pos: '4', tier: '2', kind: 'artifact', item: 'Imp Claw', lift_vs_tier: '0.04' }, { hero: 'Lion', pos: '4', tier: '2', kind: 'artifact', item: 'Safety Bubble', lift_vs_tier: '-0.02' },
    { hero: 'Lion', pos: 'any', tier: '2', kind: 'enchantment', item: 'Nimble', lift_vs_tier: '0.02' }];
  const T2 = { ...T, neutral: new Map([['Lion|4', rows.slice(0, 2)], ['Lion|any', rows.slice(2)]]), itemByKey: { ...T.itemByKey, safety_bubble: 'Safety Bubble', enhancement_nimble: 'Nimble' } };
  const nt = vm.runInContext('neutralTip', ctx)({ clock: 16 * 60, neutral: 'safety_bubble', enchant: 'enhancement_nimble' }, T2, 'Lion', '4');
  assert.equal(nt.tier, 2); assert.equal(nt.artifact, 'Imp Claw'); assert.equal(nt.enchant, 'Nimble');
  assert.equal(nt.have, 'Safety Bubble'); assert.equal(nt.second, 'Safety Bubble'); assert.equal(nt.rank, 2);
  assert.equal(nt.picked, true);                                                 // holds a tier 2 artifact: tier done
  const speak = (n) => [...vm.runInContext('spokenTips', ctx)(null, { phase: 'playing', core: [], next: null, talent: null, neutral: n }, new Set())];
  assert.deepEqual(speak(nt), []);
  // Holding a tier 1 artifact when tier 2 opens: the tip stays until a tier 2 one is taken
  const T3 = { ...T2, neutral: new Map([['Lion|4', [...rows.slice(0, 2), { hero: 'Lion', pos: '4', tier: '1', kind: 'artifact', item: 'Trusty Shovel', lift_vs_tier: '0.01' }]], ['Lion|any', rows.slice(2)]]),
    itemByKey: { ...T2.itemByKey, trusty_shovel: 'Trusty Shovel' } };
  const old = vm.runInContext('neutralTip', ctx)({ clock: 16 * 60, neutral: 'trusty_shovel' }, T3, 'Lion', '4');
  assert.equal(old.picked, false);
  assert.deepEqual(speak(old), ['Tier 2 neutrals are open. When you craft, look for Imp Claw, then Safety Bubble, and enchant with Nimble.']);
  assert.equal(vm.runInContext('neutralTip', ctx)({ clock: 16 * 60 }, T3, 'Lion', '4').picked, false);   // nothing held
});

test('GSI config file points Dota at the relay once a minute with the key', () => {
  const t = vm.runInContext('gsiConfigText', ctx)('https://relay.example', 'ABCD2345', 'k3y');
  assert.match(t, /"uri"\s+"https:\/\/relay\.example\/gsi\/ABCD2345\/\d+"/);   // + config file version
  assert.match(t, /"throttle"\s+"15\.0"/);
  assert.match(t, /"heartbeat"\s+"15\.0"/);
  assert.match(t, /"token"\s+"k3y"/);
  for (const k of ['map', 'player', 'hero', 'abilities', 'items']) assert.match(t, new RegExp(`"${k}"\\s+"1"`));
});

test('update notices: old config files and old helpers are asked to update, current ones are not', () => {
  const { updateNotice, gsiConfigText } = ctx;
  const CFG_VERSION = vm.runInContext('CFG_VERSION', ctx);
  assert.equal(updateNotice({ src: 'cfg' }).kind, 'cfg');                       // files from before versions
  assert.equal(updateNotice({ src: 'cfg', cfgv: CFG_VERSION }), null);
  assert.equal(updateNotice({ helper_version: '0.1.9' }).kind, 'helper');
  assert.equal(updateNotice({ helper_version: '0.1.12' }).kind, 'helper');
  assert.equal(updateNotice({ helper_version: '0.1.13' }), null);
  assert.equal(updateNotice({ helper_version: '0.1.14' }), null);
  assert.equal(updateNotice({ helper_version: 'dev' }), null);
  assert.equal(updateNotice({}).kind, 'helper');                                 // helpers before 0.1.12 send no version
  assert.match(gsiConfigText('https://r', 'ABCD2345', 'k'), new RegExp(`/gsi/ABCD2345/${CFG_VERSION}"`));
});

test('neutral order: the score when there is one; older data by win rate gain and games won', () => {
  const { neutralOrder } = require('../../docs/shared.js');
  const r = (kind, item, games, win_rate, lift_vs_tier) => ({ kind, item, games: String(games), win_rate: String(win_rate), lift_vs_tier: String(lift_vs_tier) });
  const names = (rows) => rows.sort(neutralOrder).map((x) => x.item);
  assert.deepEqual(names([r('enchantment', 'Brawny', 100, 0.6, 0.05), r('enchantment', 'Alert', 400, 0.5, -0.01)]), ['Alert', 'Brawny']);   // 200 wins, 60 wins
  assert.deepEqual(names([r('artifact', 'Popular', 400, 0.5, -0.01), r('artifact', 'Strong', 100, 0.6, 0.05)]), ['Strong', 'Popular']);
  const sc = (item, score, lift_vs_tier) => ({ kind: 'artifact', item, score, lift_vs_tier });
  assert.deepEqual(names([sc('Rare', '0.05', '0.09'), sc('Usual', '0.31', '-0.01')]), ['Usual', 'Rare']);
});

test('daily limit text: nothing on a normal day, hours left when low, clear when full', () => {
  const { limitText } = require('../../docs/live-core.js');
  const now = Date.UTC(2026, 11, 25, 15, 0), reset = Date.UTC(2026, 11, 26);
  assert.equal(limitText(null, false, now), '');
  assert.match(limitText({ hours: 38, reset }, false, now), /about 40 hours of play left, shared by everyone/);
  assert.match(limitText({ hours: 1, reset }, false, now), /about 1 hour of play/);
  assert.match(limitText({ hours: 0, reset }, false, now), /less than an hour of play/);
  assert.match(limitText({ hours: 5, reset }, true, now), /^Live is full for today\. It is back at .*Draft builds still work\.$/);
  assert.equal(limitText({ hours: 5, reset }, false, reset + 1), '');   // a new day
});

test('game over: a match with a number can be reviewed, a bot game says why not', () => {
  const { gameOver } = require('../../docs/live-core.js');
  assert.deepEqual(gameOver({ match_id: '9' }), { review: true, text: 'Game over.' });
  assert.equal(gameOver({}).review, false);
  assert.match(gameOver({}).text, /Bot and practice games cannot be reviewed/);
});

test('two bot games in a row: no match number, still told apart', () => {
  const { sameGame } = require('../../docs/live-core.js');
  const g = (hero, clock, match_id) => ({ hero, clock, ...(match_id && { match_id }) });
  assert.ok(sameGame(g('axe', 600), g('axe', 615)));
  assert.ok(!sameGame(g('axe', 1964), g('axe', -30)));       // same hero, the clock went back
  assert.ok(!sameGame(g('axe', 600), g('lion', 615)));
  assert.ok(!sameGame(g('axe', 600, '1'), g('axe', 615, '2')));
  assert.ok(!sameGame(null, g('axe', 0)));
});
