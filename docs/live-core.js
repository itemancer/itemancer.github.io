// Live tab logic: pure functions (no page, no network) so tests can run them in Node.
// Input: the state the PC helper sends through the relay (helper/state.go, State),
// and tables T: build, itemRows, heroByNpc, itemByKey, posShare.
// Uses mmss from shared.js.

// The position to assume until the user picks one: the hero's most played position.
function defaultPos(hero, T) {
  const share = (T.posShare || {})[hero] || {};
  const best = Object.entries(share).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : '1';
}

// Items for hero + position for the whole game (core, rest of the build, late items) with the usual
// minute, and what the player has done so far.
// Returns { hero, pos, clock, phase, core: [{ item, avg, kind, at, state }], next, coreKnown }.
// kind: 'core', 'build' or 'late'.
// state: 'done' (bought; at = clock when first seen), 'late' (not yet and over 3 min past the
// average), 'due' (within 3 min of the average), 'later', or 'dropped': not bought and the game is
// past showUntil(avg), so it is no longer worth suggesting (the page hides it).
// Last minute a core item is still suggested: its usual minute rounded up to the next 10, times 1.5
// (bought by 10 min -> shown until 15, by 20 -> 30, by 30 -> 45, by 40 -> 60).
function showUntil(avg) { return Math.max(10, Math.ceil(avg / 10) * 10) * 1.5; }

// T.buildRow (optional): the exact build row the Draft builds card shows (rank build merged in), so
// spoken tips and the card name the same items in the same order. T.swaps: Map item -> "OR" counter item.
function liveAdvice(s, T, pos) {
  const hero = T.heroByNpc[s.hero] || '';
  pos = String(pos || defaultPos(hero, T));
  const b = (T.buildRow && T.buildRow.hero === hero && String(T.buildRow.pos) === pos) ? T.buildRow
    : T.build.find((r) => r.hero === hero && r.pos === pos);
  const usual = new Map(T.itemRows.filter((r) => r.hero === hero && r.pos === pos).map((r) => [r.item, +r.avg_minute]));
  const name = (key) => T.itemByKey[key] || key;
  const have = new Set([...(s.items || []), ...(s.backpack || [])].filter(Boolean).map(name));
  const boughtAt = new Map(Object.entries(s.bought || {}).map(([k, t]) => [name(k), t]));
  const min = (s.clock || 0) / 60;
  const into = T.itemInto || {}, owned = (n) => have.has(n) || boughtAt.has(n);
  const upgradeOf = (n, seen = new Set()) => {   // the owned item n was built into, or null
    for (const u of into[n] || []) {
      if (seen.has(u)) continue;
      seen.add(u);
      if (owned(u)) return u;
      const deeper = upgradeOf(u, seen);
      if (deeper) return deeper;
    }
    return null;
  };
  // The whole game, in the card's order: the 10-item build (by the minute in each item, as the card
  // shows it), then late items (Aghanim's first) only after those, as the card's "Also good" list.
  const strip = (x) => x.replace(/ \(\d+m\)$/, '');
  const minOf = (x) => { const m = x.match(/ \((\d+)m\)$/); return m ? +m[1] : null; };
  const coreNames = b ? (b.core_items || '').split(' > ').map(strip).filter(Boolean) : [];
  const coreRaw = b ? (b.core_items || '').split(' > ').filter(Boolean) : [];
  const buildRaw = b ? Object.keys(b).filter((k) => /^item_\d+$/.test(k)).sort((x, y) => x.slice(5) - y.slice(5)).map((k) => b[k] || '').filter(Boolean) : [];
  for (const x of [...coreRaw, ...buildRaw]) if (minOf(x) !== null) usual.set(strip(x), minOf(x));   // the card's minute wins
  // Card order: by minute (core items are part of the 10 in real data; any extra slots in by its minute)
  const names = [...new Set([...buildRaw, ...coreRaw].map(strip))].map((item, i) => ({ item, i, m: usual.has(item) ? usual.get(item) : null }))
    .sort((x, y) => (x.m ?? 999 + x.i) - (y.m ?? 999 + y.i) || x.i - y.i).map((x) => x.item);
  const late = b ? lateItems(T.itemRows, hero, pos, new Set(names)).map((x) => x.item) : [];
  const order = [...names, ...late];
  const kind = (item) => (coreNames.includes(item) ? 'core' : late.includes(item) ? 'late' : 'build');
  // One card slot: the item, or its gold "OR" item. Each keeps its own bought time; the slot is done
  // when either is bought (byOr = only the OR one was).
  const status = (item) => {
    if (have.has(item) || boughtAt.has(item)) return { done: true, at: boughtAt.has(item) ? boughtAt.get(item) : null };
    const up = upgradeOf(item);
    return up ? { done: true, at: boughtAt.has(up) ? boughtAt.get(up) : null, into: up } : { done: false, at: null };
  };
  const core = order.map((item) => {
    const c = slot(item), alt = T.swaps && T.swaps.get(item);
    if (!alt) return c;
    const o = status(alt);
    c.or = { item: alt, ...o };
    if (o.done && c.state !== 'done') { c.state = 'done'; c.byOr = true; c.at = null; }
    return c;
  });
  function slot(item) {
    const avg = usual.has(item) ? usual.get(item) : null;
    const k = kind(item);
    if (have.has(item) || boughtAt.has(item)) return { item, avg, kind: k, at: boughtAt.has(item) ? boughtAt.get(item) : null, state: 'done' };
    const up = upgradeOf(item);   // built into something you own (Perseverance -> Battle Fury, Yasha -> Manta Style)
    if (up) return { item, avg, kind: k, at: boughtAt.has(up) ? boughtAt.get(up) : null, state: 'done', into: up };
    const alt = isBoots(item) && [...have, ...boughtAt.keys()].find(isBoots);   // other boots fill the boots slot
    if (alt) return { item: alt, avg, kind: k, at: boughtAt.has(alt) ? boughtAt.get(alt) : null, state: 'done' };
    const st = avg === null ? 'later' : min > showUntil(avg) ? 'dropped' : min > avg + 3 ? 'late' : min >= avg - 3 ? 'due' : 'later';
    return { item, avg, kind: k, at: null, state: st };
  }
  // Slots full: an item that needs no new slot (Shard, or an upgrade of something you hold) goes first
  const pending = core.filter((c) => c.state !== 'done' && c.state !== 'dropped');
  const full = (s.items || []).filter(Boolean).length >= 6;
  const next = (full && pending.find((c) => !needsSlot(s, T, c.item))) || pending[0] || null;
  if (next) {   // what players usually build it into (Dragon Lance -> Hurricane Pike), from the end-of-game table
    const f = (T.finalRows || []).find((r) => r.hero === hero && String(r.pos) === String(pos) && r.item === next.item);
    if (f && f.upgrade) next.buildsInto = f.upgrade;
    const alt = T.swaps && T.swaps.get(next.item);   // the card's gold "OR" item against this draft
    if (alt) next.or = alt;
  }
  // Only 6 main slots: when they are full and an item is still to come, name the held item players
  // least often keep to the end of the game (sell it, or move it to the backpack)
  const room = next ? makeRoom(s, T, hero, pos, next.item) : null;
  return { hero, pos, clock: s.clock || 0, phase: s.phase || 'none', core, next, room, coreKnown: !!b,
    talent: talentTip(s, T, hero, pos), neutral: neutralTip(s, T, hero, pos) };
}

// Items used up or kept outside the 6 main slots: Aghanim's Shard and Blessing are buffs, Moon Shard is eaten.
const NO_SLOT = new Set(["Aghanim's Shard", "Aghanim's Blessing", 'Moon Shard']);
// Does buying `item` need a free main slot? Not for NO_SLOT items, and not for an upgrade of an item
// you already hold (Buckler -> Assault Cuirass, Dragon Lance -> Hurricane Pike takes the old one's slot).
function needsSlot(s, T, item) {
  if (NO_SLOT.has(item)) return false;
  const name = (key) => (T.itemByKey && T.itemByKey[key]) || key;
  const held = [...(s.items || []), ...(s.backpack || [])].filter(Boolean).map(name);
  return !held.some((h) => ((T.itemInto || {})[h] || []).includes(item) || upgradesInto(T, h, item));
}
function upgradesInto(T, from, to, seen = new Set()) {   // any depth: Blink -> Swift Blink, Wand -> Holy Locket
  for (const u of (T.itemInto || {})[from] || []) {
    if (u === to) return true;
    if (!seen.has(u)) { seen.add(u); if (upgradesInto(T, u, to, seen)) return true; }
  }
  return false;
}

// Never offered for selling: Roshan drops (Aegis, Cheese, Refresher Shard can't be sold or are worth a life),
// items meant to be eaten (Moon Shard, Shard, Blessing), and Divine Rapier / Gem (bought for one purpose, dropped on death).
const NO_SELL = new Set(['Aegis of the Immortal', 'Cheese', 'Refresher Shard', 'Moon Shard', "Aghanim's Shard",
  "Aghanim's Blessing", 'Divine Rapier', 'Gem of True Sight', 'Town Portal Scroll']);
const NO_SELL_KEY = /(^|_)(aegis|cheese|refresher_shard|moon_shard|aghanims_shard|ultimate_scepter_2|rapier|gem|tpscroll)$/;
function sellable(key, name) { return !NO_SELL.has(name) && !NO_SELL_KEY.test(String(key)); }

// The main-slot item to sell or move to the backpack, or null while a slot is free.
// held_share (final table): how often the item is still in the main slots at the end of the game.
function makeRoom(s, T, hero, pos, coming) {
  const main = (s.items || []).filter(Boolean);
  if (main.length < 6 || !needsSlot(s, T, coming)) return null;
  const name = (key) => T.itemByKey[key] || key;
  const kept = new Map((T.finalRows || []).filter((r) => r.hero === hero && String(r.pos) === String(pos)).map((r) => [r.item, +r.held_share]));
  const cost = (n) => (T.itemCost && T.itemCost[n]) || 0;
  const options = main.filter((k) => sellable(k, name(k))).map(name).filter((n) => n !== coming);
  // Cheapest first (Wand, Bracer before Desolator); among equal cost, the one players keep least
  options.sort((a, b) => cost(a) - cost(b) || (kept.get(a) || 0) - (kept.get(b) || 0));
  const item = options[0];
  return item ? { item, kept: kept.has(item) ? kept.get(item) : null } : null;
}

// Talent to take at the next talent level, said one level early (level 9 -> the level 10 talent).
// GSI talent indexes: 1-2 = level 10, 3-4 = 15, 5-6 = 20, 7-8 = 25. Best = higher win rate when both have
// stats, else the one that has stats. Returns { tier, talent, wr } or null.
const TALENT_TIERS = [10, 15, 20, 25];
function bestTalent(rows) {
  const known = rows.filter((r) => +r.games > 0 && r.win_rate !== '');
  if (!known.length) return null;
  return known.length > 1 ? known.sort((a, b) => +b.win_rate - +a.win_rate)[0] : known[0];
}
function talentTip(s, T, hero, pos) {
  const lvl = s.level || 0, taken = new Set(s.talents || []);
  const rows = (T.talents && T.talents.get(`${hero}|${pos}`)) || [];
  for (const [i, tier] of TALENT_TIERS.entries()) {
    if (taken.has(2 * i + 1) || taken.has(2 * i + 2)) continue;   // already picked this tier
    if (lvl < tier - 1) return null;                              // not close yet
    const best = bestTalent(rows.filter((r) => +r.tier === tier));
    return best ? { tier, talent: best.talent, wr: +best.win_rate } : null;
  }
  return null;
}

// Neutral items: the tier unlocked by the clock (Valve: 0, 15, 30, 50 min), the best artifact and
// enchantment for it (neutral table: artifacts by lift, enchantments by what winners took most), and what the player holds.
// rank: 'best' when the held artifact is the top one, else how much more the top one wins.
const NEUTRAL_TIER_MIN = { 1: 0, 2: 15, 3: 30, 4: 50 };
function neutralTip(s, T, hero, pos) {
  if (!T.neutral) return null;
  const min = (s.clock || 0) / 60;
  const tier = Math.max(...Object.entries(NEUTRAL_TIER_MIN).filter(([, m]) => min >= m).map(([t]) => +t), 1);
  const rows = neutralFor(T.neutral, hero, pos).filter((r) => +r.tier === tier);
  const top = (kind) => rows.filter((r) => (r.kind === 'enchantment') === (kind === 'enchantment')).sort(neutralOrder)[0] || null;
  const arts = rows.filter((r) => r.kind !== 'enchantment' && +r.lift_vs_tier > 0).sort((a, b) => +b.lift_vs_tier - +a.lift_vs_tier);
  const art = top('artifact'), ench = top('enchantment');
  const name = (key) => (key && T.itemByKey ? T.itemByKey[key] || key : key || '');
  const have = name(s.neutral), haveEnch = name(s.enchant);
  const heldRow = rows.find((r) => r.item === have);
  // picked: the player already holds an artifact of this tier (or one whose tier the table does not know),
  // so the tip for this tier is done. An artifact from an older tier keeps the tip up.
  const anyRow = have ? neutralFor(T.neutral, hero, pos).find((r) => r.item === have) : null;
  const picked = !!have && (!anyRow || +anyRow.tier >= tier);
  return { tier, picked, artifact: art && +art.lift_vs_tier > 0 ? art.item : null, second: arts[1] ? arts[1].item : null, enchant: ench ? ench.item : null,
    have, haveEnch, rank: !have || !art ? null : have === art.item ? 'best' : heldRow ? +art.lift_vs_tier - +heldRow.lift_vs_tier : null };
}

// One line for the top of the Live card.
function nextItemText(a) {
  if (!a.coreKnown) return a.hero ? `No build data for ${a.hero} at pos ${a.pos} this week.` : 'Waiting for your hero…';
  if (!a.next) return a.core.some((c) => c.state === 'dropped') ? 'No more items to suggest at this point of the game.' : 'Every suggested item is bought.';
  const n = a.next, label = n.kind === 'core' ? 'Next core item' : n.kind === 'late' ? 'Next late item' : 'Next item';
  if (n.avg === null) return `${label}: ${n.item}.`;
  const diff = Math.round(a.clock / 60 - n.avg);
  return `${label}: ${n.item}${n.or ? ` or ${n.or} against this draft` : ''}${n.buildsInto ? ` (later built into ${n.buildsInto})` : ''} — pos ${a.pos} players finish it around ${Math.round(n.avg)} min` +
    (n.state === 'late' ? ` (you are ${diff} min past that).` : n.state === 'due' ? ' (about now).' : '.') +
    (a.room ? ` Slots are full: sell ${a.room.item} or move it to the backpack.` : '');
}

// Update notices. CFG_VERSION: the config file version new downloads carry (in the uri, /gsi/<code>/<n>);
// raise it when gsiConfigText changes. HELPER_LATEST: the newest helper in the Microsoft Store; raise it
// only once the Store has approved that version. NAG_UNVERSIONED: helpers before 0.1.12 send no version;
// turn on once 0.1.12 is in the Store, so they are asked to update too.
const CFG_VERSION = 2;
const HELPER_LATEST = '0.1.12';
const NAG_UNVERSIONED = true;
const older = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); } return false; };
// null, or { kind: 'cfg' | 'helper', text } for a state from the relay
function updateNotice(s) {
  if (!s) return null;
  if (s.src === 'cfg') return (s.cfgv || 1) < CFG_VERSION ? { kind: 'cfg', text: 'Your Dota config file is out of date. Get a new one (Live tab → No helper? Set up by hand), replace the old file, then fully restart Dota.' } : null;
  const v = s.helper_version;
  if (v === 'dev') return null;
  if (v ? older(v, HELPER_LATEST) : NAG_UNVERSIONED) return { kind: 'helper', text: 'A new version of the PC helper is out. Update it in the Microsoft Store.' };
  return null;
}

// GSI config file for players without the PC helper: Dota sends straight to the relay,
// at most every 15 s (throttle) and at least every 15 s while running (heartbeat). The relay
// saves only real changes, so most of these cost no storage write.
// The key goes in "auth"; the relay checks it against the pairing.
function gsiConfigText(relay, code, key) {
  return `"Itemancer"
{
	"uri"           "${relay}/gsi/${code}/${CFG_VERSION}"
	"timeout"       "5.0"
	"buffer"        "1.0"
	"throttle"      "15.0"
	"heartbeat"     "15.0"
	"data"
	{
		"provider"  "1"
		"map"       "1"
		"player"    "1"
		"hero"      "1"
		"abilities" "1"
		"items"     "1"
	}
	"auth"
	{
		"token"     "${key}"
	}
}
`;
}

// Spoken tips: what to say after an update, given the advice before (or null) and now.
// said: a Set kept per match so each tip is said once. Returns lines to speak, in order.
function spokenTips(prev, a, said) {
  const out = [];
  const once = (id, text) => { if (!said.has(id)) { said.add(id); out.push(text); } };
  if (a.phase !== 'playing' && a.phase !== 'pregame') return out;
  for (const c of a.core) {
    const p = prev && prev.core.find((x) => x.item === c.item);
    const doneText = (item, at) => {
      const diff = c.avg != null && at != null ? Math.round(at / 60 - c.avg) : null;
      return `${item} done${diff == null ? '' : diff < -1 ? `, ${-diff} minutes ahead of usual` : diff > 1 ? `, ${diff} minutes behind usual` : ', right on time'}.`;
    };
    const mainDone = c.state === 'done' && !c.byOr, prevMain = p && p.state === 'done' && !p.byOr;
    if (mainDone && p && !prevMain) once('done:' + c.item, doneText(c.item, c.at));
    if (c.or && c.or.done && p && !(p.or && p.or.done)) once('done:' + c.or.item, doneText(c.or.item, c.or.at));
  }
  const n = a.next;
  if (n) {
    once('next:' + n.item, `Next item: ${n.item}${n.or ? `, or ${n.or} against this draft` : ''}${n.avg != null ? `, usually at ${Math.round(n.avg)} minutes` : ''}.`);
    if (n.state === 'due') once('due:' + n.item, `${n.item} is due about now.`);
    if (n.state === 'late') once('late:' + n.item, `${n.item} is getting late.`);
    if (a.room) once('room:' + a.room.item, `Slots are full. Make room by selling ${a.room.item} or putting it in the backpack.`);
  }
  const t = a.talent;
  if (t) once('talent:' + t.tier, `Level ${t.tier} talent coming up: take ${t.talent}.`);
  const nt = a.neutral;
  // Said once when the tier unlocks, before you craft. The 5 artifacts Dota offers are random, so it names
  // the top two to look for. Nothing is said once you hold an artifact of this tier.
  if (nt && !nt.picked && (nt.artifact || nt.enchant)) {
    const look = nt.artifact ? `look for ${nt.artifact}${nt.second ? `, then ${nt.second}` : ''}` : '';
    once('ntier:' + nt.tier, `Tier ${nt.tier} neutrals are open. When you craft, ${[look, nt.enchant && `enchant with ${nt.enchant}`].filter(Boolean).join(', and ')}.`);
  }
  return out;
}

// The shared daily free limit of the Live service. low = { hours, reset } from the relay when under 20%
// is left (else nothing is shown); full = the limit is used up. Times are in the reader's own time zone.
function limitText(low, full, now = Date.now()) {
  if (!full && !(low && low.reset > now)) return '';
  const reset = low && low.reset > now ? low.reset : (Math.floor(now / 86400000) + 1) * 86400000;   // 00:00 UTC
  const at = new Date(reset).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (full) return `Live is full for today. It is back at ${at}. Draft builds still work.`;
  const h = low.hours >= 10 ? 5 * Math.round(low.hours / 5) : low.hours;
  return `Live is busy today: ${h < 1 ? 'less than an hour' : `about ${h} hour${h === 1 ? '' : 's'}`} of play left, shared by everyone. Resets at ${at}.`;
}

if (typeof module !== 'undefined') module.exports = { limitText, updateNotice, CFG_VERSION, defaultPos, liveAdvice, nextItemText, showUntil, gsiConfigText, spokenTips, makeRoom, needsSlot, sellable, talentTip, neutralTip };
