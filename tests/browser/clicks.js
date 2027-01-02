// Clicks the main controls on the real page and checks that each one does something. Run before every push that
// changes the page (needs Chrome and Playwright, and the build data in docs/data: tools/site_data.sh):
//   cd docs && python3 -m http.server 8765 &   then   node tests/browser/clicks.js
// Exit code 1 when a control does nothing. Added after the build style buttons were dead on the live site (Dec 28, 2026).
const { launch, engine } = require('./open.js');
const URL = process.env.SITE || 'http://localhost:8765/';
const DRAFT = '#h=Juggernaut:1&a=Lina:2,Mars:3,Rubick:4,Lich:5&e=Phantom%20Assassin:1,Windranger:2,Doom:3,Lion:4,Silencer:5';
(async () => {
  const browser = await launch();
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 1000 }, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] })).newPage();
  let bad = 0;
  const check = (name, ok, more = '') => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ' ' + more)); };
  page.on('pageerror', (e) => check('no page error', false, e.message));
  const open = async (hash) => { await page.goto('about:blank'); await page.goto(URL + hash); await page.waitForSelector('#phases .pt', { state: 'attached' }); await page.waitForTimeout(500); };
  const plan = () => page.$$eval('#phases .nm', (l) => l.map((x) => x.textContent).join());
  await open(DRAFT);

  const before = await plan();
  await page.click('#styleBtns .chip:nth-child(2)'); await page.waitForTimeout(300);
  check('build style button changes the plan', await plan() !== before && await page.getAttribute('#styleBtns .chip:nth-child(2)', 'aria-pressed') === 'true');

  // an "or" item: the first hero and position that has one
  const swapped = await page.evaluate(async () => {
    for (const h of ['Lion', 'Drow Ranger', 'Sniper', 'Axe', 'Zeus']) for (const pos of ['1', '2', '3', '4', '5']) {
      state.you = { hero: h, pos }; await refresh();
      const or = document.querySelector('#phases .or'); if (!or) continue;
      const a = document.getElementById('phases').innerText; or.click(); await new Promise((r) => setTimeout(r, 200));
      const b = document.getElementById('phases').innerText, undo = document.querySelector('#phases [data-undo]'); if (undo) undo.click(); await new Promise((r) => setTimeout(r, 200));
      return { changed: a !== b, back: document.getElementById('phases').innerText === a };
    }
    return null;
  });
  check('"or" item goes into the plan, and Undo takes it out', !swapped || (swapped.changed && swapped.back), JSON.stringify(swapped));

  await open(DRAFT);
  if (await page.$('#countersMore')) { const n = await page.$$eval('.ct', (l) => l.filter((x) => x.offsetParent).length); await page.click('#countersMore'); check('Show more counters', await page.$$eval('.ct', (l) => l.filter((x) => x.offsetParent).length) > n); }

  await page.focus('.imgbtn[data-pick="enemy:0"]'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
  await page.keyboard.type('axe'); await page.keyboard.press('Enter'); await page.waitForTimeout(900);
  check('hero picker by keyboard: picks, closes, keeps the focus', await page.evaluate(() => state.enemies[0].hero === 'Axe' && !document.getElementById('picker').open && document.activeElement.dataset.pick === 'enemy:0'));

  await page.selectOption('select[data-side="enemy"][data-i="0"]', '3'); await page.waitForTimeout(300);
  check('position change swaps with the teammate', await page.evaluate(() => state.enemies[0].pos === '3' && state.enemies[2].pos === '1'));

  check('the starting items stand above the clock', await page.evaluate(() => document.querySelectorAll('#phases .phase:first-child .mini').length > 2 && document.querySelector('#phases .phase + .clk') !== null));
  // Opened on another tab, the timeline is drawn while it is hidden: it must not keep the phone layout (Dec 29, 2026)
  const flat = []; for (const v of ['midway', 'live', 'review']) { await open('#' + v); await page.click('[data-view="build"]'); await page.waitForTimeout(400); flat.push(await page.evaluate(() => document.querySelector('.clk').classList.contains('stack') === (document.querySelector('.clk').clientWidth < 700))); }
  check('the timeline fits the screen after a start on another tab', flat.every(Boolean), flat.join());
  await open(DRAFT); const starts = await page.evaluate(() => { const b = D.build.find((r) => r.hero === state.you.hero && r.pos === state.you.pos), was = b.starts; b.starts = 'Boots of Speed, Blood Grenade | Tango, Iron Branch x2'; renderPlan(); const p = document.querySelector('#phases .phase'), out = [p.querySelectorAll('.st1').length, p.innerText.replace(/\s+/g, ' '), [...document.querySelectorAll('.clk .nm')].some((x) => x.textContent === 'Boots of Speed')]; b.starts = was; renderPlan(); return out; });
  check('two common starts are shown as this or that, and the first one is not on the timeline again', starts[0] === 2 && /Blood Grenade or Tango Iron Branch ×2/.test(starts[1]) && !starts[2], starts.join());
  await page.focus('#phases .pt'); await page.keyboard.press('Tab'); await page.waitForTimeout(200);
  check('item info card opens by keyboard', await page.evaluate(() => !document.getElementById('tip').hidden));

  for (const v of ['review', 'live', 'build']) { await page.click(`[data-view="${v}"]`); check(`${v} tab opens`, await page.isVisible(`#${v}View`)); }

  await page.click('[data-view="midway"]'); await page.waitForSelector('.mwb'); const event = () => page.innerText('#midwayBody'); const was = await event();
  await page.click('[data-midway="npc_dota_hero_oracle"]');
  check('Midway tab: builds, recipes, and another hero', await event() !== was && await page.$$eval('.mwb', (l) => l.length) === 5 && await page.$$eval('.mwr', (l) => l.length) > 0);

  await page.click('[data-midway="npc_dota_hero_marci"]'); const apex = page.locator(`#midwayBody [data-tip*='"t":"Apex"']`).first(); await apex.scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await apex.hover(); await page.waitForTimeout(400);
  check('info card of a unique item shows every way to build it', await page.$eval('#tip .tw', (x) => x.querySelectorAll(':scope > div:not(.trc)').length) === 3 && /recipe 3,000/.test(await page.innerText('#tip')));
  check('a part that must be built too shows its own recipe', /Vambrace[\s\S]*2 × Bracer[\s\S]*or[\s\S]*2 × Null Talisman[\s\S]*2 × Wraith Band[\s\S]*recipe 990/.test(await page.innerText('#tip')));
  check('souvenirs: first ones, later ones, and for the builds', await page.$$eval('.mwss', (l) => l.length === 2 && l.every((x) => x.children.length > 0)) && await page.$$eval('.mwf', (l) => l.length) > 0);
  await page.mouse.move(2, 2); await page.click('[data-midway="npc_dota_hero_oracle"]');

  // Questions under each tab, and the links that Share makes
  check('three questions under every tab', await page.$$eval('.ask', (l) => l.length === 4 && l.every((x) => x.querySelectorAll('details').length === 3)));
  const shared = async (v) => { await page.click(`[data-view="${v}"]`); await page.click('#share'); await page.waitForTimeout(150); return page.evaluate(() => navigator.clipboard.readText()); };
  const links = {}; for (const v of ['build', 'live', 'midway']) links[v] = await shared(v);
  check('Share copies the draft, the event hero, and never a Live code', /#h=Juggernaut/.test(links.build) && /#midway=oracle$/.test(links.midway) && /#live$/.test(links.live), JSON.stringify(links));
  await open('#midway=kunkka'); await page.waitForSelector('.mwb'); check('a shared event link opens that hero', await page.isVisible('#midwayView') && (await page.innerText('#midwayBody h2')) === 'Kunkka');
  for (const [link, name] of [['windranger', 'Windranger'], ['windrunner', 'Windranger'], ['timbersaw', 'Timbersaw'], ['bex_bogg', 'Bex & Bogg'], ['crystal-maiden', 'Crystal Maiden']]) { await open('#midway=' + link); await page.waitForSelector('.mwb'); const h = await page.innerText('#midwayBody h2'); check(`#midway=${link} opens ${name}`, h === name, h); }
  await page.click('[data-midway="npc_dota_hero_windrunner"]'); await page.click('#share'); await page.waitForTimeout(150);
  check('Share uses the name people know', /#midway=windranger$/.test(await page.evaluate(() => navigator.clipboard.readText())));
  for (const v of ['midway', 'live', 'review']) { await open('#' + v); check(`the link #${v} opens that tab`, await page.isVisible(`#${v}View`) && !(await page.isVisible('#buildView'))); }
  await open(''); const go = (h) => page.evaluate((x) => { location.hash = x; }, h);
  await go('midway'); await page.waitForSelector('.mwb'); const plain = await page.isVisible('#midwayView');
  await go('midway=axe'); await page.waitForTimeout(300); const axe = await page.innerText('#midwayBody h2');
  await go('build'); await page.waitForTimeout(300); check('#build goes to Draft builds', await page.isVisible('#buildView') && !(await page.isVisible('#midwayView')));
  await page.goBack(); await page.goBack(); await page.goBack(); await page.waitForTimeout(300);
  check('#midway typed while the site is open works too, and Back returns', plain && axe === 'Axe' && await page.isVisible('#buildView'), axe);

  // The browser may hold an old copy of the event data (it broke the tab after an update): the page must ask for the new one
  await page.route('**/midway.json', (r) => r.fulfill({ contentType: 'application/json', body: '{"heroes":{"npc_dota_hero_axe":{}},"antiques":{},"runs":1,"date":"2026-12-27"}' }), { times: 1 });
  await open('#midway=axe'); await page.waitForSelector('#midwayReload'); check('data the page cannot read: it offers a refresh', /just updated/.test(await page.innerText('#midwayBody')));
  await page.click('#midwayReload'); await page.waitForTimeout(500); await page.click('[data-view="midway"]').catch(() => {}); await page.waitForSelector('.mwb'); check('the refresh brings the builds', true);
  await open(DRAFT); await page.evaluate(() => { const f = window.fetch; window.asked = []; window.fetch = (u, o) => { window.asked.push([String(u), o && o.cache]); return f(u, o); }; });
  await page.click('[data-view="midway"]'); await page.waitForSelector('.mwb'); check('the event data is asked for anew, never an old copy', await page.evaluate(() => window.asked.some(([u, c]) => u === 'midway.json' && c === 'no-cache')));

  // Back goes to the tab before (it used to leave the site), and a hero picked since stays
  await open(DRAFT);
  await page.click('[data-view="review"]'); await page.click('[data-view="live"]'); await page.goBack(); const one = await page.isVisible('#reviewView');
  await page.evaluate(() => { state.enemies[0].hero = 'Axe'; writeHash(); }); await page.goBack(); await page.waitForTimeout(500);
  check('Back goes through the tabs and keeps the draft', one && await page.isVisible('#buildView') && await page.evaluate(() => state.enemies[0].hero === 'Axe' && location.hash.includes('Axe')));
  await page.goForward(); check('Forward opens the next tab', await page.isVisible('#reviewView'));
  await page.evaluate(() => { location.hash = '#h=Lion:5&a=&e='; }); await page.waitForTimeout(900);
  check('a link to another draft still loads it', await page.evaluate(() => state.you.hero === 'Lion' && !state.enemies.some((e) => e.hero)));

  // The address bar follows the tab and the hero, so it can be copied (Dec 28, 2026: it stayed the same)
  const at = () => page.evaluate(() => location.hash);
  await open(''); const seen = [];
  for (const v of ['review', 'live', 'midway', 'build']) { await page.click(`[data-view="${v}"]`); await page.waitForTimeout(300); seen.push(await at()); }
  check('the address follows the tabs', seen.join() === '#review,#live,#midway,#build', seen.join());
  await open(DRAFT); await page.click('[data-view="midway"]'); await page.waitForSelector('.mwb'); seen.length = 0;
  for (const h of ['mars', 'muerta', 'windrunner']) { await page.click(`[data-midway="npc_dota_hero_${h}"]`); seen.push(await at()); }
  check('the address follows the event hero', seen.join() === '#midway=mars,#midway=muerta,#midway=windranger', seen.join());
  await page.reload(); await page.waitForSelector('.mwb'); const again = await page.innerText('#midwayBody h2');
  await page.click('[data-view="build"]'); await page.waitForTimeout(500);
  check('a refresh on the event tab keeps the event hero and the draft', again === 'Windranger' && await page.evaluate(() => state.you.hero === 'Juggernaut' && state.enemies.filter((e) => e.hero).length === 5 && location.hash.startsWith('#h=Juggernaut')), again);
  await page.reload(); await page.waitForTimeout(800); await page.goBack(); await page.waitForSelector('.mwb');
  check('Back after a refresh opens the event hero again', await page.innerText('#midwayBody h2') === 'Windranger' && await at() === '#midway=windranger', await at());
  await go('h=Lion:5&a=&e='); await page.waitForTimeout(900);
  check('a draft link typed on the event tab opens Draft builds', await page.isVisible('#buildView') && await page.evaluate(() => state.you.hero === 'Lion' && location.hash.startsWith('#h=Lion')));

  await open(DRAFT); const tabs = ['midway', 'build', 'midway', 'live'], back = [], tab = () => page.evaluate(() => ['build', 'review', 'live', 'midway'].find((v) => !document.getElementById(v + 'View').hidden));
  for (const v of tabs) { await page.click(`[data-view="${v}"]`); if (v === 'midway') await page.waitForSelector('.mwb'); await page.waitForTimeout(200); }
  for (let i = 0; i < 4; i++) { await page.goBack(); await page.waitForTimeout(300); back.push(await tab()); }
  check('Back returns to every tab, also after a second visit to the event', back.join() === 'midway,build,midway,build', back.join());
  await page.click('[data-view="midway"]'); await page.click('[data-midway="npc_dota_hero_muerta"]'); await page.click('.tools a[href="faq.html"]'); await page.click('a[href="#builds"]'); await page.click('text=Back to Itemancer'); await page.waitForSelector('.mwb');
  check('"Back to Itemancer" on the FAQ opens the tab, hero and draft you left', await at() === '#midway=muerta' && await page.evaluate(() => state.you.hero === 'Juggernaut' && state.enemies.filter((e) => e.hero).length === 5), await at());

  // Reviewing a match keeps the draft after a refresh (saved match, no request to OpenDota)
  await open(DRAFT);
  const match = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '../review/matches/9039280243.json')));
  await page.route(/api\.opendota\.com/, (r) => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(match) }));
  await page.click('[data-view="review"]'); await page.fill('#rvId', '9039280243'); await page.click('#rvForm button'); await page.waitForSelector('.rvrow');
  await page.reload(); await page.waitForSelector('.rvrow');
  check('refresh on a review keeps the review and the draft', await page.evaluate(() => state.you.hero === 'Juggernaut' && state.enemies.filter((e) => e.hero).length === 5));
  await page.click('[data-view="live"]'); const live = await at(); await page.click('[data-view="review"]'); await page.waitForTimeout(200);
  check('the address shows the match again when you come back to its tab', live === '#live' && (await at()).startsWith('#m=9039280243&h=Juggernaut'), await at());
  await open(''); await go('m=9039280243'); await page.waitForSelector('.rvrow').catch(() => {});
  check('a match link typed while the site is open loads the match', await page.isVisible('.rvrow') && (await at()).startsWith('#m=9039280243'), await at());
  // Fixes of the issue log that had no test (IT-075, 076, 077, 079, 085, 087, 088)
  await page.unroute(/api\.opendota\.com/); await page.route(/api\.opendota\.com/, (r) => r.abort());
  await open('#review'); await page.fill('#rvId', '1234567890'); await page.click('#rvForm button'); await page.waitForTimeout(600);
  check('no internet and a busy OpenDota have their own message', /cannot be reached/.test(await page.innerText('#rvMsg')), await page.innerText('#rvMsg'));
  await open(DRAFT); check('screen readers hear "your hero"', await page.getAttribute('[data-pick="you:0"]', 'aria-label') === 'Choose your hero, now Juggernaut');
  await open(''); const best = await page.evaluate(() => [$('kEarly').textContent, $('kEarly').closest('p').querySelector('.up,.down')?.textContent || '']);
  check('the best mid-game item never wins less', best[0] === 'None stands out' ? !best[1] : best[1].startsWith('+'), best.join(' '));
  const wide = [];
  for (const width of [320, 360, 375, 390, 600, 768, 901, 950, 981, 1050, 1120, 1200, 1320, 1400]) for (const hash of ['', '#midway=mars']) {
    await page.setViewportSize({ width, height: 900 }); await open(hash); if (hash) await page.waitForSelector('.mwb');
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || new Set([...document.querySelectorAll('.views [data-view]')].map((b) => Math.round(b.getBoundingClientRect().y))).size > 1)) wide.push(width + hash);
  }
  check('no page is wider than the screen, and the tabs stay in one row', !wide.length, wide.join());
  const news = []; for (const width of [1920, 1400, 1050, 950, 768, 390, 360]) { await page.setViewportSize({ width, height: 900 }); news.push(await page.evaluate(() => [...document.querySelectorAll('header a[href="faq.html#new"]')].filter((a) => a.offsetWidth).map((a) => a.textContent).join())); }
  check('the header shows one link to What\'s new, on a computer and on a phone', news.every((x) => x === "What's new"), news.join('|'));
  await page.setViewportSize({ width: 390, height: 844 }); await open(DRAFT);
  const pick = await page.$eval('.slot select', (x) => [x.offsetHeight, parseFloat(getComputedStyle(x).fontSize)]);
  check('position buttons on a phone can be tapped and do not zoom', pick[0] >= 36 && pick[1] >= 16, pick.join());
  await page.setViewportSize({ width: 1400, height: 1000 }); await open('#midway'); await page.waitForSelector('.mwb');
  const ev = await page.evaluate(async () => {
    const d = await (await fetch('midway.json')).json(), odd = [], src = new Set();
    for (const [h, x] of Object.entries(d.heroes)) {
      const weak = new Set(x.first.filter((s) => s[1] <= -0.015).map((s) => s[0]));
      if (x.builds.some((b) => b.souvenirs.some((s) => weak.has(s)))) odd.push(h);
      document.querySelector(`[data-midway="${h}"]`).click(); document.querySelectorAll('#midwayBody img').forEach((i) => src.add(i.src));
    }
    const broken = (await Promise.all([...src].map((u) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(''); i.onerror = () => ok(u); i.src = u; })))).filter(Boolean);
    return { odd, broken, pictures: src.size };
  });
  check('every picture of the event tab loads', ev.pictures > 200 && !ev.broken.length, ev.pictures + ' ' + ev.broken.slice(0, 3));
  await page.click('[data-midway="npc_dota_hero_kunkka"]'); const aug = await page.evaluate(() => ({ abilities: document.querySelectorAll('.mwab>div').length, items: [...document.querySelectorAll('.mwau')].map((x) => x.textContent), tip: document.querySelector('.mwau').closest('[data-tip]').dataset.tip, first: midwayView.querySelector('.mwso').dataset.tip }));
  check('the event tab shows augments: three for abilities, the best one under items', aug.abilities === 3 && aug.items.length >= 5 && aug.items.every((x) => /^(Base Stats|Active Ability|Extra Charge)$/.test(x)) && /Best augment/.test(aug.tip) && /Its own augments can improve/.test(aug.first), JSON.stringify(aug).slice(0, 200));
  check('no souvenir is weak and good at the same time', !ev.odd.length, ev.odd.join());

  // Nothing jumps while the page loads (Google calls a shift under 0.1 good), for heroes with a low and a high card, at the widths that were bad.
  // Only Chrome can measure it
  let worst = [0];
  if (engine === 'chromium') for (const width of [390, 1000, 1100, 1200, 1400]) for (const hash of ['', DRAFT]) {
    const p = await (await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' })).newPage();
    await p.addInitScript(() => { window.shift = 0; new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) window.shift += e.value; })).observe({ type: 'layout-shift', buffered: true }); });
    await p.goto(URL + hash); await p.waitForSelector('#phases .pt'); await p.waitForTimeout(800);
    const v = await p.evaluate(() => window.shift); if (v > worst[0]) worst = [v, width, hash.slice(0, 12)]; await p.context().close();
  }
  if (engine === 'chromium') check('the page does not jump while it loads', worst[0] < 0.1, worst.join(' '));
  // A slow hero file: the page says that it loads and dims the old cards, it does not show the last hero as the new one
  { const p = await (await browser.newContext({ viewport: { width: 1200, height: 900 }, serviceWorkers: 'block' })).newPage();
    await p.goto(URL + DRAFT); await p.waitForSelector('#phases .pt'); await p.waitForTimeout(500);
    let go; const gate = new Promise((r) => { go = r; }); await p.route(/data\/hero\/pudge/, async (r) => { await gate; await r.continue(); });
    await p.evaluate(() => { state.you.hero = 'Pudge'; renderSlots(); refresh(); }); await p.waitForTimeout(500);
    const wait = await p.evaluate(() => [document.getElementById('status').textContent, buildView.classList.contains('busy')].join()); go(); await p.waitForTimeout(1500);
    const after = await p.evaluate(() => buildView.classList.contains('busy'));
    check('while a new hero loads, the page says so and dims the old cards', /Loading Pudge…,true/.test(wait) && !after, wait + ' ' + after); await p.context().close(); }
  // The win rates are those of runs that came far: the page must say so, and where the runs come from
  { const p = await (await browser.newContext({ serviceWorkers: 'block' })).newPage(); await p.goto(URL + '#midway'); await p.waitForSelector('.mwb');
    check('the event tab says that its win rates are of runs that reached the final boss', /runs that reached the final boss[\s\S]*random sample/.test(await p.innerText('#midwayView'))); await p.context().close(); }
  await browser.close();
  console.log(bad ? bad + ' failed' : 'all good'); process.exit(bad ? 1 : 0);
})();
