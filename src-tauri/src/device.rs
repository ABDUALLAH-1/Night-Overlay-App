//! Stable, privacy-preserving device identity for the local shell.
//!
//! The backend binds a device token to this value, so it must survive app
//! restarts and must not expose the raw Windows MachineGuid.

use std::sync::OnceLock;

static DEVICE_HWID: OnceLock<String> = OnceLock::new();

pub fn hwid() -> &'static str {
    DEVICE_HWID.get_or_init(build_hwid).as_str()
}

fn build_hwid() -> String {
    #[cfg(target_os = "windows")]
    {
        use std::hash::{Hash, Hasher};

        let machine = machine_guid().unwrap_or_else(|| {
            std::env::var("COMPUTERNAME").unwrap_or_else(|_| "NIGHTOS-UNKNOWN".to_string())
        });
        let user = std::env::var("USERNAME").unwrap_or_default();

        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        machine.hash(&mut hasher);
        user.hash(&mut hasher);
        "nightos_win_".to_string() + &format!("{:016x}", hasher.finish())
    }

    #[cfg(not(target_os = "windows"))]
    {
        "nightos_dev".to_string()
    }
}

#[cfg(target_os = "windows")]
fn machine_guid() -> Option<String> {
    use windows::core::w;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};

    let mut buffer = [0u16; 128];
    let mut size = (buffer.len() * std::mem::size_of::<u16>()) as u32;

    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            w!("SOFTWARE\\Microsoft\\Cryptography"),
            w!("MachineGuid"),
            RRF_RT_REG_SZ,
            None,
            Some(buffer.as_mut_ptr() as *mut _),
            Some(&mut size),
        )
    };

    if status.0 != 0 || size < 2 {
        return None;
    }

    let units = ((size as usize) / std::mem::size_of::<u16>()).saturating_sub(1);
    let value = String::from_utf16_lossy(&buffer[..units]);
    let trimmed = value.trim().to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}
