# NightOS data audit (Phase D1)

Date: 16 December 2026. Branch `data-model`. Read-only work: nothing in the
production database was changed to write this.

Sources:
- the backend code (`backend-standalone/src`), the client (`src/`), the iframe
  bundles and shims (`public/`);
- NightBot's code, from the newest local backup
  (`Desktop/NightTownBackup/2026-08-05_15-58`). The Awtad MCP was not
  available in this session, so the live bot code was not read; the backup is
  four months old;
- the live database `night_town_rp`, inspected read-only: counts, indexes and
  the field types of a random sample. No values were copied.

## 1. The database today

The database is almost empty: one character, one inventory, one bank account,
four device documents and two `users`. The app has not been played on the
production backend yet, so the model can still be fixed cheaply.

| Collection | Docs | Written by | Read by | Notes |
|---|---|---|---|---|
| `characters` | 1 | backend (create, PUT metadata/job, money `$inc`, vehicle purchase), shift engine (`playtimeMinutes`, `inGame`, `lastSeenAt`) | backend everywhere, auth middleware | Also embeds `inventory[]` and `vehicles[]` copies that are never updated after creation, plus `pin`/`bankPin` in plain text |
| `inventories` | 1 | backend (create, POST inventory) | GET characters | `items[24]`; accepted from the client without checks |
| `bank_accounts` | 1 | backend (create), shift engine (salary `$inc balance`) | nothing | A second balance besides `characters.bank`; salary lands here and is never seen |
| `money_transfers` | 0 | money service | nothing yet | Audit of transfers (pending/completed/refunded/declined) |
| `vehicles` | 0 | vehicle purchase | GET characters, MDT vehicle search | |
| `devices` | 4 | backend (phone record at creation); **3 of the 4 are old Electron-era login records** (`hwid`, `tokenHash`, `user`) | backend phone lookup by `imei` | Phone hardware and old login tokens share one collection. The current login code uses `auth_devices`, so those 3 old tokens no longer work |
| `auth_devices` | 0 | login routes | auth middleware | Device tokens, stored as SHA-256 hashes |
| `avatar_baselines` | 0 | avatar routes | avatar routes | |
| `avatar_audit_logs` | 0 | nobody | nobody | Indexed by `db.js`, but the avatar store writes `avatar_audits` (name mismatch) |
| `avatar_audits` | (not created yet) | avatar store | `/api/avatar/audit` | Has no index |
| `avatar_profiles`, `avatar_profile_audit` | 1 / 1 | old Electron build / `scripts/full-reset-db.cjs` | nobody now | Legacy |
| `banking_transactions` | 0 | nobody | nobody | Legacy, created by the reset script |
| `mdt_incidents` | 0 | ER:LC log ingestor (911 calls, kills) | `GET /api/mdt/incidents` (no client calls it) | |
| `mdt_warrants`, `mdt_bolos` | 0 | **nobody** | GET routes no client calls | Read-only collections with no writer |
| `mdt_calls`, `mdt_settings` | 1 / 1 | old MDT server | nobody | Legacy |
| `police_shifts` | 0 | shift engine | `/api/server/shifts` | |
| `radio_channels` | 0 | radio routes | radio routes | |
| `erlc_cursors` | (not created yet) | log ingestor | log ingestor | |
| `users` | 2 | old Electron login (the old bot also used this name, see §2) | nobody in NightOS | Never written by NightOS |
| `verify_roblox_links`, `verification_meta` | 1 / 1 | old bot (§2) | nobody in NightOS | Never written by NightOS |

Existing indexes match `db.js`. There are no validators and no TTL indexes.

## 2. NightBot

**Live bot (checked on Awtad, read-only, 16 December):** NightBot is now a
Fastify + mongoose app deployed 13–15 December. It connects to its own
database, `nightbot` (models Automation, Community, GuildConfig, Moderation,
System). **It does not use `night_town_rp`.**

**Legacy bot code (local backup `NightTownBackup/2026-08-05_15-58`, not the
live NightBot):** that older bot used `night_town_rp` directly:

| Collection | How the old bot writes |
|---|---|
| `users` | Loads every document at start, keeps them in memory, and every 5 s `$set`s every cached document **and then `deleteMany({_id: {$nin: cachedIds}})`** |
| `verify_roblox_links`, `verify_applications`, `verify_pending_reviews` | Same pattern, including the `$nin` delete |
| `verification_meta` | `updateOne $set` on `_id: 'main'` |
| `legacy_data`, `verification_data` | Read once for migration |

It kept RP state (`identityId` 100–900, `cash`, `bank`, `vehicles[]`,
`onDuty`) inside `users` documents keyed by Discord ID, and its MDT in a local
`mdt.json`. Another copy of that old bot may still run on the separate
`nightrp.awtadlabs.com` server, which this account cannot see.

Consequences:
- As a precaution, **NightOS never writes to `users` or `verify_*`**: an old
  bot still running would delete anything it did not load itself.
- The old bot never touched the NightOS collection names.
- The old backup has a hardcoded Mongo connection string as a fallback (value
  not copied here). If that credential is still valid, rotate it.
- `scripts/full-reset-db.cjs` drops **every** collection in the database it
  is pointed at. It now refuses to run in production or against anything but
  a local MongoDB unless `--i-know` is passed.

## 3. Every user input and where it goes today

S = saved on the server, L = local only, M = memory only, X = not saved,
404 = the client calls a route that does not exist.

| Area | Input | Today |
|---|---|---|
| Characters | create (name, birth date, gender, slot) | S `characters`, `inventories`, `devices`, `bank_accounts` |
| | delete | S, but `devices`, `bank_accounts`, transfers and avatar audits are left behind; the UI removes it before the server answers |
| Avatar | baseline create/update/reset, verify | S `avatar_baselines`, `avatar_audits` |
| | policy change | 404 `/api/avatar/policy` |
| Inventory | move/merge/use | S `inventories`, any array accepted |
| | give to another citizen | X: `transferItem` does not exist; the item is lost until reload |
| | use a consumable | count saved; hunger/thirst never change |
| Bank/ATM | withdraw, deposit, transfer | S `characters` `$inc`, `money_transfers` |
| | PIN change | M: the client calls a function that does not exist; the server has no route |
| | salary | S into `bank_accounts.balance`, which nothing shows |
| **Fines** | issue (MDT) | **M only, and never fires**: the shim looks for "fine"/"citation" in event names, the MDT sends `giveCitation`… which matches "citation", but sends `{citizenId, fine, reportId}` with no `amount`, so the host defaults every fine to $150 |
| | pay (phone/app) | money debited on the server for **an amount the client sends**; the paid flag is memory only |
| | list | M; new characters made without the server get two fake fines |
| Phone | contacts, messages, notes, memos, passcode, settings, wallpaper, apps, alarms, gallery, mail and ~150 app endpoints | X: the host answers every call with a fake `{saved:true}`; boot data never reaches the phone |
| | banking overview, bill pay, valet | X: the host listens on `action`/`type`, the phone sends `endpoint` |
| | calls, camera | never wired |
| MDT | person and vehicle search | X: the bundle sends `searchCitizens`/`searchVehicles`, the backend handles `searchPerson`/`searchVehicle` |
| | reports, BOLOs, warrants, charges, jail, citizen notes, cases, evidence, IA, FTO… | X: every event gets a generic "ok" |
| Police hub | duty, callsign, break, profile, commander, dispatch | M: one global fake officer shared by every user, no auth |
| Vehicles | purchase | S `vehicles` |
| | stored/out/impounded | 404 `/api/player/vehicle/:plate/state` |
| Radio | create/delete frequency | S `radio_channels` |
| | profile, volume, PTT key | L (`radio_profile`, `radio_audio`, `radio_ptt_key`) |
| Settings | keybinds, volume, sounds, language | L (`nightos_user_settings_v1`, `night_language`), which is right for device settings |
| Map editor (dev) | regions, interactive points | 404 `/api/map/*`, reported as saved |
| Death screen | EMS call, timer | 404 `/api/death/*`; state in memory |

Client calls to routes that do not exist: `/api/player/vehicle/:plate/state`,
`/api/map/regions`, `/api/map/interactives`, `/api/avatar/policy`,
`/api/avatar/image`, `/api/death/config`, `/api/death/ui`,
`/api/police-badge/*` (iframe not mounted).

Fake data shown as real: two fines in `gameStore.createCharacter`, a $1,500
salary and default contacts in `NightPhone`, the officers in `police.js`
(shared by everyone), sample items in `NightInventory` when the inventory is
empty, `onlineCount = 1` in the pause menu, and the MDT shim's fake success
when the backend is down.

## 4. Access today

| Route group | Auth | Problem |
|---|---|---|
| `/api/player/*` | token + ownership of the citizen | OK |
| `/api/mdt/incidents|warrants|bolos` | token + citizen header + police job | OK, but unused |
| `/api/mdt/action` | token; police check only for the two (dead) searches | every other event is unauthenticated in effect |
| `/api/police/*` | **none** | anyone can change the shared officer |
| `/api/channels`, `/api/join` | token; PD/EMS not role-gated | |
| `/api/server/*`, `/api/erlc/*` | public reads; `command` police-only | |
| GET characters | owner | returns `pin`/`bankPin` in plain text (needed by the ATM's client-side PIN check) |
