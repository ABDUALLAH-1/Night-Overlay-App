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

/// Passive (`false`) or interactive (`true`); see `overlay::clickthrough`.
/// The front end asks for interactive only while the player uses a menu.
#[tauri::command]
pub fn set_overlay_mode(
    interactive: bool,
    app_handle: AppHandle,
    state: State<'_, Arc<AppState>>,
) {
    crate::overlay::clickthrough::set_mode(&app_handle, &state, interactive);
}

#[tauri::command]
pub fn get_display_config(app_handle: AppHandle) -> DisplayConfig {
    get_displays(&app_handle)
}

#[tauri::command]
pub fn get_game_session(state: State<'_, Arc<AppState>>) -> GameSessionInfo {
    state.session.read().clone()
}

/// Sets the player identity from the signed-in account, checked with the
/// backend (`identity`). The arguments are what the UI believes; a different
/// Roblox id is refused and the identity stays as it was.
#[tauri::command]
pub async fn set_player_identity(
    roblox_username: Option<String>,
    roblox_id: Option<String>,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let _ = roblox_username;
    let verified =
        crate::identity::fetch_signed_in(&crate::server::resolve_backend_url()).await?;
    crate::identity::check_claim(roblox_id.as_deref(), &verified)?;

    let mut session = state.session.write();
    session.roblox_id = verified.roblox_id;
    session.roblox_username = verified.roblox_username;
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
    wake_overlay(&app_handle, &state);
}

/// Wakes the overlay without a detected game (tray "Force Overlay"). The
/// front end then opens its menu and asks for interactive mode itself.
pub fn wake_overlay(app_handle: &AppHandle, state: &AppState) {
    {
        let mut session = state.session.write();
        session.is_target_active = true;
        session.is_in_game = true;
    }
    let session = state.session.read().clone();
    let _ = app_handle.emit("game-session-update", session);
    let _ = app_handle.emit("night:force-overlay", ());
    if let Some(window) = app_handle.get_webview_window("main") {
        let _ = window.show();
    }
}

/// A second launch of the app lands here: bring the existing overlay back on
/// screen. Focus is only taken if the player was already using the overlay,
/// so a passive overlay never steals the keyboard from the game.
pub fn show_running_overlay(app_handle: &AppHandle) {
    let Some(window) = app_handle.get_webview_window("main") else {
        return;
    };
    let _ = window.unminimize();
    let _ = window.show();
    let interactive = app_handle
        .try_state::<Arc<AppState>>()
        .is_some_and(|state| state.interactive.load(Ordering::SeqCst));
    if interactive {
        let _ = window.set_focus();
    }
}
