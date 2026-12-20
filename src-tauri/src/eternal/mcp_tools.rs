//! The tools Core's MCP server offers (docs/eternal/MCP-DESIGN.md). The transport that speaks HTTP and
//! JSON-RPC lives in eternal/mcp.rs; this module only names the tools, describes their input schemas and
//! runs them against Core's own state and the same functions its commands call.
//!
//! First cut, kept small and safe:
//! - read-only: `library_list`, `running_games`, `game_info`, `settings_get`, `tuning_read`;
//! - actions with a clean public API: `launch_game`, `switch_to_game`, `close_game`, `mixer_set`,
//!   `mic_mute`, `power_sleep`.
//!
//! Left for behind an arming flag and not wired here: purchases (`buy_on_steam`, `buy_at_shop`), Steam
//! key activation (`steam_activate_product`) and setting secrets (`secret_set`). Artwork, custom games
//! and adding apps need helpers that live private in lib.rs (artwork_keys, add_custom_game, add_app's
//! app_choices flow), so they are not exposed either.
//!
//! `find_game` is file-private in lib.rs; the same lookup is repeated here so no upstream file changes.
//! Every id, source and query is clipped and checked before use.

use std::collections::HashSet;

use serde::Serialize;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager};

use super::{mixer, performance, power, steam_controller};
use crate::launcher;
use crate::model::Game;
use crate::store::AppState;

/// Longest id, source or name accepted from a caller.
const MAX_ID: usize = 200;
/// Default and largest number of rows `library_list` returns.
const DEFAULT_LIMIT: usize = 200;
const MAX_LIMIT: usize = 500;

/// One tool as the transport publishes it in `tools/list`.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

fn spec(name: &str, description: &str, properties: Value, required: &[&str]) -> ToolSpec {
    let mut schema = Map::new();
    schema.insert("type".into(), json!("object"));
    schema.insert("properties".into(), properties);
    schema.insert("required".into(), json!(required));
    ToolSpec { name: name.to_string(), description: description.to_string(), input_schema: Value::Object(schema) }
}

/// Every tool this module can run, in the order they are published.
pub fn list() -> Vec<ToolSpec> {
    vec![
        spec(
            "library_list",
            "Lists games in Core's library (installed games, the Game Pass catalog and linked store libraries), with optional filters. Read-only.",
            json!({
                "source": {"type": "string", "description": "Only games from this source (steam, xbox, epic, gog, amazon, ea, ubisoft, battlenet, itch, custom, ...)."},
                "installed": {"type": "boolean", "description": "Only installed games (true) or only games that are not installed (false)."},
                "query": {"type": "string", "description": "Case-insensitive text the game's name must contain."},
                "limit": {"type": "integer", "minimum": 1, "maximum": 500, "description": "At most this many rows (default 200)."}
            }),
            &[],
        ),
        spec(
            "running_games",
            "Lists the games Core considers running right now, with their id, name and start time. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "game_info",
            "Returns one full library row for a game id, the same fields Core's own interface reads. Read-only.",
            json!({
                "id": {"type": "string", "description": "The game's library id (for example steam:1091500 or xbox:...)."}
            }),
            &["id"],
        ),
        spec(
            "settings_get",
            "Returns the non-secret part of Core's settings: enabled sources, sounds, minimise-on-launch, trailers, language, Game Pass and the appearance accent and theme. Never tokens. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "tuning_read",
            "Reads the Performance widget's video memory, the Audio mixer's apps and levels, and the Steam Controller state. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "launch_game",
            "Asks Core to launch a library game (or app) by id, the same path its own Launch button takes.",
            json!({
                "id": {"type": "string", "description": "The game's library id."}
            }),
            &["id"],
        ),
        spec(
            "switch_to_game",
            "Brings a running game's window to the front. Returns switched=false when it has no window.",
            json!({
                "id": {"type": "string", "description": "The running game's library id."}
            }),
            &["id"],
        ),
        spec(
            "close_game",
            "Closes a running game the way Core's own Close button does (asks its windows to close, then terminates what is left).",
            json!({
                "id": {"type": "string", "description": "The running game's library id."}
            }),
            &["id"],
        ),
        spec(
            "mixer_set",
            "Sets the volume (0 to 100) of the mixer rows owning the given process ids, as mixer apps are listed by tuning_read.",
            json!({
                "pids": {
                    "type": "array",
                    "items": {"type": "integer", "minimum": 1},
                    "minItems": 1,
                    "maxItems": 64,
                    "description": "Process ids of one mixer row, as tuning_read reports them."
                },
                "level": {"type": "integer", "minimum": 0, "maximum": 100, "description": "Volume from 0 to 100."}
            }),
            &["pids", "level"],
        ),
        spec(
            "mic_mute",
            "Mutes or unmutes the default microphone.",
            json!({
                "muted": {"type": "boolean", "description": "true to mute, false to unmute."}
            }),
            &["muted"],
        ),
        spec(
            "power_sleep",
            "Puts the PC to sleep. Settings are already saved as they change, so nothing is lost.",
            json!({}),
            &[],
        ),
    ]
}

/// Runs one tool by name. Unknown names are refused; arguments must be a JSON object (or absent).
pub async fn call(app: &AppHandle, name: &str, args: Value) -> Result<Value, String> {
    let args = if args.is_null() { json!({}) } else { args };
    if !args.is_object() {
        return Err("Arguments must be a JSON object".into());
    }
    match name {
        "library_list" => library_list(app, &args),
        "running_games" => Ok(running_games(app)),
        "game_info" => game_info(app, &args),
        "settings_get" => Ok(settings_get(app)),
        "tuning_read" => tuning_read().await,
        "launch_game" => launch_game(app, &args).await,
        "switch_to_game" => switch_to_game(app, &args).await,
        "close_game" => close_game(app, &args).await,
        "mixer_set" => mixer_set(&args).await,
        "mic_mute" => mic_mute(&args).await,
        "power_sleep" => power_sleep().await,
        other => Err(format!("Unknown tool: {}", clip(other, 80))),
    }
}

fn clip(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

/// A required id: trimmed, not empty, bounded, no control characters.
fn required_id(args: &Value, key: &str) -> Result<String, String> {
    let value = args
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("Missing or invalid {key}"))?;
    if value.len() > MAX_ID || value.chars().any(char::is_control) {
        return Err(format!("Invalid {key}"));
    }
    Ok(value.to_string())
}

/// A library game, or one from the Game Pass catalog, or a linked store's owned game. Copied from
/// lib.rs's own `find_game` (file-private there) so no upstream file is touched.
fn find_game(app: &AppHandle, id: &str) -> Option<Game> {
    let state = app.state::<AppState>();
    let cache = state.cache.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(game) = cache.library.iter().chain(&cache.gamepass.games).find(|game| game.id == id) {
        return Some(game.clone());
    }
    let (source, _) = id.split_once(':')?;
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    let enabled = match source {
        "epic" => user.settings.sources.epic,
        "gog" => user.settings.sources.gog,
        "amazon" => user.settings.sources.amazon,
        "ea" => user.settings.sources.ea,
        "ubisoft" => user.settings.sources.ubisoft,
        "itch" => user.settings.sources.itch,
        "battlenet" => user.settings.sources.battlenet,
        _ => false,
    };
    if !enabled || !user.accounts.has_external_library(source) {
        return None;
    }
    cache.owned_external.get(source)?.iter().find(|game| game.id == id).cloned()
}

/// One row of `library_list`.
fn row_of(game: &Game) -> Value {
    let mut row = Map::new();
    row.insert("id".into(), json!(clip(&game.id, MAX_ID)));
    row.insert("name".into(), json!(clip(&game.name, MAX_ID)));
    row.insert("source".into(), json!(clip(&game.source, 32)));
    row.insert("installed".into(), json!(game.installed));
    if let Some(size) = game.size_bytes {
        row.insert("sizeBytes".into(), json!(size));
    }
    if let Some(last_played) = game.last_played {
        row.insert("lastPlayed".into(), json!(last_played));
    }
    if game.playtime_minutes > 0 {
        row.insert("playtimeMinutes".into(), json!(game.playtime_minutes));
    }
    if let Some(kind) = &game.kind {
        row.insert("kind".into(), json!(clip(kind, 32)));
    }
    Value::Object(row)
}

fn library_list(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let source = match args.get("source") {
        Some(Value::String(value)) => {
            let value = value.trim().to_ascii_lowercase();
            if value.len() > 32 || value.chars().any(char::is_control) {
                return Err("Invalid source".into());
            }
            (!value.is_empty()).then_some(value)
        }
        Some(Value::Null) | None => None,
        Some(_) => return Err("source must be a string".into()),
    };
    let installed = match args.get("installed") {
        Some(Value::Bool(value)) => Some(*value),
        Some(Value::Null) | None => None,
        Some(_) => return Err("installed must be true or false".into()),
    };
    let query = match args.get("query") {
        Some(Value::String(value)) => {
            if value.chars().count() > 120 {
                return Err("Query is too long".into());
            }
            let value = value.trim().to_lowercase();
            (!value.is_empty()).then_some(value)
        }
        Some(Value::Null) | None => None,
        Some(_) => return Err("query must be a string".into()),
    };
    let limit = match args.get("limit") {
        Some(Value::Number(value)) => value
            .as_u64()
            .map(|limit| limit.clamp(1, MAX_LIMIT as u64) as usize)
            .ok_or("limit must be a whole number")?,
        Some(Value::Null) | None => DEFAULT_LIMIT,
        Some(_) => return Err("limit must be a whole number".into()),
    };

    let state = app.state::<AppState>();
    // Same lock order as Aster's own library snapshot: cache first, then user.
    let cache = state.cache.lock().unwrap_or_else(|error| error.into_inner());
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    let mut seen: HashSet<&str> = HashSet::new();
    let mut candidates: Vec<&Game> = Vec::new();
    for game in cache.library.iter().chain(cache.gamepass.games.iter()) {
        if seen.insert(game.id.as_str()) {
            candidates.push(game);
        }
    }
    // Linked stores' owned libraries, only while the source is enabled and the account is linked,
    // as external_stores::merge does for the library snapshot.
    for (provider, owned) in &cache.owned_external {
        let enabled = match provider.as_str() {
            "epic" => user.settings.sources.epic,
            "gog" => user.settings.sources.gog,
            "amazon" => user.settings.sources.amazon,
            "ea" => user.settings.sources.ea,
            "ubisoft" => user.settings.sources.ubisoft,
            "itch" => user.settings.sources.itch,
            "battlenet" => user.settings.sources.battlenet,
            _ => false,
        };
        if !enabled || !user.accounts.has_external_library(provider) {
            continue;
        }
        for game in owned {
            if seen.insert(game.id.as_str()) {
                candidates.push(game);
            }
        }
    }
    let mut matched = 0usize;
    let mut rows = Vec::new();
    for game in candidates {
        if source.as_deref().is_some_and(|source| game.source != source) {
            continue;
        }
        if installed.is_some_and(|installed| game.installed != installed) {
            continue;
        }
        if query.as_deref().is_some_and(|query| !game.name.to_lowercase().contains(query)) {
            continue;
        }
        matched += 1;
        if rows.len() < limit {
            rows.push(row_of(game));
        }
    }
    let truncated = matched > rows.len();
    Ok(json!({"games": rows, "total": matched, "truncated": truncated, "limit": limit}))
}

fn running_games(app: &AppHandle) -> Value {
    let state = app.state::<AppState>();
    let running = { state.running.lock().unwrap_or_else(|error| error.into_inner()).clone() };
    let names: Vec<Option<String>> = {
        let cache = state.cache.lock().unwrap_or_else(|error| error.into_inner());
        running
            .iter()
            .map(|entry| cache.library.iter().find(|game| game.id == entry.id).map(|game| clip(&game.name, MAX_ID)))
            .collect()
    };
    let rows: Vec<Value> = running
        .iter()
        .zip(names)
        .map(|(entry, name)| {
            json!({
                "id": clip(&entry.id, MAX_ID),
                "name": name,
                "startedAt": entry.started_at,
                "detected": entry.detected
            })
        })
        .collect();
    json!({"games": rows})
}

fn game_info(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let game = find_game(app, &id).ok_or_else(|| "Game not found".to_string())?;
    serde_json::to_value(&game).map_err(|error| error.to_string())
}

/// Non-secret settings only: no tokens, no keys, no account fields.
fn settings_get(app: &AppHandle) -> Value {
    let state = app.state::<AppState>();
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    let settings = &user.settings;
    let appearance = settings.aster.as_ref().and_then(Value::as_object);
    let pick = |key: &str| {
        appearance
            .and_then(|values| values.get(key))
            .and_then(Value::as_str)
            .map(|value| clip(value, 64))
    };
    json!({
        "sources": {
            "steam": settings.sources.steam,
            "epic": settings.sources.epic,
            "gog": settings.sources.gog,
            "xbox": settings.sources.xbox,
            "ubisoft": settings.sources.ubisoft,
            "amazon": settings.sources.amazon,
            "ea": settings.sources.ea,
            "battlenet": settings.sources.battlenet,
            "itch": settings.sources.itch
        },
        "sounds": settings.sounds,
        "minimizeOnLaunch": settings.minimize_on_launch,
        "trailers": settings.trailers,
        "language": clip(&settings.language, 24),
        "gamePass": settings.game_pass,
        "accent": pick("accent"),
        "theme": pick("theme")
    })
}

async fn tuning_read() -> Result<Value, String> {
    let video = tauri::async_runtime::spawn_blocking(performance::video_memory).await.unwrap_or_default();
    let mixer_result = tauri::async_runtime::spawn_blocking(mixer::apps)
        .await
        .map_err(|_| "The mixer isn't available".to_owned())?;
    let controller = tauri::async_runtime::spawn_blocking(steam_controller::state)
        .await
        .unwrap_or(steam_controller::ControllerState { present: false, steam_running: false });
    let mut out = Map::new();
    out.insert("videoMemory".into(), serde_json::to_value(video).unwrap_or(Value::Null));
    match mixer_result {
        Ok(apps) => {
            out.insert("mixer".into(), serde_json::to_value(apps).unwrap_or(Value::Null));
        }
        Err(error) => {
            out.insert("mixer".into(), json!([]));
            out.insert("mixerError".into(), json!(clip(&error, 120)));
        }
    }
    out.insert("steamController".into(), serde_json::to_value(controller).unwrap_or(Value::Null));
    Ok(Value::Object(out))
}

async fn launch_game(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let game = find_game(app, &id).ok_or_else(|| "Game not found — refresh the library".to_string())?;
    // Cloud saves for a managed store game come down first, as Aster's own launch does; a slow or
    // failed sync never holds the game back.
    let _operation = if crate::cloud_saves::applies(&game) {
        let permit = crate::cloud_saves::game_operation(&game.id).ok_or("Wait for cloud saves to finish")?;
        let _ = tokio::time::timeout(crate::cloud_saves::BEFORE_LAUNCH, crate::cloud_saves::before_launch(app, &game)).await;
        Some(permit)
    } else {
        None
    };
    let target = game.clone();
    let handle = app.clone();
    let skipped = tauri::async_runtime::spawn_blocking(move || {
        #[cfg(windows)]
        {
            launcher::launch(&handle, &target, None, None)
        }
        #[cfg(not(windows))]
        {
            launcher::launch(&handle, &target, None)
        }
    })
    .await
    .map_err(|error| error.to_string())??;
    if skipped.is_none() {
        if game.installed && game.source == "steam" {
            crate::steam_install::observe_launch(app, &id);
        }
        if game.is_app() {
            launcher::mark_app_used(app, &id);
        }
    }
    let skipped = skipped.map(|reason| serde_json::to_value(reason).unwrap_or(Value::Null));
    Ok(json!({"launched": skipped.is_none(), "skipped": skipped}))
}

async fn switch_to_game(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let target = id.clone();
    let handle = app.clone();
    let switched = tauri::async_runtime::spawn_blocking(move || launcher::switch_to(&handle, &target))
        .await
        .map_err(|error| error.to_string())?;
    if switched {
        launcher::mark_app_used(app, &id);
    }
    Ok(json!({"switched": switched}))
}

async fn close_game(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || launcher::close(&handle, &id))
        .await
        .map_err(|error| error.to_string())??;
    Ok(json!({"closed": true}))
}

async fn mixer_set(args: &Value) -> Result<Value, String> {
    let pids: Vec<u32> = match args.get("pids") {
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| item.as_u64().and_then(|pid| u32::try_from(pid).ok()).filter(|pid| *pid > 0))
            .collect::<Option<Vec<u32>>>()
            .ok_or("pids must be positive whole numbers")?,
        _ => return Err("Missing or invalid pids".into()),
    };
    let level = args
        .get("level")
        .and_then(Value::as_u64)
        .ok_or("Missing or invalid level")?;
    if pids.is_empty() || pids.len() > 64 || level > 100 {
        return Err("The mixer isn't available".into());
    }
    let level = level as u8;
    let target = pids.clone();
    tauri::async_runtime::spawn_blocking(move || mixer::set_level(&target, level))
        .await
        .map_err(|_| "The mixer isn't available".to_owned())??;
    Ok(json!({"ok": true, "pids": pids, "level": level}))
}

async fn mic_mute(args: &Value) -> Result<Value, String> {
    let muted = args
        .get("muted")
        .and_then(Value::as_bool)
        .ok_or("muted must be true or false")?;
    tauri::async_runtime::spawn_blocking(move || mixer::set_mic_muted(muted))
        .await
        .map_err(|_| "Could not change the microphone".to_owned())??;
    Ok(json!({"muted": muted}))
}

async fn power_sleep() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(power::sleep)
        .await
        .map_err(|_| "Could not put the PC to sleep".to_owned())??;
    Ok(json!({"sleeping": true}))
}
