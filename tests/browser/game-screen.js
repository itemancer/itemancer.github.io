// The Game screen (docs/game.js) with a stand-in for the relay: it opens and closes when it should, says the same as the
// full page, fits without scrolling for every hero on several screens and in all languages, and the spoken tips go on
// while the page is hidden.
//   SITE=https://itemancer.github.io/ node tests/browser/game-screen.js      ALL=1: every hero on every screen (4 minutes)
const { launch } = require('./open.js');
const URL = process.env.SITE || 'http://localhost:8765/', ALL = !!process.env.ALL;
const FOES = ['Phantom Assassin', 'Windranger', 'Doom', 'Lion', 'Silencer'], DRAFT = '#h=Juggernaut:1&a=Lina:2,Mars:3,Rubick:4,Lich:5&e=' + FOES.map((h, i) => `${encodeURIComponent(h)}:${i + 1}`).join(',');
const game = (more = {}) => ({ v: 1, kda: [3, 1, 4], lh: 110, dn: 6, gpm: 470, xpm: 520, backpack: ['', '', ''], neutral: '', abilities: {}, talents: [], src: 'cfg', cfgv: 9, team: 'radiant', phase: 'playing', clock: 960, gold: 700,
  items: ['magic_wand', 'phase_boots', 'bracer', 'pers', '', ''], hero: 'npc_dota_hero_juggernaut', level: 10, bought: { bracer: 200, magic_wand: 300, phase_boots: 480, pers: 905 }, ...more });
(async () => {
  const browser = await launch(), errors = []; let bad = 0;
  const check = (name, ok, more = '') => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ': ' + JSON.stringify(more).slice(0, 900))); };
  // A page with a running game. set(state) is what Dota sends from now on
  async function open(width, height, lang, hash = DRAFT, state = game()) {
    const ctx = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', locale: 'en-US' }), page = await ctx.newPage(), me = { page, ctx, state, asked: 0 };
    page.on('pageerror', (e) => errors.push(e.message));
    await ctx.route(/dota2-live-relay/, (r) => { me.asked++; r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ t: Date.now() - 3000, state: me.state }) }); });
    await ctx.addInitScript((l) => { localStorage.setItem('liveCode', 'ABCDEFGH'); localStorage.setItem('lang', l); window.SAID = [];
      Object.defineProperty(window, 'speechSynthesis', { value: { speak: (u) => SAID.push(u.text), cancel() {} } }); window.SpeechSynthesisUtterance = function (t) { this.text = t; }; }, lang);
    me.set = async (s) => { me.state = s; await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await page.waitForTimeout(700); };
    me.shown = () => page.evaluate(() => document.getElementById('game').open);
    await page.goto(URL + hash); await page.waitForSelector('#phases .pt', { state: 'attached' }); return me;
  }
  const quiet = (g) => g.page.waitForTimeout(15100);       // nobody touches the page for 15 seconds

  // ---- Opening and closing
  let g = await open(1500, 900, 'en'); await g.page.waitForSelector('#game[open]');
  const same = await g.page.evaluate(() => { const e = document.querySelector('.clk .lv-next'), t = [...document.querySelectorAll('.clk .pt')].filter((x) => !x.classList.contains('lv-done'));
    return { next: [document.querySelector('#gsNext h1').textContent, e.dataset.item], minute: [document.querySelector('#gsNext .t span').textContent, e.querySelector('.mi').textContent], then: [document.querySelector('#gsSide .v').textContent, t[1].dataset.item],
      line: [document.querySelectorAll('#gsLine .p').length, document.querySelectorAll('.clk .pt').length], neutral: [document.querySelector('#gsNeutral .b b').textContent, document.querySelector('#neutrals .nt.on .nm').textContent],
      good: [document.querySelector('#gsGood .c b').textContent, document.querySelector('#counters .ct b').textContent] }; });
  check('Game screen: it opens by itself in a running game and says the same as the full page', Object.values(same).every(([a, b]) => a && a === b), same);
  await g.page.click('#gsFull'); await g.set(game({ clock: 975 }));
  check('Game screen: "Full page" closes it for the rest of the game', !(await g.shown()) && await g.page.isVisible('#lcGame') && await g.page.isVisible('#liveCard'));
  await g.page.reload(); await g.page.waitForSelector('#lcGame:not([hidden])'); await g.page.waitForTimeout(500);
  check('Game screen: it stays closed after a reload', !(await g.shown()));
  await g.page.click('#lcGame'); await g.page.waitForSelector('#game[open]'); await g.page.keyboard.press('Escape'); await g.set(game({ clock: 990 }));
  check('Game screen: the button at the top opens it, Escape closes it', !(await g.shown()));
  await g.set(game({ phase: 'postgame', clock: 2000 })); const over = await g.page.isVisible('#lcGame');
  await g.set(game({ clock: -60, bought: {}, items: ['', '', '', '', '', ''], phase: 'pregame', level: 1 })); const early = await g.shown(); await quiet(g); await g.set(game({ clock: -45, bought: {}, items: ['', '', '', '', '', ''], phase: 'pregame', level: 1 }));
  check('Game screen: the next game opens it again, after 15 quiet seconds, with the starting items', !over && !early && await g.shown() && await g.page.locator('.gs-start img').count() > 1, { over, early });
  await g.set(game({ phase: 'postgame', clock: 2000 })); check('Game screen: it closes when the game is over', !(await g.shown()) && /Game over/.test(await g.page.textContent('#lcNext')));
  await g.ctx.close();
  g = await open(1500, 900, 'en', '#review'); await g.set(game());
  check('Game screen: it does not cover a match review', !(await g.shown()) && await g.page.isVisible('#lcGame'));
  await g.page.click('#lcGame'); await g.page.waitForSelector('#game[open]');
  check('Game screen: it shows the hero you play, also when the page showed another one', await g.page.textContent('#gsName') === 'Juggernaut' && !await g.page.locator('#gsGood .list').count(), await g.page.textContent('#gsGood'));
  await g.set(game({ neutral: 'imp_claw', enchant: 'enhancement_alert' }));
  check('Game screen: a neutral item you hold gets a tick, and the other choices go', (await g.page.textContent('#gsNeutral .b')).startsWith('✓') && !await g.page.locator('#gsNeutral .a').count());

  // ---- Spoken tips while Dota covers the page (one screen): the browser says "hidden"
  await g.page.evaluate(() => { document.getElementById('gsSpeak').click(); Object.defineProperty(document, 'hidden', { get: () => window.HID !== false, configurable: true }); SAID.length = 0; });
  g.state = game({ clock: 1300, gold: 9000 }); g.asked = 0; await g.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await g.page.waitForTimeout(17000);
  const said = await g.page.evaluate(() => SAID.slice()); check('spoken tips go on while the page is hidden', g.asked >= 1 && said.some((x) => /You have the gold/.test(x)), { asked: g.asked, said });
  await g.page.evaluate(() => { document.getElementById('game').close(); showView('midway'); SAID.length = 0; }); await g.set(game({ clock: 1500, gold: 20000, items: ['magic_wand', 'phase_boots', 'bracer', 'pers', 'manta', ''] }));
  const quietEvent = await g.page.evaluate(() => { const said = SAID.slice(); showView('build'); document.getElementById('lcGame').click(); return said; });
  check('spoken tips are silent on the event page', !quietEvent.length, quietEvent); await g.page.waitForSelector('#game[open]');
  await g.page.evaluate(() => { document.getElementById('gsSpeak').click(); document.dispatchEvent(new Event('visibilitychange')); }); await g.page.waitForTimeout(500); g.asked = 0; await g.page.waitForTimeout(16500);
  check('without spoken tips a hidden page asks for nothing', g.asked === 0, g.asked);
  await g.ctx.close();

  // ---- Every hero, on a monitor, a small laptop and two phones: nothing to scroll, nothing cut off, no text without a translation
  const cut = [], miss = new Set(), screens = [[1920, 1080, 'es'], [390, 700, 'es'], [1280, 600, 'ru'], [360, 640, 'ru'], [844, 390, 'en'], [820, 1180, 'en']]; let seen = 0;
  await Promise.all(screens.map(async ([w, h, lang], turn) => {
    const g = await open(w, h, lang), page = g.page; await page.waitForSelector('#game[open]');
    const heroes = await page.evaluate(() => Object.entries(D.heroByNpc));
    for (const [i, [npc, hero]] of heroes.entries()) {
      if (!ALL && i % screens.length !== turn) continue;
      g.state = game({ hero: npc, match_id: String(i + 1), clock: [960, 1300, 1900, 3100][i % 4], level: [9, 15, 19, 25][i % 4], items: ['magic_wand', 'phase_boots', 'blink', 'black_king_bar', 'manta', i % 2 ? 'butterfly' : ''], gold: i % 3 ? 900 : 7000 });
      await page.evaluate(() => { window.HID = false; document.dispatchEvent(new Event('visibilitychange')); });
      const ok = await page.waitForFunction((n) => document.getElementById('gsName').textContent === n && document.getElementById('game').open, hero, { timeout: 15000 }).then(() => true, () => false);
      await page.waitForTimeout(150); seen++;
      const r = await page.evaluate(() => { const b = document.getElementById('game'), wide = [...b.querySelectorAll('.gs *')].filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.id || e.className || e.tagName);
        return { over: b.scrollHeight - b.clientHeight, wide, word: (b.innerText.match(/.{0,20}(undefined|NaN|null|\[object).{0,20}/) || [])[0], miss: [...LANG.miss] }; });
      if (!ok || r.over > 0 || r.wide.length || r.word) cut.push(`${hero} ${w}x${h} ${lang}: ${ok ? '' : 'not shown '}${r.over > 0 ? r.over + ' px too tall ' : ''}${r.wide} ${r.word || ''}`);
      r.miss.forEach((x) => miss.add(`${lang}: ${x}`));
    }
    await g.ctx.close();
  }));
  check(`Game screen: every hero fits without scrolling (${seen} looks)`, seen > 100 && !cut.length, cut);
  if (process.env.SHOW) console.log([...miss].join('\n'));
  const ours = [...miss].filter((x) => / now$|gold to go|is done|first, |Slots are|less gold|more gold|Then|Talent|tier|offered|Good against|Full page|Spoken|Start with|No update/.test(x)); check('Game screen: its texts are translated', !ours.length, ours);
  check('Game screen: no page error', !errors.length, errors);
  await browser.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL Game screen check stopped: ' + e.message.split('\n')[0]); process.exit(1); });
