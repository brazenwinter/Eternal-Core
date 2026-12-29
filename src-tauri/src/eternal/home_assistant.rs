//! Core 1.4.0, the Home Assistant bridge (Latveria). Core talks to Home Assistant itself, with the long-lived access
//! token the player types once in Settings › Home Assistant (kept in Windows' Credential Manager as "Core/ha-token",
//! never shown, logged or written anywhere else):
//!
//! - what Core shares goes to Home Assistant's REST API as a few entities (`sensor.core_playing`, `sensor.core_music`,
//!   `binary_sensor.core_streaming`, `binary_sensor.core_awake`, `sensor.core_controller`, `binary_sensor.core_video`)
//!   and `core_event` events (a game starting, a video starting, Core going to sleep);
//! - what Home Assistant may ask of Core comes over Home Assistant's own WebSocket API: Core subscribes to the
//!   `core_command` event and answers only the actions listed in `Command` (sleep, launch a game). Nothing else is
//!   read. Security actions (locks, the garage, the alarm) don't exist here: Core never sends them.
//! - Core 3.2.0, ask from anywhere (board M32Anywhere): the allowlist grows to open and resume games, play, pause and
//!   skip, volume and mute, search and an answer to Core's own question ("Shall I suspend it first?"), each behind its own
//!   switch in Settings › Home Assistant › What home may ask (the page decides; `command` only reads). An ask may carry a
//!   short `id`; Core's answer goes back as a `core_event` of type `reply` with the same id, so Jarvis can say it on the
//!   phone. A lock, the garage or the alarm, by action or in the words, reads as `refused`: Core answers "that one needs
//!   your tap" and does nothing else.
//! - Core 2.1.0 (Eternal fork): the fork's own asks stay — `mic_mute` (Core's microphone, not the output), `show_desktop`
//!   and `restore_core`. 3.2.0 gives `mute` to the output, so the microphone gets its own action name here.
//! - Core 2.5.0, the Jarvis hub: Core reads only what he labels "Core" (`hub`), may ask for a short list of services on
//!   those (`home_call`), and on a lock, the garage or the alarm only asks Latveria's phone-confirm script (`home_confirm`).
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
const EVENTS_OUT: [&str; 9] = ["game_started", "game_ended", "video_started", "video_ended", "music_started", "sleeping", "awake", "controller_connected",
    "reply"]; // 3.2.0: Core's answer to an ask from home (id, kind, result, text)
const EVENT_IN: &str = "core_command";

static GENERATION: AtomicU64 = AtomicU64::new(0);
static STATUS: Mutex<Status> = Mutex::new(Status { listening: false, error: None });

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Status { pub listening: bool, pub error: Option<String> }

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Test { pub ms: u64, pub name: Option<String>, pub version: Option<String> }

/// What Home Assistant may ask, and nothing more. 3.2.0: `id` (the ask's own, echoed in the reply), `from` ("phone", or a
/// room such as "kitchen"), `words` (search), `level` (volume 0 to 100), `step` (volume up or down, in points), `on`
/// (mute), `media` (play, pause, toggle, next, previous), `yes` (the answer to Core's question). The Eternal fork adds
/// `mic_mute`, `show_desktop` and `restore_core`, which carry none of these fields.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Command {
    pub action: String,
    pub game: Option<String>,
    #[serde(default)] pub id: Option<String>,
    #[serde(default)] pub from: Option<String>,
    #[serde(default)] pub words: Option<String>,
    #[serde(default)] pub level: Option<u8>,
    #[serde(default)] pub step: Option<i8>,
    #[serde(default)] pub on: Option<bool>,
    #[serde(default)] pub media: Option<String>,
    #[serde(default)] pub yes: Option<bool>,
}

/// The address as the player typed it: http or https, no sign-in in it, nothing after the host and port.
pub(crate) fn base(address: &str) -> Result<reqwest::Url, String> {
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

pub(crate) fn token() -> Result<String, String> { super::vault::get(TOKEN).ok_or_else(|| "Add your access token first".to_owned()) }

pub(crate) fn client() -> reqwest::Client {
    reqwest::Client::builder().timeout(std::time::Duration::from_secs(8)).connect_timeout(std::time::Duration::from_secs(5))
        .user_agent("Core (Home Assistant bridge)").build().unwrap_or_default()
}

pub(crate) fn refused(status: reqwest::StatusCode) -> String {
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

/// Actions that reach for a lock, the garage or the alarm. Core never does them; it answers "that one needs your tap".
const SECURITY_ACTIONS: [&str; 14] = ["lock", "unlock", "open_garage", "close_garage", "garage", "arm", "arm_away", "arm_home", "arm_night",
    "disarm", "alarm", "open_door", "door", "open_gate"];

/// A short text from the event: no control characters, trimmed, at most `most` characters (None if empty or longer).
fn text_field(data: &Value, key: &str, most: usize) -> Option<String> {
    let text = data.get(key)?.as_str()?.trim();
    (!text.is_empty() && text.chars().count() <= most && !text.chars().any(char::is_control)).then(|| text.to_owned())
}

/// The ask's id, echoed in Core's reply: letters, digits, `-` and `_`, at most 40.
fn ask_id(data: &Value) -> Option<String> {
    let id = data.get("id")?.as_str()?.trim();
    (!id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))).then(|| id.to_owned())
}

/// Where he asked from: "phone", or a room ("kitchen", "living room"). Lower case letters and spaces, at most 20.
fn ask_from(data: &Value) -> Option<String> {
    let from = data.get("from")?.as_str()?.trim().to_ascii_lowercase();
    (!from.is_empty() && from.len() <= 20 && from.chars().all(|c| c.is_ascii_lowercase() || c == ' ')).then_some(from)
}

/// Reads one `core_command` event's data into an action Core answers, or None. 3.2.0: an action Core doesn't know, from
/// an ask that carries an id, reads as "unknown" so home hears an answer instead of waiting; a lock, the garage or the
/// alarm reads as "refused", by its action or in its words.
fn command(data: &Value) -> Option<Command> {
    let raw = data.get("action")?.as_str()?.trim().to_ascii_lowercase();
    let id = ask_id(data);
    let from = ask_from(data);
    let base = |action: &str| Command { action: action.into(), id: id.clone(), from: from.clone(), ..Command::default() };
    if SECURITY_ACTIONS.contains(&raw.as_str()) || raw.contains("lock") || raw.contains("garage") || raw.contains("alarm") {
        return Some(base("refused"));
    }
    let named = |key: &str| text_field(data, key, 200);
    let said_security = |text: &Option<String>| text.as_deref().is_some_and(security_ask);
    match raw.as_str() {
        "sleep" => Some(base("sleep")),
        // Eternal fork: the microphone and the desktop are not output mute and not an ask from home about media.
        // `mic_mute` toggles Core's own microphone through mic_state/mic_mute; the fork's old `mute` meant this, but
        // upstream 3.2.0 gives `mute` to the output, so the microphone is named here. `show_desktop` steps Core aside,
        // `restore_core` brings it back.
        "mic_mute" | "show_desktop" | "restore_core" => Some(base(&raw)),
        "launch" | "open" => {
            let game = named("game")?;
            if said_security(&Some(game.clone())) { return Some(base("refused")); }
            Some(Command { game: Some(game), ..base("launch") })
        }
        "resume" => {
            let game = named("game");
            if said_security(&game) { return Some(base("refused")); }
            Some(Command { game, ..base("resume") })
        }
        "media" | "play" | "pause" | "play_pause" | "toggle" | "next" | "previous" | "skip" => {
            let wanted = if raw == "media" { text_field(data, "media", 20).or_else(|| text_field(data, "do", 20))?.to_ascii_lowercase() } else { raw.clone() };
            let media = match wanted.as_str() {
                "play" => "play", "pause" => "pause", "toggle" | "play_pause" => "toggle", "next" | "skip" => "next", "previous" | "back" => "previous",
                _ => return id.is_some().then(|| base("unknown")),
            };
            Some(Command { media: Some(media.into()), ..base("media") })
        }
        "volume" => {
            let level = data.get("level").and_then(Value::as_f64).filter(|n| n.is_finite() && (0.0..=100.0).contains(n)).map(|n| n.round() as u8);
            let step = match data.get("step") {
                Some(Value::String(text)) if text.eq_ignore_ascii_case("up") => Some(10),
                Some(Value::String(text)) if text.eq_ignore_ascii_case("down") => Some(-10),
                Some(Value::Number(n)) => n.as_f64().filter(|n| n.is_finite()).map(|n| n.round().clamp(-50.0, 50.0) as i8).filter(|n| *n != 0),
                _ => None,
            };
            if level.is_none() && step.is_none() { return id.is_some().then(|| base("unknown")); }
            Some(Command { level, step: if level.is_some() { None } else { step }, ..base("volume") })
        }
        "mute" | "unmute" => {
            let on = if raw == "unmute" { false } else { data.get("on").and_then(Value::as_bool).unwrap_or(true) };
            Some(Command { on: Some(on), ..base("mute") })
        }
        "search" => {
            let words = named("words").or_else(|| named("query"))?;
            if said_security(&Some(words.clone())) { return Some(base("refused")); }
            Some(Command { words: Some(words), ..base("search") })
        }
        "answer" => Some(Command { yes: Some(data.get("yes").and_then(Value::as_bool)?), ..base("answer") }),
        _ => id.is_some().then(|| base("unknown")),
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

// ——— Jarvis at home (Core 2.2.0, the owner's call 21 Dec: "Yes, one brain at home") ———
//
// Core has no model of its own: holding Y sends the words to Home Assistant's conversation API, naming the Jarvis agent,
// with a short line about what's on screen. Words that reach for a lock, a door, the garage or the alarm are refused
// here as well as in the frontend (src/eternal/jarvis/homeRules.ts): those stay on the phone, with confirmation.
// Neither the words nor the answer are logged.

pub const SECURITY: &str = "security";

/// One conversation agent, as Home Assistant lists it.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Agent { pub id: String, pub name: String }

/// One Assist pipeline and its conversation agent. `voice` (2.3.0) stays in Rust: what home speaks with.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Pipeline {
    pub id: String,
    pub name: String,
    pub agent: Option<String>,
    #[serde(skip)]
    pub voice: Option<Voice>,
}

/// The text-to-speech an Assist pipeline speaks with: its engine (an entity like `tts.home_assistant_cloud`, or an
/// older platform name like `cloud`), language and voice, as Home Assistant's pipeline settings hold them.
#[derive(Clone, Debug, PartialEq)]
pub struct Voice { pub engine: String, pub language: Option<String>, pub voice: Option<String> }

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Assistants { pub agents: Vec<Agent>, pub pipelines: Vec<Pipeline>, pub preferred: Option<String> }

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Reply { pub speech: String, pub conversation_id: Option<String>, pub failed: bool, pub ms: u64,
    /// Core 3.2.0 (M32Natural): home's assistant asked something back and waits for the answer (Home Assistant's
    /// `continue_conversation`), so Core keeps the mic open for four seconds after he speaks.
    pub asks_back: bool }

/// Core 3.2.0: whether Home Assistant says its assistant is waiting for an answer (`continue_conversation`, 2025.4 and later).
fn asks_back(body: &Value) -> bool { body.get("continue_conversation").and_then(Value::as_bool).unwrap_or(false) }

fn short(value: Option<&Value>, length: usize) -> Option<String> {
    let text: String = value?.as_str()?.chars().filter(|c| !c.is_control()).take(length).collect();
    let text = text.trim().to_owned();
    (!text.is_empty()).then_some(text)
}

/// `conversation/agent/list`'s result.
fn read_agents(result: &Value) -> Vec<Agent> {
    result.get("agents").and_then(Value::as_array).map(|list| list.iter().filter_map(|agent| Some(Agent {
        id: short(agent.get("id"), 120)?, name: short(agent.get("name"), 80)?,
    })).take(40).collect()).unwrap_or_default()
}

/// `assist_pipeline/pipeline/list`'s result: the pipelines and the preferred one's id.
fn read_pipelines(result: &Value) -> (Vec<Pipeline>, Option<String>) {
    let list: Vec<Pipeline> = result.get("pipelines").and_then(Value::as_array).map(|list| list.iter().filter_map(|pipeline| Some(Pipeline {
        id: short(pipeline.get("id"), 120)?, name: short(pipeline.get("name"), 80)?, agent: short(pipeline.get("conversation_engine"), 120),
        voice: short(pipeline.get("tts_engine"), 120).filter(|engine| agent_ok(engine)).map(|engine| Voice {
            engine, language: short(pipeline.get("tts_language"), 40), voice: short(pipeline.get("tts_voice"), 120),
        }),
    })).take(40).collect()).unwrap_or_default();
    (list, short(result.get("preferred_pipeline"), 120))
}

/// An agent id as Home Assistant writes them ("conversation.latveria", or a config entry's id).
fn agent_ok(id: &str) -> bool {
    !id.is_empty() && id.len() <= 120 && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn fold(text: &str) -> String {
    let mut out = String::from(" ");
    let mut gap = true;
    for c in text.chars().flat_map(char::to_lowercase) {
        if c == '\'' || c == '\u{2019}' { continue; }
        if c.is_ascii_alphanumeric() { out.push(c); gap = false; } else if !gap { out.push(' '); gap = true; }
    }
    let mut out = out.trim_end().to_owned();
    out.push(' ');
    out
}

fn has(text: &str, words: &[&str]) -> bool { words.iter().any(|word| text.contains(&format!(" {word} "))) }

/// The frontend's `securityAsk`, word for word: the words reach for a lock, a door, the garage or the alarm.
pub fn security_ask(words: &str) -> bool {
    const GARAGE: [&str; 4] = ["garage", "garages", "garage door", "carport"];
    const ALARM: [&str; 6] = ["alarm", "alarms", "security", "alarm system", "security system", "alarmo"];
    const ALARM_ACTS: [&str; 23] = ["arm", "arms", "armed", "arming", "disarm", "disarms", "disarmed", "disarming", "set", "turn", "switch",
        "activate", "deactivate", "enable", "disable", "silence", "off", "on", "stop", "start", "reset", "trigger", "is"];
    const ARM_TARGETS: [&str; 11] = ["house", "home", "system", "away", "night", "stay", "vacation", "everything", "perimeter", "zones", "zone"];
    const DOORS: [&str; 15] = ["door", "doors", "front door", "back door", "side door", "deadbolt", "deadbolts", "smart lock", "smart locks",
        "the gate", "front gate", "driveway gate", "garden gate", "porch door", "patio door"];
    const LOCK_ACTS: [&str; 21] = ["lock", "locks", "locked", "locking", "unlock", "unlocks", "unlocked", "unlocking", "open", "opens", "opened",
        "opening", "close", "closes", "closed", "closing", "shut", "secure", "bolt", "unbolt", "let"];
    const LOCK_VERBS: [&str; 6] = ["lock", "unlock", "locked", "unlocked", "locking", "unlocking"];
    const HOUSE: [&str; 5] = ["house", "home", "up", "the place", "the doors"];
    const LOCK_NOUNS: [&str; 5] = ["locks", "the lock", "the locks", "door lock", "door locks"];
    const LOCK_NOUN_ACTS: [&str; 12] = ["unlock", "unlocked", "locked", "open", "opened", "close", "closed", "shut", "secure", "check", "status", "are"];
    let text = fold(words);
    if text.trim().is_empty() { return false; }
    has(&text, &GARAGE)
        || (has(&text, &ALARM) && (has(&text, &ALARM_ACTS) || has(&text, &["status"])))
        || (has(&text, &["arm", "disarm"]) && has(&text, &ARM_TARGETS))
        || (has(&text, &DOORS) && has(&text, &LOCK_ACTS))
        || (has(&text, &LOCK_VERBS) && has(&text, &HOUSE))
        || (has(&text, &LOCK_NOUNS) && has(&text, &LOCK_NOUN_ACTS))
}

/// The answer's spoken text and whether Home Assistant called it an error.
fn read_reply(body: &Value) -> Option<(String, Option<String>, bool)> {
    let response = body.get("response")?;
    let speech = response.get("speech")?;
    let text = speech.get("plain").and_then(|plain| plain.get("speech"))
        .or_else(|| speech.get("ssml").and_then(|ssml| ssml.get("speech")))?.as_str()?;
    let text: String = text.chars().filter(|c| !c.is_control() || *c == '\n').take(1200).collect();
    let failed = response.get("response_type").and_then(Value::as_str) == Some("error");
    Some((text.trim().to_owned(), short(body.get("conversation_id"), 120), failed))
}

/// Asks Jarvis at home: `words` as heard, `context` the short line about the screen (left out for Home Assistant's own
/// assistant), `agent` the assistant to name. Since 2.3.0 home gets 30 s (an AI agent with tool calls often needs more
/// than 8); the frontend then falls back to the TV's own answer and says so.
pub async fn ask(address: &str, words: &str, context: Option<&str>, agent: Option<&str>, conversation: Option<&str>) -> Result<Reply, String> {
    let words: String = words.chars().filter(|c| !c.is_control()).take(500).collect();
    let words = words.trim();
    if words.is_empty() { return Err("Nothing to ask".into()); }
    if security_ask(words) { return Err(SECURITY.into()); }
    let url = base(address)?.join("api/conversation/process").map_err(|_| "That address doesn't look right")?;
    let context: Option<String> = context.map(|text| text.chars().filter(|c| !c.is_control()).take(400).collect::<String>())
        .filter(|text| !text.trim().is_empty());
    let text = match &context { Some(line) => format!("{words}\n\n(Core, on the TV: {line})"), None => words.to_owned() };
    let mut body = serde_json::Map::new();
    body.insert("text".into(), text.into());
    if let Some(agent) = agent.filter(|id| agent_ok(id)) { body.insert("agent_id".into(), agent.into()); }
    if let Some(id) = conversation.filter(|id| agent_ok(id)) { body.insert("conversation_id".into(), id.into()); }
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(31)).connect_timeout(std::time::Duration::from_secs(4))
        .user_agent("Core (Jarvis)").build().unwrap_or_default();
    let started = std::time::Instant::now();
    let response = client.post(url).bearer_auth(token()?).json(&Value::Object(body)).send().await
        .map_err(|error| {
            let why = if error.is_timeout() { "no answer in 30 s" } else if error.is_connect() { "couldn't connect" } else { "the request failed" };
            crate::log::warn(&format!("[core:jarvis] home didn't answer: {why} after {} ms", started.elapsed().as_millis()));
            "Home Assistant didn't answer".to_owned()
        })?;
    if !response.status().is_success() {
        crate::log::warn(&format!("[core:jarvis] home answered HTTP {}", response.status().as_u16()));
        return Err(refused(response.status()));
    }
    let answer: Value = response.json().await.map_err(|_| "Home Assistant's answer didn't read".to_owned())?;
    let (speech, conversation_id, failed) = read_reply(&answer).ok_or("Home Assistant's answer didn't read")?;
    let ms = started.elapsed().as_millis() as u64;
    let back = !failed && asks_back(&answer);
    crate::log::info(&format!("[core:jarvis] home answered in {ms} ms{}{}", if failed { " (an error)" } else { "" }, if back { ", and asks back" } else { "" }));
    Ok(Reply { speech, conversation_id, failed, ms, asks_back: back })
}

// ——— Jarvis's voice (Core 2.3.0, the owner's answer 22 Dec: "your home's voice, through Home Assistant") ———
//
// Home's answer is spoken by Home Assistant's own text-to-speech, with the engine, language and voice of the Assist
// pipeline that answers (the house's Jarvis voice), and played by Core. Without a voice at home Core shows the text
// only; Windows' own voice is never used. The words, the audio's address (it holds a cache key) and the token are
// never logged.

/// What home said, as audio: its type ("audio/mpeg") and the bytes in base64, for the frontend to play.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Spoken { pub mime: String, pub audio: String, pub ms: u64 }

/// Which pipeline's voice speaks for `agent`: a pipeline whose conversation agent it is (one named Jarvis first),
/// else a pipeline named Jarvis, else the house's preferred one. Only pipelines with a text-to-speech engine count.
pub fn pick_voice(pipelines: &[Pipeline], preferred: Option<&str>, agent: Option<&str>) -> Option<Voice> {
    let named_jarvis = |pipeline: &Pipeline| fold(&pipeline.name).contains(" jarvis ");
    let voiced: Vec<&Pipeline> = pipelines.iter().filter(|pipeline| pipeline.voice.is_some()).collect();
    let agent = agent.filter(|id| !id.is_empty());
    let mine: Vec<&Pipeline> = voiced.iter().copied().filter(|pipeline| agent.is_some() && pipeline.agent.as_deref() == agent).collect();
    let chosen: Option<&Pipeline> = mine.iter().copied().find(|pipeline| named_jarvis(*pipeline))
        .or_else(|| mine.first().copied())
        .or_else(|| voiced.iter().copied().find(|pipeline| named_jarvis(*pipeline)))
        .or_else(|| voiced.iter().copied().find(|pipeline| Some(pipeline.id.as_str()) == preferred));
    chosen.and_then(|pipeline| pipeline.voice.clone())
}

/// The audio's path on Home Assistant from `tts_get_url`'s answer: only Home Assistant's own `/api/tts_proxy/`, so the
/// request (with the token) never goes anywhere but the address the player typed.
fn audio_path(answer: &Value) -> Option<String> {
    let from_path = answer.get("path").and_then(Value::as_str).map(str::to_owned);
    let from_url = answer.get("url").and_then(Value::as_str).and_then(|url| reqwest::Url::parse(url).ok()).map(|url| url.path().to_owned());
    [from_path, from_url].into_iter().flatten()
        .find(|path| path.starts_with("/api/tts_proxy/") && !path.contains("..") && path.len() <= 300
            && path.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '_' | '-' | '.')))
}

static VOICE: Mutex<Option<(String, Option<Voice>, std::time::Instant)>> = Mutex::new(None);
const VOICE_KEEP: std::time::Duration = std::time::Duration::from_secs(600);
const AUDIO_MAX: usize = 8 * 1024 * 1024;

/// Home's voice for `agent`: looked up over the WebSocket at most every ten minutes.
async fn voice_for(address: &str, agent: &str) -> Result<Option<Voice>, String> {
    // The lock is let go before any await (the command's future must be Send).
    let cached: Option<Option<Voice>> = VOICE.lock().ok().and_then(|cached| cached.as_ref()
        .filter(|(for_agent, _, at)| for_agent == agent && at.elapsed() < VOICE_KEEP).map(|(_, voice, _)| voice.clone()));
    if let Some(voice) = cached { return Ok(voice); }
    let found = assistants(address).await?;
    let voice = pick_voice(&found.pipelines, found.preferred.as_deref(), Some(agent));
    match &voice {
        Some(voice) => crate::log::info(&format!("[core:jarvis] home's voice: {} ({}{})", voice.engine,
            voice.language.as_deref().unwrap_or("its own language"), if voice.voice.is_some() { ", a chosen voice" } else { "" })),
        None => crate::log::info("[core:jarvis] home has no voice: no Assist pipeline has text-to-speech, so Jarvis answers in text"),
    }
    if let Ok(mut cached) = VOICE.lock() { *cached = Some((agent.to_owned(), voice.clone(), std::time::Instant::now())); }
    Ok(voice)
}

/// Home says `text` out loud in its own voice: `tts_get_url` with the pipeline's engine, language and voice, then the
/// audio from Home Assistant's `/api/tts_proxy/`. None when home has no voice (the frontend then shows text only).
pub async fn speak(address: &str, text: &str, agent: Option<&str>) -> Result<Option<Spoken>, String> {
    use base64::Engine as _;
    let text: String = text.chars().filter(|c| !c.is_control() || *c == '\n').take(1200).collect();
    let text = text.trim();
    if text.is_empty() { return Ok(None); }
    let url = base(address)?;
    let agent = agent.filter(|id| agent_ok(id)).unwrap_or("");
    let started = std::time::Instant::now();
    let Some(voice) = voice_for(address, agent).await? else { return Ok(None) };
    let mut body = serde_json::Map::new();
    body.insert("engine_id".into(), voice.engine.clone().into());
    body.insert("message".into(), text.into());
    body.insert("cache".into(), true.into());
    if let Some(language) = &voice.language { body.insert("language".into(), language.clone().into()); }
    if let Some(name) = &voice.voice { body.insert("options".into(), json!({ "voice": name })); }
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(30)).connect_timeout(std::time::Duration::from_secs(4))
        .user_agent("Core (Jarvis)").build().unwrap_or_default();
    crate::log::info(&format!("[core:jarvis] asking home to speak {} characters with {}", text.chars().count(), voice.engine));
    let response = client.post(url.join("api/tts_get_url").map_err(|_| "That address doesn't look right")?).bearer_auth(token()?)
        .json(&Value::Object(body)).send().await.map_err(|_| "Home's voice didn't answer".to_owned())?;
    if !response.status().is_success() {
        crate::log::warn(&format!("[core:jarvis] home's voice answered HTTP {}", response.status().as_u16()));
        if let Ok(mut cached) = VOICE.lock() { *cached = None; } // its settings may have changed: look again next time
        return Err(refused(response.status()));
    }
    let answer: Value = response.json().await.map_err(|_| "Home's voice didn't read".to_owned())?;
    let path = audio_path(&answer).ok_or_else(|| {
        crate::log::warn("[core:jarvis] home's voice gave no audio Core can fetch");
        "Home's voice gave no audio".to_owned()
    })?;
    let audio = client.get(url.join(path.trim_start_matches('/')).map_err(|_| "That address doesn't look right")?).bearer_auth(token()?)
        .send().await.map_err(|_| "Home's voice didn't answer".to_owned())?;
    if !audio.status().is_success() {
        crate::log::warn(&format!("[core:jarvis] home's audio answered HTTP {}", audio.status().as_u16()));
        return Err(refused(audio.status()));
    }
    let mime = audio.headers().get(reqwest::header::CONTENT_TYPE).and_then(|value| value.to_str().ok())
        .map(|value| value.split(';').next().unwrap_or("").trim().to_owned())
        .filter(|value| value.starts_with("audio/") && value.len() <= 40)
        .unwrap_or_else(|| if path.ends_with(".wav") { "audio/wav".into() } else if path.ends_with(".ogg") { "audio/ogg".into() } else { "audio/mpeg".into() });
    let bytes = audio.bytes().await.map_err(|_| "Home's voice didn't read".to_owned())?;
    if bytes.is_empty() || bytes.len() > AUDIO_MAX { return Err("Home's voice didn't read".into()); }
    let ms = started.elapsed().as_millis() as u64;
    crate::log::info(&format!("[core:jarvis] home's voice ready in {ms} ms ({} KB, {mime})", bytes.len() / 1024));
    Ok(Some(Spoken { mime, audio: base64::engine::general_purpose::STANDARD.encode(&bytes), ms }))
}

/// The conversation agents and Assist pipelines Home Assistant has, over its WebSocket API (it has no REST list).
#[cfg(windows)]
pub async fn assistants(address: &str) -> Result<Assistants, String> { socket::assistants(&base(address)?).await }

#[cfg(not(windows))]
pub async fn assistants(address: &str) -> Result<Assistants, String> {
    base(address)?;
    Err("Needs Windows".into())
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

// ——— The Jarvis hub's Home (Core 2.5.0, board T24Jarvis; his yes to Question 3, 22 Dec) ———
//
// Core reads only what he labels "Core" in Home Assistant (plus one weather entity, for Today): the label registry and the
// entity registry's labels over the WebSocket, the states over REST. A tile's A asks Home Assistant for one service from a
// short list (lights, switches, fans, booleans, scenes, blinds, media players, thermostats), and only for an entity from the
// last read. Locks, alarms and any cover that might be a garage, a gate or a door are never switched here, by A or by voice:
// their A asks Latveria's `script.core_phone_confirm` to send a prompt to his phone, and only the phone's tap acts.
// Logged: counts, a tile's name and its new state. Never the token, never anything else about the house.

/// The label he gives what Core may show (its id, or a label named "Core").
pub const LABEL: &str = "core";
/// Latveria's script that asks his phone to confirm a lock, garage or alarm (homeassistant/packages/core_hub.yaml).
pub const PHONE_SCRIPT: &str = "core_phone_confirm";
/// Covers that are only ever blinds: anything else (garage, gate, door, or no class at all) is treated as security.
const SAFE_COVERS: [&str; 5] = ["blind", "shade", "curtain", "awning", "shutter"];
const MOST_TILES: usize = 48;

/// One entity he labelled for Core, as a tile shows it. `kind`: toggle (A switches it), scene (A runs it), climate (A opens
/// the slider), security (state only; A asks his phone), show (state only).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HomeEntity {
    pub id: String,
    pub name: String,
    pub domain: String,
    pub state: String,
    pub kind: String,
    pub device_class: Option<String>,
    pub unit: Option<String>,
    /// A light's brightness or a media player's volume (percent), or a thermostat's target.
    pub level: Option<f64>,
    /// A thermostat's current temperature.
    pub current: Option<f64>,
    /// A media player's input ("HDMI 2").
    pub source: Option<String>,
    /// What a thermostat is doing ("heating").
    pub action: Option<String>,
    /// Whether `level` can be set (a dimmable light, a player with a volume, a thermostat).
    pub adjustable: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Weather { pub id: String, pub state: String, pub temperature: Option<f64>, pub unit: Option<String> }

/// What the hub shows of the house: whether the Core label exists, the labelled entities, and the weather.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Hub { pub label: bool, pub entities: Vec<HomeEntity>, pub weather: Option<Weather> }

/// The entities shown by the last read: the only ones a tile may act on.
static SHOWN: Mutex<Vec<HomeEntity>> = Mutex::new(Vec::new());

/// Locks, alarms and every cover that isn't plainly a blind: Core never switches these.
pub fn is_security(domain: &str, device_class: Option<&str>) -> bool {
    match domain {
        "lock" | "alarm_control_panel" | "valve" => true,
        "cover" => !device_class.is_some_and(|class| SAFE_COVERS.contains(&class)),
        _ => false,
    }
}

fn kind_of(domain: &str, device_class: Option<&str>) -> &'static str {
    if is_security(domain, device_class) { return "security"; }
    match domain {
        "light" | "switch" | "fan" | "input_boolean" | "cover" | "media_player" => "toggle",
        "scene" => "scene",
        "climate" => "climate",
        _ => "show",
    }
}

fn entity_id_ok(id: &str) -> bool {
    let mut parts = id.splitn(2, '.');
    let (Some(domain), Some(object)) = (parts.next(), parts.next()) else { return false };
    !domain.is_empty() && !object.is_empty() && id.len() <= 120
        && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_'))
}

/// The label registry's answer: the ids of labels that are Core's (id "core", or named "Core").
pub fn core_labels(result: &Value) -> Vec<String> {
    result.as_array().map(|list| list.iter().filter_map(|label| {
        let id = short(label.get("label_id"), 80)?;
        let named = short(label.get("name"), 80).map(|name| fold(&name) == " core ").unwrap_or(false);
        (id == LABEL || named).then_some(id)
    }).collect()).unwrap_or_default()
}

/// The entity registry's answer, either `list_for_display` (`{"entities": [{"ei", "lb"}]}`) or `list` (`[{"entity_id",
/// "labels"}]`): the entity ids carrying one of `labels`.
pub fn labelled_ids(result: &Value, labels: &[String]) -> Vec<String> {
    if labels.is_empty() { return Vec::new(); }
    let (list, id_key, labels_key) = match result.get("entities").and_then(Value::as_array) {
        Some(list) => (list, "ei", "lb"),
        None => match result.as_array() { Some(list) => (list, "entity_id", "labels"), None => return Vec::new() },
    };
    let mut out: Vec<String> = list.iter().filter_map(|entry| {
        let id = entry.get(id_key)?.as_str()?;
        let theirs = entry.get(labels_key)?.as_array()?;
        (entity_id_ok(id) && theirs.iter().any(|label| label.as_str().is_some_and(|label| labels.iter().any(|mine| mine == label))))
            .then(|| id.to_owned())
    }).collect();
    out.sort();
    out.dedup();
    out
}

fn number(value: Option<&Value>) -> Option<f64> { value.and_then(Value::as_f64).filter(|n| n.is_finite()) }

/// One state from Home Assistant, as a tile.
pub fn read_entity(state: &Value) -> Option<HomeEntity> {
    let id = state.get("entity_id")?.as_str()?;
    if !entity_id_ok(id) { return None; }
    let domain = id.split('.').next()?.to_owned();
    let attributes = state.get("attributes").cloned().unwrap_or(Value::Null);
    let attribute = |name: &str| attributes.get(name);
    let device_class = short(attribute("device_class"), 40);
    // Core 3.4.0: a scene that would also change a lock, garage or alarm is shown but can't be run from a tile (the
    // same rule as home_lights.rs: running it would do those too, with no phone confirmation).
    let kind = if domain == "scene" && super::home_lights::scene_reaches_security(state) { "show" } else { kind_of(&domain, device_class.as_deref()) };
    let mut level = None;
    let mut adjustable = false;
    match domain.as_str() {
        "light" => {
            level = number(attribute("brightness")).map(|b| (b / 255.0 * 100.0).round().clamp(0.0, 100.0));
            let modes = attribute("supported_color_modes").and_then(Value::as_array);
            adjustable = level.is_some() || modes.is_some_and(|modes| modes.iter().any(|mode| mode.as_str().is_some_and(|mode| mode != "onoff")));
        }
        "media_player" => {
            level = number(attribute("volume_level")).map(|v| (v * 100.0).round().clamp(0.0, 100.0));
            adjustable = level.is_some();
        }
        "climate" => {
            level = number(attribute("temperature"));
            adjustable = true;
        }
        _ => {}
    }
    Some(HomeEntity {
        id: id.to_owned(),
        name: short(attribute("friendly_name"), 60).unwrap_or_else(|| id.to_owned()),
        state: short(state.get("state"), 40).unwrap_or_else(|| "unknown".into()),
        kind: kind.into(),
        unit: short(attribute("unit_of_measurement"), 12),
        current: if domain == "climate" { number(attribute("current_temperature")) } else { None },
        source: if domain == "media_player" { short(attribute("source"), 40) } else { None },
        action: if domain == "climate" { short(attribute("hvac_action"), 24) } else { None },
        level, adjustable, device_class, domain,
    })
}

fn order(entity: &HomeEntity) -> usize {
    match (entity.kind.as_str(), entity.domain.as_str()) {
        ("security", _) => 9,
        (_, "light") => 0,
        (_, "scene") => 1,
        (_, "switch" | "fan" | "input_boolean") => 2,
        (_, "media_player") => 3,
        (_, "climate") => 4,
        (_, "cover") => 5,
        _ => 6,
    }
}

/// The hub's read: the labelled entities (lights first, security last) and one weather entity (a labelled one, else the
/// first Home Assistant has).
pub fn read_hub(labels: &[String], labelled: &[String], states: &Value) -> Hub {
    let list = states.as_array().cloned().unwrap_or_default();
    let mut entities: Vec<HomeEntity> = list.iter()
        .filter(|state| state.get("entity_id").and_then(Value::as_str).is_some_and(|id| labelled.iter().any(|mine| mine == id)))
        .filter_map(read_entity).collect();
    entities.sort_by(|a, b| order(a).cmp(&order(b)).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    entities.truncate(MOST_TILES);
    let weather_state = list.iter().filter(|state| state.get("entity_id").and_then(Value::as_str).is_some_and(|id| id.starts_with("weather.")))
        .min_by_key(|state| {
            let id = state.get("entity_id").and_then(Value::as_str).unwrap_or("");
            (!labelled.iter().any(|mine| mine == id), id.to_owned())
        });
    let weather = weather_state.and_then(|state| {
        let id = state.get("entity_id")?.as_str()?.to_owned();
        let attributes = state.get("attributes");
        Some(Weather {
            id, state: short(state.get("state"), 40)?,
            temperature: number(attributes.and_then(|a| a.get("temperature"))),
            unit: short(attributes.and_then(|a| a.get("temperature_unit")), 8),
        })
    });
    // The weather is Today's card, not a tile.
    entities.retain(|entity| entity.domain != "weather");
    Hub { label: !labels.is_empty(), entities, weather }
}

/// The one service a tile's press may ask for: (domain, service, data). Security entities never get one.
pub fn service_for(entity: &HomeEntity, action: &str, value: Option<f64>) -> Result<(&'static str, &'static str, Value), &'static str> {
    if entity.kind == "security" || is_security(&entity.domain, entity.device_class.as_deref()) { return Err(SECURITY); }
    let value = value.filter(|v| v.is_finite());
    let (domain, service, data): (&'static str, &'static str, Value) = match (entity.domain.as_str(), action) {
        ("light", "toggle") => ("light", "toggle", json!({})),
        ("light", "level") => match value {
            Some(v) if v <= 0.0 => ("light", "turn_off", json!({})),
            Some(v) => ("light", "turn_on", json!({ "brightness_pct": v.round().clamp(1.0, 100.0) })),
            None => return Err("no level"),
        },
        ("switch", "toggle") => ("switch", "toggle", json!({})),
        ("fan", "toggle") => ("fan", "toggle", json!({})),
        ("input_boolean", "toggle") => ("input_boolean", "toggle", json!({})),
        ("scene", "toggle") if entity.kind == "scene" => ("scene", "turn_on", json!({})),
        ("cover", "toggle") => ("cover", "toggle", json!({})),
        ("media_player", "toggle") => ("media_player", "toggle", json!({})),
        ("media_player", "level") => ("media_player", "volume_set",
            json!({ "volume_level": (value.ok_or("no level")?.clamp(0.0, 100.0).round() / 100.0) })),
        ("climate", "level") => ("climate", "set_temperature",
            json!({ "temperature": (value.ok_or("no level")?.clamp(5.0, 95.0) * 2.0).round() / 2.0 })),
        _ => return Err("not something Core switches"),
    };
    let mut data = data;
    if let Value::Object(map) = &mut data { map.insert("entity_id".into(), entity.id.clone().into()); }
    Ok((domain, service, data))
}

fn shown(id: &str) -> Option<HomeEntity> { SHOWN.lock().ok().and_then(|list| list.iter().find(|entity| entity.id == id).cloned()) }

fn remember(entity: &HomeEntity) {
    if let Ok(mut list) = SHOWN.lock() { if let Some(slot) = list.iter_mut().find(|item| item.id == entity.id) { *slot = entity.clone(); } }
}

/// The hub's read of the house. Logs only counts.
pub async fn hub(address: &str) -> Result<Hub, String> {
    let url = base(address)?;
    let (labels, labelled) = registry(&url).await?;
    let response = client().get(url.join("api/states").map_err(|_| "That address doesn't look right")?).bearer_auth(token()?).send().await
        .map_err(|_| "Home Assistant didn't answer".to_owned())?;
    if !response.status().is_success() { return Err(refused(response.status())); }
    let states: Value = response.json().await.map_err(|_| "Home Assistant's answer didn't read".to_owned())?;
    let found = read_hub(&labels, &labelled, &states);
    if let Ok(mut list) = SHOWN.lock() { *list = found.entities.clone(); }
    crate::log::info(&format!("[core:jarvis] hub: {} entities shown ({}; {} security, weather {})", found.entities.len(),
        if found.label { "Core label found" } else { "no Core label in Home Assistant yet" },
        found.entities.iter().filter(|entity| entity.kind == "security").count(), if found.weather.is_some() { "yes" } else { "none" }));
    Ok(found)
}

#[cfg(windows)]
async fn registry(url: &reqwest::Url) -> Result<(Vec<String>, Vec<String>), String> { socket::labelled(url).await }

#[cfg(not(windows))]
async fn registry(_url: &reqwest::Url) -> Result<(Vec<String>, Vec<String>), String> { Err("Needs Windows".into()) }

/// A tile's A (toggle) or slider (level): one allowed service on one labelled entity; its new state back.
pub async fn home_call(address: &str, id: &str, action: &str, value: Option<f64>) -> Result<HomeEntity, String> {
    let Some(entity) = shown(id) else {
        crate::log::warn("[core:jarvis] home tile (not one Core shows) → refused");
        return Err("Core only switches what you've labelled for it".into());
    };
    let (domain, service, data) = match service_for(&entity, action, value) {
        Ok(call) => call,
        Err(why) => {
            crate::log::warn(&format!("[core:jarvis] home tile {} → {action} (refused: {why})", entity.name));
            return Err(if why == SECURITY { "That one is confirmed on your phone".into() } else { "Core can't do that one".into() });
        }
    };
    let url = base(address)?;
    let response = client().post(url.join(&format!("api/services/{domain}/{service}")).map_err(|_| "That address doesn't look right")?)
        .bearer_auth(token()?).json(&data).send().await.map_err(|_| {
            crate::log::warn(&format!("[core:jarvis] home tile {} → {service} (refused: no answer)", entity.name));
            "Home Assistant didn't answer".to_owned()
        })?;
    if !response.status().is_success() {
        crate::log::warn(&format!("[core:jarvis] home tile {} → {service} (refused: HTTP {})", entity.name, response.status().as_u16()));
        return Err(refused(response.status()));
    }
    let changed: Value = response.json().await.unwrap_or(Value::Null);
    let mut fresh = changed.as_array().and_then(|list| list.iter().find(|state| state.get("entity_id").and_then(Value::as_str) == Some(id)))
        .and_then(read_entity);
    if fresh.is_none() {
        tokio::time::sleep(std::time::Duration::from_millis(350)).await;
        if let Ok(reply) = client().get(url.join(&format!("api/states/{id}")).map_err(|_| "That address doesn't look right")?).bearer_auth(token()?).send().await {
            if reply.status().is_success() { fresh = reply.json::<Value>().await.ok().as_ref().and_then(read_entity); }
        }
    }
    let fresh = fresh.map(|mut found| { found.kind = entity.kind.clone(); found }).unwrap_or(entity);
    remember(&fresh);
    crate::log::info(&format!("[core:jarvis] home tile {} → {} (ok)", fresh.name, fresh.state));
    Ok(fresh)
}

/// A lock, garage or alarm tile's A: Latveria's phone-confirm script sends the prompt; only the phone's tap acts.
pub async fn home_confirm(address: &str, id: &str) -> Result<(), String> {
    let Some(entity) = shown(id).filter(|entity| entity.kind == "security") else {
        crate::log::warn("[core:jarvis] security tile → phone refused (not a security tile Core shows)");
        return Err("Not one of your security tiles".into());
    };
    let url = base(address)?.join(&format!("api/services/script/{PHONE_SCRIPT}")).map_err(|_| "That address doesn't look right")?;
    let response = client().post(url).bearer_auth(token()?).json(&json!({ "target_entity": entity.id })).send().await
        .map_err(|_| "Home Assistant didn't answer".to_owned())?;
    let status = response.status();
    if !status.is_success() {
        crate::log::warn(&format!("[core:jarvis] security tile → phone failed for {} (HTTP {})", entity.name, status.as_u16()));
        return Err(if matches!(status.as_u16(), 400 | 404) { "Home Assistant has no phone confirm script yet".into() } else { refused(status) });
    }
    crate::log::info(&format!("[core:jarvis] security tile → phone ({})", entity.name));
    Ok(())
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

    /// Connects and signs in with the token (auth_required, the token, auth_ok).
    async fn signed_in(url: &reqwest::Url) -> Result<tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>, String> {
        signed_in_with(url, 1 << 20).await
    }

    /// Core 2.5.0: the same, with room for larger answers (the entity registry of a big house).
    async fn signed_in_with(url: &reqwest::Url, most: usize) -> Result<tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>, String> {
        let mut address = url.clone();
        let scheme = if url.scheme() == "https" { "wss" } else { "ws" };
        address.set_scheme(scheme).map_err(|_| "That address doesn't look right".to_owned())?;
        address.set_path("/api/websocket");
        let config = WebSocketConfig::default().max_message_size(Some(most)).max_frame_size(Some(most));
        let connected = tokio::time::timeout(std::time::Duration::from_secs(5),
            tokio_tungstenite::connect_async_with_config(address.as_str(), Some(config), false)).await;
        let Ok(Ok((mut socket, _))) = connected else { return Err("Home Assistant didn't answer".into()) };
        let first = next(&mut socket).await.ok_or("Home Assistant didn't answer")?;
        if first.get("type").and_then(Value::as_str) != Some("auth_required") { return Err("That isn't Home Assistant's address".into()); }
        let token = token()?;
        socket.send(Message::text(json!({ "type": "auth", "access_token": token }).to_string())).await.map_err(|_| "Home Assistant didn't answer".to_owned())?;
        drop(token);
        let answer = next(&mut socket).await.ok_or("Home Assistant didn't answer")?;
        // Core 3.4.0: only Home Assistant's own "auth_invalid" means the token was refused; a slow or missing answer
        // is just no answer, so the listener tries again.
        match answer.get("type").and_then(Value::as_str) {
            Some("auth_ok") => {}
            Some("auth_invalid") => return Err(REFUSED.into()),
            _ => return Err("Home Assistant didn't answer".into()),
        }
        Ok(socket)
    }

    /// Jarvis at home (2.2.0): the conversation agents and the Assist pipelines, one short connection.
    pub async fn assistants(url: &reqwest::Url) -> Result<Assistants, String> {
        let mut socket = signed_in(url).await?;
        for (id, kind) in [(1, "conversation/agent/list"), (2, "assist_pipeline/pipeline/list")] {
            socket.send(Message::text(json!({ "id": id, "type": kind }).to_string())).await.map_err(|_| "Home Assistant didn't answer".to_owned())?;
        }
        let mut found = Assistants::default();
        let mut waiting = 2;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
        while waiting > 0 && std::time::Instant::now() < deadline {
            let Some(message) = next(&mut socket).await else { break };
            if message.get("type").and_then(Value::as_str) != Some("result") { continue; }
            let result = message.get("result").cloned().unwrap_or(Value::Null);
            match message.get("id").and_then(Value::as_u64) {
                Some(1) => { found.agents = read_agents(&result); waiting -= 1; }
                Some(2) => { let (pipelines, preferred) = read_pipelines(&result); found.pipelines = pipelines; found.preferred = preferred; waiting -= 1; }
                _ => {}
            }
        }
        let _ = socket.close(None).await;
        if waiting == 2 { return Err("Home Assistant didn't list its assistants".into()); }
        crate::log::info(&format!("[core:jarvis] home has {} assistants, {} pipelines ({} with a voice)", found.agents.len(), found.pipelines.len(),
            found.pipelines.iter().filter(|pipeline| pipeline.voice.is_some()).count()));
        Ok(found)
    }

    /// The Jarvis hub (2.5.0): Core's label ids and the entities that carry them, one short connection. The display list
    /// is asked first (it's small); when it names none, the full registry is asked too.
    pub async fn labelled(url: &reqwest::Url) -> Result<(Vec<String>, Vec<String>), String> {
        let mut socket = signed_in_with(url, 16 << 20).await?;
        let ask = |id: u64, kind: &str| Message::text(json!({ "id": id, "type": kind }).to_string());
        socket.send(ask(1, "config/label_registry/list")).await.map_err(|_| "Home Assistant didn't answer".to_owned())?;
        socket.send(ask(2, "config/entity_registry/list_for_display")).await.map_err(|_| "Home Assistant didn't answer".to_owned())?;
        let mut labels: Option<Vec<String>> = None;
        let mut display: Option<Value> = None;
        let mut full: Option<Value> = None;
        let mut asked_full = false;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while std::time::Instant::now() < deadline {
            if labels.as_ref().is_some_and(|found| found.is_empty()) { break; } // no Core label: nothing to look up
            if let (Some(found), Some(shown)) = (&labels, &display) {
                if !labelled_ids(shown, found).is_empty() || full.is_some() { break; }
                if !asked_full {
                    asked_full = true;
                    socket.send(ask(3, "config/entity_registry/list")).await.map_err(|_| "Home Assistant didn't answer".to_owned())?;
                }
            }
            let Some(message) = next(&mut socket).await else { break };
            if message.get("type").and_then(Value::as_str) != Some("result") { continue; }
            let ok = message.get("success").and_then(Value::as_bool).unwrap_or(false);
            let result = if ok { message.get("result").cloned().unwrap_or(Value::Null) } else { Value::Null };
            match message.get("id").and_then(Value::as_u64) {
                Some(1) => labels = Some(core_labels(&result)),
                Some(2) => display = Some(result),
                Some(3) => full = Some(result),
                _ => {}
            }
        }
        let _ = socket.close(None).await;
        let labels = labels.ok_or("Home Assistant didn't list its labels")?;
        let mut ids = display.as_ref().map(|shown| labelled_ids(shown, &labels)).unwrap_or_default();
        if ids.is_empty() { if let Some(full) = &full { ids = labelled_ids(full, &labels); } }
        Ok((labels, ids))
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
        // Core 3.4.0: only Home Assistant's own "auth_invalid" means the token was refused; a slow or missing answer
        // is just no answer, so the listener tries again.
        match answer.get("type").and_then(Value::as_str) {
            Some("auth_ok") => {}
            Some("auth_invalid") => return Err(REFUSED.into()),
            _ => return Err("Home Assistant didn't answer".into()),
        }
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
                    // 3.2.0: the kind only, never the game, the words or where it came from.
                    match event.get("data").and_then(command) {
                        Some(command) => {
                            crate::log::info(&format!("[core:anywhere] home asked: {}{}", command.action,
                                if command.id.is_some() { " (waits for a reply)" } else { "" }));
                            let _ = app.emit("core-ha-command", command);
                        }
                        None => crate::log::info("[core:anywhere] ignored a core_command Core doesn't answer"),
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
        assert_eq!(command(&json!({"action": "sleep"})), Some(Command { action: "sleep".into(), ..Command::default() }));
        assert_eq!(command(&json!({"action": "launch", "game": "Starfield"})).and_then(|c| c.game), Some("Starfield".into()));
        assert_eq!(command(&json!({"action": "launch"})), None);
        // Nothing an unknown action from an ask without an id: ignored, as before.
        assert_eq!(command(&json!({"action": "reboot"})), None);
        assert_eq!(command(&json!({"action": "reboot", "id": "abc"})).map(|c| c.action), Some("unknown".into()));
        // Eternal fork: the microphone, the desktop and Core back in front keep their own action names.
        assert_eq!(command(&json!({"action": "mic_mute"})), Some(Command { action: "mic_mute".into(), ..Command::default() }));
        assert_eq!(command(&json!({"action": "show_desktop"})).map(|c| c.action), Some("show_desktop".into()));
        assert_eq!(command(&json!({"action": "restore_core"})).map(|c| c.action), Some("restore_core".into()));
        // `mute` is the output in 3.2.0; the microphone is mic_mute.
        assert_eq!(command(&json!({"action": "mute"})).and_then(|c| c.on), Some(true));
        // The fork's volume kept a rounded, clamped level from a JSON number.
        assert_eq!(command(&json!({"action": "volume", "level": 42.6})).and_then(|c| c.level), Some(43));
        assert_eq!(command(&json!({"action": "volume", "level": "loud"})), None);
    }

    #[test]
    fn locks_the_garage_and_the_alarm_are_refused() {
        for action in ["unlock", "lock", "open_garage", "close_garage", "arm_away", "disarm", "alarm", "Unlock_Front_Door", "garage_open", "lock.front_door"] {
            assert_eq!(command(&json!({"action": action, "entity": "lock.front_door"})).map(|c| c.action), Some("refused".into()), "{action}");
        }
        assert_eq!(command(&json!({"action": "search", "words": "unlock the front door"})).map(|c| c.action), Some("refused".into()));
        assert_eq!(command(&json!({"action": "launch", "game": "open the garage"})).map(|c| c.action), Some("refused".into()));
        // A game whose name only sounds like it is still a game.
        assert_eq!(command(&json!({"action": "open", "game": "Baldur's Gate 3"})).map(|c| c.action), Some("launch".into()));
    }

    #[test]
    fn the_new_asks_read() {
        let open = command(&json!({"action": "open", "game": "Neon Courier", "id": "01JABC-x_1", "from": "Kitchen"})).unwrap();
        assert_eq!((open.action.as_str(), open.game.as_deref(), open.id.as_deref(), open.from.as_deref()), ("launch", Some("Neon Courier"), Some("01JABC-x_1"), Some("kitchen")));
        assert_eq!(command(&json!({"action": "resume"})).map(|c| (c.action, c.game)), Some(("resume".into(), None)));
        assert_eq!(command(&json!({"action": "pause"})).and_then(|c| c.media), Some("pause".into()));
        assert_eq!(command(&json!({"action": "media", "media": "skip"})).and_then(|c| c.media), Some("next".into()));
        assert_eq!(command(&json!({"action": "media", "media": "rewind"})), None);
        assert_eq!(command(&json!({"action": "volume", "level": 30})).and_then(|c| c.level), Some(30));
        assert_eq!(command(&json!({"action": "volume", "level": 300})), None);
        assert_eq!(command(&json!({"action": "volume", "step": "down"})).and_then(|c| c.step), Some(-10));
        assert_eq!(command(&json!({"action": "mute"})).and_then(|c| c.on), Some(true));
        assert_eq!(command(&json!({"action": "unmute"})).and_then(|c| c.on), Some(false));
        assert_eq!(command(&json!({"action": "search", "words": "Hades"})).and_then(|c| c.words), Some("Hades".into()));
        assert_eq!(command(&json!({"action": "answer", "yes": true})).and_then(|c| c.yes), Some(true));
        assert_eq!(command(&json!({"action": "answer"})), None);
        // Ids and rooms that don't fit are dropped, not passed on.
        let odd = command(&json!({"action": "sleep", "id": "a b", "from": "the kitchen!"})).unwrap();
        assert_eq!((odd.id, odd.from), (None, None));
        assert!(EVENTS_OUT.contains(&"reply"));

    }

    #[test]
    fn security_words_never_reach_home() {
        for words in ["unlock the front door", "Lock the back door", "is the front door locked?", "open the garage", "close the garage door",
            "arm the alarm", "disarm the alarm", "set the alarm", "arm away", "disarm the system", "lock up", "lock the house",
            "open the door", "check the locks", "are the locks locked", "turn off the security system", "open the gate", "unlock the deadbolt"] {
            assert!(security_ask(words), "{words}");
        }
        for words in ["how do I unlock the secret ending", "how do I lock on to enemies", "open Baldur's Gate 3", "what should I play tonight",
            "how do I pick the lock in Skyrim", "disarm the bomb in Counter-Strike", "unlock all achievements in Celeste", ""] {
            assert!(!security_ask(words), "{words}");
        }
    }

    #[test]
    fn assistants_and_answers_read() {
        let agents = read_agents(&json!({"agents": [{"id": "conversation.latveria", "name": "Jarvis", "supported_languages": "*"}, {"id": "", "name": "x"}]}));
        assert_eq!(agents, vec![Agent { id: "conversation.latveria".into(), name: "Jarvis".into() }]);
        let (pipelines, preferred) = read_pipelines(&json!({"pipelines": [{"id": "01h", "name": "Jarvis", "conversation_engine": "conversation.latveria"}], "preferred_pipeline": "01h"}));
        assert_eq!(pipelines[0].agent.as_deref(), Some("conversation.latveria"));
        assert_eq!(preferred.as_deref(), Some("01h"));
        let reply = read_reply(&json!({"response": {"speech": {"plain": {"speech": "Sixty hours, sir."}}, "response_type": "query_answer"}, "conversation_id": "abc"}));
        assert_eq!(reply, Some((String::from("Sixty hours, sir."), Some(String::from("abc")), false)));
        let error = read_reply(&json!({"response": {"speech": {"plain": {"speech": "Sorry"}}, "response_type": "error"}}));
        assert!(asks_back(&json!({"response": {}, "continue_conversation": true})), "3.2.0: home asks back");
        assert!(!asks_back(&json!({"response": {}, "continue_conversation": false})));
        assert!(!asks_back(&json!({"response": {}})), "older Home Assistant: no field, no follow-up from the flag");
        assert_eq!(error.map(|(_, _, failed)| failed), Some(true));
        assert!(agent_ok("conversation.latveria") && agent_ok("01JABCDEF") && !agent_ok("a b") && !agent_ok(""));
    }

    fn pipe(id: &str, name: &str, agent: &str, engine: Option<&str>) -> Pipeline {
        Pipeline { id: id.into(), name: name.into(), agent: Some(agent.into()),
            voice: engine.map(|engine| Voice { engine: engine.into(), language: Some("en-GB".into()), voice: None }) }
    }

    #[test]
    fn home_speaks_with_the_answering_pipelines_voice() {
        let list = vec![
            pipe("p1", "Home Assistant", "conversation.home_assistant", Some("tts.piper")),
            pipe("p2", "Living room", "conversation.latveria", Some("tts.cloud")),
            pipe("p3", "Jarvis", "conversation.latveria", Some("tts.elevenlabs")),
            pipe("p4", "Quiet", "conversation.other", None),
        ];
        // The agent's own pipelines, the one named Jarvis first.
        assert_eq!(pick_voice(&list, Some("p1"), Some("conversation.latveria")).map(|v| v.engine), Some("tts.elevenlabs".into()));
        // An agent with no voiced pipeline: a pipeline named Jarvis, then the preferred one.
        assert_eq!(pick_voice(&list, Some("p1"), Some("conversation.other")).map(|v| v.engine), Some("tts.elevenlabs".into()));
        let no_jarvis = vec![pipe("p1", "Home Assistant", "conversation.home_assistant", Some("tts.piper")), pipe("p4", "Quiet", "conversation.other", None)];
        assert_eq!(pick_voice(&no_jarvis, Some("p1"), Some("conversation.other")).map(|v| v.engine), Some("tts.piper".into()));
        // No voice anywhere: text only.
        assert_eq!(pick_voice(&[pipe("p4", "Quiet", "conversation.other", None)], Some("p4"), Some("conversation.other")), None);
        assert_eq!(pick_voice(&[], None, None), None);
    }

    #[test]
    fn pipelines_carry_their_voice() {
        let (pipelines, _) = read_pipelines(&json!({"pipelines": [
            {"id": "01h", "name": "Jarvis", "conversation_engine": "conversation.latveria", "tts_engine": "tts.home_assistant_cloud", "tts_language": "en-GB", "tts_voice": "RyanNeural"},
            {"id": "02h", "name": "Text", "conversation_engine": "conversation.latveria", "tts_engine": null},
            {"id": "03h", "name": "Odd", "conversation_engine": "conversation.latveria", "tts_engine": "not an id"}]}));
        assert_eq!(pipelines[0].voice, Some(Voice { engine: "tts.home_assistant_cloud".into(), language: Some("en-GB".into()), voice: Some("RyanNeural".into()) }));
        assert_eq!(pipelines[1].voice, None);
        assert_eq!(pipelines[2].voice, None);
        // The voice stays in Rust.
        assert!(!serde_json::to_string(&pipelines[0]).unwrap().contains("tts"));
    }

    #[test]
    fn audio_comes_only_from_home_assistants_own_proxy() {
        assert_eq!(audio_path(&json!({"url": "http://ha.local:8123/api/tts_proxy/abc_en_-_cloud.mp3", "path": "/api/tts_proxy/abc_en_-_cloud.mp3"})).as_deref(),
            Some("/api/tts_proxy/abc_en_-_cloud.mp3"));
        assert_eq!(audio_path(&json!({"url": "https://other.example/api/tts_proxy/x.mp3"})).as_deref(), Some("/api/tts_proxy/x.mp3"));
        assert_eq!(audio_path(&json!({"url": "https://other.example/steal?x=1"})), None);
        assert_eq!(audio_path(&json!({"path": "/api/tts_proxy/../states"})), None);
        assert_eq!(audio_path(&json!({})), None);
    }

    #[test]
    fn the_core_label_is_found_by_id_or_name() {
        assert_eq!(core_labels(&json!([{"label_id": "core", "name": "Core"}, {"label_id": "kitchen", "name": "Kitchen"}])), vec!["core".to_owned()]);
        assert_eq!(core_labels(&json!([{"label_id": "core_2", "name": "  CORE "}])), vec!["core_2".to_owned()]);
        assert!(core_labels(&json!([{"label_id": "corey", "name": "Corey"}])).is_empty());
        assert!(core_labels(&Value::Null).is_empty());
    }

    #[test]
    fn labelled_entities_read_from_either_registry_list() {
        let labels = vec!["core".to_owned()];
        let display = json!({"entities": [{"ei": "light.living_room", "lb": ["core"]}, {"ei": "light.hall", "lb": []}, {"ei": "lock.front_door", "lb": ["core", "x"]}, {"ei": "bad id", "lb": ["core"]}]});
        assert_eq!(labelled_ids(&display, &labels), vec!["light.living_room".to_owned(), "lock.front_door".to_owned()]);
        let full = json!([{"entity_id": "scene.movie_night", "labels": ["core"]}, {"entity_id": "switch.fan", "labels": ["other"]}]);
        assert_eq!(labelled_ids(&full, &labels), vec!["scene.movie_night".to_owned()]);
        assert!(labelled_ids(&display, &[]).is_empty());
    }

    #[test]
    fn security_is_locks_alarms_and_any_cover_that_isnt_a_blind() {
        assert!(is_security("lock", None));
        assert!(is_security("alarm_control_panel", None));
        assert!(is_security("cover", Some("garage")));
        assert!(is_security("cover", Some("gate")));
        assert!(is_security("cover", Some("door")));
        assert!(is_security("cover", None));
        assert!(!is_security("cover", Some("blind")));
        assert!(!is_security("light", None));
    }

    #[test]
    fn tiles_read_their_values() {
        let light = read_entity(&json!({"entity_id": "light.living_room", "state": "on", "attributes": {"friendly_name": "Living room lights", "brightness": 153, "supported_color_modes": ["brightness"]}})).unwrap();
        assert_eq!((light.kind.as_str(), light.level, light.adjustable), ("toggle", Some(60.0), true));
        let tv = read_entity(&json!({"entity_id": "media_player.lg_tv", "state": "on", "attributes": {"friendly_name": "LG TV", "source": "HDMI 2", "volume_level": 0.25}})).unwrap();
        assert_eq!((tv.source.as_deref(), tv.level), (Some("HDMI 2"), Some(25.0)));
        let heat = read_entity(&json!({"entity_id": "climate.thermostat", "state": "heat", "attributes": {"temperature": 70, "current_temperature": 68.5, "hvac_action": "heating"}})).unwrap();
        assert_eq!((heat.kind.as_str(), heat.level, heat.current, heat.action.as_deref()), ("climate", Some(70.0), Some(68.5), Some("heating")));
        let garage = read_entity(&json!({"entity_id": "cover.garage", "state": "closed", "attributes": {"device_class": "garage"}})).unwrap();
        assert_eq!(garage.kind, "security");
        let car = read_entity(&json!({"entity_id": "sensor.car_battery", "state": "64", "attributes": {"device_class": "battery", "unit_of_measurement": "%"}})).unwrap();
        assert_eq!((car.kind.as_str(), car.unit.as_deref()), ("show", Some("%")));
    }

    #[test]
    fn the_hub_shows_only_labelled_entities_security_last() {
        let states = json!([
            {"entity_id": "lock.front_door", "state": "locked", "attributes": {"friendly_name": "Front door"}},
            {"entity_id": "light.living_room", "state": "on", "attributes": {"friendly_name": "Living room"}},
            {"entity_id": "light.bedroom", "state": "off", "attributes": {"friendly_name": "Bedroom"}},
            {"entity_id": "weather.home", "state": "cloudy", "attributes": {"temperature": 48, "temperature_unit": "°F"}},
            {"entity_id": "scene.movie_night", "state": "2026-12-22T20:00:00", "attributes": {"friendly_name": "Movie night"}}]);
        let hub = read_hub(&["core".into()], &["lock.front_door".into(), "light.living_room".into(), "scene.movie_night".into()], &states);
        let ids: Vec<&str> = hub.entities.iter().map(|entity| entity.id.as_str()).collect();
        assert_eq!(ids, vec!["light.living_room", "scene.movie_night", "lock.front_door"]);
        assert_eq!(hub.weather.as_ref().map(|w| (w.state.as_str(), w.temperature)), Some(("cloudy", Some(48.0))));
        assert!(hub.label);
        let none = read_hub(&[], &[], &states);
        assert!(!none.label && none.entities.is_empty() && none.weather.is_some());
    }

    #[test]
    fn core_never_switches_security_and_asks_only_listed_services() {
        let tile = |id: &str, class: Option<&str>| read_entity(&json!({"entity_id": id, "state": "off", "attributes": {"device_class": class}})).unwrap();
        assert_eq!(service_for(&tile("lock.front_door", None), "toggle", None), Err(SECURITY));
        assert_eq!(service_for(&tile("cover.garage", Some("garage")), "toggle", None), Err(SECURITY));
        assert_eq!(service_for(&tile("alarm_control_panel.home", None), "toggle", None), Err(SECURITY));
        // Even a tile somehow marked otherwise is checked again by its domain.
        let mut sneaky = tile("lock.back_door", None);
        sneaky.kind = "toggle".into();
        assert_eq!(service_for(&sneaky, "toggle", None), Err(SECURITY));
        let (domain, service, data) = service_for(&tile("light.living_room", None), "level", Some(140.0)).unwrap();
        assert_eq!((domain, service), ("light", "turn_on"));
        assert_eq!(data, json!({"brightness_pct": 100.0, "entity_id": "light.living_room"}));
        assert_eq!(service_for(&tile("light.living_room", None), "level", Some(0.0)).unwrap().1, "turn_off");
        assert_eq!(service_for(&tile("scene.movie_night", None), "toggle", None).unwrap().1, "turn_on");
        assert_eq!(service_for(&tile("media_player.tv", None), "level", Some(35.0)).unwrap().2, json!({"volume_level": 0.35, "entity_id": "media_player.tv"}));
        assert_eq!(service_for(&tile("climate.t", None), "level", Some(70.3)).unwrap().2, json!({"temperature": 70.5, "entity_id": "climate.t"}));
        assert!(service_for(&tile("script.anything", None), "toggle", None).is_err());
        assert!(service_for(&tile("sensor.car_battery", None), "toggle", None).is_err());
        assert!(service_for(&tile("button.wake_pc", None), "toggle", None).is_err());
    }

    #[test]
    fn addresses_carry_no_sign_in() {
        assert_eq!(base("homeassistant.local:8123").unwrap().as_str(), "http://homeassistant.local:8123/");
        assert_eq!(base("https://ha.example.com/lovelace/0?x=1").unwrap().as_str(), "https://ha.example.com/");
        assert!(base("http://user:pass@ha.local").is_err());
        assert!(base("ftp://ha.local").is_err());
    }
}
