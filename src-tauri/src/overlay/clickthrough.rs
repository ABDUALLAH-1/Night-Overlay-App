//! Sole owner of the overlay window's click and focus flags.
//!
//! - Passive (the default): `WS_EX_TRANSPARENT | WS_EX_NOACTIVATE`, so every
//!   click and key press stays with the game. The HUD is display-only.
//! - Interactive (the player asked for it): both flags removed and the overlay
//!   takes focus; leaving it hands focus back to the game.
//! - In passive mode a widget region (phone, radio) takes clicks only while the
//!   hold key is down, never from hover alone: Roblox parks its hidden cursor
//!   at the screen centre in first person and shift-lock, so hover would flip
//!   the window mid-game. `WS_EX_NOACTIVATE` stays on, so the keyboard stays
//!   with the game.

use crate::overlay::displays::{fit_main_window, get_displays};
use crate::state::AppState;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

#[cfg(target_os = "windows")]
use windows::Win32::Foundation::*;
#[cfg(target_os = "windows")]
use windows::Win32::Graphics::Gdi::ClientToScreen;
#[cfg(target_os = "windows")]
use windows::Win32::UI::HiDpi::GetDpiForWindow;
#[cfg(target_os = "windows")]
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_MENU};
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::*;

#[cfg(target_os = "windows")]
const PASSIVE_FLAGS: u32 = WS_EX_TRANSPARENT.0 | WS_EX_NOACTIVATE.0;

#[cfg(target_os = "windows")]
fn update_ex_style(hwnd_raw: isize, set: u32, clear: u32) {
    unsafe {
        let hwnd = HWND(hwnd_raw as _);
        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let target = (ex_style | set) & !clear;
        if target != ex_style {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, target as isize);
        }
    }
}

/// Called once on the new window: it starts passive.
#[cfg(target_os = "windows")]
pub fn apply_overlay_styles(hwnd_raw: isize) {
    update_ex_style(
        hwnd_raw,
        WS_EX_LAYERED.0 | WS_EX_TOPMOST.0 | PASSIVE_FLAGS,
        0,
    );
}

#[cfg(not(target_os = "windows"))]
pub fn apply_overlay_styles(_hwnd_raw: isize) {}

/// Switches between passive and interactive. Entering interactive remembers
/// the game window and takes focus; leaving gives focus back to the game.
pub fn set_mode(app_handle: &AppHandle, state: &AppState, interactive: bool) {
    let Some(window) = app_handle.get_webview_window("main") else {
        return;
    };

    // Held across the flag change so the hit-test loop never writes the
    // passive region flag over an interactive window.
    let _guard = state.window_flags.lock();
    let was_interactive = state.interactive.swap(interactive, Ordering::SeqCst);
    state.region_clickable.store(false, Ordering::SeqCst);

    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = window.hwnd() {
        let raw = hwnd.0 as isize;
        if interactive {
            enter_interactive(raw, state, was_interactive);
        } else {
            enter_passive(raw, state, was_interactive);
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = was_interactive;
        let _ = window.set_ignore_cursor_events(!interactive);
        if interactive {
            let _ = window.set_focus();
        }
    }
}

#[cfg(target_os = "windows")]
fn enter_interactive(hwnd_raw: isize, state: &AppState, was_interactive: bool) {
    unsafe {
        let hwnd = HWND(hwnd_raw as _);
        if !was_interactive {
            // Remember the game only: restoring any other app (or one saved
            // long ago) would pull it over the game.
            let previous = GetForegroundWindow();
            if previous != hwnd {
                let raw = previous.0 as isize;
                *state.previous_foreground.write() =
                    crate::overlay::roblox::is_roblox_window(raw).then_some(raw);
            }
        }
        update_ex_style(hwnd_raw, 0, PASSIVE_FLAGS);
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
    }
}

#[cfg(target_os = "windows")]
fn enter_passive(hwnd_raw: isize, state: &AppState, was_interactive: bool) {
    update_ex_style(hwnd_raw, PASSIVE_FLAGS, 0);
    if !was_interactive {
        return;
    }
    if let Some(raw) = state.previous_foreground.write().take() {
        unsafe {
            let previous = HWND(raw as _);
            if IsWindow(previous).as_bool() {
                let _ = SetForegroundWindow(previous);
            }
        }
    }
}

const HIT_TEST_INTERVAL: Duration = Duration::from_millis(16);
const DISPLAY_CHECK_INTERVAL: Duration = Duration::from_secs(2);

/// Also watches the monitor layout, so no extra thread is needed for
/// `displays-changed`.
pub fn start_hit_test_engine(app_handle: AppHandle, state: Arc<AppState>) {
    std::thread::spawn(move || {
        let mut displays = get_displays(&app_handle);
        let mut last_display_check = Instant::now();

        loop {
            std::thread::sleep(HIT_TEST_INTERVAL);

            if last_display_check.elapsed() >= DISPLAY_CHECK_INTERVAL {
                last_display_check = Instant::now();
                let current = get_displays(&app_handle);
                if current != displays {
                    fit_main_window(&app_handle);
                    let _ = app_handle.emit("displays-changed", &current);
                    displays = current;
                }
            }

            #[cfg(target_os = "windows")]
            update_widget_regions(&app_handle, &state);
        }
    });
}

#[cfg(target_os = "windows")]
fn update_widget_regions(app_handle: &AppHandle, state: &AppState) {
    if state.interactive.load(Ordering::SeqCst) {
        return;
    }
    let clickable = state.region_clickable.load(Ordering::SeqCst);
    if !clickable && state.active_rects.read().is_empty() {
        return;
    }

    let Some(window) = app_handle.get_webview_window("main") else {
        return;
    };
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let hwnd_raw = hwnd.0 as isize;

    let over_widget = hold_key_down() && cursor_over_widget(hwnd_raw, state);
    if over_widget == clickable {
        return;
    }

    let _guard = state.window_flags.lock();
    if state.interactive.load(Ordering::SeqCst) {
        return;
    }
    if over_widget {
        update_ex_style(hwnd_raw, 0, WS_EX_TRANSPARENT.0);
    } else {
        update_ex_style(hwnd_raw, WS_EX_TRANSPARENT.0, 0);
    }
    state.region_clickable.store(over_widget, Ordering::SeqCst);
}

/// Alt: Roblox does not bind it, and holding it is a deliberate act.
#[cfg(target_os = "windows")]
fn hold_key_down() -> bool {
    unsafe { GetAsyncKeyState(i32::from(VK_MENU.0)) < 0 }
}

#[cfg(target_os = "windows")]
fn cursor_over_widget(hwnd_raw: isize, state: &AppState) -> bool {
    unsafe {
        let hwnd = HWND(hwnd_raw as _);
        let mut point = POINT::default();
        if GetCursorPos(&mut point).is_err() {
            return false;
        }

        // Widget rects come from `getBoundingClientRect()`, i.e. CSS pixels.
        // Convert the screen cursor into the window's client space and divide
        // by the DPI scale so hit-testing stays correct at 125%/150%/200%.
        let mut client_origin = POINT::default();
        if !ClientToScreen(hwnd, &mut client_origin).as_bool() {
            return false;
        }
        let dpi = GetDpiForWindow(hwnd);
        let scale = if dpi == 0 { 1.0 } else { dpi as f64 / 96.0 };
        let x = (point.x - client_origin.x) as f64 / scale;
        let y = (point.y - client_origin.y) as f64 / scale;

        state.active_rects.read().values().any(|rect| {
            x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height
        })
    }
}
