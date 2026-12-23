# NightOS Overlay — ERLC Desktop Roleplay Overlay

A high-performance, transparent **Windows Desktop Overlay Application** built for **Roblox Emergency Response: Liberty County (ERLC)**. Powered by **Tauri 2 (Rust)**, **React 19**, **TypeScript**, **LiveKit Client**, **Web Audio API**, and **Tailwind CSS**.

> 💡 **Desktop Application vs. Web:**  
> This project is a **Native Windows Desktop Application** (NSIS `.exe` installer), **NOT a website**. It runs as an always-on-top, frameless, transparent desktop window on top of Windows and Roblox, featuring precision OS cursor hit-testing. Most subsystems are native React; the phone, radio, MDT, dealership and death screen are prebuilt pages loaded in same-origin iframes (see [`public/VENDOR.md`](public/VENDOR.md)).

---

## 🧱 Architecture (Tauri v2)

- **Rust shell (`src-tauri/`)** creates the transparent overlay window, the system tray, the Roblox log watcher (`watcher/`), the low-level keyboard hook (`input/hook.rs`), and the click-through hit-test loop (`overlay/clickthrough.rs`).
- **Single-origin local shell:** an Axum server inside the app (`src-tauri/src/server/`) listens on `http://127.0.0.1:37373` (fallback `37374`). It serves the React build (embedded in the release `.exe`) and the iframe apps from `public/`, and reverse-proxies `/api/*`, `/health` and `/ready` to the backend. The UI, every iframe and every relative `/api` call therefore share one origin (no CORS, cookies work). In development the window uses Vite's dev server (`http://localhost:5173`) instead.
- **Backend URL** is resolved from `NIGHTOS_BACKEND_URL`, then `nightos.config.json` next to the executable (see `nightos.config.example.json`), then the built-in default (local backend in debug, cloud host in release).
- **Backend (`backend-standalone/`)** is a Node/Express API (MongoDB, LiveKit, ER:LC) that the shell proxies to.
- **Ownership rule:** Rust owns the window, its click-through and focus flags, and global hotkeys; React owns UI state. React tells Rust what it needs through Tauri commands (`set_overlay_mode`, `set_widget_rects`, `set_keybinds`, …) and reacts to Rust events (`hotkey-toggle`, `radio-ptt-state`, `displays-changed`, …). The command/event contract and the rest of the design are in [`ARCHITECTURE.md`](ARCHITECTURE.md); changes are in [`CHANGELOG.md`](CHANGELOG.md).

---

## 🌟 Key Features & Subsystems

| Subsystem | Keybind / Trigger | Description | Technology |
|---|---|---|---|
| **Voice Engine** | `V` (Proximity), `G` (Radio PTT) | 2D Proximity Spatial Audio, Telephone bandpass, Police Radio VHF crunch & dual-routing | LiveKit + Web Audio API + Rust keyboard hook (radio PTT) |
| **Night Phone** | `F1` *(Req. Item)* | Smartphone OS (Dynamic Island, Maze Bank, Valet Garage, Live Calls, SMS, Camera Viewfinder) | Vue 3 app in an iframe (`public/phone`) |
| **Tactical Radio** | `F5` *(Req. Item)* | Realistic walkie-talkie chassis with LCD channel display, active transmissions & PTT | React app in an iframe (`public/radio`) + LiveKit |
| **Police Hub** | `F10` *(Police Only)* | Department roster, on-duty status switcher, real-time SSE officer tracking | React 19 + Tailwind CSS (Native) |
| **Police MDT** | `F6` *(Police Only)* | Tactical Police Terminal: 911 Dispatch, Citizens DB, Vehicles, BOLOs, Warrants, Incidents | Svelte app in an iframe (`public/mdt`) |
| **Police Badge** | Inventory / HUD *(Req. Item)* | 3D Interactive Police Shield & Citizen ID Card with realistic 3D mouse rotation | React 19 + 3D CSS Transforms (Native) |
| **Interactive ATM** | `E` *(At ATM)* | Realistic ATM machine with card insertion, PIN pad, quick withdrawals, deposits & balance | React 19 + Framer Motion (Native) |
| **Dealership** | `E` *(At Dealer)* | Vehicle showroom, categorized specs, interactive color swatches, instant test-drive & buying | jQuery page in an iframe (`public/vehicleshop`); backend route `POST /api/player/character/:citizenId/vehicle/purchase` prices and charges from its own catalogue |
| **Inventory System** | `F2` | 24-slot (3×8) drag-and-drop container with item-permission checks for Phone, Radio, Badge | React 19 UI |
| **Player HUD** | Always (In-Game) | Top-right money counter (Cash & Bank), citizen ID badge, and server indicator | React 19 HUD |
| **Zone Indicator** | Dynamic | Top-center status indicator displaying `SAFE AREA` and `DANGER AREA` with subtle glow | React 19 Header Overlay |
| **Death Screen** | On 0 HP / KillLogs | Incapacitation overlay with ECG heartline, audio heartbeat, and respawn countdown | Vue 3 app in an iframe (`public/deathscreen`) |
| **Avatar Identity Lock** | Creation / Settings | Approved avatar baseline, explicit per-asset classification, and warn/block/review verification | Roblox OAuth 2.0 + Avatar API + MongoDB |
| **ox_lib Engine** | Programmatic | Native alert dialogs, contextual menus, text UI, radial progress, and notifications rail | React 19 ox_lib Engine (100% Native) |

---

## 🎙️ Voice Communication Engine (Roblox ER:LC)

Tailored specifically to Roblox ER:LC's 2D map coordinate system:
- **Coordinate System:** 2D Map plane ($3121 \times 3121$ px centered at `0,0`) using `LocationX` and `LocationZ`.
- **Scale:** `PIXEL_TO_METER_SCALE = 0.28` (converts ER:LC map coordinate units to meters).
- **2D Proximity Spatial Audio:**
  - Web Audio `PannerNode` with `panningModel = 'equalpower'` positioned at `(0, 0, -DistanceMeters)` to eliminate stereo bias.
  - Linear range attenuation: **WHISPER** ($5\,\text{m}$), **NORMAL** ($15\,\text{m}$), **SHOUT** ($35\,\text{m}$).
- **Phone Call Logic (Dual-Routing):**
  - Highpass at $300\,\text{Hz}$ + Lowpass at $3400\,\text{Hz}$.
  - Private Earpiece ($100\%$ volume) vs. Speakerphone Mode (spatial emitter at receiver coordinates with $4\,\text{m}$ radius for bystanders).
  - Proximity leakage: local voice simultaneously broadcasts over 2D proximity audio.
- **Police Radio / Walkie-Talkie:**
  - $1200\,\text{Hz}$ Bandpass Filter ($Q = 3.0$) + `WaveShaperNode` soft-saturation distortion.
  - Active only for participants on matching `radioFrequency`.
  - Local voice proximity leakage so nearby bystanders hear the player speaking into their mic.
  - Radio start/stop audio cues with procedural Web Audio oscillator fallbacks.
- **20Hz High-Frequency Sync Loop:**
  - Publishes local participant state (`x`, `z`, `voiceRange`, `audioMode`, `radioFrequency`, `isSpeakerphone`) every $50\,\text{ms}$ over an unreliable/lossy WebRTC data channel (`reliable: false`).
- **Low-Level Global Hotkeys:**
  - A Rust `WH_KEYBOARD_LL` hook (`src-tauri/src/input/hook.rs`) observes keys without swallowing them and emits `radio-ptt-state` and `hotkey-toggle` events (see Hotkeys & Shortcuts below).

---

## 🚀 Application Lifecycle & In-Game Rules

1. **Silent Background Process:**
   - Starts with a Windows system tray icon and a passive overlay window: every click and key goes to Roblox. A small hint shows the key that opens NightOS (`F8`).
   - Monitors `%LOCALAPPDATA%\Roblox\logs` with the Rust log watcher (`src-tauri/src/watcher/`) without memory hooking (100% Roblox Anti-Cheat compliant).
   - Detects entry into ERLC Main (`#2534724415`) and Testing (`#3295831924`).
2. **Sign-in Sequence** (after `F8` or tray **Force Overlay**):
   - **Loading Screen:** App assets preloader and service boot.
   - **Character Selection / Creation:** Supports up to **2 characters** (Main and Secondary).
   - **In-Game Lock:** Once a character is chosen and the player enters the city, character selection is locked for the remainder of the session.
3. **Passive by default, interactive on request:**
   - The window is `WS_EX_TRANSPARENT | WS_EX_NOACTIVATE` while passive, so the overlay never eats a click or takes the keyboard from Roblox.
   - `F8` (Use Overlay) or opening any menu makes it interactive (`set_overlay_mode(true)`). `F8` again, `Escape` or closing the last menu gives the mouse and keyboard back and focuses Roblox again.
   - The phone and radio can be clicked without leaving the game by holding `Alt` over them (`set_widget_rects` + a 16 ms Rust hit-test in `src-tauri/src/overlay/clickthrough.rs`). The HUD is display-only.
4. **Inventory Item Gating:**
   - Tools like **Phone, Tactical Radio, and Police Badge** cannot be toggled unless the corresponding item exists in the player's inventory.
5. **Standalone Garage Removed:**
   - Vehicle ownership and garage operations are consolidated into the Phone OS and Dealership.

---

## 🛡️ Avatar Identity Lock

First-time character creation offers exactly two paths:

1. **Use My Existing Roblox Avatar** — imports the current avatar, previews every supported property, lets the player correct anything that could not be retrieved, reviews lock settings, and saves the approved baseline.
2. **Create Character Manually** — configures every supported property by Roblox asset ID, body color, scale, animation ID, and avatar type.

The baseline is written once during first-time creation. Later entries verify the current avatar against it. It is only replaced through an explicit authorized character-edit or profile-reset workflow in **Settings → Avatar Profile**, never silently.

**Locked identity:** `Head`, `Face`, `HairAccessory`, the six body colors, the five body parts, all six scales, the nine animation slots, and `PlayerAvatarType`. Beard and scar are internal fields because Roblox exposes no dedicated avatar properties for them.

**Changeable cosmetics:** hats, face/neck/shoulder/front/back/waist accessories, shirts, pants, and graphic T-shirts. Every asset can also be classified explicitly as **Locked**, **Changeable**, or **Ignored**; Roblox attachment categories are not treated as reliable semantic labels.

**Verification:** compares every configured locked field, treats accessory lists as unordered sets, uses a `0.005` numeric tolerance for scales, and distinguishes **Match**, **Confirmed Change**, and **Unable to Verify**. A property that could not be retrieved is never reported as a confirmed change, and confirmed differences show the exact expected and current values. Entry checks always request a fresh avatar (with a short server-side cooldown) instead of trusting cached setup data. If Roblox returns an incomplete asset list, a missing locked asset is reported as **Unable to Verify**, not as removed.

**Scale bounds:** `BodyTypeScale` and `ProportionScale` accept `0-1`. `HeightScale`, `WidthScale`, `DepthScale`, and `HeadScale` accept `0-10` as a NightOS sanity guard; Roblox does not publish official multiplier bounds, and values above `1` are valid.

**Policies:** `warn` shows the differing fields and lets the player continue, `block` prevents entry, and `review` prevents entry and records that staff review is required. Unknown/unavailable fields never trigger `block` or `review`.

> ⚠️ **Enforcement boundary:** a desktop overlay cannot kick or modify a player inside an arbitrary Roblox game. Real in-game enforcement requires server-side code in an authorized Roblox experience that reads the same approved baseline. NightOS only gates its own overlay entry and records verification results.

### Avatar API

The avatar import reads public Roblox data and the signed-in player's Roblox ID (see Sign-in below). The old per-avatar Roblox OAuth routes (`/api/avatar/oauth/*`) are placeholders and are not used.

- **Docs:** [Avatar API v4](https://create.roblox.com/docs/cloud/reference/domains/avatar)
- **Endpoints used:** `GET https://avatar.roblox.com/v4/avatar/users/{userId}`, `GET https://avatar.roblox.com/v1/users/{userId}/currently-wearing`
- **Rate limits:** not documented per endpoint. NightOS honors `429` and `retry-after`, backs off with a bounded retry budget, and reports network failures as **Unable to Verify**.

---

## 🔑 Sign-in (Discord + Roblox)

A player signs in with **both** Discord and Roblox, on their official OAuth pages, in the normal browser. There is no fallback: if either is down, nobody signs in.

- **Discord is the account.** The player must be in the Night Town Discord server, have the whitelist role, and have none of the blocked roles (banned, not whitelisted). The bot re-checks this while the session lives.
- **Roblox is the player.** The name, ID and avatar the app shows come from Roblox. Characters stay keyed by the Roblox ID.
- The backend holds both client secrets and uses PKCE and a one-time `state`. The app gets a session token (`nightos_st_…`, 30 days, revocable) and never sees a secret.

Flow, endpoints, refusal codes and the NightUi settings: [`docs/ACCOUNTS.md`](docs/ACCOUNTS.md).

## 🌐 NightUi Remote Hosting Backend & BFF Proxy

The **NightUi hosting server** (`https://nightui.awtadlabs.com`, the release builds' default backend; Node.js >= 20.19, started with `node .` on port 20025; Plan 1: 50% CPU / 200 MB RAM / 1 GB disk) operates as a high-reliability, zero-secret-leakage cloud backend for NightOS:

- **BFF Architecture:** The React overlay talks solely to same-origin `http://127.0.0.1:<port>/api/*`. The Rust local shell forwards every `/api/*`, `/health` and `/ready` request to the configured backend, streams SSE without buffering, rewrites `Set-Cookie`/`Location` for the `127.0.0.1` origin, rejects cross-origin requests and adds an `x-hwid` header derived from the Windows MachineGuid.
- **Authentication:** The backend accepts an account session token (`Authorization: Bearer nightos_st_...`, or the HttpOnly `nightos_session` cookie for SSE) from the Discord + Roblox sign-in, plus an optional `X-NightOS-Citizen` header whose ownership is checked in MongoDB. Old device tokens (`nightos_dt_...`) and raw Roblox tokens work only while `LEGACY_DEVICE_TOKENS=true` during the rollout. No shared API secrets or credentials are ever shipped in the desktop client bundle.
- **No embedded fallback:** the Electron-era embedded server and direct MongoDB connection are gone; if the backend is unreachable, `/api` calls fail with a proxy error.
- **Production Hardening:**
  - **Structured Logging & Request IDs:** Correlates every HTTP transaction with `X-Request-Id` and sanitizes sensitive tokens from logs.
  - **Scrypt Tactical Radio Passwords:** Frequency channels feature cryptographically secure `scrypt` hashing with constant-time equality checks and legacy SHA-256 backward compatibility.
  - **In-Memory Rate Limiting:** Sliding-window rate limiters prevent API flooding and protect LiveKit minting endpoints.
  - **Zero Public PII:** Character, inventory, bank balances, and Police MDT endpoints are strictly gated behind authenticated ownership and role checks.

---

## ⌨️ Hotkeys & Shortcuts

All keys are rebindable in **Settings → Keybinds** (`src/lib/settingsStore.ts`). Defaults:

| Default key | Action | Notes |
|---|---|---|
| `F8` | Use Overlay | Takes the mouse and keyboard from Roblox; `F8` again or `Escape` gives them back |
| `F1` | Toggle Night Phone | Requires a phone in the inventory |
| `F2` | Toggle 24-slot inventory | |
| `F3` | Toggle City Map | |
| `F4` | Close active window | `X` and `Escape` also close a focused panel |
| `F5` | Toggle Tactical Radio | Requires a radio in the inventory |
| `Escape` | System settings / pause menu | Only while the overlay is focused |
| `F10` | Toggle Police Hub | Police only |
| `F6` | Toggle Police MDT | Police only |
| `E` | Interact | Opens the ATM or dealership when standing at one |
| `Alt` (hold) | Click the phone or radio | Without leaving the game |
| `V` (hold) | Proximity voice push-to-talk | |
| `G` (hold) | Radio push-to-talk | |
| `H` | Cycle voice range | WHISPER ($5\,\text{m}$) $\to$ NORMAL ($15\,\text{m}$) $\to$ SHOUT ($35\,\text{m}$) |
| `Ctrl+Shift+D` / `Ctrl+Shift+M` | Developer menu / map editor | Staff and owner only, while the overlay is focused |

### Global hotkey rules

While Roblox (not the overlay) has focus, keys reach NightOS only through the Rust keyboard hook. The hook never swallows a key (it always calls `CallNextHookEx`) and fires `hotkey-toggle` once per key press (no auto-repeat), only when a target ER:LC session is active and the Roblox player window (`RobloxPlayerBeta.exe`) is in front. React sends the bindings with `set_keybinds`:

- `F9` (Roblox developer console), `F11` (Roblox fullscreen) and `F12` cannot be bound: Roblox reacts to them too. Settings warns about older saved binds that use them. Saved keys still on the old letter defaults (`P`, `Tab`, `M`, `X`, `F9`, `F11`) move to the new F-key defaults on load, unless the player already uses that F-key elsewhere.
- Only F-keys (F1–F24) are sent. Letters, digits, Space and Tab would fire while typing in Roblox chat, and `Escape` belongs to the Roblox menu; those keys work only while NightOS is focused. Settings shows which systems are window-only.
- `E` (ATM / dealership) is window-only for the same reason.
- Radio push-to-talk uses the `radioPtt` key when it is an F-key, otherwise `CapsLock`; the hook reports it as `radio-ptt-state`.

The full contract is in [`ARCHITECTURE.md`](ARCHITECTURE.md#9-rust--front-end-contract). The tray icon menu offers **Force Overlay** and **Quit**.

---

## 👥 How work is done

Changes are made by Claude agents, each in its own lane (backend, database, desktop overlay, UI and RP features, QA and release), coordinated by a Lead. Every change goes on a branch with a pull request into `main`, and QA checks it before merge. The rules every agent follows, and who owns what, are in [`CLAUDE.md`](CLAUDE.md).

Everything about the project lives in two places: this repository (source code, docs, decisions, reviews on pull requests) and the NightUi server on Awtad (the running backend, its secrets and the database backups). Nothing depends on anyone's PC; the owner's PC is only used to test released builds in Roblox.

| Doc | What |
|---|---|
| [`CLAUDE.md`](CLAUDE.md) | Team rules and agent lanes (read first) |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | The owner's decisions so far, and why |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Design, file map, Rust ↔ front-end contract |
| [`docs/ACCOUNTS.md`](docs/ACCOUNTS.md) | Discord + Roblox sign-in |
| [`docs/DATA-PLAN.md`](docs/DATA-PLAN.md) | MongoDB collections, indexes, access rules |
| [`docs/RP-FOUNDATION-REVIEW.md`](docs/RP-FOUNDATION-REVIEW.md) | Code review of the foundation (December 17): what is solid, what is missing |
| [`docs/ERLC-API-INSIGHT-IDEAS.md`](docs/ERLC-API-INSIGHT-IDEAS.md) | Feature ideas from the ER:LC API |
| [`DESIGN.md`](DESIGN.md) | UI design system (shadcn/ui, dark blue theme) |
| [`CHANGELOG.md`](CHANGELOG.md) | What changed, newest first |

Pull requests carry the details of each change, and QA posts its review on each one. Older plans and reports were removed from the tree on December 17; they are still in the git history.

---

## 🛠️ Getting Started

### Prerequisites
Only needed to build or run the app yourself; CI and releases build on GitHub.
- **Windows 10 / 11** (64-bit) with the WebView2 runtime (preinstalled on Windows 11).
- **Node.js 22**.
- **Rust** (stable, via rustup) with the MSVC toolchain and the Windows SDK (Visual Studio Build Tools, "Desktop development with C++"). This is what CI uses.
- A PC without Visual Studio can build with MinGW or xwin instead; put those paths in your user-level `%USERPROFILE%\.cargo\config.toml`, never in the repo.
- On a low-memory PC set `CARGO_BUILD_JOBS=1`.

### 1. Install
```bash
npm ci
cd backend-standalone && npm ci
```
The backend reads `backend-standalone/.env` (see `.env.example`): `MONGO_URI`, LiveKit and ER:LC keys. Without `MONGO_URI` it still starts, with database features off.

### 2. Run
| Goal | Command |
|---|---|
| Full desktop app (Tauri dev window) | `npm run tauri:dev` (start the backend first: `cd backend-standalone && node index.js`, port `20025`) |
| UI only, in any browser | `npm run dev:web`, then open `http://localhost:5173` |

In the browser preview there is no Tauri runtime. The app starts awake, Tauri events are no-ops, and `/api` is proxied to `http://127.0.0.1:20025` (override with `VITE_BACKEND_URL`). After signing in with a staff account, **Ctrl+Shift+D** opens the dev bar and **Ctrl+Shift+M** the map editor. Cash grants, the team switch and map saves show only in development builds, because the live server refuses them.

### 3. Check
| Check | Command |
|---|---|
| Lint (oxlint) | `npm run lint` |
| Types + production bundle | `npm run build` |
| Arabic-strings guard | `node scripts/check-i18n.cjs` (also fails on new inline `language === 'ar'`; after removing some, `node scripts/check-i18n-inline.cjs --update`) |
| Avatar logic tests | `npm run test:avatar` |
| Rust unit tests | `npm run test:rust` (writes the Common-Controls manifest the test exe needs) |
| Rust lint | `cd src-tauri && cargo clippy --all-targets` |
| Local shell proxy smoke test | `npm run test:proxy` (needs a debug build in `CARGO_TARGET_DIR`) |
| Backend tests (mocked, no DB) | `cd backend-standalone && npm test` |

CI (`.github/workflows/ci.yml`) runs lint, build, the translation check, the avatar tests, `cargo check`, clippy, the Rust tests and the backend tests on Windows for every pull request and every push to `main`. A PR is merged only when CI is green and QA has checked it.

### 4. Build the installer
The installer is built on GitHub by the **Release** workflow (next section). To build one yourself: `npm run tauri:build`. The NSIS installer lands in `src-tauri/target/release/bundle/nsis/`. The release `.exe` embeds `dist/` and serves `public/` itself.

### 5. Release
Releases are built on GitHub, not on a PC.
1. Everything for the release is merged into `main` and CI on `main` is green.
2. When the release needs new backend code, the backend is deployed to NightUi first (only on the owner's go-ahead, with a database backup).
3. In a PR, bump `version` in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` (all three must match), and move the `Unreleased` notes in `CHANGELOG.md` under the new version. Merge it.
4. Tag `main` with `vX.Y.Z` and push the tag. The **Release** workflow (`.github/workflows/release.yml`) checks the tag matches the versions, builds the installer on Windows and publishes `NightOS-Overlay-Setup-X.Y.Z.exe` with its SHA-256 as a GitHub release.
5. The owner downloads it from the release page and tests it in Roblox: install, sign in, open each panel, F8 in and out.

The installer is not code-signed, so Windows SmartScreen may warn on first run ("More info" → "Run anyway").

### Naming
The product is **NightOS Overlay** everywhere. Two old names stay on purpose: the bundle identifier `com.nightrp.nightui` (changing it would move players' saved data and break in-place upgrades) and the backend host `nightui.awtadlabs.com` (the Awtad server is named NightUi).

### Where things live
| Path | What |
|---|---|
| `src/App.tsx` | App state machine (loading → sign-in → characters → in game) and which panel is open |
| `src/components/systems/` | In-game panels (phone, radio, MDT, ATM, inventory, map, settings, …) |
| `src/components/hud/`, `src/screens/` | HUD pieces and full-screen screens |
| `src/lib/` | Stores (`gameStore`, `settingsStore`, `coordinateEngine`), API clients, `tauriApi.ts` (the only place that talks to Rust), `frameBridge.ts` (iframe messaging) |
| `src/modules/` | Module manifest, registry, `PanelHost` and one renderer per panel |
| `src/hooks/` | Keybinds, click-through rect registration, voice |
| `public/<app>/` | Prebuilt iframe apps (see `public/VENDOR.md`) |
| `src-tauri/src/` | Window, tray, keyboard hook, click-through loop, local server/proxy |
| `backend-standalone/` | Express API (routes in `src/routes/`) |
| `ARCHITECTURE.md` | Design, file map and every Rust command and event the UI uses |
| `CHANGELOG.md` | What changed, newest first |
| `docs/DECISIONS.md` | Owner decisions |

### Adding a panel
Every panel is a module in `src/modules/`:
1. Add an entry to `MODULE_MANIFEST` in `src/modules/manifest.ts`: its `id`, `kind`, a `title` translation key, and flags. `takesInput` makes the overlay interactive while it is open (menus like the ATM or MDT); leave it off for widgets that stay beside the game (phone, radio). `requires` holds the rules (`permission`: a key the server sent, see `docs/ROLES-PERMISSIONS.md`; `police`; `anyItem`) and `denied` the refusal toast for each rule. Permission keys only hide what the server would refuse; every route checks again. `closeWithAll` / `closeOnSignOut` / `backdrop` replace the hand-written lists that used to live in `App.tsx`.
2. Create `src/modules/<id>.tsx` with a renderer that takes `{ ctx }` (`ModuleContext`: game store, voice, notify, `can(key)`, `isOpen`, `set`, `request`) and register it in `src/modules/registry.tsx`. The registry type refuses a manifest entry without a renderer. Each module renders inside its own error boundary, so a crash closes only that module.
3. Put the panel itself in `src/components/systems/NightThing.tsx`. A **widget** calls `useRegisterWidgetRect('thing', isOpen, ref)` so it can be clicked with `Alt` held while the overlay is passive.
4. For a hotkey, add the action to `KeybindAction` and `DEFAULT_KEYBINDS` in `src/lib/settingsStore.ts`, set `keybind` on the manifest entry and add the id to `KEYBIND_ORDER`. Only F-keys work while Roblox has focus (`GLOBAL_HOTKEY_ACTIONS`).
5. Open it from other code with `ctx.request(id, 'open' | 'toggle')`, which applies the same rule and toast as the keybind.
6. Run `npm run test:modules` (also in CI): unique ids and keys, F-keys only, no F9/F11/F12, and every string in both languages.
7. A rarely used, heavy panel can load on demand with `React.lazy`, as the dev bar and map editor modules do.

### Adding an iframe app
1. Build it with relative asset paths (for a Vite app, `base: './'`) and copy the output to `public/<name>/`. Record it in `public/VENDOR.md`.
2. Render `<iframe src="./<name>/index.html" />` in a panel. It is same-origin, so `/api` calls and the device cookie work as they do for the main UI.
3. Exchange messages with `postToFrame` / `useFrameMessages` from `src/lib/frameBridge.ts`, and use `useFrameCloseKeys` so Escape and the close key work while the iframe has focus.
