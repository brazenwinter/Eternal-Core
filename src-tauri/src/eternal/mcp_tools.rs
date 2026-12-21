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
//!
//! Core 2.0.0 (Mark II) read-only tier, added on top of the first sixteen:
//! - Forge reads: `forge_state(id)` (one game: summary, anti-cheat, profiles, frameworks, plugins, storage),
//!   `forge_mods(id)` (the mod list), `forge_jobs()` (downloads/installs in flight), `forge_storage()`
//!   (space Forge uses), `forge_nexus_status()` (key present, never the key);
//! - Core Control reads: `control_state()`, `control_profiles(kind?)`, `control_profile(id, kind)`,
//!   `control_game_mode(id)`; no profile writes;
//! - 2.0 reads: `warp_launcher_state()`, `lgtv_status()` (paired + firewall blocking), `capture_status()`;
//!   and a sibling read `fps_status()` (PresentMon readiness) so `tuning_read` stays one call.
//! No new writes: Forge writes (install/update/remove/profile), Core Control writes (any `*_save`,
//! `control_profile_choose`, `control_show_all`), `lgtv_firewall_open`, `warp_launcher_step_aside` and
//! `steam_install_begin` are left out on purpose; see docs/eternal/MCP-DESIGN.md.

use std::collections::HashSet;

use serde::Serialize;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager};

use super::control;
use super::forge;
use super::{lgtv, mixer, performance, power, presentmon, steam_controller, warp_launchers};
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
        spec(
            "custom_game_add",
            "Adds a custom game (or app shortcut) to Core's library: an .exe, .lnk, .url or .bat/.cmd path. Same code path as Core's own Add a game button.",
            json!({
                "path": {"type": "string", "description": "Full path to the .exe, .lnk, .url, .bat or .cmd file to launch."},
                "name": {"type": "string", "description": "Optional display name; defaults to the program name or file stem."},
                "target": {"type": "string", "description": "Optional for shortcuts: the .exe they point at."}
            }),
            &["path"],
        ),
        spec(
            "custom_game_remove",
            "Removes a custom game from Core's library by its id (id starts with custom:).",
            json!({
                "id": {"type": "string", "description": "The custom game's library id (custom:<id>)."}
            }),
            &["id"],
        ),
        spec(
            "app_add",
            "Adds an app from Core's own Add an app list (app_choices) to the Apps tab, by its target.",
            json!({
                "target": {"type": "string", "description": "The app's target, as app_choices_list reports it."}
            }),
            &["target"],
        ),
        spec(
            "app_choices_list",
            "Lists the apps Core's Add an app screen currently offers, with each one's target, name and kind. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "art_set",
            "Sets a game's artwork: an https image URL or a local image file path (copied so it survives the original moving). Omit src (or null) to go back to the stores' art.",
            json!({
                "id": {"type": "string", "description": "The game's library id."},
                "kind": {"type": "string", "enum": ["cover", "square_cover", "hero", "logo", "icon"], "description": "Which piece of art to set."},
                "src": {"type": ["string", "null"], "description": "An https image URL, a local image path, or null to clear."}
            }),
            &["id", "kind"],
        ),
        // ——— Core 2.0.0 (Mark II), read-only ———
        spec(
            "forge_state",
            "What Forge knows about one installed game: whether it is anti-cheat locked, its profiles and active one, mod counts, pending updates, frameworks, plugins, last-good point and whether changes are waiting for the game to close. Makes no record for a game Forge has never seen. Read-only.",
            json!({
                "id": {"type": "string", "description": "The game's library id."}
            }),
            &["id"],
        ),
        spec(
            "forge_mods",
            "Lists a game's Forge mods with enabled state, load order, version, source, clashes, pending update and size. Read-only.",
            json!({
                "id": {"type": "string", "description": "The game's library id."}
            }),
            &["id"],
        ),
        spec(
            "forge_jobs",
            "Lists Forge downloads and installs: state, progress, error and any FOMOD installer waiting for choices. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "forge_storage",
            "How much space Forge uses (staged mods, save copies, patched ROMs) per game, and what could be freed. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "forge_nexus_status",
            "Whether a Nexus Mods key is stored, and the account name and premium flag Nexus last gave. Never the key. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "control_state",
            "Core Control's state: virtual-pad driver, HidHide and driver presence, whether controllers are hidden, the game owning the pads and the live pads. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "control_profiles",
            "Lists Core Control controller profiles (optionally for one kind of controller), or one profile by id. Never returns the choices table. Read-only.",
            json!({
                "kind": {"type": "string", "description": "Optional controller kind (dualsense, xbox, steam, steam2026, pro3, arcade, n64, gamecube, wiimote, generic)."},
                "profile": {"type": "string", "description": "Optional: return just this profile id instead of the list."}
            }),
            &[],
        ),
        spec(
            "control_game_mode",
            "Which controller mode a game gets right now (core, steam or direct), the player's own pick if any and why. Read-only.",
            json!({
                "id": {"type": "string", "description": "The game's library id."}
            }),
            &["id"],
        ),
        spec(
            "warp_launcher_state",
            "Which launcher Warp is covering now, or stepped aside for in the last few seconds. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "lgtv_status",
            "Whether an LG TV is paired, and whether Windows Firewall would keep its answers out. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "capture_status",
            "Whether a clip is recording, where Core saves captures and whether Game Bar's captures are on. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "fps_status",
            "Whether frame rates can be read (PresentMon present, approved and running) and how. Read-only.",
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
        "custom_game_add" => custom_game_add(app, &args).await,
        "custom_game_remove" => custom_game_remove(app, &args).await,
        "app_add" => app_add(app, &args).await,
        "app_choices_list" => Ok(app_choices_list(app).await?),
        "art_set" => art_set(app, &args).await,
        "forge_state" => forge_state(app, &args).await,
        "forge_mods" => forge_mods(app, &args).await,
        "forge_jobs" => Ok(forge_jobs().await),
        "forge_storage" => Ok(forge_storage().await),
        "forge_nexus_status" => forge_nexus_status().await,
        "control_state" => Ok(control_state().await),
        "control_profiles" => control_profiles(&args).await,
        "control_game_mode" => control_game_mode(app, &args).await,
        "warp_launcher_state" => Ok(warp_launcher_state()),
        "lgtv_status" => Ok(lgtv_status().await),
        "capture_status" => capture_status().await,
        "fps_status" => Ok(fps_status().await),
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

/// A full path argument: longer than an id, but still bounded and free of control characters.
fn required_path(args: &Value, key: &str) -> Result<String, String> {
    let value = args
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("Missing or invalid {key}"))?;
    if value.len() > 4096 || value.chars().any(char::is_control) {
        return Err(format!("Invalid {key}"));
    }
    Ok(value.to_string())
}

async fn custom_game_add(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let path = required_path(args, "path")?;
    let name = match args.get("name") {
        Some(Value::String(value)) if !value.trim().is_empty() => Some(clip(value.trim(), 180)),
        _ => None,
    };
    let target = match args.get("target") {
        Some(Value::String(value)) if !value.trim().is_empty() => Some(clip(value.trim(), MAX_ID)),
        _ => None,
    };
    let handle = app.clone();
    let games = crate::add_custom_game(handle, path, name, target).await?;
    Ok(json!({"ok": true, "count": games.len()}))
}

async fn custom_game_remove(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    if !id.starts_with("custom:") {
        return Err("Only custom games can be removed with this tool".into());
    }
    let handle = app.clone();
    let games = crate::remove_custom_game(handle, id).await?;
    Ok(json!({"ok": true, "count": games.len()}))
}

async fn app_add(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let target = required_id(args, "target")?;
    let handle = app.clone();
    let games = crate::add_app(handle, target).await?;
    Ok(json!({"ok": true, "count": games.len()}))
}

async fn app_choices_list(app: &AppHandle) -> Result<Value, String> {
    // The list only exists after Core's own Add an app screen has asked for it, so ask the same
    // function the screen calls; it fills state.app_choices and returns the entries.
    let entries = crate::app_choices(app.clone()).await?;
    let choices: Vec<Value> = entries
        .into_iter()
        .map(|entry| json!({"name": clip(&entry.name, 120), "kind": clip(&entry.kind, 32), "target": clip(&entry.target, MAX_ID)}))
        .collect();
    Ok(json!({"choices": choices}))
}

async fn art_set(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let kind = required_id(args, "kind")?;
    if !matches!(kind.as_str(), "cover" | "square_cover" | "hero" | "logo" | "icon") {
        return Err("Unknown kind of art".into());
    }
    let src = match args.get("src") {
        Some(Value::String(value)) if !value.trim().is_empty() => Some({
            let value = value.trim();
            if value.len() > 4096 || value.chars().any(char::is_control) {
                return Err("Invalid src".into());
            }
            value.to_string()
        }),
        _ => None,
    };
    let artwork = crate::set_art(app.state::<AppState>(), id, kind, src, None).await?;
    let value = serde_json::to_value(&artwork).unwrap_or(Value::Null);
    Ok(json!({"ok": true, "art": value.get("picked").cloned().unwrap_or(Value::Null)}))
}

// ——— Core 2.0.0 (Mark II): read-only tools ———

/// Whether the game is running according to AppState (same source `running_games` reads).
fn is_running(app: &AppHandle, id: &str) -> bool {
    let state = app.state::<AppState>();
    let running = state.running.lock().unwrap_or_else(|error| error.into_inner());
    running.iter().any(|entry| entry.id == id)
}

/// A Forge GameRef built from a library row, the way the game page builds one (`src/eternal/forge/api.ts`).
/// A ROM game Forge has already seen keeps the folder of its record; otherwise its ROM path is unknown here,
/// so Forge answers as for a game without a folder (the record that exists is still read).
fn forge_ref(app: &AppHandle, id: &str) -> Result<forge::game::GameRef, String> {
    let game = find_game(app, id).ok_or_else(|| "Game not found".to_string())?;
    if game.is_app() {
        return Err("Forge only covers games, not apps".into());
    }
    let running = is_running(app, &game.id);
    let rom = game.emulation_platform.is_some();
    let dir = game.install_dir.clone();
    let appid = game.steam_app_id.or_else(|| {
        if game.source == "steam" { game.source_id.parse::<u32>().ok() } else { None }
    });
    let kind = if rom || dir.is_none() { "rom" } else { "pc" };
    Ok(forge::game::GameRef {
        id: game.id.clone(),
        name: game.name.clone(),
        dir,
        appid,
        kind: kind.into(),
        rom: None,
        platform: game.emulation_platform.clone(),
        running,
    })
}

/// What `forge_game` returns for a game Forge has no record of: an empty view built in memory (nothing is
/// written), the same shape `forge_game` gives.
fn empty_forge_view(game: &forge::game::GameRef) -> Result<forge::game::GameView, String> {
    let mut scratch = forge::store::Db::default();
    let record = forge::game::ensure(&mut scratch, game)?;
    Ok(forge::game::view(&record, game.running))
}

async fn forge_state(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let game = forge_ref(app, &id)?;
    let id = game.id.clone();
    let view = tauri::async_runtime::spawn_blocking(move || -> Result<forge::game::GameView, String> {
        match forge::store::read(|db| db.games.get(&id).cloned())? {
            Some(record) => {
                let running = game.running || forge::game::is_running(&record, false);
                Ok(forge::game::view(&record, running))
            }
            None => empty_forge_view(&game),
        }
    })
    .await
    .map_err(|error| error.to_string())??;
    serde_json::to_value(&view).map_err(|error| error.to_string())
}

async fn forge_mods(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let game = forge_ref(app, &id)?;
    let id = game.id.clone();
    let view = tauri::async_runtime::spawn_blocking(move || -> Result<forge::game::GameView, String> {
        match forge::store::read(|db| db.games.get(&id).cloned())? {
            Some(record) => Ok(forge::game::view(&record, game.running)),
            None => empty_forge_view(&game),
        }
    })
    .await
    .map_err(|error| error.to_string())??;
    let mods: Vec<Value> = view
        .mods
        .iter()
        .enumerate()
        .map(|(index, entry)| {
            json!({
                "order": index,
                "id": clip(&entry.id, MAX_ID),
                "name": clip(&entry.name, 200),
                "version": clip(&entry.version, 60),
                "author": clip(&entry.author, 120),
                "category": clip(&entry.category, 60),
                "source": clip(&entry.source, 32),
                "kind": clip(&entry.kind, 32),
                "on": entry.on,
                "clashes": entry.clashes,
                "update": entry.update.as_deref().map(|value| clip(value, 60)),
                "warning": entry.warning.as_deref().map(|value| clip(value, 200)),
                "sizeBytes": entry.size,
                "files": entry.files
            })
        })
        .collect();
    Ok(json!({
        "id": clip(&view.id, MAX_ID),
        "name": clip(&view.name, 200),
        "activeProfile": clip(&view.active, 60),
        "profiles": view.profiles.iter().map(|profile| json!({
            "name": clip(&profile.name, 60),
            "mods": profile.mods,
            "offline": profile.offline
        })).collect::<Vec<_>>(),
        "running": view.running,
        "waiting": view.waiting,
        "mods": mods,
        "total": view.mods.len()
    }))
}

async fn forge_jobs() -> Value {
    // forge_jobs is a #[tauri::command] on the forge module; called directly, as the command calls jobs::jobs().
    let jobs = forge::forge_jobs().await;
    let rows: Vec<Value> = jobs
        .iter()
        .map(|job| {
            json!({
                "id": clip(&job.id, MAX_ID),
                "gameId": clip(&job.game_id, MAX_ID),
                "gameName": clip(&job.game_name, 200),
                "name": clip(&job.name, 200),
                "source": clip(&job.source, 32),
                "state": clip(&job.state, 32),
                "received": job.received,
                "total": job.total,
                "error": job.error.as_deref().map(|value| clip(value, 200)),
                "waitingForChoices": job.installer.is_some(),
                "at": job.at
            })
        })
        .collect();
    json!({"jobs": rows, "total": rows.len()})
}

async fn forge_storage() -> Value {
    let space = forge::forge_storage().await;
    let games: Vec<Value> = space
        .games
        .iter()
        .map(|game| json!({
            "id": clip(&game.id, MAX_ID),
            "name": clip(&game.name, 200),
            "stagedBytes": game.staged,
            "saveBytes": game.saves
        }))
        .collect();
    let spare: Vec<Value> = space
        .spare
        .iter()
        .map(|item| json!({
            "kind": clip(&item.kind, 32),
            "gameId": clip(&item.game_id, MAX_ID),
            "modId": item.mod_id.as_deref().map(|value| clip(value, MAX_ID)),
            "label": clip(&item.label, 200),
            "bytes": item.bytes
        }))
        .collect();
    json!({"games": games, "patchedBytes": space.patched, "spare": spare, "totalBytes": space.total})
}

async fn forge_nexus_status() -> Result<Value, String> {
    // check=false: never asks Nexus, only what Core already stored.
    let status = forge::forge_nexus_status(None).await?;
    Ok(json!({
        "key": status.key,
        "premium": status.premium,
        "name": status.name.as_deref().map(|value| clip(value, 120))
    }))
}

async fn control_state() -> Value {
    let state = control::control_state().await;
    let pads: Vec<Value> = state
        .pads
        .iter()
        .map(|pad| json!({
            "key": clip(&pad.key, 80),
            "player": pad.player,
            "kind": clip(pad.kind, 32),
            "name": clip(&pad.name, 120),
            "vendor": pad.vendor,
            "product": pad.product
        }))
        .collect();
    json!({
        "driver": state.driver,
        "vibeshine": state.vibeshine,
        "vigem": state.vigem,
        "hidhide": state.hidhide,
        "steamXboxOff": state.steam_xbox_off,
        "showAll": state.show_all,
        "game": state.game.as_deref().map(|value| clip(value, MAX_ID)),
        "gameName": state.game_name.as_deref().map(|value| clip(value, 200)),
        "hidden": state.hidden,
        "notice": state.notice.as_deref().map(|value| clip(value, 200)),
        "pads": pads
    })
}

async fn control_profiles(args: &Value) -> Result<Value, String> {
    let kind = match args.get("kind") {
        Some(Value::String(value)) if !value.trim().is_empty() => {
            let value = value.trim().to_ascii_lowercase();
            if value.len() > 32 || value.chars().any(char::is_control) {
                return Err("Invalid kind".into());
            }
            Some(value)
        }
        Some(Value::Null) | None => None,
        Some(Value::String(_)) => None,
        Some(_) => return Err("kind must be a string".into()),
    };
    let wanted = match args.get("profile") {
        Some(Value::String(value)) if !value.trim().is_empty() => Some(required_id(args, "profile")?),
        Some(Value::Null) | None => None,
        Some(Value::String(_)) => None,
        Some(_) => return Err("profile must be a string".into()),
    };
    let profiles = control::control_profiles(kind).await;
    if let Some(id) = wanted {
        let found = profiles.into_iter().find(|profile| profile.id == id);
        let Some(profile) = found else {
            return Err("Profile not found".into());
        };
        return serde_json::to_value(&profile).map_err(|error| error.to_string());
    }
    let rows: Vec<Value> = profiles
        .iter()
        .map(|profile| json!({
            "id": clip(&profile.id, MAX_ID),
            "name": clip(&profile.name, 80),
            "kind": clip(&profile.kind, 32),
            "game": profile.game.as_deref().map(|value| clip(value, MAX_ID)),
            "gameName": profile.game_name.as_deref().map(|value| clip(value, 200))
        }))
        .collect();
    Ok(json!({"profiles": rows, "total": rows.len()}))
}

async fn control_game_mode(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let game = find_game(app, &id).ok_or_else(|| "Game not found".to_string())?;
    let reference = control::GameRef {
        id: game.id.clone(),
        name: game.name.clone(),
        source: game.source.clone(),
        source_id: game.source_id.clone(),
        emulation_platform: game.emulation_platform.clone(),
    };
    // effective_mode only reads settings and the controller/Steam-input caches; no Steam lookup is made.
    tauri::async_runtime::spawn_blocking(move || control::effective_mode(&reference))
        .await
        .map(|mode| json!({"mode": mode.mode, "chosen": mode.chosen, "reason": mode.reason}))
        .map_err(|_| "Core Control isn't available".to_string())
}

fn warp_launcher_state() -> Value {
    let state = warp_launchers::state();
    json!({
        "covering": state.covering.as_deref().map(|value| clip(value, 80)),
        "steppedAside": state.stepped_aside.as_deref().map(|value| clip(value, 80))
    })
}

async fn lgtv_status() -> Value {
    let firewall_blocking = tauri::async_runtime::spawn_blocking(lgtv::firewall_blocks).await.unwrap_or(false);
    json!({"paired": lgtv::paired(), "firewallBlocking": firewall_blocking})
}

async fn capture_status() -> Result<Value, String> {
    // Mirrors the private CaptureStatus command in eternal/mod.rs (which is not reachable from here).
    let folder = tauri::async_runtime::spawn_blocking(|| {
        let folder = super::capture::folder();
        let game_bar_folder = super::capture::game_bar_folder();
        json!({
            "recordingSince": super::capture::recording_since(),
            "folder": folder.as_deref().map(|path| clip(&path.to_string_lossy(), 4096)),
            "gameBarFolder": game_bar_folder.as_deref().map(|path| clip(&path.to_string_lossy(), 4096)),
            "gameBarCaptures": super::capture::game_bar::captures_on()
        })
    })
    .await
    .map_err(|_| "Capture status isn't available".to_string())?;
    Ok(folder)
}

async fn fps_status() -> Value {
    let status = tauri::async_runtime::spawn_blocking(presentmon::status).await.unwrap_or_default();
    serde_json::to_value(status).unwrap_or(Value::Null)
}
