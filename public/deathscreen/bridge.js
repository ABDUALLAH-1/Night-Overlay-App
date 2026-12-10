// Glue between the page and the death screen UI. There is no name box: the screen opens for a player id
// (`/?player=<id>`, or the demo player from server/config.js) and the avatar comes from the data on the server.
(() => {
  const realFetch = window.fetch.bind(window);
  const params = new URLSearchParams(location.search);
  const post = (m) => window.postMessage(m, '*');
  let playerId = null, running = false, panel, note, toastEl, toastTimer;

  const DEFAULT_CONFIG = {
    locales: {
      header: {
        title: 'you are',
        subtitle: 'unconscious',
        description: 'You must decide whether to wait for help or confront the possibility of death. The choice is yours!',
      },
      buttons: { callEmergency: 'call emergency', faceDeath: 'face death' },
    },
    soundVolume: 0.35,
    mainTimer: 300, // 5:00 minutes (300 seconds) mandatory
    faceDeathTimer: 300, // 5:00 minutes (disabled until 5:00 min ends)
  };

  const say = (text) => {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.className = 'ds-toast show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { if (toastEl) toastEl.className = 'ds-toast'; }, 4000);
  };

  function show(id, customAvatarUrl) {
    if (running || !id) return;
    playerId = String(id);
    running = true;
    if (panel) panel.hidden = true;

    // Use passed avatar URL, or Roblox official headshot thumbnail CDN
    const resolvedAvatar =
      customAvatarUrl ||
      `https://www.roblox.com/headshot-thumbnail/image?userId=${encodeURIComponent(playerId)}&width=420&height=420&format=png`;

    post({ action: 'toggleDeathscreen', showDeathscreen: true });
    post({ action: 'setAvatar', url: resolvedAvatar });
  }

  function finish(label) {
    running = false;
    post({ action: 'toggleDeathscreen', showDeathscreen: false });
    notifyParent(label);
    if (window.parent === window && panel && note) {
      note.textContent = label === 'faceDeath' ? 'You chose to face death and respawned.' : 'Time ran out, you respawned.';
      panel.hidden = false;
    }
  }

  // tell the page that embeds this one (iframe) what the player did
  const notifyParent = (event) => {
    try {
      if (window.parent !== window) {
        window.parent.postMessage({ source: 'deathscreen', event, playerId }, '*');
      }
    } catch { /* ignore */ }
  };

  // the UI reports its button clicks to /api/ui: add the player id and react with graceful offline fallback
  window.fetch = async (resource, init) => {
    const urlStr = typeof resource === 'string' ? resource : resource?.url || '';

    try {
      if (urlStr.includes('/api/ui') && init && init.body) {
        const body = JSON.parse(init.body);

        if (body.label === 'initData') {
          try {
            const remoteRes = await realFetch(resource, init);
            if (remoteRes.ok) return remoteRes;
          } catch {
            // fallback if local/remote backend is offline
          }
          return new Response(JSON.stringify(DEFAULT_CONFIG), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        body.player = playerId;
        notifyParent(body.label);
        if (body.label === 'callEmergency') say('Emergency services have been called');
        if (body.label === 'faceDeath' || body.label === 'timeExpired') setTimeout(finish, 200, body.label);

        try {
          return await realFetch(resource, { ...init, body: JSON.stringify(body) });
        } catch {
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }

      if (urlStr.includes('/api/config')) {
        try {
          const remoteRes = await realFetch(resource, init);
          if (remoteRes.ok) return remoteRes;
        } catch {
          // fallback
        }
        return new Response(JSON.stringify({ demoPlayerId: playerId || '1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    } catch { /* ignore */ }

    return realFetch(resource, init);
  };

  // a page that embeds this one can also open the screen: postMessage({ action: 'showDeathscreen', playerId: '123', avatarUrl: '...' })
  window.addEventListener('message', (e) => {
    if (e.data && e.data.action === 'showDeathscreen' && e.data.playerId != null) {
      show(e.data.playerId, e.data.avatarUrl);
    }
  });

  document.addEventListener('DOMContentLoaded', async () => {
    panel = document.createElement('div');
    panel.id = 'ds-start';
    panel.hidden = true;
    panel.innerHTML = '<div class="ds-card"><p class="ds-note"></p><button type="button">Show death screen again</button></div>';
    toastEl = document.createElement('div');
    toastEl.className = 'ds-toast';
    document.body.append(panel, toastEl);
    note = panel.querySelector('.ds-note');
    panel.querySelector('button').addEventListener('click', () => show(playerId));

    let id = params.get('player');
    if (!id) {
      try {
        const cfg = await (await fetch('/api/config')).json();
        id = cfg.demoPlayerId;
      } catch {
        id = '1';
      }
    }
    show(id || '1');
  });
})();
