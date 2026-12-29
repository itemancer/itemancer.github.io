// Which parts of the site people use: one short name per click, added up at GoatCounter (free, no cookies).
// Sent: only a name from this list. Never a draft, a match ID, a pairing code or anything you type.
const COUNT_AT = 'https://itemancer.goatcounter.com/count';
const COUNTED = [
  ['[data-view]', (e) => `tab-${e.dataset.view}`],
  ['[data-midway]', (e) => `midway-${e.dataset.midway.replace('npc_dota_hero_', '')}`],
  ['#photoUse', 'use-this-draft'], ['#photoScreenBtn', 'read-my-screen'], ['#photoBtn', 'fill-from-screenshot'], ['#photoCamBtn', 'take-photo'],
  ['a[href^="https://apps.microsoft.com/"]', 'microsoft-store'], ['a[href^="faq.html"]', 'faq'],
];
function clickName(target) {   // the name to count for a click on this element, or null
  for (const [where, name] of COUNTED) { const e = target.closest(where); if (e) return typeof name === 'string' ? name : name(e); }
  return null;
}
// Real clicks on the real site only: not on a test copy, not by a robot, not by the page's own code
if (typeof document !== 'undefined' && location.hostname === 'itemancer.github.io' && !navigator.webdriver) {
  addEventListener('click', (ev) => {
    const name = ev.isTrusted && ev.target.closest && clickName(ev.target);
    if (name) navigator.sendBeacon?.(`${COUNT_AT}?${new URLSearchParams({ p: name, t: name, e: 'true', rnd: Math.random().toString(36).slice(2, 7) })}`);
  }, true);
}
if (typeof module !== 'undefined') module.exports = { clickName, COUNTED };
