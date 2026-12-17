use crate::state::AppState;
use regex::Regex;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Emitter};

fn roblox_logs_dir() -> Option<PathBuf> {
    std::env::var("LOCALAPPDATA")
        .ok()
        .map(|local_app_data| PathBuf::from(local_app_data).join("Roblox").join("logs"))
}

/// How often to look again for a logs folder that does not exist yet (Roblox
/// installed or first run after the overlay started).
const LOGS_DIR_RETRY: Duration = Duration::from_secs(5);

/// Night Town RP experience IDs. Anything else must not enable the overlay.
const TARGET_PLACE_IDS: [&str; 2] = ["2534724415", "3295831924"];

fn is_target_place(place_id: &str) -> bool {
    TARGET_PLACE_IDS.contains(&place_id)
}

/// Logs from other Roblox programs share the folder with the game client's.
/// They never say which place the player is in, so they must not end the
/// session by being newer.
const OTHER_LOG_MARKERS: [&str; 5] = ["studio", "installer", "launcher", "bootstrapper", "rcc"];

fn is_other_program_log(file_name: &str) -> bool {
    let lower = file_name.to_ascii_lowercase();
    OTHER_LOG_MARKERS.iter().any(|marker| lower.contains(marker))
}

/// Picks the game client's log: the newest `.log` named as a Player log
/// (`..._Player_..._last.log`). If no file carries that name (Roblox renamed
/// them), the newest log that is not from another Roblox program.
fn pick_player_log<T: Ord + Copy>(files: &[(String, T)]) -> Option<usize> {
    let newest = |player_only: bool| {
        files
            .iter()
            .enumerate()
            .filter(|(_, (name, _))| {
                let lower = name.to_ascii_lowercase();
                lower.ends_with(".log")
                    && !is_other_program_log(&lower)
                    && (!player_only || lower.contains("player"))
            })
            .max_by_key(|(_, (_, modified))| *modified)
            .map(|(index, _)| index)
    };
    newest(true).or_else(|| newest(false))
}

fn latest_player_log(dir: &Path) -> Option<PathBuf> {
    let files: Vec<(String, SystemTime)> = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let modified = entry.metadata().ok()?.modified().ok()?;
            Some((name, modified))
        })
        .collect();

    pick_player_log(&files).map(|index| dir.join(&files[index].0))
}

pub fn start_log_watcher(app_handle: AppHandle, state: Arc<AppState>) {
    std::thread::spawn(move || {
        let Some(logs_dir) = roblox_logs_dir() else {
            log::warn!("LOCALAPPDATA is not set; the Roblox game watcher is off.");
            return;
        };
        if !logs_dir.is_dir() {
            log::warn!("Roblox logs folder not found yet; checking every few seconds.");
            while !logs_dir.is_dir() {
                std::thread::sleep(LOGS_DIR_RETRY);
            }
            log::info!("Roblox logs folder found.");
        }

        let place_regex = Regex::new(r"placeid[:\s]+(\d+)").unwrap();
        let mut current_log_path: Option<PathBuf> = None;
        let mut reader: Option<BufReader<File>> = None;

        loop {
            std::thread::sleep(Duration::from_millis(500));

            let latest = latest_player_log(&logs_dir);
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

#[cfg(test)]
mod tests {
    use super::*;

    fn pick(files: &[(&str, u32)]) -> Option<String> {
        let owned: Vec<(String, u32)> = files.iter().map(|(n, t)| (n.to_string(), *t)).collect();
        pick_player_log(&owned).map(|index| owned[index].0.clone())
    }

    #[test]
    fn newer_launcher_or_studio_logs_do_not_replace_the_player_log() {
        let files = [
            ("0.700.0_20261217T200000Z_Player_A1B2C_last.log", 10),
            ("0.700.0_20261217T200500Z_RobloxPlayerInstaller_D3E4F.log", 20),
            ("0.700.0_20261217T200600Z_Studio_99999_last.log", 30),
            ("0.700.0_20261217T200700Z_RobloxLauncher_11111.log", 40),
        ];
        assert_eq!(pick(&files).as_deref(), Some("0.700.0_20261217T200000Z_Player_A1B2C_last.log"));
    }

    #[test]
    fn a_new_player_log_is_followed() {
        let files = [
            ("0.700.0_20261217T200000Z_Player_A1B2C.log", 10),
            ("0.700.0_20261217T210000Z_Player_F6E5D_last.log", 20),
        ];
        assert_eq!(pick(&files).as_deref(), Some("0.700.0_20261217T210000Z_Player_F6E5D_last.log"));
    }

    #[test]
    fn unnamed_logs_are_used_only_without_a_player_log() {
        assert_eq!(pick(&[("log_1.log", 1), ("log_2.log", 2), ("notes.txt", 3)]).as_deref(), Some("log_2.log"));
        assert_eq!(pick(&[("x_Player_1.log", 1), ("log_2.log", 2)]).as_deref(), Some("x_Player_1.log"));
        assert_eq!(pick(&[("x_Studio_1.log", 1), ("readme.txt", 2)]), None);
    }
}
