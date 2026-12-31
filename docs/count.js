// What people use on the site: short names, added up at GoatCounter (free, no cookies), with "phone/" or "computer/"
// in front. Counted: each click on a button, link or menu, and once per visit: the language, the how-manyth visit it is,
// 1, 5 and 15 minutes on the site and on each tab, a full draft, a review shown, a live game connected, won or lost.
// Sent: only a name from this file. Never a draft, a match ID, a pairing code or anything you type, and nothing that
// says who somebody is: the number of the visit stays in the browser, "visit-3" is all that leaves it.
// Privacy page: "Do not count me" (localStorage nocount) stops all of it.
const COUNT_AT = 'https://itemancer.goatcounter.com/count';
// The first line that fits gives the name, so the last one (all links) is the rest. tests/browser/clicks.js: every button must have one
const COUNTED = [
  ['[data-view]', (e) => `tab-${e.dataset.view}`], ['[data-midway]', (e) => `midway-${e.dataset.midway.replace('npc_dota_hero_', '')}`],
  ['#share', 'share'], ['#retryData', 'try-again'], ['#midwayReload', 'midway-refresh'], ['#evOpen', 'event-screen'], ['#evFull', 'event-full-page'], ['#evHero', 'event-change-hero'], ['[data-build]', (e) => `event-build-${+e.dataset.build + 1}`],
  // the draft
  ['#photoUse', 'use-this-draft'], ['#photoScreenBtn', 'read-my-screen'], ['#photoBtn', 'fill-from-screenshot'], ['#photoCamBtn', 'take-photo'],
  ['#photoCancel', 'photo-cancel'], ['#photoMark', 'photo-mark-bar'], ['#photoRead', 'photo-read-bar'], ['.phero', 'photo-change-hero'], ['.me', 'photo-me'], ['.ptips > summary', 'photo-tips'],
  ['[data-pick]', 'pick-hero'], ['.hcell', 'pick-hero-done'], ['[data-attr]', 'pick-attribute'], ['#pickClear', 'pick-clear'], ['#pickClose', 'pick-close'], ['#pickSearch', 'pick-search'],
  // the build
  ['[data-style]', 'build-style'], ['[data-swap]', 'build-or-item'], ['[data-undo]', 'build-undo'], ['#countersMore', 'counters-more'], ['[data-likely]', 'enemy-item-seen'], ['[data-bought]', 'enemy-item-removed'],
  // live and review
  ['#lvSpeak', (e) => `spoken-tips-${e.checked ? 'on' : 'off'}`], ['#lcGame', 'game-screen'], ['#gsFull', 'game-full-page'], ['#gsSpeak', 'game-spoken-tips'], ['#lcShow', 'live-open-build'], ['#lvDraft', 'live-open-build'], ['#lvCfgBtn', 'live-config-file'], ['#lvForm button', 'live-connect'], ['#lvCode', 'live-code'], ['#lvPair summary', 'live-by-hand'],
  ['a[href^="http://127.0.0.1"]', 'live-helper-page'], ['a[href^="https://apps.microsoft.com/"]', 'microsoft-store'],
  ['[data-livereview]', 'live-review'], ['#rvForm button', 'review-match'], ['#rvId', 'review-id'], ['.where > summary', 'review-where-id'], ['[data-rv]', 'review-player'], ['[data-match]', 'review-other-match'], ['[data-recheck]', 'review-check-again'],
  ['#midwayView .card > details > summary', 'midway-recipes'],
  // questions, feedback, links
  ['details > summary', (e) => `question-${e.parentElement.dataset.q || e.parentElement.id || 'other'}`],
  ['[data-feedback]', (e) => `feedback-${e.dataset.feedback}`], ['a[href*="/issues"]', 'feedback-link'],
  ['a[href$="#new"]', 'whats-new'], ['a[href^="faq.html"]', 'faq'], ['a[href^="privacy.html"]', 'privacy'], ['a[href="./"]', 'back-to-site'], ['a[href^="#"]', 'faq-chapter'],
  ['a[href]', (e) => `link-${e.hostname}`],
];
const CHANGED = [['#rank', 'rank'], ['#lang', 'language-menu'], ['.slot select', 'position'], ['#likelyAt', 'enemy-items-minute'], ['#boughtAdd', 'enemy-item-added'], ['.prow select', 'photo-position'], ['[data-slot]', 'review-position']];
const nameIn = (list, target) => { for (const [where, name] of list) { const e = target.closest(where); if (e) return typeof name === 'string' ? name : name(e); } return null; };
const clickName = (target) => nameIn(COUNTED, target);      // the name to count for a click on this element, or null
const changeName = (target) => nameIn(CHANGED, target);
const device = (touch) => (touch ? 'phone/' : 'computer/');   // a finger, not a mouse: phones and tablets

// ---- Visits. A new one starts after 30 minutes without the site.
const NEW_VISIT = 30 * 60 * 1000, STAYED = [1, 5, 15];
const visitGroup = (n) => (n < 4 ? String(n) : n < 10 ? '4-to-9' : '10-or-more');
const nextVisit = (old, now) => (old && now - old.last < NEW_VISIT ? { ...old, last: now } : { n: (old?.n || 0) + 1, last: now, sent: [], sec: {}, asked: old?.asked || false });
// Adds seconds to the site and the open tab: { visit, names } with the minutes that were just reached
function stay(visit, tab, seconds) {
  const sec = { ...visit.sec }, names = [];
  for (const [key, name] of [['all', 'stayed'], [tab, `on-${tab}`]]) {
    const before = sec[key] || 0; sec[key] = before + seconds;
    for (const m of STAYED) if (before < m * 60 && sec[key] >= m * 60) names.push(`${name}-${m}-min`);
  }
  return { visit: { ...visit, sec }, names };
}

if (typeof document !== 'undefined') {
  const store = { get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } } };
  // Real people on the real site only. On a test copy, or for a robot, the names are kept in window.counted for the checks
  const real = location.hostname === 'itemancer.github.io' && !navigator.webdriver;
  window.counted = [];
  const send = (name) => {
    if (store.get('nocount')) return;
    const p = device(matchMedia('(pointer: coarse)').matches) + name;
    if (!real) return void window.counted.push(p);
    navigator.sendBeacon?.(`${COUNT_AT}?${new URLSearchParams({ p, t: p, e: 'true', rnd: Math.random().toString(36).slice(2, 7) })}`);
  };
  let visit = null;                                   // not kept anywhere for people who do not want to be counted
  const load = () => { visit = nextVisit(store.get('visit') || visit, Date.now()); };
  const save = () => store.set('visit', visit);
  // Once per visit. key: when the same name may come again for another thing (the next match)
  window.countOnce = (name, key = name) => {
    if (store.get('nocount')) return;
    load();
    if (!visit.sent.includes(key)) { visit.sent.push(key); send(name); }
    save();
  };
  window.feedbackDone = () => { load(); visit.asked = true; save(); };
  const start = () => {
    if (store.get('nocount')) return;
    load(); const kept = save();
    if (kept) countOnce(`visit-${visitGroup(visit.n)}`);      // without storage every visit would look like the first
    if (typeof LANG !== 'undefined') countOnce(`language-${LANG.code}`);
  };
  start();
  const tab = () => (document.getElementById('game')?.open ? 'game' : ['build', 'review', 'live', 'midway'].find((v) => document.getElementById(v + 'View')?.hidden === false) || 'faq');
  window.countTime = (seconds) => {
    if (document.hidden || store.get('nocount')) return;      // only while the page is in front
    load();
    const now = stay(visit, tab(), seconds);
    visit = now.visit; save();
    now.names.forEach((n) => countOnce(n));
    // Visits 3 to 5: the feedback card (feedback.js), after a minute of use, until it is answered or closed
    if (visit.n >= 3 && visit.n <= 5 && !visit.asked && visit.sec.all >= 60) window.askFeedback?.();
  };
  setInterval(() => window.countTime(10), 10000);
  addEventListener('click', (ev) => {
    const t = ev.isTrusted && ev.target.closest && !ev.target.closest('select') && ev.target, name = t && clickName(t);
    if (name) send(name);
  }, true);
  addEventListener('change', (ev) => { const name = ev.isTrusted && changeName(ev.target); if (name) send(name); }, true);
}
if (typeof module !== 'undefined') module.exports = { clickName, changeName, COUNTED, CHANGED, device, visitGroup, nextVisit, stay };
