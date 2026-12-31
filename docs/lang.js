// The page in Spanish or Russian. The other scripts write English; this one replaces it on the page, so they need no
// changes and an English visitor loads nothing more than this file.
// Texts: lang/<code>.js (ours) and lang/names-<code>.js (Valve's names of items, abilities and talents, tools/lang_names.py).
// A text that is in neither stays English. tests/browser/lang.js opens every tab and lists such texts.
//
// In a text, # stands for a number (#2 = the second one of the English text), {a} {b} {c} for a name or a text that is
// known here, which is translated by itself, {h} for heroes, which keep their names,
// {y} for a list of such things, and {x} for anything (a date, an error).
// <a>…</a> <b>…</b> stand for the elements inside a sentence, in their order in the English one.
const LANG_VERSION = 6;    // raise it when a file in lang/ changes
const LANGS = { en: 'English', es: 'Español', ru: 'Русский' };
const LANG = (() => {
  const NUM = /\d+(?:[.,:\u00a0\u202f]\d+)*/g;
  const self = { code: 'en', texts: {}, names: {}, heroes: [], miss: new Set(), t: (s) => s, find, start, more, date };
  let patterns = null, cache = new Map(), rest = [];      // rest: the pieces of a text that stayed English
  const made = new Set();          // our translations: the scripts put some into new texts (the name of the rank)

  // ---- One text
  const known = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null);
  function fill(v, nums) { let n = 0; return v.replace(/#(\d?)/g, (_, i) => nums[i ? i - 1 : n++] ?? ''); }
  function compile() {
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return Object.entries(self.texts).filter(([k]) => /\{\w\}/.test(k)).map(([k, v]) => {
      const holes = k.match(/\{\w\}|#/g);
      return { re: new RegExp('^' + k.split(/\{\w\}|#/).map((s, i) => esc(s) + (holes[i] ? (holes[i] === '#' ? `(${NUM.source})` : '((?:(?![.?] ).)+?)') : '')).join('') + '$'), holes, v, size: k.replace(/\{\w\}|#/g, '').length };
    }).sort((x, y) => y.size - x.size);   // the most exact sentence first
  }
  // What stands in a hole: its translation, or itself when it is a name (every big word starts with a capital), else null
  const NAME = /^(?:(?:[\p{Lu}\d+×][^\s]*|of|the|in|to|and|for|from|with|a|de|&)(?: |$))+$/u;
  const exact = (hole) => /[abc]/.test(hole);
  function part(s, hole) {
    if (hole === '{h}') return s.split(', ').every((x) => NAME.test(x)) ? s : null;
    if (exact(hole) && self.heroes.includes(s)) return self.names[s];       // 'Blocks Doom': the ability, not the hero
    const to = whole(s); if (to !== null) return to;
    if (hole === '{y}') for (const cut of ['; ', ' › ']) if (s.includes(cut)) return s.split(cut).map((x) => part(x, cut === '; ' ? hole : '{a}') ?? x).join(cut);
    const bits = find(s); if (bits !== null) return bits;
    if (NAME.test(s)) return s;
    if (s.includes(', ')) return all(s.split(', '), hole);
    if (hole === '{y}') rest.push(s);
    return exact(hole) ? null : s;
  }
  const all = (list, hole) => { const to = list.map((x) => part(x, hole)); return to.includes(null) ? null : to.join(', '); };
  // The translation of a text without spaces around it, or null
  function whole(s) {
    if (made.has(s) || self.heroes.includes(s)) return s;
    const nums = s.match(NUM) || [], key = s.replace(NUM, '#');
    const own = known(self.texts, key) ?? known(self.names, key);
    if (own !== null) return fill(own, nums);
    let m = s.match(/^(— |· )?(.+?)( ·)?$/);                           // a dash or a dot before or after a text
    if (m && (m[1] || m[3])) { const to = find(m[2]); if (to !== null) return (m[1] || '') + to + (m[3] || ''); }
    m = s.match(/^(.+) ×(\d+)$/);                                   // Iron Branch ×2
    if (m && find(m[1])) return `${find(m[1])} ×${m[2]}`;
    m = s.match(/^(\d+) (.+?)(es|s)$/);                                 // 2 Iron Branches, as the spoken tips say it
    if (m) { const one = known(self.names, m[2] + (m[3] === 'es' ? '' : m[3])) ?? known(self.names, m[2]) ?? known(self.names, m[2] + 'e'); if (one) return `${m[1]} ${one}`; }
    for (const p of patterns ??= compile()) {
      const g = s.match(p.re);
      if (!g) continue;
      const n = [], w = {}, before = rest.length;
      p.holes.forEach((h, i) => { if (h === '#') n.push(g[i + 1]); else { w[h] = part(g[i + 1], h); if (exact(h) && rest.length > before) w[h] = null; } });
      if (Object.values(w).includes(null)) { rest.length = before; continue; }      // not this sentence after all
      return fill(p.v, n).replace(/\{\w\}/g, (h) => w[h] ?? h);
    }
    return null;
  }
  function find(s) {
    if (!s) return null;
    const one = whole(s);
    if (one !== null) return one;
    // Several texts in one. Sentences first try to stay together: 'Get a new one (No helper? Set up by hand), then …' is one text
    for (const cut of [' · ', ' ', ' + ']) {
      const bits = cut === ' ' ? s.match(/.+?[.!?…](?= \S|$)|.+$/g).map((x) => x.trim()) : s.split(cut), to = [];   // no look-behind: older iPhones do not know it
      if (bits.length < 2) continue;
      let some = false; const english = [];
      for (let i = 0; i < bits.length;) {
        let end = cut === ' ' ? bits.length : i + 1, got = null;
        for (; end > i + 1; end--) { got = whole(bits.slice(i, end).join(' ')); if (got !== null) break; }
        got ??= find(bits[i]);
        if (got !== null) some = true; else if (!NAME.test(bits[i])) english.push(bits[i]);
        to.push(got ?? bits[i]); i = end;
      }
      if (some) { rest.push(...english); return to.join(cut); }
    }
    const list = s.includes(', ') ? s.split(', ') : [];                 // a list of names
    return list.some((x) => find(x) !== null) ? all(list, '{y}') : null;
  }
  function t(s) {
    if (!/\p{L}/u.test(s) || /^https?:/.test(s)) return s;      // no words, or an address (the QR code has one as its title)
    if (cache.has(s)) return cache.get(s);
    rest = [];
    const core = s.trim().replace(/\s+/g, ' '), to = find(core), out = to === null ? s : s.match(/^\s*/)[0] + to + s.match(/\s*$/)[0];
    if (to !== null) made.add(to);
    for (const x of to === null ? [core] : rest) if (!NAME.test(x)) self.miss.add(x);
    if (cache.size > 5000) { cache = new Map(); made.clear(); }
    cache.set(s, out);
    return out;
  }

  // ---- The page
  const RICH = 'p,li,summary,h2,h3,label,footer,span,div.sub';
  const ATTRS = ['title', 'placeholder', 'aria-label'];
  const done = new WeakMap();      // text node -> the text we wrote: not to be translated again
  // A sentence with elements inside, as one text: 'Click <a>Read my screen</a> …'
  function code(el, list) {
    let s = '';
    for (const c of el.childNodes) {
      if (c.nodeType === 3) s += c.data;
      else if (c.nodeType === 1) { const l = String.fromCharCode(97 + list.length); list.push(c); s += `<${l}>${code(c, list)}</${l}>`; }
    }
    return s;
  }
  function rich(el) {
    if (!el.firstElementChild || el.childElementCount > 20) return;
    const list = [], raw = code(el, list).trim().replace(/\s+/g, ' ');
    if (list.length > 26 || !/[^\s<>/a-z]/i.test(raw.replace(/<\/?[a-z]>/g, '')) && !/\p{L}/u.test(raw.replace(/<\/?[a-z]>/g, ''))) return;
    const to = known(self.texts, raw.replace(NUM, '#'));
    if (to === null) return;
    const stack = [el];
    for (const x of [el, ...list]) if (x === el || x.firstChild) x.replaceChildren();
    for (const bit of fill(to, raw.match(NUM) || []).split(/(<\/?[a-z]>)/)) {
      if (/^<[a-z]>$/.test(bit)) { const x = list[bit.charCodeAt(1) - 97]; stack.at(-1).append(x); stack.push(x); }
      else if (/^<\//.test(bit)) stack.pop();
      else if (bit) { const n = document.createTextNode(bit); done.set(n, bit); stack.at(-1).append(n); }
    }
  }
  function one(n) {
    if (done.get(n) === n.data || !n.parentElement || /^(SCRIPT|STYLE|CODE|TEXTAREA)$/.test(n.parentElement.tagName)) return;
    const o = n.parentElement;
    if (o.tagName === 'OPTION' && !o.hasAttribute('value')) o.value = o.text;   // the scripts read the English name from it
    const to = t(n.data);
    if (to !== n.data) n.data = to;
    done.set(n, n.data);
  }
  function attrs(el) { for (const a of ATTRS) { const v = el.getAttribute(a); if (v) { const to = t(v); if (to !== v) el.setAttribute(a, to); } } }
  function sweep(root) {
    if (root.nodeType === 3) return one(root);
    if (root.nodeType !== 1) return;
    for (const el of [root, ...root.querySelectorAll('*')]) { if (el.matches(RICH)) rich(el); attrs(el); }
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) one(w.currentNode);
  }

  // Texts that only one tab needs (lang/midway-es.js): loaded when it opens, so nobody else waits for them
  function more(name) {
    if (self.code === 'en') return null;
    return new Promise((ok) => {
      const s = document.createElement('script'); s.src = `lang/${name}-${self.code}.js?v=${LANG_VERSION}`;
      s.onload = s.onerror = () => { patterns = null; cache = new Map(); ok(); };      // not there: the texts stay English
      document.head.append(s);
    });
  }
  // In Russian with numbers only: '30 дек. 2026 г.' has dots that look like the end of a sentence
  function date(d, time) { return d.toLocaleString(self.code === 'en' ? [] : self.code, { dateStyle: self.code === 'ru' ? 'short' : 'medium', ...(time && { timeStyle: 'short' }) }); }

  function start() {               // after the fixed part of the page, before the other scripts
    if (self.code === 'en') return;
    try { document.title = t(document.title); sweep(document.body); } finally { document.documentElement.classList.remove('lang-wait'); }   // never leave the page hidden
    const look = new MutationObserver((all) => {
      for (const r of all) {
        if (!r.target.isConnected) continue;
        if (r.type === 'attributes') attrs(r.target);
        else if (r.type === 'characterData') one(r.target);
        else { if (r.addedNodes.length && r.target.matches?.(RICH)) rich(r.target); r.addedNodes.forEach((n) => n.isConnected && sweep(n)); }
      }
      look.takeRecords();          // what we just changed ourselves
    });
    look.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }

  if (typeof document !== 'undefined') {
    // ?lang=es in a link, else what the visitor chose before, else the language of the browser
    const has = (c) => (Object.prototype.hasOwnProperty.call(LANGS, c) ? c : null);
    let saved = null, asked = has(new URLSearchParams(location.search).get('lang'));
    try { if (asked) localStorage.setItem('lang', asked); saved = localStorage.getItem('lang'); } catch { /* no storage */ }
    self.code = asked || has(saved) || has((navigator.language || '').slice(0, 2).toLowerCase()) || 'en';
    if (self.code !== 'en') {
      self.t = t;
      document.documentElement.lang = self.code; document.documentElement.classList.add('lang-wait');
      // Our own translation: the browser must not translate it again. Chrome turned it back into English on every tab (IT-102).
      // The English page stays open to it, for all the languages that we do not have.
      document.documentElement.translate = false; document.documentElement.classList.add('notranslate');
      document.write('<meta name="google" content="notranslate">');
      const cyr = [400, 500, 700].map((w) => `@font-face{font-family:"Alegreya Sans";font-weight:${w === 500 ? '500 600' : w};font-display:swap;src:url(fonts/alegreya-sans-cyrillic-${w}-normal.woff2) format("woff2");unicode-range:U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116}`).join('');
      // Written, not added: these files must be here before the page is drawn, or English would flash first
      document.write(`<style>.lang-wait body{visibility:hidden}${self.code === 'ru' ? cyr + ':root{--head:"Alegreya Sans",sans-serif!important}h1,h2{font-family:"Alegreya Sans",sans-serif!important;font-weight:700!important}' : ''}</style>` +
        ['', 'names-'].map((n) => `<script src="lang/${n}${self.code}.js?v=${LANG_VERSION}"><\/script>`).join(''));
    }
    document.addEventListener('change', (ev) => {
      if (ev.target.id !== 'lang') return;
      try { localStorage.setItem('lang', ev.target.value); } catch { /* no storage: the address keeps it */ }
      const to = new URL(location.href); to.searchParams.delete('lang');
      try { if (localStorage.getItem('lang') !== ev.target.value) throw 0; } catch { to.searchParams.set('lang', ev.target.value); }
      if (to.href === location.href) location.reload(); else { history.replaceState(history.state, '', to); location.reload(); }
    });
    // The menu: its own names are never translated
    // On the page itself the letters stand there and the menu lies over them, see-through (index.html); FAQ and Privacy show the menu
    self.menu = () => document.write(`<span class="lang"><b aria-hidden="true">${self.code.toUpperCase()}</b><select id="lang" title="Language" aria-label="Language">${Object.entries(LANGS).map(([c, n]) => `<option value="${c}"${c === self.code ? ' selected' : ''}>${n}</option>`).join('')}</select></span>`);
  }
  if (typeof document === 'undefined') self.t = t;      // the tests
  return self;
})();
if (typeof module !== 'undefined') module.exports = { LANG };
