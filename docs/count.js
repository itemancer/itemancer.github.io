// Which parts of the site people use: one short name per click, added up at GoatCounter (free, no cookies),
// with "phone/" or "computer/" in front. Three things that are not a click call countOnce(): the draft has all
// 5 enemies, a match review is shown, a live game is connected. Each counts once per visit.
// Sent: only a name from this file. Never a draft, a match ID, a pairing code or anything you type.
const COUNT_AT = 'https://itemancer.goatcounter.com/count';
const COUNTED = [
  ['[data-view]', (e) => `tab-${e.dataset.view}`],
  ['[data-midway]', (e) => `midway-${e.dataset.midway.replace('npc_dota_hero_', '')}`],
  ['#share', 'share'],
  ['#photoUse', 'use-this-draft'], ['#photoScreenBtn', 'read-my-screen'], ['#photoBtn', 'fill-from-screenshot'], ['#photoCamBtn', 'take-photo'],
  ['a[href^="https://apps.microsoft.com/"]', 'microsoft-store'], ['a[href^="faq.html"]', 'faq'],
];
function clickName(target) {   // the name to count for a click on this element, or null
  for (const [where, name] of COUNTED) { const e = target.closest(where); if (e) return typeof name === 'string' ? name : name(e); }
  return null;
}
const device = (touch) => (touch ? 'phone/' : 'computer/');   // a finger, not a mouse: phones and tablets
// Real clicks on the real site only: not on a test copy, not by a robot, not by the page's own code
if (typeof document !== 'undefined' && location.hostname === 'itemancer.github.io' && !navigator.webdriver) {
  const send = (name) => { const p = device(matchMedia('(pointer: coarse)').matches) + name; navigator.sendBeacon?.(`${COUNT_AT}?${new URLSearchParams({ p, t: p, e: 'true', rnd: Math.random().toString(36).slice(2, 7) })}`); };
  const sent = new Set();
  window.countOnce = (name) => { if (!sent.has(name)) { sent.add(name); send(name); } };
  addEventListener('click', (ev) => {
    const name = ev.isTrusted && ev.target.closest && clickName(ev.target);
    if (name) send(name);
  }, true);
}
if (typeof module !== 'undefined') module.exports = { clickName, COUNTED, device };
