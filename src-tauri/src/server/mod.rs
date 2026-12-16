// ============================================================
// NightOS Single-Origin Shell
//
// The Tauri window loads `http://127.0.0.1:<port>` (this server) in
// production. This server:
//   1. Serves the compiled frontend from memory (release) or `dist/` (dev).
//   2. Reverse-proxies every `/api/*`, `/health` and `/ready` request to the
//      cloud backend, preserving methods, bodies, SSE streams and cookies.
//
// Keeping the UI and the API on one origin is what makes the five iframes,
// the relative `/api` fetches and the `same-origin` credentials work.
// ============================================================

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::{ConnectInfo, Request as AxumRequest, State};
use axum::http::{header, HeaderMap, HeaderName, HeaderValue, Method, StatusCode, Uri};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get};
use axum::Router;
use reqwest::Url;

pub const DEFAULT_PROXY_PORT: u16 = 37373;
pub const FALLBACK_PROXY_PORT: u16 = 37374;

const BACKEND_ENV: &str = "NIGHTOS_BACKEND_URL";
const CONFIG_FILE: &str = "nightos.config.json";

/// Release builds always ship the frontend inside the executable.
#[cfg(not(debug_assertions))]
static EMBEDDED_WEB: include_dir::Dir<'static> =
    include_dir::include_dir!("$CARGO_MANIFEST_DIR/../dist");

#[derive(serde::Deserialize)]
struct DesktopConfig {
    #[serde(rename = "backendUrl", alias = "backend_url")]
    backend_url: Option<String>,
}

#[derive(Clone)]
struct ProxyContext {
    backend: Url,
    client: reqwest::Client,
    port: u16,
    backend_label: String,
    #[cfg(debug_assertions)]
    web_dir: Option<std::path::PathBuf>,
}

// ------------------------------------------------------------
// Configuration
// ------------------------------------------------------------

/// Resolve the backend base URL in this order:
///   1. `NIGHTOS_BACKEND_URL` environment variable.
///   2. `nightos.config.json` next to the executable (or in the cwd).
///   3. Built-in default (local backend in debug, cloud host in release).
pub fn resolve_backend_url() -> String {
    if let Ok(raw) = std::env::var(BACKEND_ENV) {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            match normalize_backend(trimmed) {
                Ok(url) => return url.to_string(),
                Err(err) => eprintln!("[NightOS] Ignoring {BACKEND_ENV}: {err}"),
            }
        }
    }

    for candidate in config_candidates() {
        let raw = match std::fs::read_to_string(&candidate) {
            Ok(raw) => raw,
            Err(_) => continue,
        };
        match serde_json::from_str::<DesktopConfig>(&raw) {
            Ok(config) => {
                if let Some(raw_url) = config.backend_url.as_deref().map(str::trim) {
                    if !raw_url.is_empty() {
                        match normalize_backend(raw_url) {
                            Ok(url) => return url.to_string(),
                            Err(err) => eprintln!(
                                "[NightOS] Invalid backend URL in {}: {err}",
                                candidate.display()
                            ),
                        }
                    }
                }
            }
            Err(err) => eprintln!("[NightOS] Could not parse {}: {err}", candidate.display()),
        }
    }

    default_backend_url().to_string()
}

fn default_backend_url() -> &'static str {
    if cfg!(debug_assertions) {
        "http://127.0.0.1:20025"
    } else {
        "https://nightrp.awtadlabs.com"
    }
}

fn config_candidates() -> Vec<std::path::PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join(CONFIG_FILE));
        }
    }
    candidates.push(std::path::PathBuf::from(CONFIG_FILE));
    candidates
}

fn normalize_backend(raw: &str) -> Result<Url, String> {
    let candidate = if raw.contains("://") {
        raw.to_string()
    } else {
        format!("https://{raw}")
    };

    let mut url = Url::parse(&candidate).map_err(|err| format!("invalid URL: {err}"))?;

    match url.scheme() {
        "http" | "https" => {}
        other => {
            return Err(format!(
                "unsupported scheme `{other}` (expected http/https)"
            ))
        }
    }
    if url.host_str().is_none() {
        return Err("missing host".to_string());
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err("the backend URL must not contain a query string or fragment".to_string());
    }

    if !url.path().ends_with('/') {
        let path = format!("{}/", url.path());
        url.set_path(&path);
    }

    Ok(url)
}

fn build_target(backend: &Url, path_and_query: &str) -> Result<Url, String> {
    let mut url = backend.clone();
    let base_path = backend.path().trim_end_matches('/');
    let combined = format!("{base_path}{path_and_query}");
    let (path, query) = match combined.split_once('?') {
        Some((path, query)) => (path, Some(query)),
        None => (combined.as_str(), None),
    };
    url.set_path(path);
    url.set_query(query);
    url.set_fragment(None);
    Ok(url)
}

// ------------------------------------------------------------
// Server lifecycle
// ------------------------------------------------------------

/// Start the local shell in a background thread and block until the listener
/// is bound. Returns the actual port so the window can be pointed at it.
pub fn start_background(backend_url: &str) -> Result<u16, String> {
    let backend = normalize_backend(backend_url)?;
    let (port_tx, port_rx) = std::sync::mpsc::channel::<Result<u16, String>>();

    std::thread::spawn(move || {
        let runtime = match tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
        {
            Ok(runtime) => runtime,
            Err(err) => {
                let _ = port_tx.send(Err(format!("could not start the async runtime: {err}")));
                return;
            }
        };

        runtime.block_on(async move {
            let (listener, port) = match bind_listener().await {
                Ok(bound) => bound,
                Err(err) => {
                    let _ = port_tx.send(Err(err));
                    return;
                }
            };

            let context = Arc::new(ProxyContext::new(backend, port));
            let router = build_router(Arc::clone(&context));

            if port_tx.send(Ok(port)).is_err() {
                return;
            }

            println!(
                "[NightOS] Local shell ready on http://127.0.0.1:{} -> {}",
                port, context.backend_label
            );

            let server = axum::serve(
                listener,
                router.into_make_service_with_connect_info::<SocketAddr>(),
            );

            if let Err(err) = server.await {
                eprintln!("[NightOS] Local shell stopped unexpectedly: {err}");
            }
        });
    });

    match port_rx.recv_timeout(Duration::from_secs(10)) {
        Ok(result) => result,
        Err(_) => Err("timed out while starting the local shell".to_string()),
    }
}

async fn bind_listener() -> Result<(tokio::net::TcpListener, u16), String> {
    let mut last_error = None;

    for port in [DEFAULT_PROXY_PORT, FALLBACK_PROXY_PORT] {
        match tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port)).await {
            Ok(listener) => return Ok((listener, port)),
            Err(err) => {
                eprintln!("[NightOS] Port {port} unavailable: {err}");
                last_error = Some(err);
            }
        }
    }

    Err(format!(
        "could not bind the local shell on ports {DEFAULT_PROXY_PORT}/{FALLBACK_PROXY_PORT}: {}",
        last_error
            .map(|err| err.to_string())
            .unwrap_or_else(|| "unknown error".to_string())
    ))
}

impl ProxyContext {
    fn new(backend: Url, port: u16) -> Self {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(30))
            // Redirects must reach the webview (OAuth flows), not be followed
            // by the proxy process.
            .redirect(reqwest::redirect::Policy::none())
            .user_agent(concat!("NightOS-Overlay/", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            backend_label: backend.as_str().trim_end_matches('/').to_string(),
            backend,
            client,
            port,
            #[cfg(debug_assertions)]
            web_dir: locate_dist(),
        }
    }
}

fn build_router(context: Arc<ProxyContext>) -> Router {
    Router::new()
        .route("/__nightos/health", get(local_health))
        .route("/api", any(proxy))
        .route("/api/*path", any(proxy))
        .route("/health", any(proxy))
        .route("/ready", any(proxy))
        .fallback(web)
        .layer(middleware::from_fn_with_state(
            Arc::clone(&context),
            guard_origin,
        ))
        .with_state(context)
}

async fn local_health(State(context): State<Arc<ProxyContext>>) -> impl IntoResponse {
    axum::Json(serde_json::json!({
        "status": "ok",
        "proxy": true,
        "port": context.port,
        "backend": context.backend_label,
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

// ------------------------------------------------------------
// Local-only guard (DNS rebinding / cross-site request protection)
// ------------------------------------------------------------

async fn guard_origin(
    State(context): State<Arc<ProxyContext>>,
    request: AxumRequest,
    next: Next,
) -> Response {
    if !host_allowed(request.headers(), context.port) {
        return error_response(
            StatusCode::FORBIDDEN,
            "invalid_host",
            "Unknown Host header.",
        );
    }

    if let Some(origin) = request
        .headers()
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
    {
        if !origin_allowed(origin, context.port) {
            return error_response(
                StatusCode::FORBIDDEN,
                "invalid_origin",
                "Cross-origin requests are not allowed.",
            );
        }
    }

    next.run(request).await
}

fn host_allowed(headers: &HeaderMap, port: u16) -> bool {
    let Some(host) = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
    else {
        // HTTP/1.0 clients may omit Host; the local shell only listens on
        // loopback, so this is safe.
        return true;
    };

    let host = host.trim().to_ascii_lowercase();
    let allowed = [
        format!("127.0.0.1:{port}"),
        format!("localhost:{port}"),
        format!("[::1]:{port}"),
    ];
    allowed.iter().any(|candidate| candidate == &host) || host == "127.0.0.1" || host == "localhost"
}

fn origin_allowed(origin: &str, port: u16) -> bool {
    let origin = origin.trim().trim_end_matches('/').to_ascii_lowercase();
    let allowed = [
        format!("http://127.0.0.1:{port}"),
        format!("http://localhost:{port}"),
        format!("http://[::1]:{port}"),
    ];
    if allowed.iter().any(|candidate| candidate == &origin) {
        return true;
    }

    // Only in development: allow the Vite dev server to talk to the proxy
    // directly (VITE_BACKEND_URL=http://127.0.0.1:37373).
    #[cfg(debug_assertions)]
    {
        if origin == "http://localhost:5173" || origin == "http://127.0.0.1:5173" {
            return true;
        }
    }

    false
}

// ------------------------------------------------------------
// Reverse proxy
// ------------------------------------------------------------

async fn proxy(
    State(context): State<Arc<ProxyContext>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let path_and_query = uri
        .path_and_query()
        .map(|value| value.as_str())
        .unwrap_or("/");

    let target = match build_target(&context.backend, path_and_query) {
        Ok(target) => target,
        Err(err) => {
            return error_response(
                StatusCode::BAD_REQUEST,
                "invalid_path",
                format!("Could not build the upstream URL: {err}"),
            )
        }
    };

    let request_method = match reqwest::Method::from_bytes(method.as_str().as_bytes()) {
        Ok(request_method) => request_method,
        Err(_) => {
            return error_response(
                StatusCode::BAD_REQUEST,
                "invalid_method",
                "Unsupported HTTP method.",
            )
        }
    };

    let mut upstream_headers = HeaderMap::new();
    for (name, value) in headers.iter() {
        if skip_request_header(name) {
            continue;
        }
        upstream_headers.append(name.clone(), value.clone());
    }

    // Device identity is derived locally and never trusted from page content.
    // The cloud binds its device token to this value.
    if path_and_query.starts_with("/api/") && !upstream_headers.contains_key("x-hwid") {
        if let Ok(value) = HeaderValue::from_str(crate::device::hwid()) {
            upstream_headers.insert(HeaderName::from_static("x-hwid"), value);
        }
    }

    let forwarded_for = match headers
        .get("x-forwarded-for")
        .and_then(|value| value.to_str().ok())
        .filter(|value| !value.is_empty())
    {
        Some(existing) => format!("{existing}, {}", peer.ip()),
        None => peer.ip().to_string(),
    };
    if let Ok(value) = HeaderValue::from_str(&forwarded_for) {
        upstream_headers.insert(HeaderName::from_static("x-forwarded-for"), value);
    }
    // Describe the proxy -> backend hop so the backend builds public HTTPS
    // URLs (OAuth redirects, callbacks) correctly. `x-forwarded-host` is left
    // unset so Express falls back to the backend's own Host header.
    let forwarded_proto = if context.backend.scheme() == "https" {
        "https"
    } else {
        "http"
    };
    upstream_headers.insert(
        HeaderName::from_static("x-forwarded-proto"),
        HeaderValue::from_static(forwarded_proto),
    );

    let mut upstream_request = context
        .client
        .request(request_method.clone(), target)
        .headers(upstream_headers);

    if request_method != reqwest::Method::GET && request_method != reqwest::Method::HEAD {
        upstream_request =
            upstream_request.body(reqwest::Body::wrap_stream(body.into_data_stream()));
    }

    let upstream = match upstream_request.send().await {
        Ok(response) => response,
        Err(err) => {
            eprintln!("[NightOS] Proxy request failed: {err}");
            return error_response(
                StatusCode::BAD_GATEWAY,
                "backend_unreachable",
                format!("Could not reach the NightOS backend: {err}"),
            );
        }
    };

    let status = StatusCode::from_u16(upstream.status().as_u16())
        .unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);

    let mut response_headers = HeaderMap::new();
    for (name, value) in upstream.headers() {
        if name == header::SET_COOKIE {
            continue;
        }
        if skip_response_header(name) {
            continue;
        }
        if name == header::LOCATION {
            response_headers.append(name.clone(), rewrite_location(value, &context));
            continue;
        }
        response_headers.append(name.clone(), value.clone());
    }

    for raw_cookie in upstream.headers().get_all(header::SET_COOKIE).iter() {
        if let Ok(raw_cookie) = raw_cookie.to_str() {
            if let Ok(value) = HeaderValue::from_str(&rewrite_cookie(raw_cookie)) {
                response_headers.append(header::SET_COOKIE, value);
            }
        }
    }

    let response_body = if method == Method::HEAD {
        Body::empty()
    } else {
        Body::from_stream(upstream.bytes_stream())
    };

    (status, response_headers, response_body).into_response()
}

fn skip_request_header(name: &HeaderName) -> bool {
    matches!(
        name.as_str(),
        "host"
            | "connection"
            | "content-length"
            | "transfer-encoding"
            | "upgrade"
            | "proxy-connection"
            | "keep-alive"
            | "te"
            | "trailer"
            | "origin"
            | "referer"
    )
}

fn skip_response_header(name: &HeaderName) -> bool {
    matches!(
        name.as_str(),
        "connection"
            | "content-length"
            | "transfer-encoding"
            | "upgrade"
            | "proxy-connection"
            | "keep-alive"
            | "te"
            | "trailer"
            | "proxy-authenticate"
            | "proxy-authorization"
    )
}

fn rewrite_location(value: &HeaderValue, context: &ProxyContext) -> HeaderValue {
    let Ok(location) = value.to_str() else {
        return value.clone();
    };

    let backend_origin = context.backend.origin().ascii_serialization();
    if let Some(rest) = location.strip_prefix(&backend_origin) {
        if let Ok(rewritten) =
            HeaderValue::from_str(&format!("http://127.0.0.1:{}{}", context.port, rest))
        {
            return rewritten;
        }
    }

    value.clone()
}

/// Backend cookies are issued for the cloud origin. The shell lives on
/// `http://127.0.0.1`, so `Domain` and `Secure` would make the browser drop
/// them and `SameSite=None` without `Secure` is invalid anyway.
fn rewrite_cookie(raw: &str) -> String {
    let mut parts: Vec<String> = Vec::new();
    let mut has_same_site = false;

    for part in raw.split(';') {
        let part = part.trim();
        if part.is_empty() {
            continue;
        }

        let lower = part.to_ascii_lowercase();
        if lower.starts_with("domain=") || lower == "secure" || lower == "partitioned" {
            continue;
        }

        if lower.starts_with("samesite=") {
            has_same_site = true;
            if lower == "samesite=none" {
                parts.push("SameSite=Lax".to_string());
            } else {
                parts.push(part.to_string());
            }
            continue;
        }

        parts.push(part.to_string());
    }

    if !has_same_site {
        parts.push("SameSite=Lax".to_string());
    }

    parts.join("; ")
}

fn error_response(status: StatusCode, code: &str, message: impl AsRef<str>) -> Response {
    let body = serde_json::json!({
        "success": false,
        "error": code,
        "message": message.as_ref(),
    })
    .to_string();

    (
        status,
        [(header::CONTENT_TYPE, "application/json; charset=utf-8")],
        body,
    )
        .into_response()
}

// ------------------------------------------------------------
// Static frontend
// ------------------------------------------------------------

async fn web(
    State(context): State<Arc<ProxyContext>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if method != Method::GET && method != Method::HEAD {
        return (
            StatusCode::METHOD_NOT_ALLOWED,
            [(header::ALLOW, "GET, HEAD")],
            "Method not allowed",
        )
            .into_response();
    }

    let requested = match safe_asset_path(uri.path()) {
        Some(path) => path,
        None => {
            return error_response(
                StatusCode::BAD_REQUEST,
                "invalid_path",
                "Invalid asset path.",
            )
        }
    };

    let accepts_html = headers
        .get(header::ACCEPT)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.contains("text/html"))
        .unwrap_or(false);

    let mut asset_path = requested.as_str();
    let mut asset = load_asset(&context, asset_path);

    if asset.is_none() && should_fallback_to_index(asset_path, accepts_html) {
        asset_path = "index.html";
        asset = load_asset(&context, asset_path);
    }

    let Some((bytes, mime)) = asset else {
        return error_response(
            StatusCode::NOT_FOUND,
            "not_found",
            format!("Asset not found: {}", uri.path()),
        );
    };

    let body = if method == Method::HEAD {
        Body::empty()
    } else {
        Body::from(bytes)
    };

    let cache = if is_hashed_asset(asset_path) {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };

    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, mime.as_str()),
            (header::CACHE_CONTROL, cache),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (header::REFERRER_POLICY, "no-referrer"),
        ],
        body,
    )
        .into_response()
}

fn safe_asset_path(raw_path: &str) -> Option<String> {
    let trimmed = raw_path.trim_start_matches('/');
    if trimmed.is_empty() {
        return Some("index.html".to_string());
    }

    for segment in trimmed.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." || segment.contains('\\') {
            return None;
        }
    }

    Some(trimmed.to_string())
}

/// Top-level folders holding self-contained iframe apps and static data.
/// A missing file there must 404: falling back to `index.html` would load a
/// second NightOS inside the iframe.
const NO_FALLBACK_ROOTS: &[&str] = &[
    "phone",
    "radio",
    "mdt",
    "vehicleshop",
    "deathscreen",
    "police_hub",
    "police_badge",
    "atm",
    "loading",
    "vendor",
    "zones",
    "fonts",
];

fn should_fallback_to_index(path: &str, accepts_html: bool) -> bool {
    let first_segment = path.split('/').next().unwrap_or(path);
    if NO_FALLBACK_ROOTS.contains(&first_segment) {
        return false;
    }
    let last_segment = path.rsplit('/').next().unwrap_or(path);
    let has_extension = last_segment.contains('.');
    accepts_html || !has_extension
}

/// Files under any `assets/` folder are hashed build outputs (Vite and the
/// iframe apps' own bundles), so their content never changes.
/// Vite's own `assets/` output is always content-hashed. Iframe apps also
/// keep fixed-name files under `<app>/assets/` (e.g. `atm/assets/js/bank.js`),
/// so there only names ending in a build hash are immutable.
fn is_hashed_asset(path: &str) -> bool {
    if path.starts_with("assets/") {
        return true;
    }
    path.contains("/assets/") && path.rsplit('/').next().is_some_and(has_content_hash)
}

/// Matches bundler names like `sky-index-BTqWejI-.js`: an 8-character hash
/// after the last `-` of the stem. Requiring an uppercase letter or digit
/// keeps plain words (`police-dispatch.js`) out.
fn has_content_hash(file_name: &str) -> bool {
    let Some((stem, _)) = file_name.rsplit_once('.') else {
        return false;
    };
    let bytes = stem.as_bytes();
    if bytes.len() < 10 || bytes[bytes.len() - 9] != b'-' {
        return false;
    }
    let hash = &bytes[bytes.len() - 8..];
    hash.iter()
        .all(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-')
        && hash.iter().any(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
}

#[cfg(not(debug_assertions))]
fn load_asset(_context: &ProxyContext, path: &str) -> Option<(Bytes, String)> {
    EMBEDDED_WEB
        .get_file(path)
        .map(|file| (Bytes::from_static(file.contents()), mime_for(path)))
}

#[cfg(debug_assertions)]
fn load_asset(context: &ProxyContext, path: &str) -> Option<(Bytes, String)> {
    let base = context.web_dir.as_ref()?;
    let full = base.join(path);
    let canonical = full.canonicalize().ok()?;
    if !canonical.starts_with(base) {
        return None;
    }
    let data = std::fs::read(canonical).ok()?;
    Some((Bytes::from(data), mime_for(path)))
}

fn mime_for(path: &str) -> String {
    mime_guess::from_path(path)
        .first_or_octet_stream()
        .to_string()
}

#[cfg(debug_assertions)]
fn locate_dist() -> Option<std::path::PathBuf> {
    let mut candidates = vec![
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../dist"),
        std::path::PathBuf::from("dist"),
        std::path::PathBuf::from("../dist"),
    ];

    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("dist"));
            candidates.push(parent.join("../dist"));
        }
    }

    candidates
        .into_iter()
        .find_map(|candidate| candidate.canonicalize().ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cookie_rewrite_makes_cloud_cookies_local() {
        let rewritten = rewrite_cookie(
            "nightos_session=abc123; Domain=nightrp.awtadlabs.com; Path=/; Secure; HttpOnly; SameSite=None",
        );

        assert!(!rewritten.to_ascii_lowercase().contains("domain="));
        assert!(!rewritten
            .split(';')
            .any(|part| part.trim().eq_ignore_ascii_case("secure")));
        assert!(rewritten.contains("SameSite=Lax"));
        assert!(rewritten.contains("nightos_session=abc123"));
        assert!(rewritten.contains("HttpOnly"));
        assert!(rewritten.contains("Path=/"));
    }

    #[test]
    fn cookie_rewrite_adds_same_site_when_missing() {
        let rewritten = rewrite_cookie("nightos_guest=xyz; Path=/");
        assert!(rewritten.ends_with("SameSite=Lax"));
    }

    #[test]
    fn target_keeps_backend_path_prefix_and_query() {
        let backend = Url::parse("https://example.com/night/").unwrap();
        let target = build_target(&backend, "/api/status?verbose=1").unwrap();
        assert_eq!(
            target.as_str(),
            "https://example.com/night/api/status?verbose=1"
        );
    }

    #[test]
    fn target_works_with_root_backend() {
        let backend = Url::parse("http://127.0.0.1:20025/").unwrap();
        let target = build_target(&backend, "/api/mdt/events").unwrap();
        assert_eq!(target.as_str(), "http://127.0.0.1:20025/api/mdt/events");
    }

    #[test]
    fn asset_paths_reject_traversal() {
        assert!(safe_asset_path("/../secret.txt").is_none());
        assert!(safe_asset_path("/assets/../../secret.txt").is_none());
        assert!(safe_asset_path("/assets/app.js").is_some());
        assert_eq!(safe_asset_path("/").unwrap(), "index.html");
    }

    #[test]
    fn only_local_hosts_are_allowed() {
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, HeaderValue::from_static("127.0.0.1:37373"));
        assert!(host_allowed(&headers, 37373));

        headers.insert(header::HOST, HeaderValue::from_static("evil.example"));
        assert!(!host_allowed(&headers, 37373));

        headers.insert(header::HOST, HeaderValue::from_static("127.0.0.1:37374"));
        assert!(!host_allowed(&headers, 37373));
    }

    #[test]
    fn only_local_origins_are_allowed() {
        assert!(origin_allowed("http://127.0.0.1:37373", 37373));
        assert!(origin_allowed("http://localhost:37373/", 37373));
        assert!(!origin_allowed("https://evil.example", 37373));
    }

    #[test]
    fn spa_fallback_only_for_navigation_paths() {
        assert!(should_fallback_to_index("characters", false));
        assert!(should_fallback_to_index("some/route", true));
        assert!(!should_fallback_to_index("assets/app.js", false));
    }

    #[test]
    fn iframe_roots_never_fall_back_to_index() {
        assert!(!should_fallback_to_index("phone/missing.html", true));
        assert!(!should_fallback_to_index("mdt/some/route", true));
        assert!(!should_fallback_to_index("police_hub", true));
        assert!(!should_fallback_to_index("fonts/missing", false));
        assert!(should_fallback_to_index("phones/route", true));
    }

    #[test]
    fn nested_assets_are_cached_immutably() {
        assert!(is_hashed_asset("assets/app.js"));
        assert!(is_hashed_asset("phone/assets/sky-index-BTqWejI-.js"));
        assert!(is_hashed_asset("phone/assets/sky-index-Bo-PhxYn.css"));
        assert!(!is_hashed_asset("phone/assets/sky-index.js"));
        assert!(!is_hashed_asset("atm/assets/js/bank.js"));
        assert!(!is_hashed_asset("atm/assets/js/police-dispatch.js"));
        assert!(!is_hashed_asset("vendor/assets/jquery-3.6.0.min.js"));
        assert!(!is_hashed_asset("phone/index.html"));
        assert!(!is_hashed_asset("myassets/app.js"));
    }
}
