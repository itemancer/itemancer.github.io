// The site in Spanish and Russian: opens every tab, info card, a made-up live game, a saved match and the FAQ in both,
// and lists each English text that has no translation (docs/lang/es.js and ru.js). Part of the nightly check.
//   SITE=http://localhost:8765/ node tests/browser/lang.js      SHOW=1 prints the texts without a translation in full
const fs = require('fs'), path = require('path');
const { launch } = require('./open.js');
const URL = process.env.SITE || 'http://localhost:8765/';
const DRAFTS = ['#h=Anti-Mage:1&a=Lion:5,Mars:3,Zeus:2,Mirana:4&e=Doom:3,Phantom%20Assassin:1,Lina:2,Shadow%20Shaman:5,Riki:4', '#h=Juggernaut:1&e=Medusa:1,Tinker:2,Axe:3,Oracle:5,Weaver:4', '#h=Tiny:4&r=herald_guardian', '#h=Largo:5&e=Doom:3',
  '#h=Crystal%20Maiden:5&a=Sven:1&e=Windranger:2,Slark:1,Bristleback:3,Dazzle:5,Pudge:4&r=divine_immortal'];
const MATCHES = path.join(__dirname, '..', 'review', 'matches');
const SAY = { es: { tab: 'Builds', start: /^Empieza con /, item: 'Vara del Rey Negro' }, ru: { tab: 'Сборки', start: /^Начните с: /, item: 'Black King Bar' } };
(async () => {
  const browser = await launch();
  let bad = 0;
  const check = (name, ok, more = '') => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ': ' + more)); };
  const event = await fetch(URL + 'midway.json').then((r) => r.json());      // the names of souvenirs are known only in English
  // Valve's names of abilities and talents: a few new ones have no translation yet (tools/lang_names.py)
  const abilities = await fetch(URL + 'data/const/abilities.json').then((r) => r.json());
  const english = new Set([...Object.values(abilities).map((a) => (a.dname || '').trim()), ...Object.values(event.souvenirs).map((s) => s.name), ...Object.values(event.augments.abilities).map((a) => a[1]), ...Object.values(event.antiques).map((a) => a.name)]);

  for (const code of ['es', 'ru']) {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, serviceWorkers: 'block' }), page = await ctx.newPage();
    const miss = new Set(), errors = []; let st = null;
    page.on('pageerror', (e) => errors.push(e.message));
    await ctx.route(/dota2-live-relay/, (r) => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ t: Date.now() - 3000, state: st }) }));
    await ctx.route(/api\.opendota\.com\/api\/(matches|request)\/(\d+)/, (r) => { const f = path.join(MATCHES, r.request().url().match(/(\d+)$/)[1] + '.json'), there = fs.existsSync(f);
      return r.fulfill({ status: there ? 200 : 404, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: there ? fs.readFileSync(f) : '{}' }); });
    await ctx.route(/cdnjs\.cloudflare\.com/, (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.QRCode = function (el, o) { el.title = o.text; };' }));   // the QR code library, without the internet
    await ctx.addInitScript(() => { window.SAID = [];
      Object.defineProperty(window, 'speechSynthesis', { value: { speak: (u) => SAID.push(u.text + '|' + u.lang), cancel() {} } }); window.SpeechSynthesisUtterance = function (t) { this.text = t; }; });
    // The texts of the info cards too: they are drawn only when one opens
    const take = async () => { for (const x of await page.evaluate(() => {
      for (const e of document.querySelectorAll('[data-tip]')) { const t = JSON.parse(e.dataset.tip); for (const x of [t.t, t.n, ...t.r.flat().filter((y) => y !== 'up' && y !== 'down')]) if (x) LANG.t(String(x)); }
      const talents = new Set(typeof D === 'undefined' || !D.talents ? [] : [...D.talents.values()].flat().map((r) => r.talent.trim()));
      return [...LANG.miss].filter((x) => !talents.has(x)); })) if (!english.has(x)) miss.add(x); };
    const open = async (at) => { await page.goto('about:blank'); await page.goto(URL + at); await page.waitForTimeout(600); };
    const ready = () => page.waitForFunction(() => !document.body.classList.contains('loading') && document.querySelector('#phases .pt'), null, { timeout: 30000 });

    await open('?lang=' + code + DRAFTS[0]); await ready(); await page.waitForTimeout(500);
    const seen = await page.evaluate(() => ({ lang: document.documentElement.lang, tab: document.querySelector('[data-view=build]').textContent, menu: document.querySelector('#lang').value, item: document.querySelector('#boughtAdd option[value="Black King Bar"]')?.textContent, hidden: getComputedStyle(document.body).visibility }));
    check(`${code}: the page is in this language, with Valve's names`, seen.lang === code && seen.tab === SAY[code].tab && seen.menu === code && seen.hidden === 'visible' && seen.item === SAY[code].item, JSON.stringify(seen));
    await page.selectOption('#boughtAdd', 'Black King Bar'); await page.waitForTimeout(300);
    check(`${code}: an item chosen in a menu still counts`, await page.evaluate(() => state.bought?.[0] === 'Black King Bar' && document.querySelectorAll('#boughtChips .chip').length === 1));
    await take();
    for (const d of DRAFTS.slice(1)) { await open(d); await ready(); await page.evaluate(() => document.querySelector('#countersMore')?.click()); await page.waitForTimeout(200); await take(); }   // no ?lang: the choice is remembered
    const mark = async () => page.evaluate(() => [document.documentElement.translate, !!document.querySelector('meta[name=google][content=notranslate]'), document.documentElement.classList.contains('notranslate')].join());
    const marks = [await mark()]; await open('faq.html'); marks.push(await mark()); await open('privacy.html'); marks.push(await mark()); await open(DRAFTS[4]); await ready();
    check(`${code}: the browser is told not to translate the page again, on FAQ and Privacy too`, marks.every((x) => x === 'false,true,true'), marks.join(' | '));
    const date = await page.textContent('#updated');
    check(`${code}: the date in the header is in this language`, /\d/.test(date) && !/\b(Jan|Feb|Apr|Aug|Dec|AM|PM)\b/.test(date) && (code === 'es' ? /^Actualizado: / : /^Обновлено: /).test(date), date);
    const word = await page.evaluate(() => document.querySelector('[data-view=build]').textContent);
    check(`${code}: the choice is remembered`, word === SAY[code].tab, word);
    for (const h of ['#midway=kunkka', '#midway=lina', '#midway=spirit_breaker']) { await open(h); await page.waitForSelector('.mwl'); await take(); }

    // Live: a hero with starting items, then a game with every line of the card
    await page.evaluate(() => { localStorage.setItem('liveCode', 'ABCDEFGH'); localStorage.setItem('liveSpeak', '1'); });
    const base = { v: 1, kda: [1, 2, 3], lh: 40, dn: 5, gpm: 400, xpm: 0, items: ['', '', '', '', '', ''], backpack: ['', '', ''], neutral: '', abilities: {}, talents: [], src: 'cfg', cfgv: 1, team: 'radiant', hero: 'npc_dota_hero_skeleton_king', bought: {} };
    st = { ...base, phase: 'strategy', clock: 0, gold: 600, level: 1 };
    await open('#h=Wraith%20King:1&e=Anti-Mage:1,Lina:2,Axe:3,Tiny:4,Lion:5'); await ready();
    const live = async (s) => { st = s; await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await page.waitForTimeout(600); await take(); };
    await live(st);
    const next = await page.textContent('#lcNext');
    check(`${code}: the live card speaks this language`, SAY[code].start.test(next), next);
    await live({ ...base, phase: 'playing', clock: 540, gold: 900, level: 9, items: ['bracer', 'magic_wand', 'phase_boots', '', '', ''], bought: { bracer: 200, magic_wand: 400, phase_boots: 500 } });
    await live({ ...base, phase: 'playing', clock: 1900, gold: 200, level: 19, items: ['bracer', 'magic_wand', 'phase_boots', 'radiance', 'blink', 'armlet'], neutral: 'occult_bracelet', bought: { bracer: 200, magic_wand: 400, phase_boots: 500, radiance: 1300, blink: 1700, armlet: 900 } });
    await live({ ...base, phase: 'postgame', clock: 2100, gold: 200, level: 22, match_id: '9039280243' });
    await live({ ...base, phase: 'postgame', clock: 2100, gold: 200, level: 22 });
    const said = await page.evaluate(() => SAID);
    check(`${code}: spoken tips are in this language`, said.length > 3 && said.every((x) => x.endsWith('|' + code)), said.slice(0, 3).join(' / '));

    // Match review: every player of the saved matches, one that OpenDota has not read, and one it does not have
    await page.evaluate(() => localStorage.removeItem('liveCode'));
    for (const f of fs.readdirSync(MATCHES).filter((x) => x.endsWith('.json'))) {
      await open('#m=' + f.replace('.json', '')); await page.waitForSelector('[data-rv]');
      for (const slot of await page.$$eval('[data-rv]', (l) => l.map((x) => x.dataset.rv))) { await page.click(`[data-rv="${slot}"]`); await page.waitForSelector('#rvResult h2'); await take(); }
    }
    await open('#m=1234567'); await page.waitForTimeout(500); await take();
    for (const f of ['faq.html', 'privacy.html']) { await open(f); await take(); }
    const left = [...miss].filter((x) => !/^(good|bad)guys_/.test(x));
    if (process.env.SHOW) console.log(left.join('\n'));
    check(`${code}: every text has a translation`, !left.length, `${left.length} without: ${left.slice(0, 12).map((x) => x.slice(0, 80)).join(' | ')}`);
    check(`${code}: no page error`, !errors.length, errors.slice(0, 3).join(' | '));
    await ctx.close();

    // Phones: nothing sticks out at the side
    const wide = [];
    for (const width of [320, 390]) {
      const phone = await browser.newContext({ viewport: { width, height: 800 }, serviceWorkers: 'block' }), p = await phone.newPage();
      await p.goto(URL + '?lang=' + code + DRAFTS[0]); await p.waitForFunction(() => document.querySelector('#phases .pt'), null, { timeout: 30000 }); await p.waitForTimeout(500);
      for (const v of ['build', 'review', 'live', 'midway']) { await p.click(`[data-view=${v}]`); await p.waitForTimeout(v === 'midway' ? 1200 : 200); const w = await p.evaluate(() => document.documentElement.scrollWidth); if (w > width) wide.push(`${width} ${v}: ${w}`); }
      await phone.close();
    }
    check(`${code}: fits a phone`, !wide.length, wide.join());
  }

  // English stays as it was, and a visitor with a Spanish browser gets Spanish
  const en = await (await browser.newContext({ serviceWorkers: 'block' })).newPage(), files = [];
  en.on('request', (r) => { if (/\/lang\//.test(r.url())) files.push(r.url()); });
  await en.goto(URL); await en.waitForSelector('#phases .pt');
  check('English: no language file is loaded', !files.length && await en.textContent('[data-view=build]') === 'Draft builds', files.join());
  await Promise.all([en.waitForEvent('load'), en.selectOption('#lang', 'ru')]); await en.waitForSelector('#phases .pt');
  check('the language menu changes the page', await en.textContent('[data-view=build]') === SAY.ru.tab);
  const own = await (await browser.newContext({ serviceWorkers: 'block', locale: 'es-PE' })).newPage();
  await own.goto(URL); await own.waitForSelector('#phases .pt');
  check('a Spanish browser gets the page in Spanish', await own.textContent('[data-view=build]') === SAY.es.tab);
  await browser.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL language check stopped: ' + e.message.split('\n')[0]); process.exit(1); });
