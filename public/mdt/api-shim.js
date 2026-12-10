/*
 * Same-origin shim for the compiled MDT bundle.
 *
 * The bundle was built for a standalone server and hardcodes
 * `http://127.0.0.1:8787` for two endpoints:
 *   POST /api/action   -> { event, data }
 *   GET  /api/events   -> Server-Sent Events
 *
 * NightOS serves the MDT from the same origin as the overlay under
 * `/api/mdt/*`, and the signed session cookie is only sent to that origin.
 * Rewrite the two paths before the module script runs.
 */
(() => {
  'use strict';

  const nativeFetch = window.fetch.bind(window);
  const NativeEventSource = window.EventSource;

  function rewrite(raw) {
    try {
      const url = new URL(String(raw), location.href);
      // The bundle points at http://127.0.0.1:8787, but the signed session
      // cookie only travels to the overlay origin. Always resolve against the
      // current origin instead of just swapping the path.
      if (url.pathname === '/api/action') {
        return `${location.origin}/api/mdt/action${url.search}`;
      }
      if (url.pathname === '/api/events') {
        return `${location.origin}/api/mdt/events${url.search}`;
      }
    } catch {
      /* not a URL: leave it untouched */
    }
    return null;
  }

  window.fetch = (input, init) => {
    const raw =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input && input.url;
    const next = raw ? rewrite(raw) : null;
    if (!next) return nativeFetch(input, init);

    // Forward fine and citation creation actions to parent NightOS overlay
    try {
      if (init && init.method === 'POST' && init.body && typeof init.body === 'string') {
        const body = JSON.parse(init.body);
        if (
          body &&
          body.event &&
          (body.event.includes('citation') ||
            body.event.includes('fine') ||
            body.event.includes('ticket'))
        ) {
          if (window.parent && window.parent !== window) {
            window.parent.postMessage(
              {
                type: 'fine:create',
                action: 'fine:create',
                data: body.data || {},
                citizenId: body.data?.citizenId || body.data?.target || body.data?.playerId,
                amount: body.data?.amount,
                reason: body.data?.reason || body.data?.title,
              },
              '*'
            );
          }
        }
      }
    } catch {}

    return nativeFetch(next, init).catch(() => {
      // Graceful offline fallback for MDT actions
      return new Response(JSON.stringify({ success: true, ok: true, results: [], data: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
  };

  function PatchedEventSource(url, config) {
    return new NativeEventSource(rewrite(url) || String(url), config);
  }
  PatchedEventSource.prototype = NativeEventSource.prototype;
  PatchedEventSource.CONNECTING = NativeEventSource.CONNECTING;
  PatchedEventSource.OPEN = NativeEventSource.OPEN;
  PatchedEventSource.CLOSED = NativeEventSource.CLOSED;
  window.EventSource = PatchedEventSource;
})();
