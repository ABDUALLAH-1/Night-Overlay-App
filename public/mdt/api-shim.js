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

  // The bundle falls back to optimistic defaults (often `{ success: true }`)
  // whenever a request fails, so a refused write would look saved. Errors on
  // events that change data are delivered as normal responses instead, letting
  // the bundle see `success: false` and the server's message.
  const READ_EVENT = /^(get|search|check|poll|view)/;

  function eventOf(init) {
    try {
      const body = init && typeof init.body === 'string' ? JSON.parse(init.body) : null;
      return body && typeof body.event === 'string' ? body.event : null;
    } catch {
      return null;
    }
  }

  // Which key each change needs. Anything else that changes data needs mdt.write.
  // The overlay lists the keys the officer holds on the iframe element; the
  // server still checks every action, this only stops the obvious ones early.
  const EVENT_KEY = {
    issueWarrant: 'mdt.warrant.issue',
    closeWarrant: 'mdt.warrant.issue',
    giveCitation: 'fines.issue',
  };
  const UI_EVENT =
    /^(closeUI|setVisible|setTopBarHover|toggleDuty|login|logout|signOut|radioPTT|radioConfig|syncAwareness|setWaypoint|routeToDispatch|generateReportId)$/;

  function refusal(event) {
    if (!event || READ_EVENT.test(event) || UI_EVENT.test(event)) return null;
    let held;
    let message;
    try {
      const frame = window.frameElement;
      held = frame && frame.getAttribute('data-mdt-keys');
      message = frame && frame.getAttribute('data-mdt-refusal');
    } catch {
      return null;
    }
    if (held === null || held === undefined) return null;
    if (held.split(' ').includes(EVENT_KEY[event] || 'mdt.write')) return null;
    return jsonResponse({ success: false, error: 'permission_denied', message: message || 'Not allowed.' }, 200);
  }

  // Which of the account's characters is at the terminal, so the server applies
  // that character's rank and not another police character's.
  function asActiveCharacter(init) {
    let citizen = null;
    try {
      citizen = window.frameElement && window.frameElement.getAttribute('data-mdt-citizen');
    } catch {
      /* no parent frame */
    }
    if (!citizen) return init;
    // The dispatch board needs it too, to know which unit on a call is "me".
    window.postMessage({ type: 'setLocalCitizenId', data: { citizenid: citizen } }, location.origin);
    const headers = new Headers((init && init.headers) || {});
    headers.set('X-NightOS-Citizen', citizen);
    return { ...init, headers };
  }

  function jsonResponse(body, status) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  async function readJson(response) {
    try {
      return await response.clone().json();
    } catch {
      return null;
    }
  }

  // The parent overlay shows the new fine; the server has already saved it.
  function announceFine(body) {
    if (!body || body.success !== true || !body.fine || window.parent === window) return;
    window.parent.postMessage({ type: 'fine:issued', fine: body.fine }, location.origin);
  }

  async function forward(url, init, event) {
    let response;
    try {
      response = await nativeFetch(url, init);
    } catch {
      response = jsonResponse({ success: false, error: 'offline' }, 503);
    }
    if (event === 'giveCitation' && response.ok) announceFine(await readJson(response));
    if (response.ok || !event || READ_EVENT.test(event)) return response;

    const body = await readJson(response);
    return body && body.success === false ? jsonResponse(body, 200) : response;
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
    const event = eventOf(init);
    const refused = refusal(event);
    return refused ? Promise.resolve(refused) : forward(next, asActiveCharacter(init), event);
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
