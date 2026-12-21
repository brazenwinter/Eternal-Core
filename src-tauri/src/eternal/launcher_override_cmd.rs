//! Core 2.0.0: the "Launch through…" commands (Game settings › Launch). The choice itself lives in
//! `settings.aster.eternal.gameLaunchers[<game id>] = { program, args?, cwd? }` and is read at launch by
//! eternal/launcher_override.rs. These commands are the page's read and write, and a folder picker over
//! Aster's own `pick::list_dir` (the same file browser the emulator pages use).

use tauri::{AppHandle, Manager};

use super::launcher_override::{self, MAX_PATH};

/// What the Game settings page shows for one game: the saved choice, whether its program is still there,
/// and the game's own location (the default argument the override adds).
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LauncherOverrideView {
    pub game_id: String,
    pub program: String,
    pub args: String,
    pub cwd: String,
    pub exists: bool,
    pub target: String,
}

fn view(settings: &crate::store::Settings, id: &str, target: String) -> LauncherOverrideView {
    match super::launcher_override_value(settings, id) {
        Some(choice) => LauncherOverrideView {
            game_id: id.to_string(),
            exists: launcher_override::exists(&choice.program),
            program: choice.program,
            args: choice.args,
            cwd: choice.cwd,
            target,
        },
        None => LauncherOverrideView {
            game_id: id.to_string(), program: String::new(), args: String::new(), cwd: String::new(), exists: false, target,
        },
    }
}

/// Game settings › Launch: the choice saved for this game (empty when it launches as it is).
#[tauri::command]
pub(crate) fn launcher_override_get(app: AppHandle, id: String) -> LauncherOverrideView {
    let state = app.state::<crate::store::AppState>();
    let game = crate::find_game(&state, &id);
    let target = game.as_ref().map(launcher_override::target_argument).unwrap_or_default();
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    view(&user.settings, &id, target)
}

/// Game settings › Launch: saves the program this game launches through. `args` and `cwd` may be empty
/// (the game's location is added after the program's own arguments; the folder is the game's own).
#[tauri::command]
pub(crate) fn launcher_override_set(app: AppHandle, id: String, program: String, args: Option<String>, cwd: Option<String>) -> Result<LauncherOverrideView, String> {
    let choice = launcher_override::valid(&program, args.as_deref().unwrap_or_default(), cwd.as_deref().unwrap_or_default())?;
    if !id_is_sane(&id) { return Err("Invalid game id".into()); }
    let state = app.state::<crate::store::AppState>();
    if crate::find_game(&state, &id).is_none() { return Err("Game not found".into()); }
    let target = crate::find_game(&state, &id).map(|game| launcher_override::target_argument(&game)).unwrap_or_default();
    let mut user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    let previous = user.settings.aster.clone();
    {
        let aster = user.settings.aster.get_or_insert_with(|| serde_json::json!({})).as_object_mut().ok_or("Could not save changes")?;
        let eternal = aster.entry("eternal".to_string()).or_insert_with(|| serde_json::json!({})).as_object_mut().ok_or("Could not save changes")?;
        let games = eternal.entry("gameLaunchers".to_string()).or_insert_with(|| serde_json::json!({})).as_object_mut().ok_or("Could not save changes")?;
        games.insert(id.clone(), serde_json::to_value(&choice).map_err(|error| error.to_string())?);
    }
    if let Err(error) = state.save_user_checked(&user) {
        user.settings.aster = previous;
        return Err(error);
    }
    crate::log::info(&format!("[core] launch override {id}: through {} ({})", choice.program, choice.args));
    Ok(view(&user.settings, &id, target))
}

/// Game settings › Launch: the game launches as it is again (its own program or URI).
#[tauri::command]
pub(crate) fn launcher_override_clear(app: AppHandle, id: String) -> LauncherOverrideView {
    let state = app.state::<crate::store::AppState>();
    let game = crate::find_game(&state, &id);
    let target = game.as_ref().map(launcher_override::target_argument).unwrap_or_default();
    let mut user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    let previous = user.settings.aster.clone();
    if let Some(games) = user.settings.aster.as_mut().and_then(|aster| aster.get_mut("eternal"))
        .and_then(|eternal| eternal.get_mut("gameLaunchers")).and_then(|games| games.as_object_mut())
    {
        games.remove(&id);
    }
    if user.settings.aster != previous && state.save_user_checked(&user).is_err() {
        user.settings.aster = previous;
    }
    view(&user.settings, &id, target)
}

/// The picker's listing: Aster's own `pick::list_dir`, as a folder browser for the program (only .exe,
/// .bat, .cmd, .lnk at its top) and a folder browser for `cwd`.
#[tauri::command]
pub(crate) async fn launcher_pick_program(path: Option<String>, kind: String) -> Result<serde_json::Value, String> {
    let dir = match path {
        Some(path) if !path.trim().is_empty() => {
            if path.len() > MAX_PATH || path.chars().any(char::is_control) { return Err("Invalid folder".into()); }
            Some(path)
        }
        _ => None,
    };
    let listing = tauri::async_runtime::spawn_blocking(move || crate::pick::list_dir(dir.as_deref(), false, false, false))
        .await.map_err(|error| error.to_string())??;
    let files: Vec<serde_json::Value> = listing.entries.iter()
        .map(|entry| serde_json::json!({"name": entry.name, "path": entry.path, "kind": entry.kind}))
        .collect();
    Ok(serde_json::json!({
        "path": listing.path, "parent": listing.parent,
        "kind": if kind == "program" { "program" } else { "folder" },
        "entries": files,
    }))
}

fn id_is_sane(id: &str) -> bool {
    !id.is_empty() && id.len() <= 200 && !id.chars().any(char::is_control)
}
