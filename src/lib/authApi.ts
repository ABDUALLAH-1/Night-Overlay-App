import { setDeviceToken } from './apiClient';

export interface DiscordUser {
  id: string;
  username: string;
  discriminator?: string;
  globalName?: string;
  avatarUrl?: string;
}

export interface RobloxIdentity {
  robloxId: string;
  robloxUsername: string;
  robloxDisplayName: string;
  robloxThumbnail?: string;
}

export interface AuthSession {
  verified: boolean;
  deviceHwid?: string;
  discordUser?: DiscordUser;
  robloxUser?: RobloxIdentity;
}

const STORAGE_KEY = 'night_auth_session';

export const authApi = {
  getStoredSession(): AuthSession | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return null;
  },

  setStoredSession(session: AuthSession): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
      if (session.robloxUser) {
        localStorage.setItem(
          'night_roblox_session',
          JSON.stringify({
            robloxId: session.robloxUser.robloxId,
            robloxUsername: session.robloxUser.robloxUsername,
          })
        );
        window.dispatchEvent(
          new CustomEvent('night:identity-updated', {
            detail: {
              robloxId: session.robloxUser.robloxId,
              robloxUsername: session.robloxUser.robloxUsername,
            },
          })
        );
      }
    } catch {}
  },

  clearSession(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem('night_roblox_session');
    } catch {}
  },

  async logout(): Promise<void> {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Local credentials are cleared even when the backend is unreachable.
    }
    setDeviceToken(null);
    this.clearSession();
  },

  async checkDevice(): Promise<{ verified: boolean; deviceHwid?: string; user?: any }> {
    try {
      const res = await fetch('/api/auth/check-device');
      if (res.ok) {
        const data = await res.json();
        if (data?.token) setDeviceToken(data.token);
        return data;
      }
    } catch {}
    return { verified: false };
  },

  async startDiscord(): Promise<{ success: boolean; configured: boolean; authUrl?: string; state?: string }> {
    try {
      const res = await fetch('/api/auth/discord/start');
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // Backend offline fallback
    }
    return { success: false, configured: false };
  },

  async devDiscordLogin(username: string): Promise<{ success: boolean; discordUser: DiscordUser; linkedRoblox: RobloxIdentity | null }> {
    try {
      // The HWID is optional; a failed lookup must not read as an unreachable backend.
      const deviceHwid = await window.nightosAPI?.auth?.getHwid?.().catch(() => undefined);
      const res = await fetch('/api/auth/discord/dev-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, deviceHwid }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.token) setDeviceToken(data.token);
        return data;
      }
    } catch {
      // Reported below as a hard failure: a fake local session would leave the
      // user inside the app without an API token.
    }

    throw new Error('NightOS backend is unreachable. Check the server URL and try again.');
  },

  async verifyRoblox(
    robloxUsername: string,
    discordUser: DiscordUser,
    deviceHwid?: string
  ): Promise<{ success: boolean; user?: RobloxIdentity; error?: string }> {
    try {
      const res = await fetch('/api/auth/roblox-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          robloxUsername,
          discordUser,
          deviceHwid,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        if (data.token) setDeviceToken(data.token);
        return data;
      }
      // The backend answered: show its reason (e.g. an unknown username).
      if (typeof data?.error === 'string') return { success: false, error: data.error };
    } catch {
      // Reported below as a hard failure.
    }

    throw new Error('Roblox verification failed. Check the backend connection.');
  },

  async fetchRobloxSkin(robloxId: string): Promise<{ success: boolean; snapshot?: any; thumbnail?: string }> {
    const res = await fetch(`/api/auth/roblox-skin?robloxId=${encodeURIComponent(robloxId)}`);
    if (!res.ok) throw new Error('Failed to fetch avatar skin');
    return res.json();
  },
};
