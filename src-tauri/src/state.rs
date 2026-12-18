use parking_lot::{Mutex, RwLock};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32};
use std::sync::Arc;

/// CapsLock, used for push-to-talk until the front end sends its own key.
pub const DEFAULT_PTT_VK: u32 = 0x14;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WidgetRect {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeyBinding {
    pub vk: u32,
    pub system: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameSessionInfo {
    pub place_id: Option<String>,
    pub is_in_game: bool,
    pub game_active: bool,
    pub is_target_active: bool,
    pub roblox_id: String,
    pub roblox_username: String,
}

pub struct AppState {
    pub active_rects: Arc<RwLock<HashMap<String, WidgetRect>>>,
    pub session: Arc<RwLock<GameSessionInfo>>,
    /// False (passive, the default): the window takes no clicks and no
    /// focus. True only while the player asked to use the overlay.
    pub interactive: AtomicBool,
    /// Passive mode only: the cursor is over a widget while the hold key is
    /// down, so the window takes clicks there (still without taking focus).
    pub region_clickable: AtomicBool,
    pub keybinds: RwLock<Vec<KeyBinding>>,
    pub ptt_vk: AtomicU32,
    pub previous_foreground: RwLock<Option<isize>>,
    /// Serialises every write to the window's click/focus flags.
    pub window_flags: Mutex<()>,
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}

impl AppState {
    pub fn new() -> Self {
        Self {
            active_rects: Arc::new(RwLock::new(HashMap::new())),
            session: Arc::new(RwLock::new(GameSessionInfo::default())),
            interactive: AtomicBool::new(false),
            region_clickable: AtomicBool::new(false),
            keybinds: RwLock::new(Vec::new()),
            ptt_vk: AtomicU32::new(DEFAULT_PTT_VK),
            previous_foreground: RwLock::new(None),
            window_flags: Mutex::new(()),
        }
    }
}
