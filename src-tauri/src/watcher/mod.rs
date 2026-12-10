use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use regex::Regex;
use tauri::{AppHandle, Emitter};
use crate::state::AppState;

fn get_roblox_logs_dir() -> Option<PathBuf> {
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let dir = PathBuf::from(local_app_data).join("Roblox").join("logs");
        if dir.exists() {
            return Some(dir);
        }
    }
    None
}

fn get_latest_log_file(dir: &PathBuf) -> Option<PathBuf> {
    let entries = std::fs::read_dir(dir).ok()?;
    let mut files: Vec<(PathBuf, std::time::SystemTime)> = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) == Some("log") {
            if let Ok(meta) = entry.metadata() {
                if let Ok(modified) = meta.modified() {
                    files.push((path, modified));
                }
            }
        }
    }

    files.sort_by(|a, b| b.1.cmp(&a.1));
    files.first().map(|f| f.0.clone())
}

pub fn start_log_watcher(app_handle: AppHandle, state: Arc<AppState>) {
    std::thread::spawn(move || {
        let logs_dir = match get_roblox_logs_dir() {
            Some(d) => d,
            None => {
                println!("[RobloxWatcher] Roblox logs directory not found.");
                return;
            }
        };

        let place_regex = Regex::new(r"placeid[:\s]+(\d+)").unwrap();
        let mut current_log_path: Option<PathBuf> = None;
        let mut reader: Option<BufReader<File>> = None;

        loop {
            std::thread::sleep(Duration::from_millis(500));

            let latest = get_latest_log_file(&logs_dir);
            if latest != current_log_path {
                current_log_path = latest.clone();
                if let Some(ref path) = latest {
                    if let Ok(f) = File::open(path) {
                        // Read from beginning so that if Roblox is already running, placeid is detected immediately
                        reader = Some(BufReader::new(f));
                    }
                }
            }

            if let Some(ref mut r) = reader {
                let mut line = String::new();
                while let Ok(bytes) = r.read_line(&mut line) {
                    if bytes == 0 {
                        break;
                    }

                    let lower = line.to_lowercase();
                    if let Some(caps) = place_regex.captures(&lower) {
                        let place_id = caps.get(1).map(|m| m.as_str().to_string());
                        let mut session = state.session.write();
                        session.place_id = place_id.clone();
                        session.is_in_game = true;
                        session.game_active = true;
                        session.is_target_active = true;

                        let payload = session.clone();
                        let _ = app_handle.emit("game-session-update", payload);
                    }

                    line.clear();
                }
            }
        }
    });
}
