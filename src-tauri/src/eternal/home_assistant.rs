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
pub struct Reply { pub speech: String, pub conversation_id: Option<String>, pub failed: bool, pub ms: u64 }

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
    crate::log::info(&format!("[core:jarvis] home answered in {ms} ms{}", if failed { " (an error)" } else { "" }));
    Ok(Reply { speech, conversation_id, failed, ms })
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
        let mut address = url.clone();
        let scheme = if url.scheme() == "https" { "wss" } else { "ws" };
        address.set_scheme(scheme).map_err(|_| "That address doesn't look right".to_owned())?;
        address.set_path("/api/websocket");
        let config = WebSocketConfig::default().max_message_size(Some(1 << 20)).max_frame_size(Some(1 << 20));
        let connected = tokio::time::timeout(std::time::Duration::from_secs(5),
            tokio_tungstenite::connect_async_with_config(address.as_str(), Some(config), false)).await;
        let Ok(Ok((mut socket, _))) = connected else { return Err("Home Assistant didn't answer".into()) };
        let first = next(&mut socket).await.ok_or("Home Assistant didn't answer")?;
        if first.get("type").and_then(Value::as_str) != Some("auth_required") { return Err("That isn't Home Assistant's address".into()); }
        let token = token()?;
        socket.send(Message::text(json!({ "type": "auth", "access_token": token }).to_string())).await.map_err(|_| "Home Assistant didn't answer".to_owned())?;
        drop(token);
        let answer = next(&mut socket).await.ok_or("Home Assistant didn't answer")?;
        if answer.get("type").and_then(Value::as_str) != Some("auth_ok") { return Err(REFUSED.into()); }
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
    fn addresses_carry_no_sign_in() {
        assert_eq!(base("homeassistant.local:8123").unwrap().as_str(), "http://homeassistant.local:8123/");
        assert_eq!(base("https://ha.example.com/lovelace/0?x=1").unwrap().as_str(), "https://ha.example.com/");
        assert!(base("http://user:pass@ha.local").is_err());
        assert!(base("ftp://ha.local").is_err());
    }
}
