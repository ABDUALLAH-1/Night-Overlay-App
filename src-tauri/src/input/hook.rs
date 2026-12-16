use crate::state::AppState;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use tauri::{AppHandle, Emitter};

#[cfg(target_os = "windows")]
use windows::Win32::Foundation::*;
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::*;

struct HookContext {
    app_handle: AppHandle,
    state: Arc<AppState>,
}

static HOOK_CONTEXT: OnceLock<HookContext> = OnceLock::new();

/// One bit per virtual-key code. Windows repeats key-down while a key is
/// held, so a key only counts as newly pressed when its bit was clear.
static PRESSED_KEYS: [AtomicU64; 4] = [
    AtomicU64::new(0),
    AtomicU64::new(0),
    AtomicU64::new(0),
    AtomicU64::new(0),
];

/// Marks `vk` pressed or released and returns its previous state.
fn swap_pressed(vk: u32, pressed: bool) -> bool {
    let word = &PRESSED_KEYS[(vk as usize >> 6) & 3];
    let bit = 1u64 << (vk & 63);
    let previous = if pressed {
        word.fetch_or(bit, Ordering::Relaxed)
    } else {
        word.fetch_and(!bit, Ordering::Relaxed)
    };
    previous & bit != 0
}

/// Runs inside the low-level hook, so it must stay fast and never block:
/// contended locks are skipped instead of waited on.
#[cfg(target_os = "windows")]
fn on_key_down(context: &HookContext, vk: u32) {
    let state = &context.state;

    if vk == state.ptt_vk.load(Ordering::Relaxed) {
        let _ = context.app_handle.emit("radio-ptt-state", true);
    }

    // Only while the game itself is in front: the overlay handles its own
    // keys when focused, and other apps (browser, chat) must keep theirs.
    let foreground = unsafe { GetForegroundWindow() };
    if !crate::overlay::roblox::is_roblox_window(foreground.0 as isize) {
        return;
    }

    let target_active = state
        .session
        .try_read()
        .map(|session| session.is_target_active)
        .unwrap_or(false);
    if !target_active {
        return;
    }

    let system = state.keybinds.try_read().and_then(|bindings| {
        bindings
            .iter()
            .find(|binding| binding.vk == vk)
            .map(|binding| binding.system.clone())
    });
    if let Some(system) = system {
        let _ = context.app_handle.emit("hotkey-toggle", system);
    }
}

#[cfg(target_os = "windows")]
fn on_key_up(context: &HookContext, vk: u32) {
    if vk == context.state.ptt_vk.load(Ordering::Relaxed) {
        let _ = context.app_handle.emit("radio-ptt-state", false);
    }
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn low_level_keyboard_proc(
    n_code: i32,
    w_param: WPARAM,
    l_param: LPARAM,
) -> LRESULT {
    if n_code >= 0 {
        if let Some(context) = HOOK_CONTEXT.get() {
            let kbd = *(l_param.0 as *const KBDLLHOOKSTRUCT);
            let message = w_param.0 as u32;
            let is_key_down = message == WM_KEYDOWN || message == WM_SYSKEYDOWN;
            let is_key_up = message == WM_KEYUP || message == WM_SYSKEYUP;

            if is_key_down && !swap_pressed(kbd.vkCode, true) {
                on_key_down(context, kbd.vkCode);
            } else if is_key_up && swap_pressed(kbd.vkCode, false) {
                on_key_up(context, kbd.vkCode);
            }
        }
    }

    CallNextHookEx(None, n_code, w_param, l_param)
}

pub fn start_global_input_hook(app_handle: AppHandle, state: Arc<AppState>) {
    if HOOK_CONTEXT
        .set(HookContext { app_handle, state })
        .is_err()
    {
        return;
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
