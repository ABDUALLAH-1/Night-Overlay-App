// ============================================================
// Night Town API - Authentication & Device Verification Routes
// Discord OAuth, Roblox Account Linking & Device HWID Auth
// ============================================================

const express = require('express');
const { getDb } = require('../db');
const logger = require('../logger');
const { publicLimiter } = require('../middleware/rateLimiter');
const {
  issueDeviceToken,
  hashToken,
  isDeviceToken,
  extractSessionToken,
  AUTH_DEVICE_COLLECTION,
} = require('../middleware/auth');

const router = express.Router();

const DEVICE_COOKIE = 'nightos_device';
const DEVICE_COOKIE_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;

function setDeviceCookie(res, token) {
  if (!token) return;
  res.cookie(DEVICE_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    // The desktop shell proxies the backend over loopback HTTP; the Rust
    // proxy rewrites this attribute before the webview sees it.
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: DEVICE_COOKIE_MAX_AGE_MS,
  });
}

/** Issue a fresh device token for a bound device record. */
async function bindDeviceToken(db, hwid, user) {
  if (!db || !hwid || !user) return null;
  try {
    return await issueDeviceToken(db, hwid, user);
  } catch (err) {
    logger.warn('[AuthRoute] Failed to issue device token:', { error: err.message });
    return null;
  }
}

/**
 * GET /api/auth/check-device
 * Verifies if current device HWID is authorized
 */
router.get('/api/auth/check-device', publicLimiter, async (req, res) => {
  const hwid = String(req.headers['x-hwid'] || req.query.hwid || '').trim();
  const db = getDb();

  try {
    if (db && hwid) {
      const boundUser = await db.collection(AUTH_DEVICE_COLLECTION).findOne({ hwid });
      if (boundUser) {
        const token = await bindDeviceToken(db, hwid, boundUser.user);
        setDeviceCookie(res, token);
        return res.json({
          verified: true,
          deviceHwid: hwid,
          user: boundUser.user,
          token,
        });
      }
    }
  } catch (err) {
    logger.warn('[AuthRoute] check-device query failed:', { error: err.message });
  }

  // In local development, if no HWID device found yet, return unverified so user can sign in
  res.json({ verified: false });
});

/**
 * POST /api/auth/logout
 * Revokes the current device binding. The next launch will require a fresh
 * sign-in: check-device only auto-issues tokens for bound devices.
 */
router.post('/api/auth/logout', async (req, res) => {
  const token = extractSessionToken(req);
  const hwid = String(req.headers['x-hwid'] || '').trim();
  const db = getDb();

  if (db) {
    const filter = [];
    if (token && isDeviceToken(token)) filter.push({ tokenHash: hashToken(token) });
    if (hwid) filter.push({ hwid });

    if (filter.length > 0) {
      try {
        await db.collection(AUTH_DEVICE_COLLECTION).deleteMany({ $or: filter });
      } catch (err) {
        logger.warn('[AuthRoute] logout failed:', { error: err.message });
      }
    }
  }

  res.clearCookie(DEVICE_COOKIE, { path: '/' });
  res.json({ success: true });
});

/**
 * GET /api/auth/discord/start
 */
router.get('/api/auth/discord/start', publicLimiter, (req, res) => {
  const clientId = (process.env.DISCORD_CLIENT_ID || '1499182925873156267').trim();
  const redirectUri = (process.env.DISCORD_REDIRECT_URI || 'http://localhost:20025/api/auth/discord/callback').trim();
  const state = 'nightos_' + Date.now();

  const isConfigured = Boolean(clientId && clientId !== '1010101010');
  const authUrl = `https://discord.com/oauth2/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=identify`;

  res.json({
    success: true,
    configured: isConfigured,
    authUrl,
    state,
  });
});

/**
 * GET /api/auth/discord/callback
 * Handles Discord OAuth2 redirect callback, exchanges code for user profile,
 * and notifies the NightOS client window via postMessage.
 */
router.get('/api/auth/discord/callback', async (req, res) => {
  const { code } = req.query;
  const clientId = (process.env.DISCORD_CLIENT_ID || '1499182925873156267').trim();
  // Never ship a Discord client secret inside the repository. Set it through
  // the environment (DISCORD_CLIENT_SECRET) on the backend host.
  const clientSecret = String(process.env.DISCORD_CLIENT_SECRET || '').trim();
  const redirectUri = (process.env.DISCORD_REDIRECT_URI || 'http://localhost:20025/api/auth/discord/callback').trim();

  if (!code) {
    return res.status(400).send('Missing authorization code from Discord');
  }

  if (!clientSecret) {
    logger.error('[DiscordOAuth] DISCORD_CLIENT_SECRET is not configured');
    return res.status(503).send('Discord OAuth is not configured on this server.');
  }

  try {
    const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code: String(code),
        redirect_uri: redirectUri,
      }),
    });

    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      logger.error('[DiscordOAuth] Token exchange failed:', tokenData);
      return res.status(400).send(`Discord Authorization Failed: ${tokenData.error_description || tokenData.error || 'Token exchange failed'}`);
    }

    const userRes = await fetch('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const userData = await userRes.json();

    const discordUser = {
      id: userData.id,
      username: userData.username,
      avatarUrl: userData.avatar
        ? `https://cdn.discordapp.com/avatars/${userData.id}/${userData.avatar}.png`
        : 'https://cdn.discordapp.com/embed/avatars/0.png',
    };

    let linkedRoblox = null;
    const db = getDb();
    if (db) {
      const boundDevice = await db.collection(AUTH_DEVICE_COLLECTION).findOne({ 'user.discordId': userData.id });
      if (boundDevice?.user?.robloxId) {
        linkedRoblox = boundDevice.user;
      }
    }

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8" />
        <title>NightOS - Discord Authenticated</title>
        <style>
          body { background: #090b10; color: #fff; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
          .card { background: #11141c; border: 1px solid rgba(255,255,255,0.1); border-radius: 20px; padding: 40px; max-width: 420px; text-align: center; box-shadow: 0 25px 60px rgba(0,0,0,0.6); }
          .icon { width: 48px; height: 48px; border-radius: 12px; background: rgba(34,197,94,0.15); border: 1px solid rgba(34,197,94,0.3); display: flex; align-items: center; justify-content: center; margin: 0 auto 16px; color: #22c55e; font-size: 24px; font-weight: bold; }
          h2 { margin: 0 0 8px; font-size: 20px; font-weight: 800; color: #fff; }
          p { margin: 0; font-size: 14px; color: #a1a1aa; line-height: 1.5; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="icon">✓</div>
          <h2>تم التوثيق بنجاح!</h2>
          <p>مرحباً بك يا <b>@${discordUser.username}</b>.<br/>جاري نقلك إلى داخل NightOS تلقائياً...</p>
        </div>
        <script>
          const payload = {
            type: 'DISCORD_AUTH_COMPLETE',
            discordUser: ${JSON.stringify(discordUser)},
            linkedRoblox: ${JSON.stringify(linkedRoblox)}
          };
          if (window.opener) {
            window.opener.postMessage(payload, '*');
            setTimeout(() => window.close(), 1200);
          } else {
            localStorage.setItem('nightos_discord_auth', JSON.stringify(payload));
          }
        </script>
      </body>
      </html>
    `;
    res.setHeader('Content-Type', 'text/html');
    res.send(html);
  } catch (err) {
    logger.error('[DiscordOAuth] Callback error:', err);
    res.status(500).send(`Discord Authentication Error: ${err.message}`);
  }
});

/**
 * POST /api/auth/discord/dev-login
 * Developer convenience login for local/offline testing
 */
router.post('/api/auth/discord/dev-login', publicLimiter, async (req, res) => {
  // Developer convenience endpoint. It must never exist on a production host:
  // it would hand out an identity without any Discord/Roblox proof.
  if (process.env.NODE_ENV === 'production') {
    return res.status(404).json({ error: 'not_found' });
  }

  const { username = 'AlexGamer', deviceHwid } = req.body || {};
  const cleanName = String(username).trim() || 'AlexGamer';

  const discordUser = {
    id: `disc_${Date.now()}`,
    username: cleanName,
    avatarUrl: 'https://cdn.discordapp.com/embed/avatars/0.png',
  };

  const linkedRoblox = {
    robloxId: '2823312235',
    robloxUsername: cleanName,
    robloxDisplayName: cleanName,
  };

  const db = getDb();
  let token = null;
  if (db) {
    try {
      token = await bindDeviceToken(
        db,
        String(deviceHwid || req.headers['x-hwid'] || 'DEV-MACHINE-HWID'),
        {
          ...linkedRoblox,
          discordId: discordUser.id,
          discordUsername: cleanName,
        }
      );
      setDeviceCookie(res, token);
    } catch {}
  }

  res.json({
    success: true,
    discordUser,
    linkedRoblox,
    token,
  });
});

/**
 * POST /api/auth/roblox-verify
 * Verifies Roblox identity and binds to the device
 */
router.post('/api/auth/roblox-verify', publicLimiter, async (req, res) => {
  const { robloxUsername, discordUser, deviceHwid } = req.body || {};
  const trimmed = String(robloxUsername || '').trim();

  if (!trimmed) {
    return res.status(400).json({ success: false, error: 'Roblox username is required' });
  }

  try {
    let robloxId = /^\d+$/.test(trimmed) ? trimmed : null;
    let verifiedName = trimmed;
    let displayName = trimmed;

    // Resolve username via official Roblox API
    let lookupFailed = false;
    if (!robloxId) {
      try {
        const rbxRes = await fetch('https://users.roblox.com/v1/usernames/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ usernames: [trimmed], excludeBannedUsers: false }),
        });
        lookupFailed = !rbxRes.ok;
        if (rbxRes.ok) {
          const sData = await rbxRes.json();
          const found = sData.data?.[0];
          if (found) {
            robloxId = String(found.id);
            verifiedName = found.name;
            displayName = found.displayName || found.name;
          }
        }
      } catch (err) {
        lookupFailed = true;
        logger.warn('[AuthRoute] Roblox user lookup failed:', { error: err.message });
      }
    }

    // An unresolved name must not fall back to a shared account: every player
    // whose lookup failed would land in the same characters and money.
    if (!robloxId && lookupFailed) {
      return res.status(503).json({ success: false, error: 'Roblox could not be reached. Try again in a moment.' });
    }
    if (!robloxId) {
      return res.status(404).json({ success: false, error: 'Roblox user not found. Check the username and try again.' });
    }
    const finalId = robloxId;
    const thumbnail = `https://www.roblox.com/headshot-thumbnail/image?userId=${finalId}&width=420&height=420&format=png`;

    const robloxUser = {
      robloxId: finalId,
      robloxUsername: verifiedName,
      robloxDisplayName: displayName,
      robloxThumbnail: thumbnail,
    };

    // Bind to MongoDB device and issue a device token for subsequent API calls.
    const db = getDb();
    let token = null;
    if (db && deviceHwid) {
      token = await bindDeviceToken(db, String(deviceHwid), {
        ...robloxUser,
        discordId: discordUser?.id || null,
        discordUsername: discordUser?.username || null,
      });
      setDeviceCookie(res, token);
    }

    res.json({
      success: true,
      user: robloxUser,
      token,
    });
  } catch (err) {
    logger.error('[AuthRoute] roblox-verify error:', { error: err.message });
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/auth/roblox-skin
 */
router.get('/api/auth/roblox-skin', publicLimiter, (req, res) => {
  const robloxId = String(req.query.robloxId || '1').trim();
  res.json({
    robloxId,
    avatarUrl: `https://www.roblox.com/headshot-thumbnail/image?userId=${encodeURIComponent(robloxId)}&width=420&height=420&format=png`,
  });
});

module.exports = router;
