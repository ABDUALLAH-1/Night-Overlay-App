# NightOS Overlay — Architecture
> **Comprehensive Technical Architecture & Developer Reference**  
> Tailored for Roblox ER:LC (Emergency Response: Liberty County) Desktop Roleplay Overlay  
> Last updated: December 2026 (Tauri v2 revival)

---

## 1. Project Overview & Identity

### Desktop Application vs Web
**NightOS Overlay** is a **Native Windows Desktop Overlay Application**, **NOT a standard website or web application**.
- **Runtime:** Built with **Tauri v2** (Rust shell + system WebView2) as a desktop executable (NSIS `.exe` installer).
- **Overlay Window:** Creates a frameless, transparent, always-on-top desktop window covering the primary screen.
- **Passive by default:** the window is `WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_LAYERED | WS_EX_TOPMOST`. Every click and key goes to Roblox, and the overlay never takes focus.
- **Interactive on request:** the Use Overlay key (F8 by default), or any menu opening (map, inventory, MDT, ATM, settings, sign-in, …), calls `set_overlay_mode(true)`: Rust remembers the Roblox window, clears `WS_EX_TRANSPARENT | WS_EX_NOACTIVATE` and focuses the overlay. F8 again, Escape or closing the last menu calls `set_overlay_mode(false)`, which restores the flags and gives focus back to Roblox.
- **Widget regions:** while passive, a Rust loop (`src-tauri/src/overlay/clickthrough.rs`, every 16 ms) clears `WS_EX_TRANSPARENT` only while **Alt** is held and the cursor is over a rect React registered (`useRegisterWidgetRect` → `set_widget_rects`), so the phone and radio can be clicked without leaving the game. `WS_EX_NOACTIVATE` stays, so Roblox keeps the keyboard. Hovering alone never takes the mouse, and the HUD is display-only.
- **Single-Origin Local Shell:** An Axum server inside the app (`src-tauri/src/server/`) listens on `http://127.0.0.1:37373` (fallback `37374`), serves the React build (embedded in the release `.exe`) and the iframe apps in `public/`, and reverse-proxies `/api/*`, `/health` and `/ready` to the backend. The UI, iframes and `/api` calls share one origin. In development the window loads Vite (`http://localhost:5173`).
- **Ownership Rule:** Rust owns the window, mouse (click-through), focus and global hotkeys; React owns UI state and asks Rust for changes through Tauri commands. The command/event contract is in section 9.
- **Target Platform:** Designed specifically for **Roblox Emergency Response: Liberty County (ERLC)** roleplay.

> ⚠️ This is **NOT a FiveM/GTA V project**. It is built for Roblox ER:LC. Do not add FiveM bank logos or GTA content.

### Distribution & Packaging
- **Platform:** Windows 10 & 11 (64-bit)
- **Installer:** Windows NSIS Setup (`.exe`, per-user install) via `npm run tauri:build`
- **Naming:** the product is **NightOS Overlay** (npm package `nightos-overlay`). The bundle identifier stays `com.nightrp.nightui`, because changing it would move the app data folder and break in-place upgrades, and the backend host stays `nightui.awtadlabs.com` (the Awtad server is named NightUi).
- **Runtime History:** Migrated from Overwolf to Electron, then from Electron to Tauri v2 (smaller binary, Rust-owned window, hit-testing and keyboard hook).

### Tech Stack

| Tool | Version | Purpose |
|------|---------|---------|
| Tauri | 2 | Windows desktop shell, transparent overlay window, tray, commands/events |
| Rust (stable) | — | Click-through hit-test loop, low-level keyboard hook, Roblox log watcher, local shell |
| Axum / reqwest | 0.7 / 0.12 | Single-origin local server and `/api` reverse proxy |
| React | 19 | Overlay UI framework |
| TypeScript | ~6.0 | Type-safe front end (`erasableSyntaxOnly`) |
| Vite | ^8 | Front-end bundler and dev server |
| livekit-client | ^2.23.0 | Real-time WebRTC voice communication & 20Hz data channel sync |
| Web Audio API | Native | 2D Spatial audio, telephone bandpass, radio crunch DSP & SFX |
| Tailwind CSS | 3.4 | Utility-first styling |
| Framer Motion | — | Desktop animations and transitions |
| Lucide React | — | Interface icon set |
| oxlint | — | Linter (`npm run lint`) |
| esbuild | — | Bundles the avatar self-tests (`npm run test:avatar`) |

### Running & Developing the Desktop App
```bash
# Dev: start the backend (port 20025), then the app
cd backend-standalone && node index.js
cmd /c "npm run tauri:dev"

# Front-end build (tsc + vite into dist/):
cmd /c "npm run build"
# Installer (NSIS); releases are built on GitHub instead (README, "Release"):
cmd /c "npm run tauri:build"
```

The backend URL the shell proxies to comes from `NIGHTOS_BACKEND_URL`, then `nightos.config.json` next to the executable (see `nightos.config.example.json`), then the built-in default (local backend in debug, cloud host in release).

> ⚠️ **Windows Environment Note:** PowerShell script execution (`npm.ps1`) is restricted by default on this system. Always use `cmd /c "npm ..."` or `npm.cmd` when executing npm scripts.

---

## 2. File Structure

```
NightOS Overlay/
├── src-tauri/                  ← Tauri v2 Rust shell
│   ├── tauri.conf.json         # App identity, dev URL, NSIS bundle settings
│   └── src/
│       ├── lib.rs              # Window, tray, subsystem start-up
│       ├── commands/           # Tauri commands (set_overlay_mode, set_widget_rects, set_keybinds, …)
│       ├── overlay/            # Click-through hit-test loop & display configuration
│       ├── input/hook.rs       # Low-level keyboard hook (hotkey-toggle, radio-ptt-state)
│       ├── watcher/            # Roblox log watcher & PlaceID detector
│       ├── server/             # Single-origin local shell (static files + /api proxy)
│       ├── camera/             # Camera photo capture
│       ├── device.rs           # Device HWID (Windows MachineGuid hash)
│       └── state.rs            # Shared app state
│
├── src/                        ← React 19 front end
│   ├── App.tsx                 # Root application coordinator & system orchestrator
│   ├── main.tsx                # React DOM entry point
│   ├── index.css               # Global Tailwind CSS + Design Tokens
│   ├── lib/tauriApi.ts         # Installs window.nightosAPI on top of Tauri invoke
│   │
│   ├── voice/                  ← Voice Communication Engine
│   │   ├── types.ts            # Voice types, AudioMode, VoiceRange, IPC events
│   │   ├── AudioEngine.ts      # Web Audio API 2D spatial & DSP pipelines
│   │   ├── LiveKitService.ts   # LiveKit client, PTT, 20Hz WebRTC sync loop
│   │   └── HotkeyManager.ts    # Renderer-side hotkey coordinator & dispatcher
│   │
│   ├── types/                  # Centralized TypeScript contracts & models
│   │   ├── app.ts              # AppState, ZoneType, GameSession
│   │   ├── character.ts        # CharacterData & Customization
│   │   └── index.ts            # Central barrel exports
│   │
│   ├── screens/                # Full-screen views governed by AppState
│   │   ├── NightLoadingScreen.tsx # High-fidelity asset preloader & boot screen
│   │   ├── NightCharacters.tsx # Persona Selector & Creator (Max 2 characters)
│   │   ├── NightAuth.tsx       # Authentication & security gate
│   │   ├── PreGameRouter.tsx   # Loading → sign-in → characters, shown while the overlay is interactive
│   │   └── InGameScreen.tsx    # In-game control & HUD container
│   │
│   ├── modules/                # Feature module system: every panel plugs in here
│   │   ├── manifest.ts         # Module contract + MODULE_MANIFEST (rules, flags, keybinds)
│   │   ├── registry.tsx        # Renderer per module id
│   │   ├── PanelHost.tsx       # Renders every module inside its own error boundary
│   │   ├── usePanels.ts        # One open/closed flag per module
│   │   └── <id>.tsx            # One renderer per panel (phone, mdt, atm, …)
│   │
│   ├── components/
│   │   ├── hud/                # Always-on / HUD-layer gameplay overlays (100% Native)
│   │   │   ├── NightHUD.tsx    # Top-right money, badge, citizen profile
│   │   │   ├── ZoneOverlay.tsx # Safe/danger area status indicator
│   │   │   ├── OxLib.tsx       # Native OxLib notifications, context menus, progress & dialogs
│   │   │   └── NightDeath.tsx  # Iframe wrapper for public/deathscreen (Vue death screen)
│   │   │
│   │   ├── avatar/             # Avatar Identity Lock UI
│   │   │   ├── AvatarSetupPanel.tsx        # Import vs manual first-time setup
│   │   │   ├── AvatarIdentityEditor.tsx    # Lock/changeable/manual/ignore controls
│   │   │   ├── AvatarVerificationDialog.tsx# Warn/block/review entry dialog
│   │   │   └── AvatarProfilePanel.tsx      # OAuth, baseline, policy, audit
│   │   │
│   │   ├── dev/                # Developer diagnostic tooling
│   │   │   ├── DevMenuBar.tsx  # Runtime monitor & place switcher
│   │   │   └── NightMapEditor.tsx # Interactive zone & point-of-interest editor
│   │   │
│   │   ├── systems/            # Interactive roleplay feature modals (native React, or a wrapper around an iframe app from public/)
│   │   │   ├── NightATM.tsx        # Realistic banking ATM terminal + atm.css
│   │   │   ├── NightDealership.tsx # Iframe wrapper for public/vehicleshop (jQuery showroom) + dealership.css
│   │   │   ├── NightInventory.tsx  # 24-slot item inventory & equipment
│   │   │   ├── NightPhone.tsx      # Iframe wrapper for public/phone (Vue smartphone OS) + phone.css
│   │   │   ├── NightRadio.tsx      # Iframe wrapper for public/radio (React radio + LiveKit) + radio.css
│   │   │   ├── NightPoliceHub.tsx  # Police Department roster & duty portal + policehub.css
│   │   │   ├── NightMDT.tsx        # Iframe wrapper for public/mdt (Svelte MDT) + mdt.css
│   │   │   ├── NightBadge.tsx      # 3D Police Badge & ID Card + badge.css
│   │   │   ├── NightMap.tsx        # Interactive 2D/3D ER:LC tactical map
│   │   │   └── NightSettings.tsx   # Audio, keybinds, and language settings
│   │   │
│   │   └── ui/                 # Reusable UI primitives (Button, Badge, Dialog, etc.)
│   │
│   ├── hooks/                  # Custom React hooks
│   │   ├── useOverlayMode.ts         # Passive / interactive mode (set_overlay_mode)
│   │   ├── useRegisterWidgetRect.ts  # Automatic widget bounding box registration
│   │   ├── useOverlayKeybinds.ts     # Global hotkey listeners & input guards
│   │   └── useVoiceEngine.ts         # LiveKit audio coordination hook
│   │
│   └── lib/                    # Shared utilities & state managers
│       ├── ox_lib.ts           # OxLib programmatic helper
│       ├── avatarApi.ts        # Typed renderer client for /api/avatar/*
│       ├── coordinateEngine.ts # 2D GPS & Zone tracking engine
│       ├── soundManager.ts     # Audio playback manager
│       ├── settingsStore.ts    # Persistent settings storage
│       ├── overlaySystems.ts   # Module access rules (item / police) and keybind lookup
│       └── utils.ts            # clsx / twMerge utility
│
├── public/                     # Static assets and prebuilt iframe apps (see public/VENDOR.md)
├── build-resources/            # Logo source art and icons (`npm run brand` regenerates the icons)
├── scripts/                    # Test runners, translation check, branding
├── tests/                      # Avatar self-tests (helpers in tests/helpers/avatar)
├── backend-standalone/         # Standalone Express API backend for remote VPS deployment
├── package.json                # Dependencies & build scripts
├── vite.config.ts              # Vite bundler configuration
└── tsconfig.json               # TypeScript project references
```

---

## 3. Voice Communication Engine Architecture

Tailored specifically for **Roblox ER:LC (Emergency Response: Liberty County)** using `livekit-client`, Web Audio API, and the Rust keyboard hook (radio PTT).

### 3.1 Coordinate System & Distance Model
- **2D Map Plane:** ER:LC API provides 2D coordinates: `LocationX` (horizontal) and `LocationZ` (vertical) on a $3121 \times 3121$ pixel map centered at $(0, 0)$.
  - $LocationX$: Positive = Right, Negative = Left.
  - $LocationZ$: Positive = Down, Negative = Up.
  - Elevation ($Y$) is NOT available in the API.
- **Scale Factor:** `PIXEL_TO_METER_SCALE = 0.28` converts ER:LC map units to meters.
- **Euclidean Distance:**
  $$\text{DistanceMeters} = \sqrt{(X_2 - X_1)^2 + (Z_2 - Z_1)^2} \times 0.28$$

### 3.2 Audio Modes & Web Audio DSP Chains

```
                                 ┌──► [Proximity Panner] ──► [Proximity Gain] ──┐
                                 │    (equalpower, linear, -dist)               │
                                 │                                              │
[MediaStreamAudioSourceNode] ───┼──► [Phone HP 300Hz] ──► [Phone LP 3400Hz] ──┼──► [Earpiece Gain] ──────────────────────────┐
                                 │                                              │                                              │
                                 │                                              └──► [Phone Speaker Panner] ──► [Speaker Gain] ┼──► [Master Gain] ──► destination
                                 │                                                   (max 4m from receiver)                    │
                                 │                                                                                             │
                                 └──► [Radio Bandpass 1200Hz, Q=3] ──► [WaveShaper Distortion] ───────────────► [Radio Gain] ──┘
```

1. **Proximity Spatial Audio (2D Only):**
   - Web Audio `PannerNode` configured with `panningModel = 'equalpower'` (keeps audio centered in stereo without artificial left/right ear panning).
   - `distanceModel = 'linear'`.
   - Sound positioned at `(0, 0, -DistanceMeters)` directly facing the listener.
   - Attenuation Ranges:
     - **WHISPER:** $5\,\text{m}$
     - **NORMAL:** $15\,\text{m}$
     - **SHOUT:** $35\,\text{m}$
   - Drops smoothly to $0$ volume when $\text{DistanceMeters} > \text{MaxDistance}$.

2. **Phone Call Logic (Dual-Routing & Speakerphone):**
   - **Local Mic Transmission:** Sent 1-on-1 to target recipient (`activeCallPeerId`).
   - **Proximity Leakage:** Local voice simultaneously leaks into 2D Proximity Spatial Audio so nearby players hear the speaker in-world.
   - **Incoming Caller Audio Routing:**
     - Telephone Bandpass Filter: Highpass at $300\,\text{Hz}$ ($Q = 0.707$) + Lowpass at $3400\,\text{Hz}$ ($Q = 0.707$).
     - **Private Earpiece (Default):** Played at fixed $100\%$ volume in headset.
     - **Speakerphone Mode (`isSpeakerphone: true`):** Caller's filtered stream routes to a 2D spatial emitter positioned at the receiving player's coordinates ($\max 4\,\text{m}$ radius), allowing bystanders to overhear the call.

3. **Police Radio / Walkie-Talkie (Dual-Routing):**
   - **Local Mic Transmission:** Transmits to all participants tuned to matching `radioFrequency`.
   - **Proximity Leakage:** Local voice simultaneously emits over 2D proximity spatial audio.
   - **Incoming Radio Audio Routing:** Received ONLY by players on matching frequency. Passed through $1200\,\text{Hz}$ Bandpass Filter ($Q = 3.0$) and a `WaveShaperNode` soft-saturation distortion curve for VHF crunch.
   - **Audio Cues:** `radio_start.mp3` on key down, `radio_stop.mp3` on key up, with procedural Web Audio oscillator/noise burst fallbacks.

### 3.3 20Hz High-Frequency LiveKit Sync
- Local participant publishes state every $50\,\text{ms}$ ($20\,\text{Hz}$) over an unreliable/lossy WebRTC data channel (`reliable: false`):
  ```json
  {
    "x": 0.0,
    "z": 0.0,
    "voiceRange": 15,
    "audioMode": "SPATIAL_2D",
    "radioFrequency": "911.0",
    "isSpeakerphone": false,
    "activeCallPeerId": null,
    "isSpeaking": false,
    "timestamp": 1740000000000
  }
  ```

### 3.4 Low-Level Global Hotkeys (Rust keyboard hook)
A `WH_KEYBOARD_LL` hook in `src-tauri/src/input/hook.rs` observes keys without blocking in-game input (it always calls `CallNextHookEx`):
- **Radio PTT:** emits `radio-ptt-state` (`true`/`false`) for the push-to-talk key sent with `set_keybinds` (`pttVk`, default `CapsLock`). It starts only while Roblox or the overlay is in front; the release always ends it.
- **Panel toggles:** emits `hotkey-toggle` with the bound system name (see section 5).
- Proximity PTT (`V`) and voice range (`H`) are settings keybinds; the Rust hook does not handle them.

---

## 4. Application Lifecycle & In-Game Rules

### 4.1 Game Detection & Start-up
1. **Silent Background Process:**
   - App starts with a Windows system tray icon (Force Overlay / Quit) and a passive overlay window. A small hint shows which key opens NightOS.
   - The Rust log watcher (`src-tauri/src/watcher/`) continuously reads local Roblox logs (`%LOCALAPPDATA%\Roblox\logs`) to detect Universe / Place ID `#2534724415` (ER:LC Main) or `#3295831924` (ER:LC Testing) without memory injection. It follows only the game client's log (`..._Player_...log`), so newer Studio, installer or launcher logs never end the session, and it waits for the logs folder if Roblox is not installed yet.
2. **Sign-in Sequence (opens when the player presses F8 or Force Overlay):**
   - **Loading Screen:** App preloads assets and initializes services.
   - **Character Selection / Creation:** Player selects or creates a character. Limit is **max 2 characters** (Main and Secondary).
   - **City Entry:** Once a character is selected and the player enters the city, the onboarding screen is destroyed and **locked for the remainder of the session**. The player cannot return to character selection until next game session.

### 4.2 In-Game HUD & Inventory Gating
- **Inventory Check:** Tools/Items (**Phone, Tactical Radio, Police Badge**) cannot be opened via hotkey or UI click unless the physical item is present in the player's inventory.
- **Removed Standalone Garage:** The standalone garage page was fully removed. Vehicle ownership is consolidated into the Phone OS and Dealership.

---

## 5. Keyboard Shortcuts Reference

All keys are rebindable in **Settings → Keybinds** (`src/lib/settingsStore.ts`). Defaults:

| Default key | System name | Action |
|-----|---------|--------|
| `F8` | `interactMode` | Use Overlay: take the mouse and keyboard from Roblox; press again (or Escape) to give them back |
| `F1` | `phone` | Toggle Night Phone (requires phone item) |
| `F2` | `inventory` | Toggle 24-slot inventory |
| `F3` | `map` | Toggle City Map |
| `F4` | `closeActive` | Close every panel and return to the game |
| `F5` | `radio` | Toggle Tactical Radio (requires radio item) |
| `F6` | `mdt` | Toggle MDT (police only) |
| `F10` | `policeHub` | Toggle Police Hub (police only) |
| `Escape` | `settings` | Back to the game, or the settings / pause menu (overlay interactive only) |
| `E` | `interact` | Open ATM / dealership when standing at one (overlay interactive only) |
| `Alt` (hold) | — | Click the phone or radio without leaving the game |
| `V` (hold) | — | Proximity push-to-talk |
| `G` (hold) | — | Radio push-to-talk |
| `H` | — | Cycle voice range |
| `Ctrl+Shift+D` / `Ctrl+Shift+M` | — | Developer menu / map editor (staff with `admin.dashboard`, overlay interactive only) |

F9, F11 and F12 cannot be bound: Roblox uses them.

### Global hotkey rules (Rust hook)

- `hotkey-toggle` fires on key-down only, once per press (no auto-repeat), only while a target ER:LC session is active and the Roblox player window (`RobloxPlayerBeta.exe`) is in front (while the overlay is focused, React's own keydown handlers act instead, so nothing toggles twice). Keys are never swallowed.
- React sends bindings with `set_keybinds({ bindings: {vk, system}[], pttVk })` on start and whenever keybinds change.
- Only F-keys (F1–F24) are sent globally; letters, digits, Space, Tab, `E` and `Escape` work only while NightOS is focused (they would fire while typing in Roblox chat, or clash with the Roblox menu).
- Push-to-talk `pttVk` is the `radioPtt` key when it is an F-key, otherwise `CapsLock` (`0x14`).
- Full contract: section 9.

---

## 6. Verification & Build Status

Checks (also run by `.github/workflows/ci.yml` on Windows for every PR and every push to `main`; QA checks every PR before merge):

- **Lint:** `npm run lint` (oxlint).
- **Front-end build:** `npm run build` (`tsc -b` + `vite build` into `dist/`).
- **Rust:** `cargo check` in `src-tauri`.
- **Avatar Self-Tests (`npm run test:avatar`):** 33/33 passing.
- **Backend tests:** `npm test` in `backend-standalone` (mocked, no database).
- **Installer Build:** the Release workflow (`.github/workflows/release.yml`) builds and publishes the NSIS installer when a `vX.Y.Z` tag is pushed. Release steps are in the README.

---

## 7. Avatar Identity Lock

### 7.1 Persistence & contract

- **Database:** MongoDB Atlas, database `night_town_rp`.
- **`avatar_profiles`:** one approved profile per citizen. Stores `citizenId`, authenticated or manually resolved `userId`, `profileVersion`, the normalized `avatar` draft (properties, categories, assets, explicit classification lists, enforcement policy, `revision`, `baselineCreatedAt`), and timestamps. A unique index on `citizenId` prevents duplicate baselines.
- **`avatar_profile_audit`:** append-only events for baseline creation, authorized updates/resets, policy changes, and verification results. No OAuth tokens, refresh tokens, or client secrets are written to either collection.
- **Shared contract:** `src/shared/avatar.ts` is dependency-free and imported by the React front end and the avatar self-tests (which run against `backend-standalone/src/services/avatar/*` through `tests/helpers/avatar/`), so field keys, statuses, and verification results cannot drift.

### 7.2 First-time baseline creation

Character creation offers exactly two choices:

1. **Use My Existing Roblox Avatar** — fetches the avatar, normalizes it, shows a preview, exposes every field for correction, and saves the approved baseline only after explicit confirmation.
2. **Create Character Manually** — configures every supported property by Roblox asset ID, hex body color, scale, animation asset ID, and raw avatar type.

The baseline is never created automatically at launch. If a legacy character has no baseline, the two-path setup is shown before entering town. A baseline is only replaced through an authorized character-edit or profile-reset action in **Settings → Avatar Profile**.

Locked identity fields: `Head`, `Face`, `HairAccessory`, the six body colors, `LeftArm`, `RightArm`, `Torso`, `LeftLeg`, `RightLeg`, `BodyTypeScale`, `ProportionScale`, `HeightScale`, `WidthScale`, `DepthScale`, `HeadScale`, the nine animation slots, and `PlayerAvatarType`. `BeardAccessory` and `ScarAccessory` are internal NightOS fields because Roblox has no dedicated avatar properties for them.

Changeable cosmetics: `HatAccessory`, `FaceAccessory`, `NeckAccessory`, `ShouldersAccessory`, `FrontAccessory`, `BackAccessory`, `WaistAccessory`, `Shirt`, `Pants`, `GraphicTShirt`. Each imported asset is also stored in `lockedAccessoryIds`, `changeableAccessoryIds`, or `ignoredAccessoryIds` when the player classifies it explicitly. Attachment categories are treated as hints only, never as semantic labels.

### 7.3 Verification & enforcement

- Every configured locked field is compared. Accessory lists are normalized as unordered sets. Scales use a numeric tolerance of `0.005`.
- Entry verification always requests a fresh avatar fetch (with an 8-second server-side cooldown) instead of reusing setup data. Baseline values are never merged into the current snapshot, so an omitted Roblox field cannot become a false match.
- Results distinguish **Match**, **Confirmed Change**, and **Unable to Verify**. A field that Roblox did not return, or whose value could not be normalized, is never reported as a confirmed change. If the asset list is incomplete, a missing locked asset is reported as **Unable to Verify**, not as removed.
- Scale validation is per field: `BodyTypeScale` and `ProportionScale` accept `0-1`; `HeightScale`, `WidthScale`, `DepthScale`, and `HeadScale` accept `0-10` as a NightOS sanity guard. Roblox publishes no official multiplier bounds, and values above `1` are valid.
- Confirmed differences include the exact expected and current values. The entry gate in `src/App.tsx` shows them before entry.
- Policies: `warn` allows continuing after the warning, `block` prevents entry, `review` prevents entry and marks the audit event for staff review. Unknown/unavailable fields never trigger `block` or `review`.
- **Enforcement boundary:** NightOS cannot kick or modify a player inside an arbitrary Roblox game from a desktop overlay. The lock gates the overlay and records verification; actual in-game enforcement requires server-side code in an authorized Roblox experience that reads the same approved baseline.

### 7.4 Official API limitations

- `GET https://avatar.roblox.com/v4/avatar/users/{userId}` is part of a legacy, cookie-oriented domain. Roblox explicitly warns that these APIs may change without notice.
- `selectionTypes` is required by the v4 endpoint, but its accepted values are not documented. NightOS defaults to `1,2,3,4,5,6,7` (`ROBLOX_AVATAR_SELECTION_TYPES`) and retries without the query parameter if Roblox returns HTTP 400.
- v4 body colors are hex strings. Older numeric brick-color IDs are not converted or guessed; the field is marked unavailable with a note.
- `GET /v1/users/{userId}/currently-wearing` returns asset IDs only. Assets without a verified type become explicit `unknown` placeholders and are ignored unless the player classifies them.
- `playerAvatarType` is stored and displayed as the raw value `1` or `3`. The R6/R15 mapping is not assumed.
- OAuth (`openid profile`) identifies the Roblox account. It may not authorize every avatar property. The client attempts OAuth first, falls back to public data, and marks any missing property unknown.
- Per-endpoint rate limits are not documented. The client honors HTTP `429` and `retry-after`, applies bounded exponential backoff, and uses a 25-second request budget.
- Default animations and some cosmetic properties are not always returned by the API, so manual configuration remains available for every field.

### 7.5 Configuration & security

> These avatar OAuth settings predate the Discord + Roblox account sign-in ([`docs/ACCOUNTS.md`](docs/ACCOUNTS.md)), whose Roblox settings are `ROBLOX_CLIENT_ID`, `ROBLOX_CLIENT_SECRET` and `ROBLOX_REDIRECT_URI`. The `/api/avatar/oauth/*` routes are placeholders.

Environment variables (see `.env.example`):

| Variable | Purpose |
|---|---|
| `ROBLOX_OAUTH_CLIENT_ID` | OAuth 2.0 client ID. Without it, manual User ID entry is used. |
| `ROBLOX_OAUTH_CLIENT_SECRET` | Optional confidential-client secret; main process only. |
| `ROBLOX_OAUTH_SCOPES` | Defaults to `openid profile`. |
| `ROBLOX_OAUTH_REDIRECT_URI` | Optional exact redirect URI. Must match the Roblox app registration. |
| `ROBLOX_AVATAR_SELECTION_TYPES` | Comma-separated v4 `selectionTypes`; defaults to `1,2,3,4,5,6,7`. |

The default redirect URI is derived from the embedded server origin: `http://localhost:<API_PORT>/api/avatar/oauth/callback`. Roblox accepts plain HTTP redirect URLs only on `localhost`, so `127.0.0.1` is rewritten to `localhost`. The exact URI is returned by `GET /api/avatar/oauth/status`.

Security properties:

- OAuth uses authorization code + PKCE and a `state` check on the loopback callback.
- The Electron-era `safeStorage` token vault was removed with Electron. The backend `/api/avatar/oauth/status`, `/start` and `/disconnect` routes currently return fixed placeholder responses, so Roblox OAuth is not functional under Tauri; manual User ID entry is the working path. If OAuth is re-implemented, tokens must stay server-side and never reach the UI or HTTP responses.
- `contextIsolation` remains enabled and `nodeIntegration` disabled. The renderer uses the same-origin `/api/avatar/*` endpoints and the signed `nightos_session` cookie.
- Mutating avatar routes require the `X-NightOS-Request: avatar` header. Ownership is checked against the signed session or, during first-time setup, against the citizen's stored `robloxId`. First-time setup is refused when a session already belongs to another character.
- When OAuth is connected with a known Roblox user, avatar imports and baseline create/update must use that same User ID. A different account is rejected instead of being linked to the character.
- Profile updates increment `revision` and refresh `baselineCreatedAt`; character deletion removes the profile and its audit trail.
- Self-tests: `npm run test:avatar` (esbuild runner, no test framework).

---

## 8. NightUi Remote Backend & BFF Architecture

### 8.1 Overview & Hosting Infrastructure
The **NightUi hosting server** (`https://nightui.awtadlabs.com`, id `3557fa02-0fa9-4684-b970-ffb174b15b3a`) runs `backend-standalone` (Express on port 20025, started with `node .`, Node.js >= 20.19) under Plan 1 (50% CPU, 200 MB RAM, 1 GB disk). Release builds of the app use it as their default backend. It runs the unified production API serving real-time proximity voice token minting, tactical radio directory, ER:LC live server telemetry, authenticated character management, and read-only Police MDT data.

Night Town RP (`nightrp.awtadlabs.com`, id `a4952c32-fb41-4cd4-8e57-f4b2261a0b44`) remains completely separate and dedicated to the Discord bot, public website, and OAuth server.

### 8.2 BFF (Backend-for-Frontend) Proxy Pattern
The desktop application employs a secure BFF pattern:
- **Same-Origin Renderer:** The React overlay always communicates with `http://127.0.0.1:<port>/api/*`, preserving full CSP, cookie, and security boundaries.
- **Rust Local Shell Forwarding:** The Axum server in `src-tauri/src/server/` forwards every `/api/*`, `/health` and `/ready` request to the configured backend (`NIGHTOS_BACKEND_URL` → `nightos.config.json` → built-in default), streams SSE without buffering, rewrites `Set-Cookie`/`Location` for the `127.0.0.1` origin, rejects cross-origin requests (Host check against DNS rebinding) and adds an `x-hwid` header derived from the Windows MachineGuid.
- **Zero Client Secrets:** No MongoDB credentials, LiveKit API secrets, or private server tokens are shipped inside the distributed app binary.

### 8.3 Authentication & Authorization
- **Account sessions:** players sign in with Discord and Roblox (both required, see [`docs/ACCOUNTS.md`](docs/ACCOUNTS.md)). The app then sends `Authorization: Bearer nightos_st_...` (SHA-256 stored server-side, 30 days, revocable; an HttpOnly `nightos_session` cookie covers SSE), with an optional `X-NightOS-Citizen: <citizenId>`. The Discord whitelist is re-checked by the bot at most every 6 hours per session.
- **Legacy tokens:** old device tokens (`nightos_dt_...`) and raw Roblox OAuth tokens are accepted only while `LEGACY_DEVICE_TOKENS=true` during the rollout.
- **Citizen Ownership & Role Enforcement:** NightUi checks the MongoDB `characters` collection to ensure that `citizenId` belongs to the authenticated `robloxId`.
- **Police MDT Role Guard:** Access to `/api/mdt/*` requires `isPoliceJob(citizen.job) === true`. Non-police callers receive `403 Forbidden`.

### 8.4 Tactical Radio & Cryptographic Hardening
- **Scrypt Password Hashing:** Custom radio frequencies hash passwords with `crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 })`.
- **Constant-Time Verification:** Passwords are verified with `crypto.timingSafeEqual` to eliminate timing side-channels.
- **Backward Compatibility:** Legacy SHA-256 digests in MongoDB are transparently supported and verified.
- **Sanitized Directory:** Channel passwords, salts, and digests are never returned in `/api/channels`.

### 8.5 Backend Availability
- The Electron-era embedded backend and direct MongoDB fallback were removed. The local shell proxies to exactly one backend; if it is unreachable, `/api` calls return `502 backend_unreachable`, and backend errors are returned to the caller unchanged.
- For development, run `backend-standalone` locally (`node index.js`, port `20025`); debug builds proxy to it.

### 8.6 Operational Endpoints
| Endpoint | Method | Auth | Description |
|---|---|---|---|
| `/health` | GET | Public | Uptime, service version, Cloudflare health check |
| `/ready` | GET | Public | Database, LiveKit, and ER:LC readiness check |
| `/api/status` | GET | Public | Sanitized system diagnostics (zero secret leaks) |
| `/api/server/live` | GET | Public | ER:LC live players and vehicles with 4s memory cache |
| `/api/channels` | GET | Public/Optional | Tactical radio channel directory |
| `/api/channels` | POST | Bearer Auth | Create custom password-protected radio frequency |
| `/api/channels/:id` | DELETE | Bearer Auth | Delete owned radio frequency |
| `/api/join` | POST | Optional/Auth | Verify password and mint LiveKit radio room token |
| `/api/voice/token` | POST | Bearer Auth | Mint proximity voice token for `night-town-main` |
| `/api/player/:robloxId/characters` | GET | Bearer Auth | Fetch characters belonging to the authenticated account |
| `/api/player/:robloxId/characters` | POST | Bearer Auth | Create character with full 24-slot starter inventory, device & bank account |
| `/api/player/character/:citizenId/vehicle/purchase` | POST | Bearer Auth + ownership | Buy a dealership vehicle: `{ model, paymentType: 'cash' \| 'bank' }`; price from the backend catalogue (`src/services/vehicleCatalogue.json`), balance checked and deducted atomically |
| `/api/mdt/incidents` | GET | Bearer + Police | Read-only police reports and incident logs |
| `/api/mdt/warrants` | GET | Bearer + Police | Read-only active arrest warrants |
| `/api/mdt/bolos` | GET | Bearer + Police | Read-only active BOLO notices |

---

## 9. Rust ↔ front-end contract

Tauri v2 maps camelCase invoke arguments to snake_case Rust parameters. The front end reaches Rust only through `src/lib/tauriApi.ts` (`window.nightosAPI`).

### Commands

| Command | Front-end call | Behaviour |
|---|---|---|
| `set_overlay_mode` | `setOverlayMode(interactive)` | `false` = passive (`WS_EX_TRANSPARENT \| WS_EX_NOACTIVATE`), `true` = interactive. Entering interactive stores the foreground window if it is the Roblox player and focuses the overlay; leaving it restores the passive flags and, if the stored window still exists, gives it focus again. Rust is the only code that writes the window's extended styles (`state.window_flags` serialises writers). |
| `set_widget_rects` | `useRegisterWidgetRect(id, isOpen, ref)` | Client rects of widgets that may take clicks while passive, only while Alt is held over them. |
| `set_keybinds` | `invoke('set_keybinds', { bindings, pttVk })` | Replaces the global bindings (`KeyBinding = { vk: u32, system: String }`) and the push-to-talk virtual key. Sent on start and whenever keybinds change. |
| `set_player_identity` | `setPlayerIdentity(username, robloxId)` | Rust sends the stored session token to `GET /api/auth/me` and takes the Roblox id and username from that answer, not from the arguments. A different `robloxId` is refused and the identity is unchanged. `session_token_clear` also clears it. |
| `get_diagnostics` | `invoke<Diagnostics>('get_diagnostics')` | `{ version, logDir, displays }` (camelCase). |
| `force_overlay` | tray **Force Overlay** | Marks the session active, emits `game-session-update` and `night:force-overlay`, and shows the window without taking focus. The front end then opens the sign-in flow interactively. |

### Events emitted by Rust

| Event | Payload | When |
|---|---|---|
| `hotkey-toggle` | `string`, the `system` of the matching binding | Low-level keyboard hook, key-down only, no auto-repeat, only while `session.is_target_active` is true and the Roblox player (`RobloxPlayerBeta.exe`) is in front. The hook never swallows keys (it always calls `CallNextHookEx`). |
| `radio-ptt-state` | `boolean` | Push-to-talk key from `set_keybinds` (default `0x14` CapsLock). `true` only while Roblox or the overlay is in front; `false` on release. |
| `displays-changed` | `DisplayConfig` | Monitor count, bounds or scale changed (checked about every 2 s). |

### System names (`KeyBinding.system`)

`interactMode`, `phone`, `inventory`, `radio`, `map`, `policeHub`, `mdt`, `closeActive`, `settings`, `interact`.

- Only F-keys (F1–F24) are sent: letters, digits, Space and Tab would fire while typing in Roblox chat, and `Escape` belongs to the Roblox menu. Those keys work only while the overlay is interactive.
- Push-to-talk (`pttVk`) is the `radioPtt` key when it is an F-key, otherwise `0x14` (CapsLock).
- VK codes: `F1`–`F24` → `0x70`–`0x87`, `A`–`Z` → `0x41`–`0x5A`, `0`–`9` → `0x30`–`0x39`, `Tab` `0x09`, `Space` `0x20`, `CapsLock` `0x14`, `Escape` `0x1B`. Unknown keys are skipped.

### State in Rust (`state.rs`)

- `interactive: AtomicBool` (default `false`, passive) and `region_clickable: AtomicBool` (Alt held over a widget while passive).
- `window_flags: Mutex<()>`, held by every writer of the window's extended styles.
- `keybinds: RwLock<Vec<KeyBinding>>`, `ptt_vk: AtomicU32` (default `0x14`).
- `previous_foreground: RwLock<Option<isize>>`, the Roblox window to return focus to.
- Hotkeys and focus memory act only when the foreground window belongs to `RobloxPlayerBeta.exe` (`overlay/roblox.rs`, cached per process id).
