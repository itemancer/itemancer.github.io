// Three questions under each tab (read from faq.html, so every answer is written once) and the Share button.
// Uses helpers from index.html, review.js and midway.js: $, esc, draftHash, midwayHero.
(() => {
  const ASK = {   // tab -> ids of the answers in faq.html
    build: ['fill', 'little', 'win'],
    review: ['notload', 'missing', 'from'],
    live: ['noshow', 'allowed', 'which'],
    midway: ['midway-line', 'midway-high', 'midway-level'],
  };
  const views = Object.keys(ASK), openView = () => views.find((v) => !$(v + 'View').hidden);
  for (const v of views) $(v + 'View').insertAdjacentHTML('beforeend', `<section class="card ask" hidden><h2>Questions</h2><div></div><p><a href="faq.html#${v === 'build' ? 'builds' : v}">All questions</a> · <a href="https://github.com/itemancer/itemancer.github.io/issues/new" target="_blank" rel="noopener">Send feedback</a></p></section>`);

  // Loaded after the page is ready: nobody waits for the questions
  const load = async () => {
    const r = await fetch('faq.html').catch(() => null);
    if (!r || !r.ok) return;   // offline: the FAQ link stays in the top bar
    const faq = new DOMParser().parseFromString(await r.text(), 'text/html');
    for (const v of views) {
      const box = document.querySelector(`#${v}View > .ask`);
      for (const id of ASK[v]) {
        const q = faq.getElementById(id);
        if (!q) continue;
        q.dataset.q = id; q.removeAttribute('id'); q.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'));
        q.querySelectorAll('a[href^="#"]').forEach((a) => a.setAttribute('href', 'faq.html' + a.getAttribute('href')));
        box.querySelector('div').append(document.importNode(q, true));
      }
      box.hidden = false;
    }
  };
  if (document.readyState === 'complete') load(); else addEventListener('load', load);

  // The address to share. Never the Live one: it holds the code that shows your game.
  const link = () => {
    const page = location.origin + location.pathname, v = openView(), match = location.hash.match(/^#m=[\d,]+/);
    return v === 'review' && match ? page + match[0] : v === 'midway' && midwayHero() ? page + '#midway=' + midwayHero() : v === 'build' ? page + '#' + draftHash() : page + '#' + v;
  };
  $('share').addEventListener('click', async () => {
    const b = $('share'), url = link(), said = (t) => { b.textContent = t; setTimeout(() => { b.textContent = 'Share'; }, 2500); };
    if (navigator.share && matchMedia('(pointer:coarse)').matches) return navigator.share({ title: 'Itemancer', url }).catch(() => {});   // phones: their own share menu
    try { await navigator.clipboard.writeText(url); said('Link copied'); } catch { prompt(LANG.t('Copy this link:'), url); }
  });
})();
