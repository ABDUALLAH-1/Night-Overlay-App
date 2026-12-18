# NightOS Overlay — Revival Plan 2 (stabilisation pass)

Follows `docs/REVIVAL-PLAN.md` on the same `revival` branch with the same ground rules: one commit per task, minimal changes, lint/build/cargo check green after each task, anything risky deferred with a written reason. Goal: a clean, stable, smooth base for new features and a new UI. No UI redesign, no new features.

## Phase 7 — Stabilisation

### 7.1 Static checks to zero
- P7.1a `tsc -b`: must stay at zero errors.
- P7.1b `npm run lint`: fix the 4 remaining warnings in `NightPauseMenu.tsx` (no-unused-expressions, exhaustive-deps) without changing behaviour.
- P7.1c `cargo clippy`: fix the 5 warnings (AppState `Default`, derivable impl, `div_ceil`, empty line after doc comment, `sort_by_key`); no style churn beyond them.
- P7.1d `node scripts/check-i18n.cjs`: fix missing keys in our strings.
- P7.1e `npm audit` (root and backend): report; apply only non-breaking fixes.

### 7.2 Runtime errors
- P7.2a Run the Vite dev server and load the main app and every iframe page (phone, radio, mdt, vehicleshop, deathscreen, police_hub, police_badge, atm, loading) in headless Chromium (Playwright); capture console errors, failed requests and React warnings.
- P7.2b Fix errors in our code; vendor bundles only through a shim, otherwise document.
- P7.2c Exercise phone open → close → reopen (now kept mounted) and the dealership purchase error path in the browser.

### 7.3 Smoothness
- P7.3a Measure the build (main chunk ~1.45 MB / 402 kB gzip).
- P7.3b Lazy-load heavy, rarely opened panels with `React.lazy` where low-risk (map, map editor, dev menu, settings, character screens, inventory); measure again.
- P7.3c Look for full-screen `backdrop-blur` and timers/animations that keep running while panels are closed; remove the waste without visual change.
- P7.3d Avoid needless App.tsx re-renders of memo-able children (stable callbacks) where it is clearly safe.

### 7.4 Correctness read-through
- P7.4a Read `gameStore.ts`, `settingsStore.ts`, `coordinateEngine.ts`, `authApi.ts`, `apiClient.ts` for crashes, unhandled promise rejections and missing error handling; fix confirmed issues.
- P7.4b Backend routes: same read for crashes and missing validation (ownership on writes is already fixed).
- P7.4c `get_display_config` treats monitor 0 as primary; use the real primary monitor (`primary_monitor()`), matching the window fit.

### 7.5 Developer experience
- P7.5a `cargo test` on Windows fails to start (`STATUS_ENTRYPOINT_NOT_FOUND`: the test exe lacks the Common-Controls v6 manifest). Fix in the build if it can be done cleanly; otherwise document the workaround.
- P7.5b README "Getting started" that works end to end: install, dev, build, where things live, how to add a panel and an iframe app.
- P7.5c Remove dead code/files only where grep proves they are unused; keep `start-dev.bat` / `start-build.bat` working.

### 7.6 Review and release
- P7.6a `/code-review high` on the Phase 7 diff; fix confirmed findings; re-run checks.
- P7.6b Rebuild the installer to `release\NightOS-Setup.exe`.
- P7.6c If everything is green and the review is clean, merge `revival` into `feat/production-single-origin` (the `pre-revival` tag keeps it reversible).
- P7.6d `docs/REVIVAL-REPORT.md` covering both plans: changes, checks before/after, deferred items, manual in-game checklist, and what cannot be verified without running Roblox.

## Known product decisions (not changed in this pass)
- Only F-keys are global hotkeys. The default phone (`P`), map (`M`), inventory (`Tab`) and close (`X`) keys therefore work only while NightOS is focused. Rebinding those defaults to F-keys is a product decision.
- `/money` still accepts absolute balances from the client (ATM, transfers, fines). Moving every money change to server-validated operations is an economy redesign.
- `tauri-plugin-log` (P5.5) needs a Tauri upgrade or a pinned `tauri-plugin` 2.7.4.
