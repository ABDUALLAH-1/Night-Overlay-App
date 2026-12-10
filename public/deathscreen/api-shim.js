/*
 * Same-origin shim for the death screen.
 *
 * `bridge.js` calls `/api/config` and `/api/ui`; NightOS mounts the death
 * service under `/api/death/*`. Avatar URLs (`/api/avatar/image`) are served at
 * the root and must stay untouched.
 *
 * This file must load before `bridge.js`: the bridge captures
 * `window.fetch` as `realFetch`, so it has to capture the patched version.
 */
(() => {
  'use strict';

  const PREFIX = '/api/death';
  const ROUTES = new Set(['/api/config', '/api/ui']);
  const nativeFetch = window.fetch.bind(window);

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
})();
