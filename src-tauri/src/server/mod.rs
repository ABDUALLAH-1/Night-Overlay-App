use axum::{routing::get, Router};
use std::net::SocketAddr;
use std::path::PathBuf;
use tower_http::cors::CorsLayer;
use tower_http::services::ServeDir;

pub fn start_server_in_background(public_dir: PathBuf, port: u16) {
    std::thread::spawn(move || {
        let rt = match tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
        {
            Ok(r) => r,
            Err(_) => return,
        };

        rt.block_on(async move {
            let app = Router::new()
                .route("/health", get(|| async { "NightOS Axum Server OK" }))
                .route(
                    "/api/auth/discord/callback",
                    get(|axum::extract::RawQuery(query): axum::extract::RawQuery| async move {
                        let q = query.map(|s| format!("?{}", s)).unwrap_or_default();
                        axum::response::Redirect::temporary(&format!(
                            "http://localhost:20025/api/auth/discord/callback{}",
                            q
                        ))
                    }),
                )
                .nest_service("/", ServeDir::new(public_dir))
                .layer(CorsLayer::permissive());

            let addr = SocketAddr::from(([127, 0, 0, 1], port));
            println!("[NightOS] Embedded Axum server listening on http://{}", addr);

            if let Ok(listener) = tokio::net::TcpListener::bind(addr).await {
                let _ = axum::serve(listener, app).await;
            }
        });
    });
}
