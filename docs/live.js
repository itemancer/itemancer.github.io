// Live tab: pairs with the PC helper by code (or makes a GSI config file so Dota sends to the
// relay itself) and polls the relay every 15 s during a game for the latest game state. The Live tab shows only
// the game status; the next item for the whole game and spoken tips show on Draft builds (#liveCard).
// Logic is in live-core.js (tested).
// Uses from the page: $, esc, D, rowsOf, itemImg, heroImg, mmss, reviewTables, state,
// writeHash, refresh, showView, loadHeroData, reviewMatchFor.
(() => {
  const RELAY = 'https://dota2-live-relay.dota2-live.workers.dev';
  const lv = { code: null, timer: null, last: null, pos: {}, loadedHero: '', speak: false, prevAdvice: null, said: new Set(), saidIn: null, wake: null };
  try {
    lv.code = localStorage.getItem('liveCode'); lv.pos = JSON.parse(localStorage.getItem('livePos') || '{}');
    lv.speak = localStorage.getItem('liveSpeak') === '1';
  } catch (e) { /* storage off */ }

  const msg = (t) => { $('lvMsg').textContent = t; };
  const save = () => { try { localStorage.setItem('liveCode', lv.code || ''); localStorage.setItem('livePos', JSON.stringify(lv.pos)); } catch (e) { /* storage off */ } };

  function connect(code) {
    code = String(code || '').toUpperCase().replace(/[^A-Z2-9]/g, '');
    if (code.length !== 8) return msg('A code has 8 letters and numbers: from step 1 (or the PC helper).');
    lv.code = code; save();
    $('lvCode').value = code;
    showQr(code);
    poll();
  }

  // QR for the phone: opens this site on the Live tab with the code filled in.
  // The library loads only when a code exists. Not shown inside the phone app itself.
  let qrLib = null;
  function showQr(code) {
    if (/[?&]src=app/.test(location.search)) return;
    qrLib = qrLib || new Promise((ok, fail) => document.head.appendChild(Object.assign(document.createElement('script'),
      { src: 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js', onload: ok, onerror: fail })));
    qrLib.then(() => {
      $('lvQr').innerHTML = '';
      new QRCode($('lvQr'), { text: `${location.origin}/?src=app#live=${code}`, width: 160, height: 160 });
      $('lvQrBox').hidden = false;
    }).catch(() => { qrLib = null; });
  }
  $('lvForm').addEventListener('submit', (ev) => { ev.preventDefault(); connect($('lvCode').value); });

  // No helper: make a pairing here and download a GSI config file that points Dota at the relay
  $('lvCfgBtn').addEventListener('click', async () => {
    const r = await fetch(`${RELAY}/pair`, { method: 'POST' }).catch(() => null);
    if (!r || !r.ok) return msg('Could not make a pairing code right now. Try again in a minute.');
    const { code, key } = await r.json();
    const url = URL.createObjectURL(new Blob([gsiConfigText(RELAY, code, key)], { type: 'text/plain' }));
    Object.assign(document.createElement('a'), { href: url, download: 'gamestate_integration_itemancer.cfg' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    $('lvCfgCode').textContent = code;
    $('lvCfgCodeLine').hidden = false;
    connect(code);
  });

  // Spoken tips (the browser's own voice). Turning it on is a tap, which phones need before they speak.
  const say = (text) => { if (window.speechSynthesis) speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(LANG.t(text)), { rate: 1, lang: LANG.code === 'en' ? '' : LANG.code })); };
  $('lvSpeak').checked = lv.speak;
  $('lvSpeak').addEventListener('change', () => {
    lv.speak = $('lvSpeak').checked;
    try { localStorage.setItem('liveSpeak', lv.speak ? '1' : '0'); } catch (e) { /* storage off */ }
    if (!window.speechSynthesis) { msg('This browser cannot speak; spoken tips are off.'); $('lvSpeak').checked = lv.speak = false; return; }
    if (lv.speak) say('Spoken tips on.'); else { speechSynthesis.cancel(); keepAwake(false); }
  });
  // Keep the screen on while tips are on and a game is running (not every browser allows it)
  async function keepAwake(on) {
    try {
      if (on && !lv.wake && navigator.wakeLock) { lv.wake = await navigator.wakeLock.request('screen'); lv.wake.addEventListener('release', () => { lv.wake = null; }); }
      if (!on && lv.wake) { await lv.wake.release(); lv.wake = null; }
    } catch (e) { /* not allowed now */ }
  }
  function speakTips(s, a) {
    if (!sameGame(lv.saidIn, s)) { lv.said = new Set(); lv.prevAdvice = null; }
    lv.saidIn = s;
    if (lv.speak && $('midwayView').hidden) { for (const line of spokenTips(lv.prevAdvice, a, lv.said)) say(line); }
    else spokenTips(lv.prevAdvice, a, lv.said);   // still mark them said, so turning tips on mid-game does not read out old news. The event has other items: on its page the tips are silent
    lv.prevAdvice = a;
    keepAwake((lv.speak || $('game').open) && (s.phase === 'playing' || s.phase === 'pregame'));
  }

  const FAST_MS = 15 * 1000, SLOW_MS = 2 * 60 * 1000;
  // Poll while connected, on any tab (next items show on Draft builds). A hidden page stops, except when it is reading
  // spoken tips in a running game: with one screen Dota covers the page, and that counts as hidden.
  const inGame = (d) => !!(d && d.state) && !isStale(d) && ['picking', 'strategy', 'loading', 'pregame', 'playing'].includes(d.state.phase);
  const listening = () => !!lv.code && (!document.hidden || (lv.speak && inGame(lv.last)));
  // The time runs in a worker: browsers slow down the timers of a hidden page to one a minute
  function schedule(ms) {
    if (!ms || !listening()) return void lv.timer?.postMessage(0);
    if (!lv.timer) {      // made only when it is needed: Safari reports an error for one that starts while the page closes
      try { lv.timer = new Worker(URL.createObjectURL(new Blob(['let t; onmessage = (e) => { clearTimeout(t); if (e.data) t = setTimeout(postMessage, e.data, 0); };']))); }
      catch (e) { let t; lv.timer = { postMessage: (n) => { clearTimeout(t); if (n) t = setTimeout(() => lv.timer.onmessage(), n); } }; }
      lv.timer.onmessage = () => { if (listening()) poll(); };
    }
    lv.timer.postMessage(ms);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && lv.code) poll(); else if (!listening()) schedule(0); });

  // The daily limit line, on the Live tab and on the live card (empty = hidden)
  function showLimit(text) { for (const id of ['lvLimit', 'lcLimit']) { $(id).textContent = text; $(id).hidden = !text; } }
  function full() { msg(''); showLimit(limitText(lv.low, true)); schedule(15 * 60 * 1000); }

  async function poll() {
    if (!lv.code) return;
    const r = await fetch(`${RELAY}/state/${lv.code}`, { cache: 'no-store' }).catch(() => null);
    if (!r) {
      // Once the daily limit is used up, Cloudflare answers with a page this site may not read, which looks
      // like no connection. A plain "is anyone there" request tells the two apart.
      const there = navigator.onLine !== false && await fetch(RELAY + '/', { mode: 'no-cors', cache: 'no-store' }).then(() => true, () => false);
      if (!there) { msg('Cannot reach the Live service. Check your connection.'); return schedule(SLOW_MS); }
      if (lv.low && lv.low.reset > Date.now()) return full();
      msg(`The Live service is not answering. If its daily limit is used up, it is back at ${new Date((Math.floor(Date.now() / 86400000) + 1) * 86400000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Trying again by itself.`); return schedule(SLOW_MS);
    }
    if (r.status === 429) { lv.low = { hours: 0, reset: (await r.json().catch(() => ({}))).reset || 0 }; return full(); }
    if (r.status === 404) { msg('This code is unknown or expired (unused for 30 days). Get a new config file in step 1, or use the code the PC helper shows now.'); return; }
    if (!r.ok) { msg('The Live service has a problem. Trying again by itself.'); return schedule(SLOW_MS); }
    const data = await r.json();
    lv.last = data; lv.low = data.low || null;
    // Items "bought" later than now are from the bot game before this one (older helpers keep them)
    for (const [k, t] of Object.entries(data.state?.bought || {})) if (t > (data.state.clock || 0) + 60) delete data.state.bought[k];
    showLimit(limitText(lv.low, false));
    const age = data.state ? Date.now() - data.t : null;
    msg(!data.state ? 'Connected. Waiting for a game: start Dota (with the helper running, or with the config file in place).'
      : isStale(data) ? `Connected. Waiting for your next game (last update ${ago(age)} ago).`
      : `Connected · updated ${Math.max(0, Math.round(age / 1000))} s ago`);
    await render();
    // Every 15 s while a game is running, every 2 min otherwise (waiting for a game, or the last one is over)
    const live = inGame(data);
    if (live) window.countOnce?.('live-connected');
    // Won or lost: only that word, once per match. Dota says which team won; bot games have no match number and do not count
    const s = data.state;
    if (s?.phase === 'postgame' && !isStale(data) && s.match_id && s.team && s.win_team) window.countOnce?.(s.win_team === s.team ? 'live-won' : 'live-lost', 'match ' + s.match_id);
    schedule(live ? FAST_MS : SLOW_MS);
  }

  const PHASE = { picking: 'Picking heroes', strategy: 'Strategy time', loading: 'Loading', pregame: 'Before the horn', playing: 'In game', postgame: 'Game over', none: 'Not in a game' };

  // The game is live if the relay heard from Dota in the last 2 hours.
  // Dota sends at least once a minute during a game. No update for 5 minutes means the game ended
  // without a "game over" (left, or Dota closed) or a long pause: treat it as over. Game over stays 30 min.
  const STALE_MS = 5 * 60 * 1000, POSTGAME_MS = 30 * 60 * 1000;
  function isStale(d) { const s = d && d.state; return !s || Date.now() - d.t > (s.phase === 'postgame' ? POSTGAME_MS : STALE_MS); }
  const ago = (ms) => (ms < 90 * 1000 ? Math.round(ms / 1000) + ' s' : ms < 90 * 60 * 1000 ? Math.round(ms / 60000) + ' min' : Math.round(ms / 3600000) + ' h');
  const liveState = () => { const d = lv.last, s = d && d.state; return s && s.hero && !isStale(d) ? s : null; };
  const liveHeroName = (s) => (s && D.heroByNpc && D.heroByNpc[s.hero]) || '';
  // Position for advice: the Draft builds position when you look at the same hero, else the one picked on the Live tab
  const livePos = (hero) => (state.you.hero === hero && state.you.pos ? state.you.pos : lv.pos[hero]);
  // "Update your helper / config file" when the state says it is old (live-core.js updateNotice)
  const STORE = 'https://apps.microsoft.com/detail/9NLFTQNZGB4B';
  const noticeHTML = (s) => { const n = updateNotice(s); return n ? esc(n.text) + (n.kind === 'helper' ? ` <a href="${STORE}" target="_blank" rel="noopener">Open the Store page</a>` : '') : ''; };

  // Tables for live advice, with the plan the Recommended build card shows (planFor in index.html)
  const liveTables = (hero, s) => {
    const pos = String(livePos(hero) || defaultPos(hero, D));
    const playing = s && ['strategy', 'pregame', 'playing'].includes(s.phase);
    return { ...D, ...reviewTables(rowsOf), start: startsOf(buildRowFor(hero, pos).b)[0], plan: hero ? planFor(hero, pos, state.you.hero === hero ? state.enemies.filter((e) => e.hero) : [], playing ? s : null) : null };
  };
  // The live game for the card on Draft builds: only when it shows the hero you are playing
  window.liveNow = (hero) => { const s = liveState(); return s && liveHeroName(s) === hero && ['pregame', 'playing'].includes(s.phase) ? s : null; };
  window.liveRedraw = () => renderBuildLive();
  window.liveRefresh = () => render();
  // Draft builds with the hero you are playing
  async function showLiveHero(hero) {
    if (state.you.hero !== hero) state.you = { hero, pos: lv.pos[hero] || defaultPos(hero, D) };
    writeHash(); showView('build'); await refresh();
  }

  async function render() {
    const s = lv.last && lv.last.state;
    if (!s) { $('lvGame').innerHTML = ''; $('lcGame').hidden = true; closeGame(); renderBuildLive(); if (state.you.hero) { renderPlan(); renderCounters(); renderMid(); renderTalents(); renderNeutrals(); } return; }
    const hero = liveHeroName(s);
    if (hero && hero !== lv.loadedHero) { await loadHeroData([hero]); if (H.has(hero + '|')) lv.loadedHero = hero; }
    const a = liveAdvice(s, liveTables(hero, s), livePos(hero));
    const stale = isStale(lv.last);
    if (hero && !stale) speakTips(s, a); else keepAwake(false);
    const item = (k) => { const n = D.itemByKey[k] || k; return `<div class="it"><img src="${esc(itemImg(n))}" alt="">${esc(n)}${s.bought && s.bought[k] != null ? `<br>${mmss(s.bought[k])}` : ''}</div>`; };
    // Live tab: only the game status, and the way to Draft builds (next items and spoken tips live there)
    $('lvGame').innerHTML = `<div class="card"${stale ? ' style="opacity:.6"' : ''}>
      <h2>${stale ? '<span class="muted" style="font-size:15px;font-weight:400">Last game · </span>' : ''}${hero ? `<img src="${esc(heroImg(hero))}" alt="" style="width:46px;height:26px;border-radius:5px;vertical-align:middle;margin-right:8px">${esc(hero)}` : 'Waiting for your hero'}</h2>
      ${noticeHTML(s) ? `<p class="upd" role="status">${noticeHTML(s)}</p>` : ''}
      ${stale ? `<p class="muted" style="margin:0 0 6px;font-size:15px">No update for ${ago(Date.now() - lv.last.t)}: the game ended or Dota was closed. This clears when your next game starts.</p>` : ''}
      <p style="margin:0">${esc(stale && s.phase === 'playing' ? 'Last seen in game' : PHASE[s.phase] || s.phase)}${s.phase === 'playing' || s.phase === 'postgame' ? ` · ${mmss(s.clock)}` : ''}${s.level ? ` · level ${s.level}` : ''} · ${s.kda.join('/')} · ${s.lh}/${s.dn} last hits · ${s.gpm} GPM</p>
      <div class="lvitems">${(s.items || []).filter(Boolean).map(item).join('')}${(s.backpack || []).filter(Boolean).map(item).join('')}</div>
      ${s.neutral || s.enchant ? `<p class="muted" style="margin:4px 0 0;font-size:15px">Neutral: ${esc(D.itemByKey[s.neutral] || s.neutral || 'none')}${s.enchant ? ' · enchantment: ' + esc(D.itemByKey[s.enchant] || s.enchant) : ' · enchantment: not reported by Dota'}</p>` : ''}
      ${hero && !stale && s.phase !== 'postgame' ? `<p style="margin:12px 0 0"><button class="chip" id="lvDraft" aria-pressed="true">Open ${esc(hero)} in Draft builds</button> <span class="muted" style="font-size:15px">next items and spoken tips are there</span></p>` : ''}
      </div>
      ${s.phase !== 'postgame' ? '' : gameOver(s).review ? `<div class="card"><h2>Game over</h2><p class="muted" style="font-size:15px">OpenDota was asked to parse this match; full timings usually appear in 5–10 minutes.</p>
        <button class="chip" data-livereview aria-pressed="true">Review match ${esc(s.match_id)}</button></div>` : `<div class="card"><p style="margin:0">${esc(gameOver(s).text)}</p></div>`}`;
    renderBuildLive(a);
    if (state.you.hero === hero) { renderPlan(); renderCounters(); renderMid(); renderTalents(); renderNeutrals(); }   // the cards follow your gold, items and the clock
    // The Game screen (game.js), on top of Draft builds
    const running = !!hero && !stale && ['pregame', 'playing'].includes(s.phase);
    $('lcGame').hidden = !running;
    if (!running) return closeGame();
    if (!gameWanted(s)) return;
    if (state.you.hero !== hero || $('buildView').hidden) await showLiveHero(hero);
    const T = liveTables(hero, s);
    drawGame(s, liveAdvice(s, T, livePos(hero)), T.plan, lv.last.t);
    keepAwake(true);
  }

  // Draft builds: the live card (next item for the whole game, items done, spoken tips)
  function renderBuildLive(a) {
    const s = liveState(), hero = liveHeroName(s);
    $('liveCard').hidden = !(s && hero);
    if (!s || !hero) return;
    if (!a) a = liveAdvice(s, liveTables(hero, s), livePos(hero));
    $('lcTitle').innerHTML = `Live game · <img src="${esc(heroImg(hero))}" alt="" style="width:36px;height:20px;border-radius:4px;vertical-align:middle;margin:0 4px">${esc(hero)} · pos ${esc(a.pos)}`;
    $('lcLine').textContent = `${PHASE[s.phase] || s.phase}${s.phase === 'playing' || s.phase === 'postgame' ? ' · ' + mmss(s.clock) : ''} · updated ${Math.max(0, Math.round((Date.now() - lv.last.t) / 1000))} s ago`;
    $('lcNext').textContent = s.phase === 'postgame' ? gameOver(s).text : nextItemText(a);
    $('lcReview').hidden = !(s.phase === 'postgame' && gameOver(s).review);
    { const t = s.phase === 'postgame' ? '' : thenText(a); $('lcThen').hidden = !t; $('lcThen').innerHTML = t ? `<b>Then:</b> ${esc(t)}` : ''; }
    { const n = noticeHTML(s); $('lcUpd').hidden = !n; $('lcUpd').innerHTML = n; }
    const t = a.talent, nt = a.neutral, extra = [];
    if (t) extra.push(`<b>Level ${t.tier} talent:</b> take ${esc(t.talent)}`);
    // Talent and neutral lines stay up until something is taken on that level or tier
    if (nt && !nt.picked && (nt.artifact || nt.enchant)) extra.push(`<b>Tier ${nt.tier} neutral, when you craft:</b> ${[nt.artifact && esc(nt.artifact) + (nt.second ? ', then ' + esc(nt.second) : ''), nt.enchant && 'enchant ' + esc(nt.enchant)].filter(Boolean).join(' + ')}` +
      (nt.have ? ` <span class="muted">· you have ${esc(nt.have)}${nt.haveEnch ? ' + ' + esc(nt.haveEnch) : ''}${nt.rank === 1 ? ' (best)' : ''}</span>` : ''));
    $('lcExtra').innerHTML = extra.map((x) => `<div class="rvpoint" style="border:0;padding:3px 0">${x}</div>`).join('');
    const same = state.you.hero === hero;
    if (same && state.you.pos && lv.pos[hero] !== state.you.pos) { lv.pos[hero] = state.you.pos; save(); }
    $('lcSwitch').hidden = same;
    $('lcSwitch').innerHTML = same ? '' : `<button class="chip" id="lcShow" aria-pressed="true">Show the ${esc(hero)} build</button> <span class="muted" style="font-size:15px">you are looking at ${esc(state.you.hero || 'no hero')}</span>`;
  }
  // Re-draw the live card when the Draft builds page re-draws (hero or position changed)
  if (typeof renderAll === 'function') { const base = renderAll; renderAll = function () { base(); try { renderBuildLive(); } catch (e) { /* data not ready */ } }; }

  document.addEventListener('click', async (ev) => {
    const s = lv.last && lv.last.state, hero = s && D.heroByNpc[s.hero];
    if ((ev.target.id === 'lvDraft' || ev.target.id === 'lcShow') && hero) await showLiveHero(hero);
    if (ev.target.closest('[data-livereview]') && s) reviewMatchFor(s.match_id, hero);
    if (ev.target.closest('[data-view="live"]')) { if (lv.code) $('lvCode').value = lv.code; }
  });

  // For the photo reader: your hero from the helper, if it reported a game in the last 2 hours.
  window.liveHero = () => {
    const d = lv.last, s = d && d.state;
    return s && s.hero && Date.now() - d.t < 2 * 3600 * 1000 ? D.heroByNpc[s.hero] || null : null;
  };

  // Deep link from the helper's QR code: #live=<code>
  const deep = (location.hash.match(/^#live=([A-Za-z2-9]{8})/) || [])[1];
  if (deep) {
    showView('live');
    const wait = () => (D.heroByNpc ? connect(deep) : setTimeout(wait, 200));
    wait();
  } else if (lv.code) {
    $('lvCode').value = lv.code; showQr(lv.code);
    const wait = () => (D.heroByNpc ? poll() : setTimeout(wait, 300));   // keep the Draft builds live card fed from the start
    wait();
  }
})();
