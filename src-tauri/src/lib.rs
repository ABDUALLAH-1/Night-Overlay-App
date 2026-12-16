pub mod camera;
pub mod commands;
pub mod device;
pub mod input;
pub mod overlay;
pub mod server;
pub mod state;
pub mod watcher;

use crate::state::AppState;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::webview::WebviewWindowBuilder;
use tauri::{Emitter, Manager, WebviewUrl};

pub fn run() {
    let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info"))
        .try_init();

    let state = Arc::new(AppState::new());
    let state_clone = Arc::clone(&state);

    tauri::Builder::default()
        .manage(state)
        .setup(move |app| {
            let app_handle = app.handle().clone();

            // 1. Start the single-origin shell (static assets + `/api` proxy).
            let backend_url = server::resolve_backend_url();
            println!("[NightOS] Backend base URL: {backend_url}");

            let proxy_port = match server::start_background(&backend_url) {
                Ok(port) => Some(port),
                Err(err) => {
                    eprintln!("[NightOS] FATAL: local shell failed: {err}");
                    None
                }
            };

            // 2. Create the main window.
            //
            //    - Production: load the local shell so the UI and every `/api`
            //      call share one origin.
            //    - Development: keep Tauri's devUrl so Vite HMR keeps working.
            let window_url = window_url(proxy_port);

            let window = WebviewWindowBuilder::new(app, "main", window_url)
                .title("NightOS Overlay")
                .inner_size(1920.0, 1080.0)
                .resizable(true)
                .fullscreen(false)
                .transparent(true)
                .decorations(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .shadow(false)
                .visible(true)
                .build()?;

            // Cover the primary monitor's full bounds: a maximized window
            // stops at the taskbar.
            if let Ok(Some(monitor)) = window.primary_monitor() {
                let _ = window.set_position(*monitor.position());
                let _ = window.set_size(*monitor.size());
            }

            // 3. Configure Windows native overlay styles.
            #[cfg(target_os = "windows")]
            if let Ok(hwnd) = window.hwnd() {
                overlay::clickthrough::apply_overlay_styles(hwnd.0 as isize);
                state_clone
                    .overlay_hwnd
                    .store(hwnd.0 as isize, Ordering::Relaxed);
            }

            // 4. Start subsystem background engines.
            overlay::clickthrough::start_hit_test_engine(
                app_handle.clone(),
                Arc::clone(&state_clone),
            );
            input::hook::start_global_input_hook(app_handle.clone(), Arc::clone(&state_clone));
            watcher::start_log_watcher(app_handle.clone(), Arc::clone(&state_clone));

            // 5. Create the Windows system tray icon and context menu.
            let quit_item =
                MenuItem::with_id(app, "quit", "خروج (Quit NightOS)", true, None::<&str>)?;
            let force_item = MenuItem::with_id(
                app,
                "force",
                "⚡ تشغيل إجباري (Force Overlay)",
                true,
                None::<&str>,
            )?;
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
                .on_menu_event(move |app, event| match event.id.as_ref() {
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
                })
                .build(app)?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::set_widget_rects,
            commands::set_game_mode,
            commands::set_ignore_mouse_events,
            commands::get_display_config,
            commands::get_game_session,
            commands::set_player_identity,
            commands::get_device_hwid,
            commands::take_camera_photo,
            commands::force_overlay,
            commands::focus_window,
            commands::restore_previous_focus,
            commands::set_keybinds,
            commands::get_diagnostics,
            commands::exit_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running NightOS Tauri application");
}

fn window_url(proxy_port: Option<u16>) -> WebviewUrl {
    #[cfg(debug_assertions)]
    {
        if let Some(port) = proxy_port {
            println!(
                "[NightOS] Dev window uses Vite (HMR). Local shell available at http://127.0.0.1:{port}"
            );
        }
        WebviewUrl::App("index.html".into())
    }

    #[cfg(not(debug_assertions))]
    {
        match proxy_port {
            Some(port) => match format!("http://127.0.0.1:{port}").parse() {
                Ok(url) => WebviewUrl::External(url),
                Err(err) => {
                    eprintln!(
                        "[NightOS] Could not build the local shell URL ({err}); using embedded assets."
                    );
                    WebviewUrl::App("index.html".into())
                }
            },
            None => {
                eprintln!(
                    "[NightOS] The local shell is unavailable; using embedded assets without an API proxy."
                );
                WebviewUrl::App("index.html".into())
            }
        }
    }
}
