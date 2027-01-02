// The Game screen: the few things you need during a game, readable at a glance and without scrolling, on a monitor and
// on a phone. It opens by itself when your game starts. "Full page" closes it for the rest of that game.
// It works nothing out: live.js gives it the advice, and the timeline and counters are read from the page behind it,
// so both always say the same.
(() => {
  const box = $('game'), gs = { of: null, full: false, asked: false, used: 0, heard: 0 };
  try { gs.of = JSON.parse(sessionStorage.getItem('gameFull')); gs.full = !!gs.of; } catch (e) { /* storage off */ }
  const keep = () => { try { if (gs.full) sessionStorage.setItem('gameFull', JSON.stringify(gs.of)); else sessionStorage.removeItem('gameFull'); } catch (e) { /* storage off */ } };
  for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { gs.used = Date.now(); }, true);

  // Should it be on for this update of a running game? Not over an open window, a match review or the event page, and
  // not while somebody is filling in the draft: then it waits for 15 quiet seconds.
  window.gameWanted = (s) => {
    if (!sameGame(gs.of, s)) gs.full = false;
    gs.of = { match_id: s.match_id, hero: s.hero, clock: s.clock }; keep();
    return box.open || gs.asked || (!gs.full && !document.querySelector('dialog[open]') && (!$('buildView').hidden || !$('liveView').hidden) && Date.now() - gs.used > 15000);
  };
  window.closeGame = () => { if (box.open) box.close(); };
  const fullPage = () => { gs.full = true; keep(); };
  $('gsFull').addEventListener('click', () => { fullPage(); box.close(); });
  box.addEventListener('cancel', fullPage);                     // Escape, or Back on a phone
  $('lcGame').addEventListener('click', () => { gs.full = false; gs.asked = true; keep(); window.liveRefresh(); });
  $('gsSpeak').addEventListener('click', () => { $('lvSpeak').click(); speaking(); });
  const speaking = () => { const on = $('lvSpeak').checked; $('gsSpeak').setAttribute('aria-pressed', on); $('gsSpeak').textContent = `Spoken tips ${on ? 'on' : 'off'}`; };

  // Long names and other languages: first the name of the item, then everything, a little smaller until it fits.
  // The event screen (midway.js) uses it too
  window.fitFull = (box) => {
    const shrink = (name, min, fits) => { for (let k = 1; k > min; k -= 0.03) { box.style.setProperty(name, k); if (fits()) break; } }, h = box.querySelector('h1'); box.style.setProperty('--k', 1);
    shrink('--h', 0.5, () => !h || h.scrollWidth <= h.clientWidth); shrink('--k', 0.7, () => box.scrollHeight <= box.clientHeight);
  };
  const refit = () => document.querySelectorAll('.full[open]').forEach(fitFull);
  addEventListener('resize', refit);
  document.fonts?.addEventListener('loadingdone', refit);   // also the letters of a language that were needed only now
  setInterval(() => { const m = Math.floor((Date.now() - gs.heard) / 60000); $('gsOld').hidden = m < 2; $('gsOld').textContent = `No update for ${m} min`; }, 5000);

  const pic = (name) => { const i = itemImg(name); return i ? `<img src="${esc(i)}" alt="">` : '<i class="ph"></i>'; };
  const when = (x) => (x.now ? 'now' : `${Math.round(x.min)} min`);

  function next(s, a, plan) {
    if (a.start) return `<div><h2>Start with</h2><div class="gs-start">${a.start.map((x) => { const [, n, c] = x.match(/^(.*?)(?: x(\d+))?$/); return `<div>${pic(n)}<b>${esc(n)}</b>${c ? ` <b>×${c}</b>` : ''}</div>`; }).join('')}</div></div>`;
    const n = a.next;
    if (!n) return `<p>${esc(nextItemText(a))}</p>`;
    const step = plan.steps[0], lines = [];
    if (a.room) lines.push([a.room.item, `Slots are full: sell ${a.room.item}`]);
    if (n.via) lines.push([n.via.item, `Buy ${n.via.item} first, ${n.via.min <= a.clock / 60 + 0.5 ? 'now' : `${Math.round(n.via.min)} min`}`]);
    if (n.or) lines.push([n.or.item, `Or ${n.or.item} against ${n.or.vs}`]);
    const part = D.plan.parts(step.item).filter((k) => plan.live.own.includes(k)).sort((x, y) => D.plan.cost(y) - D.plan.cost(x))[0];
    if (part && !lines.length) lines.push([itemName(part), `${itemName(part)} is done`]);
    const togo = Math.max(0, Math.round(step.need - (s.gold || 0)));
    return `${pic(n.item)}<div><div class="k">Next</div><h1>${esc(n.item)}</h1><div class="t"><span>${n.now ? 'Buy now' : when(n)}</span> ${togo && !n.now ? `<span class="s">${togo.toLocaleString()} gold to go</span>` : ''}</div>${lines.slice(0, 2).map(([i, t]) => `<div class="part">${pic(i)}<span>${esc(t)}</span></div>`).join('')}</div>`;
  }
  function side(s, a, careful) {
    const t = talentTip({ ...s, level: 30 }, D, a.hero, a.pos);   // level 30: the next one that is not taken, however far away
    return (a.then ? `<div class="row">${pic(a.then.item)}<div><div class="k">Then, ${when(a.then)}</div><div class="v">${esc(a.then.item)}</div></div></div>` : '')
      + (t ? `<div class="row"><span class="tal">${t.tier}</span><div><div class="k">${(s.level || 0) >= t.tier ? 'Talent, take it now' : `Talent at level ${t.tier}`}</div><div class="v">${esc(t.talent)}</div></div></div>` : '')
      + (careful ? `<div class="care">${careful.name ? `<b>${esc(careful.name)}</b> ` : ''}<span>${esc(careful.text)}</span></div>` : '');
  }
  function neutral(s, a) {
    const tier = openTier(s.clock), rows = neutralFor(D.neutral, a.hero, a.pos).filter((r) => +r.tier === tier).sort(neutralOrder);
    const col = (label, list, have) => {   // have: what you hold of this tier, so nothing is left to choose
      const [best, ...others] = have ? [have] : list.slice(0, 3).map((r) => r.item);
      return best ? `<div><div class="k">${label}</div><div class="b">${pic(best)}${have ? '<b>✓</b>' : ''}<b>${esc(best)}</b></div>${others.length ? `<div class="k el">Not offered? Then:</div>${others.map((x) => `<div class="a">${pic(x)}<span>${esc(x)}</span></div>`).join('')}` : ''}</div>` : '';
    };
    const mine = a.neutral?.picked, cols = col('Artifact', rows.filter((r) => r.kind !== 'enchantment'), mine && a.neutral.have) + col('Enchantment', rows.filter((r) => r.kind === 'enchantment'), mine && a.neutral.haveEnch);
    return cols && `<h2>Neutral item, tier ${tier}</h2><div class="neu">${cols}</div>`;
  }
  function good(rows, own) {
    const foes = state.enemies.filter((e) => e.hero), list = rows.filter((r) => !own.includes(r.name)).slice(0, 4);
    return `<h2><span>Good against them</span>${foes.map((e) => `<img src="${esc(heroImg(e.hero))}" alt="${esc(e.hero)}">`).join('')}</h2>` + (!foes.length ? '<p>Add the enemy heroes on the full page to see it.</p>'
      : `<div class="list">${list.map((r) => `<div class="c">${pic(r.name)}<div><b>${esc(r.name)}</b><span>${esc(r.text)}</span></div></div>`).join('') || '<p>No item stands out against this draft.</p>'}</div>`);
  }
  // The clock of the Recommended build in small: bought items and the plan, pushed apart just enough to see each one
  function line() {
    const c = document.querySelector('.clk.live'); if (!c) return '';
    const end = +c.dataset.end, w = 4.3, t = [...c.querySelectorAll('.pt')].map((e) => ({ n: e.dataset.item, m: Math.max(0, +e.dataset.min), cls: e.classList.contains('lv-done') ? ' d' : e.classList.contains('lv-next') ? ' x' : '' })), x = t.map((i) => (100 * i.m) / end);
    for (let i = 0; i < x.length; i++) x[i] = Math.max(x[i], w / 2, i ? x[i - 1] + w : 0);
    for (let i = x.length - 1, hi = 100 + w / 2; i >= 0; i--) { x[i] = Math.min(x[i], hi - w); hi = x[i]; }
    return `<div class="bar">${Array.from({ length: end / 5 }, (_, i) => `<i>${i * 5}</i>`).join('')}</div><i class="now" style="left:${c.querySelector('.axis .now').style.left}"></i>${t.map((i, k) => `<span class="p${i.cls}" style="left:${x[k].toFixed(2)}%">${pic(i.n)}</span>`).join('')}`;
  }

  // s: the state from Dota, a: liveAdvice, plan: planFor, heard: when Dota last sent something
  window.drawGame = (s, a, plan, heard) => {
    gs.heard = heard; gs.asked = false;
    const own = [...(s.items || []), ...(s.backpack || [])].filter(Boolean).map(itemName), { rows, careful } = countersNow;
    const off = plan ? Math.round(100 * (plan.worth / Math.max(1, D.plan.gold(plan.h, plan.live.t)) - 1)) : 0, pace = plan && plan.live.t >= 8 && Math.abs(off) >= 5 ? `${Math.abs(off)}% ${off > 0 ? 'more' : 'less'} gold` : '';
    $('gsHero').src = heroImg(a.hero); $('gsName').textContent = a.hero; $('gsPos').textContent = `pos ${a.pos}`; $('gsClock').textContent = mmss(s.clock || 0);
    $('gsPace').innerHTML = pace && `<span class="w">${pace} than usual</span><span class="n">${pace}</span>`; $('gsPace').classList.toggle('up', off > 0);
    speaking();
    for (const [id, html] of [['gsNext', next(s, a, plan)], ['gsSide', side(s, a, careful[0])], ['gsNeutral', neutral(s, a)], ['gsGood', good(rows, own)], ['gsLine', line()]]) $(id).innerHTML = html;
    if (!box.open) { box.showModal(); box.focus(); }
    requestAnimationFrame(refit);   // after the texts are translated
  };
})();
