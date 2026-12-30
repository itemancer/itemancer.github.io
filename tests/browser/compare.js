// What does a visitor see differently? The last version and the new one side by side, with the same data: every main page on
// a phone and a computer, and the build of 20 heroes in a draft. It says what changed; a person decides if that was the plan.
//   tools/compare.sh             runs it for the version that is live and the files here (before every push)
//   node tests/browser/compare.js <old address> <new address> <folder for the pictures>
const fs = require('fs'), path = require('path');
const { launch } = require('./open.js');
const [, , OLD, NEW, OUT] = process.argv;
const FOES = 'Phantom%20Assassin:1,Windranger:2,Doom:3,Lion:4,Silencer:5';
const PAGES = { 'Draft builds': '#h=Juggernaut:1&a=Lina:2,Mars:3,Rubick:4,Lich:5&e=' + FOES, 'Draft builds, no draft': '#h=Crystal%20Maiden:5', 'Match review': '#review', Live: '#live', Midway: '#midway=oracle', FAQ: 'faq.html', Privacy: 'privacy.html', 'Draft builds in Spanish': '?lang=es#h=Juggernaut:1&e=' + FOES, 'Draft builds in Russian': '?lang=ru#h=Juggernaut:1&e=' + FOES };
const SCREENS = { phone: { width: 390, height: 844 }, computer: { width: 1400, height: 1000 } };
const HEROES = 'Anti-Mage:1,Juggernaut:1,Phantom Assassin:1,Slark:1,Lina:2,Invoker:2,Puck:2,Tinker:2,Storm Spirit:2,Axe:3,Mars:3,Tidehunter:3,Bristleback:3,Lion:4,Earthshaker:4,Rubick:4,Tusk:4,Crystal Maiden:5,Lich:5,Oracle:5'.split(',');
(async () => {
  const browser = await launch(); fs.mkdirSync(OUT, { recursive: true });
  const tool = await (await browser.newContext()).newPage();
  const shoot = async (site, hash, size) => {
    const ctx = await browser.newContext({ viewport: size, serviceWorkers: 'block', locale: 'en-US' }), p = await ctx.newPage();
    await p.goto(site + hash); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(700);
    await p.addStyleTag({ content: '*{animation:none!important;transition:none!important;caret-color:transparent!important}' });
    const png = await p.screenshot({ fullPage: true }); await ctx.close(); return png;
  };
  // Share of the picture that is different, and where it starts; a picture with both next to each other
  const compare = (a, b) => tool.evaluate(async ([a, b]) => {
    const load = async (x) => createImageBitmap(await (await fetch('data:image/png;base64,' + x)).blob());
    const [A, B] = [await load(a), await load(b)], w = Math.max(A.width, B.width), h = Math.max(A.height, B.height);
    const px = (i) => { const c = new OffscreenCanvas(w, h), g = c.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(0, 0, w, h).data; };
    const x = px(A), y = px(B); let n = 0, top = -1;
    for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 60) { n++; if (top < 0) top = Math.floor(i / 4 / w); }
    const c = document.createElement('canvas'); c.width = 2 * w + 20; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#f0f'; g.fillRect(0, 0, c.width, h); g.drawImage(A, 0, 0); g.drawImage(B, w + 20, 0);
    return { share: n / (w * h), top, heights: [A.height, B.height], both: c.toDataURL('image/png').split(',')[1] };
  }, [a.toString('base64'), b.toString('base64')]);
  let changed = 0;
  for (const [name, hash] of Object.entries(PAGES)) for (const [screen, size] of Object.entries(SCREENS)) {
    const [a, b] = [await shoot(OLD, hash, size), await shoot(NEW, hash, size)], r = await compare(a, b);
    if (r.share < 0.0002 && r.heights[0] === r.heights[1]) { console.log(`same     ${name}, ${screen}`); continue; }
    changed++; const file = path.join(OUT, `${name} ${screen}.png`); fs.writeFileSync(file, Buffer.from(r.both, 'base64'));
    console.log(`CHANGED  ${name}, ${screen}: ${(100 * r.share).toFixed(1)}% of the picture, from ${r.top} pixels down, height ${r.heights.join(' -> ')}`);
  }
  const builds = async (site) => {
    const p = await (await browser.newContext({ viewport: SCREENS.computer, serviceWorkers: 'block', locale: 'en-US' })).newPage(), out = {};
    await p.goto(site + PAGES['Draft builds']); await p.waitForSelector('#phases .pt'); await p.waitForTimeout(500);
    for (const x of HEROES) { const [hero, pos] = x.split(':'); out[x] = await p.evaluate(async ([hero, pos]) => { state.allies.forEach((s) => { s.hero = ''; }); state.you = { hero, pos }; await refresh();
      const all = (q) => [...document.querySelectorAll(q)].map((e) => e.textContent.trim().replace(/\s+/g, ' ')); return { start: all('#phases .phase:first-child .mini'), items: all('.clk .pt .nm'), counters: all('#counters b').slice(0, 5), skills: all('#skills'), talents: all('#talents') }; }, [hero, pos]); }
    await p.context().close(); return out;
  };
  const [a, b] = [await builds(OLD), await builds(NEW)]; let moved = 0;
  for (const x of HEROES) for (const k of Object.keys(a[x])) if (a[x][k].join() !== b[x][k].join()) { moved++; console.log(`CHANGED  ${x} ${k}: ${a[x][k].join(', ').slice(0, 160)}  ->  ${b[x][k].join(', ').slice(0, 160)}`); }
  console.log(`${changed} of ${2 * Object.keys(PAGES).length} pictures and ${moved} of ${5 * HEROES.length} parts of the builds changed${changed ? `. Pictures (old left, new right): ${OUT}` : ''}`);
  await browser.close();
})();
