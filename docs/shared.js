// Helpers shared by the page (index.html), the match review (review.js, review-core.js) and the
// Node tests (tests/review). Loaded first as a classic script, so every function is a global.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pct = (x, d = 1) => (x * 100).toFixed(d) + '%';
const signed = (x) => (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(1) + '%';
function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const head = rows.shift() || [];
  return rows.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
const pick = (s) => `${s.hero} (${s.pos})`;
// Counter items for a draft: rules for each enemy (abilities and roles) + items the enemies bought
// (bought: item names, rules in T.itemRules; likely: [{ name, p }], counted by their chance) + 20 x positive counter_score from matches.
// Returns the top n (8) as [item, {pts, why: Map(reason -> Set(heroes)), data, conf: [row confidences]}]. Also used by the match review.
function counterScores(hero, pos, allies, enemies, b, T = D, bought = [], likely = [], n = 8) {   // T: tables with rules, vsEnemy, withAlly (the page's D by default)
  const score = new Map();
  const add = (item, pts, why) => { const s = score.get(item) || { pts: 0, why: new Map(), data: 0 }; s.pts += pts; if (why) { const [r, who] = why; (s.why.get(r) || s.why.set(r, new Set()).get(r)).add(who); } score.set(item, s); return s; };
  for (const e of enemies) for (const r of T.rules.get(pick(e)) || []) { const s = add(r.item, +r.rule_weight, null); for (const why of r.reason.split(/, (?=[A-Z])/)) (s.why.get(why) || s.why.set(why, new Set()).get(why)).add(e.hero); }
  for (const n of bought) for (const r of (T.itemRules && T.itemRules.get(n)) || []) add(r.item, +r.weight, [r.reason, n]);
  for (const x of likely) if (!bought.includes(x.name)) for (const r of (T.itemRules && T.itemRules.get(x.name)) || []) add(r.item, +r.weight * x.p, [r.reason, `${x.name} (likely)`]);
  if (b) for (const [list, table] of [[enemies, T.vsEnemy], [allies, T.withAlly]]) for (const s of list) {
    for (const r of table.get(`${hero}|${pos}|${pick(s)}`) || table.get(`${hero}|${pos}|${s.hero} (any)`) || []) {
      const v = +r.counter_score;
      if (v > 0) { const it = add(r.item, v * 20, null); it.data += v; (it.conf ||= []).push(r.confidence); }   // conf: confidence of each match-data row behind it
    }
  }
  const top = [...score.entries()].sort((a, b) => b[1].pts - a[1].pts || b[1].data - a[1].data).slice(0, n);
  return top;
}
// The rows to show from a full, sorted counterScores list: the best 8, and always the best answer to each item you
// tapped as seen on an enemy (it takes the place of the lowest other row). Returns [item, s, tapped items it answers].
function counterPicks(all, bought, n = 8) {
  const must = new Map();
  for (const b of bought) { const best = all.find(([, s]) => [...s.why.values()].some((w) => w.has(b))); if (best) must.set(best[0], [...(must.get(best[0]) || []), b]); }
  let room = n - must.size;
  return all.filter(([item]) => must.has(item) || room-- > 0).map(([item, s]) => [item, s, must.get(item) || []]);
}
// A counter reason in a few words, for the Counters card. The full reason is in its tooltip.
const SHORT_REASONS = [[/BKB blocks/, 'Blocks their spells'], [/Linken's (Sphere )?blocks/, 'Blocks one targeted spell'], [/^Magic (damage|burst)/, 'Against magic damage'],
  [/^Physical damage/, 'Against physical damage'], [/^Hard to catch/, 'Holds heroes that are hard to catch'], [/^Jumps on you/, 'For heroes that jump on you'],
  [/^Returns your damage/, 'Stops the damage they return'], [/^Cuts your healing/, 'Removes their healing cut'], [/healing; |^Healing|^Regenerates/, 'Cuts their healing'], [/^Tanky/, 'Against tanky, healing heroes'], [/basic dispel removes/, 'Removes their spell effects'],
  [/llusions/, 'Clears illusions and summons'], [/nvisibility/, 'Reveals invisible heroes'], [/Silver Edge breaks/, 'Turns off their passives'],
  [/vasion/, 'Hits through evasion'], [/^Stuns/, 'Against stuns'], [/^Debuff immunity/, 'Still works on Black King Bar'],
  [/^Blocks one spell/, "Removes Linken's Sphere first"], [/^Ghost form/, 'Ends ghost form'], [/^Reflects/, 'Removes Lotus Orb first']];
const shortReason = (r) => (SHORT_REASONS.find(([re]) => re.test(r)) || [0, r.split(';')[0]])[1];
// s: one entry of counterScores. Returns { text: what the item does for most of them, who: [[hero or item, detail]] }.
function counterView(s) {
  const kinds = new Map(), who = new Map();
  for (const [r, names] of s.why) {
    const k = shortReason(r), spell = r.match(/^(.*?): /) || r.match(/^\w+ damage from (.*)$/);
    for (const n of names) {
      (kinds.get(k) || kinds.set(k, new Set()).get(k)).add(n);
      (who.get(n) || who.set(n, new Set()).get(n)).add(spell ? spell[1] : r.split(';')[0].replace(/^[A-Z]/, (c) => c.toLowerCase()));
    }
  }
  const text = [...kinds].sort((a, b) => b[1].size - a[1].size)[0]?.[0] || 'Wins more in these matchups';
  return { text, who: [...who].map(([n, d]) => [n, [...d].join(', ')]) };
}
function index(rows, keyFn) { const m = new Map(); for (const r of rows) { const k = keyFn(r); (m.get(k) || m.set(k, []).get(k)).push(r); } return m; }
function bothKeys(rows, key) { const m = firstBy(rows, (r) => `${r.hero}|${r[key]}`); for (const r of rows) { const k = `${r.hero}|${r[key].replace(/ \(\d\)$/, '')}`; if (!m.has(k)) m.set(k, r); } return m; }
function firstBy(rows, keyFn) { const m = new Map(); for (const r of rows) { const k = keyFn(r); if (!m.has(k)) m.set(k, r); } return m; }
// Finished boots by name (same rule as extractor/build.py is_boots): any of them fills the build's boots slot
const isBoots = (n) => (/Boots/.test(n) && n !== 'Boots of Speed') || n === 'Power Treads' || n === 'Guardian Greaves';
const mmss = (s) => `${s < 0 ? '-' : ''}${Math.floor(Math.abs(s) / 60)}:${String(Math.abs(s) % 60).padStart(2, '0')}`;

// Items for later in the game: bought after minute 30 by at least 2% of players (the item table's
// "Luxury" rows), not already in the build. Aghanim's Scepter, Shard and Blessing come first, then by
// how often they are bought. rows: item table rows; exclude: Set of names already shown.
const AGHS = ["Aghanim's Scepter", "Aghanim's Shard", "Aghanim's Blessing"];
function lateItems(rows, hero, pos, exclude, n = 5) {
  const mine = rows.filter((r) => r.hero === hero && String(r.pos) === String(pos) && !exclude.has(r.item) && !isBoots(r.item));
  const late = mine.filter((r) => r.category === 'Luxury' || AGHS.includes(r.item));
  const rank = (r) => (AGHS.includes(r.item) ? 0 : 1);
  return late.sort((a, b) => rank(a) - rank(b) || +b.pick_rate - +a.pick_rate).slice(0, n)
    .map((r) => ({ item: r.item, avg: +r.avg_minute, lift: +r.lift, pick: +r.pick_rate }));
}

// Neutral rows for a hero and position: for each tier and kind, the position's own rows when it has any,
// else the hero's all-positions rows (pos "any"). Each tier switches over by itself as data comes in.
function neutralFor(table, hero, pos) {
  const own = table.get(`${hero}|${pos}`) || [], any = table.get(`${hero}|any`) || [];
  const key = (r) => `${r.tier}|${r.kind === 'enchantment' ? 'e' : 'a'}`;
  const ownKeys = new Set(own.map(key));
  return [...own, ...any.filter((r) => !ownKeys.has(key(r)))];
}
// Best first within a tier: the extractor's "score" (draft.neutral_rows for artifacts, enchant.rows for enchantments).
// Rows without one (data from before Dec 25 2026): artifacts by win rate change, enchantments by games won.
const neutralScore = (r) => (r.score ? +r.score : r.kind === 'enchantment' ? (+r.games || 0) * (+r.win_rate || 0) : +r.lift_vs_tier);
const neutralOrder = (x, y) => neutralScore(y) - neutralScore(x);

// --- Hero search ---
// Finds heroes by name ("anti mage", "natures"), by first letters ("wk", "qop") and by common nicknames.
const HERO_NICKS = { abba: 'Abaddon', bara: 'Spirit Breaker', bs: 'Bloodseeker', bm: 'Beastmaster', cw: 'Clockwerk', es: 'Earthshaker', ember: 'Ember Spirit',
  furion: "Nature's Prophet", invo: 'Invoker', kotl: 'Keeper of the Light', ls: 'Lifestealer', naix: 'Lifestealer', magnataur: 'Magnus', nevermore: 'Shadow Fiend',
  od: 'Outworld Devourer', outworld: 'Outworld Devourer', pitlord: 'Underlord', rhasta: 'Shadow Shaman', skeleton: 'Wraith King', snek: 'Medusa', tb: 'Terrorblade',
  traxex: 'Drow Ranger', tree: 'Treant Protector', ts: 'Timbersaw', wisp: 'Io', wr: 'Windranger', zuus: 'Zeus' };
const letters = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, '');
// Matching heroes, best first: name starts with it, first letters or nickname, then anywhere in the name
function searchHeroes(names, query) {
  const q = letters(query);
  if (!q) return names;
  const rank = (n) => {
    const all = letters(n), first = n.toLowerCase().split(/[^a-z0-9']+/).map((w) => w[0]).join('');
    if (HERO_NICKS[q] === n) return -1;
    if (first === q) return 0;
    return all.startsWith(q) ? 1 : n.toLowerCase().split(/[^a-z0-9']+/).some((w) => letters(w).startsWith(q)) ? 2 : all.includes(q) ? 3 : 9;
  };
  return names.map((n) => [rank(n), n]).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0]).map(([, n]) => n);
}

// A draft from a link, made safe: hero names in any case, unknown heroes and repeats removed, positions 1-5 or none.
function cleanDraft(list, names) {
  const known = new Map(names.map((n) => [n.toLowerCase(), n])), seen = new Set();
  return list.map(({ hero, pos }) => {
    const n = known.get(String(hero || '').trim().toLowerCase());
    if (!n || seen.has(n)) return { hero: '', pos: '' };
    seen.add(n);
    return { hero: n, pos: /^[1-5]$/.test(pos) ? pos : '' };
  });
}

// --- Loading data files ---
// Every file is published with the site (tools/site_data.sh). If the site cannot give one, the
// original address is tried. Returns the response, or null when the file does not exist; throws when
// it could not be loaded, so "no data for this hero" and "the download failed" are never mixed up.
const DATA_BACKUP = [['data/const/', 'https://raw.githubusercontent.com/odota/dotaconstants/master/build/'],
  ['data/', 'https://raw.githubusercontent.com/itemancer/itemancer.github.io/data/out/']];
async function openData(path, get = fetch) {
  const [own, backup] = DATA_BACKUP.find(([p]) => path.startsWith(p));
  let last = 0;
  for (const url of [path, backup + path.slice(own.length)]) {
    const r = await get(url).catch(() => null);
    if (r && r.ok) return r;
    last = r ? r.status : 0;
  }
  if (last === 404) return null;
  throw new Error(last ? 'error ' + last : 'no connection');
}

if (typeof module !== 'undefined') module.exports = { shortReason, counterView, counterPicks, openData, searchHeroes, cleanDraft, esc, pct, signed, parseCSV, pick, counterScores, index, bothKeys, firstBy, mmss, isBoots, lateItems, neutralFor, neutralOrder };
