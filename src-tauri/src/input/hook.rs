use tauri::{AppHandle, Emitter};

#[cfg(target_os = "windows")]
use windows::Win32::Foundation::*;
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::*;

static mut GLOBAL_APP_HANDLE: Option<AppHandle> = None;
static mut PTT_PRESSED: bool = false;

#[cfg(target_os = "windows")]
unsafe extern "system" fn low_level_keyboard_proc(
    n_code: i32,
    w_param: WPARAM,
    l_param: LPARAM,
) -> LRESULT {
    if n_code >= 0 {
        let kbd = *(l_param.0 as *const KBDLLHOOKSTRUCT);
        let is_key_down = w_param.0 == WM_KEYDOWN as usize || w_param.0 == WM_SYSKEYDOWN as usize;
        let is_key_up = w_param.0 == WM_KEYUP as usize || w_param.0 == WM_SYSKEYUP as usize;

        // CapsLock (VK_CAPITAL = 0x14) or N (0x4E) as Push-To-Talk
        if kbd.vkCode == 0x14 || kbd.vkCode == 0x4E {
            if is_key_down && !PTT_PRESSED {
                PTT_PRESSED = true;
                if let Some(ref handle) = GLOBAL_APP_HANDLE {
                    let _ = handle.emit("radio-ptt-state", true);
                }
            } else if is_key_up && PTT_PRESSED {
                PTT_PRESSED = false;
                if let Some(ref handle) = GLOBAL_APP_HANDLE {
                    let _ = handle.emit("radio-ptt-state", false);
                }
            }
        }
    }

    CallNextHookEx(None, n_code, w_param, l_param)
}

pub fn start_global_input_hook(app_handle: AppHandle) {
    unsafe {
        GLOBAL_APP_HANDLE = Some(app_handle);
    }

    #[cfg(target_os = "windows")]
    std::thread::spawn(|| unsafe {
        let hook = SetWindowsHookExW(
            WH_KEYBOARD_LL,
            Some(low_level_keyboard_proc),
            HINSTANCE(std::ptr::null_mut()),
            0,
        );

        if let Ok(hook_handle) = hook {
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, HWND::default(), 0, 0).into() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            let _ = UnhookWindowsHookEx(hook_handle);
        }
    });
}
