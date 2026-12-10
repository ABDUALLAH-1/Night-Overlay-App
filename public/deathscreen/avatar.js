// Replaces the skull with the player's Roblox avatar (the Lua side sends { action: "setAvatar", url }) and drives a few
// animation states (timer tick, last-30-seconds urgency). The original UI bundle is untouched apart from the skull image.
(() => {
  let url = null; // null = not received yet, false = none found, string = image url
  const SIL = '<svg viewBox="0 0 200 200"><defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8a8f9c"/><stop offset="1" stop-color="#1b1d24"/></linearGradient></defs><circle cx="100" cy="70" r="40" fill="url(#sg)"/><path d="M26 192c4-48 38-68 74-68s70 20 74 68z" fill="url(#sg)"/></svg>';
  const q = (s) => document.querySelector(s);

  function paint() {
    const st = q('.avatar-stage');
    if (!st) return;
    const main = st.querySelector('.main');
    if (url === null) { st.dataset.state = 'loading'; return; }
    if (url === false) { st.dataset.state = 'none'; return; }
    st.querySelectorAll('img').forEach((i) => { if (i.getAttribute('src') !== url) i.src = url; });
    main.onload = () => { st.dataset.state = 'ready'; };
    main.onerror = () => { st.dataset.state = 'none'; };
    if (main.complete && main.naturalWidth) st.dataset.state = 'ready';
  }

  function build(ds) {
    const st = document.createElement('div');
    st.className = 'avatar-stage';
    st.innerHTML = `<div class="avatar-wrap"><div class="avatar-sil">${SIL}</div><img class="avatar-img main" alt="" draggable="false"><img class="avatar-img g g1" alt=""><img class="avatar-img g g2" alt=""></div><div class="avatar-scan"></div><div class="avatar-band"></div><div class="avatar-vig"></div>`;
    ds.prepend(st);
    const skull = ds.querySelector('.skull-image');
    if (skull) skull.remove();
    paint();
  }

  let timerId = null, lastSecs = -1;
  function watch() {
    const ds = q('.deathscreen');
    if (!ds) { clearInterval(timerId); timerId = null; lastSecs = -1; return; }
    const d = [...ds.querySelectorAll('.timer-bg .timer-text')].map((e) => e.textContent.trim()).join('');
    if (d.length !== 4) return;
    const secs = parseInt(d.slice(0, 2), 10) * 60 + parseInt(d.slice(2), 10);
    ds.classList.toggle('urgent', secs <= 30);
    if (secs !== lastSecs) {
      lastSecs = secs;
      const t = ds.querySelector('.timer');
      if (t) { t.classList.remove('tick'); void t.offsetWidth; t.classList.add('tick'); }
    }
  }

  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.action !== 'setAvatar') return;
    url = typeof d.url === 'string' && d.url ? d.url : false;
    paint();
  });

  new MutationObserver(() => {
    const ds = q('.deathscreen');
    if (!ds) { url = url === false ? null : url; return; }
    if (!ds.querySelector('.avatar-stage')) build(ds);
    if (!timerId) timerId = setInterval(watch, 200);
  }).observe(document.body, { childList: true, subtree: true });
})();
