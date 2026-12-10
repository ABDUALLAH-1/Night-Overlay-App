# Night Overwolf — Project Documentation
> **Comprehensive Technical Architecture & Developer Reference**  
> Tailored for Roblox ER:LC (Emergency Response: Liberty County) Desktop Roleplay Overlay  
> Last updated: October 2026

---

## 1. Project Overview & Identity

### Desktop Application vs Web
**Night Overwolf** is a **Native Windows Desktop Overlay Application**, **NOT a standard website or web application**.
- **Runtime:** Built with **Electron 36.0.0** as a desktop executable (`.exe` / `.msix`).
- **Overlay Window:** Creates a frameless, transparent, always-on-top desktop window covering the primary screen.
- **Dynamic Click-Through:** Transparent areas ignore mouse clicks and pass them directly through to underlying Windows programs or Roblox (`setIgnoreMouseEvents(true, { forward: true })`).
- **Precision OS Hit-Test Engine:** A 40ms interval monitors global OS cursor coordinates against active registered widget bounding boxes (`registerWidgetRect`), toggling click-through instantaneously so players can play Roblox seamlessly while using HUD apps.
- **Target Platform:** Designed specifically for **Roblox Emergency Response: Liberty County (ERLC)** roleplay.

> ⚠️ This is **NOT a FiveM/GTA V project**. It is built for Roblox ER:LC. Do not add FiveM bank logos or GTA content.

### Distribution & Packaging
- **Platform:** Windows 10 & 11 (64-bit)
- **Installer:** Windows NSIS Setup (`.exe`) via `npm run dist:win`
- **Store Target:** Microsoft Store (`.msix` / `.appx`) package via `electron-builder`
- **Runtime History:** Migrated from Overwolf to Electron for total control over windowing, audio performance, low-level OS hooks, and Microsoft Store distribution.

### Tech Stack

| Tool | Version | Purpose |
|------|---------|---------|
| Electron | ^36.0.0 | Windows desktop application shell & transparent overlay management |
| React | 19.2.8 | Overlay renderer UI framework |
| TypeScript | ~6.0.2 | Type-safe development across main and renderer (`erasableSyntaxOnly`) |
| Vite | ^8.3.0 | Ultra-fast desktop renderer bundler |
| vite-plugin-electron | ^1.1.2 | Seamless Electron main/preload bundling with Vite |
| uiohook-napi | ^1.5.5 | Low-level global OS keyboard hooks for Push-to-Talk & controls |
| livekit-client | ^2.23.0 | Real-time WebRTC voice communication & 20Hz data channel sync |
| Web Audio API | Native | 2D Spatial audio, telephone bandpass, radio crunch DSP & SFX |
| electron-builder | ^25.1.8 | Windows NSIS installer & MSIX packaging |
| Tailwind CSS | 3.4.19 | Modern utility-first styling |
| Framer Motion | 13.2.0 | Fluid desktop animations and transitions |
| Lucide React | 1.45.0 | Modern interface icon set |
| esbuild | 0.28.2+ | Fast bundling of preload CommonJS scripts |

### Running & Developing the Desktop App
```bash
# Recommended on Windows (PowerShell execution policy workaround):
cmd /c "npm run dev"
# Or using npm.cmd directly in PowerShell:
npm.cmd run dev

# Production build:
cmd /c "npm run build"
```

> ⚠️ **Windows Environment Note:** PowerShell script execution (`npm.ps1`) is restricted by default on this system. Always use `cmd /c "npm ..."` or `npm.cmd` when executing npm scripts.

---

## 2. File Structure

```
NightOS Overlay/
├── electron/                   ← Electron main process (Node.js) & Embedded API Server
│   ├── main.ts                 # Window creation, uiohook-napi, globalShortcut, IPC, Hit-Test engine
│   ├── logWatcher.ts           # Roblox log watcher & PlaceID detector
│   ├── preload.ts              # contextBridge API → window.electronAPI
│   ├── embeddedServer.ts       # Embedded zero-latency HTTP & SSE API server (:3000)
│   ├── db.ts                   # MongoDB Atlas connection & resilient failover
│   ├── avatar/                 # Avatar Identity Lock (main-process only)
│   │   ├── oauth.ts            # Roblox OAuth 2.0 + PKCE, safeStorage token vault
│   │   ├── roblox.ts           # Avatar API client, rate limits, public fallback
│   │   ├── normalize.ts        # Response normalization, sanitization, comparison
│   │   ├── store.ts            # MongoDB baseline, policy, audit persistence
│   │   ├── verify.ts           # Match/mismatch/unavailable enforcement results
│   │   └── routes.ts           # /api/avatar/* endpoints + CSRF enforcement
│   └── server/                 # Native API route handlers (MDT, Police Hub, Radio, Badge, Death, ERLC)
│
├── src/                        ← React 19 Native Renderer Process
│   ├── App.tsx                 # Root application coordinator & system orchestrator
│   ├── main.tsx                # React DOM entry point
│   ├── index.css               # Global Tailwind CSS + Design Tokens
│   ├── electron.d.ts           # TypeScript definitions for window.electronAPI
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
│   │   └── InGameScreen.tsx    # In-game control & HUD container
│   │
│   ├── components/
│   │   ├── hud/                # Always-on / HUD-layer gameplay overlays (100% Native)
│   │   │   ├── NightHUD.tsx    # Top-right money, badge, citizen profile
│   │   │   ├── ZoneOverlay.tsx # Safe/danger area status indicator
│   │   │   ├── OxLib.tsx       # Native OxLib notifications, context menus, progress & dialogs
│   │   │   └── NightDeath.tsx  # Incapacitation / death screen overlay (Native SSE sync)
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
│   │   ├── systems/            # Interactive roleplay feature modals (100% Native - Zero Iframe)
│   │   │   ├── NightATM.tsx        # Realistic banking ATM terminal + atm.css
│   │   │   ├── NightDealership.tsx # Vehicle showroom & purchase + dealership.css
│   │   │   ├── NightInventory.tsx  # 24-slot item inventory & equipment
│   │   │   ├── NightPhone.tsx      # Native smartphone OS (Banking, Garage, Calls, SMS) + phone.css
│   │   │   ├── NightRadio.tsx      # Tactical radio transceiver & frequency sync + radio.css
│   │   │   ├── NightPoliceHub.tsx  # Police Department roster & duty portal + policehub.css
│   │   │   ├── NightMDT.tsx        # Mobile Data Terminal police database + mdt.css
│   │   │   ├── NightBadge.tsx      # 3D Police Badge & ID Card + badge.css
│   │   │   ├── NightMap.tsx        # Interactive 2D/3D ER:LC tactical map
│   │   │   └── NightSettings.tsx   # Audio, keybinds, and language settings
│   │   │
│   │   └── ui/                 # Reusable UI primitives (Button, Badge, Dialog, etc.)
│   │
│   ├── hooks/                  # Custom React hooks
│   │   ├── useMouseClickThrough.ts   # Dynamic OS-level click-through & hit-testing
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
│       └── utils.ts            # clsx / twMerge utility
│
├── public/                     # Static assets (fonts, images, sound effects, zones)
├── build-resources/            # Application icons, Windows packaging resources & BrandKit
├── scripts/                    # Development, branding & build-patch automation scripts
├── tests/                      # Automated unit & integration tests
├── backend-standalone/         # Standalone Express API backend for remote VPS deployment
├── servers/                    # Legacy FiveM microservices (mdt, deathscreen, police_hub, radio)
├── legacy-phone/               # Historical reference archive for phone
├── package.json                # Dependencies & build scripts
├── vite.config.ts              # Vite bundler & electron configuration
└── tsconfig.json               # TypeScript project references
```

---

## 3. Voice Communication Engine Architecture

Tailored specifically for **Roblox ER:LC (Emergency Response: Liberty County)** using `livekit-client`, Web Audio API, and `uiohook-napi`.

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

### 3.4 Low-Level Global Hotkeys (`uiohook-napi`)
Captured at the OS level in `electron/main.ts` without blocking in-game inputs, with Windows key-repeat debouncing (`heldVoiceKeys`):
- **Hold `V`:** Push-to-Talk (Proximity) (`ptt-down` / `ptt-up`)
- **Hold `G`:** Police Radio PTT (`radio-down` / `radio-up`)
- **Press `H`:** Cycle Voice Range ($5\,\text{m} \to 15\,\text{m} \to 35\,\text{m}$)
- **Press `J`:** Toggle Phone Speakerphone

---

## 4. Application Lifecycle & In-Game Rules

### 4.1 Game Detection & Fullscreen Sequence
1. **Silent Background Process:**
   - App boots silently in the Windows system tray with no visible windows.
   - `RobloxLogWatcher` continuously reads local Roblox logs (`%LOCALAPPDATA%\Roblox\logs`) to detect Universe / Place ID `#2534724415` (ER:LC Main) or `#3295831924` (ER:LC Testing) without memory injection.
2. **Initial Fullscreen Sequence:**
   - **Loading Screen:** App preloads assets and initializes services.
   - **Character Selection / Creation:** Player selects or creates a character. Limit is **max 2 characters** (Main and Secondary).
   - **City Entry:** Once a character is selected and the player enters the city, the onboarding screen is destroyed and **locked for the remainder of the session**. The player cannot return to character selection until next game session.

### 4.2 In-Game HUD & Inventory Gating
- **Inventory Check:** Tools/Items (**Phone, Tactical Radio, Police Badge**) cannot be opened via hotkey or UI click unless the physical item is present in the player's inventory.
- **Removed Standalone Garage:** The standalone garage page was fully removed. Vehicle ownership is consolidated into the Phone OS and Dealership.

---

## 5. Keyboard Shortcuts Reference

### Voice Hotkeys (Low-Level OS Hooks via `uiohook-napi`)

| Key | Mode | Description |
|-----|------|-------------|
| `V` (Hold) | Push-to-Talk | Proximity voice transmission |
| `G` (Hold) | Radio PTT | Tactical Radio transmission on active frequency + radio start/stop SFX |
| `H` (Press) | Toggle Range | Cycles WHISPER ($5\,\text{m}$) $\to$ NORMAL ($15\,\text{m}$) $\to$ SHOUT ($35\,\text{m}$) |
| `J` (Press) | Speakerphone | Toggles Phone Speakerphone ($4\,\text{m}$ bystander broadcast) |

### Roleplay System Hotkeys

| Key | Context | Action |
|-----|---------|--------|
| `M` / `F8` | In-Game (Requires Phone in Inventory) | Toggle Night Phone OS |
| `F9` | In-Game (Requires Radio in Inventory) | Toggle Tactical Radio UI |
| `B` / `F3` | In-Game (Requires Badge in Inventory) | Toggle 3D Police Badge & ID Card |
| `Tab` / `I` / `F7` | In-Game | Toggle 24-Slot Inventory |
| `E` / `F6` | In-Game (Near ATM) | Open ATM Banking Terminal |
| `F10` | In-Game | Toggle Police Hub (Roster / Active Duty) |
| `F11` | In-Game | Toggle Mobile Data Terminal (MDT) |
| `Escape` | In-Game | Close active floating modal/window |
| `Ctrl+Shift+E` | System-wide | Toggle overlay visibility |
| `Ctrl+Shift+F` | System-wide | Force overlay window to the front |

---

## 6. Verification & Build Status

- **TypeScript Compilation (`tsc -b`):** 100% clean, 0 errors.
- **Vite Bundler (`vite build`):** 2346 modules transformed, assets bundled cleanly.
- **Preload Bundle (`esbuild`):** Compiled to CommonJS `dist-electron/preload.cjs`.
- **Main Process Bundle (`vite-plugin-electron`):** Compiled to `dist-electron/main.js`.
- **Avatar Self-Tests (`npm run test:avatar`):** 33/33 passing.
- **Installer Build:** Ready for `npm run dist:win` (NSIS setup `.exe`).

---

## 7. Avatar Identity Lock

### 7.1 Persistence & contract

- **Database:** MongoDB Atlas, database `night_town_rp`.
- **`avatar_profiles`:** one approved profile per citizen. Stores `citizenId`, authenticated or manually resolved `userId`, `profileVersion`, the normalized `avatar` draft (properties, categories, assets, explicit classification lists, enforcement policy, `revision`, `baselineCreatedAt`), and timestamps. A unique index on `citizenId` prevents duplicate baselines.
- **`avatar_profile_audit`:** append-only events for baseline creation, authorized updates/resets, policy changes, and verification results. No OAuth tokens, refresh tokens, or client secrets are written to either collection.
- **Shared contract:** `src/shared/avatar.ts` is dependency-free and imported by both the Electron main process and the React renderer, so field keys, statuses, and verification results cannot drift.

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
- **Enforcement boundary:** NightOS cannot kick or modify a player inside an arbitrary Roblox game from Electron. The lock gates the overlay and records verification; actual in-game enforcement requires server-side code in an authorized Roblox experience that reads the same approved baseline.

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
- Access and refresh tokens are encrypted with Electron `safeStorage` in the main process. If OS encryption is unavailable, tokens are memory-only. Tokens never reach the renderer, preload bridge, or HTTP responses.
- `contextIsolation` remains enabled and `nodeIntegration` disabled. The renderer uses the same-origin `/api/avatar/*` endpoints and the signed `nightos_session` cookie.
- Mutating avatar routes require the `X-NightOS-Request: avatar` header. Ownership is checked against the signed session or, during first-time setup, against the citizen's stored `robloxId`. First-time setup is refused when a session already belongs to another character.
- When OAuth is connected with a known Roblox user, avatar imports and baseline create/update must use that same User ID. A different account is rejected instead of being linked to the character.
- Profile updates increment `revision` and refresh `baselineCreatedAt`; character deletion removes the profile and its audit trail.
- Self-tests: `npm run test:avatar` (esbuild runner, no test framework).

---

## 8. NightUi Remote Backend & BFF Architecture

### 8.1 Overview & Hosting Infrastructure
The **NightUi hosting server** (`https://nightui.awtadlabs.com`, id `3557fa02-0fa9-4684-b970-ffb174b15b3a`) is provisioned on Node.js 22 slim under Plan 3 ($100\%$ CPU, $600\,\text{MB}$ RAM, $3\,\text{GB}$ SSD storage). It runs the unified production API serving real-time proximity voice token minting, tactical radio directory, ER:LC live server telemetry, authenticated character management, and read-only Police MDT data.

Night Town RP (`nightrp.awtadlabs.com`, id `a4952c32-fb41-4cd4-8e57-f4b2261a0b44`) remains completely separate and dedicated to the Discord bot, public website, and OAuth server.

### 8.2 BFF (Backend-for-Frontend) Proxy Pattern
The desktop application employs a secure BFF pattern:
- **Same-Origin Renderer:** The React overlay always communicates with `http://127.0.0.1:<port>/api/*`, preserving full CSP, cookie, and security boundaries.
- **Authoritative Main-Process Forwarding:** The Electron main process intercepts requests to `/api/voice/token`, `/api/join`, `/api/channels`, `/api/player/:robloxId/characters`, and `/api/server/live`. When `NIGHTUI_REMOTE_ENABLED=true` (or `NIGHTUI_REMOTE_URL` is set), the request is forwarded to `nightui.awtadlabs.com`.
- **Zero Client Secrets:** No MongoDB credentials, LiveKit API secrets, or private server tokens are shipped inside the distributed Electron app binary.

### 8.3 Authentication & Authorization
- **Bearer Token Auth:** Requests forwarded to remote protected endpoints attach `Authorization: Bearer <roblox_access_token>` alongside `X-NightOS-Citizen: <citizenId>`.
- **Roblox OAuth Verification:** NightUi verifies the token against `https://apis.roblox.com/oauth/v1/userinfo` (using an in-memory SHA-256 token cache with a 5-minute TTL to respect upstream rate limits).
- **Citizen Ownership & Role Enforcement:** NightUi checks the MongoDB `characters` collection to ensure that `citizenId` belongs to the authenticated `robloxId`.
- **Police MDT Role Guard:** Access to `/api/mdt/*` requires `isPoliceJob(citizen.job) === true`. Non-police callers receive `403 Forbidden`.

### 8.4 Tactical Radio & Cryptographic Hardening
- **Scrypt Password Hashing:** Custom radio frequencies hash passwords with `crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 })`.
- **Constant-Time Verification:** Passwords are verified with `crypto.timingSafeEqual` to eliminate timing side-channels.
- **Backward Compatibility:** Legacy SHA-256 digests in MongoDB are transparently supported and verified.
- **Sanitized Directory:** Channel passwords, salts, and digests are never returned in `/api/channels`.

### 8.5 Graceful Local Fallback
- If remote NightUi is unreachable, OAuth credentials are not connected, or the server reports an internal 5xx error, the Electron BFF automatically falls back to the embedded local backend and local MongoDB Atlas connection.
- **No Duplicate Mutations:** Mutating operations (`POST /api/player/:robloxId/characters`, `POST /api/channels`) are never silently duplicated across local and remote backends. When a remote call completes with an error or rejection, that response is returned directly to the caller.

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
| `/api/mdt/incidents` | GET | Bearer + Police | Read-only police reports and incident logs |
| `/api/mdt/warrants` | GET | Bearer + Police | Read-only active arrest warrants |
| `/api/mdt/bolos` | GET | Bearer + Police | Read-only active BOLO notices |
