// The counter and the feedback card on the page. Nothing is sent: for a robot the names go to window.counted (docs/count.js).
//   SITE=http://localhost:8765/ node tests/browser/count.js
const { launch } = require('./open.js');
const URL = process.env.SITE || 'http://localhost:8765/';
const DRAFT = '#h=Juggernaut:1&a=Lina:2,Mars:3,Rubick:4,Lich:5&e=Phantom%20Assassin:1,Windranger:2,Doom:3,Lion:4,Silencer:5';
(async () => {
  const browser = await launch(), ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, serviceWorkers: 'block' }), page = await ctx.newPage();
  let bad = 0, st = null; const sent = [];
  const check = (name, ok, more = '') => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ': ' + more)); };
  page.on('pageerror', (e) => check('no page error', false, e.message));
  page.on('request', (r) => { if (/goatcounter/.test(r.url())) sent.push(r.url()); });
  await ctx.route(/dota2-live-relay/, (r) => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ t: Date.now() - 3000, state: st }) }));
  const open = async (at = DRAFT) => { await page.goto('about:blank'); await page.goto(URL + at); await page.waitForSelector('#phases .pt', { state: 'attached', timeout: 30000 }); await page.waitForTimeout(400); };
  const names = () => page.evaluate(() => window.counted.map((x) => x.replace('computer/', '')));
  const time = (s) => page.evaluate((s) => { for (let i = 0; i < s / 10; i++) countTime(10); }, s);
  // The visit as if the last one was long ago
  const later = () => page.evaluate(() => { const v = JSON.parse(localStorage.getItem('visit')); v.last -= 3600 * 1000; localStorage.setItem('visit', JSON.stringify(v)); });

  // Every button, link and menu has a name
  const nameless = [], look = async (where) => nameless.push(...await page.evaluate((where) => [...document.querySelectorAll('button,a[href],select,input:not([type=file]),summary')]
    .filter((e) => e.offsetParent && !(e.tagName === 'SELECT' ? changeName(e) : clickName(e))).map((e) => `${where}: ${e.outerHTML.slice(0, 80)}`), where));
  await open(); await look('build');
  let got = await names();
  check('a first visit: number, language and full draft, once each', ['visit-1', 'language-en', 'draft-filled'].every((n) => got.filter((x) => x === n).length === 1), got.join());
  await page.click('.imgbtn[data-pick="enemy:0"]'); await look('hero picker'); await page.click('#pickClose');
  await page.click('.ptips summary');
  await page.evaluate(() => document.querySelector('.ct').scrollIntoView({ block: 'center' })); await page.waitForTimeout(300); await page.hover('.ct >> nth=0'); await page.waitForTimeout(400);
  got = await names();
  check('clicks are counted by name', ['pick-hero', 'pick-close', 'photo-tips', 'info-cards'].every((n) => got.includes(n)), got.join());
  for (const v of ['midway', 'live', 'review']) { await page.click(`[data-view=${v}]`); await page.waitForTimeout(v === 'midway' ? 1500 : 200); await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; })); await look(v); }
  await page.goto(URL + 'faq.html'); await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; })); await look('faq');
  check('every button, link and menu has a name', !nameless.length, nameless.slice(0, 5).join(' | '));

  await open(); got = await names();
  check('a second page of the same visit counts nothing again', !got.length, got.join());
  await time(70); got = await names();
  check('one minute on the site and on the tab', got.join() === 'stayed-1-min,on-build-1-min', got.join());
  check('no feedback card on the first visit', !await page.$('#feedback'));
  await later(); await open(); await time(70);
  check('the second visit is number 2, still no card', (await names()).includes('visit-2') && !await page.$('#feedback'), (await names()).join());

  await later(); await open(); await time(50); const early = !!await page.$('#feedback'); await time(20);
  check('the third visit asks after a minute, not before', !early && !!await page.$('#feedback') && (await names()).includes('visit-3'), String(early));
  await look('feedback'); await page.click('[data-feedback="a-little"]');
  check('the answer is counted, and the card says thank you', (await names()).includes('feedback-a-little') && /Thank you/.test(await page.textContent('#feedback')));
  await later(); await open(); await time(80);
  check('it never asks again', (await names()).includes('visit-4-to-9') && !await page.$('#feedback'), (await names()).join());

  // A live game: connected, then won or lost once per match, bot games not at all
  const game = { v: 1, kda: [0, 0, 0], lh: 0, dn: 0, gpm: 0, xpm: 0, gold: 0, clock: 2000, level: 20, items: ['', '', '', '', '', ''], backpack: ['', '', ''], hero: 'npc_dota_hero_lion', team: 'radiant', phase: 'playing', helper_version: 'dev' };
  st = game; await page.evaluate(() => localStorage.setItem('liveCode', 'ABCDEFGH')); await open();
  const poll = async (s) => { st = s; await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await page.waitForTimeout(500); };
  await poll(game);
  await poll({ ...game, phase: 'postgame', win_team: 'radiant' });                             // a bot game: no match number
  await poll({ ...game, phase: 'postgame', win_team: 'radiant', match_id: '1' }); await poll({ ...game, phase: 'postgame', win_team: 'radiant', match_id: '1' });
  await poll({ ...game, phase: 'postgame', win_team: 'dire', match_id: '2' });
  got = (await names()).filter((x) => /^live/.test(x));
  check('live: connected, one win, one loss', got.join() === 'live-connected,live-won,live-lost', got.join());

  // Do not count me
  await page.goto(URL + 'privacy.html'); await page.check('#nocount'); await open(); await time(400); await page.click('[data-view=live]');
  check('"Do not count me": no name, no visit number', !(await names()).length && await page.evaluate(() => localStorage.getItem('visit') === null), (await names()).join());
  await page.goto(URL + 'privacy.html'); const kept = await page.isChecked('#nocount'); await page.uncheck('#nocount'); await open();
  check('it is remembered, and can be undone', kept && (await names()).includes('visit-1'));
  check('a robot sends nothing', !sent.length, sent[0]);

  // The card on a small phone, in the longest language
  const phone = await (await browser.newContext({ viewport: { width: 320, height: 640 }, serviceWorkers: 'block' })).newPage();
  await phone.goto(URL + '?lang=ru' + DRAFT); await phone.waitForSelector('#phases .pt', { timeout: 30000 }); await phone.evaluate(() => askFeedback()); await phone.waitForTimeout(200);
  const box = await phone.evaluate(() => { const r = document.getElementById('feedback').getBoundingClientRect(); return { left: r.left, right: r.right, wide: document.documentElement.scrollWidth, text: document.getElementById('feedback').textContent }; });
  check('the card fits a small phone and speaks its language', box.left >= 0 && box.right <= 320 && box.wide <= 320 && /Сборка помогла/.test(box.text), JSON.stringify(box));
  await browser.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL counter check stopped: ' + e.message.split('\n')[0]); process.exit(1); });
