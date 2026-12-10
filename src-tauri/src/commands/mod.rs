use std::sync::Arc;
use tauri::{AppHandle, State, Emitter, Manager};
use crate::overlay::displays::{get_displays, DisplayConfig};
use crate::state::{AppState, GameSessionInfo, WidgetRect};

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

#[tauri::command]
pub fn set_game_mode(in_game: bool, app_handle: AppHandle, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    *state.is_in_game_mode.write() = in_game;
    if !in_game {
        if let Some(window) = app_handle.get_webview_window("main") {
            #[cfg(target_os = "windows")]
            {
                if let Ok(hwnd) = window.hwnd() {
                    unsafe {
                        use windows::Win32::UI::WindowsAndMessaging::{SetForegroundWindow, BringWindowToTop};
                        let h = windows::Win32::Foundation::HWND(hwnd.0 as _);
                        crate::overlay::clickthrough::set_click_through(hwnd.0 as isize, false);
                        let _ = BringWindowToTop(h);
                        let _ = SetForegroundWindow(h);
                    }
                }
            }
            let _ = window.set_focus();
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
    #[cfg(target_os = "windows")]
    {
        // Simple Windows machine GUID or hostname fallback
        std::env::var("COMPUTERNAME").unwrap_or_else(|_| "NIGHTOS-WIN-HWID".to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        "NIGHTOS-DEV-HWID".to_string()
    }
}

#[tauri::command]
pub fn take_camera_photo() -> Result<String, String> {
    crate::camera::capture_screen_base64()
}

#[tauri::command]
pub fn focus_window(app_handle: AppHandle) {
    if let Some(window) = app_handle.get_webview_window("main") {
        #[cfg(target_os = "windows")]
        {
            if let Ok(hwnd) = window.hwnd() {
                unsafe {
                    use windows::Win32::UI::WindowsAndMessaging::{SetForegroundWindow, BringWindowToTop};
                    let h = windows::Win32::Foundation::HWND(hwnd.0 as _);
                    crate::overlay::clickthrough::set_click_through(hwnd.0 as isize, false);
                    let _ = BringWindowToTop(h);
                    let _ = SetForegroundWindow(h);
                }
            }
        }
        let _ = window.set_focus();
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


