// Counters for a draft: which items answer what the enemy heroes do, for your hero and position.
// Pure functions (no page, no network) so tests can run them in Node.
// Each hero file has "fit" (extractor/matchups.py):
//   f [[what, ability, needs]]   what the hero does; needs = null, "Scepter", "Shard" or "level 25"
//   u { pos: { item: share } }   how many winners of this hero end with the item
//   l { item: lift }             how much this hero, as an enemy, raises or lowers it (log-odds; [as core, as support] when they differ)
// The facts give the reason, the winners give the order.

// item -> { what the enemy does: the reason }. {a} = the ability, {h} = the hero.
const FIT_ANSWERS = {
  sphere: { targeted: 'Blocks {a}' },
  lotus_orb: { targeted: 'Reflects {a}', silence: 'Removes the silence of {a}' },
  black_king_bar: { disable: 'Blocks {a}', magic: 'Blocks the magic damage of {a}', silence: 'Blocks {a}' },
  manta: { silence: 'Removes the silence of {a}' },
  guardian_greaves: { silence: 'Removes the silence of {a}' },
  cyclone: { silence: 'Removes the silence of {a}' },
  disperser: { silence: 'Removes the silence of {a}' },
  nullifier: { buff: 'Removes {a}', heal: 'Weakens the healing of {a}' },
  glimmer_cape: { magic: 'Less damage from {a}' },
  pipe: { magic: 'Less damage from {a}' },
  mage_slayer: { magic: 'Weakens the damage of {a}' },
  consecrated_wraps: { magic: 'Less damage from {a}' },
  spirit_vessel: { heal: 'Cuts the healing of {a}' },
  skadi: { heal: 'Cuts the healing of {a}' },
  monkey_king_bar: { evasion: 'Hits through {a}', blind: 'Hits through {a}' },
  bloodthorn: { evasion: 'Hits through {a}' },
  silver_edge: { passive: 'Turns off {a}' },
  ghost: { attacks: 'Stops the attacks of {h}' },
  butterfly: { attacks: 'Dodges attacks of {h}' },
  heavens_halberd: { attacks: 'Stops the attacks of {h}' },
  skypiercer: { attacks: 'Stops the attacks of {h}' },
  shivas_guard: { attacks: 'Armor against {h}' },
  assault: { attacks: 'Armor against {h}' },
  crimson_guard: { attacks: 'Armor against {h}' },
  solar_crest: { attacks: 'Armor against {h}' },
  blade_mail: { attacks: 'Returns the damage of {h}' },
  sange_and_yasha: { disable: 'Makes {a} shorter', pierce: 'Makes {a} shorter' },
  aeon_disk: { disable: 'Saves you after {a}', pierce: 'Saves you after {a}' },
  gungir: { escape: 'Its root stops {a}', illusions: 'Clears {a}' },
  rod_of_atos: { escape: 'Its root stops {a}' },
  abyssal_blade: { immune: 'Its stun goes through {a}' },
  mjollnir: { illusions: 'Clears {a}' },
  dust: { invisible: 'Reveals {a}' }, gem: { invisible: 'Reveals {a}' }, ward_sentry: { invisible: 'Reveals {a}' },
};
// item -> what makes it worse
const FIT_SPOILS = {
  black_king_bar: { pierce: '{a} goes through it' },
  lotus_orb: { mute: '{a} blocks your items' }, manta: { mute: '{a} blocks your items' }, guardian_greaves: { mute: '{a} blocks your items' },
  cyclone: { mute: '{a} blocks your items' }, disperser: { mute: '{a} blocks your items' },
  glimmer_cape: { purge: '{a} removes it', reveal: '{a} reveals you' }, pipe: { purge: '{a} removes its shield' },
  consecrated_wraps: { purge: '{a} removes its shield' }, solar_crest: { purge: '{a} removes it' }, ghost: { purge: '{a} removes it' },
  silver_edge: { reveal: '{a} reveals you' }, invis_sword: { reveal: '{a} reveals you' },
};
// enemy item -> what it does to your own hero
const FIT_THREATS = {
  nullifier: { buff: 'removes your {a}' }, cyclone: { buff: 'removes your {a}' }, wind_waker: { buff: 'removes your {a}' },
  monkey_king_bar: { evasion: 'hits through your {a}' }, bloodthorn: { evasion: 'hits through your {a}' },
  silver_edge: { passive: 'turns off your {a}' }, spirit_vessel: { heal: 'cuts the healing of your {a}' }, skadi: { heal: 'cuts the healing of your {a}' },
  dust: { invisible: 'reveals your {a}' }, gem: { invisible: 'reveals your {a}' },
};
const FIT_AGREE = 0.05;     // winners buy it more (or less) against this hero: the lift counts from here
const FIT_RARE = 0.01;      // an item that fewer winners of your hero and position own is not offered
const FIT_FACT = 0.05;      // weight of a true fact that winners do not show, so it comes after those they do
const FIT_BRAKE = 0.9;      // five enemies together move a share a little less than the sum of each (checked on newer games)

const fitOdds = (x) => Math.log(x / (1 - x)), fitShare = (z) => 1 / (1 + Math.exp(-z));
const fitText = (t, a, h) => t.replace('{a}', a || '').replace('{h}', h || '');
function fitLift(fit, item, pos) { const l = fit && fit.l && fit.l[item]; return Array.isArray(l) ? l[+pos >= 4 ? 1 : 0] : l || 0; }

// Reasons an enemy hero gives for (table = FIT_ANSWERS) or against (FIT_SPOILS) an item: [{ text, ability, needs }]
function fitReasons(table, item, enemy) {
  const say = table[item], out = [];
  if (!say || !enemy.fit) return out;
  for (const [what, ability, needs] of enemy.fit.f || []) if (say[what]) out.push({ what, text: fitText(say[what], ability, enemy.hero), ability, needs });
  // Attacks only count for a core enemy; what needs no upgrade comes first
  return out.filter((r) => r.what !== 'attacks' || +enemy.pos <= 3).sort((a, b) => !!a.needs - !!b.needs);
}

// The counters, best first: [{ item, share, usual, extra, why: [{ hero, text, needs, agree }], bad: [...] }].
// me = { pos, fit }, enemies = [{ hero, pos, fit }].
// extra = how many more winners of your hero and position buy it against this draft: an item must fit you and them.
function fitCounters(me, enemies) {
  const usual = (me.fit && me.fit.u && me.fit.u[String(me.pos)]) || {}, out = [];
  for (const [item, share] of Object.entries(usual)) {
    if (share < FIT_RARE || !FIT_ANSWERS[item]) continue;
    let z = 0, facts = 0; const why = [], bad = [];
    for (const e of enemies) {
      const good = fitReasons(FIT_ANSWERS, item, e), harm = fitReasons(FIT_SPOILS, item, e), l = fitLift(e.fit, item, e.pos);
      const now = good.some((r) => !r.needs);
      if (good.length) why.push({ hero: e.hero, ...good[0], more: good.slice(1), agree: l >= FIT_AGREE, lift: l });
      if (harm.length) bad.push({ hero: e.hero, ...harm[0], agree: l <= -FIT_AGREE, lift: l });
      if ((now && l > 0) || (harm.length && l < 0)) z += l;      // a number without a fact behind it is left out
      if (now) facts++;
    }
    if (!why.length) continue;
    const here = fitShare(fitOdds(Math.min(0.98, share)) + z * FIT_BRAKE), extra = here - share;
    why.sort((a, b) => b.lift - a.lift);
    out.push({ item, usual: share, share: here, extra, why, bad, score: extra + FIT_FACT * share * facts });
  }
  return out.sort((a, b) => b.score - a.score);
}

// Items to be careful with: yours (own = item keys) that an enemy hero spoils, and enemy items that hurt your hero
// (theirs = item keys the enemies have or likely have). [{ item, hero or null, text, needs }]
// A hero that blocks all your items (Doom) gets one line of its own with item null.
function fitCareful(me, enemies, own, theirs) {
  const out = [];
  for (const item of own) for (const e of enemies) {
    const r = fitReasons(FIT_SPOILS, item, e).filter((x) => x.what !== 'mute')[0];
    if (r && fitLift(e.fit, item, e.pos) < 0) out.push({ item, hero: e.hero, text: r.text, needs: r.needs, lift: fitLift(e.fit, item, e.pos) });
  }
  out.sort((a, b) => a.lift - b.lift);
  const seen = new Set();
  for (const item of theirs) for (const [what, ability, needs] of (me.fit && me.fit.f) || []) {
    const say = FIT_THREATS[item] && FIT_THREATS[item][what];
    if (say && !needs && !seen.has(item)) { seen.add(item); out.push({ item, hero: null, text: fitText(say, ability), needs: null }); }
  }
  for (const e of enemies) { const m = ((e.fit && e.fit.f) || []).find(([what]) => what === 'mute'); if (m) out.push({ item: null, hero: e.hero, text: `${m[1]} blocks your items`, needs: m[2] }); }
  return out;
}

if (typeof module !== 'undefined') module.exports = { fitCounters, fitCareful, fitReasons, fitLift, FIT_ANSWERS, FIT_SPOILS, FIT_THREATS };
