use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use parking_lot::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WidgetRect {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameSessionInfo {
    pub place_id: Option<String>,
    pub is_in_game: bool,
    pub game_active: bool,
    pub is_target_active: bool,
    pub roblox_id: String,
    pub roblox_username: String,
}

impl Default for GameSessionInfo {
    fn default() -> Self {
        Self {
            place_id: None,
            is_in_game: false,
            game_active: false,
            is_target_active: false,
            roblox_id: String::new(),
            roblox_username: String::new(),
        }
    }
}

pub struct AppState {
    pub active_rects: Arc<RwLock<HashMap<String, WidgetRect>>>,
    pub session: Arc<RwLock<GameSessionInfo>>,
    pub is_in_game_mode: Arc<RwLock<bool>>,
    pub is_ignoring_mouse: Arc<RwLock<bool>>,
    pub db: Arc<RwLock<Option<mongodb::Database>>>,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            active_rects: Arc::new(RwLock::new(HashMap::new())),
            session: Arc::new(RwLock::new(GameSessionInfo::default())),
            is_in_game_mode: Arc::new(RwLock::new(false)),
            is_ignoring_mouse: Arc::new(RwLock::new(false)),
            db: Arc::new(RwLock::new(None)),
        }
    }
}
