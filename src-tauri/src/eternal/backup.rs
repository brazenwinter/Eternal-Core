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
use serde_json::Value;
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
pub struct EmulatorPlace {
    pub preset: String,
    pub executable: String,
    /// Core 3.3.0: the folders its games are in, for the emulators that keep saves beside them (emu_own_saves.rs).
    #[serde(default)]
    pub folders: Vec<String>,
}

/// Core 3.3.0: one place for each emulator (the first program saved for it, as before), with every games folder it has.
fn merged(emulators: &[EmulatorPlace]) -> Vec<EmulatorPlace> {
    let mut out: Vec<EmulatorPlace> = Vec::new();
    for place in emulators {
        if let Some(known) = out.iter_mut().find(|known| known.preset == place.preset) {
            if !known.executable.eq_ignore_ascii_case(&place.executable) { continue; }
            for folder in &place.folders { if !known.folders.contains(folder) { known.folders.push(folder.clone()); } }
        } else { out.push(place.clone()); }
    }
    out
}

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
    // 3.2.0, his rule "Nothing should ever be saved to OneDrive": a chosen folder in OneDrive isn't used; points stay on this PC.
    if let Some(chosen) = valid_folder(folder).filter(|path| path.is_dir() && crate::eternal::core_folders::chosen_ok("backups", path)) {
        let root = chosen.join(FOLDER);
        if std::fs::create_dir_all(&root).is_ok() { return (root, "folder"); }
    }
    (local_root(), "pc")
}

pub(crate) fn is_secret_key(key: &str) -> bool {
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

/// Core 3.4.0 (code check 1): what a copy left out, so a safety copy or a restore that missed files says so instead of
/// reporting success. `replace`: each file goes through a temporary file and a rename (restores, so a copy that breaks
/// off never cuts a live save short). Backups stay lenient: a file the emulator holds open is skipped there.
#[derive(Default)]
struct Tally { failed: u32, skipped: u32, replace: bool }

impl Tally {
    fn complete(&self) -> bool { self.failed == 0 && self.skipped == 0 }
    fn copy(&mut self, from: &Path, to: &Path) -> bool {
        let copied = if self.replace { super::safe_files::copy_replace(from, to).is_ok() } else { std::fs::copy(from, to).is_ok() };
        if !copied { self.failed += 1; }
        copied
    }
}

/// Copies a folder (no links), stopping once `budget` bytes are used. Never removes anything.
fn copy_tree(from: &Path, to: &Path, budget: &mut u64, tally: &mut Tally) -> std::io::Result<()> {
    copy_tree_where(from, to, budget, Path::new(""), &|_: &Path| true, tally)
}

/// Core 3.0.0: the same, leaving out the folders `keep` turns down (by their path inside the copied folder), such as the
/// installed games beside 3DS saves.
fn copy_tree_where(from: &Path, to: &Path, budget: &mut u64, inside: &Path, keep: &dyn Fn(&Path) -> bool, tally: &mut Tally) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)?.flatten() {
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_symlink() {
            // Core 3.3.0: not followed, and said, so a point that lacks them is never a surprise.
            if entry.path().exists() { crate::log::warn(&format!("[core] backup: {} is a link to another folder, so what's in it isn't copied", entry.path().display())); }
            continue;
        }
        let target = to.join(entry.file_name());
        if kind.is_dir() {
            let relative = inside.join(entry.file_name());
            if keep(&relative) && copy_tree_where(&entry.path(), &target, budget, &relative, keep, tally).is_err() { tally.failed += 1; }
            continue;
        }
        let size = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
        if size > *budget { tally.skipped += 1; continue; }
        // A file the emulator holds open is skipped (counted, so a restore or a safety copy can say so).
        if tally.copy(&entry.path(), &target) { *budget -= size; }
    }
    Ok(())
}

/// Core 3.3.0: one file, under the same budget.
fn copy_one(from: &Path, to: &Path, budget: &mut u64, tally: &mut Tally) -> bool {
    let size = std::fs::metadata(from).map(|meta| meta.len()).unwrap_or(u64::MAX);
    if size > *budget { tally.skipped += 1; return false; }
    if !to.parent().is_some_and(|parent| std::fs::create_dir_all(parent).is_ok()) || !tally.copy(from, to) { if tally.failed == 0 { tally.failed += 1; } return false; }
    *budget -= size;
    true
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
    // Core 3.1.0: the point made before the first save sync is kept for good (his rule); it never counts or goes.
    // Core 3.2.0 (tour E5): so is the one made before moving an emulator from EmuDeck to Core's own copy.
    for old in points_in(root, "").into_iter().filter(|point| point.kind != BEFORE_SYNC && point.kind != BEFORE_MOVE).skip(keep) {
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

/// Every restore point that holds settings, in both places (the chosen folder and this PC), newest first, with the path
/// of its settings.json (settings_recovery.rs reads them when Core starts on blank settings).
pub(crate) fn settings_points(dir: &Path) -> Vec<(Point, PathBuf)> {
    let (folder, _) = preferences_on_disk(dir);
    let (root, _) = destination(&folder);
    let local = local_root();
    let mut points: Vec<(Point, PathBuf)> = points_in(&root, "folder").into_iter().map(|point| { let path = root.join(&point.id).join(SETTINGS); (point, path) })
        .chain(if root != local { points_in(&local, "pc") } else { Vec::new() }.into_iter().map(|point| { let path = local.join(&point.id).join(SETTINGS); (point, path) }))
        .filter(|(point, path)| point.settings && path.is_file()).collect();
    points.sort_by(|a, b| b.0.at.cmp(&a.0.at));
    points
}

/// Core 2.4.0: a copy that looks reset is never kept over a good one (the newest latest-settings or restore point).
fn looks_reset_next_to_kept(dir: &Path, settings: &Value) -> bool {
    let read = |path: &Path| -> Option<Value> { serde_json::from_slice(&std::fs::read(path).ok()?).ok() };
    let latest = read(&local_root().join(LATEST));
    let point = settings_points(dir).into_iter().next().and_then(|(_, path)| read(&path));
    [latest, point].iter().flatten().any(|kept| super::settings_recovery::worse_than(settings, kept))
}

fn settings_point(dir: &Path, kind: &str, version: &str, other: Option<&str>) -> Option<Point> {
    let settings = read_settings_file(dir).ok().flatten()?;
    // Core 2.4.0: no point while Core is asking whether to put settings back, and never one of settings that look reset.
    if super::settings_recovery::held() || looks_reset_next_to_kept(dir, &settings) {
        crate::log::warn(&format!("[core] backup: not keeping settings ({kind}, {version}): they look reset next to the last good copy"));
        return None;
    }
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
        let _ = copy_tree(&profiles, &point_dir.join("control-profiles"), &mut budget, &mut Tally { failed: 0, skipped: 0, replace: false });
    }
    super::pad_pictures::copy_into(&point_dir); // Core 3.0.0: his controller pictures (the one packed file) go with them
    super::dated_log::copy_into(&point_dir); // Core 3.4.0: the dated log goes with them (never OneDrive)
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
    // Core 2.4.0: a missing, unreadable, blank or emptied file is dealt with first (settings_recovery.rs): a good copy
    // goes back on its own, or Core holds saves and asks. The 2.0.0 restore-from-latest is part of that now.
    super::settings_recovery::on_start(dir);
    if let (Ok(Some(settings)), false) = (read_settings_file(dir), super::settings_recovery::held()) {
        let kept: Option<Value> = std::fs::read(&latest).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
        let fresh = std::fs::metadata(&latest).and_then(|meta| meta.modified()).ok()
            .and_then(|time| time.elapsed().ok()).is_some_and(|age| age.as_secs() < 6 * 3600);
        // Never rotate a copy that looks reset in over the good one.
        let worse = kept.as_ref().is_some_and(|kept| super::settings_recovery::worse_than(&portable(&settings), kept));
        if worse {
            crate::log::warn("[core] backup: not keeping these settings as the latest copy: they look reset next to it");
        } else if !fresh {
            // Three rolling copies, newest first.
            let older = local.join("latest-settings.2.json");
            let old = local.join("latest-settings.1.json");
            let _ = std::fs::rename(&old, &older);
            let _ = std::fs::copy(&latest, &old);
            write_json(&latest, &portable(&settings));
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
    // Core 3.4.0 (code check note N0003): a run that ended in failure isn't an answer, whatever it printed.
    if !output.status.success() { crate::log::warn(&format!("[core:backup] Ludusavi ended with {}", output.status)); return None; }
    serde_json::from_slice(&output.stdout).ok()
}

/// Core 3.4.0 (code check note N0003): Ludusavi's own word that some games failed.
fn ludusavi_failed(answer: &Value) -> bool {
    answer.pointer("/errors/someGamesFailed").and_then(Value::as_bool).unwrap_or(false)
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
pub(crate) fn emulator_folders(preset: &str) -> (&'static [&'static str], &'static [&'static str]) {
    match preset {
        "retroarch" => (&["saves", "states"], &[]),
        "dolphin" => (&[r"User\GC", r"User\Wii\title", r"User\StateSaves"], &[r"Dolphin Emulator\GC", r"Dolphin Emulator\Wii\title", r"Dolphin Emulator\StateSaves"]),
        "pcsx2" => (&["memcards", "sstates"], &[r"PCSX2\memcards", r"PCSX2\sstates"]),
        "duckstation" => (&["memcards", "savestates"], &[r"DuckStation\memcards", r"DuckStation\savestates"]),
        "ppsspp" => (&[r"memstick\PSP\SAVEDATA", r"memstick\PSP\PPSSPP_STATE"], &[r"PPSSPP\PSP\SAVEDATA", r"PPSSPP\PSP\PPSSPP_STATE"]),
        "cemu" => (&[r"mlc01\usr\save"], &[]),
        // Core 3.3.0: with the trophies earned (for RPCS3's and Vita3K's own user, emu_save_folders.rs).
        "rpcs3" => (&[r"dev_hdd0\home\00000001\savedata", r"dev_hdd0\home\00000001\trophy"], &[]),
        "mednafen" => (&["sav", "mcs"], &[]),
        "vita3k" => (&[r"ux0\user\00\savedata", r"ux0\user\00\trophy"], &[]),
        // Core 3.3.0: MAME's memory, states and high scores, and PS4 saves (by user since shadPS4 has users).
        "mame" => (&["nvram", "sta", "hiscore"], &[]),
        "shadps4" => (&[r"user\savedata", r"user\home"], &[]),
        "flycast" => (&["data"], &[]),
        // Core 3.0.0 (Vonn's emulation review, item 2): Switch, 3DS and Xbox 360 saves too. Eden and Azahar keep theirs in
        // the portable `user` folder beside the program, Xenia in `content` (or Documents\Xenia when not portable).
        "eden" => (&[r"user\nand\user\save", super::emu_save_folders::SWITCH_PLAYERS], &[]),
        "azahar" => (&[r"user\sdmc\Nintendo 3DS", r"user\states"], &[]),
        "xenia" => (&["content"], &[r"Xenia\content"]),
        // Core 3.3.0: xbased's hard disk is a folder beside the program (its saves and the console's own settings).
        "xbased" => (&["hdd"], &[]),
        // Core 3.3.0: Mesen, beside the program when portable, else in Documents (its two names there).
        "mesen" => (&["Saves", "SaveStates"], &[r"MesenCE\Saves", r"MesenCE\SaveStates", r"Mesen2\Saves", r"Mesen2\SaveStates"]),
        _ => (&[], &[]),
    }
}

/// Core 3.0.0: where an emulator that isn't portable keeps its saves in roaming AppData.
pub(crate) fn appdata_folders(preset: &str) -> &'static [&'static str] {
    match preset {
        "eden" => &[r"eden\nand\user\save", r"eden\nand\system\save\8000000000000010\su\avators"],
        // Core 3.3.0: Dolphin's newer default, Cemu and shadPS4 when they aren't portable.
        "dolphin" => &[r"Dolphin Emulator\GC", r"Dolphin Emulator\Wii\title", r"Dolphin Emulator\StateSaves"],
        "cemu" => &[r"Cemu\mlc01\usr\save"],
        "shadps4" => &[r"shadPS4\savedata", r"shadPS4\home"],
        "azahar" => &[r"Azahar\sdmc\Nintendo 3DS", r"Azahar\states"],
        _ => &[],
    }
}

/// Core 3.0.0: what a copy leaves out, by the path inside a copied folder. 3DS: the installed games and their updates
/// (each title's `content` folder) stay out, its `data` (the save) and extra data go in. Xbox 360: only saved games
/// (content type 00000001) and the profile (00010000), not installed games, updates or downloadable content.
pub(crate) fn keeps(preset: &str, relative: &Path) -> bool {
    let parts: Vec<String> = relative.components().map(|part| part.as_os_str().to_string_lossy().to_ascii_lowercase()).collect();
    match preset {
        "azahar" => !(parts.last().is_some_and(|last| last == "content") && parts.iter().any(|part| part == "title")),
        "xenia" => parts.len() != 3 || matches!(parts[2].as_str(), "00000001" | "00010000"),
        _ => true,
    }
}

/// Core 3.0.0: the original Xbox keeps every save inside its hard disk image, named in xemu's settings (`sys.files.hdd_path`,
/// beside the program when portable, else in AppData). The image is copied whole.
pub(crate) fn xemu_hdd(program: &Path) -> Option<PathBuf> {
    let base = program.parent()?;
    let portable = base.join("xemu.toml");
    let settings = if portable.is_file() { portable } else { PathBuf::from(std::env::var_os("APPDATA")?).join(r"xemu\xemu\xemu.toml") };
    let text = std::fs::read_to_string(settings).ok()?;
    let document = text.parse::<toml_edit::DocumentMut>().ok()?;
    let value = document.get("sys")?.get("files")?.get("hdd_path")?.as_str()?.trim().to_owned();
    if value.is_empty() { return None; }
    Some(base.join(value)).filter(|path| path.is_file())
}

/// Core 3.3.0: where one of an emulator's folders beside its program really is: Cemu's, Vita3K's and RPCS3's are in their
/// `portable` folder when it's there, and any emulator's where its settings say (emu_save_folders.rs). None when those
/// settings can't be read.
fn beside_folder(preset: &str, program: &Path, relative: &str) -> Option<PathBuf> {
    let place = super::emu_save_folders::place(preset, program, relative).path();
    if place.is_none() { crate::log::warn(&format!("[core] backup: {preset}'s settings couldn't be read, so Core doesn't know where its {relative} is")); }
    place
}

fn copy_emulators(point_dir: &Path, emulators: &[EmulatorPlace]) -> Vec<String> { copy_emulators_counted(point_dir, emulators, &mut Tally::default()) }

fn copy_emulators_counted(point_dir: &Path, emulators: &[EmulatorPlace], tally: &mut Tally) -> Vec<String> {
    let mut budget = EMULATOR_BUDGET;
    let appdata = std::env::var_os("APPDATA").map(PathBuf::from);
    let mut done = Vec::new();
    for place in merged(emulators).iter().take(40) {
        let (beside, in_documents) = emulator_folders(&place.preset);
        let program = PathBuf::from(&place.executable);
        if !program.is_absolute() { continue; }
        // 3.2.0: the Documents folder that holds this emulator's data (Windows' known folder, which OneDrive may have moved,
        // or %USERPROFILE%\Documents), not always the second.
        let documents = if in_documents.is_empty() { None } else { crate::eternal::core_folders::emulator_documents(&place.preset, in_documents) };
        let mut copied = false;
        let keep = |relative: &Path| keeps(&place.preset, relative);
        let target = point_dir.join("emulators").join(&place.preset);
        for relative in beside {
            let Some(from) = beside_folder(&place.preset, &program, relative) else { continue };
            if from.is_dir() && copy_tree_where(&from, &target.join("beside").join(relative), &mut budget, Path::new(""), &keep, tally).is_ok() { copied = true; }
        }
        // Core 3.3.0: cards and folders its settings keep apart from those.
        for entry in super::emu_save_folders::also(&place.preset, &program).into_iter().filter(|entry| entry.path.exists()) {
            let into = target.join("named").join(&entry.key);
            let done = if entry.path.is_dir() { copy_tree_where(&entry.path, &into, &mut budget, Path::new(""), &keep, tally).is_ok() } else { copy_one(&entry.path, &into, &mut budget, tally) };
            if done { copied = true; }
        }
        if let Some(documents) = &documents {
            for relative in in_documents {
                let from = documents.join(relative);
                if from.is_dir() && copy_tree_where(&from, &target.join("documents").join(relative), &mut budget, Path::new(""), &keep, tally).is_ok() { copied = true; }
            }
        }
        if let Some(appdata) = &appdata {
            for relative in appdata_folders(&place.preset) {
                let from = appdata.join(relative);
                if from.is_dir() && copy_tree_where(&from, &target.join("appdata").join(relative), &mut budget, Path::new(""), &keep, tally).is_ok() { copied = true; }
            }
        }
        // Core 3.3.0: mGBA's and melonDS's saves beside the games (or in the folder their settings name).
        if super::emu_own_saves::beside_games(&place.preset)
            && super::emu_own_saves::keep(&place.preset, &program, &place.folders, &target, &mut budget, &mut tally.failed) { copied = true; }
        if place.preset == "xemu" {
            if let Some((disk, name)) = xemu_hdd(&program).and_then(|disk| disk.file_name().map(|name| (disk.clone(), name.to_owned()))) {
                let size = std::fs::metadata(&disk).map(|meta| meta.len()).unwrap_or(u64::MAX);
                let into = target.join("hdd");
                if size <= budget && std::fs::create_dir_all(&into).is_ok() && std::fs::copy(&disk, into.join(name)).is_ok() {
                    budget -= size;
                    copied = true;
                } else {
                    tally.failed += 1;
                    crate::log::warn(&format!("[core] backup: the Xbox hard disk image wasn't copied ({} MB, {} MB left in this point, or xemu has it open)", size / 1_048_576, budget / 1_048_576));
                }
            }
        }
        crate::log::info(&format!("[core] backup: {} saves {}", place.preset, if copied { "copied" } else { "not found" }));
        if copied { done.push(place.preset.clone()); }
    }
    done
}

/// Puts one emulator's copied folders back where they came from (after keeping what's there now).
fn restore_emulator(point_dir: &Path, place: &EmulatorPlace) -> Result<(), String> {
    let (beside, in_documents) = emulator_folders(&place.preset);
    let program = PathBuf::from(&place.executable);
    if !program.is_absolute() || program.parent().is_none() { return Err("That emulator isn't on this PC".into()); }
    // 3.2.0: back where the emulator keeps it now (the Documents folder that holds its data, else where Windows says
    // Documents is, which is where the emulator looks). Where the emulator keeps its data isn't changed.
    let documents = if in_documents.is_empty() { None } else { crate::eternal::core_folders::emulator_documents(&place.preset, in_documents) };
    let mut budget = u64::MAX;
    let mut tally = Tally { replace: true, ..Default::default() };
    let source = point_dir.join("emulators").join(&place.preset);
    // Core 3.3.0: every place first, so one Core may not write to (OneDrive, his rule) stops it before anything changes.
    let mut jobs: Vec<(PathBuf, PathBuf)> = Vec::new();
    for relative in beside {
        let from = source.join("beside").join(relative);
        if !from.is_dir() { continue; }
        jobs.push((from, beside_folder(&place.preset, &program, relative).ok_or("Core couldn't read where this emulator keeps its saves, so nothing was put back")?));
    }
    for entry in super::emu_save_folders::also(&place.preset, &program) {
        let from = source.join("named").join(&entry.key);
        if from.exists() { jobs.push((from, entry.path)); }
    }
    let here = jobs.len();
    if let Some(documents) = documents {
        for relative in in_documents { jobs.push((source.join("documents").join(relative), documents.join(relative))); }
    }
    // Core 3.0.0: AppData saves (Switch, 3DS) and the Xbox hard disk image.
    if let Some(appdata) = std::env::var_os("APPDATA").map(PathBuf::from) {
        for relative in appdata_folders(&place.preset) { jobs.push((source.join("appdata").join(relative), appdata.join(relative))); }
    }
    // Core 3.3.0: a portable copy (Core's own, EmuDeck's) never looks in Documents or AppData: what a point has from there is
    // another copy's, stays where it is, and never stops the rest (Documents may be in OneDrive).
    if super::emu_save_folders::portable(&place.preset, &program) {
        let left = jobs.split_off(here).iter().filter(|(from, _)| from.exists()).count();
        if left > 0 {
            crate::log::info(&format!("[core] backup: {}: {left} folders from Documents or AppData not put back, this copy doesn't use them", place.preset));
            if here == 0 { return Err("These saves are from a copy that kept them in Documents or AppData, where this one doesn't look, so nothing was put back".into()); }
        }
    }
    if place.preset == "xemu" {
        let kept = std::fs::read_dir(source.join("hdd")).into_iter().flatten().flatten().map(|entry| entry.path()).find(|path| path.is_file());
        if let Some(kept) = kept { jobs.push((kept, xemu_hdd(&program).ok_or("xemu's hard disk image isn't set in its settings")?)); }
    }
    jobs.retain(|(from, _)| from.exists());
    if let Some((_, into)) = jobs.iter().find(|(_, into)| crate::eternal::core_folders::is_onedrive(into)) {
        crate::log::warn(&format!("[core] backup: {} saves not put back: {} is in OneDrive", place.preset, into.display()));
        return Err("This emulator keeps its saves in OneDrive, where Core never writes, so nothing was put back".into());
    }
    if super::emu_own_saves::beside_games(&place.preset) {
        super::emu_own_saves::put_back(&place.preset, &program, &place.folders, &source)?;
    }
    for (from, into) in &jobs {
        if from.is_dir() { copy_tree(from, into, &mut budget, &mut tally).map_err(|_| "Couldn't put the saves back")?; }
        else if !copy_one(from, into, &mut budget, &mut tally) {
            return Err(if place.preset == "xemu" { "Couldn't put the Xbox hard disk back. Is xemu still open?" } else { "Couldn't put the saves back" }.into());
        }
    }
    // Core 3.4.0 (code check 1): any file that didn't go back is said, never a quiet success.
    if !tally.complete() {
        crate::log::warn(&format!("[core:backup] {}: {} file(s) not put back", place.preset, tally.failed + tally.skipped));
        return Err(format!("{} save file(s) couldn't be put back. Is the emulator still open? The saves from before are in a restore point of their own.", tally.failed + tally.skipped));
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
        if let Ok(value) = serde_json::to_value(&settings) {
            // Core 2.4.0: settings that look reset never go into a point (they'd push good points out).
            let data = app.state::<crate::store::AppState>().dir().to_path_buf();
            if super::settings_recovery::held() || looks_reset_next_to_kept(&data, &value) {
                crate::log::warn(&format!("[core] backup: {kind} point made without settings: they look reset next to the last good copy"));
            } else {
                point.settings = write_json(&dir.join(SETTINGS), &portable(&value));
            }
        }
    }
    if request.saves {
        let saves = dir.join("saves");
        let emulators = request.emulators.clone();
        let point_dir = dir.clone();
        let (games, copied) = tauri::async_runtime::spawn_blocking(move || {
            let games = if ludusavi().is_some() {
                let _ = std::fs::create_dir_all(&saves);
                match run_ludusavi(&[os("backup"), os("--force"), os("--api"), os("--path"), saves.as_os_str()]) {
                    Some(answer) => {
                        if ludusavi_failed(&answer) { add_note("Ludusavi couldn't back up some game saves in the last restore point.".into()); }
                        ludusavi_games(&answer)
                    }
                    None => { add_note("Ludusavi couldn't back up game saves in the last restore point.".into()); Vec::new() }
                }
            } else { Vec::new() };
            (games, copy_emulators(&point_dir, &emulators))
        }).await.unwrap_or_default();
        point.games = games;
        point.emulators = copied;
    }
    if request.artwork {
        point.artwork = crate::aster_backup::create_aster_backup(app.clone(), dir.clone()).await.is_ok();
    }
    let made = dir.clone();
    let Some(mut point) = tauri::async_runtime::spawn_blocking(move || finish(&dir, point)).await.ok().flatten() else {
        // Core 3.4.0 (code check note N0002): a point that didn't finish isn't left to fill the disk.
        let _ = std::fs::remove_dir_all(&made);
        return Err("Couldn't finish the restore point".into());
    };
    point.place = place.into();
    let keep = if request.keep == 0 { 10 } else { request.keep };
    let _ = tauri::async_runtime::spawn_blocking(move || prune(&root, keep)).await;
    crate::log::info(&format!("[core] backup: restore point {} ({} games, {} emulators)", point.id, point.games.len(), point.emulators.len()));
    Ok(point)
}

/// Core 3.1.0 (emulation item 1, his rule: back up before the first sync): the kind of the restore point made when save
/// syncing is first turned on. `prune` never removes it.
pub const BEFORE_SYNC: &str = "before-sync";

/// Core 3.1.0: a restore point of every emulator's save folders (and Core's settings), made before the first save sync and
/// kept for good. Blocking: call it off the main thread. Fails (and sync stays off) when nothing could be copied.
pub fn keep_before_sync(version: &str, folder: &str, emulators: &[EmulatorPlace]) -> Result<Point, String> {
    let (root, place) = destination(folder);
    let (dir, mut point) = new_point(&root, BEFORE_SYNC, version).map_err(|_| "Couldn't make the restore point".to_owned())?;
    point.emulators = copy_emulators(&dir, emulators);
    if point.emulators.is_empty() && !emulators.is_empty() {
        crate::log::warn("[core:saves] the restore point before the first sync found no emulator saves to copy");
    }
    let mut point = finish(&dir, point).ok_or("Couldn't finish the restore point")?;
    point.place = place.into();
    crate::log::info(&format!("[core:saves] restore point {} made before the first sync ({} emulators), kept for good", point.id, point.emulators.len()));
    Ok(point)
}

/// Core 3.2.0 (tour E5): the kind of the restore point made before Core copies an emulator's saves and settings from
/// EmuDeck's copy (or any copy Core doesn't own) into its own. Kept for good, like the one before the first sync.
pub const BEFORE_MOVE: &str = "before-move";

/// Core 3.2.0 (tour E5): a restore point of the copy being left (`from`) and of Core's own copy (`into`, in `core-copy`),
/// made before anything is copied. Blocking: call it off the main thread. Nothing is moved or deleted.
pub fn keep_before_move(version: &str, folder: &str, from: &EmulatorPlace, into: &EmulatorPlace) -> Result<Point, String> {
    let (root, place) = destination(folder);
    let (dir, mut point) = new_point(&root, BEFORE_MOVE, version).map_err(|_| "Couldn't make the restore point".to_owned())?;
    point.emulators = copy_emulators(&dir, std::slice::from_ref(from));
    let _ = copy_emulators(&dir.join("core-copy"), std::slice::from_ref(into));
    let mut point = finish(&dir, point).ok_or("Couldn't finish the restore point")?;
    point.place = place.into();
    crate::log::info(&format!("[core:move] restore point {} made before moving {} ({} emulators with saves), kept for good",
        point.id, from.preset, point.emulators.len()));
    Ok(point)
}

/// Core 3.1.0: whether a restore point is still there (by its id), wherever it was kept.
pub fn point_exists(folder: &str, id: &str) -> bool { find_point(folder, id).is_some() }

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
    // Core 3.4.0 (code check 1, note N0000): the copy of what's there now must be made, or nothing is restored.
    let (before, mut point) = new_point(&root, "before-restore", &version).map_err(|_| "Couldn't keep the current settings first, so nothing was changed".to_owned())?;
    point.settings = write_json(&before.join(SETTINGS), &portable(&current));
    if !point.settings || finish(&before, point).is_none() {
        let _ = std::fs::remove_dir_all(&before);
        return Err("Couldn't keep the current settings first, so nothing was changed".into());
    }
    // Every key, token and password stays as it is now.
    fn keep_secrets(target: &mut Value, current: &Value) {
        let (Value::Object(target), Value::Object(current)) = (target, current) else { return };
        // Core 3.4.0 (code check note N0005): a part the older point doesn't have yet keeps its keys and tokens too.
        fn has_secret(value: &Value) -> bool {
            match value {
                Value::Object(map) => map.iter().any(|(key, inner)| is_secret_key(key) || has_secret(inner)),
                Value::Array(list) => list.iter().any(has_secret),
                _ => false,
            }
        }
        for (key, value) in current {
            if is_secret_key(key) { target.insert(key.clone(), value.clone()); }
            else if let Some(inner) = target.get_mut(key) { keep_secrets(inner, value); }
            else if has_secret(value) { target.insert(key.clone(), value.clone()); }
        }
    }
    keep_secrets(&mut restored, &current);
    let mut settings: crate::store::Settings = serde_json::from_value(restored).map_err(|_| "That restore point can't be read")?;
    let mut user = state.user.lock().unwrap();
    settings.sources = super::store_switch::restored(settings.sources, &user.settings.sources); // Core 3.3.0: a point from before 3.3.0
    let old = std::mem::replace(&mut user.settings, settings);
    if state.save_user_checked(&user).is_err() {
        user.settings = old;
        return Err("Couldn't save the settings".into());
    }
    drop(user);
    super::store_switch::after_save(&app);
    crate::log::info(&format!("[core] backup: settings restored from {id}"));
    super::pad_pictures::restore_from(&dir); // Core 3.0.0: and his controller pictures, when this PC has none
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
        const KEEP_FAILED: &str = "Couldn't keep the current saves first, so nothing was changed";
        let (before, mut kept) = new_point(&root, "before-restore", &version).map_err(|_| KEEP_FAILED.to_owned())?;
        // Core 3.4.0 (code check 1, note N0002): the point made just before must be whole, or nothing is restored; a
        // point that didn't finish goes again (it's Core's own folder), so it never fills the disk.
        let give_up = |before: &Path, why: &str| -> String {
            crate::log::warn(&format!("[core:backup] restore stopped: the point of the current saves failed ({why})"));
            let _ = std::fs::remove_dir_all(before);
            KEEP_FAILED.to_owned()
        };
        if let Some(preset) = item.strip_prefix("emulator:") {
            if !point.emulators.iter().any(|name| name == preset) { let _ = std::fs::remove_dir_all(&before); return Err("That restore point has no saves for it".into()); }
            let Some(place) = merged(&emulators).into_iter().find(|place| place.preset == preset) else { let _ = std::fs::remove_dir_all(&before); return Err("That emulator isn't on this PC".into()) };
            let mut tally = Tally::default();
            kept.emulators = copy_emulators_counted(&before, std::slice::from_ref(&place), &mut tally);
            if !tally.complete() { return Err(give_up(&before, &format!("{} file(s) not copied", tally.failed + tally.skipped))); }
            if finish(&before, kept).is_none() { return Err(give_up(&before, "its record couldn't be written")); }
            restore_emulator(&dir, &place)
        } else {
            if !game_name(&item) || !point.games.iter().any(|name| name == &item) { let _ = std::fs::remove_dir_all(&before); return Err("That restore point has no saves for it".into()); }
            let current = before.join("saves");
            let _ = std::fs::create_dir_all(&current);
            match run_ludusavi(&[os("backup"), os("--force"), os("--api"), os("--path"), current.as_os_str(), os(&item)]) {
                Some(answer) if !ludusavi_failed(&answer) => kept.games = ludusavi_games(&answer),
                _ => return Err(give_up(&before, "Ludusavi's backup failed")),
            }
            if finish(&before, kept).is_none() { return Err(give_up(&before, "its record couldn't be written")); }
            let source = dir.join("saves");
            match run_ludusavi(&[os("restore"), os("--force"), os("--api"), os("--path"), source.as_os_str(), os(&item)]) {
                Some(answer) if !ludusavi_failed(&answer) => Ok(()),
                _ => Err("Ludusavi couldn't put the saves back".to_owned()),
            }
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
    fn switch_3ds_xbox_and_xbox_360_saves_are_copied_without_installed_games() {
        // Every emulator the plan names has somewhere to look.
        for preset in ["eden", "azahar", "xenia"] { assert!(!emulator_folders(preset).0.is_empty(), "{preset}"); }
        assert!(!appdata_folders("eden").is_empty() && !appdata_folders("azahar").is_empty());
        // 3DS: a title's save data goes in, its installed content stays out.
        assert!(keeps("azahar", Path::new(r"id0/id1/title/00040000/00055d00/data")));
        assert!(!keeps("azahar", Path::new(r"id0/id1/title/00040000/00055d00/content")));
        assert!(keeps("azahar", Path::new(r"id0/id1/extdata/00000000/00055d00")));
        // Xbox 360: saved games and the profile, not installed games, updates or DLC.
        assert!(keeps("xenia", Path::new("E03000001234ABCD/4D5307E6/00000001")));
        assert!(keeps("xenia", Path::new("E03000001234ABCD/FFFE07D1/00010000")));
        assert!(!keeps("xenia", Path::new("0000000000000000/4D5307E6/000B0000")));
        assert!(!keeps("xenia", Path::new("0000000000000000/4D5307E6/00000002")));
        assert!(keeps("xenia", Path::new("E03000001234ABCD/4D5307E6")));

        let root = std::env::temp_dir().join(format!("core-backup-{}", std::process::id()));
        let from = root.join("from");
        std::fs::create_dir_all(from.join("id0/title/00040000/1/data")).unwrap();
        std::fs::create_dir_all(from.join("id0/title/00040000/1/content")).unwrap();
        std::fs::write(from.join("id0/title/00040000/1/data/save.bin"), b"save").unwrap();
        std::fs::write(from.join("id0/title/00040000/1/content/game.app"), b"game").unwrap();
        let mut budget = u64::MAX;
        copy_tree_where(&from, &root.join("to"), &mut budget, Path::new(""), &|relative: &Path| keeps("azahar", relative), &mut Tally::default()).unwrap();
        assert!(root.join("to/id0/title/00040000/1/data/save.bin").is_file());
        assert!(!root.join("to/id0/title/00040000/1/content").exists());

        // The original Xbox: the hard disk image named in a portable xemu.toml.
        let xemu = root.join("xemu");
        std::fs::create_dir_all(&xemu).unwrap();
        std::fs::write(xemu.join("xemu.toml"), "[sys.files]\nhdd_path = 'xbox_hdd.qcow2'\n").unwrap();
        std::fs::write(xemu.join("xbox_hdd.qcow2"), b"disk").unwrap();
        assert_eq!(xemu_hdd(&xemu.join("xemu.exe")), Some(xemu.join("xbox_hdd.qcow2")));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn retroarch_and_portable_folders_are_the_ones_the_emulator_uses() {
        let root = std::env::temp_dir().join(format!("core-backup-beside-{}", std::process::id()));
        std::fs::create_dir_all(root.join("ra")).unwrap();
        std::fs::create_dir_all(root.join("cemu").join("portable")).unwrap();
        std::fs::write(root.join("ra").join("retroarch.cfg"), "savefile_directory = \"my saves\"\n").unwrap();
        let ra = root.join("ra").join("retroarch.exe");
        assert_eq!(beside_folder("retroarch", &ra, "saves"), Some(root.join("ra").join("my saves")));
        assert_eq!(beside_folder("retroarch", &ra, "states"), Some(root.join("ra").join("states")));
        assert_eq!(beside_folder("cemu", &root.join("cemu").join("Cemu.exe"), "mlc01"), Some(root.join("cemu").join("portable").join("mlc01")));
        for preset in ["xbased", "mesen"] { assert!(!emulator_folders(preset).0.is_empty(), "{preset}"); }
        let place = |executable: &str, folder: &str| EmulatorPlace { preset: "mgba".into(), executable: executable.into(), folders: vec![folder.into()] };
        let one = merged(&[place("C:/a/mGBA.exe", "D:/gb"), place("C:/A/mGBA.exe", "D:/gba"), place("C:/b/mGBA.exe", "D:/other")]);
        assert_eq!(one.len(), 1);
        assert_eq!(one[0].folders, ["D:/gb", "D:/gba"]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn saves_the_settings_keep_elsewhere_are_copied_and_go_back_there() {
        let root = std::env::temp_dir().join(format!("core-backup-named-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (program, cards) = (root.join("pcsx2").join("pcsx2-qt.exe"), root.join("saves"));
        std::fs::create_dir_all(root.join("pcsx2").join("inis")).unwrap();
        std::fs::create_dir_all(&cards).unwrap();
        std::fs::write(root.join("pcsx2").join("portable.ini"), "").unwrap();
        std::fs::write(root.join("pcsx2").join("inis").join("PCSX2.ini"), format!("[Folders]\nMemoryCards = {}\n", cards.display())).unwrap();
        std::fs::write(cards.join("Mcd001.ps2"), "saved").unwrap();
        let place = EmulatorPlace { preset: "pcsx2".into(), executable: program.to_string_lossy().into_owned(), folders: Vec::new() };
        let point = root.join("point");
        assert_eq!(copy_emulators(&point, std::slice::from_ref(&place)), ["pcsx2"]);
        std::fs::write(cards.join("Mcd001.ps2"), "newer").unwrap();
        restore_emulator(&point, &place).unwrap();
        assert_eq!(std::fs::read(cards.join("Mcd001.ps2")).unwrap(), b"saved");
        assert!(!root.join("pcsx2").join("memcards").exists());
        // Told since to keep them in OneDrive: nothing is written, and it says why.
        let cloud = root.join("OneDrive").join("cards");
        std::fs::write(root.join("pcsx2").join("inis").join("PCSX2.ini"), format!("[Folders]\nMemoryCards = {}\n", cloud.display())).unwrap();
        assert!(restore_emulator(&point, &place).unwrap_err().contains("OneDrive"));
        assert!(!cloud.exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_portable_copy_gets_its_saves_back_whatever_documents_held() {
        let root = std::env::temp_dir().join(format!("core-backup-portable-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (program, point) = (root.join("duckstation").join("duckstation.exe"), root.join("point"));
        std::fs::create_dir_all(program.with_file_name("memcards")).unwrap();
        std::fs::write(program.with_file_name("portable.txt"), "").unwrap();
        let kept = point.join("emulators").join("duckstation");
        // A name no one's Documents has, so a wrong restore would show.
        let stray = kept.join("documents").join(r"DuckStation\memcards");
        std::fs::create_dir_all(&stray).unwrap();
        std::fs::write(stray.join("core-test-never-there.mcd"), "another copy's").unwrap();
        let place = EmulatorPlace { preset: "duckstation".into(), executable: program.to_string_lossy().into_owned(), folders: Vec::new() };
        assert!(restore_emulator(&point, &place).unwrap_err().contains("doesn't look"));
        std::fs::create_dir_all(kept.join("beside").join("memcards")).unwrap();
        std::fs::write(kept.join("beside").join("memcards").join("Game_1.mcd"), "saved").unwrap();
        restore_emulator(&point, &place).unwrap();
        assert_eq!(std::fs::read(program.with_file_name("memcards").join("Game_1.mcd")).unwrap(), b"saved");
        let there = crate::eternal::core_folders::documents_candidates().into_iter().map(|dir| dir.join(r"DuckStation\memcards").join("core-test-never-there.mcd"));
        assert!(there.into_iter().all(|file| !file.exists()));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_point_before_the_first_sync_is_never_pruned() {
        let root = std::env::temp_dir().join(format!("core-backup-prune-{}", std::process::id()));
        let (dir, point) = new_point(&root, BEFORE_SYNC, "3.1.0").unwrap();
        finish(&dir, point).unwrap();
        for _ in 0..5 {
            std::thread::sleep(std::time::Duration::from_millis(5));
            let (dir, point) = new_point(&root, "manual", "3.1.0").unwrap();
            finish(&dir, point).unwrap();
        }
        prune(&root, 3);
        let left = points_in(&root, "");
        assert!(left.iter().any(|point| point.kind == BEFORE_SYNC));
        assert_eq!(left.iter().filter(|point| point.kind == "manual").count(), 3);
        let _ = std::fs::remove_dir_all(&root);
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
