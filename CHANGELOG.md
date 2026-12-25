# Changelog

## 1.0.4 (2026-12-25)

### Department screens
- EMS: medical 911 calls, where the patient is, and marking them treated, which closes the death screen.
- DOT: tow and road requests, and impounding or releasing cars.
- Court: police send a case, a judge approves warrants and changes jail time or fines, and the accused picks a lawyer.
- F6 opens your job's screen. Police, EMS and DOT characters accused in a case get a "My case" button.
- 911 now asks whether you need police or an ambulance.

## 1.0.3 (2026-12-25)

### Phone
- The phone follows the device: one active handset, several phones, and a lock on a phone taken from someone else. Items can only be given to nearby players.
- Calls, text messages, photos, voice notes and 911 calls to the MDT dispatch board work between players.
- Maps, Calendar, Weazel News, CityWarn, Companies, CrewLink, Local Pages, CityMarkt, Mail, Picstagram, Feather and DarkChat are connected, with staff reports for the social apps.
- The garage shows spawned cars, and the weather comes from the game.

### Other changes
- The dealership sells ER:LC cars.
- The death screen's emergency button sends a real 911 call.
- The MDT offers "Detach yourself" on a dispatch call.
- The white box behind the phone, radio and other embedded screens is gone.

## 1.0.2 (2026-12-24)

### Phone
- The paid valet is gone: ER:LC cannot bring a car to a player, so nothing charges $250 any more.
- Crypto, Health, Music, FlipTok, House and SkyRide say "Not available yet".
- The garage shows fuel as not available instead of "undefined%".

### Fixes
- The radio stays connected, with push-to-talk, after its panel is closed. It disconnects on sign-out and when leaving the game.
- Developer tools and the map editor are hidden from players without the staff permission.
- Controls that did nothing are hidden.
- The officer badge and the death screen use the right picture.

## 1.0.1 (2026-12-23)

### Build & CI
- Release workflow: pushing a `vX.Y.Z` tag builds the Windows installer on GitHub and publishes it as a release. A PR that changes the workflow runs it as a dry run.
- CI also runs the translation check, the avatar tests and clippy (`-D warnings`). The translation check fails on untranslated Arabic and on any net increase in inline `language === 'ar'` checks (baseline in `scripts/i18n-inline-baseline.json`).
- CI sets `RC` to the Windows SDK `rc.exe` so `cargo check` no longer fails in the `tauri-winres` build script (`src-tauri/.cargo/config.toml` points `RC` at the build PC's copy).

### Overlay input (click fix)
- The overlay is **passive by default**: the window is `WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_LAYERED | WS_EX_TOPMOST`, so every click and key goes to Roblox and the overlay never takes focus.
- **F8 (Use Overlay)** makes it interactive; F8 again, Escape or closing the last menu hands the mouse and keyboard back, and focus returns to Roblox. Opening a menu (map, inventory, MDT, ATM, settings, …) makes it interactive while that menu is open.
- Widgets beside the game (phone, radio) take clicks only while the overlay is interactive, or while **Alt** is held over them. Hovering alone never steals the mouse.
- The HUD is display-only and no longer registers a click region.
- Sign-in and character select open only after the player presses F8 (a hint shows the key); before that the screen stays on the game.
- Rust is the only owner of the window flags. Commands `set_game_mode`, `set_ignore_mouse_events`, `focus_window` and `restore_previous_focus` were replaced by one `set_overlay_mode(interactive)`. Force Overlay (tray) wakes the overlay without stealing focus.
- `useMouseClickThrough` and the `window.electronAPI` alias are gone.

### Cleanup
- Removed unused vendored code: `public/police_hub/` (the overlay uses the native Police Hub), the `public/police_badge/` page (its images stay), the original ATM page with its jQuery/Materialize copies and 36 unused files (the images and sounds `NightATM` uses stay), and `public/vehicleshop/util.js` (an unreferenced jQuery copy).
- Removed `useMouseClickThrough` and the Electron-era `scripts/build-patch.cjs`. `livekit-server-sdk` (used only by that script) is gone from the app's dependencies, and `mongodb` moved to dev dependencies (removed entirely later, with `db:reset`).

### Naming
- One product name, **NightOS Overlay** (npm package `nightos-overlay`). The bundle identifier stays `com.nightrp.nightui` so installed copies keep their data and upgrade in place, and the backend host stays `nightui.awtadlabs.com`.

### Repository clean-up (GitHub is the single source of truth)
- Removed files that only made sense on one PC: `start-dev.bat`, `start-build.bat`, `backend-standalone/start-backend.bat`, `Generate-BrandKit.bat` (hard-coded PC paths; builds now run on GitHub).
- Removed the unused local Docker stack: `docker-compose.yml`, `livekit.yaml` (dev key `devkey/secret`), `backend-standalone/Dockerfile`. The backend runs on NightUi.
- Removed `scripts/full-reset-db.cjs`, `scripts/reset-db.mjs` and `npm run db:reset` (a whole-database wipe tool), and with them the app's `mongodb` dev dependency. Removed the duplicate `scripts/apply-brand-kit.cjs` (`npm run brand` stays).
- Moved the 18.7 MB Thmanyah font guideline PDF out of `public/` (it shipped inside the app) to `docs/brand/thmanyah-font-guide.pdf`. The fonts and both license PDFs stay in `public/`.
- `src-tauri/gen/schemas/` is no longer tracked: Tauri regenerates it on every build.
- Removed finished or cancelled plans: `docs/archive/` (revival plans and report, migration plans, data audit), `docs/FOUNDATION-PLAN.md` (phases cancelled) and `docs/PRODUCTION-READINESS.md` (December 11, superseded by README, ARCHITECTURE and ACCOUNTS). All are in the git history.
- New `docs/DECISIONS.md`: the owner's decisions and the reasons.

### Docs
- `CLAUDE.md`: team rules and agent lanes every agent reads first. README: Discord + Roblox sign-in, how work is done, doc index, release steps. ARCHITECTURE: account sessions replace device tokens.
- `PROJECT_DOCS.md` became `ARCHITECTURE.md`, with the Rust ↔ front-end contract folded in. 

## 2026-12-16 — Revival (plans 1–3)

Full report: `docs/REVIVAL-REPORT.md` in the git history (removed from the tree on December 17).

- **Plan 1, revival:** command/event contract; rect hit-test click-through; global hotkeys limited to F-keys while Roblox is in front; configurable PTT key; `frameBridge` origin checks; server-side vehicle prices; CI workflow.
- **Plan 2, stabilisation:** lint, clippy and `npm audit` at zero; all iframe pages and panels open with no console errors; main bundle 1,443 kB → 873 kB; backend authorisation fixes (job changes, MDT search, avatar baseline, voice rooms).
- **Plan 3, follow-ups:** server-authoritative money (`/money/transaction`, atomic `$inc`, transfer records); backend `mongodb` 7; Tauri 2.13 with a rotating log file; F-key defaults (F9, F11, F12 reserved for Roblox); release builds default to `https://nightui.awtadlabs.com`.

## Earlier

- Migrated from Overwolf to Electron, then from Electron to Tauri v2 (plans in the git history).
