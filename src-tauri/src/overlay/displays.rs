use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewWindow};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RectBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayInfo {
    pub id: i64,
    pub name: String,
    pub bounds: RectBounds,
    pub scale_factor: f64,
    pub is_primary: bool,
    pub is_selected: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayConfig {
    pub current_display_id: String,
    pub active_display_id: i64,
    pub displays: Vec<DisplayInfo>,
}

pub fn get_displays(app_handle: &AppHandle) -> DisplayConfig {
    let mut displays = Vec::new();
    let mut active_id = 0;

    // Windows does not list the primary monitor first, so match it by bounds
    // (the same monitor the overlay window is fitted to).
    let primary = app_handle.primary_monitor().ok().flatten();

    if let Ok(monitors) = app_handle.available_monitors() {
        for (i, m) in monitors.iter().enumerate() {
            let id = i as i64;
            let is_primary = match &primary {
                Some(p) => p.position() == m.position() && p.size() == m.size(),
                None => i == 0,
            };
            if is_primary {
                active_id = id;
            }

            let pos = m.position();
            let size = m.size();
            let scale = m.scale_factor();

            displays.push(DisplayInfo {
                id,
                name: m
                    .name()
                    .map(String::from)
                    .unwrap_or_else(|| format!("Display {}", i + 1)),
                bounds: RectBounds {
                    x: pos.x,
                    y: pos.y,
                    width: size.width,
                    height: size.height,
                },
                scale_factor: scale,
                is_primary,
                is_selected: is_primary,
            });
        }
    }

    DisplayConfig {
        current_display_id: "auto".to_string(),
        active_display_id: active_id,
        displays,
    }
}

/// Covers the primary monitor's full bounds. A maximized window stops at the
/// taskbar, so position and size are set explicitly, and again whenever the
/// monitor layout changes.
pub fn fit_to_primary_monitor(window: &WebviewWindow) {
    if let Ok(Some(monitor)) = window.primary_monitor() {
        let _ = window.set_position(*monitor.position());
        let _ = window.set_size(*monitor.size());
    }
}

pub fn fit_main_window(app_handle: &AppHandle) {
    if let Some(window) = app_handle.get_webview_window("main") {
        fit_to_primary_monitor(&window);
    }
}
