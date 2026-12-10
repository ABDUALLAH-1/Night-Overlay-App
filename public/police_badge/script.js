// Page logic (same message format as the old UI: { type: 'displayBadge', data: { name, rank, photo } }; photo = image url)
(() => {
  const $ = (id) => document.getElementById(id);
  const q = new URLSearchParams(location.search);
  let cfg = { strings: {}, badgeShowTime: 5000 }, player = null, hideTimer, leaveTimer, toastTimer;
  const t = (k) => cfg.strings[k] ?? k;

  const fit = () => document.documentElement.style.setProperty('--s', Math.min(1, innerWidth / 760, innerHeight / 720));
  addEventListener('resize', fit); fit();

  function toast(text, error) {
    const el = $('toast');
    el.textContent = text; el.className = 'show' + (error ? ' error' : '');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.className = ''; }, 3500);
  }

  let run = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function showBadge(d, ms) {
    ms = ms || cfg.badgeShowTime;
    const me = ++run;
    clearTimeout(hideTimer); clearTimeout(leaveTimer);
    $('name').textContent = d.name ?? '';
    $('rank').textContent = d.rank ?? '';
    const photo = $('background-img');
    photo.onerror = () => { photo.onerror = null; photo.src = 'img/none.png'; }; // no Roblox photo -> default silhouette
    photo.src = 'img/none.png';
    let late = null;
    if (d.photo) { // let the Roblox face load first (max 0.9 s) so it does not pop in after the badge opened
      const img = new Image();
      late = new Promise((res) => { img.onload = () => res(true); img.onerror = () => res(false); img.src = d.photo; });
      const ok = await Promise.race([late, sleep(900).then(() => null)]);
      if (me !== run) return;
      if (ok) { photo.src = d.photo; late = null; }
    }
    const stage = $('stage');
    stage.classList.remove('show', 'leaving'); void stage.offsetWidth; // restart the animations
    $('progress').querySelector('i').style.animationDuration = `${ms}ms`;
    stage.classList.add('show');
    hideTimer = setTimeout(hideBadge, ms);
    if (late) late.then((ok) => { if (ok && me === run) photo.src = d.photo; });
  }
  function hideBadge() {
    clearTimeout(hideTimer);
    const stage = $('stage');
    if (!stage.classList.contains('show')) return;
    stage.classList.add('leaving');
    leaveTimer = setTimeout(() => { stage.classList.remove('show', 'leaving'); if (window.parent && window.parent !== window) window.parent.postMessage({ action: 'badgeHidden' }, '*'); }, 380);
  }

  async function api(path, body) {
    try {
      const r = await fetch(`/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, player }) });
      return { ok: r.ok, ...(await r.json().catch(() => ({}))) };
    } catch { return { ok: false, error: 'server_error' }; }
  }

  async function onShow() {
    const r = await api('badge/show');
    if (r.ok || r.error === 'busy') return; // already showing: ignore, like before
    toast(t(r.error === 'not_police' ? 'not_police' : 'not_now'), true);
  }

  // ---- live badges (yours and the ones officers show near you) ----
  function connect() {
    const es = new EventSource(`/api/events?player=${encodeURIComponent(player)}`);
    es.addEventListener('badge', (e) => { const d = JSON.parse(e.data); showBadge(d, d.duration); });
  }

  // a page that embeds this one can drive it: postMessage({ action: 'showBadge' }) or postMessage({ type: 'displayBadge', data })
  addEventListener('message', (e) => {
    const m = e.data;
    if (!m) return;
    if (m.type === 'displayBadge' && m.data) showBadge(m.data);
    else if (m.action === 'showBadge' && player) onShow();
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') hideBadge(); });

  (async () => {
    const lang = q.get('lang');
    try { cfg = await (await fetch(`/api/config${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`)).json(); } catch { /* keep defaults */ }
    $('progress-label').textContent = t('progress_label');
    player = q.get('player') || cfg.demoPlayerId;
    if (!player) return;
    connect();
    if (q.get('controls') === '0') return;
    $('btn-show').onclick = onShow;
    try {
      const me = await (await fetch(`/api/me?player=${encodeURIComponent(player)}`)).json();
      $('who-name').textContent = me.name || 'Unknown player';
      $('who-rank').textContent = me.rank || '';
      if (me.photo) new Image().src = me.photo; // warm the cache: the first badge opens instantly
    } catch { /* ignore */ }
    $('dock').hidden = false;
  })();
})();
