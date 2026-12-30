// Live tab logic: pure functions (no page, no network) so tests can run them in Node.
// Input: the state the PC helper sends through the relay (helper/state.go, State),
// and tables T: heroByNpc, itemByKey, posShare, talents, neutral, finalRows and plan (docs/plan.js).
// Uses mmss from shared.js.

// The position to assume until the user picks one: the hero's most played position.
function defaultPos(hero, T) {
  const share = (T.posShare || {})[hero] || {};
  const best = Object.entries(share).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : '1';
}

// What to say about a live game. T.plan: the plan the Recommended build card shows for this game
// (planFor in index.html: steps, h = the hero's numbers, live), or null while there is none.
// Returns { hero, pos, clock, phase, core, next, then, room, planned, talent, neutral }.
// core: bought items { item, usual, at, state: 'done' }, then the plan's steps { item, min, now, via, or, state: 'open' }.
function liveAdvice(s, T, pos) {
  const hero = T.heroByNpc[s.hero] || '', p = T.plan || null;
  pos = String(pos || defaultPos(hero, T));
  const name = (key) => T.itemByKey[key] || key, bought = s.bought || {}, usual = new Map(p ? [...p.h.voc.map(([k, , m]) => [k, m]), ...p.h.start] : []);
  const done = [...usual.keys()].filter((k) => bought[k] != null || [...(s.items || []), ...(s.backpack || [])].includes(k))
    .map((k) => ({ item: name(k), usual: usual.get(k), at: bought[k] ?? null, state: 'done' }));
  const open = (p ? p.steps : []).map((x) => ({ item: name(x.item), min: x.min, now: x.now, state: 'open', need: x.need,
    via: x.via && { item: name(x.via[0]), min: x.via[1] }, or: x.or && { item: name(x.or.item), vs: x.or.vs } }));
  const next = open[0] || null, start = (s.clock || 0) < 60 && T.start?.length ? T.start : null;   // the first gold goes to the starting items
  return { start, hero, pos, clock: s.clock || 0, phase: s.phase || 'none', core: [...done, ...open], next, then: open[start ? 0 : 1] || null, planned: !!p,
    // Only 6 main slots: when they are full, name the held item players least often keep to the end
    room: next ? makeRoom(s, T, hero, pos, next.item) : null,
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
// enchantment for it (order: neutralOrder in shared.js), and what the player holds.
// rank: place of the held artifact in this tier's list (1 = best), null when it is not in it.
const NEUTRAL_TIER_MIN = { 1: 0, 2: 15, 3: 30, 4: 50 };
const openTier = (clock) => Math.max(...Object.entries(NEUTRAL_TIER_MIN).filter(([, m]) => (clock || 0) / 60 >= m).map(([t]) => +t), 1);
function neutralTip(s, T, hero, pos) {
  if (!T.neutral) return null;
  const tier = openTier(s.clock), all = neutralFor(T.neutral, hero, pos);
  const rows = all.filter((r) => +r.tier === tier).sort(neutralOrder);
  const arts = rows.filter((r) => r.kind !== 'enchantment'), ench = rows.find((r) => r.kind === 'enchantment');
  const name = (key) => (key && T.itemByKey ? T.itemByKey[key] || key : key || '');
  const have = name(s.neutral), haveEnch = name(s.enchant);
  // picked: the player already holds an artifact of this tier (or one whose tier the table does not know),
  // so the tip for this tier is done. An artifact from an older tier keeps the tip up.
  const anyRow = have ? [...all, ...(T.neutral.get(`${hero}|any`) || [])].find((r) => r.item === have) : null;
  const picked = !!have && (!anyRow || +anyRow.tier >= tier);
  return { tier, picked, artifact: arts[0] ? arts[0].item : null, second: arts[1] ? arts[1].item : null, enchant: ench ? ench.item : null,
    have, haveEnch, rank: arts.findIndex((r) => r.item === have) + 1 || null };
}

// The lines at the top of the Live card: what to buy next, and what comes after it.
const around = (x) => (x.now ? 'now' : `around ${Math.round(x.min)} min`);
// 'Iron Branch x2' as people say it: 2 Iron Branches
const inWords = (x) => x.replace(/^(.*?) x(\d+)$/, (_, name, n) => `${n} ${/ of |s$/.test(name) ? name : name + (/ch$/.test(name) ? 'es' : 's')}`);
function nextItemText(a) {
  if (a.start) return `Start with ${a.start.map(inWords).join(', ')}.`;
  if (!a.planned) return a.hero ? `No build data for ${a.hero} at pos ${a.pos} this week.` : 'Waiting for your hero…';
  const n = a.next;
  if (!n) return 'No more big items to suggest for this build.';
  const part = n.via ? `, starting with ${n.via.item}${n.via.min <= a.clock / 60 + 0.5 ? ' now' : ''}` : '';
  return (n.now ? `Buy ${n.item} now: you have the gold.` : `Next: ${n.item} ${around(n)}${part}.`) +
    (n.or ? ` Or ${n.or.item} against ${n.or.vs}.` : '') +
    (a.room ? ` Slots are full: sell ${a.room.item} or move it to the backpack.` : '');
}
function thenText(a) { const t = a.then; return t ? `${t.item} ${around(t)}${t.via ? `, starting with ${t.via.item}` : ''}` : ''; }

// Still the same game as the last update? Bot and practice games have no match number, so another hero or a
// clock that went back also means a new game (same rule as relay/src/gsi.js).
function sameGame(prev, s) {
  return !!prev && prev.match_id === s.match_id && !(prev.hero && s.hero && prev.hero !== s.hero) && (s.clock || 0) >= (prev.clock || 0) - 60;
}
// The game is over: what to say, and whether there is anything to review
function gameOver(s) {
  return s.match_id ? { review: true, text: 'Game over.' }
    : { review: false, text: 'Game over. Bot and practice games cannot be reviewed: Dota gives them no match number.' };
}

// Update notices. CFG_VERSION: the config file version new downloads carry (in the uri, /gsi/<code>/<n>);
// raise it when gsiConfigText changes. HELPER_LATEST: the newest helper in the Microsoft Store; raise it
// only once the Store has approved that version. NAG_UNVERSIONED: helpers before 0.1.12 send no version;
// turn on once 0.1.12 is in the Store, so they are asked to update too.
const CFG_VERSION = 2;
const HELPER_LATEST = '0.1.13';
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
    const before = prev && prev.core.find((x) => x.item === c.item);
    if (c.state !== 'done' || !prev || (before && before.state === 'done')) continue;
    const diff = c.usual != null && c.at != null ? Math.round(c.at / 60 - c.usual) : null;
    once('done:' + c.item, `${c.item} done${diff == null ? '' : diff < -1 ? `, ${-diff} minutes ahead of usual` : diff > 1 ? `, ${diff} minutes behind usual` : ', right on time'}.`);
  }
  const n = a.next;
  if (a.start) once('start', `Start with ${a.start.map(inWords).join(', ')}.`);
  else if (n) {
    if (n.now) once('now:' + n.item, `You have the gold for ${n.item}.`);
    else once('next:' + n.item, `Next item: ${n.item}${n.or ? `, or ${n.or.item} against ${n.or.vs}` : ''}, around ${Math.round(n.min)} minutes.`);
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

if (typeof module !== 'undefined') module.exports = { sameGame, gameOver, limitText, updateNotice, CFG_VERSION, defaultPos, liveAdvice, nextItemText, thenText, gsiConfigText, spokenTips, makeRoom, needsSlot, sellable, talentTip, neutralTip };
