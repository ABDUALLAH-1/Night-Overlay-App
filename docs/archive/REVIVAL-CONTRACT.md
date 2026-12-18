# Revival — Rust ↔ front-end contract

Fixed by the lead before lanes R (Rust) and F (front end) start, so both can work in parallel.
Tauri v2 maps camelCase invoke arguments to snake_case Rust parameters.

## Commands (new or changed)

| Command | Front-end call | Rust signature | Behaviour |
|---|---|---|---|
| `set_keybinds` | `invoke('set_keybinds', { bindings, pttVk })` | `set_keybinds(bindings: Vec<KeyBinding>, ptt_vk: u32, state)` | Replaces the stored global bindings and the push-to-talk virtual key. `KeyBinding = { vk: u32, system: String }` (serde, fields `vk`, `system`). Front end sends it on start and whenever keybinds change. |
| `focus_window` (changed) | unchanged | unchanged | Before focusing the overlay, stores `GetForegroundWindow()` if it is the Roblox player window, otherwise clears the stored value (unless the overlay is already in front). |
| `restore_previous_focus` | `invoke('restore_previous_focus')` | `restore_previous_focus(state) -> ()` | If a previous foreground HWND is stored and `IsWindow` is true, `SetForegroundWindow` on it; always clears the stored value. No-op otherwise. Front end calls it when the app leaves modal mode. |
| `get_diagnostics` | `invoke<Diagnostics>('get_diagnostics')` | `get_diagnostics(app) -> Diagnostics` | `Diagnostics = { version: String, logDir: String, displays: DisplayConfig }` (camelCase). `version` from the package info; `logDir` is the app log directory used by `tauri-plugin-log` (empty string if unknown). |

## Events emitted by Rust

| Event | Payload | When |
|---|---|---|
| `hotkey-toggle` | `string` — the `system` of the matching binding | Low-level keyboard hook, key-down only, no auto-repeat (a key must be released before it fires again), only when `session.is_target_active` is true AND the foreground window is the Roblox player (`RobloxPlayerBeta.exe`). The hook never swallows keys: it always calls `CallNextHookEx`. |
| `radio-ptt-state` | `boolean` | Unchanged event, but driven by `ptt_vk` from `set_keybinds` (default `0x14` CapsLock until the front end sends one). The hard-coded `N` key is removed. Fires regardless of foreground window (existing behaviour). |
| `displays-changed` | `DisplayConfig` (same shape as `get_display_config`) | When monitor count or any monitor's bounds/scale change; checked about every 2 s in an existing background thread. |

## System names the front end binds (values of `KeyBinding.system`)

`phone`, `inventory`, `radio`, `map`, `policeHub`, `mdt`, `closeActive`, `settings`, `interact`.

Front-end rules for which keys are sent (lane F owns this):
- Only F-keys (F1–F24) are sent (revised after review): letters, digits, Space and Tab would fire while typing in Roblox chat. A global `E` near an ATM/dealership was dropped for the same reason (typing "e" in chat opened the ATM and stole focus).
- `Escape` is never sent globally: Roblox uses it for its own menu, so a global Escape would open the NightOS pause menu every time the player opens the Roblox menu. It keeps working while the overlay is focused.
- Push-to-talk (`pttVk`): VK of the `radioPtt` key when it is an F-key, otherwise `0x14` (CapsLock).
- VK codes: `F1`–`F24` → `0x70`–`0x87`, `A`–`Z` → `0x41`–`0x5A`, `0`–`9` → `0x30`–`0x39`, `Tab` `0x09`, `Space` `0x20`, `CapsLock` `0x14`, `Escape` `0x1B`. Unknown keys are skipped.

## State added in Rust (`state.rs`)

- `keybinds: RwLock<Vec<KeyBinding>>`, `ptt_vk: AtomicU32` (default `0x14`)
- `previous_foreground: RwLock<Option<isize>>`
- Hotkeys and focus memory act only when the foreground window belongs to `RobloxPlayerBeta.exe` (`overlay/roblox.rs`, cached per process id so the hook stays fast)
