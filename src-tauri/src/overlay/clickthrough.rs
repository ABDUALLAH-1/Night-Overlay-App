use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use crate::state::AppState;

#[cfg(target_os = "windows")]
use windows::Win32::Foundation::*;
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

pub fn start_hit_test_engine(app_handle: AppHandle, state: Arc<AppState>) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_millis(30));

            let is_in_game = *state.is_in_game_mode.read();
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

                    let mut win_rect = RECT::default();
                    if GetWindowRect(HWND(hwnd as _), &mut win_rect).is_err() {
                        continue;
                    }

                    let local_x = (point.x - win_rect.left) as f64;
                    let local_y = (point.y - win_rect.top) as f64;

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
