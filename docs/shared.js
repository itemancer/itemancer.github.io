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
// (bought: item names, rules in T.itemRules) + 20 x positive counter_score from matches.
// Returns the top 8 as [item, {pts, why: Map(reason -> Set(heroes)), data, conf: [row confidences]}]. Also used by the match review.
function counterScores(hero, pos, allies, enemies, b, T = D, bought = []) {   // T: tables with rules, vsEnemy, withAlly (the page's D by default)
  const score = new Map();
  const add = (item, pts, why) => { const s = score.get(item) || { pts: 0, why: new Map(), data: 0 }; s.pts += pts; if (why) { const [r, who] = why; (s.why.get(r) || s.why.set(r, new Set()).get(r)).add(who); } score.set(item, s); return s; };
  for (const e of enemies) for (const r of T.rules.get(pick(e)) || []) { const s = add(r.item, +r.rule_weight, null); for (const why of r.reason.split(/, (?=[A-Z])/)) (s.why.get(why) || s.why.set(why, new Set()).get(why)).add(e.hero); }
  for (const n of bought) for (const r of (T.itemRules && T.itemRules.get(n)) || []) add(r.item, +r.weight, [r.reason, n]);
  if (b) for (const [list, table] of [[enemies, T.vsEnemy], [allies, T.withAlly]]) for (const s of list) {
    for (const r of table.get(`${hero}|${pos}|${pick(s)}`) || table.get(`${hero}|${pos}|${s.hero} (any)`) || []) {
      const v = +r.counter_score;
      if (v > 0) { const it = add(r.item, v * 20, null); it.data += v; (it.conf ||= []).push(r.confidence); }   // conf: confidence of each match-data row behind it
    }
  }
  const top = [...score.entries()].sort((a, b) => b[1].pts - a[1].pts || b[1].data - a[1].data).slice(0, 8);
  return top;
}
// Items winners buy much more often against these enemies (draft_buys table, see extractor/draft.py).
// rows: this hero and position's rows. Returns [{ item, min, share, usual, vs: [enemy, ...] }], biggest rise first:
// share = usual share moved by 0.75 x the sum of the enemies' shifts (tested: 45.7% predicted, 45.0% real).
// An item is left out when something built from it is listed too (Shadow Blade -> Silver Edge).
const BUY_SHARE = 0.25, BUY_RISE = 0.10, BUY_MAX = 3;
function draftBuys(rows, enemies, itemInto = {}) {
  const foes = new Set(enemies.map((e) => e.hero)), by = new Map();
  for (const r of rows || []) if (foes.has(r.enemy_hero)) (by.get(r.item) || by.set(r.item, []).get(r.item)).push(r);
  const out = [];
  for (const [item, rs] of by) {
    const usual = +rs[0].usual_share, z = Math.log(usual / (1 - usual)) + 0.75 * rs.reduce((a, r) => a + +r.shift, 0);
    const share = 1 / (1 + Math.exp(-z));
    if (share >= BUY_SHARE && share - usual >= BUY_RISE) out.push({ item, min: rs[0].avg_minute === '' ? null : Math.round(+rs[0].avg_minute), share, usual, vs: rs.sort((a, b) => +b.shift - +a.shift).map((r) => r.enemy_hero) });
  }
  const listed = new Set(out.map((x) => x.item));
  const bigger = (n, seen = new Set()) => (itemInto[n] || []).some((u) => !seen.has(u) && seen.add(u) && (listed.has(u) || bigger(u, seen)));
  return out.filter((x) => !bigger(x.item)).sort((a, b) => (b.share - b.usual) - (a.share - a.usual)).slice(0, BUY_MAX);
}
// A build row with those items added at their minute, for the card and the live tips. Ones already in it stay put.
function withDraftBuys(b, buys) {
  if (!b || !buys.length) return b;
  const keys = Object.keys(b).filter((k) => /^item_\d+$/.test(k)), name = (x) => x.replace(/ \(\d+m\)$/, '');
  const minute = (x) => { const m = x.match(/ \((\d+)m\)$/); return m ? +m[1] : 999; };
  const items = keys.sort((x, y) => x.slice(5) - y.slice(5)).map((k) => b[k]).filter(Boolean), have = new Set(items.map(name));
  for (const x of buys) if (!have.has(x.item)) items.push(x.min === null ? x.item : `${x.item} (${x.min}m)`);
  const sorted = items.map((x, i) => ({ x, i })).sort((p, q) => minute(p.x) - minute(q.x) || p.i - q.i).map((p) => p.x);
  const row = { ...b };
  for (let i = 0; i < Math.max(keys.length, sorted.length); i++) row['item_' + (i + 1)] = sorted[i] || '';
  return row;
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
// Best first within a tier: artifacts by win rate gain, enchantments by what winners took most (games won with
// it). Held-out test, Dec 2026: win rate order and a trained model picked no better; this matched 50% of winners, not 34%.
const neutralScore = (r) => (r.kind === 'enchantment' ? (+r.games || 0) * (+r.win_rate || 0) : +r.lift_vs_tier);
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

if (typeof module !== 'undefined') module.exports = { openData, searchHeroes, cleanDraft, esc, pct, signed, parseCSV, pick, counterScores, index, bothKeys, firstBy, mmss, isBoots, lateItems, neutralFor, neutralOrder, draftBuys, withDraftBuys };
