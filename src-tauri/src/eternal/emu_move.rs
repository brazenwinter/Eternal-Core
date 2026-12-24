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
//! The emulators must be closed: an open one holds its memory cards and writes its settings when it quits.
//! Log lines: `[core:move] …` (paths and counts, nothing secret).

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};

use super::backup::{appdata_folders, emulator_folders, keeps, xemu_hdd, EmulatorPlace};

/// The emulators Core installs from its own pinned packages (emulator_portable.rs `PORTABLE`).
const PRESETS: &[&str] = &["flycast", "xemu", "ppsspp", "xenia", "pcsx2", "rpcs3", "retroarch", "dolphin", "cemu", "azahar", "eden",
    "vita3k", "duckstation", "mednafen", "shadps4", "mame"];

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

/// Where an emulator's own data sits beside its program: Cemu and Vita3K use a `portable` folder when it's there.
pub(crate) fn data_root(program: &Path, preset: &str) -> Option<PathBuf> {
    let base = program.parent()?.to_path_buf();
    if matches!(preset, "cemu" | "vita3k") && base.join("portable").is_dir() { return Some(base.join("portable")); }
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

/// The save folders to copy, as (from, to, is it states).
fn save_pairs(preset: &str, from: &Path, to: &Path) -> Vec<(PathBuf, PathBuf, bool)> {
    let (Some(from_root), Some(to_root)) = (data_root(from, preset), data_root(to, preset)) else { return Vec::new() };
    let mut pairs = Vec::new();
    if preset == "retroarch" {
        let (from_cfg, to_cfg) = (read_text(&from_root.join("retroarch.cfg")), read_text(&to_root.join("retroarch.cfg")));
        for (key, default, states) in [("savefile_directory", "saves", false), ("savestate_directory", "states", true)] {
            pairs.push((retroarch_dir(&from_cfg, key, &from_root, default), retroarch_dir(&to_cfg, key, &to_root, default), states));
        }
        return pairs;
    }
    let (beside, documents) = emulator_folders(preset);
    let appdata = appdata_folders(preset);
    let docs = if documents.is_empty() { None } else { super::core_folders::emulator_documents(preset, documents) };
    let roaming = std::env::var_os("APPDATA").map(PathBuf::from);
    for (index, relative) in beside.iter().enumerate() {
        let here = from_root.join(relative);
        let source = if here.is_dir() { Some(here) } else {
            documents.get(index).and_then(|doc| docs.as_ref().map(|base| base.join(doc))).filter(|path| path.is_dir())
                .or_else(|| appdata.get(index).and_then(|app| roaming.as_ref().map(|base| base.join(app))).filter(|path| path.is_dir()))
        };
        if let Some(source) = source {
            let states = relative.to_ascii_lowercase().contains("state");
            pairs.push((source, to_root.join(relative), states));
        }
    }
    pairs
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

/// RetroArch's choices that decide where it looks for a save inside its folders (sorted by core or by game folder); they're
/// carried over so Core's copy finds the saves it was given.
const RETROARCH_SORT_KEYS: &[&str] = &["sort_savefiles_enable", "sort_savestates_enable", "sort_savefiles_by_content_enable", "sort_savestates_by_content_enable"];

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

fn config_value(config: &str, key: &str) -> Option<String> {
    config.lines().find_map(|line| {
        let (name, value) = line.split_once('=')?;
        (name.trim() == key).then(|| value.trim().trim_matches('"').to_owned())
    })
}

// ——— Copying ———

struct Tally<'a> { moved: &'a mut Moved, copied: Vec<(PathBuf, PathBuf)>, seen: usize }

/// Copies the files of `from` into `to` (folders too, `keep` decides which folders), never over a newer file and never
/// deleting anything. Each copied file is remembered for the check.
fn copy_newer(from: &Path, to: &Path, preset: &str, inside: &Path, tally: &mut Tally, kind: Kind) {
    let Ok(entries) = std::fs::read_dir(from) else { return };
    if std::fs::create_dir_all(to).is_err() { tally.moved.failed.push(to.display().to_string()); return; }
    for entry in entries.flatten() {
        tally.seen += 1;
        if tally.seen > 200_000 { return; }
        let Ok(file_type) = entry.file_type() else { continue };
        if file_type.is_symlink() { continue; }
        let target = to.join(entry.file_name());
        let relative = inside.join(entry.file_name());
        if file_type.is_dir() {
            if keeps(preset, &relative) { copy_newer(&entry.path(), &target, preset, &relative, tally, kind); }
            continue;
        }
        let source_time = entry.metadata().and_then(|meta| meta.modified()).ok();
        if let Ok(existing) = std::fs::metadata(&target) {
            let newer_there = existing.modified().ok().zip(source_time).is_some_and(|(there, here)| there >= here);
            if newer_there { tally.moved.kept += 1; continue; }
        }
        let part = target.with_file_name(format!("{}.core-copy", entry.file_name().to_string_lossy()));
        match std::fs::copy(entry.path(), &part).and_then(|_| std::fs::rename(&part, &target)) {
            Ok(()) => {
                match kind { Kind::Saves => tally.moved.saves += 1, Kind::States => tally.moved.states += 1, Kind::Settings => tally.moved.settings += 1 }
                tally.copied.push((entry.path(), target));
            }
            Err(_) => {
                let _ = std::fs::remove_file(&part);
                tally.moved.failed.push(relative.display().to_string());
            }
        }
    }
}

#[derive(Clone, Copy)]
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
/// own copy `into`, after a restore point. Blocking: call it off the main thread.
pub fn copy_into_core(version: &str, backup_folder: &str, preset: &str, from: &str, into: &str) -> Result<Moved, String> {
    if !PRESETS.contains(&preset) { return Err("Core has no checked copy of that emulator".into()); }
    let (from_path, into_path) = (PathBuf::from(from), PathBuf::from(into));
    if !from_path.is_absolute() || !from_path.is_file() { return Err("The emulator to copy from isn't on this PC".into()); }
    if !crate::emulators::core_romm::cores_own_copy(preset, into) { return Err("That isn't Core's own copy of the emulator".into()); }
    if crate::emulators::core_romm::cores_own_copy(preset, from) { return Err("That one is already Core's own copy".into()); }
    let names: Vec<String> = [&from_path, &into_path].iter().filter_map(|path| path.file_name()).map(|name| name.to_string_lossy().into_owned()).collect();
    if let Some(open) = running(&names) {
        crate::log::info(&format!("[core:move] {preset}: not started, {open} is open"));
        return Err(format!("Close {open} first, so its saves aren't in use"));
    }
    let point = super::backup::keep_before_move(version, backup_folder,
        &EmulatorPlace { preset: preset.into(), executable: from.into() }, &EmulatorPlace { preset: preset.into(), executable: into.into() })?;
    let mut moved = Moved { point: Some(point.id.clone()), ..Moved::default() };
    let mut tally = Tally { moved: &mut moved, copied: Vec::new(), seen: 0 };
    for (source, target, states) in save_pairs(preset, &from_path, &into_path) {
        copy_newer(&source, &target, preset, Path::new(""), &mut tally, if states { Kind::States } else { Kind::Saves });
    }
    if let (Some(from_root), Some(to_root)) = (data_root(&from_path, preset), data_root(&into_path, preset)) {
        for relative in settings_relatives(preset) {
            let (source, target) = (from_root.join(relative), to_root.join(relative));
            if source.is_dir() { copy_newer(&source, &target, preset, Path::new(""), &mut tally, Kind::Settings); }
            else if source.is_file() && !target.exists() {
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
    crate::log::info(&format!("[core:move] {preset}: point {}, {} saves, {} states, {} settings copied, {} checked, {} newer in Core's copy kept, {} failed; from {} (left as it is) into {}",
        point.id, moved.saves, moved.states, moved.settings, moved.checked, moved.kept, moved.failed.len(),
        from_path.parent().map(|dir| dir.display().to_string()).unwrap_or_default(),
        into_path.parent().map(|dir| dir.display().to_string()).unwrap_or_default()));
    Ok(moved)
}

/// What a few emulators need beyond folders: RetroArch's sort choices, the original Xbox's hard disk image, and Xenia kept
/// portable (its data beside the program, never in Documents or OneDrive).
fn extras(preset: &str, from: &Path, from_root: &Path, to_root: &Path, tally: &mut Tally) {
    match preset {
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
            let part = to_root.join("retroarch.cfg.core-copy");
            if std::fs::write(&part, next).and_then(|()| std::fs::rename(&part, &target)).is_ok() { tally.moved.settings += 1; }
            else { let _ = std::fs::remove_file(&part); tally.moved.failed.push("retroarch.cfg".into()); }
        }
        "xemu" => {
            // Every original Xbox save is inside the hard disk image; Core's xemu gets a copy beside it, named in its settings.
            let Some(disk) = xemu_hdd(from) else { return };
            let Some(name) = disk.file_name().map(|name| name.to_owned()) else { return };
            let target = to_root.join(&name);
            let config = to_root.join("xemu.toml");
            let text = read_text(&config);
            // A settings file that doesn't read as TOML is never written over with one holding only the disk's name.
            let Ok(mut document) = text.parse::<toml_edit::DocumentMut>() else { tally.moved.failed.push("xemu.toml".into()); return };
            if text.is_empty() && std::fs::metadata(&config).is_ok_and(|meta| meta.len() > 0) { tally.moved.failed.push("xemu.toml".into()); return; }
            let has_disk = document.get("sys").and_then(|sys| sys.get("files")).and_then(|files| files.get("hdd_path"))
                .and_then(|value| value.as_str()).is_some_and(|value| !value.trim().is_empty() && to_root.join(value.trim()).is_file());
            if has_disk || target.exists() { tally.moved.kept += 1; return; }
            match std::fs::copy(&disk, &target) {
                Ok(_) => {
                    tally.moved.saves += 1;
                    tally.copied.push((disk.clone(), target.clone()));
                    document["sys"]["files"]["hdd_path"] = toml_edit::value(name.to_string_lossy().into_owned());
                    let part = to_root.join("xemu.toml.core-copy");
                    if std::fs::write(&part, document.to_string()).and_then(|()| std::fs::rename(&part, &config)).is_err() {
                        let _ = std::fs::remove_file(&part);
                        tally.moved.failed.push("xemu.toml".into());
                    }
                }
                Err(_) => tally.moved.failed.push(name.to_string_lossy().into_owned()),
            }
        }
        "xenia" => {
            if to_root.join("portable.txt").is_file() { return; }
            // Not portable yet: what Core's copy kept in Documents comes beside it first (copied), then it's made portable.
            if let Some(documents) = super::core_folders::in_emulator_documents("xenia", r"Xenia\content") {
                if documents.is_dir() { copy_newer(&documents, &to_root.join("content"), "xenia", Path::new(""), tally, Kind::Saves); }
            }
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
    tauri::async_runtime::spawn_blocking(move || copy_into_core(&version, &folder, &preset, &from, &into)).await
        .map_err(|_| "The copy stopped".to_owned())?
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
        let mut tally = Tally { moved: &mut moved, copied: Vec::new(), seen: 0 };
        copy_newer(&from, &to, "retroarch", Path::new(""), &mut tally, Kind::Saves);
        let copied = tally.copied.clone();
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
    fn a_portable_cemu_keeps_its_data_in_portable() {
        let root = scratch("cemu");
        std::fs::create_dir_all(root.join("portable")).unwrap();
        assert_eq!(data_root(&root.join("Cemu.exe"), "cemu"), Some(root.join("portable")));
        assert_eq!(data_root(&root.join("Dolphin.exe"), "dolphin"), Some(root.clone()));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn only_checked_packages_are_offered() {
        assert!(PRESETS.contains(&"retroarch") && PRESETS.contains(&"xenia") && PRESETS.contains(&"dolphin"));
        assert!(!PRESETS.contains(&"melonds") && !PRESETS.contains(&"mgba") && !PRESETS.contains(&"mupen64plus"));
    }
}
