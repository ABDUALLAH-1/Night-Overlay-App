# NightOS accounts: Discord + Roblox sign-in

Code: `backend-standalone/src/services/{loginFlow,accounts,oauthProviders,discordGate,nightbotLink,loginPage}.js`, routes in `src/routes/auth.js`, tests in `test/accounts.test.js`.

## The rule

A player signs in with **Discord and Roblox, both, through their official OAuth pages**. If either is down, nobody signs in: there is no fallback.

- **Discord is the account.** An account is keyed by the Discord user id. Discord also proves the player belongs: a member of the Night Town server, with the whitelist role and none of the blocked roles.
- **Roblox is the player.** The required, linked identity. The name, username, id and picture the app shows come from Roblox. Characters stay keyed by the Roblox id, so existing characters keep working.
- **NightBot agrees.** If NightBot verified a Roblox account for this Discord user (`nightbot.roblox_links`), it must be the same one. No NightBot link: refused, unless `ALLOW_UNLINKED_DISCORD=true`. A Roblox id on NightBot's blacklist (`roblox_exclusions`) is refused. NightOS only reads NightBot's database.
- **Link rules.** New Discord + new Roblox: new account. Otherwise the stored pair must match both ids; either mismatch is refused. Changing a link is a staff action (admin portal, later).
- Banned accounts (`status: banned`, with `ban.until` unset or in the future) cannot sign in or use a session.

## Flow

```
App                         Backend                               Browser
POST /api/auth/login/start  -> { loginId, pollSecret, url }
open url in browser  ------------------------------------------>  /api/auth/login/<id>/page
                                                                  1. Sign in with Discord -> discord.com -> /api/auth/discord/callback
                                                                  2. Sign in with Roblox  -> roblox.com  -> /api/auth/roblox/callback
                            both done: gate, NightBot, link rules
POST /api/auth/login/poll   -> pending | error | { token, account } (once)
```

- Authorization code flow with **PKCE (S256) and a single-use `state`** for both providers; Discord's `iss` is checked when present. Codes are exchanged on the server with the client secrets; provider tokens are used for those calls and never stored.
- A login request lives 10 minutes (`login_requests`, TTL index). Only the app that holds `pollSecret` (stored hashed) can collect the session, and only once.
- Session token: `nightos_st_` + 32 random bytes, stored as a SHA-256 hash in `sessions`, 30 days, extended when used (written at most hourly), revocable. The app should keep it in Windows Credential Manager and send `Authorization: Bearer`. The poll also sets an HttpOnly `nightos_session` cookie for SSE.

## Endpoints

| Method | Path | Notes |
|---|---|---|
| POST | `/api/auth/login/start` | `{ deviceLabel? }` → `{ loginId, pollSecret, url, expiresAt }`. 503 `sign_in_unavailable` until every setting is present and the Discord gate resolved. |
| GET | `/api/auth/login/:loginId/page` | Arabic + English page, no script, strict CSP. |
| GET | `/api/auth/{discord,roblox}/start?login=` | 302 to the provider. |
| GET | `/api/auth/{discord,roblox}/callback` | 302 back to the page. |
| POST | `/api/auth/login/poll` | `{ loginId, pollSecret }` → `{status:'pending', steps, lastError}` / `{status:'error', error, message, messageAr}` / `{status:'complete', token, expiresAt, account}`; then 410. |
| GET | `/api/auth/me` | Call at app launch. Re-checks the Discord whitelist now (bot). 401/403 with `message`/`messageAr` when the session ended. |
| POST | `/api/auth/sessions/revoke-all` | Signs the account out on every device. |
| POST | `/api/auth/logout` | Ends the caller's own session (by token only). |
| GET/POST | `/api/auth/check-device`, `/api/auth/roblox-verify` | 410: the old sign-in without proof is gone. |

Refusal codes (each with `message` and `messageAr`): `not_member`, `blocked_role`, `not_whitelisted`, `nightbot_link_missing`, `nightbot_link_mismatch`, `roblox_excluded`, `roblox_linked_elsewhere`, `discord_linked_elsewhere`, `banned`, `session_invalid`, `legacy_token_retired`.

## Staff rank and permissions (docs/ROLES-PERMISSIONS.md)

At sign-in and at every whitelist re-check, the member's Discord roles are turned into the account's staff rank, badges, licences, records and denies (`accounts.discordSync`, `accounts.staffRank`) through `role_mappings`. A rank change writes an `admin_audit` row. The first time the bot reads the server's roles, the approved mapping is stored against their ids (insert-only).

`GET /api/auth/me` (optionally `?citizenId=` of one of the caller's characters, to include that character's job and gang) adds to `account`:

```json
{
  "staffRank": { "rankId": "admin", "label": "Admin", "labelAr": "أدمن", "level": 60 },
  "permissions": ["admin.dashboard", "admin.warn", "server.command.basic"],
  "deny": [],
  "badges": ["supporter"],
  "licences": ["weapon"],
  "records": { "pdWarn": 1 },
  "discordJobs": { "police": 1 },
  "discordGangs": {},
  "roleCharacters": { "job:police": "1234" },
  "discordGroups": [{ "kind": "job", "id": "police", "label": "Los Santos Police Department", "labelAr": "شرطة لوس سانتوس", "grade": 1, "gradeLabel": "Officer", "gradeLabelAr": "ضابط" }],
  "citizenId": "NT-1234"
}
```

The Owner gets `"permissions": ["*"]`. The UI shows or hides by these keys; the server checks them again on every route.

## Whitelist after sign-in

With `DISCORD_BOT_TOKEN` (NightBot's token, shared), the bot re-reads the member at `/api/auth/me` and at most every 6 hours per session on any request. Lost the whitelist, got a blocked role or left the server: the session is revoked and the request answers 403 with the reason. If Discord cannot be reached the session stays and the check runs again 10 minutes later. Without a bot token the gate runs only at sign-in (startup logs a warning).

## Settings (NightUi environment, never in chat or git)

| Variable | |
|---|---|
| `PUBLIC_BASE_URL` | Default `https://nightui.awtadlabs.com` |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Discord Developer Portal → the NightOS app → OAuth2 |
| `DISCORD_REDIRECT_URI` | Default `https://nightui.awtadlabs.com/api/auth/discord/callback` (register it in the portal) |
| `ROBLOX_CLIENT_ID`, `ROBLOX_CLIENT_SECRET` | Creator Hub → OAuth 2.0 apps, scopes `openid profile` |
| `ROBLOX_REDIRECT_URI` | Default `https://nightui.awtadlabs.com/api/auth/roblox/callback` (register it in Creator Hub) |
| `DISCORD_GUILD_ID` | Optional when NightBot's `guild_configs` holds exactly one server |
| `DISCORD_WHITELIST_ROLE` | Role name (any case) or id |
| `DISCORD_BLOCKED_ROLES` | Comma list of names or ids: the banned role and the not-whitelisted role |
| `DISCORD_BOT_TOKEN` | Optional but recommended: role names, bot membership checks, 6-hour re-check |
| `NIGHTBOT_DB_NAME` | Default `nightbot` (same cluster, read only) |
| `ALLOW_UNLINKED_DISCORD` | Default `false` |
| `LEGACY_DEVICE_TOKENS` | Default `false`. `true` keeps old `nightos_dt_` device tokens and raw Roblox tokens working during a rollout. |
| `OWNER_DISCORD_IDS` | Comma list of Discord user ids that always hold every permission (the Owner cannot be locked out by a role change) |

At startup the backend resolves the server and roles and logs the mapping (names and ids, never the token). A role that is not found keeps sign-in at 503. `node scripts/list-discord-roles.js` prints the server's role names and ids.

## Collections (new, additive)

`accounts` (accountId, `discord.id` and `roblox.id` unique, roles, status, ban, dates), `sessions` (tokenHash unique, accountId, deviceLabel, expiresAt TTL, revokedAt, memberCheck), `login_requests` (expiresAt TTL), `account_audit` (sign-ins, refusals, revocations). Nothing existing is changed.

## Rollout order

1. Create the Roblox OAuth app and the Discord redirect; set the variables on NightUi yourself.
2. Deploy the backend and check the startup log shows the resolved gate. Old builds can no longer get a token (`check-device` and `roblox-verify` answer 410); `LEGACY_DEVICE_TOKENS=true` only keeps tokens they already hold working.
3. Ship the desktop build that uses this flow, ideally the same day.
4. Set `LEGACY_DEVICE_TOKENS=false` (the default): every old token stops working.
