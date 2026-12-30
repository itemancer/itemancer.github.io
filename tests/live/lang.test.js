// Tests for docs/lang.js and its texts: node --test tests/live
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const DOCS = path.join(__dirname, '..', '..', 'docs');
const load = (code) => {
  delete require.cache[require.resolve('../../docs/lang.js')];
  const { LANG } = require('../../docs/lang.js');
  for (const f of ['', 'names-', 'midway-']) new Function('LANG', fs.readFileSync(path.join(DOCS, 'lang', f + code + '.js'), 'utf8'))(LANG);
  return LANG;
};
const es = load('es'), ru = load('ru');

test('both languages have the same texts, with the same numbers, names and parts', () => {
  assert.deepEqual(Object.keys(es.texts), Object.keys(ru.texts));
  const marks = (s) => (s.match(/\{\w\}|<\/?[a-z]>/g) || []).sort().join();
  for (const { texts } of [es, ru]) for (const [k, v] of Object.entries(texts)) {
    assert.equal(marks(v), marks(k), k);
    const count = (k.match(/#/g) || []).length;
    for (const m of v.matchAll(/#(\d)/g)) assert.ok(+m[1] <= count, k);
    assert.ok((v.match(/#/g) || []).length <= count, k);
  }
});
test('numbers and names go into the sentence, names in the words of the game', () => {
  assert.equal(es.find('Buy Black King Bar now: you have the gold.'), 'Compra Vara del Rey Negro ya: tienes el oro.');
  assert.equal(ru.find('Buy Black King Bar now: you have the gold.'), 'Купите Black King Bar сейчас: золота хватает.');
  assert.equal(es.find('80% of winners build Battle Fury against this draft (79% usually).'), 'El 80% de los ganadores compra Furia de Batalla contra este draft (normalmente el 79%).');
  assert.equal(es.find('Start with 2 Iron Branches, Tango.'), 'Empieza con 2 Rama Férrea, Tango.');
  assert.equal(ru.find('+25 Damage'), ru.names['+# Damage'].replace(/#1?/, '25'));
});
test('every souvenir and ability augment of the event has a translation, also those that the next data may bring', () => {
  const tool = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'tools', f), 'utf8'));
  const souvenirs = tool('midway_souvenirs.json'), augments = tool('midway_augments.json');
  const card = Object.entries(souvenirs).map(([k, s]) => s.text + (augments.souvenirs[k] ? ` Its own augments can improve: ${augments.souvenirs[k]}.` : ''));      // as docs/midway.js writes it
  assert.ok(card.length > 180);
  for (const l of [es, ru]) {
    l.miss.clear();
    for (const s of [...card, ...Object.values(augments.abilities).map((a) => a[2])]) assert.ok(l.t(s) !== s || !/\p{L}/u.test(s), s);
    assert.deepEqual([...l.miss], []);
  }
  assert.equal(es.t('8 to 20% shorter cooldown, cast range +75 to 300'), 'de 8 a 20% menos recarga, alcance de lanzamiento: +75 a 300');
  assert.match(es.t(souvenirs.adeptstalon.text), /^Sai de los Shodo puede desviar .* 50% de robo de vida\.$/);
});
test('a hero keeps its name, an ability with the same name does not', () => {
  assert.equal(es.t('Doom'), 'Doom');
  assert.equal(es.t('vs Doom'), 'vs Doom');
  assert.equal(es.t('Stops the attacks of Doom'), 'Detiene los ataques de Doom');
  assert.equal(es.t('Blocks Doom'), 'Bloquea Condenación');
  assert.equal(es.t('Doom blocks your items from level 25'), 'Condenación bloquea tus objetos desde el nivel 25');
  assert.equal(ru.t('Sange and Yasha'), 'Sange and Yasha');
});
test('several sentences in one text are translated one by one', () => {
  assert.equal(es.find('In game · 12:30 · updated 5 s ago'), 'En partida · 12:30 · actualizado hace 5 s');
  assert.equal(ru.find('Next: Yasha around 20 min. Slots are full: sell Bracer or move it to the backpack.'), 'Далее: Yasha примерно на 20 мин. Ячейки заняты: продайте Bracer или уберите в рюкзак.');
});
test('an address is not a text to translate', () => {
  const missed = es.miss.size; assert.equal(es.t('http://localhost:8765/?src=app#live=ABCDEFGH'), 'http://localhost:8765/?src=app#live=ABCDEFGH'); assert.equal(es.miss.size, missed);
});
test('a sentence that is not ours stays English as a whole, never half translated', () => {
  for (const l of [es, ru]) for (const s of ['Blocks the next spell that hits you', 'You and your team are fast', 'Reveals enemies near the ship and burns them']) assert.equal(l.find(s), null, s);
});
test('every line of the live tab and the spoken tips has a translation', () => {
  const vm = require('node:vm'), ctx = vm.createContext({ console });
  for (const f of ['shared.js', 'live-core.js']) vm.runInContext(fs.readFileSync(path.join(DOCS, f), 'utf8'), ctx);
  const item = (name) => ({ item: name, usual: 10, at: 1000, state: 'done' });
  const advice = { hero: 'Axe', pos: '3', clock: 900, phase: 'playing', planned: true, core: [item('Blink Dagger')], next: { item: 'Blade Mail', min: 20, or: { item: 'Pipe of Insight', vs: 'Zeus' } }, then: null, room: { item: 'Bracer' },
    talent: { tier: 15, talent: '+25 Damage' }, neutral: { tier: 2, picked: false, artifact: 'Kobold Cup', second: 'Imp Claw', enchant: 'Quickened' } };
  const was = { ...advice, core: [{ ...item('Blink Dagger'), state: 'open' }] };
  const lines = [...ctx.spokenTips(was, advice, new Set()), ...ctx.spokenTips(was, { ...advice, core: [{ ...item('Blink Dagger'), at: 300 }], next: { item: 'Blade Mail', min: 20, now: true }, room: null, neutral: { ...advice.neutral, second: null } }, new Set()),
    ctx.nextItemText(advice), ctx.nextItemText({ ...advice, next: { item: 'Blade Mail', min: 20, via: { item: 'Broadsword', min: 30 } }, room: null }), ctx.nextItemText({ ...advice, next: null }), ctx.nextItemText({ hero: 'Axe', pos: '1' }), ctx.nextItemText({}),
    ctx.thenText({ then: { item: 'Blade Mail', min: 20, via: { item: 'Broadsword', min: 3 } } }), ctx.gameOver({}).text, ctx.gameOver({ match_id: 1 }).text,
    ctx.limitText({ hours: 0.5, reset: 2e12 }, false, 1.9e12), ctx.limitText({ hours: 1, reset: 2e12 }, false, 1.9e12), ctx.limitText({ hours: 20, reset: 2e12 }, false, 1.9e12), ctx.limitText(null, true),
    ctx.updateNotice({ src: 'cfg', cfgv: 1 }).text, ctx.updateNotice({ helper_version: '0.1.1' }).text];
  for (const l of [es, ru]) { l.miss.clear(); for (const s of lines) assert.notEqual(l.t(s), s, s); assert.deepEqual([...l.miss], []); }
});
