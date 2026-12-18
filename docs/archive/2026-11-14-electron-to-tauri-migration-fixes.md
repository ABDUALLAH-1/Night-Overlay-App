# Complete Electron-to-Tauri & Backend Wiring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Resolve all 5 remaining architectural gaps left from the Electron-to-Tauri migration: restore the Avatar Identity Lock backend & tests, align Vite/Tauri port proxying to 20025, add missing `/api/auth/*` and `/api/police/*` routes, wire the Tauri database bridge in `tauriApi.ts`, and fix voice token authorization.

**Architecture:** 
1. Build native ES module/CommonJS avatar normalization, verification, and persistence engines in `backend-standalone/src/services/avatar/`, restore endpoints in `backend-standalone/src/routes/avatar.js`, and update `tests/avatar-lock.test.ts`.
2. Standardize API port 20025 in `vite.config.ts` and ensure clean proxying.
3. Implement `/api/auth/*` (device HWID check, Discord OAuth / dev login, Roblox linking) and `/api/police/*` (SSE stream, config, and unit actions) in `backend-standalone/src/routes/`.
4. Implement `window.electronAPI.db` bridge methods in `src/lib/tauriApi.ts` connecting directly to the standalone backend API.
5. Provide session auth headers in `src/hooks/useVoiceEngine.ts` and authorize overlay clients in `backend-standalone/src/routes/voice.js`.

**Tech Stack:** Node.js (Express), React 19, TypeScript ~6.0, Tauri v2, LiveKit Client/Server SDK, MongoDB Atlas, SSE (Server-Sent Events), esbuild.

---

## Global Constraints

- Never break existing 0-error TypeScript build (`npm run build`).
- Never introduce oxlint warnings or errors (`npm run lint`).
- Maintain 100% backward compatibility for the React frontend hooks and components.
- All unit tests in `backend-standalone` and `tests/` must pass cleanly.

---

## Tasks

### Task 1: Avatar Identity Lock Engine & Tests Restoration
**Files:**
- Create: `backend-standalone/src/services/avatar/normalize.js`
- Create: `backend-standalone/src/services/avatar/verify.js`
- Create: `backend-standalone/src/services/avatar/store.js`
- Create: `backend-standalone/src/routes/avatar.js`
- Modify: `backend-standalone/index.js`
- Modify: `tests/avatar-lock.test.ts`
- Modify: `scripts/avatar-tests.mjs`

- [ ] **Step 1: Create the avatar normalization engine (`normalize.js`)**
  - Implement `normalizeRobloxAvatar(apiResponse, options)` handling v4, v2, and v1 formats, hex colors, scale parsing, and currently-wearing asset classification.
  - Implement `sanitizeDraft(draft)` and `verifyAvatarDraft(draft)`.
- [ ] **Step 2: Create the verification engine (`verify.js`)**
  - Implement `buildVerificationResult(currentAvatar, baseline, policy)` comparing properties (colors, scales, parts) and categories (accessories, clothing), evaluating `warn`, `block`, and `review` policies.
- [ ] **Step 3: Create the store and route handlers (`store.js` & `avatar.js`)**
  - MongoDB baseline storage, policy persistence, and audit logging.
  - Expose `/api/avatar/summary`, `/api/avatar/baseline`, `/api/avatar/verify`, `/api/avatar/audit`, `/api/avatar/resolve-user`, `/api/avatar/import`, and `/api/avatar/oauth/*`.
  - Mount routes in `backend-standalone/index.js`.
- [ ] **Step 4: Update `tests/avatar-lock.test.ts` and `scripts/avatar-tests.mjs`**
  - Point imports to the unified avatar engine modules.
- [ ] **Step 5: Run tests and verify**
  - Run: `cmd.exe /c "npm run test:avatar"`
  - Verify all avatar identity lock self-tests pass (0 errors).

---

### Task 2: Port & Proxy Alignment (Port 20025)
**Files:**
- Modify: `vite.config.ts`
- Modify: `.env.example`
- Modify: `.env`

- [ ] **Step 1: Update `vite.config.ts` proxy configuration**
  - Update proxy target for `/api` from `http://127.0.0.1:3000` to `http://127.0.0.1:20025`.
- [ ] **Step 2: Verify both dev and standalone configurations**
  - Ensure `BACKEND_PORT=20025` is consistent across `.env` and `backend-standalone/src/config.js`.

---

### Task 3: Missing Backend Routes (`/api/auth/*` & `/api/police/*`)
**Files:**
- Create: `backend-standalone/src/routes/auth.js`
- Create: `backend-standalone/src/routes/police.js`
- Modify: `backend-standalone/index.js`
- Test: `backend-standalone/test/server.test.js`

- [ ] **Step 1: Implement `/api/auth/*` routes in `backend-standalone/src/routes/auth.js`**
  - `GET /api/auth/check-device`: validate HWID, return verified user if already authorized.
  - `GET /api/auth/discord/start`: provide Discord OAuth URL.
  - `POST /api/auth/discord/dev-login`: developer login bypass for local testing.
  - `POST /api/auth/roblox-verify`: verify and link Roblox user to device/session.
  - `GET /api/auth/roblox-skin`: fetch headshot/thumbnail for given Roblox user.
- [ ] **Step 2: Implement `/api/police/*` routes in `backend-standalone/src/routes/police.js`**
  - `GET /api/police/config`: return active officers list, patrol units, active panic status.
  - `GET /api/police/events`: establish SSE (Server-Sent Events) stream pushing officer presence and alerts.
  - `POST /api/police/:endpoint`: handle status toggles, panic alarms, callout assignment.
- [ ] **Step 3: Mount routes in `backend-standalone/index.js`**
- [ ] **Step 4: Verify with backend unit tests**
  - Run: `cmd.exe /c "cd backend-standalone && npm test"`

---

### Task 4: Database Bridge in Tauri (`tauriApi.ts`)
**Files:**
- Modify: `src/lib/tauriApi.ts`
- Modify: `src/overlayApi.d.ts` (if needed)
- Modify: `src/lib/gameStore.ts`

- [ ] **Step 1: Implement the `db` interface on `tauriApi`**
  - Add `db: { getCharacters, createCharacter, deleteCharacter, updateCharacter, registerUser }` to `tauriApi`.
  - Connect methods to call `fetch('/api/player/...')` or direct backend REST endpoints.
- [ ] **Step 2: Verify `gameStore.ts` character hydration**
  - Ensure character creation, deletion, and updates trigger live backend persistence.
- [ ] **Step 3: Run TypeScript build & lint**
  - Run: `cmd.exe /c "npm run build"`
  - Run: `cmd.exe /c "npm run lint"`

---

### Task 5: Voice Token Authentication & Handshake
**Files:**
- Modify: `src/hooks/useVoiceEngine.ts`
- Modify: `backend-standalone/src/routes/voice.js`
- Modify: `backend-standalone/src/middleware/auth.js`

- [ ] **Step 1: Update `src/hooks/useVoiceEngine.ts`**
  - Attach stored session authorization token to the `/api/voice/token` request headers.
- [ ] **Step 2: Update `backend-standalone/src/routes/voice.js`**
  - Accept valid session bearer tokens or authorized desktop overlay requests.
  - Return LiveKit connection token and server URL.
- [ ] **Step 3: Verify voice token generation**
  - Test `/api/voice/token` endpoint returns 200 with JWT token for valid clients.
