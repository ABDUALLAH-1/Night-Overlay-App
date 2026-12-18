/**
 * Account sign-in (see docs/ACCOUNTS.md): the backend runs Discord then Roblox
 * OAuth in the system browser; the app only starts a login, opens its page and
 * polls until the backend hands over a session token once.
 */

import { invoke } from '@tauri-apps/api/core';
import { clearSessionToken, getSessionToken, saveSessionToken } from './apiClient';
import { isTauriEnvironment } from './tauriApi';
import type { Language } from '@/i18n';

export interface Account {
  accountId: string;
  robloxId: string;
  username: string;
  displayName: string;
  picture: string | null;
  discord: { id: string; username: string; globalName: string | null };
  roles: string[];
  createdAt: string;
  /** Effective permission keys (docs/ROLES-PERMISSIONS.md). Display only. */
  permissions?: string[];
  deny?: string[];
  licences?: string[];
  records?: Record<string, number>;
  staffRank?: { rankId: string; label: string; labelAr?: string; level: number } | string | null;
  badges?: string[];
}

/** A refusal from the backend, in both languages. */
export interface ServerMessage {
  error: string;
  message?: string;
  messageAr?: string;
}

/** The server's reason in the player's language, or null when it sent none. */
export function serverMessage(body: ServerMessage | null | undefined, language: Language): string | null {
  if (!body) return null;
  const localized: Record<Language, string | undefined> = { en: body.message, ar: body.messageAr };
  return localized[language] || body.message || null;
}

export interface LoginStart {
  loginId: string;
  pollSecret: string;
  url: string;
  expiresAt: string;
}

export type LoginPoll =
  | { status: 'pending'; steps: { discord: boolean; roblox: boolean }; lastError: ServerMessage | null }
  | ({ status: 'error' } & ServerMessage)
  | { status: 'complete'; account: Account };

export type LaunchCheck =
  | { kind: 'signed_in'; account: Account }
  | { kind: 'signed_out'; reason: ServerMessage | null }
  | { kind: 'update_required'; reason: ServerMessage | null }
  | { kind: 'offline' };

export class AuthRequestError extends Error {
  readonly status: number;
  readonly body: ServerMessage | null;

  constructor(status: number, body: ServerMessage | null) {
    super(body?.message || body?.error || `HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

async function readJson(res: Response): Promise<any> {
  return res.json().catch(() => null);
}

async function postJson(path: string, payload: unknown): Promise<any> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await readJson(res);
  if (!res.ok) throw new AuthRequestError(res.status, body);
  return body;
}

export const authApi = {
  startLogin(): Promise<LoginStart> {
    return postJson('/api/auth/login/start', { deviceLabel: isTauriEnvironment ? 'NightOS Desktop' : 'NightOS Web' });
  },

  /** Opens the backend's sign-in page in the player's own browser. */
  async openSignInPage(url: string): Promise<void> {
    if (isTauriEnvironment) {
      await invoke('open_sign_in_page', { url });
    } else {
      window.open(url, '_blank', 'noopener');
    }
  },

  /** One poll. On `complete` the token is already saved. */
  async pollLogin(login: LoginStart): Promise<LoginPoll> {
    const body = await postJson('/api/auth/login/poll', { loginId: login.loginId, pollSecret: login.pollSecret });
    if (body?.status === 'complete') {
      await saveSessionToken(body.token);
      return { status: 'complete', account: body.account };
    }
    return body as LoginPoll;
  },

  /** Launch check: the backend re-checks the Discord whitelist here. */
  async checkSession(): Promise<LaunchCheck> {
    if (!getSessionToken()) return { kind: 'signed_out', reason: null };
    let res: Response;
    try {
      res = await fetch('/api/auth/me');
    } catch {
      return { kind: 'offline' };
    }
    const body = await readJson(res);
    if (res.ok && body?.account) return { kind: 'signed_in', account: body.account };
    if (res.status === 410) return { kind: 'update_required', reason: body };
    if (res.status === 401 || res.status === 403) {
      await clearSessionToken();
      return { kind: 'signed_out', reason: body };
    }
    return { kind: 'offline' };
  },

  async logout(): Promise<void> {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // The saved token is removed even when the backend is unreachable.
    }
    await clearSessionToken();
  },

  /** Signs this account out on every device, this one included. */
  async logoutEverywhere(): Promise<void> {
    const res = await fetch('/api/auth/sessions/revoke-all', { method: 'POST' });
    if (!res.ok) throw new AuthRequestError(res.status, await readJson(res));
    await clearSessionToken();
  },
};
