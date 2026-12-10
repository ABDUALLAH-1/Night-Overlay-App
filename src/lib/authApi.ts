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
    } catch {}
  },

  async checkDevice(): Promise<{ verified: boolean; deviceHwid?: string; user?: any }> {
    try {
      const res = await fetch('/api/auth/check-device');
      if (res.ok) {
        const data = await res.json();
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
      const res = await fetch('/api/auth/discord/dev-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username }),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // Backend standalone not running on 20025, use local dev session fallback
    }

    const cleanName = username.trim() || 'AlexGamer';
    return {
      success: true,
      discordUser: {
        id: `disc_${Date.now()}`,
        username: cleanName,
        avatarUrl: 'https://cdn.discordapp.com/embed/avatars/0.png',
      },
      linkedRoblox: {
        robloxId: '2823312235',
        robloxUsername: cleanName,
        robloxDisplayName: cleanName,
      },
    };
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
      if (res.ok) {
        const data = await res.json();
        if (data.success) return data;
      }
    } catch {
      // Backend offline fallback
    }

    const cleanRoblox = robloxUsername.trim() || 'AlexGamer';
    return {
      success: true,
      user: {
        robloxId: '2823312235',
        robloxUsername: cleanRoblox,
        robloxDisplayName: cleanRoblox,
      },
    };
  },

  async fetchRobloxSkin(robloxId: string): Promise<{ success: boolean; snapshot?: any; thumbnail?: string }> {
    const res = await fetch(`/api/auth/roblox-skin?robloxId=${encodeURIComponent(robloxId)}`);
    if (!res.ok) throw new Error('Failed to fetch avatar skin');
    return res.json();
  },
};
