// Midway of Madness tab: five winning builds per hero (level 5 and above) and how to build the event's unique items.
// Data: midway.json, made by tools/midway_builds.py. Uses helpers from index.html, shared.js and tip.js: $, esc, D, CDN, itemName, tipAttr.
(() => {
  let data = null, hero = '', picked = false, loading = false;   // picked: the hero comes from a click or a link
  const NEW = { dc_quickening_charm: 'Quickening Charm', dc_fairy_trinket: "Fairy's Trinket", dc_keen_optic: 'Keen Optic', dc_enchanted_quiver: 'Enchanted Quiver', dc_boots_of_bearing: 'Boots of Bearing', pelt_of_the_old_wolf: 'Pelt of the Old Wolf', necronomicon_3: 'Necronomicon (level 3)', dagon_5: 'Dagon (level 5)' };
  const nameOf = (k) => data.antiques[k]?.name || NEW[k] || itemName(k);
  const heroName = (h) => (h === 'npc_dota_hero_bex' ? 'Bex & Bogg' : D.heroByNpc?.[h] || h);
  // Valve's pictures. Most event items were neutral items before, some under another name; two are only in the game files
  const OLD = { dc_arcanists_armor: 'force_field', dc_khanda: 'angels_demise', dc_fairy_trinket: 'mysterious_hat', necronomicon_4: 'demonicon' }, OWN = { dc_devils_will: 'devils_will', dc_vermillion_robe: 'vermillion_robe' };
  const url = (k) => (OWN[k] ? `midway/${OWN[k]}` : `${CDN}/apps/dota2/images/dota_react/items/${OLD[k] || k.replace('dc_', '')}`) + '.png';
  const pic = (k) => `<img src="${url(k)}" alt="" loading="lazy">`;
  const gold = (n) => n.toLocaleString('en-US');

  const percent = (g) => Math.round(g * 100);
  // Info card of a souvenir: what it does. s = [key, gain, runs] where the page knows them
  const souvenirTip = (k, runs) => { const s = data.souvenirs[k]; return tipAttr({ t: s.name, w: 1, r: [runs && ['Runs', gold(runs)]], n: s.text + (s.augments ? ` Its own augments can improve: ${s.augments}.` : '') }); };
  const souvenirPic = (k) => `<img src="midway/s/${data.souvenirs[k].pic ? k : 'none'}.webp" alt="" loading="lazy">`;
  const souvenir = ([k, gain, runs]) => { const g = percent(gain); return `<div class="mwso" ${souvenirTip(k, runs)}>${souvenirPic(k)}<div class="nm">${esc(data.souvenirs[k].name)}</div><div class="mn ${g > 0 ? 'up' : g < 0 ? 'down' : ''}">${g ? `Wins ${Math.abs(g)}% ${g > 0 ? 'more' : 'less'}` : 'Usual wins'}</div></div>`; };
  // How to build an item, for the info card and the list. Parts that must be built too come with it (Vambrace in Apex)
  const howTo = (a) => ({ ways: a.ways.map((w) => w.map((p) => ({ i: url(p), n: nameOf(p) }))), recipe: a.recipe ? (a.times > 1 ? `${a.times} recipes, ${gold(a.recipe)} each` : `recipe ${gold(a.recipe)}`) : '' });
  const builtParts = (a) => [...new Set(a.ways.flat())].filter((p) => data.parts[p] || data.antiques[p]).map((p) => ({ t: nameOf(p), ...howTo(data.parts[p] || data.antiques[p]) }));
  // Augments: the one that wins most in an item, and three for the hero's abilities. The pictures are the game's own.
  // Four event abilities have no picture on Steam's server (empty name in the data): the hero's face stands in
  const AUGMENTS = { stat: ['Base Stats', 'Base Stats makes its stats and passive 25, 50, 75 or 100% stronger, by augment level.'], active: ['Active Ability', 'Active Ability makes its active 30, 55, 80 or 105% stronger, by augment level.'], charge: ['Extra Charge', 'Extra Charge gives its active a second charge. Only a level 4 augment does this.'] };
  const augment = (k) => { const g = data.augments.items[k]; return g && { pic: g[0], name: AUGMENTS[g[0]][0], text: AUGMENTS[g[0]][1], more: percent(g[1]) }; };
  const augmentOf = (k) => { const g = augment(k); return g ? `<div class="mwau"><img src="midway/a/${g.pic}.webp" alt="" loading="lazy">${g.name}</div>` : ''; };
  const abilities = ({ sure, best }) => `<h3>${sure ? 'Ability augments that did best' : 'Ability augments winners hold most often'}</h3><p class="muted">They work the same in any item.</p><div class="mwab">${best.map((k) => { const [key, name, text] = data.augments.abilities[k]; return `<div><img src="${CDN}${key ? `/apps/dota2/images/dota_react/abilities/${key}.png` : D.heroImg[D.heroByNpc[hero]]}" alt="" loading="lazy"><div><b>${esc(name)}</b><span class="muted">${esc(text)}</span></div></div>`; }).join('')}</div>`;
  const itemTip = (k, room) => { const a = data.antiques[k], g = augment(k); return tipAttr({ t: nameOf(k), r: [['Winners get it', `room ${room}`], g && ['Best augment', g.name], g && ['Wins with it', `${g.more}% more`, 'up'], a && ['Price', `${gold(a.gold)} gold`]], n: [a && a.text + (/[.!?]$/.test(a.text) ? '' : '.'), g?.text].filter(Boolean).join(' '), ...(a && { ...howTo(a), sub: builtParts(a) }) }); };

  const build = (b, i) => {
    const more = percent(b.gain);
    return `<li class="mwb"><div class="mwh"><b>Build ${i + 1}</b><span class="${more ? 'up' : 'muted'}">${more ? `Wins ${more}% more` : 'About the usual wins'}</span></div>
      <div><div class="mwi">${b.items.map(([k, room, core]) => `<div class="mwit${core ? ' core' : ''}" ${itemTip(k, room)}>${pic(k)}<div class="nm">${esc(nameOf(k))}</div><div class="mn">room ${room}</div>${augmentOf(k)}</div>`).join('')}</div>
      ${b.souvenirs.length ? `<div class="mwfit"><span class="muted">Souvenirs that fit</span>${b.souvenirs.map((k) => `<span class="mwf" ${souvenirTip(k)}>${souvenirPic(k)}${esc(data.souvenirs[k].name)}</span>`).join('')}</div>` : ''}</div></li>`;
  };
  const recipe = (k) => {
    const a = data.antiques[k];
    return `<li class="mwr"><div class="mwrn">${pic(k)}<div><b>${esc(a.name)}</b> <span class="muted">${gold(a.gold)} gold</span><p>${esc(a.text)}.</p></div></div>
      <div>${a.ways.map((w) => `<div class="mwp">${w.map((p) => `<span class="mwpt">${pic(p)}<span>${esc(nameOf(p))}</span></span>`).join('<i>+</i>')}${a.recipe ? `<i>+</i><span class="mwpt"><img src="${CDN}/apps/dota2/images/dota_react/items/recipe.png" alt="" loading="lazy"><span>Recipe ${gold(a.recipe)}</span></span>` : ''}</div>`).join('<div class="mwor">or</div>')}${builtParts(a).map((p) => `<div class="mwsub"><b>${esc(p.t)}</b>${recipeRows(p)}</div>`).join('')}</div></li>`;
  };

  const heroes = () => Object.keys(data.heroes).sort((a, b) => heroName(a).localeCompare(heroName(b)));
  function render() {
    const name = heroName(hero), h = data.heroes[hero], used = [...new Set(h.builds.flatMap((b) => b.items.map(([k]) => k)))];
    const can = Object.keys(data.antiques).filter((k) => !data.antiques[k].heroes.length || data.antiques[k].heroes.includes(name));
    // the items of these builds first, then their parts that are unique items too (Vambrace), then the others
    const rank = (k) => (used.includes(k) ? 0 : used.some((u) => data.antiques[u]?.ways.flat().includes(k)) ? 1 : 2);
    const recipes = can.map((k) => [rank(k), k]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    $('midwayHeroes').innerHTML = heroes().map((k) => `<button data-midway="${k}" aria-pressed="${k === hero}" title="${esc(heroName(k))}" aria-label="${esc(heroName(k))}"><img src="${CDN}${D.heroImg[D.heroByNpc[k]] || ''}" alt="" loading="lazy"></button>`).join('');
    $('midwayRuns').textContent = `From ${gold(data.runs)} runs that reached the final boss (data of ${LANG.date(new Date(data.date + 'T12:00'))}).`;
    $('midwayBody').innerHTML = `<div class="lead"><img src="${CDN}${D.heroImg[D.heroByNpc[hero]] || ''}" alt=""><div><h2>${esc(name)}</h2><div class="facts"><p><span>Beats the final boss in this data</span> <b>${Math.round(h.boss * 100)}%</b></p><p><span>Runs that got there</span> <b>${gold(h.runs)}</b></p></div></div></div>
      <section class="card"><h2>Best ${h.builds.length} builds</h2><p class="muted">Items in the order winners get them. <span class="mwkey">Gold line</span> = the three items that make this build. The other three win most of what winners add. The small picture under an item is the augment that wins most in it (no picture: no clear best one). Tap or point at an item to see more.</p>${abilities(h.augments)}<ol class="mwl">${h.builds.map(build).join('')}</ol></section>
      <section class="card"><h2>First souvenir</h2><p class="muted">You choose one of three in the first room. Take the one that comes first in this list. Tap or point at a souvenir to read what it does.</p><div class="mwss">${h.first.map(souvenir).join('')}</div></section>
      <section class="card"><h2>Good souvenirs later</h2><div class="mwss">${h.later.map(souvenir).join('')}</div></section>
      <section class="card"><details><summary>How to build all ${recipes.length} unique items of ${esc(name)}</summary><ul class="mwrs">${recipes.map(recipe).join('')}</ul></details></section>`;
    if (!$('midwayView').hidden) saveStep();   // the address shows this hero
  }

  // ---- The event screen: one build in pictures, to read at a glance during a run, nothing to scroll and nothing spoken.
  // A still page: it knows nothing about the game that is running. "Full page" is the tab behind it, kept for this visit.
  const box = $('event'); let nth = 0, choosing = false;
  const wantsFull = (on) => { try { if (on !== undefined) sessionStorage.setItem('eventFull', on ? '1' : ''); return !!sessionStorage.getItem('eventFull'); } catch (e) { return false; } };
  const recipePic = `<img src="${CDN}/apps/dota2/images/dota_react/items/recipe.png" alt="Recipe">`, partPic = (k) => `<img src="${url(k)}" alt="${esc(nameOf(k))}">`;
  // The parts to buy. Apex is built from one of three: "a + b or c or d". Trident's other ways only use parts that are half built
  function partsOf(k) {
    const a = data.antiques[k];
    if (!a) { const p = D.plan.parts(k); return p.map(partPic).join('') + (p.length && D.plan.cost(k) > p.reduce((n, x) => n + D.plan.cost(x), 0) ? recipePic : ''); }
    const [first] = a.ways, choice = a.ways.length > 1 && a.ways.every((w) => w.length === first.length), shared = choice ? first.filter((p) => a.ways.every((w) => w.includes(p))) : first;
    return shared.map(partPic).join('') + (choice ? a.ways.map((w) => partPic(w.find((p) => !shared.includes(p)))).join('<i>or</i>') : '') + (a.recipe ? recipePic : '');
  }
  function screen() {
    const h = data.heroes[hero], b = h.builds[nth] || h.builds[0], face = (k) => CDN + (D.heroImg[D.heroByNpc[k]] || '');
    const so = ([k, gain], i) => { const g = percent(gain); return `<div class="${g > 0 ? 'good' : g < 0 ? 'bad' : ''}"><div class="ev-p">${souvenirPic(k).replace('alt="" loading="lazy"', `alt="${esc(data.souvenirs[k].name)}"`)}${i === undefined ? '' : `<i>${i + 1}</i>`}</div><b>${esc(data.souvenirs[k].name)}</b></div>`; };
    $('evHero').children[0].src = face(hero); $('evHero').children[1].textContent = heroName(hero);
    $('evBuilds').innerHTML = h.builds.map((_, i) => `<button data-build="${i}" aria-pressed="${!choosing && h.builds[i] === b}">${i + 1}</button>`).join('');
    $('evTop').className = choosing ? 'ev-pick' : 'ev-its'; $('evBottom').className = 'ev-bt'; $('evBottom').hidden = choosing;
    $('evTop').innerHTML = choosing ? `<h2>Choose a hero</h2><div class="ev-heroes">${heroes().map((k) => `<button data-midway="${k}"><img src="${face(k)}" alt=""><span>${esc(heroName(k))}</span></button>`).join('')}</div>`
      : b.items.map(([k, room]) => { const g = augment(k); return `<div><div class="ev-p"><img src="${url(k)}" alt=""><i>room ${room}</i>${g ? `<img class="au" src="midway/a/${g.pic}.webp" alt="${g.name}">` : ''}</div><b>${esc(nameOf(k))}</b><div class="ev-pa">${partsOf(k)}</div></div>`; }).join('');
    $('evBottom').innerHTML = `<section><h2>First souvenir</h2><div class="ev-so">${h.first.slice(0, 12).map(so).join('')}</div></section><section><h2>Souvenirs later</h2><div class="ev-so l">${h.later.slice(0, 6).map((x) => so(x)).join('')}</div></section>
      <section class="ev-au"><h2>Ability augments</h2>${h.augments.best.map((k) => { const [key, name, text] = data.augments.abilities[k]; return `<div><img src="${key ? `${CDN}/apps/dota2/images/dota_react/abilities/${key}.png` : face(hero)}" alt=""><div><b>${esc(name)}</b><span>${esc(text)}</span></div></div>`; }).join('')}</section>`;
    if (!box.open) { box.showModal(); box.focus(); }
    requestAnimationFrame(() => fitFull(box));   // after the texts are translated
  }
  // Another tab, also with the Back button, puts it away
  window.closeEvent = () => { if (box.open) box.close(); };
  $('evFull').addEventListener('click', () => { wantsFull(true); box.close(); });
  $('evOpen').addEventListener('click', () => { wantsFull(false); if (data) screen(); });
  $('evHero').addEventListener('click', () => { choosing = !choosing; screen(); });
  $('evBuilds').addEventListener('click', (ev) => { const b = ev.target.closest('[data-build]'); if (b) { nth = +b.dataset.build; choosing = false; screen(); } });

  async function open() {
    if (!picked) pick();
    if (loading) return;
    loading = true;
    try {
      // no-cache: ask the site if the file changed. A browser may keep it for 10 minutes, and an old file broke the tab after an update (Dec 28, 2026)
      if (!data) [data] = await Promise.all([fetch('midway.json', { cache: 'no-cache' }).then((r) => r.json()).catch(() => null), LANG.more('midway')]);
      if (!data) throw new Error('not loaded');
      while (!D.heroByNpc || !D.itemByKey || !D.plan) await new Promise((r) => setTimeout(r, 100));   // names come from the page's own load()
      // A link may use the name people know: windranger, where Dota's files say windrunner
      const letters = (s) => s.toLowerCase().replace(/[^a-z]/g, ''), typed = letters(hero.replace('npc_dota_hero_', ''));
      if (!data.heroes[hero]) {
        hero = Object.keys(data.heroes).find((k) => letters(heroName(k)) === typed) || (picked = false) || Object.keys(data.heroes).find((k) => D.heroByNpc[k] === state.you.hero) || '';   // your draft hero, if it is in the event
        choosing = !hero; hero = hero || 'npc_dota_hero_legion_commander';
      }
      render();
      if (!wantsFull() && !$('midwayView').hidden && (box.open || !document.querySelector('dialog[open]'))) screen();
    } catch (e) {
      if (data) console.error(e);   // the file came, but this page cannot read it: the page itself is an older copy
      $('midwayBody').innerHTML = data ? '<p>Itemancer was just updated. Refresh the page to see the event builds. <button class="chip" id="midwayReload">Refresh</button></p>' : '<p>Could not load the event builds. Check your connection, then open this tab again.</p>';
      data = null;
    }
    loading = false;
  }
  document.addEventListener('click', (ev) => {
    if (ev.target.id === 'midwayReload') return location.reload();
    const b = ev.target.closest('[data-midway]');
    if (!b) return;
    hero = b.dataset.midway; picked = true; nth = 0; choosing = false; render();
    if (box.contains(b)) return screen();
    document.querySelector(`[data-midway="${hero}"]`).focus({ preventScroll: true });
  });
  window.openMidway = open;
  window.midwayHero = () => heroName(hero).replace('npc_dota_hero_', '').toLowerCase().replace(/[^a-z]+/g, '_');
  window.midwayLink = () => '#midway' + (picked && midwayHero() ? '=' + midwayHero() : '');   // the address of this tab
  // A shared link: #midway=kunkka. Only the hero is read here; review.js opens the tab, right after this.
  const pick = () => { const h = (location.hash.match(/^#midway=([a-z_-]+)/i) || [])[1]; if (h) { hero = 'npc_dota_hero_' + h.toLowerCase(); picked = true; } };
  pick(); addEventListener('hashchange', pick);
})();
