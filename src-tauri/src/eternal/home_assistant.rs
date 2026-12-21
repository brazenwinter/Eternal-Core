//! Core 1.4.0, the Home Assistant bridge (Latveria). Core talks to Home Assistant itself, with the long-lived access
//! token the player types once in Settings › Home Assistant (kept in Windows' Credential Manager as "Core/ha-token",
//! never shown, logged or written anywhere else):
//!
//! - what Core shares goes to Home Assistant's REST API as a few entities (`sensor.core_playing`, `sensor.core_music`,
//!   `binary_sensor.core_streaming`, `binary_sensor.core_awake`, `sensor.core_controller`, `binary_sensor.core_video`)
//!   and `core_event` events (a game starting, a video starting, Core going to sleep);
//! - what Home Assistant may ask of Core comes over Home Assistant's own WebSocket API: Core subscribes to the
//!   `core_command` event and answers only the actions listed in `Command` (sleep, launch a game, toggle the mic
//!   mute, set the output volume, show the desktop, bring Core back). Nothing else is read. Security actions
//!   (locks, the garage, the alarm) don't exist here: Core can neither see nor send them.
//!
//! No port is opened on the PC: Core connects out to Home Assistant, like the Home Assistant app on a phone.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::AppHandle;

pub const TOKEN: &str = "ha-token";
const ENTITIES: [(&str, &str, &str); 6] = [
    ("sensor.core_playing", "Core playing", "mdi:gamepad-variant"),
    ("sensor.core_music", "Core music", "mdi:music"),
    ("binary_sensor.core_streaming", "Core streaming", "mdi:cast"),
    ("binary_sensor.core_awake", "Core awake", "mdi:television"),
    ("sensor.core_controller", "Core controller", "mdi:controller"),
    ("binary_sensor.core_video", "Core video", "mdi:movie-open"),
];
const EVENTS_OUT: [&str; 8] = ["game_started", "game_ended", "video_started", "video_ended", "music_started", "sleeping", "awake", "controller_connected"];
const EVENT_IN: &str = "core_command";

static GENERATION: AtomicU64 = AtomicU64::new(0);
static STATUS: Mutex<Status> = Mutex::new(Status { listening: false, error: None });

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Status { pub listening: bool, pub error: Option<String> }

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Test { pub ms: u64, pub name: Option<String>, pub version: Option<String> }

/// What Home Assistant may ask, and nothing more. `level` is only set for `volume` (0..100, clamped);
/// the fields an action doesn't use are None and are left out of the event.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Command {
    pub action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub game: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub level: Option<u8>,
}

/// The address as the player typed it: http or https, no sign-in in it, nothing after the host and port.
fn base(address: &str) -> Result<reqwest::Url, String> {
    let text = address.trim();
    let text = if text.contains("://") { text.to_owned() } else { format!("http://{text}") };
    let mut url = reqwest::Url::parse(&text).map_err(|_| "That address doesn't look right".to_owned())?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() {
        return Err("That address doesn't look right".into());
    }
    url.set_path("/");
    url.set_query(None);
    url.set_fragment(None);
    Ok(url)
}

fn token() -> Result<String, String> { super::vault::get(TOKEN).ok_or_else(|| "Add your access token first".to_owned()) }

fn client() -> reqwest::Client {
    reqwest::Client::builder().timeout(std::time::Duration::from_secs(8)).connect_timeout(std::time::Duration::from_secs(5))
        .user_agent("Core (Home Assistant bridge)").build().unwrap_or_default()
}

fn refused(status: reqwest::StatusCode) -> String {
    match status.as_u16() {
        401 | 403 => "Home Assistant didn't accept the token".into(),
        404 => "That isn't Home Assistant's address".into(),
        code => format!("Home Assistant answered {code}"),
    }
}

/// Reaches Home Assistant with the token: how long it took, its name ("Latveria") and version.
pub async fn test(address: &str) -> Result<Test, String> {
    let url = base(address)?;
    let token = token()?;
    let started = std::time::Instant::now();
    let response = client().get(url.join("api/").map_err(|_| "That address doesn't look right")?).bearer_auth(&token).send().await
        .map_err(|_| "Home Assistant didn't answer".to_owned())?;
    if !response.status().is_success() { return Err(refused(response.status())); }
    let ms = started.elapsed().as_millis() as u64;
    let config: Option<Value> = match client().get(url.join("api/config").map_err(|_| "That address doesn't look right")?).bearer_auth(&token).send().await {
        Ok(response) if response.status().is_success() => response.json().await.ok(),
        _ => None,
    };
    let field = |name: &str| config.as_ref().and_then(|config| config.get(name)).and_then(Value::as_str).map(|text| text.chars().take(80).collect::<String>());
    Ok(Test { ms, name: field("location_name"), version: field("version") })
}

/// One entity's state, as Core shares it. Only Core's own entities; `attributes` is a flat object of short values.
pub async fn publish(address: &str, entity: &str, state: &str, attributes: Value) -> Result<(), String> {
    let (id, name, icon) = ENTITIES.iter().find(|(id, _, _)| *id == entity).copied().ok_or("Not one of Core's entities")?;
    let url = base(address)?.join(&format!("api/states/{id}")).map_err(|_| "That address doesn't look right")?;
    let mut attributes = match attributes { Value::Object(map) => map, _ => serde_json::Map::new() };
    attributes.retain(|key, value| key.len() <= 40 && match value {
        Value::String(text) => text.len() <= 300,
        Value::Number(_) | Value::Bool(_) | Value::Null => true,
        _ => false,
    });
    attributes.truncate_to(16);
    attributes.insert("friendly_name".into(), name.into());
    attributes.insert("icon".into(), icon.into());
    let state: String = state.chars().filter(|c| !c.is_control()).take(250).collect();
    let response = client().post(url).bearer_auth(token()?).json(&json!({ "state": state, "attributes": attributes })).send().await
        .map_err(|_| "Home Assistant didn't answer".to_owned())?;
    if response.status().is_success() { Ok(()) } else { Err(refused(response.status())) }
}

/// A `core_event` event (a game starting, Core going to sleep), for Home Assistant's automations.
pub async fn fire(address: &str, kind: &str, data: Value) -> Result<(), String> {
    if !EVENTS_OUT.contains(&kind) { return Err("Not one of Core's events".into()); }
    let url = base(address)?.join("api/events/core_event").map_err(|_| "That address doesn't look right")?;
    let mut body = serde_json::Map::new();
    if let Value::Object(map) = data {
        for (key, value) in map.into_iter().take(8) {
            if key.len() <= 40 && matches!(&value, Value::String(text) if text.len() <= 300) { body.insert(key, value); }
        }
    }
    body.insert("type".into(), kind.into());
    let response = client().post(url).bearer_auth(token()?).json(&Value::Object(body)).send().await
        .map_err(|_| "Home Assistant didn't answer".to_owned())?;
    if response.status().is_success() { Ok(()) } else { Err(refused(response.status())) }
}

trait Truncate { fn truncate_to(&mut self, count: usize); }
impl Truncate for serde_json::Map<String, Value> {
    fn truncate_to(&mut self, count: usize) {
        let extra: Vec<String> = self.keys().skip(count).cloned().collect();
        for key in extra { self.remove(&key); }
    }
}

/// Reads one `core_command` event's data into an action Core answers, or None.
fn command(data: &Value) -> Option<Command> {
    let action = data.get("action")?.as_str()?.trim();
    match action {
        "sleep" => Some(Command { action: "sleep".into(), game: None, level: None }),
        "launch" => {
            let game = data.get("game")?.as_str()?.trim();
            (!game.is_empty() && game.len() <= 200 && !game.chars().any(char::is_control))
                .then(|| Command { action: "launch".into(), game: Some(game.to_owned()), level: None })
        }
        "mute" | "show_desktop" | "restore_core" => Some(Command { action: action.into(), game: None, level: None }),
        // `volume` must carry a number: "volume" alone (or "volume": null/"loud") is ignored rather than
        // guessing a level. The level is rounded, and anything outside 0..100 is clamped to the range.
        "volume" => {
            let level = data.get("level")?.as_f64()?;
            level.is_finite().then(|| Command { action: "volume".into(), game: None, level: Some(level.round().clamp(0.0, 100.0) as u8) })
        }
        _ => None,
    }
}

fn set_status(listening: bool, error: Option<String>) {
    if let Ok(mut status) = STATUS.lock() { *status = Status { listening, error }; }
}

pub fn status() -> Status { STATUS.lock().map(|status| status.clone()).unwrap_or(Status { listening: false, error: None }) }

/// Stops listening (Home Assistant turned off in Settings, or a new address).
pub fn stop() {
    GENERATION.fetch_add(1, Ordering::SeqCst);
    set_status(false, None);
}

/// Listens for `core_command` until `stop` or a new `listen`; reconnects by itself when the connection drops.
pub fn listen(app: AppHandle, address: &str) -> Result<(), String> {
    let url = base(address)?;
    token()?;
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    #[cfg(windows)]
    tauri::async_runtime::spawn(async move {
        let mut wait = 5u64;
        while GENERATION.load(Ordering::SeqCst) == generation {
            match socket::session(&app, &url, generation).await {
                Ok(()) => wait = 5,
                Err(error) => {
                    set_status(false, Some(error.clone()));
                    if error == socket::REFUSED { break; }
                }
            }
            if GENERATION.load(Ordering::SeqCst) != generation { break; }
            tokio::time::sleep(std::time::Duration::from_secs(wait)).await;
            wait = (wait * 2).min(120);
        }
    });
    #[cfg(not(windows))]
    { let _ = (app, url, generation); }
    Ok(())
}

/// Whether a game stream (Sunshine or Apollo, to Moonlight) is on: the host runs and its log's last word on a client
/// is "connected". None when neither host is installed.
pub fn streaming() -> Option<bool> {
    use std::io::{Read, Seek, SeekFrom};
    let programs = std::env::var_os("ProgramFiles").map(std::path::PathBuf::from)?;
    let mut found = false;
    for (host, exe) in [("Sunshine", "sunshine.exe"), ("Apollo", "sunshine.exe")] {
        let log = programs.join(host).join("config").join("sunshine.log");
        let Ok(mut file) = std::fs::File::open(&log) else { continue };
        found = true;
        if !super::procs::running(exe) { continue; }
        let length = file.metadata().map(|meta| meta.len()).unwrap_or(0);
        let _ = file.seek(SeekFrom::Start(length.saturating_sub(256 * 1024)));
        let mut tail = Vec::new();
        if file.take(256 * 1024).read_to_end(&mut tail).is_err() { continue; }
        let text = String::from_utf8_lossy(&tail);
        let connected = text.rfind("CLIENT CONNECTED");
        let disconnected = text.rfind("CLIENT DISCONNECTED");
        if connected.is_some_and(|at| disconnected.is_none_or(|gone| at > gone)) { return Some(true); }
    }
    found.then_some(false)
}

#[cfg(windows)]
mod socket {
    use super::*;
    use futures::{SinkExt, StreamExt};
    use tauri::Emitter;
    use tokio_tungstenite::tungstenite::{protocol::WebSocketConfig, Message};

    pub const REFUSED: &str = "Home Assistant didn't accept the token";

    async fn next(socket: &mut tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>) -> Option<Value> {
        loop {
            match tokio::time::timeout(std::time::Duration::from_secs(20), socket.next()).await {
                Ok(Some(Ok(Message::Text(text)))) => return serde_json::from_str(&text).ok(),
                Ok(Some(Ok(Message::Close(_)))) | Ok(None) | Ok(Some(Err(_))) => return None,
                Ok(Some(Ok(_))) => continue,
                Err(_) => return Some(json!({ "type": "idle" })),
            }
        }
    }

    pub async fn session(app: &AppHandle, url: &reqwest::Url, generation: u64) -> Result<(), String> {
        let mut address = url.clone();
        let scheme = if url.scheme() == "https" { "wss" } else { "ws" };
        address.set_scheme(scheme).map_err(|_| "That address doesn't look right".to_owned())?;
        address.set_path("/api/websocket");
        let config = WebSocketConfig::default().max_message_size(Some(1 << 20)).max_frame_size(Some(1 << 20));
        let connected = tokio::time::timeout(std::time::Duration::from_secs(10),
            tokio_tungstenite::connect_async_with_config(address.as_str(), Some(config), false)).await;
        let Ok(Ok((mut socket, _))) = connected else { return Err("Home Assistant didn't answer".into()) };
        // auth_required, then the token, then auth_ok.
        let first = next(&mut socket).await.ok_or("Home Assistant didn't answer")?;
        if first.get("type").and_then(Value::as_str) != Some("auth_required") { return Err("That isn't Home Assistant's address".into()); }
        let token = token()?;
        socket.send(Message::text(json!({ "type": "auth", "access_token": token }).to_string())).await.map_err(|_| "Home Assistant didn't answer".to_owned())?;
        drop(token);
        let answer = next(&mut socket).await.ok_or("Home Assistant didn't answer")?;
        if answer.get("type").and_then(Value::as_str) != Some("auth_ok") { return Err(REFUSED.into()); }
        socket.send(Message::text(json!({ "id": 1, "type": "subscribe_events", "event_type": EVENT_IN }).to_string())).await
            .map_err(|_| "Home Assistant didn't answer".to_owned())?;
        set_status(true, None);
        crate::log::info("[core] home assistant: listening");
        let mut ping = 100u64;
        loop {
            if GENERATION.load(Ordering::SeqCst) != generation { let _ = socket.close(None).await; return Ok(()); }
            let Some(message) = next(&mut socket).await else { set_status(false, None); return Err("The connection to Home Assistant dropped".into()) };
            match message.get("type").and_then(Value::as_str) {
                Some("event") => {
                    let event = message.get("event").cloned().unwrap_or(Value::Null);
                    if event.get("event_type").and_then(Value::as_str) != Some(EVENT_IN) { continue; }
                    match event.get("data").and_then(command) {
                        Some(command) => {
                            crate::log::info(&format!("[core] home assistant: asked to {}", command.action));
                            let _ = app.emit("core-ha-command", command);
                        }
                        None => crate::log::info("[core] home assistant: ignored a core_command Core doesn't answer"),
                    }
                }
                Some("idle") => {
                    // Keeps the connection alive through routers that drop quiet ones.
                    ping += 1;
                    let _ = socket.send(Message::text(json!({ "id": ping, "type": "ping" }).to_string())).await;
                }
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_listed_actions_are_answered() {
        let plain = |action: &str| Some(Command { action: action.into(), game: None, level: None });
        assert_eq!(command(&json!({"action": "sleep"})), plain("sleep"));
        assert_eq!(command(&json!({"action": "launch", "game": "Starfield"})).and_then(|c| c.game), Some("Starfield".into()));
        assert_eq!(command(&json!({"action": "launch"})), None);
        assert_eq!(command(&json!({"action": "unlock", "entity": "lock.front_door"})), None);
        assert_eq!(command(&json!({"action": "open_garage"})), None);
        // Core 2.1.0 (Eternal): the mic, the volume, the desktop and Core back in front.
        assert_eq!(command(&json!({"action": "mute"})), plain("mute"));
        assert_eq!(command(&json!({"action": "show_desktop"})), plain("show_desktop"));
        assert_eq!(command(&json!({"action": "restore_core"})), plain("restore_core"));
        // `volume` needs a level: a number 0..100, rounded and clamped; nothing guessed when it's missing.
        assert_eq!(command(&json!({"action": "volume", "level": 30})).and_then(|c| c.level), Some(30));
        assert_eq!(command(&json!({"action": "volume", "level": 30})).map(|c| c.action), Some("volume".into()));
        assert_eq!(command(&json!({"action": "volume", "level": 150})).and_then(|c| c.level), Some(100));
        assert_eq!(command(&json!({"action": "volume", "level": -5})).and_then(|c| c.level), Some(0));
        assert_eq!(command(&json!({"action": "volume", "level": 42.6})).and_then(|c| c.level), Some(43));
        assert_eq!(command(&json!({"action": "volume", "level": "loud"})), None);
        assert_eq!(command(&json!({"action": "volume", "level": null})), None);
        assert_eq!(command(&json!({"action": "volume"})), None);
        // An unknown action is still ignored, whatever else the event carries.
        assert_eq!(command(&json!({"action": "format_disk", "level": 50, "game": "x"})), None);
    }

    #[test]
    fn addresses_carry_no_sign_in() {
        assert_eq!(base("homeassistant.local:8123").unwrap().as_str(), "http://homeassistant.local:8123/");
        assert_eq!(base("https://ha.example.com/lovelace/0?x=1").unwrap().as_str(), "https://ha.example.com/");
        assert!(base("http://user:pass@ha.local").is_err());
        assert!(base("ftp://ha.local").is_err());
    }
}
