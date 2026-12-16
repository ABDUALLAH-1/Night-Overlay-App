use crate::state::AppState;
use regex::Regex;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

fn get_roblox_logs_dir() -> Option<PathBuf> {
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let dir = PathBuf::from(local_app_data).join("Roblox").join("logs");
        if dir.exists() {
            return Some(dir);
        }
    }
    None
}

/// Night Town RP experience IDs. Anything else must not enable the overlay.
const TARGET_PLACE_IDS: [&str; 2] = ["2534724415", "3295831924"];

fn is_target_place(place_id: &str) -> bool {
    TARGET_PLACE_IDS.contains(&place_id)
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

    files
        .into_iter()
        .max_by_key(|(_, modified)| *modified)
        .map(|(path, _)| path)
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
                reader = latest
                    .as_ref()
                    .and_then(|path| File::open(path).ok())
                    .map(BufReader::new);

                // A new Roblox process started: the previous session is stale.
                let mut session = state.session.write();
                let changed = session.is_in_game
                    || session.game_active
                    || session.is_target_active
                    || session.place_id.is_some();
                session.place_id = None;
                session.is_in_game = false;
                session.game_active = false;
                session.is_target_active = false;
                if changed {
                    let payload = session.clone();
                    drop(session);
                    let _ = app_handle.emit("game-session-update", payload);
                }
            }

            let Some(active_reader) = reader.as_mut() else {
                continue;
            };

            let mut line = String::new();
            loop {
                line.clear();
                match active_reader.read_line(&mut line) {
                    Ok(0) => break,
                    Ok(_) => {}
                    Err(_) => break,
                }

                let lower = line.to_lowercase();

                if let Some(caps) = place_regex.captures(&lower) {
                    let place_id = caps.get(1).map(|m| m.as_str().to_string());
                    let is_target = place_id.as_deref().map(is_target_place).unwrap_or(false);

                    let mut session = state.session.write();
                    let changed = session.place_id != place_id
                        || session.is_in_game != is_target
                        || session.game_active != is_target
                        || session.is_target_active != is_target;

                    session.place_id = place_id;
                    session.is_in_game = is_target;
                    session.game_active = is_target;
                    session.is_target_active = is_target;

                    if changed {
                        let payload = session.clone();
                        drop(session);
                        let _ = app_handle.emit("game-session-update", payload);
                    }
                    continue;
                }

                let left_game = lower.contains("disconnected")
                    || lower.contains("lost connection")
                    || lower.contains("leaving game")
                    || lower.contains("left game");

                if left_game {
                    let mut session = state.session.write();
                    if session.is_in_game || session.place_id.is_some() || session.game_active {
                        session.place_id = None;
                        session.is_in_game = false;
                        session.game_active = false;
                        session.is_target_active = false;
                        let payload = session.clone();
                        drop(session);
                        let _ = app_handle.emit("game-session-update", payload);
                    }
                }
            }
        }
    });
}
