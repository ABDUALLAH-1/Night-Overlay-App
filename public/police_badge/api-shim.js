/*
 * Same-origin shim for the badge page.
 *
 * `script.js` calls `/api/config`, `/api/me`, `/api/events` and
 * `/api/badge/show`. NightOS mounts the badge service under
 * `/api/police-badge/*`; avatar images keep using `/api/avatar/image`, which is
 * already served at the root by the players module.
 */
(() => {
  'use strict';

  const PREFIX = '/api/police-badge';
  const ROUTES = new Set(['/api/config', '/api/me', '/api/events', '/api/badge/show']);
  const nativeFetch = window.fetch.bind(window);
  const NativeEventSource = window.EventSource;

  function rewrite(raw) {
    try {
      const url = new URL(String(raw), location.href);
      if (url.origin !== location.origin) return null;
      if (!ROUTES.has(url.pathname)) return null;
      if (url.pathname.startsWith(`${PREFIX}/`)) return null;

      url.pathname = `${PREFIX}${url.pathname.slice('/api'.length)}`;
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
