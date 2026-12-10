/*
 * Same-origin shim for the compiled Police Hub bundle.
 *
 * The bundle calls `fetch('/api/<action>')` and `new EventSource('/api/events')`
 * because it was built to be the root application. NightOS mounts it under
 * `/api/police/*` next to the overlay, MDT and badge, so prefix every same-origin
 * API path exactly once.
 */
(() => {
  'use strict';

  const PREFIX = '/api/police';
  const nativeFetch = window.fetch.bind(window);
  const NativeEventSource = window.EventSource;

  function rewrite(raw) {
    try {
      const url = new URL(String(raw), location.href);
      if (url.origin !== location.origin) return null;

      const path = url.pathname;
      if (!path.startsWith('/api/')) return null;
      if (path === PREFIX || path.startsWith(`${PREFIX}/`)) return null;

      url.pathname = `${PREFIX}${path.slice('/api'.length)}`;
      return url.toString();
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
    return next ? nativeFetch(next, init) : nativeFetch(input, init);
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
