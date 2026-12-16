use crate::overlay::displays::{fit_main_window, get_displays};
use crate::state::AppState;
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
use windows::Win32::UI::WindowsAndMessaging::*;

#[cfg(target_os = "windows")]
pub fn apply_overlay_styles(hwnd_raw: isize) {
    unsafe {
        let hwnd = HWND(hwnd_raw as _);
        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        // Do NOT use WS_EX_NOACTIVATE because it strips window focus and prevents keyboard/mouse interaction!
        let new_ex_style = (ex_style | WS_EX_LAYERED.0 | WS_EX_TOPMOST.0) & !WS_EX_NOACTIVATE.0;
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_ex_style as isize);
    }
}

#[cfg(target_os = "windows")]
pub fn set_click_through(hwnd_raw: isize, ignore_mouse: bool) {
    unsafe {
        let hwnd = HWND(hwnd_raw as _);
        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let target = if ignore_mouse {
            ex_style | WS_EX_TRANSPARENT.0
        } else {
            ex_style & !WS_EX_TRANSPARENT.0
        };
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, target as isize);
    }
}

#[cfg(not(target_os = "windows"))]
pub fn apply_overlay_styles(_hwnd_raw: isize) {}

#[cfg(not(target_os = "windows"))]
pub fn set_click_through(_hwnd_raw: isize, _ignore_mouse: bool) {}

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

            let is_in_game = *state.is_in_game_mode.read();

            // No widgets and already click-through: nothing can change.
            if is_in_game
                && *state.is_ignoring_mouse.read()
                && state.active_rects.read().is_empty()
            {
                continue;
            }

            let window = match app_handle.get_webview_window("main") {
                Some(w) => w,
                None => continue,
            };

            #[cfg(target_os = "windows")]
            {
                let hwnd = match window.hwnd() {
                    Ok(h) => h.0 as isize,
                    Err(_) => continue,
                };

                if !is_in_game {
                    let mut ignoring = state.is_ignoring_mouse.write();
                    if *ignoring {
                        set_click_through(hwnd, false);
                        *ignoring = false;
                    }
                    continue;
                }

                unsafe {
                    let mut point = POINT::default();
                    if GetCursorPos(&mut point).is_err() {
                        continue;
                    }

                    // Widget rects come from `getBoundingClientRect()`, i.e. CSS
                    // pixels. Convert the screen cursor into the window's client
                    // space and divide by the DPI scale so hit-testing stays
                    // correct at 125%/150%/200% scaling.
                    let mut client_origin = POINT::default();
                    if !ClientToScreen(HWND(hwnd as _), &mut client_origin).as_bool() {
                        continue;
                    }

                    let dpi = GetDpiForWindow(HWND(hwnd as _));
                    let scale = if dpi == 0 { 1.0 } else { dpi as f64 / 96.0 };

                    let local_x = (point.x - client_origin.x) as f64 / scale;
                    let local_y = (point.y - client_origin.y) as f64 / scale;

                    let rects = state.active_rects.read();
                    let mut is_over_widget = false;

                    for rect in rects.values() {
                        if local_x >= rect.x
                            && local_x <= (rect.x + rect.width)
                            && local_y >= rect.y
                            && local_y <= (rect.y + rect.height)
                        {
                            is_over_widget = true;
                            break;
                        }
                    }

                    let mut ignoring = state.is_ignoring_mouse.write();
                    if is_over_widget && *ignoring {
                        set_click_through(hwnd, false);
                        *ignoring = false;
                    } else if !is_over_widget && !*ignoring {
                        set_click_through(hwnd, true);
                        *ignoring = true;
                    }
                }
            }
        }
    });
}
