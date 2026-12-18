# NightOS Revival — Report (Plans 1, 2 and 3)

Branch `revival`, starting from tag `pre-revival` (eec2ee3). Nothing was
pushed or deployed from this machine.

## 1. What changed

### Plan 1 — revival (`docs/REVIVAL-PLAN.md`, a71f1bd … 64fb57f)
- **Cleanup:** removed 247 stale phone build chunks (7.7 MB). Moved old
  resources, backups and agent folders to the NightOS Archive.
- **Native shell (Rust/Tauri):**
  - Wrote the command/event contract (`docs/REVIVAL-CONTRACT.md`).
  - Click-through now uses widget rects with a 16 ms hit-test.
  - Widget vs modal mode, with focus handed back to the game when a modal
    closes.
  - Global hotkeys: F-keys only, and only while Roblox is in front.
  - Configurable PTT key, overlay sized to the primary monitor, and
    `displays-changed` events.
- **Iframes:**
  - `frameBridge` checks the source and origin of every message.
  - The native bridge is installed in the top-level window only.
  - Close keys pressed inside an iframe are forwarded; the MDT and phone stay
    mounted after first open.
  - No SPA fallback for iframe roots, and an immutable cache for
    content-hashed assets only.
- **Backend:**
  - Vehicle purchases use the server-side price and balance checks.
  - Callers can only change characters they own.
- **Developer experience:** CI workflow, a keybind conflict warning, a "Copy
  diagnostics" button in Settings, and updated README/PROJECT_DOCS.

### Plan 2 — stabilisation (`docs/REVIVAL-PLAN-2.md`, 519a5c6 … 8b349cf)
- **Static checks to zero:**
  - Lint warnings, clippy, and an Arabic comment flagged by the i18n check.
  - `npm audit` (it pruned 416 stale Electron-era lock entries).
- **Runtime sweep:**
  - All 9 iframe pages and all 13 panels open and close with 0 console
    errors.
  - Fixed: a duplicate React key in the inventory, Tauri-only calls in the
    browser preview, display info outside Tauri, and the obsolete
    `allowTransparency` attribute.
- **Smoothness:**
  - The main bundle went from 1,443 kB (401 kB gzip) to 873 kB (254 kB):
    LiveKit, the dev bar and the map editor now load on demand.
  - The pause-menu clock only ticks while the menu is open.
  - An idle in-game DOM shows 0 mutations in 10 s.
- **Correctness:**
  - Characters are created on the server first.
  - The kill-log watermark is calibrated.
  - The live ER:LC indicator is accurate, and the Space key displays.
  - The token is cleared only on `invalid_token`.
  - The primary monitor is matched correctly.
- **Backend security:**
  - Players cannot set their own job in production.
  - MDT searches need a police character and return no private fields;
    search input is regex-escaped.
  - Avatar baseline routes need auth and ownership.
  - The voice room and radio join are fixed server-side.
  - `roblox-verify` no longer falls back to a shared account.
- **Developer experience:**
  - `npm run test:rust` runs the Rust tests in one command.
  - `start-dev.bat` and `start-build.bat` set the GNU toolchain and a
    space-free target folder.
  - README "Getting started"; dead code removed (only where grep proved it
    unused).
- **Review (`/code-review high`):** all 10 findings were fixed.
  - The dotted-key job bypass (`{"job.name":"police"}`).
  - The baseline watching an alt account.
  - A local-only character after a failed create.
  - Kill-log clock skew.
  - The live flag on errors.
  - The phone deviceId seed.
  - Job rollback.
  - Shared-account fallbacks in the client.
  - Roblox lookup errors.

### Plan 3 — owner-approved follow-ups (`docs/REVIVAL-PLAN-3.md`)
- **P8.1 Server-authoritative money.** The client no longer sends balances;
  `POST /api/player/character/:citizenId/money/transaction` takes
  `{ type, amount, target? }`.
  - `deposit` and `withdraw` move money between cash and bank.
  - `transfer` sends money to a citizen ID or IBAN. The recipient is now
    really credited (before, the money vanished), and the sender is refunded
    if the credit fails.
  - `fine_payment` debits the bank.
  - `valet_fee` charges the server's $250 price. It used to move $250 from
    bank to cash.
  - `dev_grant` adds dev cash and is refused in production.
  - Each change is one conditional `$inc`, so racing requests cannot spend
    the same money twice.
  - Every transfer leaves a `money_transfers` record (pending, then
    completed, refunded or declined), so a crash between debit and credit
    can be traced.
  - The sender's own IBAN is refused. IBANs have a unique index, and the
    derived `OK`+citizen ID form the app shows also finds a citizen.
  - Documents stored without balances get the $500/$5,000 the app always
    showed.
  - The old `/money` route is gone. Character PUT accepts only `metadata`
    and `job`; before, a player could set their own IBAN and catch other
    people's transfers.
  - Out-of-order responses no longer overwrite a newer balance.
  - There are 11 backend tests.
- **P8.2** Backend `mongodb` 6.21 → 7.10 (two advisories, one critical). Node
  ≥ 20.19 is declared in `engines`.
- **P8.3** Tauri 2.12 → 2.13 (crates and npm in step).
  - `tauri-plugin-log` writes a rotating log file (5 MB × 3) in the app log
    directory at info level, plus stdout in debug builds.
  - `println!`/`eprintln!` became log macros.
  - "Copy diagnostics" reports that folder.
- **P8.4** Default keys moved to F-keys so they work while Roblox is in
  front.
  - Phone F1, inventory F2, map F3, close F4, radio F5 (was F9, Roblox's
    console), MDT F6 (was F11, Roblox fullscreen), police hub F10.
  - F9, F11 and F12 cannot be bound.
  - Saved keys still on the old defaults migrate, unless that F-key is
    already taken.
  - Panels close on the configured close key and, inside their iframes, on
    their own key, instead of hardcoded F8/F9/F10/F11.
- **P8.5** Release builds default to `https://nightui.awtadlabs.com`, the
  server that actually runs the API. `nightrp` is the bot/website server.
- **Review (`/code-review high` on Plan 3):** 9 of 10 findings fixed: the
  IBAN hijack, legacy balances, panel keys toggling twice, a self-transfer
  showing a wrong balance, the transfer crash trace, derived IBANs, stale
  balances, the phone not always answering, and the live indicator during
  throttling. The 10th (fines are client-side only) is a design item in
  section 4.

## 2. Checks

| Check | Before (pre-revival) | Now |
|---|---|---|
| `npm run lint` | warnings | 0 |
| `tsc` | — | clean |
| `node scripts/check-i18n.cjs` | 1 | 0 |
| `npm run build` | OK, 1,443 kB main chunk | OK, ~880 kB main chunk |
| `npm run test:avatar` | 33/33 | 33/33 |
| backend `npm test` | 3 suites | 4 suites (adds money), all pass |
| `cargo clippy --all-targets` | warnings | 0 |
| `npm run test:rust` | not runnable in one step | 10/10 |
| debug run of the app | — | log file written |
| proxy smoke (`scripts/proxy-smoke.mjs`) | — | pass |
| root `npm audit` | vulnerabilities | 0 |
| backend `npm audit` | 1 critical | 0 (live server: driver still 6.21, see section 3) |
| release installer | — | built, `release/NightOS-Setup.exe` (269 MB) |

## 3. Deploy

**Backend: done on 16 December 2026, 10:31 UTC** (commit `6e91df7`).
- The Awtad package install failed three times with no detail. Its first
  attempt restarted NightUi on the new code, which crashed on the missing
  `ioredis`: about 4 minutes down, then the old code was restored.
- `ioredis` is now loaded only when `REDIS_URL` is set. The new code runs on
  the packages NightUi already had, which was tested first with those exact
  versions.
- Live: `/api/status` 200 with the database connected, `/money/transaction`
  401 without a token, old `/money` 404, indexes created without warnings.
- The old code is in `backup-2026-12-16-pre-revival/` on NightUi.
- **Still to do:** NightUi still uses the mongodb 6.21 driver. Run
  `npm install mongodb@7.10.0 ioredis@6.0.0` in the panel console, then
  restart, to close the advisory.

Reference for any later redeploy:

1. **Backend first.** Upload `backend-standalone` to the NightUi server and run
   `npm ci --omit=dev`.
   - Start with `node .`. It listens on `PORT`, else 20025, and needs
     Node ≥ 20.19.
   - It must run with `NODE_ENV=production`.
   - No new environment variables are needed. Redis is optional.
   - Checked: with `NODE_ENV=production`, `MONGO_URI` (read before
     `MONGODB_URI`) and no `DISCORD_*`/`CORS_ORIGIN`, the backend starts and
     `/api/status` answers 200.
   - Discord sign-in cannot finish without `DISCORD_CLIENT_SECRET`. The start
     route still offers a built-in client ID with a localhost redirect.
   - Idle memory is about 56 MB with no database connection, within the
     200 MB plan.
2. **Then the desktop installer** (`release/NightOS-Setup.exe`). The new client
   calls `/money/transaction`, which old backends do not have, and the old
   `/money` route is gone, so old clients cannot change balances on the new
   backend.
3. In production, police jobs are assigned in the database. The dev bar's team
   switch is refused there.

## 4. Still open (needs a design decision or the server)

- **Critical — sign-in proves nothing.**
  - `roblox-verify` issues a device token for any Roblox username, with no
    proof of account ownership.
  - `check-device` issues one from the HWID alone.
  - Anyone can act as any player. Fix: Roblox OAuth, or a bio-code check.
- Discord OAuth never checks `state`.
- Logout by `x-hwid` needs no auth.
- **Routes the client calls that do not exist:**
  - `/api/player/vehicle/:plate/state`
  - PIN updates
  - fines persistence: fines live only in the client, so the server cannot
    check fine amounts and players pay what the client says
  - `/api/map/*`: map save reports success but stores nothing
  - `/api/avatar/policy`
- No server-side item transfer. `/inventory` accepts any items, so items are
  still client-trusted.
- `police.js` has no auth and keeps a global `activeMe`.
- Radio DB calls sit outside try/catch.
- Character creation has a check-then-insert race; the unique index catches
  it.
- PD/EMS radio channels are not role-gated.
- `npm run test:auth` needs a live backend on port 20026.

## 5. What could not be verified without Roblox

Everything that needs the real game window. Please check in-game:

- [ ] The overlay appears only when ER:LC is running, and Force Overlay works
      from the tray.
- [ ] Clicks pass through to Roblox everywhere except open widgets.
- [ ] F1 phone, F2 inventory, F3 map, F4 close, F5 radio, F6 MDT and F10
      police hub open while Roblox is in front, and typing in Roblox chat
      opens nothing.
- [ ] Pressing F9 and F11 in Roblox opens only Roblox's console and
      fullscreen, and no NightOS panel.
- [ ] Closing a modal hands focus back to Roblox without a click.
- [ ] Radio PTT (held) and proximity voice work in a real session.
- [ ] The ER:LC position and postal update on the HUD; the death screen opens
      on a real kill and not for old kills.
- [ ] ATM withdraw/deposit/transfer and phone banking change balances, and
      the balances match after a restart.
- [ ] A transfer to another player's citizen ID or IBAN arrives in their
      bank.
- [ ] The valet fee charges $250 and the vehicle is set to "out".
- [ ] The dealership purchase works.
- [ ] Multi-monitor: the overlay follows the primary monitor after a display
      change.
- [ ] "Copy diagnostics" in Settings shows the log folder, and a log file
      exists there.
