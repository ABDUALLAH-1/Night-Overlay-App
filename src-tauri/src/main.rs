// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Diagnostic mode: run only the local shell, without creating a window.
    // Useful for smoke-testing the proxy, static assets and SSE from a terminal.
    if std::env::args().any(|arg| arg == "--headless-shell") {
        // No Tauri app here, so the log plugin is absent; log to stderr instead.
        let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info"))
            .try_init();
        let backend = nightos_lib::server::resolve_backend_url();
        match nightos_lib::server::start_background(&backend) {
            Ok(port) => {
                // stdout on purpose: scripts/proxy-smoke.mjs reads the URL from it.
                println!(
                    "[NightOS] Headless shell listening on http://127.0.0.1:{port} (backend: {backend})"
                );
                loop {
                    std::thread::sleep(std::time::Duration::from_secs(3600));
                }
            }
            Err(err) => {
                log::error!("Headless shell failed: {err}");
                std::process::exit(1);
            }
        }
    }

    nightos_lib::run();
}
