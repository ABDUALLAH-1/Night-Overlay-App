# NightOS Overlay: foundation review for a compact RP app

**Date:** 17 December 2026 · **Scope:** read-only review of `C:\Users\EL10_gazy\Desktop\NightOS Overlay` (checked-out branch `feat/production-single-origin`). Nothing was changed, deleted or deployed.

---

## 1. Verdict in short

**The bones are good. The house is not finished, and it is not compact yet.**

- The **layering is right** for an ER:LC overlay: a native Tauri shell (window, click-through, hotkeys, Roblox log watcher, local proxy), a React UI, and a Node + MongoDB backend that owns money. That split is the correct one and you should keep it.
- The **backend is now the best part**: server-side money with atomic `$inc`, ownership checks, fines on the server, indexes and validators, migrations with backups, 12 test suites.
- Three things stop it from being a foundation you can build on "with no worries":
  1. **Anyone can sign in as anyone** (sign-in has no proof of Roblox ownership). Every other protection depends on identity, so this is the one real blocker.
  2. **Adding a feature means editing 5 to 6 places by hand**, mostly in a 1,555-line `App.tsx`. There is no panel/system registry.
  3. **The app is heavy**: about **155 MB of assets** in `public/`, five different front-end frameworks inside iframes, and a 269 MB installer. "Compact" is the opposite of that today.

Fix those three and the rest is normal feature work.

---

## 2. What is solid (keep it, build on it)

| Area | Why it is good |
|---|---|
| Native shell (`src-tauri`) | Click-through by widget rects, F-key-only hotkeys that fire only while Roblox is in front, focus handed back to Roblox, multi-monitor events, rotating log file, place-ID check so the overlay only wakes in Night Town. |
| Single origin | One local server on `127.0.0.1:37373` serves the UI and iframes and proxies `/api`. No CORS problems, cookies work, backend URL is configurable. |
| Money | Server-authoritative. Typed operations (`deposit`, `withdraw`, `transfer`, `fine_payment`, `valet_fee`), one conditional `$inc` each, transfer audit trail, refunds on failure. This is the pattern every other system should copy. |
| Data model | `docs/DATA-PLAN.md` has clear conventions (citizenId everywhere, string public IDs, integer money, audit fields, `snake_case` collections), indexes created at startup, warn-only validators, migrations with dry run + backup. |
| Item give | Server-side transfer with inventory revisions, so two clients cannot overwrite each other. |
| Police / MDT | Police-only checks on MDT actions, police roster in the database (no more shared fake officer), reports/BOLOs/warrants persisted. |
| Tests and checks | Backend 12 suites, Rust 10 tests, avatar 33 tests, lint/tsc/clippy clean, `npm audit` 0. A CI workflow exists. |

---

## 3. Gaps that block "compact"

Measured from the folder today:

| What | Size | Problem | Fix |
|---|---|---|---|
| `public/loading/assets/background.webm` | **34 MB** | Loading-screen video, embedded in every install | Re-encode to ~720p / short loop (target < 5 MB) or a still image + CSS motion |
| `public/fonts/thmanyah/…pdf` (font guideline PDF) | **18.7 MB** | A PDF document shipped inside the app | Move out of `public/` (it is not a font) |
| `public/vehicleshop/` | **39.6 MB, 809 files** | Mostly PNG images; `util.js` (jQuery copy) unused | Convert images to WebP, drop unused images, or lazy-load from the backend |
| `public/phone/` | 25.5 MB | Includes a 4.3 MB **GTA V map SVG** (`img/maps/gtav-map.svg`) and an American payphone frame; GTA assets have nothing to do with ER:LC | Remove GTA leftovers, keep only the ER:LC map |
| `public/mdt/images` | 11 MB | Four 2.5 MB PNG "camera" images and a map JPEG | WebP at 1/5 the size |
| `public/police_hub/`, `public/police_badge/` | 3.9 MB | **Not loaded at all**: the app uses the native `NightPoliceHub.tsx` and `NightBadge.tsx` | Remove from the build (ask before deleting, per your rule) |
| `public/loading/assets/music/late-nights.mp3` | 5.6 MB | Background music | Lower bitrate (96 kbps is enough) |
| Root `package.json` | — | `mongodb` and `livekit-server-sdk` are **server libraries in the desktop app's dependencies** | Remove from the front end; they belong only in `backend-standalone` |

**Rough target:** `public/` from ~155 MB to **25–35 MB**, installer from 269 MB to well under 100 MB, without changing any feature.

**Five frameworks in iframes** (Vue 3 phone, React 19 radio, Svelte MDT, Vue 3 death screen, jQuery vehicle shop, plus jQuery/Bootstrap/Materialize in `atm/`). Each one ships its own runtime, styles and fonts, and each needs its own "shim" to talk to the app. This is the main reason the app feels heavy and why "iframe problems" keep coming back. The vendored apps also have **no license file** (see `public/VENDOR.md`): if any came from paid FiveM resources, you should not redistribute them.

**Long-term direction (not urgent):** replace iframes one at a time with native React panels, starting with the smallest ones. The ATM, badge and police hub are already native, which proves the approach. Suggested order: vehicle shop (simple, 40 MB) → death screen → radio → MDT → phone (biggest, last).

---

## 4. Gaps that block "RP basics"

Status key: ✅ works on the server · 🟡 partial / client-trusted · ❌ missing or fake

| RP basic | Status | What is missing |
|---|---|---|
| **Identity / sign-in** | ❌ **Critical** | `POST /api/auth/roblox-verify` gives a device token for **any Roblox username** with no proof. `GET /api/auth/check-device` gives a token from the **HWID header alone**. Anyone can become any player and spend their money. Fix: Roblox OAuth (the backend already has `verifyRobloxAccessToken`) or a bio-code check ("put this code in your Roblox bio"). Also: Discord OAuth never checks `state`; logout by `x-hwid` needs no auth. |
| Characters | ✅ | Max 2 per account, created on the server first. Minor: check-then-insert race (unique index catches it). |
| Money / bank / ATM | 🟡 | Server-authoritative. **ATM PIN is still checked in the client** and stored in plain text (migration M4, not approved). |
| Salary / jobs | 🟡 | Shift engine pays salary from ER:LC presence. **Only police exists as a real job.** EMS, fire, DOT, mechanic, taxi are mentioned in a few places but have no job model, no grades, no duty, no pay table. |
| Inventory / items | 🟡 | Give-item is server-side. But the client still sends the whole inventory, so a client can **invent items**. There is **no server item catalogue**. Using food/water does not change hunger/thirst (`NightInventory` never calls `useInventoryItem`), and the HUD does not show them. Empty inventories show sample items. |
| Phone | 🟡 | Contacts, notes, passcode, settings, banking and bills are saved. **Messages, calls, mail, gallery, call history and social apps answer `not_supported`.** For RP, SMS and calls are the two that matter. |
| Police / MDT | 🟡 | Search, reports, BOLOs, warrants, citations, roster saved. **Charges, jail, impound, evidence, licences, mugshots, dispatch** answer 501. |
| EMS / death | ❌ | Death screen opens from the kill log, but `/api/death/*` does not exist, there is no EMS job, no revive, no hospital bill. |
| Vehicles | 🟡 | Purchase is server-side. Garage state route exists per the data plan. No police impound flow, no registration/plate lookup beyond MDT search. |
| Licences / ID card | ❌ | No driver's licence, weapon licence or civilian ID. MDT stores `licenses: {}` but nothing writes it. |
| Radio / voice | 🟡 | LiveKit radio and proximity voice wired. **PD/EMS channels are not role-gated**: any player can join police radio. |
| Map / zones / postal | ✅ | ER:LC position, postal and zones work; map editor saves are dev-only. |
| Staff / admin tools | ❌ | No staff role, no way to fix a player's money, give a job, ban, or see logs from inside the app. Today, staff actions mean editing MongoDB by hand. |
| Fake data shown as real | 🟡 | `onlineCount = 1` in the pause menu, sample inventory items, a "signed session cookie" (`POST /api/session`) that is actually a no-op stub that stores nothing. |

**The minimum RP loop** a compact app needs: sign in safely → pick a character → have a job with pay → hold money and items the server trusts → phone to text/call → police can search, fine, arrest → EMS can revive → staff can fix mistakes. Today the bold gaps in that loop are: **safe sign-in, a job model, a server item catalogue, phone SMS/calls, arrest/jail, EMS, and staff tools.**

---

## 5. Architecture verdict

### Layers: well organized ✅
```
Roblox (ER:LC)  ──log file──▶  Tauri shell (Rust)  ──events──▶  React UI  ──/api──▶  Local proxy  ──▶  Node backend  ──▶  MongoDB
                                  hotkeys, click-through,           panels, HUD,                         money, items,
                                  focus, place-ID gate               stores                               jobs, police
```
Each layer has one job. Keep it.

### Inside the layers: needs cleanup before you add more

| Problem | Where | Why it hurts new features |
|---|---|---|
| **God component** | `src/App.tsx`, 1,555 lines, 43 hooks: auth flow, avatar gate, overlay wake, 14 `xxxOpen` states, ER:LC polling, session, dev tools, all panels | Every new panel edits this file. Merge conflicts and side effects every time. |
| **No panel registry** | Adding one panel touches: `App.tsx` (state + JSX), `KeybindHandlers` interface, `closeActive` list, `settingsStore` `KeybindAction`, the Rust `system` names in the contract, translations | Easy to forget one; the close key or a hotkey silently breaks. |
| **Game rules in the client** | `src/lib/gameStore.ts` (939 lines) still holds starter inventory, item use, fines logic, blank templates | Rules can drift from the server; a cheater edits the client. |
| **Five UI stacks** | iframes (section 3) | Each needs a shim, bridge rules and its own fixes. |
| **Mixed translations** | 120 inline `language === 'ar' ? … : …` checks (68 in `App.tsx`) next to a proper `i18n/` system used ~30 times | New text goes wherever the last person put it. |
| **Branches and remote** | Work lives on `feat/production-single-origin`; `main` was last moved around 11 Dec; `revival` and `data-model` also exist. No GitHub remote, so the CI workflow **never runs**. | You cannot tell which branch is "the app", and nothing backs the code up off your PC. |
| **Iframes share the app's origin and IPC** | `capabilities/default.json` grants Tauri IPC to `http://127.0.0.1:37373/*`, the same origin the vendored iframes run on | Unlicensed third-party bundles run with the same rights as your own code. Sandbox them or serve them from the second port without IPC. |

### Verdict
**Organized well at the top level, not yet a safe foundation underneath.** You do not need a rewrite. You need four "foundation" pieces (section 6), then every new feature follows one recipe.

---

## 6. The foundation to build before new features

These four make future work predictable. Build them in this order.

### F1. Real identity (blocker)
- Roblox OAuth sign-in (or bio-code), check-device only refreshes a token that already exists, Discord `state` check, logout needs the token.
- After this, every route can trust `req.user.id`.

### F2. One panel registry (front end)
A single file, e.g. `src/systems/registry.ts`:
```ts
{ id: 'phone', component: lazy(() => import('./phone')), defaultKey: 'F1',
  requires: { item: 'phone' }, role: null, kind: 'modal' }
```
- `App.tsx` renders open panels from the registry; one `openPanels` store replaces 14 `useState`s.
- Keybinds, close-all, settings labels and the Rust `set_keybinds` payload are all generated from it.
- Adding a feature = add one folder + one registry line.

### F3. Server catalogues (backend)
- `items` catalogue (name, label, weight, max stack, usable effect). Server creates items; client only moves/uses them by slot. `use` is a server route that applies hunger/thirst.
- `jobs` catalogue (police, ems, fire, mechanic…; grades, pay per minute, radio channels, permissions). Replace `isPoliceJob()` string matching with `hasPermission(char, 'mdt.search')`.
- Role-gate radio channels from the same table.

### F4. One feature recipe (write it in `docs/ADDING-A-FEATURE.md`)
1. Backend: `services/<feature>Store.js` (rules, atomic writes) + `routes/<feature>.js` (auth, ownership/permission, input validation) + indexes in `schema.js` + a test file.
2. Front end: `src/systems/<feature>/` (panel, API calls, translations in `i18n/`) + one registry line.
3. No new iframes. No game rules in the client. No inline `language === 'ar'`.

---

## 7. Prioritized to-do

**P0: before more players use it**
1. Fix sign-in (F1). *Biggest risk in the whole project.*
2. Set up a private GitHub repo and push all branches; merge the finished branch into `main` so there is one truth. CI then runs on every push.
3. Role-gate PD/EMS radio channels.
4. Move the ATM PIN check to the server and hash PINs (approve migration M4).
5. Remove the no-op `/api/session` stub or make it real; remove fake data (`onlineCount = 1`, sample items).

**P1: make it compact (no feature change)**
6. Shrink `public/`: video, font PDF, PNG→WebP, GTA map, unused `police_hub/` and `police_badge/`, MP3 bitrate (section 3). *Ask-before-delete list to be approved by you.*
7. Remove `mongodb` and `livekit-server-sdk` from the desktop app's `package.json`.
8. Sandbox iframes (no Tauri IPC for vendored bundles).

**P2: foundation**
9. Panel registry and split `App.tsx` (F2): auth flow, avatar gate, overlay wake and ER:LC polling become their own hooks/files.
10. Items and jobs catalogues on the server (F3); hook up item use → hunger/thirst → HUD.
11. Move all inline Arabic/English strings into `i18n/`.
12. Write `docs/ADDING-A-FEATURE.md` (F4).

**P3: RP basics on the new foundation**
13. Phone SMS and calls (contacts already exist).
14. Arrest/jail + charges + impound in the MDT.
15. EMS job: revive, hospital bill, death screen backed by the server.
16. Licences and civilian ID.
17. Staff panel: give job, adjust money with a reason (logged), view transfers, kick from app.

**P4: polish**
18. Replace iframes with native panels one by one (vehicle shop first).
19. Check every vendored bundle's license; replace any you cannot prove you may ship.

---

## 8. What I could not check
- Anything that needs the game window running (the in-game checklist from the revival report, now in the git history, still applies).
- Git history: I read branch pointers only, so "main is behind" is based on its last-update time, not a commit comparison.
- The live NightUi server and database (this review read only the local folder).
