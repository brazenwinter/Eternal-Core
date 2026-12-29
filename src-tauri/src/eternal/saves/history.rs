//! Core 3.1.0 (boards M31Saves, M31Travel, M31TwoSaves): what RomM and this PC know about a game's saves, for the Saves
//! page, the question screens and the launch screen, and "going back" to an earlier save.
//!
//! - Every save of the game: RomM's list for its file (`GET /api/saves?rom_id=`), never states, plus the copies Core kept
//!   in `%LOCALAPPDATA%\Core\Saves\kept\<title>\` when a choice replaced one. Nothing here deletes anything, anywhere.
//! - Where a save came from: "This TV" when its hash is one this PC sent (memory.rs `sent`); otherwise the device RomM
//!   names on it. RomM lists, per save, the devices that synced it (`device_syncs`: `device_id`, `device_name`,
//!   `last_synced_at`, `is_current`). The device that sent a save synced it when it was written, so the one whose sync is
//!   within SAME_MOMENT of the save's time is where it came from. With none, the page says "Your server", never a guess.
//! - Going back (hold A for a second on a save): this PC's save in use is kept as a copy first, the chosen one is written
//!   in its place, and, with Saves follow you on, sent to RomM as the newest (overwrite off, so RomM keeps every other
//!   save). The handhelds get it the next time they sync. Never while the game is open (the page checks first).
//! - Logs `[core:saves]` lines: which save, from where, never a file's contents or a token.

use super::{memory, places, rules, server};
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

/// A device's sync and a save's time this close together: that device sent it.
pub const SAME_MOMENT: i64 = 10 * 60;

fn log(line: &str) { crate::log::info(&format!("[core:saves] {line}")); }

// ---- RomM's devices, kept a few minutes ----

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    /// RomM's name for it, as Cocoon or Argosy registered it.
    pub name: String,
    /// The short name the screens use: "Thor", "Portal", or RomM's name.
    pub short: String,
    /// "thor", "portal" or "other": which drawing (or his picture) shows it.
    pub kind: &'static str,
    pub platform: String,
    pub client: String,
    pub last_seen: Option<i64>,
    pub created: Option<i64>,
    pub sync_enabled: bool,
}

/// "AYN Thor", "thor-2" → ("Thor", "thor"); "PlayStation Portal" → ("Portal", "portal"); anything else keeps its name.
pub fn short_name(name: &str) -> (String, &'static str) {
    let lower = name.to_lowercase();
    if lower.contains("thor") { return ("Thor".into(), "thor"); }
    if lower.contains("portal") { return ("Portal".into(), "portal"); }
    let clean: String = name.chars().filter(|ch| !ch.is_control()).collect::<String>().trim().chars().take(28).collect();
    (if clean.is_empty() { "A handheld".into() } else { clean }, "other")
}

fn text(value: &Value, key: &str) -> String { value.get(key).and_then(Value::as_str).unwrap_or_default().trim().to_owned() }
fn time(value: &Value, key: &str) -> Option<i64> { value.get(key).and_then(Value::as_str).and_then(server::parse_iso) }
fn id_of(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(|id| id.as_str().map(str::to_owned).or_else(|| id.as_u64().map(|n| n.to_string()))).filter(|id| !id.is_empty())
}

/// RomM's device list as Core reads it (`GET /api/devices`), leaving out this PC and any other Core.
pub fn devices_from(answer: &Value, own: Option<&str>) -> Vec<Device> {
    let list = answer.as_array().cloned().or_else(|| answer.get("items").and_then(Value::as_array).cloned()).unwrap_or_default();
    list.iter().filter_map(|entry| {
        let id = id_of(entry, "id")?;
        let client = text(entry, "client");
        if Some(id.as_str()) == own || client.eq_ignore_ascii_case("core") { return None; }
        let name = text(entry, "name");
        let name = if name.is_empty() { text(entry, "hostname") } else { name };
        let (short, kind) = short_name(&name);
        Some(Device {
            id, name, short, kind, platform: text(entry, "platform"), client,
            last_seen: time(entry, "last_seen"), created: time(entry, "created_at"),
            sync_enabled: entry.get("sync_enabled").and_then(Value::as_bool).unwrap_or(true),
        })
    }).collect()
}

/// One save on RomM, as the screens need it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ServerSave {
    pub id: u64,
    pub rom_id: u64,
    pub at: i64,
    pub size: Option<u64>,
    pub hash: Option<String>,
    pub slot: Option<String>,
    /// device id → (when it synced, whether it holds this save as its current one).
    pub syncs: Vec<(String, Option<String>, Option<i64>, bool)>,
}

pub fn save_from(entry: &Value) -> Option<ServerSave> {
    let id = entry.get("id").and_then(Value::as_u64)?;
    let at = time(entry, "updated_at").or_else(|| time(entry, "created_at"))?;
    let syncs = entry.get("device_syncs").and_then(Value::as_array).map(|list| list.iter().filter_map(|sync| {
        let device = id_of(sync, "device_id")?;
        let name = Some(text(sync, "device_name")).filter(|name| !name.is_empty());
        Some((device, name, time(sync, "last_synced_at"), sync.get("is_current").and_then(Value::as_bool).unwrap_or(false)))
    }).collect()).unwrap_or_default();
    Some(ServerSave {
        id, rom_id: entry.get("rom_id").and_then(Value::as_u64).unwrap_or_default(), at,
        size: entry.get("file_size_bytes").and_then(Value::as_u64),
        hash: entry.get("content_hash").and_then(Value::as_str).map(|hash| hash.to_ascii_lowercase()).filter(|hash| hash.len() == 32),
        slot: Some(text(entry, "slot")).filter(|slot| !slot.is_empty()),
        syncs,
    })
}

pub fn saves_from(answer: &Value) -> Vec<ServerSave> {
    let list = answer.as_array().cloned().or_else(|| answer.get("items").and_then(Value::as_array).cloned()).unwrap_or_default();
    list.iter().filter_map(save_from).collect()
}

/// The device that sent this save: the one (not this PC) that synced it within SAME_MOMENT of its time, the closest first.
/// None when RomM's record can't say.
pub fn sender<'a>(save: &ServerSave, devices: &'a [Device], own: Option<&str>) -> Option<(String, &'static str, Option<&'a Device>)> {
    let (device, name, _, _) = save.syncs.iter()
        .filter(|(device, _, synced, _)| Some(device.as_str()) != own && synced.is_some_and(|synced| (synced - save.at).abs() <= SAME_MOMENT))
        .min_by_key(|(_, _, synced, _)| synced.map_or(i64::MAX, |synced| (synced - save.at).abs()))?;
    let known = devices.iter().find(|entry| &entry.id == device);
    if let Some(known) = known { return Some((known.short.clone(), known.kind, Some(known))); }
    // A device the list leaves out (another Core, or one removed since) still has the name RomM gave the sync.
    let (short, kind) = short_name(name.as_deref()?);
    Some((short, kind, None))
}

static DEVICES: Mutex<Option<(String, Instant, Vec<Device>)>> = Mutex::new(None);

pub async fn get_json(session: &server::Session, path: &str, query: &[(&str, String)], what: &str) -> Result<Value, String> {
    let response = server::client().get(format!("{}{path}", session.base)).query(query).header("Authorization", &session.auth)
        .send().await.map_err(|_| "Couldn't reach your RomM server".to_owned())?;
    let status = response.status().as_u16();
    if !(200..300).contains(&status) { return Err(server::refused(what, status)); }
    response.json().await.map_err(|_| "RomM's answer couldn't be read".to_owned())
}

/// RomM's devices, read at most every five minutes (or again with `fresh`).
pub async fn devices(session: &server::Session, own: Option<&str>, fresh: bool) -> Result<Vec<Device>, String> {
    if !fresh {
        let cached = DEVICES.lock().unwrap_or_else(|e| e.into_inner()).as_ref()
            .filter(|(base, at, _)| *base == session.base && at.elapsed() < Duration::from_secs(300)).map(|(_, _, list)| list.clone());
        if let Some(list) = cached { return Ok(list); }
    }
    let answer = get_json(session, "/api/devices", &[], "the device list").await?;
    let list = devices_from(&answer, own);
    *DEVICES.lock().unwrap_or_else(|e| e.into_inner()) = Some((session.base.clone(), Instant::now(), list.clone()));
    Ok(list)
}

/// Every save RomM holds for one game's file.
pub async fn saves_of(session: &server::Session, rom_id: u64) -> Result<Vec<ServerSave>, String> {
    let answer = get_json(session, "/api/saves", &[("rom_id", rom_id.to_string())], "the game's saves").await?;
    Ok(saves_from(&answer).into_iter().filter(|save| save.rom_id == 0 || save.rom_id == rom_id).collect())
}

/// One save by id (with its device syncs).
pub async fn save_by_id(session: &server::Session, id: u64) -> Result<Option<ServerSave>, String> {
    Ok(save_from(&get_json(session, &format!("/api/saves/{id}"), &[], "the save").await?))
}

/// Where RomM's save `save_id` came from, in the screens' words ("Thor"), or None. Never fails: a guess is never made.
pub async fn came_from(session: &server::Session, own: Option<&str>, save_id: u64) -> Option<(String, &'static str)> {
    let save = save_by_id(session, save_id).await.ok().flatten()?;
    let list = devices(session, own, false).await.unwrap_or_default();
    sender(&save, &list, own).map(|(short, kind, _)| (short, kind))
}

// ---- The Saves page ----

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// "s:<RomM id>" or "k:<file in the kept folder>".
    pub key: String,
    pub at: i64,
    /// "This TV", "Thor", "Portal", a device's own name, or "Your server" when RomM can't say.
    pub from: String,
    /// "tv", "thor", "portal", "other" or "server", for the icon.
    pub kind: &'static str,
    /// Seconds played in the session that made it, when Core knows (this PC's own sessions).
    pub played: Option<i64>,
    pub size: Option<u64>,
    /// It is the save this PC uses now.
    pub in_use: bool,
    /// "server" (on RomM) or "kept" (a copy on this PC only).
    pub place: &'static str,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Holder { pub name: String, pub kind: &'static str, pub current: bool }

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct History {
    pub id: String,
    pub title: String,
    /// The save this PC uses now: when it was written, and from where (None: no save here yet).
    pub in_use: Option<Entry>,
    /// RomM holds the save in use.
    pub on_server: bool,
    /// The handhelds that sync this game: whether each already has the newest save.
    pub holders: Vec<Holder>,
    /// Newest first: RomM's saves and Core's kept copies.
    pub entries: Vec<Entry>,
    /// Why the server's part is missing, when it is ("Your server isn't answering").
    pub problem: Option<String>,
    /// Saves follow you is on.
    pub syncing: bool,
    /// The game's emulator keeps saves Core can't move yet (the reason), so there's nothing to show.
    pub not_synced: Option<String>,
}

fn modified(path: &Path) -> Option<i64> {
    std::fs::metadata(path).ok()?.modified().ok()?.duration_since(SystemTime::UNIX_EPOCH).ok().map(|at| at.as_secs() as i64)
}

/// The copies Core kept for a game: `<unix seconds>-<pc|romm>-<save file name>`.
pub fn kept_copies(folder: &Path) -> Vec<(String, i64, &'static str, u64)> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let mut parts = name.splitn(3, '-');
        let (Some(at), Some(from), Some(_)) = (parts.next(), parts.next(), parts.next()) else { continue };
        let Ok(at) = at.parse::<i64>() else { continue };
        let from = match from { "pc" => "pc", "romm" => "romm", _ => continue };
        let size = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
        if size > 0 { out.push((name, at, from, size)); }
    }
    out
}

/// Puts the page's list together (pure, so it's tested): RomM's saves, then kept copies, newest first, at most 80.
pub fn entries(server_saves: &[ServerSave], kept: &[(String, i64, &'static str, u64)], game: &memory::Game, devices: &[Device],
    own: Option<&str>, local_hash: Option<&str>) -> Vec<Entry> {
    let mut out: Vec<Entry> = server_saves.iter().map(|save| {
        let sent = save.hash.as_deref().and_then(|hash| game.sent_save(hash));
        let (from, kind) = if sent.is_some() { ("This TV".to_owned(), "tv") }
            else { sender(save, devices, own).map(|(short, kind, _)| (short, kind)).unwrap_or_else(|| ("Your server".into(), "server")) };
        Entry {
            key: format!("s:{}", save.id), at: save.at, from, kind, played: sent.map(|sent| sent.played).filter(|played| *played > 0),
            size: save.size, in_use: save.hash.is_some() && save.hash.as_deref() == local_hash, place: "server",
        }
    }).collect();
    for (name, at, from, size) in kept {
        out.push(Entry {
            key: format!("k:{name}"), at: *at, from: if *from == "pc" { "This TV".into() } else { "Your server".into() },
            kind: if *from == "pc" { "tv" } else { "server" }, played: None, size: Some(*size), in_use: false, place: "kept",
        });
    }
    out.sort_by(|a, b| b.at.cmp(&a.at).then(a.place.cmp(&b.place)));
    // Only one row says "In use": the newest that matches.
    let mut seen = false;
    for entry in &mut out { if entry.in_use { if seen { entry.in_use = false } else { seen = true } } }
    out.truncate(80);
    out
}

/// Which handhelds sync this game (they synced one of its saves), and whether each has the newest.
pub fn holders(server_saves: &[ServerSave], devices: &[Device]) -> Vec<Holder> {
    let Some(newest) = server_saves.iter().max_by_key(|save| save.at) else { return Vec::new() };
    let mut out: Vec<Holder> = Vec::new();
    for device in devices {
        let synced_any = server_saves.iter().any(|save| save.syncs.iter().any(|(id, ..)| *id == device.id));
        if !synced_any { continue; }
        let current = newest.syncs.iter().any(|(id, _, _, is_current)| *id == device.id && *is_current);
        out.push(Holder { name: device.short.clone(), kind: device.kind, current });
    }
    out
}

pub struct Place { pub title: String, pub rom_id: u64, pub file: Option<PathBuf>, pub kept: PathBuf,
    /// Core 3.4.0 (code check 59): the title-only folder from before, read when no other game shares the title.
    pub also: Option<PathBuf> }

/// The page's history for one game (blocking: run with spawn_blocking).
pub fn history(app: &tauri::AppHandle, id: &str) -> History {
    let prefs = super::prefs(app);
    let memory_now = memory::get();
    let record = memory_now.games.get(id).cloned().unwrap_or_default();
    let mut out = History { id: id.to_owned(), title: record.title.clone(), syncing: prefs.on, ..History::default() };
    let place = match super::place_of(app, id, &prefs.address) {
        Ok(place) => place,
        Err((title, why)) => {
            if !title.is_empty() { out.title = title; }
            out.not_synced = Some(why);
            return out;
        }
    };
    out.title = place.title.clone();
    let local = place.file.as_deref().and_then(|path| {
        let bytes = std::fs::read(path).ok()?;
        Some((super::md5::hex(&bytes), modified(path).unwrap_or(0), bytes.len() as u64))
    });
    let own = memory_now.device_id.clone();
    let session = server::Session::new(&prefs.address, own.clone().unwrap_or_default());
    let (server_saves, devices, problem) = match session {
        Ok(session) => tauri::async_runtime::block_on(async {
            let saves = saves_of(&session, place.rom_id).await;
            let list = devices(&session, own.as_deref(), false).await.unwrap_or_default();
            match saves { Ok(saves) => (saves, list, None), Err(error) => (Vec::new(), list, Some(error)) }
        }),
        Err(error) => (Vec::new(), Vec::new(), Some(error)),
    };
    let mut kept = kept_copies(&place.kept);
    if let Some(also) = &place.also { kept.extend(kept_copies(also)); }
    out.entries = entries(&server_saves, &kept, &record, &devices, own.as_deref(), local.as_ref().map(|(hash, ..)| hash.as_str()));
    out.holders = holders(&server_saves, &devices);
    out.on_server = out.entries.iter().any(|entry| entry.in_use && entry.place == "server");
    out.problem = problem.map(|_| "Your server isn't answering, so only this TV's copies show".to_owned());
    out.in_use = local.map(|(hash, at, size)| out.entries.iter().find(|entry| entry.in_use).cloned().unwrap_or_else(|| {
        let sent = record.sent_save(&hash);
        let (from, kind) = match (&record.from, sent) {
            (_, Some(_)) => ("This TV".to_owned(), "tv"),
            (Some(from), None) => { let (short, kind) = short_name(from); if from == "This TV" { (from.clone(), "tv") } else { (short, kind) } }
            (None, None) => ("This TV".to_owned(), "tv"),
        };
        Entry { key: "local".into(), at, from, kind, played: sent.map(|sent| sent.played).filter(|played| *played > 0), size: Some(size), in_use: true, place: "local" }
    }));
    out
}

// ---- Going back ----

/// Reads the bytes of one save the page listed (RomM's content without marking this PC as synced, or a kept copy).
fn bytes_of(session: Option<&server::Session>, kept: &Path, key: &str) -> Result<Vec<u8>, String> {
    if let Some(name) = key.strip_prefix("k:") {
        if name.contains(['/', '\\']) || name.contains("..") { return Err("That isn't one of Core's kept copies".into()); }
        return std::fs::read(kept.join(name)).map_err(|_| "Core couldn't read that kept copy".to_owned());
    }
    let id: u64 = key.strip_prefix("s:").and_then(|id| id.parse().ok()).ok_or("That save isn't on the list any more")?;
    let session = session.ok_or("Core can't reach your RomM server")?;
    tauri::async_runtime::block_on(async {
        let response = server::client().get(format!("{}/api/saves/{id}/content", session.base)).header("Authorization", &session.auth)
            .send().await.map_err(|_| "Couldn't reach your RomM server".to_owned())?;
        let status = response.status().as_u16();
        if !(200..300).contains(&status) { return Err(server::refused("the save download", status)); }
        let bytes = response.bytes().await.map_err(|_| "The save download broke off".to_owned())?;
        if bytes.is_empty() || bytes.len() > 256 * 1024 * 1024 { return Err("RomM sent something that isn't a save".into()); }
        Ok(bytes.to_vec())
    })
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct WentBack {
    /// "done" (in use here, and sent when syncing is on), "local" (in use here only), or "failed".
    pub state: &'static str,
    pub line: String,
    /// The sync that sent it up (a question when RomM changed meanwhile).
    pub answer: Option<super::Answer>,
}

static GOING_BACK: Mutex<()> = Mutex::new(());

/// Hold A on a save: keep the save in use as a copy, put the chosen one in its place, then send it up as the newest.
pub fn go_back(app: &tauri::AppHandle, id: &str, key: &str, from: &str, at: i64) -> WentBack {
    let _one = GOING_BACK.lock().unwrap_or_else(|e| e.into_inner());
    let prefs = super::prefs(app);
    let place = match super::place_of(app, id, &prefs.address) { Ok(place) => place, Err((_, why)) => return WentBack { state: "failed", line: why, answer: None } };
    let Some(path) = place.file.clone() else { return WentBack { state: "failed", line: "Core doesn't know this game's save file yet; play it once here first".into(), answer: None } };
    let own = memory::get().device_id;
    let session = server::Session::new(&prefs.address, own.unwrap_or_default()).ok();
    let read = bytes_of(session.as_ref(), &place.kept, key)
        .or_else(|error| place.also.as_deref().filter(|_| key.starts_with("k:")).map_or(Err(error), |also| bytes_of(None, also, key)));
    let bytes = match read { Ok(bytes) => bytes, Err(error) => return WentBack { state: "failed", line: error, answer: None } };
    let written = super::with_save_file(id, &path, &place.kept, |disk| {
        if let Some((current, view)) = rules::Local::read(disk) {
            if view.hash == super::md5::hex(&bytes) { return Ok(false); }
            rules::Local::keep(disk, &current, "pc")?;
        }
        rules::Local::write(disk, &bytes)?;
        Ok(true)
    });
    match written {
        Ok(false) => return WentBack { state: "local", line: "That one is already the save in use".into(), answer: None },
        Ok(true) => {}
        Err(error) => { crate::log::warn(&format!("[core:saves] {}: going back didn't happen: {error}", place.title)); return WentBack { state: "failed", line: error, answer: None }; }
    }
    log(&format!("{}: went back to the save from {from} ({}); the one in use before is kept in Core's kept folder", place.title, server::iso(at)));
    memory::change(|memory| {
        let game = memory.games.entry(id.to_owned()).or_default();
        game.from = Some(from.to_owned());
        game.from_at = at;
    });
    if !prefs.on {
        return WentBack { state: "local", line: "In use on this TV. Saves follow you is off, so your handhelds keep theirs".into(), answer: None };
    }
    drop(_one);
    // His hold was the choice: this save goes up as the newest, RomM's current one stays there (and as a kept copy here).
    let answer = super::run(app, id, rules::Phase::AfterPlay, Some(rules::Pick::UseLocal), None);
    // Core 3.4.0 (code check note): only a sync that really ran is "on its way"; a skipped one or a question is not.
    let state = if answer.state == "done" { "done" } else { "local" };
    let line = match answer.state {
        "done" => "In use, and on its way to your handhelds".to_owned(),
        "ask" => "In use on this TV. Your server changed too, so it waits for your choice".to_owned(),
        _ => "In use on this TV. It goes to your server at the next sync".to_owned(),
    };
    WentBack { state, line, answer: Some(answer) }
}

// ---- Every game's save (the Saves list) ----

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct GameRow {
    pub id: String,
    pub title: String,
    pub from: Option<String>,
    /// When the save in use was written (or the last sync, when that's all Core knows).
    pub at: i64,
    /// "choose", "sending", "everywhere", "waiting" (not sent yet), "here" (on this PC only so far).
    pub state: &'static str,
}

/// The status word, from what the last sync did (pure).
pub fn row_state(game: &memory::Game, sending: bool) -> &'static str {
    if sending { return "sending"; }
    if game.pending.as_deref().is_some_and(|pending| pending != "newer-than-suspended") { return "choose"; }
    let last = game.last.as_str();
    if last.starts_with("nothing replaced") { return "waiting"; }
    if last.starts_with("in step") || last.starts_with("brought") || last.starts_with("sent") || game.baseline.is_some() { return "everywhere"; }
    "here"
}

pub fn overview(sending: &[String]) -> Vec<GameRow> {
    let memory = memory::get();
    let mut rows: Vec<GameRow> = memory.games.iter().filter(|(_, game)| !game.title.is_empty()).map(|(id, game)| GameRow {
        id: id.clone(), title: game.title.clone(), from: game.from.clone(),
        at: if game.from_at > 0 { game.from_at } else { game.last_at },
        state: row_state(game, sending.iter().any(|entry| entry == id)),
    }).collect();
    rows.sort_by(|a, b| (b.state == "choose").cmp(&(a.state == "choose")).then(b.at.cmp(&a.at)));
    rows
}

/// Which saves of a kind the game's emulator keeps (for the page's quiet line).
pub fn kind_of(preset: &str) -> Result<places::Kind, &'static str> { places::kind(preset) }

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn thor() -> Device { Device { id: "thor-1".into(), name: "AYN Thor".into(), short: "Thor".into(), kind: "thor", ..Device::default() } }

    #[test]
    fn devices_leave_out_this_pc_and_name_the_handhelds() {
        let answer = json!([
            { "id": "pc-1", "name": "Core on the TV", "client": "core", "last_seen": "2026-12-23T21:00:00Z" },
            { "id": "thor-1", "name": "AYN Thor", "client": "cocoon", "platform": "android", "last_seen": "2026-12-23T18:40:00Z", "sync_enabled": true },
            { "id": "portal-9", "name": "", "hostname": "Retroid Portal", "client": "argosy" },
            { "id": "x", "name": "Steam Deck", "client": "decky" },
        ]);
        let list = devices_from(&answer, Some("pc-1"));
        assert_eq!(list.iter().map(|device| device.short.as_str()).collect::<Vec<_>>(), vec!["Thor", "Portal", "Steam Deck"]);
        assert_eq!(list[0].kind, "thor");
        assert_eq!(list[1].kind, "portal");
        assert_eq!(list[0].last_seen, server::parse_iso("2026-12-23T18:40:00Z"));
        assert!(devices_from(&json!({ "items": [{ "id": 5, "name": "AYN Thor" }] }), None)[0].id == "5");
    }

    #[test]
    fn a_save_comes_from_the_device_that_synced_it_when_it_was_written() {
        let at = server::parse_iso("2026-12-23T18:40:00Z").unwrap();
        let save = save_from(&json!({ "id": 7, "rom_id": 3, "updated_at": "2026-12-23T18:40:00Z", "content_hash": "0CC175B9C0F1B6A831C399E269772661",
            "file_size_bytes": 131072, "device_syncs": [
                { "device_id": "pc-1", "device_name": "Core on the TV", "last_synced_at": "2026-12-23T18:40:30Z", "is_current": true },
                { "device_id": "thor-1", "device_name": "AYN Thor", "last_synced_at": "2026-12-23T18:41:00Z", "is_current": true },
            ] })).unwrap();
        assert_eq!(save.at, at);
        assert_eq!(save.size, Some(131_072));
        let devices = vec![thor()];
        assert_eq!(sender(&save, &devices, Some("pc-1")).map(|(name, kind, _)| (name, kind)), Some(("Thor".to_owned(), "thor")));
        // A sync hours later is a download, not where it came from: no guess.
        let later = save_from(&json!({ "id": 8, "updated_at": "2026-12-23T10:00:00Z",
            "device_syncs": [{ "device_id": "thor-1", "last_synced_at": "2026-12-23T18:41:00Z", "is_current": false }] })).unwrap();
        assert!(sender(&later, &devices, Some("pc-1")).is_none());
        // No syncs at all: none.
        assert!(sender(&save_from(&json!({ "id": 9, "updated_at": "2026-12-23T10:00:00Z" })).unwrap(), &devices, None).is_none());
    }

    #[test]
    fn the_list_is_newest_first_with_one_save_in_use() {
        let mut game = memory::Game { started_at: 100, ..memory::Game::default() };
        game.note_sent("a".repeat(32).as_str(), 100 + 6300);
        let saves = vec![
            ServerSave { id: 1, at: 1_000, hash: Some("a".repeat(32)), ..ServerSave::default() },
            ServerSave { id: 2, at: 2_000, hash: Some("b".repeat(32)),
                syncs: vec![("thor-1".into(), None, Some(2_030), true)], ..ServerSave::default() },
            ServerSave { id: 3, at: 500, hash: Some("c".repeat(32)), ..ServerSave::default() },
        ];
        let kept = vec![("1500-pc-ff7.srm".to_owned(), 1_500, "pc", 128)];
        let list = entries(&saves, &kept, &game, &[thor()], Some("pc-1"), Some(&"a".repeat(32)));
        assert_eq!(list.iter().map(|entry| entry.key.as_str()).collect::<Vec<_>>(), vec!["s:2", "k:1500-pc-ff7.srm", "s:1", "s:3"]);
        assert_eq!(list[0].from, "Thor");
        assert_eq!((list[2].from.as_str(), list[2].played, list[2].in_use), ("This TV", Some(6300), true));
        assert_eq!(list[3].from, "Your server");
        assert_eq!(list.iter().filter(|entry| entry.in_use).count(), 1);
        let held = holders(&saves, &[thor()]);
        assert_eq!(held.len(), 1);
        assert!(held[0].current);
    }

    #[test]
    fn kept_copies_are_read_from_their_names() {
        let dir = std::env::temp_dir().join(format!("core-saves-kept-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("1798062065-romm-Final Fantasy VII.srm"), b"save").unwrap();
        std::fs::write(dir.join("notes.txt"), b"x").unwrap();
        std::fs::write(dir.join("12-pc-empty.srm"), b"").unwrap();
        let list = kept_copies(&dir);
        assert_eq!(list.len(), 1);
        assert_eq!((list[0].1, list[0].2), (1_798_062_065, "romm"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_status_word_follows_the_last_sync() {
        let mut game = memory::Game { last: "in step with RomM".into(), baseline: Some("x".into()), ..memory::Game::default() };
        assert_eq!(row_state(&game, false), "everywhere");
        assert_eq!(row_state(&game, true), "sending");
        game.pending = Some("both-changed".into());
        assert_eq!(row_state(&game, false), "choose");
        game.pending = None;
        game.last = "nothing replaced: Couldn't reach your RomM server".into();
        assert_eq!(row_state(&game, false), "waiting");
        assert_eq!(row_state(&memory::Game { last: "no save yet".into(), ..memory::Game::default() }, false), "here");
    }

    #[test]
    fn short_names() {
        assert_eq!(short_name("AYN Thor"), ("Thor".to_owned(), "thor"));
        assert_eq!(short_name("PlayStation Portal"), ("Portal".to_owned(), "portal"));
        assert_eq!(short_name("  "), ("A handheld".to_owned(), "other"));
    }
}
