//! The signed-in session: its token lives in Windows Credential Manager, not
//! in the webview's storage, and the sign-in page opens in the system browser
//! so the player's Discord and Roblox logins never pass through the overlay.

use reqwest::Url;

const TOKEN_PREFIX: &str = "nightos_st_";
const TOKEN_HEX_LEN: usize = 64;
const SIGN_IN_PATH_PREFIX: &str = "/api/auth/login/";
const SIGN_IN_PATH_SUFFIX: &str = "/page";

pub fn is_session_token(token: &str) -> bool {
    token
        .strip_prefix(TOKEN_PREFIX)
        .is_some_and(|hex| hex.len() == TOKEN_HEX_LEN && hex.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// Only the backend's own sign-in page may be opened, so a compromised page in
/// the overlay cannot launch arbitrary URLs or programs.
pub fn sign_in_url(raw: &str, backend: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|_| "invalid sign-in URL".to_string())?;
    let backend = Url::parse(backend).map_err(|_| "invalid backend URL".to_string())?;

    if url.origin() != backend.origin() {
        return Err("sign-in URL is not on the backend".to_string());
    }
    if url.query().is_some() || url.fragment().is_some() || !url.username().is_empty() {
        return Err("unexpected sign-in URL".to_string());
    }
    let login_id = url
        .path()
        .strip_prefix(SIGN_IN_PATH_PREFIX)
        .and_then(|rest| rest.strip_suffix(SIGN_IN_PATH_SUFFIX))
        .unwrap_or_default();
    if login_id.is_empty() || !login_id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
        return Err("unexpected sign-in URL".to_string());
    }
    Ok(url)
}

// Declared here instead of through `windows` crate features: enabling a
// feature rebuilds that crate, which needs more memory than small build
// machines have.
#[cfg(target_os = "windows")]
mod store {
    use std::ffi::c_void;

    const TARGET: &str = "NightOS:session";
    const USER: &str = "NightOS";
    const CRED_TYPE_GENERIC: u32 = 1;
    const CRED_PERSIST_LOCAL_MACHINE: u32 = 2;
    const ERROR_NOT_FOUND: i32 = 1168;
    const SW_SHOWNORMAL: i32 = 1;

    /// CREDENTIALW from wincred.h.
    #[repr(C)]
    struct Credential {
        flags: u32,
        kind: u32,
        target_name: *mut u16,
        comment: *mut u16,
        last_written: [u32; 2],
        blob_size: u32,
        blob: *mut u8,
        persist: u32,
        attribute_count: u32,
        attributes: *mut c_void,
        target_alias: *mut u16,
        user_name: *mut u16,
    }

    #[link(name = "advapi32")]
    extern "system" {
        fn CredWriteW(credential: *const Credential, flags: u32) -> i32;
        fn CredReadW(target: *const u16, kind: u32, flags: u32, credential: *mut *mut Credential) -> i32;
        fn CredDeleteW(target: *const u16, kind: u32, flags: u32) -> i32;
        fn CredFree(buffer: *const c_void);
    }

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: isize,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show: i32,
        ) -> isize;
    }

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(Some(0)).collect()
    }

    fn last_error() -> std::io::Error {
        std::io::Error::last_os_error()
    }

    pub fn get() -> Result<Option<String>, String> {
        let target = wide(TARGET);
        let mut credential: *mut Credential = std::ptr::null_mut();
        // SAFETY: CredReadW fills `credential` on success; it is freed below.
        if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut credential) } == 0 {
            let err = last_error();
            if err.raw_os_error() == Some(ERROR_NOT_FOUND) {
                return Ok(None);
            }
            return Err(format!("could not read the saved session: {err}"));
        }
        // SAFETY: the blob is blob_size bytes owned by `credential`.
        let token = unsafe {
            let blob = std::slice::from_raw_parts((*credential).blob, (*credential).blob_size as usize);
            let token = String::from_utf8(blob.to_vec()).ok();
            CredFree(credential as *const c_void);
            token
        };
        Ok(token)
    }

    pub fn set(token: &str) -> Result<(), String> {
        let mut target = wide(TARGET);
        let mut user = wide(USER);
        let mut blob = token.as_bytes().to_vec();
        let credential = Credential {
            flags: 0,
            kind: CRED_TYPE_GENERIC,
            target_name: target.as_mut_ptr(),
            comment: std::ptr::null_mut(),
            last_written: [0, 0],
            blob_size: blob.len() as u32,
            blob: blob.as_mut_ptr(),
            persist: CRED_PERSIST_LOCAL_MACHINE,
            attribute_count: 0,
            attributes: std::ptr::null_mut(),
            target_alias: std::ptr::null_mut(),
            user_name: user.as_mut_ptr(),
        };
        // SAFETY: every pointer in `credential` outlives the call.
        if unsafe { CredWriteW(&credential, 0) } == 0 {
            return Err(format!("could not save the session: {}", last_error()));
        }
        Ok(())
    }

    pub fn clear() -> Result<(), String> {
        let target = wide(TARGET);
        // SAFETY: plain call with a valid wide string.
        if unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) } == 0 {
            let err = last_error();
            if err.raw_os_error() != Some(ERROR_NOT_FOUND) {
                return Err(format!("could not remove the saved session: {err}"));
            }
        }
        Ok(())
    }

    pub fn open(url: &str) -> Result<(), String> {
        let operation = wide("open");
        let file = wide(url);
        // SAFETY: plain call with valid wide strings; null means "none".
        let result = unsafe {
            ShellExecuteW(0, operation.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL)
        };
        // ShellExecuteW reports success with a value greater than 32.
        if result > 32 {
            Ok(())
        } else {
            Err("could not open the browser".to_string())
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod store {
    pub fn get() -> Result<Option<String>, String> {
        Ok(None)
    }
    pub fn set(_token: &str) -> Result<(), String> {
        Err("session storage needs Windows".to_string())
    }
    pub fn clear() -> Result<(), String> {
        Ok(())
    }
    pub fn open(_url: &str) -> Result<(), String> {
        Err("opening the browser needs Windows".to_string())
    }
}

/// The stored token, if it has the session-token shape.
pub fn stored_session_token() -> Result<Option<String>, String> {
    Ok(store::get()?.filter(|token| is_session_token(token)))
}

#[tauri::command]
pub fn session_token_get() -> Result<Option<String>, String> {
    stored_session_token()
}

#[tauri::command]
pub fn session_token_set(token: String) -> Result<(), String> {
    if !is_session_token(&token) {
        return Err("not a session token".to_string());
    }
    store::set(&token)
}

/// Signing out also forgets the player identity Rust reports.
#[tauri::command]
pub fn session_token_clear(
    state: tauri::State<'_, std::sync::Arc<crate::state::AppState>>,
) -> Result<(), String> {
    {
        let mut session = state.session.write();
        session.roblox_id.clear();
        session.roblox_username.clear();
    }
    store::clear()
}

#[tauri::command]
pub fn open_sign_in_page(url: String) -> Result<(), String> {
    let url = sign_in_url(&url, &crate::server::resolve_backend_url())?;
    store::open(url.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    const BACKEND: &str = "https://nightui.awtadlabs.com/";

    #[test]
    fn session_token_shape_is_checked() {
        let token = format!("nightos_st_{}", "a1".repeat(32));
        assert!(is_session_token(&token));
        assert!(!is_session_token("nightos_dt_abc"));
        assert!(!is_session_token(&format!("nightos_st_{}", "zz".repeat(32))));
        assert!(!is_session_token(&format!("nightos_st_{}", "a1".repeat(31))));
    }

    #[test]
    fn only_the_backend_sign_in_page_opens() {
        assert!(sign_in_url("https://nightui.awtadlabs.com/api/auth/login/login_abc-1/page", BACKEND).is_ok());

        for bad in [
            "https://evil.example/api/auth/login/x/page",
            "http://nightui.awtadlabs.com/api/auth/login/x/page",
            "https://nightui.awtadlabs.com/api/auth/login/x/page?next=1",
            "https://nightui.awtadlabs.com/api/auth/login//page",
            "https://nightui.awtadlabs.com/api/auth/login/a/b/page",
            "https://nightui.awtadlabs.com/api/auth/me",
            "https://user@nightui.awtadlabs.com/api/auth/login/x/page",
            "file:///C:/Windows/System32/calc.exe",
        ] {
            assert!(sign_in_url(bad, BACKEND).is_err(), "{bad} should be refused");
        }
    }
}
