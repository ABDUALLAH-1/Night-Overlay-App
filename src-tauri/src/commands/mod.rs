use crate::overlay::displays::{get_displays, DisplayConfig};
use crate::state::{AppState, GameSessionInfo, KeyBinding, WidgetRect};
use serde::Serialize;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostics {
    pub version: String,
    pub log_dir: String,
    pub displays: DisplayConfig,
}

#[tauri::command]
pub fn set_widget_rects(
    source: String,
    rects: Vec<WidgetRect>,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let mut map = state.active_rects.write();
    // Clear previous rects from this source
    map.retain(|k, _| !k.starts_with(&format!("{}:", source)));
    for r in rects {
        map.insert(format!("{}:{}", source, r.id), r);
    }
    Ok(())
}

/// Toggles the native hit-test engine. This must never touch keyboard/mouse
/// focus: leaving game mode should not steal focus from the game or the
/// desktop, which was the old behaviour.
#[tauri::command]
pub fn set_game_mode(
    in_game: bool,
    app_handle: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    *state.is_in_game_mode.write() = in_game;

    if !in_game {
        *state.is_ignoring_mouse.write() = false;
        if let Some(window) = app_handle.get_webview_window("main") {
            #[cfg(target_os = "windows")]
            if let Ok(hwnd) = window.hwnd() {
                crate::overlay::clickthrough::set_click_through(hwnd.0 as isize, false);
            }
            #[cfg(not(target_os = "windows"))]
            {
                let _ = window.set_ignore_cursor_events(false);
            }
        }
    }

    Ok(())
}

/// Immediate native click-through toggle, independent of game mode.
/// `set_game_mode` controls the cursor hit-test loop; this command is the
/// low-level primitive used by the renderer's pointer handlers.
#[tauri::command]
pub fn set_ignore_mouse_events(
    ignore: bool,
    app_handle: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    *state.is_ignoring_mouse.write() = ignore;

    if let Some(window) = app_handle.get_webview_window("main") {
        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = window.hwnd() {
            crate::overlay::clickthrough::set_click_through(hwnd.0 as isize, ignore);
        }
        #[cfg(not(target_os = "windows"))]
        {
            window
                .set_ignore_cursor_events(ignore)
                .map_err(|err| err.to_string())?;
        }
    }

    Ok(())
}

#[tauri::command]
pub fn get_display_config(app_handle: AppHandle) -> DisplayConfig {
    get_displays(&app_handle)
}

#[tauri::command]
pub fn get_game_session(state: State<'_, Arc<AppState>>) -> GameSessionInfo {
    state.session.read().clone()
}

#[tauri::command]
pub fn set_player_identity(
    roblox_username: Option<String>,
    roblox_id: Option<String>,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let mut session = state.session.write();
    if let Some(u) = roblox_username {
        session.roblox_username = u;
    }
    if let Some(id) = roblox_id {
        session.roblox_id = id;
    }
    Ok(())
}

#[tauri::command]
pub fn get_device_hwid() -> String {
    crate::device::hwid().to_string()
}

#[tauri::command]
pub fn take_camera_photo() -> Result<String, String> {
    crate::camera::capture_screen_base64()
}

#[tauri::command]
pub fn set_keybinds(
    bindings: Vec<KeyBinding>,
    ptt_vk: u32,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let valid_vk = |vk: u32| (1..=0xFE).contains(&vk);
    if !valid_vk(ptt_vk) {
        return Err(format!("Invalid push-to-talk key code: {ptt_vk}"));
    }
    if let Some(binding) = bindings.iter().find(|binding| !valid_vk(binding.vk)) {
        return Err(format!(
            "Invalid key code {} for {}",
            binding.vk, binding.system
        ));
    }

    *state.keybinds.write() = bindings;
    state.ptt_vk.store(ptt_vk, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub fn focus_window(app_handle: AppHandle, state: State<'_, Arc<AppState>>) {
    if let Some(window) = app_handle.get_webview_window("main") {
        #[cfg(target_os = "windows")]
        {
            if let Ok(hwnd) = window.hwnd() {
                unsafe {
                    use windows::Win32::UI::WindowsAndMessaging::{
                        BringWindowToTop, GetForegroundWindow, SetForegroundWindow,
                    };
                    let h = windows::Win32::Foundation::HWND(hwnd.0 as _);
                    // Remember the game only: restoring any other app (or
                    // one saved long ago) would pull it over the game.
                    let previous = GetForegroundWindow();
                    if previous != h {
                        let raw = previous.0 as isize;
                        *state.previous_foreground.write() =
                            crate::overlay::roblox::is_roblox_window(raw).then_some(raw);
                    }
                    crate::overlay::clickthrough::set_click_through(hwnd.0 as isize, false);
                    let _ = BringWindowToTop(h);
                    let _ = SetForegroundWindow(h);
                }
            }
        }
        let _ = window.set_focus();
    }
}

/// Hands focus back to the window that was in front before `focus_window`
/// (normally the game), so the next key press reaches it without a click.
#[tauri::command]
pub fn restore_previous_focus(state: State<'_, Arc<AppState>>) {
    let previous = state.previous_foreground.write().take();

    #[cfg(target_os = "windows")]
    if let Some(raw) = previous {
        unsafe {
            use windows::Win32::UI::WindowsAndMessaging::{IsWindow, SetForegroundWindow};
            let h = windows::Win32::Foundation::HWND(raw as _);
            if IsWindow(h).as_bool() {
                let _ = SetForegroundWindow(h);
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    let _ = previous;
}

#[tauri::command]
pub fn get_diagnostics(app_handle: AppHandle) -> Diagnostics {
    let log_dir = app_handle
        .path()
        .app_log_dir()
        .map(|dir| dir.to_string_lossy().into_owned())
        .unwrap_or_default();

    Diagnostics {
        version: app_handle.package_info().version.to_string(),
        log_dir,
        displays: get_displays(&app_handle),
    }
}

#[tauri::command]
pub fn exit_app(app_handle: AppHandle) {
    app_handle.exit(0);
}

#[tauri::command]
pub fn force_overlay(state: State<'_, Arc<AppState>>, app_handle: AppHandle) {
    {
        let mut session = state.session.write();
        session.is_target_active = true;
        session.is_in_game = true;
    }
    let session = state.session.read().clone();
    let _ = app_handle.emit("game-session-update", session);
    let _ = app_handle.emit("night:force-overlay", ());
}
