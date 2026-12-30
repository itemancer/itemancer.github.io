// The small card "Did the build help you?" on visits 3 to 5, after a minute of use (count.js decides when).
// Only the answer is counted ("feedback-yes"). It never comes back after an answer or the ✕.
window.askFeedback = () => {
  // Not over a running live game, an open window or a hidden page
  if (document.getElementById('feedback') || document.querySelector('dialog[open]') || window.liveNow?.(state.you.hero)) return;
  const box = Object.assign(document.createElement('section'), { id: 'feedback', innerHTML: `<p><b>Did the build help you?</b></p>
    <div><button class="chip" data-feedback="yes">Yes</button><button class="chip" data-feedback="a-little">A little</button><button class="chip" data-feedback="no">No</button></div>
    <button class="x" data-feedback="closed" aria-label="Close">✕</button>` });
  box.setAttribute('aria-label', 'Feedback');
  box.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-feedback]'); if (!b) return;
    window.feedbackDone();
    if (b.dataset.feedback === 'closed') return box.remove();
    box.innerHTML = `<p><b>Thank you!</b> <a href="https://github.com/itemancer/itemancer.github.io/issues/new" target="_blank" rel="noopener">Tell us more</a></p><button class="x" data-feedback="closed" aria-label="Close">✕</button>`;
  });
  document.body.append(box);
  window.countOnce('feedback-shown');
};
