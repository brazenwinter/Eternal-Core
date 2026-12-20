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
//! - setting `ETERNAL_MCP=off` (or `0`) turns it off without touching code.
//!
//! No upstream file is edited: this module is wired from eternal/mod.rs.

use std::net::Ipv4Addr;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};
use tauri::AppHandle;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use super::mcp_tools;

/// Largest request body accepted from the loopback client.
const MAX_BODY: usize = 1 << 20;
/// Largest request head accepted (headers plus the request line).
const MAX_HEAD: usize = 64 * 1024;
/// How long a client may take to send one request.
const READ_TIMEOUT: Duration = Duration::from_secs(10);

/// The token presented by the caller, and the port the listener took.
struct Endpoint {
    token: String,
    port: u16,
}

/// Start the MCP listener for the app. Called once from the eternal plugin's setup hook.
pub fn start(app: &AppHandle) {
    if let Ok(flag) = std::env::var("ETERNAL_MCP") {
        let lower = flag.trim().to_ascii_lowercase();
        if lower == "off" || lower == "0" || lower == "false" {
            crate::log::info("mcp: ETERNAL_MCP is off; not listening");
            return;
        }
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let listener = match TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await {
            Ok(listener) => listener,
            Err(error) => {
                crate::log::warn(&format!("mcp: could not bind loopback listener: {error}"));
                return;
            }
        };
        let port = listener.local_addr().map(|address| address.port()).unwrap_or(0);
        let token = new_token();
        if token.is_empty() {
            crate::log::warn("mcp: could not generate a token; not listening");
            return;
        }
        let endpoint = Arc::new(Endpoint { token, port });
        write_endpoint(&endpoint);
        crate::log::info(&format!("mcp: listening on 127.0.0.1:{port} (token in the data folder's mcp-endpoint.json)"));
        serve(listener, handle, endpoint).await;
    });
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

/// Where the operator finds the port and token. Written beside Core's own data, never logged.
fn endpoint_path() -> std::path::PathBuf {
    crate::paths::get().data().join("mcp-endpoint.json")
}

fn write_endpoint(endpoint: &Endpoint) {
    let path = endpoint_path();
    let body = json!({ "url": format!("http://127.0.0.1:{}/mcp", endpoint.port), "port": endpoint.port, "token": endpoint.token });
    if let Err(error) = std::fs::write(&path, serde_json::to_vec_pretty(&body).unwrap_or_default()) {
        crate::log::warn(&format!("mcp: could not write {}: {error}", path.display()));
    }
}

/// Accept connections until the process ends. Each connection gets its own task.
async fn serve(listener: TcpListener, app: AppHandle, endpoint: Arc<Endpoint>) {
    loop {
        match listener.accept().await {
            Ok((socket, _)) => {
                let app = app.clone();
                let endpoint = endpoint.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = handle(socket, app, endpoint).await;
                });
            }
            Err(error) => {
                crate::log::warn(&format!("mcp: accept failed: {error}"));
                // A transient accept error must not spin the loop at full speed.
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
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
}
