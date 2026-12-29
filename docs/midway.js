// Midway of Madness tab: five winning builds per hero (level 5 and above) and how to build the event's unique items.
// Data: midway.json, made by tools/midway_builds.py. Uses helpers from index.html, shared.js and tip.js: $, esc, D, CDN, itemName, tipAttr.
(() => {
  let data = null, hero = '', loading = false;
  const NEW = { dc_quickening_charm: 'Quickening Charm', dc_fairy_trinket: "Fairy's Trinket", dc_keen_optic: 'Keen Optic', dc_enchanted_quiver: 'Enchanted Quiver', dc_boots_of_bearing: 'Boots of Bearing', pelt_of_the_old_wolf: 'Pelt of the Old Wolf' };
  const nameOf = (k) => data.antiques[k]?.name || NEW[k] || itemName(k);
  const heroName = (h) => (h === 'npc_dota_hero_bex' ? 'Bex & Bogg' : D.heroByNpc[h] || h);
  // Valve's pictures. Most event items were neutral items before, some under another name; two are only in the game files
  const OLD = { dc_arcanists_armor: 'force_field', dc_khanda: 'angels_demise', dc_fairy_trinket: 'mysterious_hat', necronomicon_4: 'demonicon' }, OWN = { dc_devils_will: 'devils_will', dc_vermillion_robe: 'vermillion_robe' };
  const pic = (k) => `<img src="${OWN[k] ? `midway/${OWN[k]}` : `${CDN}/apps/dota2/images/dota_react/items/${OLD[k] || k.replace('dc_', '')}`}.png" alt="" loading="lazy">`;
  const gold = (n) => n.toLocaleString('en-US');

  const build = (b, i) => {
    const more = Math.round(b.gain * 100);
    return `<li class="mwb"><div class="mwh"><b>Build ${i + 1}</b><span class="${more ? 'up' : 'muted'}">${more ? `Wins ${more}% more` : 'About the usual wins'}</span></div>
      <div class="mwi">${b.items.map(([k, room, core]) => `<div class="mwit${core ? ' core' : ''}" ${tipAttr({ t: nameOf(k), r: [['Winners get it', `room ${room}`], data.antiques[k] && ['Price', `${gold(data.antiques[k].gold)} gold`]], n: data.antiques[k]?.text || '' })}>${pic(k)}<div class="nm">${esc(nameOf(k))}</div><div class="mn">room ${room}</div></div>`).join('')}</div></li>`;
  };
  const recipe = (k) => {
    const a = data.antiques[k];
    return `<li class="mwr"><div class="mwrn">${pic(k)}<div><b>${esc(a.name)}</b> <span class="muted">${gold(a.gold)} gold</span><p>${esc(a.text)}.</p></div></div>
      <div class="mwp">${a.parts.map((p) => `<span class="mwpt">${pic(p)}<span>${esc(nameOf(p))}</span></span>`).join('<i>+</i>')}${a.recipe ? `<i>+</i><span class="mwpt"><img src="${CDN}/apps/dota2/images/dota_react/items/recipe.png" alt="" loading="lazy"><span>Recipe ${gold(a.recipe)}</span></span>` : ''}</div>${a.note ? `<p class="muted mwn">Parts you can use: ${esc(a.note)}.</p>` : ''}</li>`;
  };

  function render() {
    const name = heroName(hero), h = data.heroes[hero], used = [...new Set(h.builds.flatMap((b) => b.items.map(([k]) => k)))];
    const can = Object.keys(data.antiques).filter((k) => !data.antiques[k].heroes.length || data.antiques[k].heroes.includes(name));
    // the parts of a shown item can be unique items too (Vambrace), so they are listed with it
    const need = can.filter((k) => used.includes(k) || used.some((u) => data.antiques[u]?.parts.includes(k))), rest = can.filter((k) => !need.includes(k));
    const all = Object.keys(data.heroes).sort((a, b) => heroName(a).localeCompare(heroName(b)));
    $('midwayHeroes').innerHTML = all.map((k) => `<button data-midway="${k}" aria-pressed="${k === hero}" title="${esc(heroName(k))}" aria-label="${esc(heroName(k))}"><img src="${CDN}${D.heroImg[D.heroByNpc[k]] || ''}" alt="" loading="lazy"></button>`).join('');
    $('midwayRuns').textContent = `From ${gold(data.runs)} runs that reached the final boss (data of ${new Date(data.date + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}).`;
    $('midwayBody').innerHTML = `<div class="lead"><img src="${CDN}${D.heroImg[D.heroByNpc[hero]] || ''}" alt=""><div><h2>${esc(name)}</h2><div class="facts"><p><span>Beats the final boss in this data</span> <b>${Math.round(h.boss * 100)}%</b></p><p><span>Runs that got there</span> <b>${gold(h.runs)}</b></p></div></div></div>
      <section class="card"><h2>Best ${h.builds.length} builds</h2><p class="muted">Items in the order winners get them. <span class="mwkey">Gold line</span> = the three items that make this build. The other three are what winners add.</p><ol class="mwl">${h.builds.map(build).join('')}</ol></section>
      <section class="card"><h2>How to build the unique items</h2>${need.length ? `<ul class="mwrs">${need.map(recipe).join('')}</ul>` : '<p class="muted">These builds use normal items only.</p>'}
      ${rest.length ? `<details><summary>${rest.length} more unique items ${esc(name)} can build</summary><ul class="mwrs">${rest.map(recipe).join('')}</ul></details>` : ''}</section>`;
  }
  async function open() {
    if (loading) return;
    loading = true;
    try {
      if (!data) data = await (await fetch('midway.json')).json();
      while (!D.heroByNpc || !D.itemByKey) await new Promise((r) => setTimeout(r, 100));   // names come from the page's own load()
      if (!data.heroes[hero]) hero = Object.keys(data.heroes).find((k) => D.heroByNpc[k] === state.you.hero) || 'npc_dota_hero_legion_commander';   // your draft hero, if it is in the event
      render();
    } catch { $('midwayBody').innerHTML = '<p>Could not load the event builds. Check your connection, then open this tab again.</p>'; }
    loading = false;
  }
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-midway]');
    if (!b) return;
    hero = b.dataset.midway; render();
    document.querySelector(`[data-midway="${hero}"]`).focus({ preventScroll: true });
  });
  window.openMidway = open;
  window.midwayHero = () => hero.replace('npc_dota_hero_', '');
  // A shared link: #midway=kunkka
  const deep = (location.hash.match(/^#midway=([a-z_]+)/) || [])[1];
  if (deep) { hero = 'npc_dota_hero_' + deep; addEventListener('DOMContentLoaded', () => showView('midway')); }
})();
