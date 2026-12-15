# NightUI — ERLC Desktop Roleplay Overlay

A high-performance, transparent **Windows Desktop Overlay Application** built for **Roblox Emergency Response: Liberty County (ERLC)**. Powered by **Tauri 2 (Rust)**, **React 19**, **TypeScript**, **LiveKit Client**, **Web Audio API**, and **Tailwind CSS**.

> 💡 **Desktop Application vs. Web:**  
> This project is a **Native Windows Desktop Application** (`.exe` / `.msix`), **NOT a website**. It runs as an always-on-top, frameless, transparent desktop window on top of Windows and Roblox, featuring precision OS cursor hit-testing and 100% native roleplay subsystems (zero iframes).

---

## 🌟 Key Features & Subsystems

| Subsystem | Keybind / Trigger | Description | Technology |
|---|---|---|---|
| **Voice Engine** | `V` (Proximity), `G` (Radio) | 2D Proximity Spatial Audio, Telephone bandpass, Police Radio VHF crunch & dual-routing | LiveKit + Web Audio API + `uiohook-napi` |
| **Night Phone** | `M` / `F8` *(Req. Item)* | Native smartphone OS (Dynamic Island, Maze Bank, Valet Garage, Live Calls, SMS, Camera Viewfinder) | React 19 + Framer Motion (100% Native) |
| **Tactical Radio** | `F9` *(Req. Item)* | Realistic walkie-talkie chassis with LCD channel display, active transmissions & PTT | React 19 + Web Audio DSP + LiveKit |
| **Police Hub** | `F10` *(Police Only)* | Department roster, on-duty status switcher, real-time SSE officer tracking | React 19 + Tailwind CSS (100% Native) |
| **Police MDT** | `F11` *(Police Only)* | Tactical Police Terminal: 911 Dispatch, Citizens DB, Vehicles, BOLOs, Warrants, Incidents | React 19 + Glassmorphism UI (100% Native) |
| **Police Badge** | `B` / `F3` *(Req. Item)* | 3D Interactive Police Shield & Citizen ID Card with realistic 3D mouse rotation | React 19 + 3D CSS Transforms (100% Native) |
| **Interactive ATM** | `E` / `F6` *(At ATM)* | Realistic ATM machine with card insertion, PIN pad, quick withdrawals, deposits & balance | React 19 + Framer Motion (100% Native) |
| **Dealership** | `E` *(At Dealer)* | Vehicle showroom, categorized specs, interactive color swatches, instant test-drive & buying | React 19 + Framer Motion (100% Native) |
| **Inventory System** | `Tab` / `I` / `F7` | 24-slot (3×8) drag-and-drop container with item-permission checks for Phone, Radio, Badge | React 19 UI |
| **Player HUD** | Always (In-Game) | Top-right money counter (Cash & Bank), citizen ID badge, and server indicator | React 19 HUD |
| **Zone Indicator** | Dynamic | Top-center status indicator displaying `SAFE AREA` and `DANGER AREA` with subtle glow | React 19 Header Overlay |
| **Death Screen** | On 0 HP / KillLogs | Incapacitation overlay with ECG heartline, audio heartbeat, and respawn countdown | React 19 + Web Audio (100% Native) |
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
  - `uiohook-napi` in the Electron main process captures non-blocking OS keys with auto-repeat debouncing.

---

## 🚀 Application Lifecycle & In-Game Rules

1. **Silent Background Process:**
   - Launches silently in the Windows system tray with zero windows.
   - Monitors `%LOCALAPPDATA%\Roblox\logs` via `RobloxLogWatcher` without memory hooking (100% Roblox Anti-Cheat compliant).
   - Detects entry into ERLC Main (`#2534724415`) and Testing (`#3295831924`).
2. **Initial Fullscreen Sequence:**
   - **Loading Screen:** App assets preloader and service boot.
   - **Character Selection / Creation:** Supports up to **2 characters** (Main and Secondary).
   - **In-Game Lock:** Once a character is chosen and the player enters the city, character selection is locked for the remainder of the session.
3. **Precision Click-Through Engine:**
   - A 40ms interval evaluates OS cursor position against active interactive widget rectangles.
   - Click-through passes inputs directly to Roblox when over transparent areas (`setIgnoreMouseEvents(true, { forward: true })`), instantly engaging mouse capture when hovering over UI windows.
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

> ⚠️ **Enforcement boundary:** an Electron overlay cannot kick or modify a player inside an arbitrary Roblox game. Real in-game enforcement requires server-side code in an authorized Roblox experience that reads the same approved baseline. NightOS only gates its own overlay entry and records verification results.

### Roblox OAuth & Avatar API setup

1. Create an OAuth 2.0 app at <https://create.roblox.com/dashboard/credentials>.
2. Start NightOS and open **Settings → Avatar Profile**. The status endpoint (`GET /api/avatar/oauth/status`) returns the exact redirect URI to register, for example `http://localhost:3000/api/avatar/oauth/callback`.
3. Register that URI in the Roblox app. Roblox accepts plain HTTP redirect URLs only on `localhost`; `127.0.0.1` is rewritten automatically.
4. Set `ROBLOX_OAUTH_CLIENT_ID` (and `ROBLOX_OAUTH_CLIENT_SECRET` only for a confidential client) in `.env`, then restart the app.
5. If OAuth is not configured, enter a Roblox User ID manually in the profile panel. The authenticated or manually resolved User ID is the account identifier. When OAuth is connected, imports and baseline writes must match the connected account's User ID; a different account is refused.

OAuth is used to identify the Roblox account (`openid profile`). The Avatar domain is a legacy, cookie-oriented API and OAuth may not authorize every avatar property, so each request falls back to public data and every missing property is displayed as **Unable to Verify** rather than guessed.

- **Docs:** [Avatar API v4](https://create.roblox.com/docs/cloud/reference/domains/avatar), [OAuth 2.0](https://create.roblox.com/docs/cloud/open-cloud/oauth2-overview)
- **Endpoints used:** `GET https://avatar.roblox.com/v4/avatar/users/{userId}`, `GET https://avatar.roblox.com/v1/users/{userId}/currently-wearing`, `GET https://apis.roblox.com/oauth/v1/userinfo`
- **Rate limits:** per-endpoint limits are not documented. NightOS honors `429` and `retry-after`, backs off with a bounded retry budget, and reports network failures as **Unable to Verify**.
- **Token storage:** access/refresh tokens are encrypted with Electron `safeStorage` in the main process. They never reach the renderer, preload bridge, or HTTP responses. If OS encryption is unavailable, tokens stay in memory only.

---

## 🌐 NightUi Remote Hosting Backend & BFF Proxy

The **NightUi hosting server** (`https://nightui.awtadlabs.com`, Node.js 22, Plan 3: 100 CPU / 600 MB RAM / 3 GB disk) operates as a high-reliability, zero-secret-leakage cloud backend for NightOS:

- **BFF Architecture:** The React overlay talks solely to same-origin `http://127.0.0.1:<port>/api/*`. The Electron main process operates as an authoritative Backend-for-Frontend (BFF) proxy, selectively routing character, voice, tactical radio, and ER:LC requests to NightUi.
- **Bearer OAuth Authentication:** Requests to remote protected endpoints include the player's Roblox OAuth access token (`Authorization: Bearer <token>`) plus `X-NightOS-Citizen`. NightUi verifies authenticity against `https://apis.roblox.com/oauth/v1/userinfo` and checks citizen ownership in MongoDB. No shared API secrets or credentials are ever shipped in the desktop client bundle.
- **Graceful Embedded Fallback:** If remote proxying is disabled (`NIGHTUI_REMOTE_ENABLED=false`), unconfigured, or unreachable, the Electron app falls back smoothly to the local embedded server and direct MongoDB Atlas connection. Mutating actions (such as character creation) are never silently duplicated.
- **Production Hardening:**
  - **Structured Logging & Request IDs:** Correlates every HTTP transaction with `X-Request-Id` and sanitizes sensitive tokens from logs.
  - **Scrypt Tactical Radio Passwords:** Frequency channels feature cryptographically secure `scrypt` hashing with constant-time equality checks and legacy SHA-256 backward compatibility.
  - **In-Memory Rate Limiting:** Sliding-window rate limiters prevent API flooding and protect LiveKit minting endpoints.
  - **Zero Public PII:** Character, inventory, bank balances, and Police MDT endpoints are strictly gated behind authenticated ownership and role checks.

---

## ⌨️ Hotkeys & Shortcuts

### Voice Hotkeys (Low-Level OS Hooks via `uiohook-napi`)

| Key | Mode | Description |
|-----|------|-------------|
| `V` (Hold) | Push-to-Talk | Proximity voice transmission |
| `G` (Hold) | Radio PTT | Police Radio transmission on active frequency + radio SFX |
| `H` (Press) | Toggle Range | Cycles WHISPER ($5\,\text{m}$) $\to$ NORMAL ($15\,\text{m}$) $\to$ SHOUT ($35\,\text{m}$) |
| `J` (Press) | Speakerphone | Toggles Phone Speakerphone ($4\,\text{m}$ bystander broadcast) |

### Roleplay System Hotkeys

| Hotkey | Context | Action |
|---|---|---|
| `M` / `F8` | In-Game (Requires Phone in Inventory) | Toggle Night Phone |
| `F9` | In-Game (Requires Radio in Inventory) | Toggle Tactical Radio (Walkie-Talkie) |
| `B` / `F3` | In-Game (Requires Badge in Inventory) | Toggle 3D Police Badge & ID Card |
| `Tab` / `I` / `F7` | In-Game | Toggle 24-Slot Inventory |
| `E` / `F6` | In-Game (Near ATM) | Open ATM Banking Terminal |
| `F10` | In-Game | Toggle Police Hub (Roster / Active Duty) |
| `F11` | In-Game | Toggle Police MDT (Mobile Data Terminal) |
| `Escape` | In-Game | Close currently active floating frame / modal |
| `Ctrl+Shift+E` | Windows System-Wide | Toggle overlay visibility |
| `Ctrl+Shift+F` | Windows System-Wide | Force overlay window to the front |

---

## 🛠️ Development & Building Guide

### Prerequisites
- **Node.js** v20+
- **Windows 10 / 11** (64-bit)

> ⚠️ **PowerShell Execution Note:** On many Windows systems, running `.ps1` scripts is disabled by default. Always use `npm.cmd` or wrap commands in `cmd /c "..."`.

### 1. Run Development Server (Launches Electron Window)
```bash
cmd /c "npm run dev"
```
Starts the Vite dev server and launches the transparent desktop overlay window.

### 2. Lint and Quality Check
```bash
cmd /c "npm run lint"
```

### 3. Production Build & Type Checking
```bash
cmd /c "npm run build"
```
Compiles:
1. `tsc -b` (TypeScript verification — 0 errors)
2. `vite build` (React renderer bundle in `dist/`)
3. `esbuild` (Electron CommonJS preload script in `dist-electron/preload.cjs`)
4. Main process bundling into `dist-electron/main.js`

### 4. Avatar Identity Lock Self-Tests
```bash
cmd /c "npm run test:avatar"
```
Bundles the pure avatar normalization, classification, verification, enforcement, and store-validation tests with esbuild. No test framework is required.

### 5. Package Windows Executable (`.exe`)
```bash
cmd /c "npm run dist:win"
```
Generates a standalone Windows installer in `./release/`:
- `Night Overwolf Setup 1.0.0.exe` (NSIS Installer)
