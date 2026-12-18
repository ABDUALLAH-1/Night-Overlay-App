/**
 * Single-origin API client for the desktop shell.
 *
 * Every `/api/*` request from the main window carries the account session
 * token as a Bearer header. The token is kept in Windows Credential Manager
 * by the Rust shell and only held in memory here. Same-origin iframes have
 * their own `fetch`, so they authenticate with the HttpOnly session cookie the
 * backend sets on sign-in and on every launch check (GET /api/auth/me).
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauriEnvironment } from '@/lib/tauriApi';

const TOKEN_PREFIX = 'nightos_st_';
// Written by the old device-token sign-in; nothing reads them any more.
const LEGACY_STORAGE_KEYS = ['nightos_device_token', 'night_auth_session', 'night_roblox_session'];

/** Window events the app listens to; `detail` is the server's JSON body. */
export const SIGNED_OUT_EVENT = 'night:signed-out';
export const UPDATE_REQUIRED_EVENT = 'night:update-required';

// Server refusals that end the session (see backend accounts.REFUSALS).
const SESSION_ENDING_ERRORS = new Set([
  'session_invalid',
  'legacy_token_retired',
  'banned',
  'not_member',
  'blocked_role',
  'not_whitelisted',
]);

let sessionToken: string | null = null;
let installed = false;

function isSessionToken(token: unknown): token is string {
  return typeof token === 'string' && token.startsWith(TOKEN_PREFIX);
}

export function getSessionToken(): string | null {
  return sessionToken;
}

/** Reads the saved token once at launch and drops the old localStorage keys. */
export async function loadSessionToken(): Promise<string | null> {
  try {
    for (const key of LEGACY_STORAGE_KEYS) localStorage.removeItem(key);
  } catch {
    // Storage can be unavailable in hardened webviews; there is nothing to clean.
  }
  if (!isTauriEnvironment) return sessionToken;
  try {
    const saved = await invoke<string | null>('session_token_get');
    sessionToken = isSessionToken(saved) ? saved : null;
  } catch (err) {
    console.warn('[NightOS] Could not read the saved session:', err);
    sessionToken = null;
  }
  return sessionToken;
}

/** Keeps the token for this run and, in the desktop shell, across restarts. */
export async function saveSessionToken(token: string): Promise<void> {
  if (!isSessionToken(token)) throw new Error('not a session token');
  sessionToken = token;
  if (!isTauriEnvironment) return;
  await invoke('session_token_set', { token });
}

export async function clearSessionToken(): Promise<void> {
  sessionToken = null;
  if (!isTauriEnvironment) return;
  try {
    await invoke('session_token_clear');
  } catch (err) {
    console.warn('[NightOS] Could not remove the saved session:', err);
  }
}

async function watchResponse(response: Response, sentToken: string | null): Promise<Response> {
  if (response.status !== 401 && response.status !== 403 && response.status !== 410) return response;

  const body = await response.clone().json().catch(() => null);
  const error = typeof body?.error === 'string' ? body.error : '';

  if (response.status === 410 && error === 'gone') {
    window.dispatchEvent(new CustomEvent(UPDATE_REQUIRED_EVENT, { detail: body }));
  } else if (sentToken && sentToken === sessionToken && SESSION_ENDING_ERRORS.has(error)) {
    await clearSessionToken();
    window.dispatchEvent(new CustomEvent(SIGNED_OUT_EVENT, { detail: body }));
  }
  return response;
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
    const token = sessionToken;
    if (token && !headers.has('authorization')) {
      headers.set('authorization', `Bearer ${token}`);
    }

    return nativeFetch(new Request(request, { headers })).then((response) => watchResponse(response, token));
  };
}
