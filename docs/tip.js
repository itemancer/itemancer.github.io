// Small info card on hover (mouse) or tap (phone), instead of the browser's plain tooltip.
// An element carries data-tip = JSON { t: title, i: picture address, r: [[label, value, 'up' | 'down' | '']], n: note, w: 1 }.
// ways: how to build an item, one row per way: [[{ i: picture, n: name }, ...], ...]; recipe: its price.
// sub: parts of it that must be built too: [{ t: name, ways, recipe }, ...].
// Kept short on purpose: at most 5 rows, only what the page does not already show there. w: long values wrap.
const tipAttr = (t) => `data-tip="${esc(JSON.stringify({ ...t, r: (t.r || []).filter(Boolean).slice(0, 5) }))}"`;
// The rows of one recipe. When every way is the same part twice (two Bracers), all ways fit in one row.
const recipeRows = ({ ways, recipe }) => {
  const part = (p, n) => `<span><img src="${esc(p.i)}" alt="">${n > 1 ? n + ' × ' : ''}${esc(p.n)}</span>`, or = '<em>or</em>';
  const twins = ways.length > 1 && ways.every((w) => w.every((p) => p.n === w[0].n));
  return `<div class="tw">${twins ? `<div>${ways.map((w) => part(w[0], w.length)).join(or)}</div>` : ways.map((w) => `<div>${w.map((p) => part(p)).join('<i>+</i>')}</div>`).join(or)}${recipe ? `<div class="trc">+ ${esc(recipe)}</div>` : ''}</div>`;
};
(() => {
  const box = Object.assign(document.createElement('div'), { id: 'tip', hidden: true });
  box.setAttribute('role', 'tooltip');
  document.body.append(box);
  let on = null, timer = 0;
  const hide = () => { clearTimeout(timer); on = null; box.hidden = true; };
  function show(el) {
    const t = JSON.parse(el.dataset.tip);
    on = el;
    window.countOnce?.('info-cards');
    box.className = t.w || t.ways ? 'w' : '';
    box.innerHTML = `<div class="tt">${t.i ? `<img src="${esc(t.i)}" alt="">` : ''}<b>${esc(t.t)}</b></div>` +
      t.r.map(([l, v, c]) => `<div class="tr"><span>${esc(l)}</span><b class="${c || ''}">${esc(v)}</b></div>`).join('') + (t.ways ? recipeRows(t) : '') + (t.n ? `<p>${esc(t.n)}</p>` : '') + (t.sub || []).map((p) => `<h4>${esc(p.t)}</h4>${recipeRows(p)}`).join('');
    box.hidden = false;
    const a = el.getBoundingClientRect(), b = box.getBoundingClientRect(), gap = 8;
    const x = Math.max(gap, Math.min(innerWidth - b.width - gap, a.left + a.width / 2 - b.width / 2));
    box.style.left = x + 'px';
    box.style.top = (a.top - b.height - gap >= gap ? a.top - b.height - gap : Math.min(innerHeight - b.height - gap, a.bottom + gap)) + 'px';
  }
  document.addEventListener('pointerover', (ev) => {
    if (ev.pointerType === 'touch') return;
    const el = ev.target.closest('[data-tip]');
    if (el === on) return;
    hide();
    if (el) timer = setTimeout(() => { if (el.isConnected) show(el); }, 120);
  });
  document.addEventListener('click', (ev) => {         // phones: tap shows, a tap anywhere else hides
    const el = ev.target.closest('[data-tip]'), was = on;
    hide();
    if (el && el !== was && !ev.target.closest('button, a, select, summary') && matchMedia('(hover: none)').matches) show(el);
  });
  document.addEventListener('focusin', (ev) => { const el = ev.target.closest('[data-tip]'); if (el && el.matches(':focus-visible')) { hide(); show(el); } });   // keyboard
  document.addEventListener('focusout', hide);
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') hide(); });
  addEventListener('scroll', hide, { passive: true, capture: true });
  new MutationObserver(() => { if (on && !on.isConnected) hide(); }).observe(document.body, { childList: true, subtree: true });   // a live update redrew the card
})();
