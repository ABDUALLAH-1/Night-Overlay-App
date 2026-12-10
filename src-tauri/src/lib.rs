pub mod camera;
pub mod commands;
pub mod db;
pub mod input;
pub mod overlay;
pub mod server;
pub mod state;
pub mod watcher;

use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Emitter, Manager};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use crate::state::AppState;

pub fn run() {
    let state = Arc::new(AppState::new());
    let state_clone = Arc::clone(&state);

    tauri::Builder::default()
        .manage(state)
        .setup(move |app| {
            let app_handle = app.handle().clone();

            // 1. Configure Windows Native Overlay Styles
            if let Some(window) = app.get_webview_window("main") {
                #[cfg(target_os = "windows")]
                if let Ok(hwnd) = window.hwnd() {
                    overlay::clickthrough::apply_overlay_styles(hwnd.0 as isize);
                }
            }

            // 2. Start Subsystem Background Engines
            overlay::clickthrough::start_hit_test_engine(app_handle.clone(), Arc::clone(&state_clone));
            input::hook::start_global_input_hook(app_handle.clone());
            watcher::start_log_watcher(app_handle.clone(), Arc::clone(&state_clone));

            // 3. Start Embedded Axum Microserver on localhost:3000
            let public_dir = if std::path::Path::new("public").exists() {
                PathBuf::from("public")
            } else if std::path::Path::new("../public").exists() {
                PathBuf::from("../public")
            } else if let Ok(exe) = std::env::current_exe() {
                let parent = exe.parent().unwrap_or(std::path::Path::new("."));
                if parent.join("public").exists() {
                    parent.join("public")
                } else if parent.join("../../public").exists() {
                    parent.join("../../public")
                } else {
                    PathBuf::from("public")
                }
            } else {
                PathBuf::from("public")
            };
            server::start_server_in_background(public_dir, 3000);

            // 4. Create Windows System Tray Icon & Context Menu (سهم التاسك بار)
            let quit_item = MenuItem::with_id(app, "quit", "خروج (Quit NightOS)", true, None::<&str>)?;
            let force_item = MenuItem::with_id(app, "force", "⚡ تشغيل إجباري (Force Overlay)", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&force_item, &quit_item])?;

            let state_for_tray = Arc::clone(&state_clone);
            let mut tray_builder = TrayIconBuilder::with_id("nightos-tray")
                .menu(&tray_menu)
                .tooltip("NightOS Overlay")
                .show_menu_on_left_click(true);

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            let _tray = tray_builder
                .on_menu_event(move |app, event| {
                    match event.id.as_ref() {
                        "quit" => {
                            app.exit(0);
                        }
                        "force" => {
                            {
                                let mut session = state_for_tray.session.write();
                                session.is_target_active = true;
                                session.is_in_game = true;
                            }
                            let session = state_for_tray.session.read().clone();
                            let _ = app.emit("game-session-update", session);
                            let _ = app.emit("night:force-overlay", ());
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                        }
                        _ => {}
                    }
                })
                .build(app)?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::set_widget_rects,
            commands::set_game_mode,
            commands::get_display_config,
            commands::get_game_session,
            commands::set_player_identity,
            commands::get_device_hwid,
            commands::take_camera_photo,
            commands::force_overlay,
            commands::focus_window,
            commands::exit_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running NightOS Tauri application");
}
