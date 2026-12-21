//! Core's MCP server: a small HTTP JSON-RPC listener on 127.0.0.1, token-gated, started with the
//! "eternal" plugin (docs/eternal/MCP-DESIGN.md). The tools themselves live in eternal/mcp_tools.rs;
//! this module only speaks the transport.
//!
//! Design, kept deliberately small:
//! - binds an ephemeral port on the loopback address only; the port and token are written to
//!   `mcp-endpoint.json` in Core's data folder (and the port only is logged);
//! - every request must carry `Authorization: Bearer <token>`;
//! - POST /mcp takes JSON-RPC 2.0 (`initialize`, `tools/list`, `tools/call`, `ping`); GET /health
//!   answers without auth so a client can tell that the listener is up;
//! - Settings › MCP: `settings.aster.eternal.mcpEnabled` (default on) turns the listener off/on, at
//!   startup and live through `mcp_set_enabled`; `mcp_status` reports its state, port, URL and token;
//! - setting `ETERNAL_MCP=off` (or `0`) turns it off without touching code — a hard kill switch that
//!   wins over the Settings switch.
//! - Settings › MCP's arming flag: `settings.aster.eternal.mcpAllowWrites` (default off) lets the agent
//!   call the tools that change things (Forge writes, Core Control writes). The listener reads it on
//!   every call (`writes_allowed`), so flipping the switch in Settings takes effect at once; while it
//!   is off those tools refuse with a message saying where the switch is.
//!
//! Start order matters: the eternal plugin's `.setup` hook runs before lib.rs's own `.setup`, where
//! `paths::init` and `AppState::load` happen. So this module never calls `crate::paths::get()` — it
//! waits for `AppState` to be managed and takes the endpoint path from `AppState::dir()`.
//!
//! No upstream file is edited: this module is wired from eternal/mod.rs.

use std::net::Ipv4Addr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use super::mcp_tools;

/// Largest request body accepted from the loopback client.
const MAX_BODY: usize = 1 << 20;
/// Largest request head accepted (headers plus the request line).
const MAX_HEAD: usize = 64 * 1024;
/// How long a client may take to send one request.
const READ_TIMEOUT: Duration = Duration::from_secs(10);
/// How long to wait for `AppState` to be managed before giving up on the listener.
const STATE_WAIT: Duration = Duration::from_secs(60);
/// How often to look for `AppState` while waiting.
const STATE_POLL: Duration = Duration::from_millis(100);
/// How often the accept loop checks whether it was stopped (Settings' switch, `mcp_set_enabled`).
const STOP_POLL: Duration = Duration::from_millis(500);
/// The settings key in `settings.aster.eternal` that turns the server off (Settings › MCP).
const SETTING_OFF_KEY: (&str, &str) = ("eternal", "mcpEnabled");
/// The settings key in `settings.aster.eternal` that arms the write tools (Settings › MCP).
pub const SETTING_WRITES_KEY: (&str, &str) = ("eternal", "mcpAllowWrites");
/// The settings key in `settings.aster.eternal` that opens the listener to the network (Settings ›
/// MCP). Off by default: loopback only (127.0.0.1).
const SETTING_NETWORK_KEY: (&str, &str) = ("eternal", "mcpNetwork");
/// The port the listener prefers, so a client's saved URL keeps working across restarts; falls back
/// to an ephemeral port when it is taken.
const PREFERRED_PORT: u16 = 8775;

/// The token presented by the caller, the port the listener took, and whether it is bound to the
/// network (0.0.0.0) rather than loopback only.
struct Endpoint {
    token: String,
    port: u16,
    network: bool,
}

/// The endpoint file written when the listener started, and where.
struct Running {
    port: u16,
    token: String,
    endpoint: std::path::PathBuf,
    network: bool,
}

static RUNNING: Mutex<Option<Running>> = Mutex::new(None);
static GENERATION: AtomicU64 = AtomicU64::new(0);

/// What Settings › MCP shows: the setting, whether the listener is up, its port, URL and token, and
/// whether `ETERNAL_MCP=off` overrides the switch.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    pub enabled: bool,
    pub listening: bool,
    pub port: Option<u16>,
    pub url: Option<String>,
    pub token: Option<String>,
    pub endpoint: Option<String>,
    pub env_off: bool,
    /// Settings › MCP › Allow changes: the write tools refuse while this is off.
    pub writes_allowed: bool,
    /// Settings › MCP › Network access: the listener is open to the network (0.0.0.0), not loopback only.
    pub network: bool,
    /// This PC only (127.0.0.1), when listening.
    pub loopback_url: Option<String>,
    /// This PC's LAN address, when listening in network mode.
    pub lan_url: Option<String>,
}

/// The current state for Settings (the `mcp_status` command).
pub fn status(app: &AppHandle) -> McpStatus {
    let running = RUNNING.lock().ok().and_then(|running| running.as_ref().map(|r| (r.port, r.token.clone(), r.endpoint.clone(), r.network)));
    let (listening, port, token, endpoint, network) = match running {
        Some((port, token, endpoint, network)) => (true, Some(port), Some(token), Some(endpoint.to_string_lossy().into_owned()), network),
        None => (false, None, None, None, network_setting(app)),
    };
    let loopback_url = port.map(|port| format!("http://127.0.0.1:{port}/mcp"));
    let lan_url = if network { port.and_then(|port| lan_ipv4().map(|ip| format!("http://{ip}:{port}/mcp"))) } else { None };
    McpStatus {
        enabled: enabled_setting(app),
        listening,
        port,
        url: if network { lan_url.clone().or_else(|| loopback_url.clone()) } else { loopback_url.clone() },
        token,
        endpoint,
        env_off: mcp_disabled(),
        writes_allowed: writes_allowed(app),
        network,
        loopback_url,
        lan_url,
    }
}

/// `settings.aster.eternal.mcpEnabled`, true unless the player turned it off.
fn enabled_setting(app: &AppHandle) -> bool {
    app.try_state::<crate::store::AppState>()
        .and_then(|state| {
            let user = state.user.lock().ok()?;
            let value = user.settings.aster.as_ref()?.get(SETTING_OFF_KEY.0)?.get(SETTING_OFF_KEY.1)?;
            value.as_bool()
        })
        .unwrap_or(true)
}

/// Writes `settings.aster.eternal.mcpEnabled` into Core's settings (in memory and on disk), the way
/// Settings' own save does. Leaves the setting alone when it already has that value.
fn set_enabled_setting(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let Some(state) = app.try_state::<crate::store::AppState>() else { return Ok(()) };
    let mut user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    let previous = user.settings.aster.clone();
    {
        let aster = user.settings.aster.get_or_insert_with(|| json!({})).as_object_mut().ok_or("Could not save changes")?;
        let eternal = aster.entry(SETTING_OFF_KEY.0).or_insert_with(|| json!({})).as_object_mut().ok_or("Could not save changes")?;
        if eternal.get(SETTING_OFF_KEY.1).and_then(Value::as_bool) == Some(enabled) { return Ok(()); }
        eternal.insert(SETTING_OFF_KEY.1.into(), json!(enabled));
    }
    if let Err(error) = state.save_user_checked(&user) {
        user.settings.aster = previous;
        return Err(error);
    }
    Ok(())
}

/// `settings.aster.eternal.mcpAllowWrites`, false unless the player turned it on (Settings › MCP ›
/// Allow changes). Read on every call, so the switch takes effect without a restart.
pub fn writes_allowed(app: &AppHandle) -> bool {
    app.try_state::<crate::store::AppState>()
        .and_then(|state| {
            let user = state.user.lock().ok()?;
            let value = user.settings.aster.as_ref()?.get(SETTING_WRITES_KEY.0)?.get(SETTING_WRITES_KEY.1)?;
            value.as_bool()
        })
        .unwrap_or(false)
}

/// Writes `settings.aster.eternal.mcpAllowWrites` into Core's settings (in memory and on disk), the
/// way `set_enabled_setting` writes the switch. Leaves the setting alone when it already has that value.
fn set_writes_allowed_setting(app: &AppHandle, allowed: bool) -> Result<(), String> {
    let Some(state) = app.try_state::<crate::store::AppState>() else { return Ok(()) };
    let mut user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    let previous = user.settings.aster.clone();
    {
        let aster = user.settings.aster.get_or_insert_with(|| json!({})).as_object_mut().ok_or("Could not save changes")?;
        let eternal = aster.entry(SETTING_WRITES_KEY.0).or_insert_with(|| json!({})).as_object_mut().ok_or("Could not save changes")?;
        if eternal.get(SETTING_WRITES_KEY.1).and_then(Value::as_bool) == Some(allowed) { return Ok(()); }
        eternal.insert(SETTING_WRITES_KEY.1.into(), json!(allowed));
    }
    if let Err(error) = state.save_user_checked(&user) {
        user.settings.aster = previous;
        return Err(error);
    }
    Ok(())
}

/// Settings › MCP's arming flag: records whether the agent may call tools that change things
/// (Settings › MCP › Allow changes). No listener change is needed: `writes_allowed` reads the
/// setting on every call.
pub async fn set_writes_allowed(app: &AppHandle, allowed: bool) -> McpStatus {
    if let Err(error) = set_writes_allowed_setting(app, allowed) {
        crate::log::warn(&format!("mcp: could not save Allow changes: {error}"));
    }
    status(app)
}

/// `settings.aster.eternal.mcpNetwork`: true when the player opened the listener to the network.
fn network_setting(app: &AppHandle) -> bool {
    app.try_state::<crate::store::AppState>()
        .and_then(|state| {
            let user = state.user.lock().ok()?;
            let value = user.settings.aster.as_ref()?.get(SETTING_NETWORK_KEY.0)?.get(SETTING_NETWORK_KEY.1)?;
            value.as_bool()
        })
        .unwrap_or(false)
}

/// Writes `settings.aster.eternal.mcpNetwork` into Core's settings, the way `set_enabled_setting` does.
fn set_network_setting(app: &AppHandle, network: bool) -> Result<(), String> {
    let Some(state) = app.try_state::<crate::store::AppState>() else { return Ok(()) };
    let mut user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    let previous = user.settings.aster.clone();
    {
        let aster = user.settings.aster.get_or_insert_with(|| json!({})).as_object_mut().ok_or("Could not save changes")?;
        let eternal = aster.entry(SETTING_NETWORK_KEY.0).or_insert_with(|| json!({})).as_object_mut().ok_or("Could not save changes")?;
        if eternal.get(SETTING_NETWORK_KEY.1).and_then(Value::as_bool) == Some(network) { return Ok(()); }
        eternal.insert(SETTING_NETWORK_KEY.1.into(), json!(network));
    }
    if let Err(error) = state.save_user_checked(&user) {
        user.settings.aster = previous;
        return Err(error);
    }
    Ok(())
}

/// Settings › MCP's network switch: records the choice and restarts the listener on the new bind
/// address. The token is unchanged, so a client's saved URL and key keep working.
pub async fn set_network(app: &AppHandle, network: bool) -> McpStatus {
    if let Err(error) = set_network_setting(app, network) {
        crate::log::warn(&format!("mcp: could not save Network access: {error}"));
    }
    stop_listening();
    if enabled_setting(app) && !mcp_disabled() {
        if let Err(error) = ensure_listening(app).await {
            crate::log::warn(&format!("mcp: could not restart: {error}"));
        }
    }
    status(app)
}

/// This PC's IPv4 address on the home network (not loopback, not self-assigned 169.254).
fn lan_ipv4() -> Option<std::net::Ipv4Addr> {
    let networks = sysinfo::Networks::new_with_refreshed_list();
    networks.list().values()
        .flat_map(|data| data.ip_networks().iter().map(|network| network.addr))
        .filter_map(|addr| match addr { std::net::IpAddr::V4(ip) => Some(ip), _ => None })
        .find(|ip| !ip.is_loopback() && !ip.is_link_local() && !ip.is_unspecified())
}

/// Settings › MCP's switch: records the choice and starts or stops the listener now. While
/// `ETERNAL_MCP=off` is set the choice is still recorded but the listener is never started.
pub async fn set_enabled(app: &AppHandle, enabled: bool) -> McpStatus {
    if let Err(error) = set_enabled_setting(app, enabled) {
        crate::log::warn(&format!("mcp: could not save the switch: {error}"));
    }
    if !enabled || mcp_disabled() {
        stop_listening();
    } else if let Err(error) = ensure_listening(app).await {
        crate::log::warn(&format!("mcp: could not start: {error}"));
    }
    status(app)
}

/// Start the listener if it is not up (the `mcp_set_enabled` toggle). Needs `AppState` for the data
/// folder (`AppState::dir()`), which is managed at `state-loaded` + a few lines in lib.rs's setup.
async fn ensure_listening(app: &AppHandle) -> Result<(), String> {
    if RUNNING.lock().ok().is_some_and(|running| running.is_some()) { return Ok(()); }
    let Some(state) = app.try_state::<crate::store::AppState>() else { return Err("Core is still starting".into()) };
    let data_folder = state.dir().to_path_buf();
    start_listener(app.clone(), data_folder).await
}

/// Binds the listener (loopback, or 0.0.0.0 when Network access is on), writes the endpoint file and
/// serves until `stop_listening`. The token is kept across restarts (data folder's `mcp-token.txt`)
/// and the port prefers `PREFERRED_PORT`, so a client's saved URL and key keep working.
async fn start_listener(app: AppHandle, data_folder: std::path::PathBuf) -> Result<(), String> {
    let network = network_setting(&app);
    let token = load_or_create_token(&data_folder).ok_or("could not generate a token")?;
    if token.is_empty() {
        return Err("could not generate a token".into());
    }
    let bind_ip = if network { Ipv4Addr::UNSPECIFIED } else { Ipv4Addr::LOCALHOST };
    // The preferred port keeps a saved client URL valid across restarts and switch flips. The old
    // listener's socket can take a moment to close, so give it a few tries before falling back.
    let mut listener = None;
    for attempt in 0..6 {
        match TcpListener::bind((bind_ip, PREFERRED_PORT)).await {
            Ok(bound) => { listener = Some(bound); break; }
            Err(_) if attempt < 5 => tokio::time::sleep(Duration::from_millis(150)).await,
            Err(_) => break,
        }
    }
    let listener = match listener {
        Some(listener) => listener,
        None => TcpListener::bind((bind_ip, 0)).await
            .map_err(|error| format!("could not bind {}:{PREFERRED_PORT} or an ephemeral port: {error}", bind_ip))?,
    };
    let port = listener.local_addr().map(|address| address.port()).unwrap_or(0);
    let endpoint = Arc::new(Endpoint { token: token.clone(), port, network });
    let endpoint_file = endpoint_path(&data_folder);
    match write_endpoint(&endpoint_file, &endpoint) {
        Ok(()) => crate::log::info(&format!("mcp: endpoint written to {}", endpoint_file.display())),
        Err(error) => crate::log::warn(&format!("mcp: could not write {}: {error}", endpoint_file.display())),
    }
    if let Ok(mut running) = RUNNING.lock() {
        *running = Some(Running { port, token, endpoint: endpoint_file, network });
    }
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let where_on = if network { "0.0.0.0 (network)" } else { "127.0.0.1 (loopback)" };
    crate::log::info(&format!("mcp: listening on {where_on}:{port} (token in the data folder's mcp-endpoint.json)"));
    tauri::async_runtime::spawn(async move {
        serve(listener, app, endpoint, generation).await;
    });
    Ok(())
}

/// Stops the listener (Settings › MCP's switch off) and removes its endpoint file. In-flight requests
/// finish; new connections are refused once the accept loop returns and drops the listener.
fn stop_listening() {
    GENERATION.fetch_add(1, Ordering::SeqCst);
    let running = RUNNING.lock().ok().and_then(|mut running| running.take());
    if let Some(running) = running {
        let _ = std::fs::remove_file(&running.endpoint);
        let where_on = if running.network { "0.0.0.0" } else { "127.0.0.1" };
        crate::log::info(&format!("mcp: stopped listening on {where_on}:{}", running.port));
    }
}

/// Start the MCP listener for the app. Called once from the eternal plugin's setup hook, which runs
/// before lib.rs's own setup (`paths::init`, `AppState::load`, `app.manage(state)`). Nothing here may
/// touch `crate::paths::get()` before that: the first call would freeze the throwaway temp layout.
/// So the listener waits for `AppState` to be managed (bounded) and takes its data folder from
/// `AppState::dir()`, the same folder as `user.json`.
///
/// Starts only when `settings.aster.eternal.mcpEnabled` is not off and `ETERNAL_MCP` allows it. If
/// `AppState` never appears within `STATE_WAIT`, the listener does not start: no endpoint file
/// could be written to the real data folder, and tools would have no state to work with.
pub fn start(app: &AppHandle) {
    if mcp_disabled() {
        crate::log::info("mcp: ETERNAL_MCP is off; not listening");
        return;
    }
    let app = app.clone();
    std::thread::Builder::new().name("core-mcp".into()).spawn(move || {
        let started = Instant::now();
        let Some(data_folder) = wait_for_data_folder(&app, started) else {
            crate::log::warn("mcp: AppState was not ready in time; not listening");
            return;
        };
        if !enabled_setting(&app) {
            crate::log::info("mcp: turned off in Settings; not listening");
            return;
        }
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = start_listener(handle, data_folder).await {
                crate::log::warn(&format!("mcp: could not start: {error}"));
            }
        });
    }).ok();
}

/// `ETERNAL_MCP=off|0|false` skips the listener entirely.
fn mcp_disabled() -> bool {
    match std::env::var("ETERNAL_MCP") {
        Ok(flag) => matches!(flag.trim().to_ascii_lowercase().as_str(), "off" | "0" | "false"),
        Err(_) => false,
    }
}

/// Wait until lib.rs's setup has managed `AppState`; this happens at `state-loaded` + a few lines,
/// before `services-ready` and before the builder's setup returns. Returns `None` after `STATE_WAIT`.
/// `try_state` is used so the wait can never panic on the unmanaged state window.
fn wait_for_data_folder(app: &AppHandle, started: Instant) -> Option<std::path::PathBuf> {
    loop {
        if let Some(state) = app.try_state::<crate::store::AppState>() {
            let folder = state.dir().to_path_buf();
            crate::log::info(&format!("mcp: AppState ready after {} ms; endpoint folder {}", started.elapsed().as_millis(), folder.display()));
            return Some(folder);
        }
        if started.elapsed() >= STATE_WAIT {
            crate::log::warn(&format!("mcp: AppState not managed after {} ms", started.elapsed().as_millis()));
            return None;
        }
        std::thread::sleep(STATE_POLL);
    }
}

/// A random token, 24 bytes, hex-encoded.
fn new_token() -> String {
    let mut bytes = [0u8; 24];
    if getrandom::getrandom(&mut bytes).is_err() {
        // Falling back to a fixed token would be worse than not starting; the caller logs a failure.
        return String::new();
    }
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Where the operator finds the port and token. Written in the data folder (`AppState::dir()`, beside
/// `user.json`), never logged. The token is written to disk only, never to the log.
fn endpoint_path(data_folder: &std::path::Path) -> std::path::PathBuf {
    data_folder.join("mcp-endpoint.json")
}

/// The token file: the same token across restarts, so a client's saved key keeps working. Generated
/// once and kept in the data folder, never logged.
fn token_path(data_folder: &std::path::Path) -> std::path::PathBuf {
    data_folder.join("mcp-token.txt")
}

/// Reads the saved token, or makes and saves a new one. `None` when it cannot be generated or written.
fn load_or_create_token(data_folder: &std::path::Path) -> Option<String> {
    let path = token_path(data_folder);
    if let Ok(saved) = std::fs::read_to_string(&path) {
        let saved = saved.trim().to_string();
        if !saved.is_empty() { return Some(saved); }
    }
    let token = new_token();
    if token.is_empty() { return None; }
    if let Err(error) = std::fs::write(&path, &token) {
        crate::log::warn(&format!("mcp: could not save the token: {error}"));
    }
    Some(token)
}

fn write_endpoint(path: &std::path::Path, endpoint: &Endpoint) -> std::io::Result<()> {
    let body = json!({
        "url": format!("http://127.0.0.1:{}/mcp", endpoint.port),
        "networkUrl": if endpoint.network { lan_ipv4().map(|ip| format!("http://{ip}:{}/mcp", endpoint.port)) } else { None },
        "port": endpoint.port,
        "token": endpoint.token,
        "network": endpoint.network,
    });
    std::fs::write(path, serde_json::to_vec_pretty(&body).unwrap_or_default())
}

/// Accept connections until the process ends or `stop_listening` bumps the generation. Each
/// connection gets its own task.
async fn serve(listener: TcpListener, app: AppHandle, endpoint: Arc<Endpoint>, generation: u64) {
    loop {
        if GENERATION.load(Ordering::SeqCst) != generation {
            return;
        }
        // The timeout wakes the loop to re-check the generation; `accept` is cancellation safe.
        match tokio::time::timeout(STOP_POLL, listener.accept()).await {
            Ok(Ok((socket, _))) => {
                let app = app.clone();
                let endpoint = endpoint.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = handle(socket, app, endpoint).await;
                });
            }
            Ok(Err(error)) => {
                crate::log::warn(&format!("mcp: accept failed: {error}"));
                // A transient accept error must not spin the loop at full speed.
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
            Err(_) => {} // nothing arrived in STOP_POLL: loop and check the generation again
        }
    }
}

/// Read one HTTP request, answer it, close. Returns an I/O error only for a dead socket.
async fn handle(
    mut socket: TcpStream, app: AppHandle, endpoint: Arc<Endpoint>,
) -> std::io::Result<()> {
    let mut head = Vec::new();
    let mut buffer = [0u8; 1024];
    let read = async {
        while head.len() < MAX_HEAD && !head.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
            let count = socket.read(&mut buffer).await?;
            if count == 0 {
                break;
            }
            head.extend_from_slice(&buffer[..count]);
        }
        Ok::<_, std::io::Error>(())
    };
    let timed = tokio::time::timeout(READ_TIMEOUT, read).await;
    match timed {
        Ok(Ok(())) => {}
        Ok(Err(error)) => return Err(error),
        Err(_) => return Ok(()),
    }

    let text = match std::str::from_utf8(&head) {
        Ok(text) => text,
        Err(_) => return respond(&mut socket, "400 Bad Request", json!({"error": "bad request"})).await,
    };
    let mut lines = text.lines();
    let mut request = lines.next().unwrap_or_default().split_ascii_whitespace();
    let method = request.next().unwrap_or_default();
    let path = request.next().unwrap_or_default();
    let header_block: Vec<&str> = lines.collect();

    let content_length = header_block
        .iter()
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("Content-Length"))
        .and_then(|(_, value)| value.trim().parse::<usize>().ok())
        .unwrap_or(0);
    if content_length > MAX_BODY {
        return respond(&mut socket, "413 Payload Too Large", json!({"error": "too large"})).await;
    }

    let header_end = head.windows(4).position(|bytes| bytes == b"\r\n\r\n").map(|at| at + 4).unwrap_or(head.len());
    let mut body = head[header_end..].to_vec();
    while body.len() < content_length {
        let count = socket.read(&mut buffer).await?;
        if count == 0 {
            break;
        }
        body.extend_from_slice(&buffer[..count]);
    }
    body.truncate(content_length.min(body.len()));

    if method == "GET" && path == "/health" {
        return respond(&mut socket, "200 OK", json!({"ok": true, "service": "eternal-core-mcp", "port": endpoint.port})).await;
    }
    if method != "POST" || path != "/mcp" {
        return respond(&mut socket, "404 Not Found", json!({"error": "not found"})).await;
    }

    let authorization = header_block
        .iter()
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("Authorization"))
        .map(|(_, value)| value.trim().to_string())
        .unwrap_or_default();
    if !authorized(&authorization, &endpoint.token) {
        return respond(&mut socket, "401 Unauthorized", json!({"error": "unauthorized"})).await;
    }

    let message: Value = match serde_json::from_slice(&body) {
        Ok(value) => value,
        Err(_) => return respond(&mut socket, "400 Bad Request", rpc_error(Value::Null, -32700, "Parse error")).await,
    };

    // A notification (no reply expected by JSON-RPC) is answered with 202 and an empty body.
    if message.get("id").is_none() && message.get("method").is_some() {
        return respond_empty(&mut socket, "202 Accepted").await;
    }

    let reply = dispatch(&app, &message).await;
    respond(&mut socket, "200 OK", reply).await
}

/// Handle one JSON-RPC message and produce its reply.
async fn dispatch(app: &AppHandle, message: &Value) -> Value {
    let id = message.get("id").cloned().unwrap_or(Value::Null);
    let method = message.get("method").and_then(Value::as_str).unwrap_or_default();
    match method {
        "initialize" => json!({
            "jsonrpc": "2.0", "id": id,
            "result": {
                "protocolVersion": "2025-06-18",
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "eternal-core-mcp", "version": "0.1.0" }
            }
        }),
        "ping" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
        "tools/list" => {
            let tools = mcp_tools::list();
            let serialized = serde_json::to_value(tools).unwrap_or_else(|_| json!([]));
            json!({ "jsonrpc": "2.0", "id": id, "result": { "tools": serialized } })
        }
        "tools/call" => {
            let params = message.get("params").cloned().unwrap_or(Value::Null);
            let name = params.get("name").and_then(Value::as_str).unwrap_or_default().to_string();
            let arguments = params.get("arguments").cloned().unwrap_or(Value::Null);
            match mcp_tools::call(app, &name, arguments).await {
                Ok(result) => json!({
                    "jsonrpc": "2.0", "id": id,
                    "result": {
                        "content": [{ "type": "text", "text": serde_json::to_string(&result).unwrap_or_else(|_| "null".into()) }],
                        "isError": false
                    }
                }),
                Err(error) => json!({
                    "jsonrpc": "2.0", "id": id,
                    "result": {
                        "content": [{ "type": "text", "text": error }],
                        "isError": true
                    }
                }),
            }
        }
        other => rpc_error(id, -32601, &format!("Method not found: {}", strip_control(other, 80))),
    }
}

fn rpc_error(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// Constant-time-ish check of the Authorization header against the issued token.
fn authorized(header: &str, token: &str) -> bool {
    if token.is_empty() {
        return false;
    }
    let Some(presented) = header.strip_prefix("Bearer ") else { return false };
    let presented = presented.trim();
    if presented.len() != token.len() {
        return false;
    }
    presented.bytes().zip(token.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
}

fn strip_control(text: &str, max: usize) -> String {
    text.chars().filter(|ch| !ch.is_control()).take(max).collect()
}

/// A JSON response with a Content-Length and Connection: close.
async fn respond(socket: &mut TcpStream, status: &str, body: Value) -> std::io::Result<()> {
    let body = serde_json::to_vec(&body).unwrap_or_else(|_| b"{}".to_vec());
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    socket.write_all(head.as_bytes()).await?;
    socket.write_all(&body).await?;
    socket.flush().await
}

async fn respond_empty(socket: &mut TcpStream, status: &str) -> std::io::Result<()> {
    let head = format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    socket.write_all(head.as_bytes()).await
}

#[cfg(test)]
mod tests {
    #[test]
    fn bearer_is_checked_exactly() {
        let token = "abc123";
        assert!(super::authorized("Bearer abc123", token));
        assert!(!super::authorized("Bearer abc124", token));
        assert!(!super::authorized("abc123", token));
        assert!(!super::authorized("Bearer ", ""));
        assert!(!super::authorized("Bearer abc12", token));
    }

    #[test]
    fn unknown_method_is_a_jsonrpc_error() {
        // dispatch is async and needs an AppHandle; the shape is tested by construction.
        let error = super::rpc_error(serde_json::json!(1), -32601, "Method not found");
        assert_eq!(error["error"]["code"], -32601);
    }

    #[test]
    fn endpoint_is_written_in_the_data_folder() {
        let dir = std::env::temp_dir().join(format!("aster-mcp-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let endpoint = super::Endpoint { token: "t0ken".into(), port: 61939, network: false };
        let path = super::endpoint_path(&dir);
        assert_eq!(path, dir.join("mcp-endpoint.json"));
        super::write_endpoint(&path, &endpoint).unwrap();
        let written: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(written["port"], 61939);
        assert_eq!(written["url"], "http://127.0.0.1:61939/mcp");
        assert_eq!(written["token"], "t0ken");
        assert_eq!(written["network"], false);
        assert_eq!(written["networkUrl"], serde_json::Value::Null);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn status_has_the_fields_settings_reads() {
        let value = serde_json::to_value(super::McpStatus { enabled: true, listening: true, port: Some(61939),
            url: Some("http://127.0.0.1:61939/mcp".into()), token: Some("t0ken".into()), endpoint: Some("mcp-endpoint.json".into()), env_off: false, writes_allowed: true,
            network: false, loopback_url: Some("http://127.0.0.1:61939/mcp".into()), lan_url: None }).unwrap();
        assert_eq!(value["enabled"], true);
        assert_eq!(value["listening"], true);
        assert_eq!(value["port"], 61939);
        assert_eq!(value["url"], "http://127.0.0.1:61939/mcp");
        assert_eq!(value["token"], "t0ken");
        assert_eq!(value["envOff"], false);
        assert_eq!(value["writesAllowed"], true);
        assert_eq!(value["network"], false);
        assert_eq!(value["lanUrl"], serde_json::Value::Null);
        let off = serde_json::to_value(super::McpStatus::default()).unwrap();
        assert_eq!(off["listening"], false);
        assert_eq!(off["url"], serde_json::Value::Null);
        assert_eq!(off["writesAllowed"], false);
        assert_eq!(off["network"], false);
    }

    #[test]
    fn token_is_kept_across_restarts() {
        let dir = std::env::temp_dir().join(format!("aster-mcp-token-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = super::load_or_create_token(&dir).expect("a token");
        assert_eq!(first.len(), 48);
        let again = super::load_or_create_token(&dir).expect("the same token");
        assert_eq!(first, again, "a saved token must survive a restart so saved client keys keep working");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
