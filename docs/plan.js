// The Recommended build: what to buy next, given what you own, your gold and the enemy draft.
// Pure functions (no page, no network) so tests can run them in Node.
// h = numbers of one hero and position from the hero file ("plan", extractor/plan.py):
//   voc [[item, share of winners, usual minute]], coh, gold [net worth per minute], start [[item, minute]],
//   st [[item, share]] (build styles), via, n (winners it was learned from).
// enemies = [{ hero, shift: { item: log-odds } }]. Items are keys (bfury), as in dotaconstants.

// Fitted on 34,000 purchases of winners (Dec 2026): what makes an item the next one bought
const PLAN_W = { share: 0.69, fits: 0.82, draft: 0.73, early: -0.67, late: -0.9, cost: -1.42, goldCost: 0.34, goldEarly: 1.09, upgrade: 3.96 };
const STYLE_DRAFT = 0.75;                       // how far the draft moves the style shares
const AIM = 2, KEEP = 0.5;                                 // push for the item of the chosen style until you own it;
                                                // smaller push for the item already named as next, so it does not flip back and forth
const BASIC_BOOTS = new Set(['boots', 'power_treads', 'phase_boots', 'arcane_boots', 'tranquil_boots']);
// Boots of Speed and the first part of the finished boots, by the minute of the finished boots (a share of it). STRATZ counts
// only finished items; these shares are from 920 players of normal games (OpenDota, Dec 2026). The boots minute was off by 1.1 (median)
const EARLY = { power_treads: [0.56, 'gloves', 0.82], phase_boots: [0.5, 'chainmail', 0.84], arcane_boots: [0.52, 'ring_of_basilius', 0.75], tranquil_boots: [0.73, 'wind_lace', 0.82] };
const FIRST_BOOTS_BY = 7;                      // who finishes them late still buys Boots of Speed early
// Bought and used up, or kept outside the six slots
const OUTSIDE = new Set(['ultimate_scepter_2', 'aghanims_shard', 'moon_shard']);
const OPEN_MIN = 8, LAST_MIN = 70;              // big items start after the lane's small items and boots
const PRE_END = 45, PRE_ITEMS = 6, LIVE_AHEAD = 25, LIVE_ITEMS = 4;

// Chance that a player owns an item by minute t: from how many buy it, its usual minute, and the heroes they
// face. Fitted on 5,000 games (Dec 2026); on other games "90%" was right 90% of the time, "57%" 58%.
const LIKELY_W = [-0.348, 0.862, 3.653, 0.574, 0.469, 0.818], LIKELY_MIN = 0.5, LIKELY_FROM = 8, LIKELY_EACH = 3;

// Win-rate gain of an average big item by the minute it is bought (all heroes, Dec 2026). Late items look good
// only because the winning side lives to buy them, so an item is compared with others of its own minute.
const GAIN_BY_MINUTE = [[13.5, 0.009], [16.5, 0.012], [19.5, 0.022], [22.5, 0.039], [25.5, 0.05], [28.5, 0.063], [31.5, 0.089], [34.5, 0.125], [37.5, 0.161], [40.5, 0.17], [46.5, 0.163]];
const MID = [15, 30], LATE = [30, 60], MID_PICK = 0.1;   // mid and late game, and the share of players who should buy it
function usualGain(minute) {
  const g = GAIN_BY_MINUTE, i = minute >= g.at(-1)[0] ? g.length - 1 : Math.max(1, g.findIndex(([m]) => m >= minute));
  const [a, x] = g[i - 1], [b, y] = g[i];
  return x + (y - x) * Math.max(0, Math.min(1, (minute - a) / (b - a)));
}

function planner(items) {
  const cost = (k) => (items[k] && +items[k].cost) || 0;
  const parts = (k) => ((items[k] && items[k].components) || []).filter((c) => items[c]);
  const memo = {};
  const deep = (k) => memo[k] || (memo[k] = new Set(parts(k).flatMap((c) => [c, ...deep(c)])));   // every part, at any depth
  const upBoots = (k) => !BASIC_BOOTS.has(k) && [...deep(k)].some((c) => BASIC_BOOTS.has(c));   // boots built from boots: Travel Boots, Guardian Greaves...
  const big = (k) => !BASIC_BOOTS.has(k) && !k.startsWith('recipe') && (cost(k) >= 2000 || (cost(k) >= 1600 && parts(k).length > 0));   // as in extractor/plan.py
  const loose = (k) => !!items[k] && items[k].qual === 'secret_shop';   // a part to buy on the way (Hyperstone), never a goal
  const value = (own) => own.reduce((s, k) => s + cost(k), 0);

  // Gold still needed for item k, and what you own after it: parts you hold are used up
  function buy(own, k) {
    const left = [...own];
    const use = (x) => parts(x).reduce((s, c) => {
      const i = left.indexOf(c);
      if (i < 0) return s + use(c);
      left.splice(i, 1); return s + cost(c);
    }, 0);
    const need = Math.max(0, cost(k) - use(k));
    return { need, own: [...(upBoots(k) ? left.filter((x) => !BASIC_BOOTS.has(x)) : left), k] };
  }
  // Usual net worth at a minute (parts of a minute too)
  const gold = (h, t) => {
    const a = Math.max(0, Math.min(LAST_MIN, Math.floor(t))), b = Math.min(LAST_MIN, a + 1);
    return h.gold[a] + (h.gold[b] - h.gold[a]) * Math.max(0, Math.min(1, t - a));
  };
  const shiftOf = (e, k) => (e.shift && e.shift[k]) || 0;
  const pull = (enemies, k) => enemies.reduce((s, e) => s + shiftOf(e, k), 0);
  const because = (enemies, k) => enemies.reduce((a, b) => (shiftOf(b, k) > shiftOf(a, k) ? b : a), enemies[0]).hero;

  // Every big item still open: [chance to be the next one winners buy, item], best first.
  // aim = the item of the chosen style: it counts as owned for what fits together, and gets a push
  function rank(h, own, enemies, t, pace, aim = null, keep = null) {
    const at = new Map(h.voc.map(([k], i) => [k, i])), r = Math.log(pace), out = [];
    if (aim && (!at.has(aim) || own.includes(aim) || own.some((o) => deep(o).has(aim)))) aim = null;
    const held = own.concat(aim || []).filter((k) => at.has(k));
    h.voc.forEach(([k, share, minute], i) => {
      if (loose(k) || own.includes(k) || own.some((o) => deep(o).has(k)) || (upBoots(k) && own.some(upBoots))) return;
      const wait = minute - t, early = Math.max(0, wait - 3) / 6, w = PLAN_W;
      out.push([w.share * Math.log(share / (1 - share)) + w.fits * held.reduce((s, o) => s + h.coh[i][at.get(o)], 0) + (k === aim ? AIM : 0) + (k === keep ? KEEP : 0)
        + w.draft * pull(enemies, k) + (w.early + w.goldEarly * r) * early + w.late * Math.max(0, 3 - wait) / 6
        + (w.cost + w.goldCost * r) * cost(k) / 3000 + (own.some((o) => big(o) && deep(k).has(o)) ? w.upgrade : 0), k]);
    });
    if (!out.length) return out;
    const top = Math.max(...out.map((x) => x[0])), sum = out.reduce((s, x) => s + Math.exp(x[0] - top), 0);
    return out.map(([z, k]) => [Math.exp(z - top) / sum, k]).sort((a, b) => b[0] - a[0]);
  }

  // Build styles with their share of winners, usually and against this draft; the first one is suggested
  function styles(h, enemies) {
    const z = h.st.map(([k, share]) => share * Math.exp(STYLE_DRAFT * pull(enemies, k))), sum = z.reduce((a, b) => a + b, 0) || 1;
    return h.st.map(([item, usual], i) => ({ item, usual, here: z[i] / sum, vs: enemies.length ? because(enemies, item) : null }))
      .sort((a, b) => b.here - a.here);
  }

  // The plan. style = the item of the chosen build style, or null. swap = { suggested item: the one you chose instead }.
  // live = { t (minute), gold (unspent), own: [items], had: [items bought at any time] } in a game, else null.
  // keep = the item named as next so far. Each step: item, min (when the gold covers it), need, now, small
  // (a lane item or boots), via [part, minute], or (a swap this draft calls for), instead (what it replaces
  // because of this draft), chosen (you swapped it in for this item).
  function plan(h, enemies, { style = null, swap = {}, live = null, keep = null } = {}) {
    let own = live ? live.own.filter((k) => items[k]) : h.start.map(([k]) => k);
    let spent = value(own), t = live ? Math.max(1, live.t) : OPEN_MIN;
    const t0 = t, worth = live ? spent + (live.gold || 0) : 0;
    const pace = live && t0 >= OPEN_MIN ? Math.max(0.4, Math.min(2.5, worth / Math.max(1, gold(h, t0)))) : 1;
    const have = (m) => (live ? worth + (gold(h, m) - gold(h, t0)) * pace : gold(h, m));
    const when = (from, total) => { let m = from; while (have(m) < total && m < LAST_MIN) m += 0.5; return m; };
    const end = live ? Math.min(LAST_MIN - 5, t + LIVE_AHEAD) : PRE_END, steps = [], offered = new Set();
    // In a game: small items and boots you have not bought yet come first, while it is still early for them
    if (live) for (const [k, minute] of h.start) {
      const has = (o) => o === k || deep(o).has(k) || (BASIC_BOOTS.has(k) && o !== 'boots' && (BASIC_BOOTS.has(o) || upBoots(o)));
      if (t0 > minute + 8 || own.some(has) || (live.had || []).some(has)) continue;
      const next = buy(own, k), min = Math.max(t, when(t, spent + next.need), live.t < 1 ? minute : 0);   // before 1:00 the gold is for the starting items
      steps.push({ item: k, min, need: next.need, now: min === t0, small: true, via: null, or: null, instead: null, chosen: null });
      spent += next.need; own = next.own; t = min;
    }
    t = Math.max(t, live ? t0 : OPEN_MIN);
    const small = steps.length;
    while (steps.length - small < (live ? LIVE_ITEMS : PRE_ITEMS)) {
      const here = rank(h, own, enemies, Math.max(t, OPEN_MIN), pace, style, steps.length === small ? keep : null);
      if (!here.length) break;
      const usual = new Map(rank(h, own, [], Math.max(t, OPEN_MIN), pace, style).map(([p, k]) => [k, p])), open = new Map(here.map(([p, k]) => [k, p]));
      const lead = here[0][1], pick = open.has(swap[lead]) ? swap[lead] : lead;
      const next = buy(own, pick), min = when(t, spent + next.need);
      if (have(min) < spent + next.need || (min > end && (live ? steps.length > small : steps.length >= 3 || min > PRE_END + 10))) break;
      const s = { item: pick, min, need: next.need, now: !!live && min === t0, small: false, via: null, or: null, instead: null, chosen: pick !== lead ? lead : null };
      if (enemies.length && pick === lead) {
        const first = [...usual].sort((a, b) => b[1] - a[1])[0][0], vs = because(enemies, pick);
        if (first !== pick && open.get(pick) >= 1.3 * usual.get(pick) && shiftOf(enemies.find((e) => e.hero === vs), pick) > 0.05) {
          s.instead = { item: first, vs, usual: usual.get(pick), here: open.get(pick) };
        }
        const alt = here.filter(([p, k]) => k !== pick && p >= 0.08 && p >= 1.35 * usual.get(k) && !offered.has(k) && !h.voc.some(([x]) => deep(x).has(k)))
          .sort((a, b) => b[0] / usual.get(b[1]) - a[0] / usual.get(a[1]))[0];
        if (alt) { s.or = { item: alt[1], vs: because(enemies, alt[1]), usual: usual.get(alt[1]), here: alt[0] }; offered.add(alt[1]); }
      }
      // The first part worth naming on the way (Yasha for Manta Style)
      const via = parts(pick).find((c) => cost(c) >= 1000 && h.via.includes(c) && !own.includes(c));
      if (via) { const m = when(t, spent + buy(own, via).need); if (m <= min - 2) s.via = [via, m]; }
      steps.push(s);
      spent += next.need; own = next.own; t = min;
      // Six slots: small items go first; stop when only big ones are left
      const sell = () => own.filter((k) => !h.voc.some(([x]) => x === k) && !BASIC_BOOTS.has(k) && !upBoots(k) && !OUTSIDE.has(k)).sort((a, b) => cost(a) - cost(b))[0];
      const slots = () => own.filter((k) => !OUTSIDE.has(k)).length;
      while (slots() > 6 && sell()) own.splice(own.indexOf(sell()), 1);
      if (slots() > 6) break;
    }
    // Not a choice when the plan has it anyway
    const listed = new Set([...steps.map((s) => s.item), ...Object.values(swap)]);
    for (const s of steps) if (s.or && listed.has(s.or.item)) s.or = null;
    return { steps, pace, worth };
  }
  // Before a game: Boots of Speed and a part, bought before the finished boots of h.start: [[item, minute, finished boots]].
  // skip = the starting items: they are bought at 0:00 already
  function early(h, skip = []) {
    const done = h.start.find(([k]) => EARLY[k]);
    if (!done) return [];
    const [k, minute] = done, [first, part, share] = EARLY[k], taken = new Set([...skip, ...h.start.map(([x]) => x)]);
    return [['boots', Math.round(Math.min(FIRST_BOOTS_BY, first * minute))], [part, Math.round(share * minute)]]
      .filter(([x, m]) => parts(k).includes(x) && !taken.has(x) && m < minute).map(([x, m]) => [x, m, k]);
  }
  // Items an enemy likely owns at minute t: [{ item, p }], likeliest first. rows = their hero and position's
  // [{ item, pick, minute }] (STRATZ), foes = the heroes they play against. Parts of a likely item are left out.
  function likely(rows, foes, t) {
    if (t < LIKELY_FROM) return [];
    const [w0, wPick, wEarly, wLate, wDraft, wMix] = LIKELY_W;
    const out = rows.filter((r) => big(r.item) && !loose(r.item) && r.pick >= 0.05).map((r) => {
      const l = Math.log(r.pick / (1 - Math.min(r.pick, 0.995))), d = (t - r.minute) / 10, early = Math.min(d, 0);
      return { item: r.item, p: 1 / (1 + Math.exp(-(w0 + wPick * l + (wEarly + wMix * l) * early + wLate * Math.max(d, 0) + wDraft * pull(foes, r.item)))) };
    }).filter((x) => x.p >= LIKELY_MIN).sort((a, b) => b.p - a.p);
    return out.filter((x) => !out.some((y) => deep(y.item).has(x.item))).slice(0, LIKELY_EACH);
  }
  // Best big item of the mid game (or of `range`, minutes), of all of them: [{ item, pick, minute, lift }] -> { item, minute, extra }.
  // extra = wins beyond other items bought at that minute. own = items to leave out (already bought).
  function bestMid(rows, own = [], range = MID) {
    const mid = rows.filter((r) => big(r.item) && !loose(r.item) && r.minute >= range[0] && r.minute <= range[1]
      && !own.some((o) => o === r.item || deep(o).has(r.item))), common = mid.filter((r) => r.pick >= MID_PICK);
    return (common.length ? common : mid)
      .map((r) => ({ item: r.item, minute: r.minute, extra: r.lift - usualGain(r.minute) })).sort((a, b) => b.extra - a.extra)[0] || null;
  }
  return { cost, parts, deep, big, value, buy, gold, rank, styles, plan, early, likely, bestMid };
}

if (typeof module !== 'undefined') module.exports = { planner, usualGain, PLAN_W };
