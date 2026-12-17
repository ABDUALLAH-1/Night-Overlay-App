> **Archived on 17 December 2026.** The owner cancelled this phase plan. Work is now split into tasks that the Lead assigns to each agent. Kept for reference only.

# NightOS Overlay: foundation plan (accounts, modules, RP basics)

**Date:** 17 December 2026 · **Based on:** [RP-FOUNDATION-REVIEW.md](RP-FOUNDATION-REVIEW.md)
**Goal:** you can add a new feature (laptop, admin portal, a new job…) without breaking anything, and nobody can play as someone else.

Rules that hold throughout: work on branches, nothing deleted without your approval of the list, production database writes only on your own words, backend deployed to NightUi before any desktop build that needs it, F-keys only (never F9/F11/F12), money stays server-side.

---

## Phase 0: Safety net (first, half a day)

| Step | Why |
|---|---|
| 0.1 Private GitHub repo, push every branch, merge the finished branch into `main` | One source of truth and an off-PC backup. CI then runs on every push. |
| 0.2 CI blocks merges when lint, types, tests or the build fail | "Add a feature without destroying the app" needs a gate, not good intentions. |
| 0.3 Staging backend (local Docker, or a second small Awtad server) with its own database | New backend code is tried before NightUi. |
| 0.4 `minClientVersion` from the backend; old desktop builds show "please update" instead of breaking | Lets the backend change safely. |

---

## Phase 1: Account system with Roblox + Discord sign-in (P0, the biggest fix)

### What the player sees
1. Opens NightOS → **"Sign in"** → the normal browser opens on a NightOS sign-in page.
2. **Step 1: Sign in with Roblox** (the official Roblox page).
3. **Step 2: Sign in with Discord** (the official Discord page).
4. Page says "Done, go back to NightOS". The app is signed in. Next launches sign in silently until the session ends or is revoked.

Both steps are required, every time a new device signs in. If Roblox or Discord is down, sign-in waits: there is no fallback, by your rule.

### How it works (the safe way)
- The **backend holds both client secrets**; the desktop app holds none. The backend uses the authorization code flow **with PKCE and a `state` check** for both providers (Roblox requires PKCE for public clients and recommends it for all; Discord recommends `state` and returns an `iss` value we check).
- The app starts a **login request** (`POST /api/auth/login/start`), gets a one-time `loginId` + secret, opens the browser, and waits (`/api/auth/login/poll`). Only the app that started the login can collect the session, so a link sent to someone else is useless.
- Identity comes **only** from Roblox's verified user ID (`sub`) and Discord's user ID. Usernames are display only (they can change).
- **Link rules:**
  - New Roblox + new Discord → new account with both.
  - Known Roblox → the Discord must be the one already linked, otherwise refused ("this Roblox account is linked to another Discord").
  - Known Discord with a different Roblox → refused the same way.
  - Changing a link is a staff action in the admin portal, with a log entry.
- **Optional rule (your choice):** the Discord account must be a member of the Night Town Discord server.

### Data (new collections, nothing existing is changed)
| Collection | Holds |
|---|---|
| `accounts` | `accountId`, `roblox {id, username, displayName, picture}`, `discord {id, username, globalName, avatar}`, `roles` (`player`, `staff`, `admin`), `status` (`active`/`banned`), `ban {reason, by, until}`, dates. Unique on `roblox.id` and on `discord.id`. |
| `sessions` | `sessionId`, token **hash**, `accountId`, device label, created/last seen/expires (auto-expiry index), `revokedAt`. Revocable per device or all at once. |
| `login_requests` | Short-lived (10 min, auto-deleted): state, PKCE verifiers, step results. |
| `account_audit` | Every sign-in, link, role change, ban. |

- Characters stay keyed by Roblox ID, so **existing characters keep working**.
- The session token is stored in **Windows Credential Manager**, not in the web page's storage.

### Removed
- `roblox-verify` (username → token), token-from-HWID in `check-device`, logout by HWID, the dev login on production (already off), the fake `/api/session` stub. HWID becomes a device label only.
- Old device tokens stop working: every player signs in once with the new flow.

### What you need to do (I cannot do this for you)
1. **Roblox Creator Hub → OAuth 2.0 apps → create app.** Scopes `openid` and `profile`. Redirect URL `https://nightui.awtadlabs.com/api/auth/roblox/callback`. Note: Roblox marks OAuth as beta.
2. **Discord Developer Portal** (existing NightOS app): add redirect `https://nightui.awtadlabs.com/api/auth/discord/callback`, copy the client secret.
3. Put the four values in NightUi's environment in the Awtad panel yourself (`ROBLOX_CLIENT_ID`, `ROBLOX_CLIENT_SECRET`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`). **Do not paste secrets into this chat.**

### Done when
Tests cover: both steps required, wrong `state` refused, reused code refused, mismatched links refused, banned account refused, session revoke, poll secret required. Then staging, then NightUi, then the new desktop build.

---

## Phase 2: Module system (so new features plug in, not bolt on)

### One contract for every feature
```ts
// src/modules/<name>/module.ts
export default defineModule({
  id: 'laptop',
  kind: 'modal',                 // 'modal' | 'widget' | 'hud' | 'page'
  component: () => import('./LaptopPanel'),
  hotkey: 'F7',                  // F-keys only, checked by tests
  requires: { item: 'laptop', role: null, job: null },
  i18n: { en, ar },              // both languages required, checked by tests
  feature: 'laptop',             // can be switched off from the server
});
```
- A **registry** collects every module. `App.tsx` renders from it; hotkeys, close-all, the Settings key list and the Rust `set_keybinds` payload are generated from it. Adding a feature = one folder.
- **Each module runs inside its own error boundary**: if the laptop crashes, the laptop shows "something went wrong", the rest of the app keeps running, and the error goes to the log file.
- **Feature flags from the backend** (`/api/config`): a broken feature can be switched off for everyone without a new build.
- **Contract tests** run in CI: unique ids, unique F-keys, no F9/F11/F12, both translations present, every `requires.item` exists in the item catalogue, every API call the module makes exists on the backend.

### Same on the backend
```
backend-standalone/src/modules/<name>/
  routes.js     auth + permission + input validation
  store.js      rules and atomic database writes
  schema.js     indexes and validators
  <name>.test.js
```
A loader mounts every module; a missing test file fails CI.

### Split `App.tsx` (1,555 lines)
Into: `useAuth` (sign-in), `useAvatarGate`, `useOverlayWake`, `useErlcPolling`, a `PanelHost` that renders the registry, and the existing panels moved into `src/modules/`. No behaviour change; the existing panels are migrated one per commit with the app checked after each.

### Translations
All inline `language === 'ar' ? … : …` strings (120 of them) move into `i18n/`. A CI check refuses new inline ones.

---

## Phase 3: Permissions, jobs and items on the server

| Step | Detail |
|---|---|
| 3.1 **Permissions** | `hasPermission(account, character, 'mdt.search')` replaces the `isPoliceJob()` text matching. Roles come from `accounts.roles`, jobs from the job catalogue. |
| 3.2 **Job catalogue** | police, ems, fire, mechanic, taxi, civilian: grades, pay per minute, radio channels, permissions. The shift engine pays from it. |
| 3.3 **Radio gating** | PD/EMS channels only for those jobs (from 3.2). |
| 3.4 **Item catalogue** | name, label, weight, stack size, use effect. The server creates items; the client only moves or uses them by slot. **The client can no longer invent items.** |
| 3.5 **Item use** | Server route applies hunger/thirst; HUD shows them. |
| 3.6 **ATM PIN on the server**, hashed (migration M4; needs your approval when we get there). |

---

## Phase 4: Make it compact (no feature changes)

1. Re-encode the 34 MB loading video and the 5.6 MB music; images to WebP (vehicle shop, MDT, phone).
2. Move the 18.7 MB font guide PDF out of `public/`; remove the GTA V map and the unused `police_hub/` and `police_badge/` iframes. **You approve the exact file list first.**
3. Remove `mongodb` and `livekit-server-sdk` from the desktop app.
4. Vendored iframes lose access to the app's native functions (sandbox / no IPC).
5. Target: `public/` ~30 MB, installer well under 100 MB.

---

## Phase 5: Admin portal (the first new module, proves the system)

A `page` module that only `staff`/`admin` accounts can open, plus `/api/admin/*` routes that check the role on the server.
- Players: search by Roblox, Discord or citizen ID; see characters, money, items, vehicles.
- Actions (each needs a reason and is logged in `account_audit`): ban/unban, revoke sessions, change Roblox/Discord link, set job and grade, adjust money, give/remove item, reset PIN.
- Logs: sign-ins, transfers, fines, admin actions.
- Server: feature flags, `minClientVersion`, online players from ER:LC.

---

## Phase 6: RP basics on the new foundation

Each one is a module (Phase 2 recipe):
1. Phone **SMS and calls**.
2. MDT **charges, arrest/jail, impound**.
3. **EMS**: revive, hospital bill, death screen backed by the server.
4. **Licences and civilian ID**.
5. Then the **laptop** or anything else you want.

## Phase 7: Replace iframes with native panels
Vehicle shop → death screen → radio → MDT → phone, one at a time, each behind a feature flag so the old one can come back.

---

## Order and what each phase needs from you

| Phase | Needs from you |
|---|---|
| 0 | OK to create a private GitHub repo in your account; choice of staging |
| 1 | Create the Roblox OAuth app, the Discord redirect + secret, put them in the NightUi env |
| 2 | Nothing |
| 3 | Approve migration M4 (PIN) when we get there |
| 4 | Approve the file list |
| 5 | Tell me which accounts are staff/admin |
| 6–7 | Priorities |
