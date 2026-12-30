// Opens every hero in every position it has a build for, and checks that nothing on its page is missing.
//   SITE=https://itemancer.github.io/ node tests/browser/heroes.js      part of the nightly check (tools/nightly_check.py)
const { launch } = require('./open.js');
const URL = process.env.SITE || 'http://localhost:8765/';
const RARE = 0.06;   // a position in under 6% of the hero's games has few matches, and may lack an item or two
// Seen on Dec 29, 2026 (number 21 of the open points): not reported again every night
const KNOWN = { items: ['Largo 5'], start: ['Tiny 4'] };
(async () => {
  const browser = await launch();
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 1000 }, serviceWorkers: 'block' })).newPage();
  let bad = 0; const errors = [];
  const check = (name, list, ok = !list.length) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : `: ${list.length}, ${list.slice(0, 5).join(', ')}${list.length > 5 ? '…' : ''}`)); };
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL); await page.waitForSelector('#phases .pt'); await page.waitForTimeout(500);
  const all = [], share = new Map(await page.evaluate(async () => parseCSV(await (await fetch('data/hero_pos.csv')).text()).map((r) => [`${r.hero} ${r.pos}`, +r.position_share])));
  for (const hero of await page.evaluate(() => D.heroNames.map((h) => h.name || h))) {
    all.push(...await page.evaluate(async (hero) => {
      state.allies.forEach((s) => { s.hero = ''; }); state.enemies.forEach((s) => { s.hero = ''; });
      state.you = { hero, pos: '1' }; await refresh();
      const out = [], n = (q) => document.querySelectorAll(q).length;
      for (const pos of D.build.filter((r) => r.hero === hero).map((r) => r.pos)) {
        state.you = { hero, pos }; await refresh();
        const main = document.getElementById('buildView');
        out.push({ at: `${hero} ${pos}`, items: n('.clk .pt'), start: n('#phases .phase:first-child .mini'), skills: n('#skills .sk'), talents: n('#talents .tl, #talents .tr, #talents > *'), neutrals: n('#neutrals img'),
          sure: document.getElementById('confBuild').textContent.trim(), noCard: [...main.querySelectorAll('img[src*="/items/"]')].filter((i) => !i.closest('[data-tip]') && (!i.closest('.mini') || i.closest('#extras'))).map((i) => i.src.split('/').pop())[0],
          two: [...main.querySelectorAll('#phases .pt')].filter((x) => (x.innerText.match(/\d+ min/g) || []).length > 1).length,
          text: (main.innerText.match(/.{0,15}(undefined|NaN|\[object|Infinity).{0,15}/) || [''])[0], pics: [...main.querySelectorAll('img')].map((i) => i.src) });
      }
      return out.length ? out : [{ at: hero, none: true }];
    }, hero));
  }
  const built = all.filter((x) => !x.none), at = (f, known = []) => built.filter(f).map((x) => x.at).filter((x) => share.get(x) >= RARE && !known.includes(x));
  check('every hero has a build', all.filter((x) => x.none).map((x) => x.at), !all.some((x) => x.none) && all.length > 350);
  check('every build has at least 3 items', at((x) => x.items < 3, KNOWN.items));
  check('every build has starting items', at((x) => x.start < 2, KNOWN.start));
  check('every build has skills', at((x) => x.skills < 3));
  check('every build has talents', at((x) => x.talents < 3));
  check('every build has neutral items', at((x) => x.neutrals < 3));
  check('a build with few items does not say High', at((x) => x.items < 6 && /high/i.test(x.sure)));
  check('every item has its info card',   // starting items need none: their name stands beside the picture
    built.filter((x) => x.noCard).map((x) => `${x.at} ${x.noCard}`));
  check('one minute on an item, the second one only in its card with words', built.filter((x) => x.two).map((x) => x.at));
  check('no broken words like "undefined"', built.filter((x) => x.text).map((x) => `${x.at} "${x.text}"`));
  const pics = [...new Set(built.flatMap((x) => x.pics))];
  const broken = await page.evaluate(async (pics) => {
    const load = (u) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(true); i.onerror = () => ok(false); i.src = u; });
    const out = []; for (let k = 0; k < pics.length; k += 40) await Promise.all(pics.slice(k, k + 40).map(async (u) => { if (!await load(u) && !await load(u + (u.includes('?') ? '&' : '?') + 'again')) out.push(u.split('/').pop()); }));
    return out;
  }, pics);
  check('every picture loads', broken);
  check('no page error', errors);
  console.log(`(${built.length} builds, ${pics.length} pictures)`);
  await browser.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL heroes check stopped: ' + e.message.split('\n')[0]); process.exit(1); });
