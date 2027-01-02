// The event screen (docs/midway.js): it opens on the event tab, says the same as the full page behind it, "Full page"
// puts it away, and it fits without scrolling for every hero and build on several screens and in all languages.
//   SITE=https://itemancer.github.io/ node tests/browser/event-screen.js
const { launch, engine } = require('./open.js');
const URL = process.env.SITE || 'http://localhost:8765/';
(async () => {
  const browser = await launch(), errors = []; let bad = 0;
  const check = (name, ok, more = '') => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ': ' + JSON.stringify(more).slice(0, +process.env.LONG || 900))); };
  async function open(width, height, lang, hash) {
    const ctx = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', locale: 'en-US', eventScreen: true }), page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await ctx.addInitScript((l) => localStorage.setItem('lang', l), lang);
    await page.goto(URL + hash); return page;
  }

  // ---- Opening, choosing and closing
  let page = await open(1400, 900, 'en', '#build');
  const shown = () => page.evaluate(() => document.getElementById('event').open), hero = () => page.textContent('#evHero b');
  await page.click('[data-view="midway"]'); await page.waitForSelector('#event[open]');
  check('Event screen: without a hero it asks for one', await page.locator('#evTop [data-midway]').count() === 31 && !await page.isVisible('#evBottom'));
  await page.click('#evTop [data-midway$="_marci"]');
  const same = (n) => page.evaluate((n) => { const full = document.querySelectorAll('.mwb')[n], text = (box, where) => [...box.querySelectorAll(where)].map((e) => e.textContent.trim()).join();
    const top = document.getElementById('evTop'), low = document.getElementById('evBottom'), cards = document.querySelectorAll('#midwayBody .mwss');
    return { items: [text(top, 'b'), text(full, '.mwit .nm')], rooms: [text(top, '.ev-p i'), text(full, '.mwit .mn')], augments: [top.querySelectorAll('.au').length, full.querySelectorAll('.mwau').length], first: [text(low, '.ev-so:not(.l) b'), [...cards[0].querySelectorAll('.nm')].slice(0, 12).map((e) => e.textContent).join()],
      green: [low.querySelectorAll('.ev-so:not(.l) .good').length, Math.min(12, cards[0].querySelectorAll('.up').length)], later: [text(low, '.ev-so.l b'), [...cards[1].querySelectorAll('.nm')].slice(0, 6).map((e) => e.textContent).join()], abilities: [text(low, '.ev-au b'), text(document.querySelector('.mwab'), 'b')], chosen: [text(document.getElementById('evBuilds'), '[aria-pressed=true]'), String(n + 1)] }; }, n);
  let r = await same(0); check('Event screen: build 1 says the same as the full page', await hero() === 'Marci' && Object.values(r).every(([a, b]) => a && a === b), r);
  await page.click('#evBuilds button:nth-child(3)'); r = await same(2); check('Event screen: button 3 shows build 3', Object.values(r).every(([a, b]) => a && a === b), r);
  await page.click('#evHero'); await page.click('#evTop [data-midway$="_axe"]'); r = await same(0);
  check('Event screen: another hero starts with build 1, and the address follows', await hero() === 'Axe' && r.chosen[0] === '1' && /#midway=axe$/.test(page.url()), page.url());
  await page.click('#evFull'); check('Event screen: "Full page" shows the page behind it, with the same hero', !await shown() && await page.innerText('#midwayBody h2') === 'Axe' && await page.isVisible('#evOpen'));
  await page.click('[data-view="build"]'); await page.click('[data-view="midway"]'); await page.waitForTimeout(500); const again = await shown();
  await page.reload(); await page.waitForSelector('.mwb'); await page.waitForTimeout(500); check('Event screen: it stays away for this visit', !again && !await shown());
  await page.click('#evOpen'); const back = await shown(); await page.keyboard.press('Escape'); check('Event screen: its button brings it back, Escape closes it', back && !await shown());
  await page.click('#evOpen'); await page.evaluate(() => { location.hash = '#live'; }); await page.waitForSelector('#liveView:not([hidden])'); check('Event screen: another tab puts it away', !await shown());
  await page.evaluate(() => { location.hash = '#midway=kunkka'; }); await page.waitForSelector('#event[open]'); const linked = await hero(); await page.evaluate(() => { location.hash = '#midway=mars'; }); await page.waitForTimeout(500);
  check('Event screen: a link opens it with that hero, also while it is open', linked === 'Kunkka' && await hero() === 'Mars', [linked, await hero()]);
  const names = await page.evaluate(() => { document.getElementById('evHero').click(); const all = [...document.querySelectorAll('#event button')].map((b) => clickName(b)); return { all: new Set(all).size, buttons: all.length, none: all.filter((x) => !x) }; });
  check('Event screen: every button has its own name in the counter', !names.none.length && names.all === names.buttons && names.all > 35, names);
  await page.context().close();
  page = await open(1400, 900, 'en', '#h=Kez:2'); await page.click('[data-view="midway"]'); await page.waitForSelector('#event[open]'); check('Event screen: it starts with the hero of your draft', await hero() === 'Kez', await hero());
  await page.context().close();

  // ---- Every hero and build: nothing to scroll, nothing cut off, every picture is there, no text without a translation
  const cut = [], miss = new Set(), pictures = new Set(); let seen = 0;
  await Promise.all([[1920, 1080, 'es'], [390, 700, 'ru'], [1280, 600, 'ru'], [360, 640, 'es'], [844, 390, 'es'], [820, 1180, 'en'], [320, 568, 'ru'], [360, 560, 'es']].map(async ([w, h, lang]) => {
    // Safari and Firefox draw letters a little bigger: what passes in Chrome must have 3% to spare for them
    const page = await open(w, Math.round(h * (engine === 'chromium' ? .97 : 1)), lang, '#midway=axe'); await page.waitForSelector('#event[open]'); await page.evaluate(() => document.fonts.ready);
    const r = await page.evaluate(async () => {
      const box = document.getElementById('event'), out = [], src = new Set(), rest = async () => { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); await document.fonts.ready; await new Promise((r) => setTimeout(r, 5)); }; let seen = 0;
      const look = (what) => { seen++; box.querySelectorAll('img').forEach((i) => src.add(i.src));
        // the augment stands out of its picture on purpose
        const wide = [...box.querySelectorAll('.ev *')].filter((e) => e.clientWidth && !e.querySelector('.au') && e.scrollWidth > e.clientWidth + 1 && !/inline/.test(getComputedStyle(e).display)).map((e) => e.id || e.className || e.tagName + ':' + e.textContent);
        const over = box.scrollHeight - box.clientHeight, word = (box.innerText.match(/.{0,20}(undefined|NaN|null|\[object).{0,20}/) || [])[0]; if (over > 0 || wide.length || word) out.push(`${what}: ${over > 0 ? over + ' px too tall ' : ''}${[...new Set(wide)].slice(0, 3)} ${word || ''}`); };
      document.getElementById('evHero').click(); await rest(); look('hero list');
      for (const k of [...box.querySelectorAll('[data-midway]')].map((b) => b.dataset.midway)) {
        if (!box.querySelector('[data-midway]')) document.getElementById('evHero').click();
        box.querySelector(`[data-midway="${k}"]`).click(); await rest();
        for (let i = 0; i < 5; i++) { box.querySelector(`[data-build="${i}"]`).click(); await rest(); look(`${k.slice(14)} ${i + 1}`); }
      }
      return { out, seen, src: [...src], miss: [...LANG.miss] };
    });
    seen += r.seen; r.out.forEach((x) => cut.push(`${w}x${h} ${lang} ${x}`)); r.src.forEach((x) => pictures.add(x)); r.miss.forEach((x) => miss.add(`${lang}: ${x}`));
    if (w === 1920) {
      const gone = await page.evaluate((list) => Promise.all(list.map((u) => new Promise((r) => { const i = new Image(); i.onload = () => r(''); i.onerror = () => r(u); i.src = u; }))), r.src);
      check(`Event screen: all ${r.src.length} pictures are there`, r.src.length > 150 && !gone.filter(Boolean).length, gone.filter(Boolean));
    }
    await page.context().close();
  }));
  check(`Event screen: every hero and build fits without scrolling (${seen} looks)`, seen === 8 * 156 && !cut.length, [cut.length, ...cut]);
  if (process.env.SHOW) console.log([...miss].join('\n'));
  const event = await fetch(URL + 'midway.json').then((r) => r.json()), known = new Set([...Object.values(event.souvenirs).map((s) => s.name), ...Object.values(event.antiques).map((a) => a.name)]);
  const ours = [...miss].filter((x) => !known.has(x.slice(4))); check('Event screen: its texts are translated', !ours.length, ours);
  check('Event screen: no page error', !errors.length, errors);
  await browser.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL Event screen check stopped: ' + e.message.split('\n')[0]); process.exit(1); });
