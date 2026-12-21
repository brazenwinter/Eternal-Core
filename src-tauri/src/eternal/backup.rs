//! Core 1.4.0, Settings › System › Backup, expanded: restore points on one timeline.
//!
//! A restore point is a folder Core makes, `Core-RP-<time>-<kind>`, with `point.json` (what's in it) and any of:
//! `settings.json` (Core's settings, with every key, token and password left out), `saves/` (Ludusavi's backup of
//! game saves), `emulators/<emulator>/…` (copies of emulator save folders) and Aster's own backup ZIP (artwork,
//! Launch Curtains and media). Points live in "Core Backups" on this PC, or in the same folder inside a folder the
//! player picks (the home server). Core only ever removes its own points, oldest first, beyond the count the player
//! sets; it never deletes or moves anything of his.
//!
//! Settings are kept with each release (before Core updates itself, and at the first start of a version installed by
//! hand), and Core restores them on its own when its settings file is missing or can't be read at start.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const PREFIX: &str = "Core-RP-";
const MANIFEST: &str = "point.json";
const SETTINGS: &str = "settings.json";
const FOLDER: &str = "Core Backups";
const LATEST: &str = "latest-settings.json";
const LAST_VERSION: &str = "last-version.txt";
const NOTES: &str = "notes.json";
/// Emulator save folders copied into one point, at most.
const EMULATOR_BUDGET: u64 = 8 * 1024 * 1024 * 1024;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Point {
    /// The folder's name.
    pub id: String,
    /// "release" (a new version), "update" (before Core updated itself), "manual" (Back up now), "night" (saves
    /// before update night), "before-restore" (what was there before a restore).
    pub kind: String,
    pub at: i64,
    pub version: String,
    /// The version Core updated from (release) or to (update).
    pub other_version: Option<String>,
    pub settings: bool,
    pub artwork: bool,
    /// Games Ludusavi backed up, by Ludusavi's names.
    pub games: Vec<String>,
    /// Emulators whose save folders were copied.
    pub emulators: Vec<String>,
    pub bytes: u64,
    /// Not stored: "pc" or "folder", where the point was found.
    #[serde(skip_deserializing)]
    pub place: String,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub points: Vec<Point>,
    /// The chosen folder couldn't be reached.
    pub folder_unreachable: bool,
    pub ludusavi: bool,
    pub local_folder: String,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EmulatorPlace { pub preset: String, pub executable: String }

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Request {
    pub kind: String,
    pub settings: bool,
    pub saves: bool,
    pub artwork: bool,
    pub emulators: Vec<EmulatorPlace>,
    pub folder: String,
    pub keep: u32,
}

fn now() -> i64 { crate::model::now() }

/// "Core Backups" on this PC: beside Core's data folder (so it outlives a broken data folder), or inside it.
pub fn local_root() -> PathBuf {
    let paths = crate::paths::get();
    paths.root().map(Path::to_path_buf).unwrap_or_else(|| paths.data().to_path_buf()).join(FOLDER)
}

/// A folder the player typed or picked: a full path on a drive or a network share, no "..".
fn valid_folder(text: &str) -> Option<PathBuf> {
    let text = text.trim();
    if text.is_empty() || text.len() > 400 || text.chars().any(|c| c.is_control() || "\"<>|?*".contains(c)) { return None; }
    if text.split(['\\', '/']).any(|part| part == "..") { return None; }
    let drive = text.len() >= 3 && text.as_bytes()[0].is_ascii_alphabetic() && text.as_bytes()[1] == b':' && matches!(text.as_bytes()[2], b'\\' | b'/');
    let share = text.starts_with(r"\\") && text.len() > 4;
    (drive || share).then(|| PathBuf::from(text))
}

/// Where new points go: the chosen folder when it's reachable, else this PC.
fn destination(folder: &str) -> (PathBuf, &'static str) {
    if let Some(chosen) = valid_folder(folder).filter(|path| path.is_dir()) {
        let root = chosen.join(FOLDER);
        if std::fs::create_dir_all(&root).is_ok() { return (root, "folder"); }
    }
    (local_root(), "pc")
}

fn is_secret_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    lower.ends_with("key") || lower.ends_with("keys")
        || ["apikey", "token", "secret", "password", "cookie", "credential", "session"].iter().any(|word| lower.contains(word))
}

fn strip(value: &mut Value) {
    match value {
        Value::Object(map) => {
            map.retain(|key, _| !is_secret_key(key));
            map.values_mut().for_each(strip);
        }
        Value::Array(list) => list.iter_mut().for_each(strip),
        _ => {}
    }
}

/// Core's settings as they're kept in a point: Settings from user.json with every key, token and password left
/// out (they stay in Windows' Credential Manager or in the live settings, never in a backup).
fn portable(settings: &Value) -> Value {
    let mut copy = settings.clone();
    strip(&mut copy);
    copy
}

fn read_settings_file(dir: &Path) -> Result<Option<Value>, ()> {
    let path = dir.join("user.json");
    let Ok(bytes) = std::fs::read(&path) else { return Ok(None) };
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| ())?;
    Ok(value.get("settings").cloned())
}

fn write_json(path: &Path, value: &impl Serialize) -> bool {
    let Ok(bytes) = serde_json::to_vec_pretty(value) else { return false };
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, bytes).and_then(|_| std::fs::rename(&tmp, path)).is_ok()
}

fn folder_bytes(path: &Path) -> u64 {
    let mut total = 0;
    let mut stack = vec![path.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() { stack.push(entry.path()); } else { total += meta.len(); }
        }
    }
    total
}

/// Copies a folder (no links), stopping once `budget` bytes are used. Never removes anything.
fn copy_tree(from: &Path, to: &Path, budget: &mut u64) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)?.flatten() {
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_symlink() { continue; }
        let target = to.join(entry.file_name());
        if kind.is_dir() { let _ = copy_tree(&entry.path(), &target, budget); continue; }
        let size = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
        if size > *budget { continue; }
        // A file the emulator holds open is skipped, not fatal.
        if std::fs::copy(entry.path(), &target).is_ok() { *budget -= size; }
    }
    Ok(())
}

fn new_point(root: &Path, kind: &str, version: &str) -> std::io::Result<(PathBuf, Point)> {
    std::fs::create_dir_all(root)?;
    let at = now();
    let mut id = format!("{PREFIX}{at}-{kind}");
    let mut n = 1;
    while root.join(&id).exists() { n += 1; id = format!("{PREFIX}{at}-{kind}-{n}"); }
    let dir = root.join(&id);
    std::fs::create_dir(&dir)?;
    Ok((dir, Point { id, kind: kind.into(), at, version: version.into(), ..Default::default() }))
}

fn finish(dir: &Path, mut point: Point) -> Option<Point> {
    point.bytes = folder_bytes(dir);
    write_json(&dir.join(MANIFEST), &point).then_some(point)
}

fn read_point(dir: &Path, place: &str) -> Option<Point> {
    let name = dir.file_name()?.to_str()?;
    if !name.starts_with(PREFIX) { return None; }
    let bytes = std::fs::read(dir.join(MANIFEST)).ok()?;
    if bytes.len() > 4 * 1024 * 1024 { return None; }
    let mut point: Point = serde_json::from_slice(&bytes).ok()?;
    if point.id != name { return None; }
    point.place = place.into();
    Some(point)
}

fn points_in(root: &Path, place: &str) -> Vec<Point> {
    let mut points: Vec<Point> = std::fs::read_dir(root).into_iter().flatten().flatten().take(2000)
        .filter_map(|entry| read_point(&entry.path(), place)).collect();
    points.sort_by(|a, b| b.at.cmp(&a.at));
    points
}

/// Removes Core's own points beyond the newest `keep` in one place. Only folders Core made (its name and a matching
/// manifest) are ever removed.
fn prune(root: &Path, keep: u32) {
    let keep = keep.clamp(3, 100) as usize;
    for old in points_in(root, "").into_iter().skip(keep) {
        let dir = root.join(&old.id);
        if read_point(&dir, "").is_some() {
            match std::fs::remove_dir_all(&dir) {
                Ok(()) => crate::log::info(&format!("[core] backup: removed old restore point {}", old.id)),
                Err(error) => crate::log::warn(&format!("[core] backup: couldn't remove old restore point {}: {error}", old.id)),
            }
        }
    }
}

fn add_note(text: String) {
    let path = local_root().join(NOTES);
    let mut notes: Vec<String> = std::fs::read(&path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
    notes.push(text);
    notes.truncate(20);
    let _ = std::fs::create_dir_all(local_root());
    write_json(&path, &notes);
}

/// What happened while nobody watched (settings restored at start, an update rolled back): read once.
pub fn take_notes() -> Vec<String> {
    let path = local_root().join(NOTES);
    let notes: Vec<String> = std::fs::read(&path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
    if !notes.is_empty() { let _ = std::fs::write(&path, b"[]"); }
    notes
}

pub(crate) fn note(text: String) { add_note(text); }

/// The chosen folder and the count to keep, read from user.json on disk (for moments without the app's state).
fn preferences_on_disk(dir: &Path) -> (String, u32) {
    let eternal = read_settings_file(dir).ok().flatten()
        .and_then(|settings| settings.pointer("/aster/eternal").cloned()).unwrap_or(Value::Null);
    (eternal.get("backupFolder").and_then(Value::as_str).unwrap_or_default().to_owned(),
     eternal.get("backupKeep").and_then(Value::as_u64).unwrap_or(10) as u32)
}

fn settings_point(dir: &Path, kind: &str, version: &str, other: Option<&str>) -> Option<Point> {
    let settings = read_settings_file(dir).ok().flatten()?;
    // Settings › System › Backup › "Core settings, with each release" (on unless turned off).
    if settings.pointer("/aster/eternal/backupSettings").and_then(Value::as_bool) == Some(false) { return None; }
    let (folder, keep) = preferences_on_disk(dir);
    let (root, place) = destination(&folder);
    let (point_dir, mut point) = new_point(&root, kind, version).ok()?;
    point.other_version = other.map(str::to_owned);
    point.settings = write_json(&point_dir.join(SETTINGS), &portable(&settings));
    super::forge::copy_records_into(&point_dir); // Core 2.0.0: Forge's records go with the settings
    // Core 2.0.0: Core Control's profiles go with the settings (Mark II spec › Files and settings Core keeps).
    if let Some(profiles) = crate::eternal::control::store::root().map(|dir| dir.join("profiles")).filter(|dir| dir.is_dir()) {
        let mut budget = 64 * 1024 * 1024;
        let _ = copy_tree(&profiles, &point_dir.join("control-profiles"), &mut budget);
    }
    let mut point = finish(&point_dir, point)?;
    point.place = place.into();
    prune(&root, keep);
    crate::log::info(&format!("[core] backup: settings kept ({kind}, {version})"));
    Some(point)
}

/// Before Core installs `to` over `from` (aster_update.rs): Core's settings as they are now.
pub fn before_update(from: &str, to: &str) {
    let dir = crate::paths::get().data().to_path_buf();
    if settings_point(&dir, "update", from, Some(to)).is_none() { crate::log::warn("[core] backup: settings not kept before the update"); }
}

/// At start, before Aster reads its settings (one line in lib.rs): puts Core's settings back from the newest copy when
/// they're missing or unreadable, keeps a fresh copy of them, and a restore point for a version installed by hand.
pub fn before_load(dir: &Path, version: &str) {
    let local = local_root();
    let _ = std::fs::create_dir_all(&local);
    let latest = local.join(LATEST);
    let user = dir.join("user.json");
    let state = read_settings_file(dir);
    match &state {
        Ok(Some(settings)) => {
            let kept: Option<Value> = std::fs::read(&latest).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
            if let Some(kept) = kept.filter(|kept| super::settings_guard::json_looks_reset(kept, settings)) {
                // Core 2.0.0: valid but emptied (the 1.4.0 reset). Set the file aside and put the last good copy back;
                // the reset copy never replaces the good one.
                let aside = user.with_extension(format!("reset-{}.json", now()));
                if std::fs::copy(&user, &aside).is_ok() {
                    let mut data: Map<String, Value> = std::fs::read(&user).ok()
                        .and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
                    data.insert("settings".into(), keep_secrets(kept, settings));
                    if write_json(&user, &Value::Object(data)) {
                        crate::log::warn("[core] backup: settings looked emptied; restored Core's last good copy");
                        add_note("Your settings looked emptied, so I put back the last good copy I kept.".into());
                    }
                }
            } else {
                let fresh = std::fs::metadata(&latest).and_then(|meta| meta.modified()).ok()
                    .and_then(|time| time.elapsed().ok()).is_some_and(|age| age.as_secs() < 6 * 3600);
                if !fresh {
                    // Three rolling copies, newest first.
                    let older = local.join("latest-settings.2.json");
                    let old = local.join("latest-settings.1.json");
                    let _ = std::fs::rename(&old, &older);
                    let _ = std::fs::copy(&latest, &old);
                    write_json(&latest, &portable(settings));
                }
            }
        }
        Ok(None) | Err(_) => {
            let kept: Option<Value> = std::fs::read(&latest).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
            if let Some(settings) = kept {
                if state.is_err() {
                    // Kept aside exactly as Aster does with a file it can't read: nothing is lost.
                    let aside = user.with_extension(format!("corrupt-{}.json", now()));
                    let _ = std::fs::rename(&user, aside);
                }
                let mut data = Map::new();
                data.insert("settings".into(), settings);
                if write_json(&user, &Value::Object(data)) {
                    crate::log::warn("[core] backup: settings were missing; restored from Core's last copy");
                    add_note("Your settings went missing, so I put back the last copy I kept. Keys and sign-ins may need typing again.".into());
                }
            }
        }
    }
    let marker = local.join(LAST_VERSION);
    let last = std::fs::read_to_string(&marker).ok().map(|text| text.trim().to_owned()).filter(|text| !text.is_empty());
    if last.as_deref() != Some(version) {
        if last.is_none() { settings_point(dir, "release", version, None); } // Core 2.0.0: also on a first start with no marker
        if let Some(last) = last.as_deref() {
            // A point was already made before Core updated itself to this version: none needed.
            let (folder, _) = preferences_on_disk(dir);
            let (root, _) = destination(&folder);
            let covered = points_in(&root, "").iter().chain(points_in(&local, "").iter())
                .any(|point| point.kind == "update" && point.other_version.as_deref() == Some(version) && now() - point.at < 7 * 86_400);
            if !covered { settings_point(dir, "release", version, Some(last)); }
        }
        let _ = std::fs::write(&marker, version);
    }
}

// ——— Ludusavi ———

fn ludusavi() -> Option<PathBuf> {
    let mut places = Vec::new();
    if let Some(path) = std::env::var_os("PATH") {
        places.extend(std::env::split_paths(&path).map(|dir| dir.join("ludusavi.exe")));
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        places.push(local.join(r"Microsoft\WinGet\Links\ludusavi.exe"));
        places.push(local.join(r"Programs\ludusavi\ludusavi.exe"));
        if let Ok(entries) = std::fs::read_dir(local.join(r"Microsoft\WinGet\Packages")) {
            for entry in entries.flatten() {
                if entry.file_name().to_string_lossy().to_ascii_lowercase().starts_with("mtkennerly.ludusavi") {
                    places.push(entry.path().join("ludusavi.exe"));
                }
            }
        }
    }
    if let Some(home) = std::env::var_os("USERPROFILE").map(PathBuf::from) { places.push(home.join(r"scoop\shims\ludusavi.exe")); }
    for program in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(dir) = std::env::var_os(program).map(PathBuf::from) { places.push(dir.join(r"Ludusavi\ludusavi.exe")); }
    }
    places.into_iter().find(|path| path.is_file())
}

fn os(text: &str) -> &std::ffi::OsStr { std::ffi::OsStr::new(text) }

/// Runs Ludusavi with no window and answers its `--api` JSON (at most 30 minutes).
fn run_ludusavi(args: &[&std::ffi::OsStr]) -> Option<Value> {
    let exe = ludusavi()?;
    let mut command = std::process::Command::new(exe);
    command.args(args).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; command.creation_flags(0x0800_0000); }
    let child = command.spawn().ok()?;
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || { let _ = tx.send(child.wait_with_output()); });
    let output = rx.recv_timeout(std::time::Duration::from_secs(30 * 60)).ok()?.ok()?;
    serde_json::from_slice(&output.stdout).ok()
}

fn ludusavi_games(answer: &Value) -> Vec<String> {
    answer.get("games").and_then(Value::as_object).map(|games| games.keys().take(2000).cloned().collect()).unwrap_or_default()
}

/// A game name as Ludusavi knows it: plain text, no switches.
fn game_name(name: &str) -> bool {
    !name.trim().is_empty() && name.len() <= 300 && !name.starts_with('-') && !name.chars().any(char::is_control)
}

// ——— Emulator save folders ———

/// Where each emulator keeps saves and states, beside its program (portable installs) or in Documents.
fn emulator_folders(preset: &str) -> (&'static [&'static str], &'static [&'static str]) {
    match preset {
        "retroarch" => (&["saves", "states"], &[]),
        "dolphin" => (&[r"User\GC", r"User\Wii\title", r"User\StateSaves"], &[r"Dolphin Emulator\GC", r"Dolphin Emulator\Wii\title", r"Dolphin Emulator\StateSaves"]),
        "pcsx2" => (&["memcards", "sstates"], &[r"PCSX2\memcards", r"PCSX2\sstates"]),
        "duckstation" => (&["memcards", "savestates"], &[r"DuckStation\memcards", r"DuckStation\savestates"]),
        "ppsspp" => (&[r"memstick\PSP\SAVEDATA", r"memstick\PSP\PPSSPP_STATE"], &[r"PPSSPP\PSP\SAVEDATA", r"PPSSPP\PSP\PPSSPP_STATE"]),
        "cemu" => (&[r"mlc01\usr\save"], &[]),
        "rpcs3" => (&[r"dev_hdd0\home\00000001\savedata"], &[]),
        "mednafen" => (&["sav", "mcs"], &[]),
        "vita3k" => (&[r"ux0\user\00\savedata"], &[]),
        "flycast" => (&["data"], &[]),
        _ => (&[], &[]),
    }
}

fn copy_emulators(point_dir: &Path, emulators: &[EmulatorPlace]) -> Vec<String> {
    let mut budget = EMULATOR_BUDGET;
    let documents = std::env::var_os("USERPROFILE").map(|home| PathBuf::from(home).join("Documents"));
    let mut done = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for place in emulators.iter().take(40) {
        if !seen.insert(place.preset.clone()) { continue; }
        let (beside, in_documents) = emulator_folders(&place.preset);
        let program = PathBuf::from(&place.executable);
        let Some(base) = program.parent().filter(|_| program.is_absolute()) else { continue };
        let mut copied = false;
        for relative in beside {
            let from = base.join(relative);
            if from.is_dir() && copy_tree(&from, &point_dir.join("emulators").join(&place.preset).join("beside").join(relative), &mut budget).is_ok() { copied = true; }
        }
        if let Some(documents) = &documents {
            for relative in in_documents {
                let from = documents.join(relative);
                if from.is_dir() && copy_tree(&from, &point_dir.join("emulators").join(&place.preset).join("documents").join(relative), &mut budget).is_ok() { copied = true; }
            }
        }
        if copied { done.push(place.preset.clone()); }
    }
    done
}

/// Puts one emulator's copied folders back where they came from (after keeping what's there now).
fn restore_emulator(point_dir: &Path, place: &EmulatorPlace) -> Result<(), String> {
    let (beside, in_documents) = emulator_folders(&place.preset);
    let program = PathBuf::from(&place.executable);
    let base = program.parent().filter(|_| program.is_absolute()).ok_or("That emulator isn't on this PC")?;
    let documents = std::env::var_os("USERPROFILE").map(|home| PathBuf::from(home).join("Documents"));
    let mut budget = u64::MAX;
    let source = point_dir.join("emulators").join(&place.preset);
    for relative in beside {
        let from = source.join("beside").join(relative);
        if from.is_dir() { copy_tree(&from, &base.join(relative), &mut budget).map_err(|_| "Couldn't put the saves back")?; }
    }
    if let Some(documents) = documents {
        for relative in in_documents {
            let from = source.join("documents").join(relative);
            if from.is_dir() { copy_tree(&from, &documents.join(relative), &mut budget).map_err(|_| "Couldn't put the saves back")?; }
        }
    }
    Ok(())
}

// ——— Commands ———

fn find_point(folder: &str, id: &str) -> Option<PathBuf> {
    if !id.starts_with(PREFIX) || id.contains(['\\', '/']) || id.contains("..") { return None; }
    let mut roots = vec![local_root()];
    if let Some(chosen) = valid_folder(folder) { roots.push(chosen.join(FOLDER)); }
    roots.into_iter().map(|root| root.join(id)).find(|dir| read_point(dir, "").is_some())
}

pub fn list(folder: &str) -> Listing {
    let mut points = points_in(&local_root(), "pc");
    let mut folder_unreachable = false;
    if let Some(chosen) = valid_folder(folder) {
        let root = chosen.join(FOLDER);
        if chosen.is_dir() {
            let ids: std::collections::HashSet<String> = points.iter().map(|point| point.id.clone()).collect();
            points.extend(points_in(&root, "folder").into_iter().filter(|point| !ids.contains(&point.id)));
        } else { folder_unreachable = true; }
    }
    points.sort_by(|a, b| b.at.cmp(&a.at));
    Listing { points, folder_unreachable, ludusavi: ludusavi().is_some(), local_folder: local_root().to_string_lossy().into_owned() }
}

pub async fn create(app: AppHandle, request: Request) -> Result<Point, String> {
    let kind = match request.kind.as_str() { "manual" | "night" => request.kind.clone(), _ => return Err("Unknown backup".into()) };
    let version = app.package_info().version.to_string();
    let folder = request.folder.clone();
    let (root, place) = destination(&folder);
    let (dir, mut point) = new_point(&root, &kind, &version).map_err(|_| "Couldn't make the restore point".to_owned())?;
    if request.settings {
        let settings = app.state::<crate::store::AppState>().user.lock().unwrap().settings.clone();
        if let Ok(value) = serde_json::to_value(&settings) { point.settings = write_json(&dir.join(SETTINGS), &portable(&value)); }
    }
    if request.saves {
        let saves = dir.join("saves");
        let emulators = request.emulators.clone();
        let point_dir = dir.clone();
        let (games, copied) = tauri::async_runtime::spawn_blocking(move || {
            let games = if ludusavi().is_some() {
                let _ = std::fs::create_dir_all(&saves);
                run_ludusavi(&[os("backup"), os("--force"), os("--api"), os("--path"), saves.as_os_str()])
                    .map(|answer| ludusavi_games(&answer)).unwrap_or_default()
            } else { Vec::new() };
            (games, copy_emulators(&point_dir, &emulators))
        }).await.unwrap_or_default();
        point.games = games;
        point.emulators = copied;
    }
    if request.artwork {
        point.artwork = crate::aster_backup::create_aster_backup(app.clone(), dir.clone()).await.is_ok();
    }
    let mut point = tauri::async_runtime::spawn_blocking(move || finish(&dir, point)).await.ok().flatten()
        .ok_or("Couldn't finish the restore point")?;
    point.place = place.into();
    let keep = if request.keep == 0 { 10 } else { request.keep };
    let _ = tauri::async_runtime::spawn_blocking(move || prune(&root, keep)).await;
    crate::log::info(&format!("[core] backup: restore point {} ({} games, {} emulators)", point.id, point.games.len(), point.emulators.len()));
    Ok(point)
}

/// Settings from a point. What's there now is kept first in a point of its own, so a restore can be undone.
/// Keys and tokens left out of the point stay as they are now.
pub async fn restore_settings(app: AppHandle, folder: String, id: String) -> Result<(), String> {
    let dir = find_point(&folder, &id).ok_or("That restore point is gone")?;
    let bytes = std::fs::read(dir.join(SETTINGS)).map_err(|_| "That restore point has no settings")?;
    let mut restored: Value = serde_json::from_slice(&bytes).map_err(|_| "That restore point can't be read")?;
    let version = app.package_info().version.to_string();
    let state = app.state::<crate::store::AppState>();
    let current = serde_json::to_value(state.user.lock().unwrap().settings.clone()).map_err(|_| "Couldn't read the settings")?;
    // What's there now, as a point of its own.
    let (root, _) = destination(&folder);
    if let Ok((before, mut point)) = new_point(&root, "before-restore", &version) {
        point.settings = write_json(&before.join(SETTINGS), &portable(&current));
        finish(&before, point);
    }
    // Every key, token and password stays as it is now.
    fn keep_secrets(target: &mut Value, current: &Value) {
        let (Value::Object(target), Value::Object(current)) = (target, current) else { return };
        for (key, value) in current {
            if is_secret_key(key) { target.insert(key.clone(), value.clone()); }
            else if let Some(inner) = target.get_mut(key) { keep_secrets(inner, value); }
        }
    }
    keep_secrets(&mut restored, &current);
    let settings: crate::store::Settings = serde_json::from_value(restored).map_err(|_| "That restore point can't be read")?;
    let mut user = state.user.lock().unwrap();
    let old = std::mem::replace(&mut user.settings, settings);
    if state.save_user_checked(&user).is_err() {
        user.settings = old;
        return Err("Couldn't save the settings".into());
    }
    crate::log::info(&format!("[core] backup: settings restored from {id}"));
    Ok(())
}

/// One game's saves (Ludusavi's name) or one emulator's folders ("emulator:<preset>") from a point. What's there now
/// is backed up first into a point of its own.
pub async fn restore_saves(app: AppHandle, folder: String, id: String, item: String, emulators: Vec<EmulatorPlace>) -> Result<(), String> {
    let dir = find_point(&folder, &id).ok_or("That restore point is gone")?;
    let point = read_point(&dir, "").ok_or("That restore point is gone")?;
    let version = app.package_info().version.to_string();
    let (root, _) = destination(&folder);
    tauri::async_runtime::spawn_blocking(move || {
        let (before, mut kept) = new_point(&root, "before-restore", &version).map_err(|_| "Couldn't keep the current saves first".to_owned())?;
        if let Some(preset) = item.strip_prefix("emulator:") {
            if !point.emulators.iter().any(|name| name == preset) { return Err("That restore point has no saves for it".into()); }
            let place = emulators.into_iter().find(|place| place.preset == preset).ok_or("That emulator isn't on this PC")?;
            kept.emulators = copy_emulators(&before, std::slice::from_ref(&place));
            finish(&before, kept);
            restore_emulator(&dir, &place)
        } else {
            if !game_name(&item) || !point.games.iter().any(|name| name == &item) { return Err("That restore point has no saves for it".into()); }
            let current = before.join("saves");
            let _ = std::fs::create_dir_all(&current);
            if let Some(answer) = run_ludusavi(&[os("backup"), os("--force"), os("--api"), os("--path"), current.as_os_str(), os(&item)]) {
                kept.games = ludusavi_games(&answer);
            }
            finish(&before, kept);
            let source = dir.join("saves");
            run_ludusavi(&[os("restore"), os("--force"), os("--api"), os("--path"), source.as_os_str(), os(&item)])
                .map(|_| ()).ok_or_else(|| "Ludusavi couldn't put the saves back".to_owned())
        }
    }).await.map_err(|_| "Couldn't put the saves back".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_and_tokens_never_reach_a_backup() {
        let settings = serde_json::json!({"steamgriddbKey": "abc", "language": "en", "aster": {"eternal": {"rommUrl": "http://x", "apiToken": "t"}, "iidbKey": "k", "theme": "dark"}});
        let kept = portable(&settings);
        assert!(kept.get("steamgriddbKey").is_none());
        assert!(kept.pointer("/aster/iidbKey").is_none());
        assert!(kept.pointer("/aster/eternal/apiToken").is_none());
        assert_eq!(kept.pointer("/aster/eternal/rommUrl"), Some(&Value::from("http://x")));
        assert_eq!(kept.pointer("/aster/theme"), Some(&Value::from("dark")));
    }

    #[test]
    fn folders_are_full_paths_only() {
        assert!(valid_folder(r"\\serverv3\backups").is_some());
        assert!(valid_folder(r"D:\Backups").is_some());
        assert!(valid_folder(r"backups").is_none());
        assert!(valid_folder(r"D:\a\..\b").is_none());
        assert!(valid_folder("").is_none());
    }
}

/// Core 2.0.0: the kept copy has no keys (portable); keep the key fields the current file still has.
fn keep_secrets(mut kept: Value, current: &Value) -> Value {
    if let (Some(kept), Some(current)) = (kept.as_object_mut(), current.as_object()) {
        for (name, value) in current {
            let lower = name.to_ascii_lowercase();
            if (lower.contains("key") || lower.contains("token") || lower.contains("password")) && !kept.contains_key(name) {
                kept.insert(name.clone(), value.clone());
            }
        }
    }
    kept
}
