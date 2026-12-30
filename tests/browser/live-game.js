// Two made-up bot games and the end of a real match through the page: hero pick, first items, lane, late game, game over,
// menu, next game. The relay is a stand-in, so no code and none of the daily limit is used.
//   SITE=https://itemancer.github.io/ node tests/browser/live-game.js      part of the nightly check. SHOW=1 prints every moment.
const { launch } = require('./open.js');
const URL = process.env.SITE || 'http://localhost:8765/';
(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' }), page = await ctx.newPage();
  let bad = 0, st = null, age = 3000, bought = {}; const errors = [], words = [];
  const check = (name, ok, more = '') => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ': ' + JSON.stringify(more))); };
  page.on('pageerror', (e) => errors.push(e.message));
  await ctx.route(/dota2-live-relay/, (r) => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ t: Date.now() - age, state: st }) }));
  await ctx.addInitScript(() => { localStorage.setItem('liveCode', 'ABCDEFGH'); localStorage.setItem('liveSpeak', '1'); window.SAID = [];
    Object.defineProperty(window, 'speechSynthesis', { value: { speak: (u) => SAID.push(u.text), cancel() {} } }); window.SpeechSynthesisUtterance = function (t) { this.text = t; }; });
  await page.goto(URL); await page.waitForSelector('#phases .pt');

  const base = { v: 1, kda: [0, 0, 0], lh: 0, dn: 0, gpm: 0, xpm: 0, items: ['', '', '', '', '', ''], backpack: ['', '', ''], neutral: '', abilities: {}, talents: [], src: 'cfg', cfgv: 9, team: 'radiant' };
  const game = (clock, gold, items, more = {}) => { for (const i of items) if (!(i in bought)) bought[i] = clock;
    return { ...base, phase: 'playing', clock, gold, items: [...items, '', '', '', '', '', ''].slice(0, 6), hero: 'npc_dota_hero_skeleton_king', level: 5, bought: { ...bought }, ...more }; };
  const see = async (name, s) => {
    st = s; await page.evaluate(() => { SAID.length = 0; document.dispatchEvent(new Event('visibilitychange')); }); await page.waitForTimeout(600);
    const r = await page.evaluate(() => { const tiles = [...document.querySelectorAll('.clk .pt')].map((x) => ({ item: x.querySelector('.nm').textContent, when: x.querySelector('.mi').textContent, done: x.classList.contains('lv-done') }));
      return { card: !liveCard.hidden, next: lcNext.textContent, then: lcThen.hidden ? '' : lcThen.textContent, start: [...document.querySelectorAll('#phases .phase:first-child .mini')].length, done: tiles.filter((x) => x.done).map((x) => x.item), plan: tiles.filter((x) => !x.done).map((x) => `${x.item} ${x.when}`), review: !lcReview.hidden, said: [...SAID], text: liveCard.innerText + buildCard.innerText + likelyBox.innerText }; });
    const w = r.text.match(/.{0,20}(undefined|NaN|null|Infinity|\[object).{0,20}/); if (w) words.push(`${name}: ${w[0]}`);
    delete r.text; if (process.env.SHOW) console.log(`     [${name}]`, JSON.stringify(r)); return r;
  };

  let r = await see('hero pick, no hero yet', { ...base, phase: 'picking', clock: 0, gold: 0, hero: '' });
  check('no live card before you have a hero', !r.card, r);
  r = await see('strategy', { ...base, phase: 'strategy', clock: 0, gold: 600, hero: 'npc_dota_hero_skeleton_king', level: 1 });
  check('hero pick: the card says what to start with', r.card && /^Start with .+, /.test(r.next), r.next);
  if (await page.isVisible('#lcShow')) await page.click('#lcShow');
  await page.evaluate(async () => { state.you.pos = '3'; state.enemies = ['Anti-Mage', 'Lina', 'Axe', 'Tiny', 'Lion'].map((hero, i) => ({ hero, pos: String(i + 1) })); renderSlots(); await refresh(); });
  r = await see('0:00, 600 gold', game(0, 600, [], { level: 1 }));
  check('0:00: starting items above the clock, on the card and spoken, nothing else is "buy now"', r.start > 1 && /^Start with/.test(r.next) && !r.plan.some((x) => /now/i.test(x)), r);
  r = await see('4 min', game(240, 700, ['bracer']));
  check('4 min: a bought item is done, and the next one is named', r.done.includes('Bracer') && /^(Next|Buy) /.test(r.next) && r.plan.length > 2, r);
  r = await see('9 min', game(540, 900, ['bracer', 'magic_wand', 'phase_boots'], { level: 8 }));
  check('9 min: three items done, none of them is suggested again', r.done.length === 3 && !r.plan.some((x) => /Bracer|Magic Wand|Phase Boots/.test(x)), r);
  r = await see('24 min, an unusual item', game(1440, 300, ['magic_wand', 'phase_boots', 'radiance', 'cloak'], { level: 15 }));
  check('24 min: the plan goes on after an unusual item', r.done.includes('Radiance') && r.plan.length > 0 && !!r.next, r);
  r = await see('bot game over', game(1964, 4900, ['magic_wand', 'phase_boots', 'radiance', 'blink'], { phase: 'postgame', level: 20 }));
  check('bot game over: says why it cannot be reviewed', /cannot be reviewed/.test(r.next) && !r.review, r);
  r = await see('menu', { ...base, phase: 'none', clock: 0, gold: 0, hero: '' });
  check('back in the menu: the live card is gone', !r.card, r);
  bought = {};
  r = await see('second game', game(300, 900, ['bracer', 'magic_wand']));
  check('second game: nothing left over from the first', r.card && !r.done.some((x) => /Radiance|Blink/.test(x)) && r.done.length === 2, r);
  r = await see('real match over', game(2100, 500, ['bracer', 'magic_wand', 'blink'], { phase: 'postgame', match_id: '9039280243', level: 22 }));
  check('real match over: offers the review', r.review, r);
  // Dota closed in the middle of a game: no news for 5 minutes, and the page no longer shows it as running
  bought = {}; r = await see('a third game', game(600, 900, ['bracer'])); const running = r.card;
  age = 6 * 60000; r = await see('no news for 6 minutes', st);
  check('no news for 5 minutes: the game no longer counts as running', running && !r.card && /Last game/.test(await page.textContent('#lvGame')), r);
  check('no broken words like "undefined"', !words.length, words);
  check('no page error', !errors.length, errors);
  await browser.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL live game check stopped: ' + e.message.split('\n')[0]); process.exit(1); });
