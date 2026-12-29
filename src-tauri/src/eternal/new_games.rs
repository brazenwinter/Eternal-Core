//! Core 3.4.0 (drawings 1 to 9, M33Coming to M33Motion; signed off 25 Dec): what the new-games screens need from the PC and
//! from Steam's public store. Nothing here signs in, holds a key or brings Steam's window forward.
//!
//! - Coming up and Series you love: each game's exact release moment, how precisely Steam names it, and its franchises
//!   (`IStoreBrowseService/GetItems`, the same public call vr.rs and the store make), and Steam's public store search for a
//!   series' name (`api/storesearch`), so a sequel with a Steam page is found.
//! - Launch night: whether an owned game can be preloaded, read from Steam's own local cache (`appinfo › common ›
//!   releasestate` = "preloadonly", steam_types.rs reads the file), so nothing asks Steam and Steam never comes forward.
//! - The Steam Frame: whether SteamVR is running and the headset is in use, from the running processes.
//! - Steam Workshop items: what Steam has installed for a game (`steamapps/workshop/appworkshop_<appid>.acf`), each item's
//!   folder size and files, and its title and description from Steam's public `GetPublishedFileDetails`. Look only: Core
//!   never writes in Steam's Workshop folders.
//! - PC ports: RecompLauncher's and the ports' Start menu shortcuts (Core doesn't know RecompLauncher's own files, a beta),
//!   opened only when the user presses a button that says so; and the ports linked to their original games, so
//!   RetroAchievements pop-ups (achievement_events.rs) come for a port that supports them, and not when the port shows its own.

use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const ITEMS: &str = "https://api.steampowered.com/IStoreBrowseService/GetItems/v1";
const SEARCH: &str = "https://store.steampowered.com/api/storesearch/";
const FILE_DETAILS: &str = "https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/";
const BATCH: usize = 100;

// ---- Coming up and Series you love ----------------------------------------------------------------------------------------

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ComingDetail {
    pub appid: u32,
    /// Steam's release moment (unix seconds). Exact only when `display` is a full date.
    pub release_at: Option<i64>,
    /// Steam's `coming_soon_display`: "date_full", "date_month", "date_quarter", "date_year", "text_comingsoon"…
    pub display: Option<String>,
    pub coming: bool,
    /// Steam's franchise names for the game ("Tide Runner").
    pub franchises: Vec<String>,
}

fn stamp_of(value: &Value) -> Option<i64> {
    value.as_i64().or_else(|| value.as_str().and_then(|text| text.parse().ok())).filter(|stamp| *stamp > 0)
}

fn detail_of(item: &Value) -> Option<ComingDetail> {
    let appid = item.get("appid")?.as_u64().and_then(|id| u32::try_from(id).ok()).filter(|id| *id > 0)?;
    let release = item.get("release");
    let release_at = release.and_then(|release| release.get("steam_release_date")).and_then(stamp_of);
    let display = release.and_then(|release| release.get("coming_soon_display")).and_then(Value::as_str).map(str::to_owned);
    let coming = release.and_then(|release| release.get("is_coming_soon")).and_then(Value::as_bool).unwrap_or(false);
    let franchises = item.pointer("/basic_info/franchises").and_then(Value::as_array).into_iter().flatten()
        .filter_map(|entry| entry.get("name").and_then(Value::as_str))
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty() && name.chars().count() <= 120)
        .take(4).collect();
    Some(ComingDetail { appid, release_at, display, coming, franchises })
}

/// Release moments and franchises for these Steam games (at most 400 a call).
#[tauri::command]
pub async fn core_coming_details(ids: Vec<u32>) -> Result<Vec<ComingDetail>, String> {
    let ids: Vec<u32> = ids.into_iter().filter(|id| *id > 0).collect::<HashSet<_>>().into_iter().take(400).collect();
    let mut out = Vec::new();
    for batch in ids.chunks(BATCH) {
        let query = json!({
            "ids": batch.iter().map(|appid| json!({ "appid": appid })).collect::<Vec<_>>(),
            "context": { "language": "english", "country_code": "US" },
            "data_request": { "include_basic_info": true, "include_release": true },
        });
        let answer = crate::art::get_json(crate::art::client().get(ITEMS).query(&[("input_json", query.to_string())])).await
            .ok_or("Steam's store couldn't be reached")?;
        let items = answer.pointer("/response/store_items").and_then(Value::as_array).ok_or("Steam's store answered oddly")?;
        out.extend(items.iter().filter_map(detail_of));
    }
    crate::log::info(&format!("[core:newgames] coming details: {} of {} games", out.len(), ids.len()));
    Ok(out)
}

fn search_ids(answer: &Value) -> Vec<u32> {
    answer.get("items").and_then(Value::as_array).into_iter().flatten()
        .filter(|item| item.get("type").and_then(Value::as_str).is_none_or(|kind| kind == "app"))
        .filter_map(|item| item.get("id")?.as_u64().and_then(|id| u32::try_from(id).ok()))
        .take(25).collect()
}

/// Steam's public store search for a series' name: the app ids it lists (the caller keeps only those of the same franchise).
#[tauri::command]
pub async fn core_series_search(name: String) -> Result<Vec<u32>, String> {
    let name: String = name.chars().filter(|c| !c.is_control()).take(80).collect();
    let name = name.trim();
    if name.is_empty() { return Ok(Vec::new()); }
    let answer = crate::art::get_json(crate::art::client().get(SEARCH).query(&[("term", name), ("l", "english"), ("cc", "US")])).await
        .ok_or("Steam's store couldn't be reached")?;
    Ok(search_ids(&answer))
}

/// Store entries for these Steam games (tiles for Coming up and its series), in Steam's own shape.
#[tauri::command]
pub async fn core_store_games(ids: Vec<u32>, language: String) -> Result<Vec<crate::model::Game>, String> {
    let ids: Vec<u32> = ids.into_iter().filter(|id| *id > 0).take(200).collect();
    if ids.is_empty() { return Ok(Vec::new()); }
    let language: String = language.chars().filter(char::is_ascii_alphabetic).take(20).collect();
    let language = if language.is_empty() { "english".to_owned() } else { language };
    let names = crate::steam_store::genre_names(&language).await.unwrap_or_default();
    crate::steam_store::games_of(&ids, &language, &names).await.ok_or_else(|| "Couldn't reach Steam".to_owned())
}

// ---- Launch night: preloads, from Steam's own cache -------------------------------------------------------------------------

/// Steam's release state for each id its local cache holds ("released", "prerelease", "preloadonly", …), lower case.
#[tauri::command]
pub async fn core_release_states(ids: Vec<u32>) -> HashMap<u32, String> {
    if ids.is_empty() || ids.len() > 2000 { return HashMap::new(); }
    tauri::async_runtime::spawn_blocking(move || release_states(&ids)).await.unwrap_or_default()
}

fn release_states(ids: &[u32]) -> HashMap<u32, String> {
    let Some(path) = super::steam_types::appinfo_path() else { return HashMap::new() };
    let Ok(file) = std::fs::File::open(&path) else { return HashMap::new() };
    let wanted: HashSet<u32> = ids.iter().copied().collect();
    match super::steam_types::read_blocks(std::io::BufReader::new(file), &wanted) {
        Ok((_, strings, blocks)) => blocks.into_iter()
            .filter_map(|(id, data)| super::steam_types::common_value(&data, strings.as_deref(), "releasestate").map(|state| (id, state.to_ascii_lowercase())))
            .collect(),
        Err(reason) => {
            crate::log::warn(&format!("[core:newgames] preload check: appinfo.vdf not read ({reason})"));
            HashMap::new()
        }
    }
}

// ---- The Steam Frame ------------------------------------------------------------------------------------------------------

#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VrState {
    /// SteamVR's server or its monitor window is running.
    pub steamvr: bool,
    /// SteamVR's compositor is running: a headset answered and is drawing.
    pub headset: bool,
}

#[tauri::command]
pub async fn core_vr_state() -> VrState {
    tauri::async_runtime::spawn_blocking(|| VrState {
        steamvr: super::procs::running("vrserver.exe") || super::procs::running("vrmonitor.exe"),
        headset: super::procs::running("vrcompositor.exe"),
    }).await.unwrap_or_default()
}

/// SteamVR's own Steam app: started through Steam's protocol (no window of Steam's comes forward for it) when he presses
/// Play on a VR game and SteamVR isn't running yet. SteamVR then finds the paired headset by itself.
const STEAMVR_APP: u32 = 250820;

#[tauri::command]
pub async fn core_vr_start() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        if super::procs::running("vrserver.exe") || super::procs::running("vrmonitor.exe") { return Ok(()); }
        crate::log::info("[core:newgames] steam frame: starting SteamVR for a VR game");
        shell_open(&format!("steam://rungameid/{STEAMVR_APP}"))
    }).await.map_err(|_| "SteamVR couldn't be started".to_owned())?
}

// ---- Steam Workshop items (look only) -------------------------------------------------------------------------------------

/// "Open in Steam" on a Workshop item: its page in Steam (the button says Steam will come forward). Subscribing, rating and
/// removing stay there.
#[tauri::command]
pub async fn core_workshop_open(id: String) -> Result<(), String> {
    if id.is_empty() || id.len() > 20 || !id.bytes().all(|byte| byte.is_ascii_digit()) { return Err("That isn't a Workshop item".into()); }
    crate::log::info(&format!("[core:newgames] workshop: opening item {id} in Steam (his press)"));
    tauri::async_runtime::spawn_blocking(move || shell_open(&format!("steam://url/CommunityFilePage/{id}"))).await.map_err(|_| "Couldn't open Steam".to_owned())?
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkshopItem {
    pub id: String,
    pub title: String,
    pub description: String,
    /// Bytes in its folder, as Steam keeps it.
    pub size: u64,
    /// When Steam last updated it (unix seconds).
    pub updated: i64,
    /// Its files, relative to its folder ("/" separated, at most 2000).
    pub files: Vec<String>,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkshopClash { pub item: String, pub r#mod: String, pub files: usize }

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Workshop { pub items: Vec<WorkshopItem>, pub clashes: Vec<WorkshopClash> }

/// The Workshop items Steam has installed for one game, from every Steam library: (id, size, time updated, folder).
fn installed_items(appid: u32) -> Vec<(String, u64, i64, PathBuf)> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for apps in crate::library::steam::watched_folders() {
        let workshop = apps.join("workshop");
        let Ok(text) = std::fs::read_to_string(workshop.join(format!("appworkshop_{appid}.acf"))) else { continue };
        for (id, size, updated) in manifest_items(&text) {
            if !seen.insert(id.clone()) { continue; }
            let folder = workshop.join("content").join(appid.to_string()).join(&id);
            out.push((id, size, updated, folder));
        }
    }
    out
}

/// `AppWorkshop › WorkshopItemsInstalled` in an appworkshop manifest: each item's id, size and time updated.
fn manifest_items(text: &str) -> Vec<(String, u64, i64)> {
    let manifest = crate::vdf::parse(text);
    let Some(items) = manifest.path(&["AppWorkshop", "WorkshopItemsInstalled"]) else { return Vec::new() };
    items.entries().iter()
        .filter(|(id, _)| !id.is_empty() && id.len() <= 20 && id.bytes().all(|byte| byte.is_ascii_digit()))
        .map(|(id, entry)| (id.clone(),
            entry.str("size").and_then(|size| size.parse().ok()).unwrap_or(0),
            entry.str("timeupdated").and_then(|time| time.parse().ok()).unwrap_or(0)))
        .collect()
}

/// An item folder's files (relative, "/" separated) and their total size, read at most four folders deep and 2000 files.
fn folder_files(root: &Path) -> (Vec<String>, u64) {
    let mut files = Vec::new();
    let mut total = 0u64;
    let mut stack = vec![(root.to_path_buf(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            let path = entry.path();
            if kind.is_dir() {
                if depth < 4 { stack.push((path, depth + 1)); }
            } else if kind.is_file() {
                total += entry.metadata().map(|meta| meta.len()).unwrap_or(0);
                if files.len() < 2000 {
                    if let Ok(rel) = path.strip_prefix(root) { files.push(rel.to_string_lossy().replace('\\', "/")); }
                }
            }
        }
    }
    (files, total)
}

/// Steam's text with its BBCode tags taken out and cut to a few sentences.
fn plain_description(text: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in text.chars() {
        match c {
            '[' => in_tag = true,
            ']' if in_tag => in_tag = false,
            _ if !in_tag => out.push(if c.is_control() { ' ' } else { c }),
            _ => {}
        }
    }
    let words: Vec<&str> = out.split_whitespace().collect();
    let joined = words.join(" ");
    if joined.chars().count() <= 280 { return joined; }
    let short: String = joined.chars().take(280).collect();
    format!("{}…", short.rsplit_once(' ').map(|(part, _)| part).unwrap_or(&short))
}

/// Titles and descriptions for these items from Steam's public file details (no key). Missing ones keep "".
async fn titles(ids: &[String]) -> HashMap<String, (String, String)> {
    let mut out = HashMap::new();
    for batch in ids.chunks(BATCH) {
        let mut body = format!("itemcount={}", batch.len());
        for (index, id) in batch.iter().enumerate() { body.push_str(&format!("&publishedfileids%5B{index}%5D={id}")); }
        let request = crate::art::client().post(FILE_DETAILS)
            .header("Content-Type", "application/x-www-form-urlencoded").body(body);
        let Some(answer) = crate::art::get_json(request).await else { continue };
        for item in answer.pointer("/response/publishedfiledetails").and_then(Value::as_array).into_iter().flatten() {
            let Some(id) = item.get("publishedfileid").and_then(Value::as_str) else { continue };
            let title = item.get("title").and_then(Value::as_str).unwrap_or("").chars().filter(|c| !c.is_control()).take(120).collect::<String>();
            let description = plain_description(item.get("description").and_then(Value::as_str).unwrap_or(""));
            out.insert(id.to_owned(), (title, description));
        }
    }
    out
}

/// Forge's mods for a game and their files, to warn when a Workshop item ships the same file (Core can't say which wins).
fn forge_files(forge_game: &str) -> Vec<(String, Vec<String>)> {
    super::forge::store::read(|db| db.games.get(forge_game).map(|game| {
        let on = game.enabled();
        game.mods.iter().filter(|entry| entry.place == "files" && on.contains(&entry.id))
            .map(|entry| (entry.name.clone(), entry.files.iter().map(|file| file.rel.replace('\\', "/").to_ascii_lowercase()).collect()))
            .collect::<Vec<_>>()
    }).unwrap_or_default()).unwrap_or_default()
}

fn clashes_of(items: &[WorkshopItem], mods: &[(String, Vec<String>)]) -> Vec<WorkshopClash> {
    let mut out = Vec::new();
    for item in items {
        let own: HashSet<String> = item.files.iter().map(|file| file.to_ascii_lowercase()).collect();
        if own.is_empty() { continue; }
        for (name, files) in mods {
            let shared = files.iter().filter(|file| own.contains(*file)).count();
            if shared > 0 { out.push(WorkshopClash { item: item.title.clone(), r#mod: name.clone(), files: shared }); }
        }
    }
    out
}

/// The game's Workshop items, and the ones that ship a file a Forge mod also ships. Empty for a game with no Workshop.
#[tauri::command]
pub async fn core_workshop_items(appid: u32, forge_game: Option<String>) -> Result<Workshop, String> {
    if appid == 0 { return Ok(Workshop::default()); }
    let found = tauri::async_runtime::spawn_blocking(move || installed_items(appid).into_iter().map(|(id, size, updated, folder)| {
        let (files, measured) = folder_files(&folder);
        (id, if measured > 0 { measured } else { size }, updated, files)
    }).collect::<Vec<_>>()).await.map_err(|_| "The Workshop list couldn't be read".to_owned())?;
    if found.is_empty() { return Ok(Workshop::default()); }
    let ids: Vec<String> = found.iter().map(|(id, ..)| id.clone()).collect();
    let named = titles(&ids).await;
    let items: Vec<WorkshopItem> = found.into_iter().map(|(id, size, updated, files)| {
        let (title, description) = named.get(&id).cloned().unwrap_or_default();
        WorkshopItem { title: if title.is_empty() { format!("Workshop item {id}") } else { title }, id, description, size, updated, files }
    }).collect();
    let clashes = match forge_game.filter(|key| !key.is_empty() && key.len() <= 200) {
        Some(key) => { let mods = tauri::async_runtime::spawn_blocking(move || forge_files(&key)).await.unwrap_or_default(); clashes_of(&items, &mods) }
        None => Vec::new(),
    };
    crate::log::info(&format!("[core:newgames] workshop {appid}: {} items, {} clashes with Forge", items.len(), clashes.len()));
    Ok(Workshop { items, clashes })
}

// ---- PC ports ---------------------------------------------------------------------------------------------------------------

/// Shortcuts found by the last look, the only paths `core_port_open` opens.
static FOUND: Mutex<Option<HashSet<String>>> = Mutex::new(None);
/// Ports linked to their original game this run: game id → (the original's console, the port shows its own pop-ups).
static LINKED: Mutex<Option<HashMap<String, (String, bool)>>> = Mutex::new(None);

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PortFinds {
    /// RecompLauncher's Start menu shortcut, if it's installed.
    pub launcher: Option<String>,
    /// For each word asked for, the Start menu shortcut whose name holds it.
    pub ports: Vec<(String, String)>,
}

fn start_menus() -> Vec<PathBuf> {
    ["APPDATA", "PROGRAMDATA"].iter()
        .filter_map(|var| std::env::var_os(var))
        .map(|base| PathBuf::from(base).join("Microsoft").join("Windows").join("Start Menu").join("Programs"))
        .filter(|dir| dir.is_dir())
        .collect()
}

/// Letters and digits only, lower case.
fn squashed(text: &str) -> String { text.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect() }

fn shortcuts(roots: &[PathBuf]) -> Vec<(String, PathBuf)> {
    let mut out = Vec::new();
    let mut stack: Vec<(PathBuf, usize)> = roots.iter().map(|root| (root.clone(), 0)).collect();
    while let Some((dir, depth)) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() { if depth < 3 { stack.push((path, depth + 1)); } continue; }
            if !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("lnk")) { continue; }
            let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) else { continue };
            out.push((squashed(stem), path));
            if out.len() > 5000 { return out; }
        }
    }
    out
}

fn match_shortcuts(found: &[(String, PathBuf)], words: &[String]) -> PortFinds {
    let launcher = found.iter().find(|(stem, _)| stem.contains("recomplauncher")).map(|(_, path)| path.to_string_lossy().into_owned());
    let ports = words.iter().filter_map(|word| {
        let key = squashed(word);
        if key.len() < 3 { return None; }
        found.iter().find(|(stem, _)| *stem == key || stem.starts_with(&key)).map(|(_, path)| (word.clone(), path.to_string_lossy().into_owned()))
    }).collect();
    PortFinds { launcher, ports }
}

/// Looks in the Start menu for RecompLauncher and for the ports named by `words`.
#[tauri::command]
pub async fn core_port_shortcuts(words: Vec<String>) -> PortFinds {
    let words: Vec<String> = words.into_iter().take(60).map(|word| word.chars().take(60).collect()).collect();
    let finds = tauri::async_runtime::spawn_blocking(move || match_shortcuts(&shortcuts(&start_menus()), &words)).await.unwrap_or_default();
    let mut known = FOUND.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let set = known.get_or_insert_with(HashSet::new);
    set.extend(finds.launcher.iter().cloned());
    set.extend(finds.ports.iter().map(|(_, path)| path.clone()));
    finds
}

/// Opens a shortcut the last look found (RecompLauncher, or a port that isn't in the library): the button says so.
#[tauri::command]
pub async fn core_port_open(path: String) -> Result<(), String> {
    let known = FOUND.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).as_ref().is_some_and(|set| set.contains(&path));
    if !known { return Err("Core didn't find that shortcut".into()); }
    crate::log::info("[core:newgames] port: opening a Start menu shortcut the user chose");
    tauri::async_runtime::spawn_blocking(move || shell_open(&path)).await.map_err(|_| "Couldn't open it".to_owned())?
}

#[cfg(windows)]
fn shell_open(path: &str) -> Result<(), String> {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let wide = |text: &str| text.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let (verb, file) = (wide("open"), wide(path));
    let result = unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) };
    if result as usize > 32 { Ok(()) } else { Err("Windows couldn't open it".into()) }
}
#[cfg(not(windows))]
fn shell_open(_path: &str) -> Result<(), String> { Err("Needs Windows".into()) }

/// A port in the library, linked to its original game's console for this run (`quiet`: the port shows its own pop-ups).
#[tauri::command]
pub fn core_port_link(game_id: String, console: String, quiet: bool) {
    if game_id.is_empty() || game_id.len() > 300 || console.is_empty() || console.len() > 20 { return; }
    let mut linked = LINKED.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    linked.get_or_insert_with(HashMap::new).insert(game_id, (console, quiet));
}

/// achievement_events.rs: the console a port stands in for, and whether the port shows its own pop-ups.
pub(crate) fn port_console(game_id: &str) -> Option<(String, bool)> {
    LINKED.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).as_ref().and_then(|linked| linked.get(game_id).cloned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_release_and_franchises() {
        let item = json!({ "appid": 10, "release": { "steam_release_date": 1768500000, "coming_soon_display": "date_full", "is_coming_soon": true },
            "basic_info": { "franchises": [{ "name": " Tide Runner " }, { "name": "" }] } });
        let detail = detail_of(&item).unwrap();
        assert_eq!(detail.appid, 10);
        assert_eq!(detail.release_at, Some(1768500000));
        assert_eq!(detail.display.as_deref(), Some("date_full"));
        assert!(detail.coming);
        assert_eq!(detail.franchises, vec!["Tide Runner".to_owned()]);
        assert_eq!(detail_of(&json!({ "appid": 0 })), None);
        assert_eq!(detail_of(&json!({ "appid": 5, "release": { "steam_release_date": "0" } })).unwrap().release_at, None);
    }

    #[test]
    fn store_search_keeps_apps() {
        let answer = json!({ "items": [{ "type": "app", "id": 7 }, { "type": "sub", "id": 8 }, { "id": 9 }] });
        assert_eq!(search_ids(&answer), vec![7, 9]);
    }

    #[test]
    fn reads_the_workshop_manifest() {
        let text = r#""AppWorkshop" { "appid" "1" "WorkshopItemsInstalled" { "123" { "size" "4096" "timeupdated" "1700000000" "manifest" "9" } "x1" { "size" "1" } } }"#;
        assert_eq!(manifest_items(text), vec![("123".to_owned(), 4096, 1_700_000_000)]);
        assert!(manifest_items("\"AppWorkshop\" { }").is_empty());
    }

    #[test]
    fn descriptions_lose_bbcode_and_stay_short() {
        assert_eq!(plain_description("[h1]Seasons[/h1] Longer autumns\nand slower rain."), "Seasons Longer autumns and slower rain.");
        assert!(plain_description(&"word ".repeat(200)).chars().count() <= 281);
    }

    #[test]
    fn a_shared_file_is_a_clash() {
        let items = vec![WorkshopItem { title: "Old Tractor Pack".into(), files: vec!["Data/Orchards.xml".into()], ..WorkshopItem::default() }];
        let mods = vec![("Better Orchards".to_owned(), vec!["data/orchards.xml".to_owned()]), ("Other".to_owned(), vec!["x".to_owned()])];
        assert_eq!(clashes_of(&items, &mods), vec![WorkshopClash { item: "Old Tractor Pack".into(), r#mod: "Better Orchards".into(), files: 1 }]);
    }

    #[test]
    fn finds_launcher_and_ports_in_the_start_menu() {
        let found = vec![("recomplauncher".to_owned(), PathBuf::from("a.lnk")), ("zelda64recompiled".to_owned(), PathBuf::from("z.lnk"))];
        let finds = match_shortcuts(&found, &["Zelda 64: Recompiled".to_owned(), "x".to_owned(), "Starship".to_owned()]);
        assert_eq!(finds.launcher.as_deref(), Some("a.lnk"));
        assert_eq!(finds.ports, vec![("Zelda 64: Recompiled".to_owned(), "z.lnk".to_owned())]);
    }

    #[test]
    fn a_linked_port_names_its_console() {
        core_port_link("custom:port-test".into(), "n64".into(), false);
        assert_eq!(port_console("custom:port-test"), Some(("n64".to_owned(), false)));
        assert_eq!(port_console("custom:other"), None);
    }
}
