//! Core 3.2.0 (his 3.1.0 tour, E3 and E5, board Tour31Cores): Core sets up every emulator itself.
//!
//! Forge's extras, the picture settings, updates and "Ready" only work with copies Core installed (Core's own checked
//! packages, emulator_portable.rs, each pinned with a SHA-256 from the emulator's official release). EmuDeck's copies stay
//! exactly as they are. This module does the file work of moving one emulator to Core's copy:
//!
//! - `copies()`: for each emulator Core can install, where Core's own copy is (or will be) and whether it's there, with
//!   RetroArch's cores. Only emulators with a pinned package are listed; anything else stays on the readiness button.
//! - `copy_into_core()`: a restore point first (kept for good), then EmuDeck's saves, save states and the settings that
//!   name no EmuDeck folder (controller setups, per-game settings) are copied into Core's copy, never over a newer file
//!   there, and each copied file is checked (size and SHA-256) in its new place. Nothing is moved or deleted. The page then
//!   points the console's emulator at Core's copy (its program path set explicitly) and fetches system files from RomM.
//!
//! It stops, with the reason, only when the settings of the copy being left can't be read or name a place that isn't there; one
//! with no saves yet moves and says 0 (Core 3.3.0). A link to more saves inside a folder being copied is never passed over
//! quietly: it counts as failed, and nothing is switched.
//!
//! The emulators must be closed: an open one holds its memory cards and writes its settings when it quits.
//! Log lines: `[core:move] …` (paths and counts, nothing secret).

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};

use super::backup::{appdata_folders, emulator_folders, keeps, xemu_hdd, EmulatorPlace};
use super::emu_save_folders::{also, holds_saves, is_states, missing, place, portable, under, used, Place, SWITCH_PLAYERS};

/// The emulators Core installs from its own pinned packages (emulator_portable.rs `PORTABLE`).
const PRESETS: &[&str] = &["flycast", "xbased", "xemu", "ppsspp", "xenia", "pcsx2", "rpcs3", "retroarch", "dolphin", "cemu", "azahar", "eden",
    "vita3k", "duckstation", "mednafen", "shadps4", "mame",
    // Core 3.3.0: the three Aster 1.2 added packages for.
    "mgba", "mesen", "melonds"];

/// Core's own copy of one emulator.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CoreCopy {
    pub preset: String,
    /// The program, where Core's installer puts it (there or not yet).
    pub executable: String,
    pub installed: bool,
    /// RetroArch only: the cores Core's copy has, by console.
    pub cores: BTreeMap<String, String>,
}

/// Each emulator Core can install with a checked package, and its own copy.
pub fn copies() -> Vec<CoreCopy> {
    let root = crate::emulator_portable::directory();
    PRESETS.iter().filter_map(|preset| {
        let package = crate::emulator_portable::package(preset)?;
        let folder = root.join(preset);
        let program = folder.join(package_executable(&package));
        let installed = program.is_file();
        let cores = if *preset == "retroarch" && installed {
            crate::emulator_portable::retroarch_cores(&folder).into_iter().map(|(console, path)| (console.to_string(), path)).collect()
        } else { BTreeMap::new() };
        Some(CoreCopy { preset: preset.to_string(), executable: program.to_string_lossy().into_owned(), installed, cores })
    }).collect()
}

fn package_executable(package: &crate::emulator_portable::Package) -> &'static str { package.executable() }

/// What one move copied.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Moved {
    /// The restore point made first.
    pub point: Option<String>,
    pub saves: u32,
    pub states: u32,
    pub settings: u32,
    /// Files copied and found the same in their new place.
    pub checked: u32,
    /// Files Core's copy already had in a newer form (left as they are).
    pub kept: u32,
    /// Files that didn't copy or didn't check out (their names, inside the emulator's folder).
    pub failed: Vec<String>,
}

// ——— Where an emulator keeps things ———

/// Where an emulator's own data sits beside its program: Cemu, Vita3K and RPCS3 use a `portable` folder when it's there.
pub(crate) fn data_root(program: &Path, preset: &str) -> Option<PathBuf> {
    let base = program.parent()?.to_path_buf();
    if matches!(preset, "cemu" | "vita3k" | "rpcs3") && base.join("portable").is_dir() { return Some(base.join("portable")); }
    Some(base)
}

/// Pure: one of RetroArch's folder settings (`savefile_directory = ":\saves"`), resolved against its program folder.
/// "default", an empty value or a missing key is `default` beside the program; `:\` means the program's folder.
pub(crate) fn retroarch_dir(config: &str, key: &str, base: &Path, default: &str) -> PathBuf {
    let value = config.lines().find_map(|line| {
        let (name, value) = line.split_once('=')?;
        (name.trim() == key).then(|| value.trim().trim_matches('"').to_owned())
    }).unwrap_or_default();
    let value = value.trim();
    if value.is_empty() || value.eq_ignore_ascii_case("default") { return base.join(default); }
    if let Some(rest) = value.strip_prefix(":\\").or_else(|| value.strip_prefix(":/")) { return base.join(rest); }
    let path = PathBuf::from(value);
    if path.is_absolute() { path } else { base.join(value) }
}

fn read_text(path: &Path) -> String {
    std::fs::metadata(path).ok().filter(|meta| meta.len() <= 4 * 1024 * 1024).and_then(|_| std::fs::read_to_string(path).ok()).unwrap_or_default()
}

/// What to copy: each folder or card, where it goes in Core's copy, and what it holds.
type Pairs = Vec<(PathBuf, PathBuf, Kind)>;

const UNREAD: &str = "Core couldn't read where this copy keeps its saves, so it stays as it is";

fn gone(folder: &Path) -> String { format!("This copy keeps its saves in {}, which isn't there now, so it stays as it is", folder.display()) }

/// Core 3.3.0: where one of `emulator_folders`' folders is for the copy at `from`: where its settings say, beside it, or in
/// Documents or AppData. None: it isn't there because nothing was saved yet. Err: it can't be read or it's gone.
fn source(preset: &str, from: &Path, relative: &str) -> Result<Option<PathBuf>, String> {
    if let Some(folder) = missing(preset, from, relative) {
        // The emulator makes a folder for states itself the first time; saves that are gone are never passed over.
        if holds_saves(relative) || !folder.parent().is_some_and(Path::is_dir) { return Err(gone(&folder)); }
    }
    match place(preset, from, relative) {
        Place::Unread => return Err(UNREAD.into()),
        Place::Named(there) => return Ok(Some(there).filter(|path| path.is_dir())),
        Place::Usual(here) if here.is_dir() => return Ok(Some(here)),
        // What's in Documents and AppData is another copy's.
        Place::Usual(_) if portable(preset, from) => return Ok(None),
        Place::Usual(_) => {}
    }
    let (beside, documents) = emulator_folders(preset);
    let Some(index) = beside.iter().position(|one| *one == relative) else { return Ok(None) };
    let docs = if documents.is_empty() { None } else { super::core_folders::emulator_documents(preset, documents) };
    let roaming = std::env::var_os("APPDATA").map(PathBuf::from);
    // An emulator with two names in Documents (Mesen) lists its folders once for each.
    Ok(documents.iter().skip(index).step_by(beside.len()).filter_map(|doc| docs.as_ref().map(|base| base.join(doc))).find(|path| path.is_dir())
        .or_else(|| appdata_folders(preset).get(index).and_then(|app| roaming.as_ref().map(|base| base.join(app))).filter(|path| path.is_dir())))
}

/// The save folders to copy, or why this copy has to stay as it is (Core 3.3.0): its settings can't be read, or they name a
/// place that isn't there. Its own settings say where the saves are (emu_save_folders.rs).
fn save_pairs(preset: &str, from: &Path, to: &Path) -> Result<Pairs, String> {
    let to_root = data_root(to, preset).ok_or(UNREAD)?;
    let mut pairs = Vec::new();
    for relative in emulator_folders(preset).0 {
        let Some(source) = source(preset, from, relative)? else { continue };
        let target = place(preset, to, relative).path().ok_or("Core couldn't read where its own copy keeps saves, so nothing was switched")?;
        // Trophies and Switch players come along without counting as saves.
        let kind = if is_states(relative) { Kind::States } else if holds_saves(relative) { Kind::Saves } else { Kind::Settings };
        pairs.push((source, target, kind));
    }
    for entry in also(preset, from) {
        if let Some(folder) = entry.folder.as_ref().filter(|folder| !folder.is_dir()) {
            if !entry.states || !folder.parent().is_some_and(Path::is_dir) { return Err(gone(folder)); }
        }
        if !entry.path.exists() { continue; }
        pairs.push((entry.path, under(&to_root, &entry.into), if entry.states { Kind::States } else { Kind::Saves }));
    }
    if preset == "xemu" {
        if super::xemu_files::unread(from) { return Err(UNREAD.into()); }
        if xemu_hdd(from).is_none() && super::xemu_files::names_a_disk(from) {
            return Err("This copy's hard disk, which holds every save, isn't where its settings say, so it stays as it is".into());
        }
    } else if !super::emu_own_saves::beside_games(preset) && !pairs.iter().any(|(_, _, kind)| *kind == Kind::Saves) && used(preset, from) {
        crate::log::info(&format!("[core:move] {preset}: used before, but there are no saves where its settings keep them"));
    }
    Ok(pairs)
}

/// The Switch players of both copies (Eden), theirs first: theirs has to go in, or Core's copy shows no saves. Core's own is
/// replaced only while it has no saves; otherwise the copy stays as it is.
fn switch_players(from: &Path, to: &Path) -> Result<Option<(PathBuf, PathBuf)>, String> {
    let file = |folder: Option<PathBuf>| folder.map(|folder| folder.join("profiles.dat")).filter(|path| path.is_file());
    let (Some(theirs), Some(mine)) = (file(source("eden", from, SWITCH_PLAYERS)?), file(place("eden", to, SWITCH_PLAYERS).path())) else { return Ok(None) };
    if same_file(&theirs, &mine) { return Ok(None); }
    let saves = place("eden", to, r"user\nand\user\save").path();
    if saves.is_some_and(|folder| holds_files(&folder, 6)) {
        return Err("Core's Eden already has saves of its own with another player, so this copy stays as it is".into());
    }
    Ok(Some((theirs, mine)))
}

/// Puts their player in place of the one Core's Eden made: copied and checked beside it first, and only then is Core's set
/// aside (`profiles.dat.core-before`; the restore point has it too).
fn replace_player(theirs: &Path, mine: &Path) -> Result<(), String> {
    let (part, before) = (mine.with_file_name("profiles.dat.core-copy"), mine.with_file_name("profiles.dat.core-before"));
    let put = || {
        if std::fs::copy(theirs, &part).is_err() || !same_file(theirs, &part) || std::fs::rename(mine, &before).is_err() { return false; }
        if std::fs::rename(&part, mine).is_ok() { return true; }
        let _ = std::fs::rename(&before, mine);
        false
    };
    if put() { return Ok(()); }
    let _ = std::fs::remove_file(&part);
    Err("Couldn't bring the Switch player over, so nothing was switched".into())
}

/// Whether a folder holds any file, a few folders down.
fn holds_files(folder: &Path, depth: u32) -> bool {
    std::fs::read_dir(folder).into_iter().flatten().flatten().any(|entry| match entry.file_type() {
        Ok(kind) if kind.is_dir() => depth > 0 && holds_files(&entry.path(), depth - 1),
        Ok(kind) => kind.is_file(),
        Err(_) => false,
    })
}

/// The settings to copy: controller setups and per-game settings, never a file that names EmuDeck's own folders (RetroArch's
/// retroarch.cfg, Dolphin.ini, PCSX2.ini stay Core's, which is what keeps EmuDeck's copy untouched).
fn settings_relatives(preset: &str) -> &'static [&'static str] {
    match preset {
        "retroarch" => &["config"],
        "dolphin" => &[r"User\Config\GFX.ini", r"User\Config\GCPadNew.ini", r"User\Config\WiimoteNew.ini", r"User\Config\Hotkeys.ini", r"User\GameSettings"],
        "pcsx2" => &["gamesettings", "inputprofiles"],
        "duckstation" => &["gamesettings", "inputprofiles"],
        "ppsspp" => &[r"memstick\PSP\SYSTEM\controls.ini"],
        "cemu" => &["controllerProfiles", "gameProfiles"],
        "azahar" => &[r"user\config\qt-config.ini"],
        "eden" => &[r"user\config\custom", r"user\input"],
        _ => &[],
    }
}

/// RetroArch's choices that decide where it looks for a save inside its folders (sorted by core or by game folder, or beside
/// the game, 3.3.0); they're carried over so Core's copy finds the saves it was given.
const RETROARCH_SORT_KEYS: &[&str] = &["sort_savefiles_enable", "sort_savestates_enable", "sort_savefiles_by_content_enable", "sort_savestates_by_content_enable",
    "savefiles_in_content_dir", "savestates_in_content_dir"];

/// Pure: `config` with each of `values` set (replaced where the key is there, added at the end where it isn't).
pub(crate) fn with_settings(config: &str, values: &[(String, String)]) -> String {
    let mut lines: Vec<String> = config.lines().map(str::to_owned).collect();
    for (key, value) in values {
        let line = format!("{key} = \"{value}\"");
        match lines.iter().position(|existing| existing.split_once('=').is_some_and(|(name, _)| name.trim() == key)) {
            Some(at) => lines[at] = line,
            None => lines.push(line),
        }
    }
    let mut out = lines.join("\n");
    out.push('\n');
    out
}

pub(crate) fn config_value(config: &str, key: &str) -> Option<String> {
    config.lines().find_map(|line| {
        let (name, value) = line.split_once('=')?;
        (name.trim() == key).then(|| value.trim().trim_matches('"').to_owned())
    })
}

// ——— Copying ———

struct Tally<'a> {
    moved: &'a mut Moved, copied: Vec<(PathBuf, PathBuf)>, seen: usize,
    /// 3.3.0 (N13, his tour: RetroArch moved four times in two minutes, each keeping a restore point for good): the
    /// restore point is made just before the first file is written, so a move that finds nothing to copy makes none.
    /// None: no point to make (the tests, or one already made).
    point: Option<Box<dyn FnMut() -> Result<String, String> + 'a>>,
    /// Why the restore point couldn't be made; nothing is written after that.
    point_failed: Option<String>,
}

impl<'a> Tally<'a> {
    fn new(moved: &'a mut Moved) -> Self { Tally { moved, copied: Vec::new(), seen: 0, point: None, point_failed: None } }

    /// Before each write: the restore point, made the first time. False when it couldn't be made (nothing is written).
    fn ready(&mut self) -> bool {
        if self.point_failed.is_some() { return false; }
        if self.moved.point.is_some() { return true; }
        let Some(make) = self.point.as_mut() else { return true };
        match make() {
            Ok(id) => { self.moved.point = Some(id); true }
            Err(why) => { self.point_failed = Some(why); false }
        }
    }
}

/// Copies the files of `from` into `to` (folders too, `keep` decides which folders), never over a newer file and never
/// deleting anything. Each copied file is remembered for the check.
fn copy_newer(from: &Path, to: &Path, preset: &str, inside: &Path, tally: &mut Tally, kind: Kind) {
    // Core 3.3.0: a folder that can't be read is a failure, never an empty one.
    let Ok(entries) = std::fs::read_dir(from) else { tally.moved.failed.push(inside.join(from.file_name().unwrap_or_default()).display().to_string()); return };
    // Core 3.3.0: his rule, nothing is ever saved to OneDrive.
    if super::core_folders::is_onedrive(to) { tally.moved.failed.push(to.display().to_string()); return; }
    if std::fs::create_dir_all(to).is_err() { tally.moved.failed.push(to.display().to_string()); return; }
    for entry in entries.flatten() {
        tally.seen += 1;
        if tally.seen > 200_000 { // Core 3.3.0: more than Core copies is said, never left out quietly
            let line = "more files than Core copies at once";
            if !tally.moved.failed.iter().any(|name| name == line) { tally.moved.failed.push(line.into()); }
            return;
        }
        let Ok(file_type) = entry.file_type() else { continue };
        let target = to.join(entry.file_name());
        let relative = inside.join(entry.file_name());
        if file_type.is_symlink() {
            // Core 3.3.0: never followed, and said, unless it leads nowhere or to something a copy leaves out.
            if std::fs::metadata(entry.path()).is_ok_and(|meta| !meta.is_dir() || keeps(preset, &relative)) { tally.moved.failed.push(relative.display().to_string()); }
            continue;
        }
        if file_type.is_dir() {
            if keeps(preset, &relative) { copy_newer(&entry.path(), &target, preset, &relative, tally, kind); }
            continue;
        }
        copy_file(&entry.path(), &target, &relative, tally, kind);
    }
}

/// One file of it, by the same rules.
fn copy_file(from: &Path, target: &Path, relative: &Path, tally: &mut Tally, kind: Kind) {
    let source_time = std::fs::metadata(from).and_then(|meta| meta.modified()).ok();
    if let Ok(existing) = std::fs::metadata(target) {
        let newer_there = existing.modified().ok().zip(source_time).is_some_and(|(there, here)| there >= here);
        if newer_there { tally.moved.kept += 1; return; }
    }
    if !tally.ready() { tally.moved.failed.push(relative.display().to_string()); return; }
    let part = target.with_file_name(format!("{}.core-copy", target.file_name().unwrap_or_default().to_string_lossy()));
    match std::fs::copy(from, &part).and_then(|_| std::fs::rename(&part, target)) {
        Ok(()) => {
            match kind { Kind::Saves => tally.moved.saves += 1, Kind::States => tally.moved.states += 1, Kind::Settings => tally.moved.settings += 1 }
            tally.copied.push((from.to_path_buf(), target.to_path_buf()));
        }
        Err(_) => {
            let _ = std::fs::remove_file(&part);
            tally.moved.failed.push(relative.display().to_string());
        }
    }
}

/// Core 3.3.0: the saves (or states) of mGBA and melonDS from the one folder their settings name: only those files, by the same
/// rules, into the folder Core's copy reads (emu_own_saves.rs `bring`).
fn copy_own(one: &super::emu_own_saves::Bring, tally: &mut Tally) {
    let failed = |tally: &mut Tally, path: &Path| tally.moved.failed.push(path.display().to_string());
    if super::core_folders::is_onedrive(&one.into) || std::fs::create_dir_all(&one.into).is_err() { return failed(tally, &one.into); }
    let Ok(entries) = std::fs::read_dir(&one.from) else { return failed(tally, &one.from) };
    let kind = if one.what == "states" { Kind::States } else { Kind::Saves };
    for entry in entries.flatten() {
        let name = entry.file_name();
        if !name.to_str().is_some_and(|name| super::emu_own_saves::is_a(name, one.what)) { continue; }
        let Ok(file_type) = entry.file_type() else { continue };
        if file_type.is_symlink() { if entry.path().exists() { failed(tally, Path::new(&name)); } continue; }
        if file_type.is_file() { copy_file(&entry.path(), &one.into.join(&name), Path::new(&name), tally, kind); }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind { Saves, States, Settings }

/// A file's SHA-256, for files up to 512 MB (bigger ones are checked by size alone).
fn digest(path: &Path) -> Option<[u8; 32]> {
    let size = std::fs::metadata(path).ok()?.len();
    if size > 512 * 1024 * 1024 { return None; }
    let mut file = std::fs::File::open(path).ok()?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 256 * 1024];
    loop {
        let read = file.read(&mut buffer).ok()?;
        if read == 0 { break; }
        hasher.update(&buffer[..read]);
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&hasher.finalize());
    Some(out)
}

/// Pure enough: the same size, and the same SHA-256 where both could be read.
fn same_file(a: &Path, b: &Path) -> bool {
    let (Ok(left), Ok(right)) = (std::fs::metadata(a), std::fs::metadata(b)) else { return false };
    if left.len() != right.len() { return false; }
    match (digest(a), digest(b)) { (Some(x), Some(y)) => x == y, _ => true }
}

fn running(names: &[String]) -> Option<String> {
    let mut system = sysinfo::System::new();
    system.refresh_processes_specifics(sysinfo::ProcessesToUpdate::All, true, sysinfo::ProcessRefreshKind::nothing());
    names.iter().find(|name| system.processes().values().any(|process| process.name().eq_ignore_ascii_case(name.as_str()))).cloned()
}

/// Copies one emulator's saves, save states and settings from `from` (EmuDeck's copy, or any Core doesn't own) into Core's
/// own copy `into`, after a restore point. `games`: the folders its games are in, for mGBA and melonDS. Blocking: call it off
/// the main thread.
pub fn copy_into_core(version: &str, backup_folder: &str, preset: &str, from: &str, into: &str, games: &[String]) -> Result<Moved, String> {
    if !PRESETS.contains(&preset) { return Err("Core has no checked copy of that emulator".into()); }
    let (from_path, into_path) = (PathBuf::from(from), PathBuf::from(into));
    if !from_path.is_absolute() || !from_path.is_file() { return Err("The emulator to copy from isn't on this PC".into()); }
    if !crate::emulators::core_romm::cores_own_copy(preset, into) { return Err("That isn't Core's own copy of the emulator".into()); }
    if crate::emulators::core_romm::cores_own_copy(preset, from) { return Err("That one is already Core's own copy".into()); }
    // Core 3.3.0 (S1): a DS save still in melonDS comes back first, so the move copies the newest.
    if matches!(preset, "retroarch" | "melonds") {
        super::two_screen_saves::settle_all();
        if super::two_screen_saves::still_out() {
            crate::log::info(&format!("[core:move] {preset}: not started, melonDS still has the save of a two-screen DS game"));
            return Err("Close melonDS first, so the newest save is the one that's copied".into());
        }
    }
    // Core 3.3.0: where every save is, before anything is made or copied; one Core can't find stops it here. mGBA's and
    // melonDS's stay beside the games, which don't move, or are in one folder their settings name (EmuDeck's).
    let looked = save_pairs(preset, &from_path, &into_path)
        .and_then(|pairs| if preset == "eden" { switch_players(&from_path, &into_path).map(|both| (pairs, both)) } else { Ok((pairs, None)) })
        .and_then(|(pairs, players)| super::emu_own_saves::bring(preset, &from_path, &into_path, games).map(|own| (pairs, players, own)));
    let (pairs, players, own) = match looked {
        Ok(found) => found,
        Err(why) => { crate::log::warn(&format!("[core:move] {preset}: not moved: {why}")); return Err(why); }
    };
    let names: Vec<String> = [&from_path, &into_path].iter().filter_map(|path| path.file_name()).map(|name| name.to_string_lossy().into_owned()).collect();
    if let Some(open) = running(&names) {
        crate::log::info(&format!("[core:move] {preset}: not started, {open} is open"));
        return Err(format!("Close {open} first, so its saves aren't in use"));
    }
    let mut moved = Moved::default();
    let mut tally = Tally::new(&mut moved);
    // 3.3.0 (N13): made just before the first write (Tally::ready), so a move with nothing to copy keeps no point.
    let (from_place, into_place) = (EmulatorPlace { preset: preset.into(), executable: from.into(), folders: Vec::new() },
        EmulatorPlace { preset: preset.into(), executable: into.into(), folders: Vec::new() });
    tally.point = Some(Box::new(move || super::backup::keep_before_move(version, backup_folder, &from_place, &into_place).map(|point| point.id)));
    // Core's Eden made its own player without a save: theirs goes in its place.
    if let Some((theirs, mine)) = players {
        if !tally.ready() { return Err(tally.point_failed.take().unwrap_or_default()); }
        replace_player(&theirs, &mine)?;
        tally.moved.settings += 1;
        tally.copied.push((theirs, mine));
    }
    for one in &own { copy_own(one, &mut tally); }
    // Core's copy is told of its folder only once every save is in it.
    if tally.moved.failed.is_empty() && own.iter().any(|one| one.tell) && tally.ready() {
        match super::emu_own_saves::tell(preset, &into_path, &own) {
            Ok(()) => tally.moved.settings += 1,
            Err(file) => tally.moved.failed.push(file),
        }
    }
    // Core 3.4.0 (his 26 Dec "Yes", Wii on Core's own Dolphin): where the Wii's saves go, checked after copying.
    let wii_titles: Option<(PathBuf, PathBuf)> = (preset == "dolphin").then(|| pairs.iter()
        .find(|(_, target, _)| target.ends_with(Path::new("Wii").join("title"))).map(|(source, target, _)| (source.clone(), target.clone()))).flatten();
    for (source, target, kind) in pairs {
        if source.is_dir() { copy_newer(&source, &target, preset, Path::new(""), &mut tally, kind); continue; }
        // A single card (Dolphin, DuckStation).
        if target.parent().is_some_and(|parent| std::fs::create_dir_all(parent).is_ok()) {
            copy_file(&source, &target, Path::new(source.file_name().unwrap_or_default()), &mut tally, kind);
        } else { tally.moved.failed.push(target.display().to_string()); }
    }
    if let (Some(from_root), Some(to_root)) = (data_root(&from_path, preset), data_root(&into_path, preset)) {
        for relative in settings_relatives(preset) {
            // Core 3.3.0: Azahar's settings that keep the storage elsewhere name EmuDeck's folder; its saves are copied, not they.
            if preset == "azahar" && super::emu_save_folders::custom_storage(&read_text(&from_root.join(relative))) { continue; }
            let (source, target) = (from_root.join(relative), to_root.join(relative));
            if source.is_dir() { copy_newer(&source, &target, preset, Path::new(""), &mut tally, Kind::Settings); }
            else if source.is_file() && !target.exists() {
                if !tally.ready() { tally.moved.failed.push(relative.to_string()); continue; }
                if let Some(parent) = target.parent() { let _ = std::fs::create_dir_all(parent); }
                match std::fs::copy(&source, &target) {
                    Ok(_) => { tally.moved.settings += 1; tally.copied.push((source, target)); }
                    Err(_) => tally.moved.failed.push(relative.to_string()),
                }
            }
        }
        extras(preset, &from_path, &from_root, &to_root, &mut tally);
    }
    // The check: every file copied is the same in its new place.
    let copied = std::mem::take(&mut tally.copied);
    for (source, target) in &copied {
        if same_file(source, target) { tally.moved.checked += 1; }
        else { tally.moved.failed.push(target.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default()); }
    }
    // Each Wii save that came over has to open in Core's copy (its banner reads as a Wii save) before the console is switched.
    if let Some((source, target)) = &wii_titles {
        let (opened, failed) = wii_saves_open(source, target);
        if opened + failed.len() > 0 {
            crate::log::info(&format!("[core:move] dolphin: {opened} Wii saves open in Core's copy, {} don't", failed.len()));
        }
        tally.moved.failed.extend(failed.into_iter().map(|title| format!("Wii save {title}")));
    }
    let point_failed = tally.point_failed.take();
    drop(tally);
    if let Some(why) = point_failed {
        crate::log::warn(&format!("[core:move] {preset}: not moved: the restore point couldn't be made ({why})"));
        return Err(why);
    }
    crate::log::info(&format!("[core:move] {preset}: point {}, {} saves, {} states, {} settings copied, {} checked, {} newer in Core's copy kept, {} failed; from {} (left as it is) into {}",
        moved.point.as_deref().unwrap_or("none (nothing to copy)"), moved.saves, moved.states, moved.settings, moved.checked, moved.kept, moved.failed.len(),
        from_path.parent().map(|dir| dir.display().to_string()).unwrap_or_default(),
        into_path.parent().map(|dir| dir.display().to_string()).unwrap_or_default()));
    Ok(moved)
}

/// Pure on the disk: each Wii save in `source` (NAND `title\<kind>\<id>\data\banner.bin`) checked in `target`: there, the same
/// bytes, and starting as a Wii save's banner does ("WIBN"). Answers how many open and the ids of those that don't.
fn wii_saves_open(source: &Path, target: &Path) -> (usize, Vec<String>) {
    let mut opened = 0;
    let mut failed = Vec::new();
    for kind in std::fs::read_dir(source).into_iter().flatten().flatten().filter(|entry| entry.path().is_dir()) {
        for title in std::fs::read_dir(kind.path()).into_iter().flatten().flatten() {
            let banner = title.path().join("data").join("banner.bin");
            if !banner.is_file() { continue; }
            let relative = Path::new(&kind.file_name()).join(title.file_name()).join("data").join("banner.bin");
            let copy = target.join(&relative);
            let reads = std::fs::read(&copy).is_ok_and(|bytes| bytes.starts_with(b"WIBN"));
            if reads && same_file(&banner, &copy) { opened += 1; }
            else { failed.push(format!("{}/{}", kind.file_name().to_string_lossy(), title.file_name().to_string_lossy())); }
        }
    }
    (opened, failed)
}

/// What a few emulators need beyond folders: which cards are in use, RetroArch's sort choices, the original Xbox's files, and
/// Xenia kept portable (its data beside the program, never in Documents or OneDrive).
fn extras(preset: &str, from: &Path, from_root: &Path, to_root: &Path, tally: &mut Tally) {
    match preset {
        // Core 3.3.0: which card is in which slot, so Core's copy reads the cards it was given and not empty ones.
        "pcsx2" | "duckstation" | "dolphin" | "flycast" => {
            let into = to_root.join(from.file_name().unwrap_or_default());
            let read = super::emu_save_folders::deciding_file;
            let (theirs, mine) = (read(preset, from), read(preset, &into));
            let (Some(Ok((_, theirs))), Some(Ok((file, mine)))) = (theirs, mine) else { return };
            let name = || file.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
            // Core's PCSX2 and DuckStation have settings from the day they're installed; ones holding only cards would be reset.
            if mine.is_empty() && matches!(preset, "pcsx2" | "duckstation") { tally.moved.failed.push(name()); return; }
            match super::emu_save_folders::carried(preset, &theirs, &mine) {
                Ok(None) => {}
                Ok(Some(next)) => {
                    if !tally.ready() { tally.moved.failed.push(name()); return; }
                    let part = file.with_extension("ini.core-copy");
                    let written = file.parent().map(std::fs::create_dir_all).is_some_and(|made| made.is_ok())
                        && std::fs::write(&part, next).and_then(|()| std::fs::rename(&part, &file)).is_ok();
                    if written { tally.moved.settings += 1; } else { let _ = std::fs::remove_file(&part); tally.moved.failed.push(name()); }
                }
                Err(()) => tally.moved.failed.push(name()),
            }
        }
        "retroarch" => {
            let source = read_text(&from_root.join("retroarch.cfg"));
            let values: Vec<(String, String)> = RETROARCH_SORT_KEYS.iter()
                .filter_map(|key| config_value(&source, key).map(|value| (key.to_string(), value))).collect();
            if values.is_empty() { return; }
            let target = to_root.join("retroarch.cfg");
            let current = read_text(&target);
            // A settings file there that couldn't be read is never replaced by one holding only these lines.
            if current.is_empty() && std::fs::metadata(&target).is_ok_and(|meta| meta.len() > 0) {
                tally.moved.failed.push("retroarch.cfg".into());
                return;
            }
            let next = with_settings(&current, &values);
            // 3.3.0 (N13): already so (a second move), nothing is written or counted; 3.2.0 rewrote it every time.
            if next == current { return; }
            if !tally.ready() { tally.moved.failed.push("retroarch.cfg".into()); return; }
            let part = to_root.join("retroarch.cfg.core-copy");
            if std::fs::write(&part, next).and_then(|()| std::fs::rename(&part, &target)).is_ok() { tally.moved.settings += 1; }
            else { let _ = std::fs::remove_file(&part); tally.moved.failed.push("retroarch.cfg".into()); }
        }
        "xemu" => {
            // Every original Xbox save is inside the hard disk image. Core's xemu gets a copy of it and, 3.3.0, of the boot
            // ROM, the BIOS and the EEPROM beside it, each named in its settings: without them it can't start.
            let config = to_root.join("xemu.toml");
            let text = read_text(&config);
            // A settings file that doesn't read as TOML is never written over with one holding only these names.
            let Ok(mut document) = text.parse::<toml_edit::DocumentMut>() else { tally.moved.failed.push("xemu.toml".into()); return };
            if text.is_empty() && std::fs::metadata(&config).is_ok_and(|meta| meta.len() > 0) { tally.moved.failed.push("xemu.toml".into()); return; }
            let wanted = super::xemu_files::wanted(from, to_root, &document);
            if !wanted.iter().any(|(key, _)| *key == "hdd_path") && xemu_hdd(from).is_some() { tally.moved.kept += 1; }
            let mut changed = false;
            for (key, file) in wanted {
                let Some(name) = file.file_name().map(|name| name.to_string_lossy().into_owned()) else { continue };
                // Core's copy may have a file by that name already (its own EEPROM): that one stays, and the other gets a name beside it.
                let same = |name: &str| digest(&file).is_some_and(|sum| digest(&to_root.join(name)) == Some(sum));
                let name = if same(&name) { name } else { super::xemu_files::free_name(&name, |name| to_root.join(name).exists()) };
                let target = to_root.join(&name);
                if !target.exists() {
                    if !tally.ready() { tally.moved.failed.push(name); continue; }
                    if std::fs::copy(&file, &target).is_err() {
                        let _ = std::fs::remove_file(&target);
                        tally.moved.failed.push(name);
                        continue;
                    }
                    if key == "hdd_path" { tally.moved.saves += 1; } else { tally.moved.settings += 1; }
                    tally.copied.push((file, target));
                }
                // 3.3.0 (N13): only a name that differs is a change (3.2.0 wrote the file on every move).
                let known = document.get("sys").and_then(|sys| sys.get("files")).and_then(|files| files.get(key)).and_then(|item| item.as_str());
                if known != Some(name.as_str()) {
                    document["sys"]["files"][key] = toml_edit::value(name);
                    changed = true;
                }
            }
            if !changed || !tally.ready() { return; }
            let part = to_root.join("xemu.toml.core-copy");
            if std::fs::write(&part, document.to_string()).and_then(|()| std::fs::rename(&part, &config)).is_err() {
                let _ = std::fs::remove_file(&part);
                tally.moved.failed.push("xemu.toml".into());
            }
        }
        "xenia" => {
            if to_root.join("portable.txt").is_file() || !tally.ready() { return; }
            // Not portable yet: what Core's copy kept in Documents comes beside it first (copied), then it's made portable.
            let failed_before = tally.moved.failed.len();
            if let Some(documents) = super::core_folders::in_emulator_documents("xenia", r"Xenia\content") {
                if documents.is_dir() { copy_newer(&documents, &to_root.join("content"), "xenia", Path::new(""), tally, Kind::Saves); }
            }
            // Core 3.4.0 (code check note): portable only once every save came across, or Xenia stops seeing the rest.
            if tally.moved.failed.len() > failed_before { return; }
            if std::fs::write(to_root.join("portable.txt"), "").is_err() { tally.moved.failed.push("portable.txt".into()); }
        }
        _ => {}
    }
}

// ——— Commands ———

fn backup_folder(app: &tauri::AppHandle) -> String {
    use tauri::Manager;
    let state = app.state::<crate::store::AppState>();
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    user.settings.aster.as_ref().and_then(|aster| aster.get("eternal")).and_then(|eternal| eternal.get("backupFolder"))
        .and_then(serde_json::Value::as_str).unwrap_or_default().to_owned()
}

/// Core's own copy of each emulator it can install (where it is, whether it's there, RetroArch's cores).
#[tauri::command]
pub async fn emu_core_copies() -> Vec<CoreCopy> {
    tauri::async_runtime::spawn_blocking(copies).await.unwrap_or_default()
}

/// Copies one emulator's saves and settings into Core's own copy, after a restore point (board Tour31Cores).
#[tauri::command]
pub async fn emu_move_copy(app: tauri::AppHandle, preset: String, from: String, into: String) -> Result<Moved, String> {
    let version = app.package_info().version.to_string();
    let folder = backup_folder(&app);
    let games: Vec<String> = {
        use tauri::Manager;
        let state = app.state::<crate::store::AppState>();
        let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
        crate::emulators::core_saves::places(&user.settings).into_iter().filter(|place| place.preset == preset).flat_map(|place| place.folders).collect()
    };
    tauri::async_runtime::spawn_blocking(move || copy_into_core(&version, &folder, &preset, &from, &into, &games)).await
        .map_err(|_| "The copy stopped".to_owned())?
}

/// What the original Xbox move did.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct XboxMoved {
    /// The restore point of xemu's hard disk image, made first.
    pub point: Option<String>,
    /// The games that play with the other emulator now.
    pub games: usize,
    /// xemu has saves, which only xbased's own Memory menu can bring over.
    pub saves_in_xemu: bool,
}

/// Core 3.3.0: whether the original Xbox here can move to xbased, or go back to xemu, and for how many games.
#[tauri::command]
pub async fn emu_xbox_state(app: tauri::AppHandle) -> crate::emulators::core_xbox::XboxState {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let state = app.state::<crate::store::AppState>();
        let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
        crate::emulators::core_xbox::state(&user)
    }).await.unwrap_or_default()
}

/// The two Xbox emulators, closed: an open one holds its saves and writes its settings when it quits.
fn xbox_closed() -> Result<(), String> {
    match running(&["xemu.exe".to_owned(), "xbased.exe".to_owned()]) {
        Some(open) => Err(format!("Close {open} first, so its saves aren't in use")),
        None => Ok(()),
    }
}

/// Core 3.3.0: the original Xbox from xemu to xbased, only when he asks (Aster does it at start by itself; off in Core,
/// aster_guards.rs `XBOX_MOVES_BY_ITSELF`). A restore point of xemu's hard disk image (every save) first, and a note of how
/// xemu was set up, then Aster's own move: xbased installed, the console's settings file copied, the games started in
/// xbased. xemu stays as it is, and its saves come over only from xbased's own Memory menu, which Aster's note then says.
#[tauri::command]
pub async fn emu_xbox_to_xbased(app: tauri::AppHandle) -> Result<XboxMoved, String> {
    use tauri::Manager;
    let version = app.package_info().version.to_string();
    let folder = backup_folder(&app);
    let (settings, before) = {
        let state = app.state::<crate::store::AppState>();
        let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
        (user.settings.clone(), crate::emulators::core_xbox::state(&user))
    };
    let mut places: Vec<EmulatorPlace> = crate::emulators::core_saves::places(&settings).into_iter().filter(|place| place.preset == "xemu").collect();
    places.dedup_by(|a, b| a.executable.eq_ignore_ascii_case(&b.executable));
    if places.is_empty() { return Err("No Xbox setup here plays with xemu".into()); }
    let into = EmulatorPlace { preset: "xbased".into(), folders: Vec::new(),
        executable: crate::emulator_portable::directory().join("xbased").join("xbased.exe").to_string_lossy().into_owned() };
    let (point, saves_in_xemu) = tauri::async_runtime::spawn_blocking(move || -> Result<(Option<String>, bool), String> {
        xbox_closed()?;
        let (mut first, mut saves) = (None, false);
        for from in &places {
            let has_saves = xemu_hdd(Path::new(&from.executable)).is_some();
            let point = super::backup::keep_before_move(&version, &folder, from, &into)?;
            // Nothing moves before every save has its copy.
            if has_saves && point.emulators.is_empty() { return Err("xemu's hard disk couldn't be copied first, so nothing moved".into()); }
            saves |= has_saves;
            first.get_or_insert(point.id);
        }
        crate::emulators::core_xbox::remember(&settings, first.clone())?;
        Ok((first, saves))
    }).await.map_err(|_| "Couldn't make the restore point".to_owned())??;
    crate::log::info("[core:move] original Xbox: moving from xemu to xbased at his press");
    if let Err(error) = crate::emulators::xbased_setup::move_when_asked(&app).await {
        crate::log::warn(&format!("[core:move] original Xbox: not moved, the games still play with xemu ({error})"));
        return Err(format!("The games still play with xemu: {error}"));
    }
    Ok(XboxMoved { point, games: before.games, saves_in_xemu })
}

/// Core 3.3.0: the way back, at his press: the games play with xemu as before the move. What was saved in xbased stays
/// there, and xemu's own saves were never touched.
#[tauri::command]
pub async fn emu_xbox_back(app: tauri::AppHandle) -> Result<XboxMoved, String> {
    use tauri::Emitter;
    let handle = app.clone();
    let games = tauri::async_runtime::spawn_blocking(move || {
        xbox_closed()?;
        crate::emulators::core_xbox::go_back(&handle)
    }).await.map_err(|_| "The change stopped".to_owned())??;
    // Aster's note about bringing the saves over is about xbased: it has nothing to say now.
    crate::emulators::xbased_setup::xbox_saves_note_read().await;
    let _ = app.emit_to("main", "aster:xbox-moved-to-xbased", serde_json::json!({ "back": true }));
    Ok(XboxMoved { point: None, games, saves_in_xemu: false })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("core-move-{name}-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn retroarch_folders_resolve_like_retroarch() {
        let base = Path::new(r"C:\Emu\RetroArch");
        assert_eq!(retroarch_dir("", "savefile_directory", base, "saves"), base.join("saves"));
        assert_eq!(retroarch_dir("savefile_directory = \"default\"\n", "savefile_directory", base, "saves"), base.join("saves"));
        assert_eq!(retroarch_dir("savefile_directory = \":\\saves\\sub\"\n", "savefile_directory", base, "saves"), base.join(r"saves\sub"));
        assert_eq!(retroarch_dir("savestate_directory = \"states2\"\n", "savestate_directory", base, "states"), base.join("states2"));
        assert_eq!(retroarch_dir("savefile_directory_x = \"nope\"\n", "savefile_directory", base, "saves"), base.join("saves"));
    }

    #[test]
    fn settings_are_set_or_added_and_nothing_else_changes() {
        let config = "video_crop_overscan = \"false\"\nsort_savefiles_enable = \"false\"\n";
        let next = with_settings(config, &[("sort_savefiles_enable".into(), "true".into()), ("sort_savestates_enable".into(), "true".into())]);
        assert_eq!(next, "video_crop_overscan = \"false\"\nsort_savefiles_enable = \"true\"\nsort_savestates_enable = \"true\"\n");
    }

    #[test]
    fn the_restore_point_is_made_once_and_only_when_something_is_copied() {
        // 3.3.0 (N13): a second move with nothing new makes no restore point; a first one makes exactly one.
        let root = scratch("point");
        let (from, to) = (root.join("from"), root.join("to"));
        std::fs::create_dir_all(&from).unwrap();
        std::fs::create_dir_all(&to).unwrap();
        std::fs::write(from.join("a.srm"), b"a").unwrap();
        std::fs::write(from.join("b.srm"), b"b").unwrap();
        let made = std::cell::Cell::new(0);
        let mut moved = Moved::default();
        {
            let mut tally = Tally::new(&mut moved);
            tally.point = Some(Box::new(|| { made.set(made.get() + 1); Ok("Core-RP-1".into()) }));
            copy_newer(&from, &to, "retroarch", Path::new(""), &mut tally, Kind::Saves);
        }
        assert_eq!((made.get(), moved.saves, moved.point.as_deref()), (1, 2, Some("Core-RP-1")));
        let mut again = Moved::default();
        {
            let mut tally = Tally::new(&mut again);
            tally.point = Some(Box::new(|| { made.set(made.get() + 1); Ok("Core-RP-2".into()) }));
            copy_newer(&from, &to, "retroarch", Path::new(""), &mut tally, Kind::Saves);
        }
        assert_eq!((made.get(), again.saves, again.kept, again.point), (1, 0, 2, None));
        // A point that can't be made writes nothing.
        std::fs::write(from.join("c.srm"), b"c").unwrap();
        let mut refused = Moved::default();
        let failed = {
            let mut tally = Tally::new(&mut refused);
            tally.point = Some(Box::new(|| Err("no room".into())));
            copy_newer(&from, &to, "retroarch", Path::new(""), &mut tally, Kind::Saves);
            tally.point_failed.take()
        };
        assert_eq!(failed.as_deref(), Some("no room"));
        assert!(!to.join("c.srm").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn copying_never_overwrites_a_newer_file_and_never_deletes() {
        let root = scratch("copy");
        let (from, to) = (root.join("from"), root.join("to"));
        std::fs::create_dir_all(from.join("sub")).unwrap();
        std::fs::create_dir_all(&to).unwrap();
        std::fs::write(from.join("a.srm"), b"old").unwrap();
        std::fs::write(from.join("sub").join("b.srm"), b"bee").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1100));
        std::fs::write(to.join("a.srm"), b"newer in Core's copy").unwrap();
        let mut moved = Moved::default();
        let mut tally = Tally::new(&mut moved);
        copy_newer(&from, &to, "retroarch", Path::new(""), &mut tally, Kind::Saves);
        let copied = tally.copied.clone();
        drop(tally);
        assert_eq!(copied.len(), 1);
        assert!(copied.iter().all(|(a, b)| same_file(a, b)));
        assert_eq!(moved.saves, 1);
        assert_eq!(moved.kept, 1);
        assert_eq!(std::fs::read(to.join("a.srm")).unwrap(), b"newer in Core's copy");
        assert_eq!(std::fs::read(to.join("sub").join("b.srm")).unwrap(), b"bee");
        assert!(from.join("a.srm").is_file() && from.join("sub").join("b.srm").is_file(), "the source is left as it is");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_copy_whose_saves_are_gone_is_never_switched_and_one_without_any_is() {
        let root = scratch("pairs");
        let (theirs, core) = (root.join("emudeck").join("pcsx2-qt.exe"), root.join("core").join("pcsx2-qt.exe"));
        for program in [&theirs, &core] {
            std::fs::create_dir_all(program.with_file_name("inis")).unwrap();
            std::fs::write(program.with_file_name("portable.ini"), "").unwrap();
        }
        // Never used: nothing to bring, and nothing stops it.
        assert_eq!(save_pairs("pcsx2", &theirs, &core).unwrap(), Vec::new());
        let ini = theirs.with_file_name("inis").join("PCSX2.ini");
        // Used, with nothing saved yet: it moves, with 0 saves.
        std::fs::write(&ini, "[UI]\nSettingsVersion = 1\n").unwrap();
        assert_eq!(save_pairs("pcsx2", &theirs, &core).unwrap(), Vec::new());
        // Settings that can't be read (one of them there twice) say nothing about the saves.
        std::fs::write(&ini, "[Folders]\nMemoryCards = a\nMemoryCards = b\n").unwrap();
        assert!(save_pairs("pcsx2", &theirs, &core).unwrap_err().contains("couldn't read"));
        // Its settings name a folder on a drive that isn't there.
        let gone = root.join("gone").join("saves").join("cards");
        std::fs::write(&ini, format!("[Folders]\nMemoryCards = {}\n", gone.display())).unwrap();
        assert!(save_pairs("pcsx2", &theirs, &core).unwrap_err().contains("isn't there now"));
        // The folder itself counts, not the one it's in.
        std::fs::create_dir_all(gone.parent().unwrap()).unwrap();
        assert!(save_pairs("pcsx2", &theirs, &core).unwrap_err().contains("isn't there now"));
        // A folder for states that isn't made yet stops nothing; its cards go into Core's own folder.
        std::fs::create_dir_all(&gone).unwrap();
        std::fs::write(&ini, format!("[Folders]\nMemoryCards = {}\nSavestates = {}\n", gone.display(), gone.with_file_name("states").display())).unwrap();
        assert_eq!(save_pairs("pcsx2", &theirs, &core).unwrap(), [(gone, core.with_file_name("memcards"), Kind::Saves)]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn eden_goes_only_with_its_player() {
        let root = scratch("eden");
        let (theirs, core) = (root.join("emudeck").join("eden.exe"), root.join("core").join("eden.exe"));
        let write = |program: &Path, relative: &str, text: &str| {
            let path = under(program.parent().unwrap(), relative);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        };
        let player = r"user\nand\system\save\8000000000000010\su\avators\profiles.dat";
        write(&theirs, player, "his");
        write(&core, r"user\config\qt-config.ini", "");
        assert_eq!(switch_players(&theirs, &core), Ok(None), "Core's Eden has no player yet: his is copied");
        write(&core, player, "made by Core");
        let (his, mine) = (under(theirs.parent().unwrap(), player), under(core.parent().unwrap(), player));
        assert_eq!(switch_players(&theirs, &core), Ok(Some((his.clone(), mine.clone()))));
        // Core's own stays where it is until his is copied and checked.
        assert!(replace_player(&his.with_file_name("none.dat"), &mine).is_err());
        assert_eq!(std::fs::read(&mine).unwrap(), b"made by Core");
        replace_player(&his, &mine).unwrap();
        assert_eq!(std::fs::read(&mine).unwrap(), b"his");
        assert_eq!(std::fs::read(mine.with_file_name("profiles.dat.core-before")).unwrap(), b"made by Core");
        assert!(!mine.with_file_name("profiles.dat.core-copy").exists());
        write(&core, player, "made by Core");
        write(&core, r"user\nand\user\save\0000000000000000\ABC\0100\save.bin", "played in Core's");
        assert!(switch_players(&theirs, &core).is_err());
        write(&core, player, "his");
        assert_eq!(switch_players(&theirs, &core), Ok(None));
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A folder that is a link to another, as EmuDeck makes them.
    fn link(at: &Path, to: &Path) -> Option<()> {
        std::fs::create_dir_all(at.parent()?).ok()?;
        #[cfg(windows)]
        let made = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(at).arg(to).stdout(std::process::Stdio::null()).status().is_ok_and(|done| done.success());
        #[cfg(not(windows))]
        let made = std::os::unix::fs::symlink(to, at).is_ok();
        made.then_some(())
    }

    #[test]
    fn emudecks_linked_eden_brings_its_saves_and_its_player() {
        let root = scratch("eden-links");
        let (theirs, core) = (root.join("emudeck").join("eden.exe"), root.join("core").join("eden.exe"));
        let (saves, players) = (root.join("Emulation").join("saves"), root.join("Emulation").join("profiles"));
        for folder in [&saves, &players] { std::fs::create_dir_all(folder).unwrap(); }
        std::fs::write(saves.join("save.bin"), "save").unwrap();
        std::fs::write(players.join("profiles.dat"), "his").unwrap();
        let there = theirs.parent().unwrap();
        std::fs::create_dir_all(core.with_file_name("user")).unwrap();
        link(&under(there, r"user\nand\user\save"), &saves).unwrap();
        link(&under(there, SWITCH_PLAYERS), &players).unwrap();
        let mut moved = Moved::default();
        let mut tally = Tally::new(&mut moved);
        for (source, target, kind) in save_pairs("eden", &theirs, &core).unwrap() { copy_newer(&source, &target, "eden", Path::new(""), &mut tally, kind); }
        drop(tally);
        assert_eq!((moved.saves, moved.settings, moved.failed.len()), (1, 1, 0));
        assert_eq!(std::fs::read(under(core.parent().unwrap(), SWITCH_PLAYERS).join("profiles.dat")).unwrap(), b"his");
        // The drive those links lead to is away: never "0 saves".
        std::fs::rename(root.join("Emulation"), root.join("away")).unwrap();
        assert!(save_pairs("eden", &theirs, &core).unwrap_err().contains("isn't there now"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_link_inside_a_copied_folder_counts_as_failed() {
        let root = scratch("links");
        let (from, elsewhere) = (root.join("from"), root.join("elsewhere"));
        for folder in [&from, &elsewhere] { std::fs::create_dir_all(folder).unwrap(); }
        std::fs::write(from.join("a.srm"), "a").unwrap();
        link(&from.join("more"), &elsewhere).unwrap();
        let copy = |to: &str| {
            let mut moved = Moved::default();
            let mut tally = Tally::new(&mut moved);
            copy_newer(&from, &root.join(to), "retroarch", Path::new(""), &mut tally, Kind::Saves);
            drop(tally);
            (moved.saves, moved.failed)
        };
        assert_eq!(copy("one"), (1, vec!["more".to_owned()]));
        std::fs::remove_dir(&elsewhere).unwrap();
        assert_eq!(copy("two"), (1, Vec::new()), "a link that leads nowhere holds nothing");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn emudecks_mgba_saves_go_where_cores_copy_reads_them() {
        let root = scratch("mgba");
        let (theirs, core) = (root.join("emudeck").join("mGBA.exe"), root.join("core").join("mGBA.exe"));
        let saves = root.join("Emulation").join("saves");
        for program in [&theirs, &core] {
            std::fs::create_dir_all(program.parent().unwrap()).unwrap();
            std::fs::write(program.with_file_name("portable.ini"), "").unwrap();
        }
        std::fs::create_dir_all(&saves).unwrap();
        for name in ["Zelda.sav", "Zelda.ss1", "notes.txt"] { std::fs::write(saves.join(name), name).unwrap(); }
        std::fs::write(theirs.with_file_name("config.ini"), format!("[ports.qt]\nsavegamePath={}\n", saves.display())).unwrap();
        let own = super::super::emu_own_saves::bring("mgba", &theirs, &core, &[]).unwrap();
        let mut moved = Moved::default();
        let mut tally = Tally::new(&mut moved);
        for one in &own { copy_own(one, &mut tally); }
        super::super::emu_own_saves::tell("mgba", &core, &own).unwrap();
        drop(tally);
        assert_eq!((moved.saves, moved.states, moved.failed.len()), (1, 0, 0));
        // The folder Core's copy now reads is the one the save is in.
        let folder = super::super::emu_own_saves::save_folder("mgba", &core).unwrap();
        assert_eq!(std::fs::read(folder.join("Zelda.sav")).unwrap(), b"Zelda.sav");
        assert!(!folder.join("notes.txt").exists() && saves.join("Zelda.sav").is_file());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_wii_save_counts_only_when_it_opens_in_cores_copy() {
        let (theirs, mine) = (scratch("wii-theirs"), scratch("wii-mine"));
        let save = Path::new("00010000").join("524d4345").join("data");
        let other = Path::new("00010000").join("53424545").join("data");
        for folder in [theirs.join(&save), mine.join(&save), theirs.join(&other)] { std::fs::create_dir_all(folder).unwrap(); }
        std::fs::write(theirs.join(&save).join("banner.bin"), b"WIBN....").unwrap();
        std::fs::write(mine.join(&save).join("banner.bin"), b"WIBN....").unwrap();
        std::fs::write(theirs.join(&other).join("banner.bin"), b"WIBN....").unwrap();
        assert_eq!(wii_saves_open(&theirs, &mine), (1, vec!["00010000/53424545".to_owned()]));
    }

    #[test]
    fn a_portable_cemu_keeps_its_data_in_portable() {
        let root = scratch("cemu");
        std::fs::create_dir_all(root.join("portable")).unwrap();
        assert_eq!(data_root(&root.join("Cemu.exe"), "cemu"), Some(root.join("portable")));
        assert_eq!(data_root(&root.join("rpcs3.exe"), "rpcs3"), Some(root.join("portable")));
        assert_eq!(data_root(&root.join("Dolphin.exe"), "dolphin"), Some(root.clone()));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn only_checked_packages_are_offered() {
        assert!(PRESETS.contains(&"retroarch") && PRESETS.contains(&"xenia") && PRESETS.contains(&"dolphin"));
        // Core 3.3.0: Aster 1.2 has a checked package for these three too; N64's own emulator still has none.
        assert!(PRESETS.contains(&"melonds") && PRESETS.contains(&"mgba") && PRESETS.contains(&"mesen") && !PRESETS.contains(&"mupen64plus"));
        #[cfg(all(windows, target_arch = "x86_64"))]
        for preset in PRESETS { assert!(crate::emulator_portable::package(preset).is_some(), "{preset}"); }
    }
}
