//! Identifies the Roblox game window, so global hotkeys and focus restore act
//! only on the game and never on whatever other app the player has in front.

#[cfg(target_os = "windows")]
use std::sync::atomic::{AtomicU64, Ordering};

#[cfg(target_os = "windows")]
const ROBLOX_PLAYER_EXE: &str = "RobloxPlayerBeta.exe";

/// Last process checked, packed as `pid << 1 | is_roblox`. The low-level
/// keyboard hook calls this on every bound key press, so repeated presses in
/// the same window must not reopen the process.
#[cfg(target_os = "windows")]
static LAST_PROCESS: AtomicU64 = AtomicU64::new(0);

#[cfg(target_os = "windows")]
pub fn is_roblox_window(hwnd_raw: isize) -> bool {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;

    if hwnd_raw == 0 {
        return false;
    }

    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(HWND(hwnd_raw as _), Some(&mut pid)) };
    if pid == 0 {
        return false;
    }

    let cached = LAST_PROCESS.load(Ordering::Relaxed);
    if cached >> 1 == u64::from(pid) {
        return cached & 1 == 1;
    }

    let is_roblox = process_file_name(pid)
        .is_some_and(|name| name.eq_ignore_ascii_case(ROBLOX_PLAYER_EXE));
    LAST_PROCESS.store(u64::from(pid) << 1 | u64::from(is_roblox), Ordering::Relaxed);
    is_roblox
}

#[cfg(not(target_os = "windows"))]
pub fn is_roblox_window(_hwnd_raw: isize) -> bool {
    false
}

#[cfg(target_os = "windows")]
fn process_file_name(pid: u32) -> Option<String> {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };

    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buffer = [0u16; 1024];
        let mut len = buffer.len() as u32;
        let result = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            PWSTR(buffer.as_mut_ptr()),
            &mut len,
        );
        let _ = CloseHandle(handle);
        result.ok()?;

        let path = String::from_utf16_lossy(&buffer[..len as usize]);
        path.rsplit(['\\', '/']).next().map(str::to_owned)
    }
}
