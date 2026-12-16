# NightUI — ERLC Desktop Roleplay Overlay

A high-performance, transparent **Windows Desktop Overlay Application** built for **Roblox Emergency Response: Liberty County (ERLC)**. Powered by **Tauri 2 (Rust)**, **React 19**, **TypeScript**, **LiveKit Client**, **Web Audio API**, and **Tailwind CSS**.

> 💡 **Desktop Application vs. Web:**  
> This project is a **Native Windows Desktop Application** (NSIS `.exe` installer), **NOT a website**. It runs as an always-on-top, frameless, transparent desktop window on top of Windows and Roblox, featuring precision OS cursor hit-testing. Most subsystems are native React; the phone, radio, MDT, dealership and death screen are prebuilt pages loaded in same-origin iframes (see [`public/VENDOR.md`](public/VENDOR.md)).

---

## 🧱 Architecture (Tauri v2)

- **Rust shell (`src-tauri/`)** creates the transparent overlay window, the system tray, the Roblox log watcher (`watcher/`), the low-level keyboard hook (`input/hook.rs`), and the click-through hit-test loop (`overlay/clickthrough.rs`).
- **Single-origin local shell:** an Axum server inside the app (`src-tauri/src/server/`) listens on `http://127.0.0.1:37373` (fallback `37374`). It serves the React build (embedded in the release `.exe`) and the iframe apps from `public/`, and reverse-proxies `/api/*`, `/health` and `/ready` to the backend. The UI, every iframe and every relative `/api` call therefore share one origin (no CORS, cookies work). In development the window uses Vite's dev server (`http://localhost:5173`) instead.
- **Backend URL** is resolved from `NIGHTOS_BACKEND_URL`, then `nightos.config.json` next to the executable (see `nightos.config.example.json`), then the built-in default (local backend in debug, cloud host in release).
- **Backend (`backend-standalone/`)** is a Node/Express API (MongoDB, LiveKit, ER:LC) that the shell proxies to.
- **Ownership rule:** Rust owns the window, mouse (click-through), focus and global hotkeys; React owns UI state. React tells Rust what it needs through Tauri commands (`set_widget_rects`, `set_game_mode`, `set_keybinds`, `focus_window`, `restore_previous_focus`, …) and reacts to Rust events (`hotkey-toggle`, `radio-ptt-state`, `displays-changed`, …). The command/event contract is in [`docs/REVIVAL-CONTRACT.md`](docs/REVIVAL-CONTRACT.md).

---

## 🌟 Key Features & Subsystems

| Subsystem | Keybind / Trigger | Description | Technology |
|---|---|---|---|
| **Voice Engine** | `V` (Proximity), `G` (Radio PTT) | 2D Proximity Spatial Audio, Telephone bandpass, Police Radio VHF crunch & dual-routing | LiveKit + Web Audio API + Rust keyboard hook (radio PTT) |
| **Night Phone** | `P` *(Req. Item)* | Smartphone OS (Dynamic Island, Maze Bank, Valet Garage, Live Calls, SMS, Camera Viewfinder) | Vue 3 app in an iframe (`public/phone`) |
| **Tactical Radio** | `F9` *(Req. Item)* | Realistic walkie-talkie chassis with LCD channel display, active transmissions & PTT | React app in an iframe (`public/radio`) + LiveKit |
| **Police Hub** | `F10` *(Police Only)* | Department roster, on-duty status switcher, real-time SSE officer tracking | React 19 + Tailwind CSS (Native) |
| **Police MDT** | `F11` *(Police Only)* | Tactical Police Terminal: 911 Dispatch, Citizens DB, Vehicles, BOLOs, Warrants, Incidents | Svelte app in an iframe (`public/mdt`) |
| **Police Badge** | Inventory / HUD *(Req. Item)* | 3D Interactive Police Shield & Citizen ID Card with realistic 3D mouse rotation | React 19 + 3D CSS Transforms (Native) |
| **Interactive ATM** | `E` *(At ATM)* | Realistic ATM machine with card insertion, PIN pad, quick withdrawals, deposits & balance | React 19 + Framer Motion (Native) |
| **Dealership** | `E` *(At Dealer)* | Vehicle showroom, categorized specs, interactive color swatches, instant test-drive & buying | jQuery page in an iframe (`public/vehicleshop`); backend route `POST /api/player/character/:citizenId/vehicle/purchase` prices and charges from its own catalogue |
| **Inventory System** | `Tab` | 24-slot (3×8) drag-and-drop container with item-permission checks for Phone, Radio, Badge | React 19 UI |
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
   - Starts with a Windows system tray icon and a transparent, click-through overlay window.
   - Monitors `%LOCALAPPDATA%\Roblox\logs` with the Rust log watcher (`src-tauri/src/watcher/`) without memory hooking (100% Roblox Anti-Cheat compliant).
   - Detects entry into ERLC Main (`#2534724415`) and Testing (`#3295831924`).
2. **Initial Fullscreen Sequence:**
   - **Loading Screen:** App assets preloader and service boot.
   - **Character Selection / Creation:** Supports up to **2 characters** (Main and Secondary).
   - **In-Game Lock:** Once a character is chosen and the player enters the city, character selection is locked for the remainder of the session.
3. **Precision Click-Through Engine:**
   - A Rust hit-test loop (`src-tauri/src/overlay/clickthrough.rs`) compares the OS cursor position with the widget rectangles React registers (`set_widget_rects`).
   - Over transparent areas the window gets `WS_EX_TRANSPARENT`, so input passes straight to Roblox; over a widget the overlay captures the mouse. Full-screen menus switch the whole window to capture mode (`set_game_mode(false)`).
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

### Roblox OAuth & Avatar API setup

> ⚠️ The steps below describe the Electron-era OAuth flow. After the move to Tauri, the backend's `/api/avatar/oauth/status`, `/start` and `/disconnect` routes (`backend-standalone/src/routes/avatar.js`) return fixed placeholder responses, so Roblox OAuth is not functional; manual Roblox User ID entry is the working path.

1. Create an OAuth 2.0 app at <https://create.roblox.com/dashboard/credentials>.
2. Start NightOS and open **Settings → Avatar Profile**. The status endpoint (`GET /api/avatar/oauth/status`) returns the exact redirect URI to register, for example `http://localhost:3000/api/avatar/oauth/callback`.
3. Register that URI in the Roblox app. Roblox accepts plain HTTP redirect URLs only on `localhost`; `127.0.0.1` is rewritten automatically.
4. Set `ROBLOX_OAUTH_CLIENT_ID` (and `ROBLOX_OAUTH_CLIENT_SECRET` only for a confidential client) in `.env`, then restart the app.
5. If OAuth is not configured, enter a Roblox User ID manually in the profile panel. The authenticated or manually resolved User ID is the account identifier. When OAuth is connected, imports and baseline writes must match the connected account's User ID; a different account is refused.

OAuth is used to identify the Roblox account (`openid profile`). The Avatar domain is a legacy, cookie-oriented API and OAuth may not authorize every avatar property, so each request falls back to public data and every missing property is displayed as **Unable to Verify** rather than guessed.

- **Docs:** [Avatar API v4](https://create.roblox.com/docs/cloud/reference/domains/avatar), [OAuth 2.0](https://create.roblox.com/docs/cloud/open-cloud/oauth2-overview)
- **Endpoints used:** `GET https://avatar.roblox.com/v4/avatar/users/{userId}`, `GET https://avatar.roblox.com/v1/users/{userId}/currently-wearing`, `GET https://apis.roblox.com/oauth/v1/userinfo`
- **Rate limits:** per-endpoint limits are not documented. NightOS honors `429` and `retry-after`, backs off with a bounded retry budget, and reports network failures as **Unable to Verify**.
- **Token storage:** the Electron `safeStorage` token vault was removed with Electron. The desktop app now authenticates to the backend with an HttpOnly device-token cookie (`nightos_device`) passed through the local shell; OAuth tokens must never be sent to the UI or HTTP responses if OAuth is re-implemented.

---

## 🌐 NightUi Remote Hosting Backend & BFF Proxy

The **NightUi hosting server** (`https://nightui.awtadlabs.com`, Node.js 22, Plan 3: 100 CPU / 600 MB RAM / 3 GB disk) operates as a high-reliability, zero-secret-leakage cloud backend for NightOS:

- **BFF Architecture:** The React overlay talks solely to same-origin `http://127.0.0.1:<port>/api/*`. The Rust local shell forwards every `/api/*`, `/health` and `/ready` request to the configured backend, streams SSE without buffering, rewrites `Set-Cookie`/`Location` for the `127.0.0.1` origin, rejects cross-origin requests and adds an `x-hwid` header derived from the Windows MachineGuid.
- **Authentication:** The backend accepts a device token (`nightos_device` HttpOnly cookie or `Authorization: Bearer nightos_dt_...`) or a Roblox OAuth access token, plus an optional `X-NightOS-Citizen` header whose ownership is checked in MongoDB. No shared API secrets or credentials are ever shipped in the desktop client bundle.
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
| `P` | Toggle Night Phone | Requires a phone in the inventory |
| `Tab` | Toggle 24-slot inventory | |
| `F9` | Toggle Tactical Radio | Requires a radio in the inventory |
| `M` | Toggle City Map | |
| `X` | Close active window | |
| `Escape` | System settings / pause menu | Only while the overlay is focused |
| `F10` | Toggle Police Hub | Police only |
| `F11` | Toggle Police MDT | Police only |
| `E` | Interact | Opens the ATM or dealership when standing at one |
| `V` (hold) | Proximity voice push-to-talk | |
| `G` (hold) | Radio push-to-talk | |
| `H` | Cycle voice range | WHISPER ($5\,\text{m}$) $\to$ NORMAL ($15\,\text{m}$) $\to$ SHOUT ($35\,\text{m}$) |
| `Ctrl+Shift+D` / `Ctrl+Shift+M` | Developer menu / map editor | Only while the overlay is focused |

### Global hotkey rules

While Roblox (not the overlay) has focus, keys reach NightOS only through the Rust keyboard hook. The hook never swallows a key (it always calls `CallNextHookEx`) and fires `hotkey-toggle` once per key press (no auto-repeat), only when a target ER:LC session is active and the Roblox player window (`RobloxPlayerBeta.exe`) is in front. React sends the bindings with `set_keybinds`:

- Only F-keys (F1–F24) are sent. Letters, digits, Space and Tab would fire while typing in Roblox chat, and `Escape` belongs to the Roblox menu; those keys work only while NightOS is focused. Settings shows which systems are window-only.
- `E` (ATM / dealership) is window-only for the same reason.
- Radio push-to-talk uses the `radioPtt` key when it is an F-key, otherwise `CapsLock`; the hook reports it as `radio-ptt-state`.

The full contract is in [`docs/REVIVAL-CONTRACT.md`](docs/REVIVAL-CONTRACT.md). The tray icon menu offers **Force Overlay** and **Quit**.

---

## 🛠️ Development & Building Guide

### Prerequisites
- **Node.js** 22
- **Rust** stable toolchain (`cargo`) plus the Tauri v2 Windows prerequisites (WebView2)
- **Windows 10 / 11** (64-bit)

> ⚠️ **PowerShell Execution Note:** On many Windows systems, running `.ps1` scripts is disabled by default. Always use `npm.cmd` or wrap commands in `cmd /c "..."`.

### 1. Run in Development
```bash
start-dev.bat
```
Starts the local backend on port `20025` (if it is not already running), adds `cargo` and the GNU toolchain to `PATH`, and runs `npm run tauri:dev`. To run only the app:
```bash
cmd /c "npm run tauri:dev"
```
This starts Vite (`npm run dev:web`, `http://localhost:5173`) and opens the transparent overlay window.

### 2. Lint and Quality Check
```bash
cmd /c "npm run lint"
cd src-tauri && cargo check
```

### 3. Front-End Build & Type Checking
```bash
cmd /c "npm run build"
```
Runs `tsc -b` and `vite build` (React bundle in `dist/`, which the release `.exe` embeds).

### 4. Tests
```bash
cmd /c "npm run test:avatar"
cd backend-standalone && npm test
```
`test:avatar` bundles the pure avatar normalization, classification, verification, enforcement, and store-validation tests with esbuild (no test framework). The backend tests use mocks and need no database.

### 5. Package Windows Installer
```bash
cmd /c "npm run tauri:build"
```
Builds the front end and the Rust app and produces an NSIS installer under `src-tauri/target/release/bundle/nsis/`. If `windres` fails because of the space in the project path, build from a junction without spaces (see `docs/PRODUCTION-READINESS.md`).
