/**
 * Single-origin API client for the desktop shell.
 *
 * Every `/api/*` request must carry the device session token issued by the
 * backend after a device is bound. Installing this wrapper once at startup
 * keeps all existing `fetch('/api/...')` call sites unchanged, including the
 * compiled iframe bundles that run on the same origin.
 */

const TOKEN_KEY = 'nightos_device_token';
const TOKEN_PREFIX = 'nightos_dt_';

let installed = false;

export function getDeviceToken(): string | null {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    return token && token.startsWith(TOKEN_PREFIX) ? token : null;
  } catch {
    return null;
  }
}

export function setDeviceToken(token?: string | null): void {
  try {
    if (token && token.startsWith(TOKEN_PREFIX)) {
      localStorage.setItem(TOKEN_KEY, token);
    } else if (!token) {
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // Storage can be unavailable in hardened environments; requests will fall
    // back to the development-only path in that case.
  }
}

export function installApiClient(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  const nativeFetch = window.fetch.bind(window);

  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let request: Request;

    try {
      request = new Request(input, init);
    } catch {
      return nativeFetch(input, init);
    }

    let url: URL;
    try {
      url = new URL(request.url, window.location.href);
    } catch {
      return nativeFetch(request);
    }

    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) {
      return nativeFetch(request);
    }

    const headers = new Headers(request.headers);
    const token = getDeviceToken();
    if (token && !headers.has('authorization')) {
      headers.set('authorization', `Bearer ${token}`);
    }

    return nativeFetch(new Request(request, { headers })).then(async (response) => {
      // A rotated or revoked token must not keep blocking the next launch. Other
      // 401s (a wrong radio channel password, say) leave the session alone.
      if (response.status === 401 && token) {
        const body = await response.clone().json().catch(() => null);
        if (body?.error === 'invalid_token') setDeviceToken(null);
      }
      return response;
    });
  };
}
