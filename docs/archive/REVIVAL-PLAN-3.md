# NightOS Revival — Plan 3 (owner-approved follow-ups)

Branch: `revival` (continues Plans 1 and 2). Same rules: one commit per task,
verify every step, no UI redesign, nothing deployed from this machine.

The owner approved the three items Plan 2 deferred ("do them") and chose to
move the letter-key defaults to F-keys. The lead added the backend URL fix.

## P8.1 Server-authoritative money
- Inventory every caller that changes cash or bank (gameStore, tauriApi,
  ATM, phone banking, fines, dealership, dev menu) and every backend route that
  writes balances.
- Replace "client sends absolute balances" with typed operations validated on
  the server: `POST /api/player/character/:citizenId/money/transaction`
  `{ type, amount, ... }`.
  - `deposit` / `withdraw`: cash ↔ bank, total conserved, never negative.
  - `transfer`: bank to another character, debited and credited atomically.
  - `fine_payment` and other debits: amount validated server-side.
  - Credits the server cannot validate (dev quick cash) only in development,
    or listed as a remaining trust gap.
- Atomic Mongo updates (`$inc` guarded by a balance condition) so concurrent
  requests cannot double-spend. Owner check as in Plan 2.
- The old `/money` route rejects any balance increase or is removed once no
  caller depends on it.
- Backend tests: each operation, negative and zero amounts, overdraft, wrong
  owner, concurrency.
- Front end calls the new operations and adopts the balances the server
  returns.

## P8.2 Backend `mongodb` 6.x → 7.x
- Read the 7.0 upgrade notes (Node requirement, removed APIs and options);
  grep the backend for each breaking change.
- Update `backend-standalone/package.json` and the lockfile, plus root
  scripts that import `mongodb`.
- Backend tests; a real local Mongo if Docker is available. Dockerfile Node
  version satisfies the driver. `npm audit` before and after.

## P8.3 Tauri upgrade + log file
- Upgrade `tauri`, `tauri-build`, `@tauri-apps/api` and `@tauri-apps/cli`
  together to the newest mutually compatible 2.x versions.
- Add `tauri-plugin-log`: rotating file in the app log dir at info level,
  plus stdout in debug; register its permission; replace `println!` /
  `eprintln!` with `log` macros. `get_diagnostics` then reports a real log path.
- cargo check, clippy, tests, npm build, and a full `npm run tauri:build`.

## P8.4 Letter-key defaults → F-keys
- Phone, map, inventory and close move from P / M / Tab / X to F-keys so
  they work while Roblox has focus.
- No two systems share a key; avoid keys Roblox uses (F9 developer console,
  F11 fullscreen) and F12. Move existing defaults off F9/F11 too. Use
  modifier combos only if plain F-keys run out (and only if the hook supports
  them).
- Migrate saved settings only where the player kept the old default.
- Update the Settings labels and conflict warning, in-game key lists, README
  and the report's in-game checklist.

## P8.5 Release backend URL
- The API runs at `https://nightui.awtadlabs.com`; the release default and
  `nightos.config.example.json` point to `https://nightrp.awtadlabs.com` (a
  different server). Fix the default, the example config and the docs.
  Re-run the Rust tests.

## P8.6 Review and release
- Re-run every check; `/code-review high` on the Plan 3 diff; fix confirmed
  findings; rebuild the installer; merge and write `docs/REVIVAL-REPORT.md`.
- Deploy order for the owner: backend first (new driver and money routes),
  then the new desktop build, because the new client calls the new routes.
