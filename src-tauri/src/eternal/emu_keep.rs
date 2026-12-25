//! Core 3.1.0 (emulation item 11): safer emulator updates.
//!
//! - When Core updates an emulator it installed (emulator_portable.rs, 45 s after each start), the version it replaces is
//!   kept in `Emulators\.core-kept\<id>` instead of being deleted (Aster deleted it). One previous version per emulator:
//!   the one before that goes to the Recycle Bin, never deleted for good.
//! - One press in that emulator's row in Settings › Emulation goes back to the kept version (`emu_go_back`): the saves
//!   and settings made since are carried into it (Aster's own `replace_installed`), and the newer version becomes the
//!   kept one, so going back can be undone the same way. Automatic updates of that emulator then wait until he allows
//!   them again in the same row.
//! - While saves follow him (`eternal.saveSync`), an update that could break saves shared with the handheld waits and
//!   says why: a jump in the version's first number, or a version Core can't read, for an emulator whose saves the Thor
//!   shares. His press in the row lets it go at the next start.
//! Logs `[core:emu-update]`.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const KEPT: &str = ".core-kept";
const VERSION: &str = ".core-version";
const HOLD: &str = ".core-hold";
const ALLOW: &str = ".core-allow";

fn log(line: &str) { crate::log::info(&format!("[core:emu-update] {line}")); }

/// Emulators whose saves the handheld shares (the emulation review's table of consoles that match).
const SHARED: &[&str] = &["retroarch", "dolphin", "azahar", "eden", "ppsspp", "flycast", "duckstation", "pcsx2", "melonds", "mgba"];

fn kept_root(root: &Path) -> PathBuf { root.join(KEPT) }

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Kept { pub version: String, pub kept_at: i64 }

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Waiting { pub version: String, pub why: String, pub since: i64 }

fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Option<T> {
    let bytes = std::fs::read(path).ok().filter(|bytes| bytes.len() < 64 * 1024)?;
    serde_json::from_slice(&bytes).ok()
}

fn write_json(path: &Path, value: &impl Serialize) -> bool {
    let Ok(bytes) = serde_json::to_vec_pretty(value) else { return false };
    let tmp = path.with_extension("tmp");
    path.parent().is_some_and(|parent| std::fs::create_dir_all(parent).is_ok())
        && std::fs::write(&tmp, bytes).is_ok() && std::fs::rename(&tmp, path).is_ok()
}

fn version_in(folder: &Path) -> Option<String> {
    std::fs::read_to_string(folder.join(VERSION)).ok().map(|text| text.trim().chars().take(80).collect::<String>()).filter(|text| !text.is_empty())
}

/// The first number in a version ("v2.2.1" → 2, "2512" → 2512, "v0.1-11894" → 0).
pub fn major(version: &str) -> Option<u64> {
    let digits: String = version.chars().skip_while(|ch| !ch.is_ascii_digit()).take_while(|ch| ch.is_ascii_digit()).collect();
    digits.parse().ok()
}

/// Whether an update could break saves shared with the handheld: a new first number, or a version Core can't read.
pub fn could_break_saves(installed: Option<&str>, new: &str) -> bool {
    match (installed.and_then(major), major(new)) {
        (Some(old), Some(new)) => old != new,
        _ => true,
    }
}

fn sync_on(app: &tauri::AppHandle) -> bool {
    super::romm::settings_of(app).ok().and_then(|settings| settings.aster)
        .and_then(|aster| aster.pointer("/eternal/saveSync").and_then(serde_json::Value::as_bool)) == Some(true)
}

/// emulator_portable.rs, before an automatic update of `id` to `version`: false when it waits (held after going back, or
/// it could break saves shared with the handheld). Says why in the log and in the emulator's row.
pub fn may_update(app: &tauri::AppHandle, id: &str, target: &Path, version: &str) -> bool {
    let root = target.parent().map(kept_root);
    if target.join(HOLD).is_file() {
        log(&format!("{id}: update to {version} waits; you went back to the kept version, and updates stay off until you allow them"));
        return false;
    }
    let installed = version_in(target);
    let allowed = std::fs::read_to_string(target.join(ALLOW)).ok().is_some_and(|text| text.trim() == version);
    if SHARED.contains(&id) && sync_on(app) && could_break_saves(installed.as_deref(), version) && !allowed {
        let why = match &installed {
            Some(old) => format!("{old} to {version} is a big step, and the handheld's saves could stop matching"),
            None => format!("Core doesn't know which version is installed, so {version} could change how saves are kept"),
        };
        log(&format!("{id}: update waits, saves are shared with the handheld: {why}"));
        if let Some(root) = root { write_json(&root.join(format!("{id}.waiting")), &Waiting { version: version.into(), why, since: crate::model::now() }); }
        return false;
    }
    if let Some(root) = root { let _ = std::fs::remove_file(root.join(format!("{id}.waiting"))); }
    true
}

/// emulator_portable.rs, after an update: the new version's name, beside it.
pub fn updated(target: &Path, version: &str) {
    let _ = std::fs::write(target.join(VERSION), version);
    let _ = std::fs::remove_file(target.join(ALLOW));
}

/// emulator_portable.rs `replace_installed`, in place of deleting the version it replaced: keeps it as the one to go back
/// to. The version kept before goes to the Recycle Bin.
pub fn keep_previous(root: &Path, id: &str, previous: &Path) {
    let kept = kept_root(root);
    let slot = kept.join(id);
    let _ = std::fs::create_dir_all(&kept);
    if slot.exists() {
        match super::rom_files::to_recycle_bin(&[slot.clone()]) {
            Ok(()) => log(&format!("{id}: the version kept before went to the Recycle Bin")),
            Err(error) => {
                crate::log::warn(&format!("[core:emu-update] {id}: the older kept version couldn't go to the Recycle Bin ({error}); the replaced version stays in {}", previous.display()));
                return;
            }
        }
    }
    let version = version_in(previous).unwrap_or_else(|| "the earlier version".into());
    match std::fs::rename(previous, &slot) {
        Ok(()) => {
            write_json(&kept.join(format!("{id}.json")), &Kept { version: version.clone(), kept_at: crate::model::now() });
            log(&format!("{id}: kept {version} to go back to"));
        }
        Err(error) => crate::log::warn(&format!("[core:emu-update] {id}: couldn't keep the previous version ({error}); it stays in {}", previous.display())),
    }
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub id: String,
    pub current: Option<String>,
    pub kept: Option<Kept>,
    pub waiting: Option<Waiting>,
    pub held: bool,
}

/// The emulators Core installed, with what can be gone back to and what waits.
pub fn rows() -> Vec<Row> {
    let root = crate::emulator_portable::directory();
    let kept = kept_root(&root);
    std::fs::read_dir(&root).into_iter().flatten().flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| {
            let id = entry.file_name().to_string_lossy().into_owned();
            if id.starts_with('.') { return None; }
            let target = entry.path();
            let has_kept = kept.join(&id).is_dir();
            Some(Row {
                current: version_in(&target),
                kept: has_kept.then(|| read_json::<Kept>(&kept.join(format!("{id}.json"))).unwrap_or_default()),
                waiting: read_json(&kept.join(format!("{id}.waiting"))),
                held: target.join(HOLD).is_file(),
                id,
            })
        }).collect()
}

fn running_from(folder: &Path) -> bool {
    let mut processes = sysinfo::System::new();
    processes.refresh_processes_specifics(sysinfo::ProcessesToUpdate::All, true, sysinfo::ProcessRefreshKind::nothing().with_exe(sysinfo::UpdateKind::Always));
    processes.processes().values().any(|process| process.exe().is_some_and(|exe| exe.starts_with(folder)))
}

/// One press: back to the kept version. The saves and settings made since go with it; the newer version is kept in turn.
pub async fn go_back(id: String) -> Result<Vec<Row>, String> {
    if id.is_empty() || id.starts_with('.') || id.contains(['\\', '/', ':']) { return Err("Unknown emulator".into()); }
    let _installing = crate::emulator_portable::INSTALL.lock().await;
    tauri::async_runtime::spawn_blocking(move || {
        let root = crate::emulator_portable::directory();
        let target = root.join(&id);
        let kept = kept_root(&root).join(&id);
        if !target.is_dir() || !kept.is_dir() { return Err("There's no earlier version kept for it".to_owned()); }
        if running_from(&target) { return Err("Close the emulator first".to_owned()); }
        let was = version_in(&target).unwrap_or_else(|| "this version".into());
        let to = read_json::<Kept>(&kept_root(&root).join(format!("{id}.json"))).map(|kept| kept.version).unwrap_or_else(|| "the kept version".into());
        // Out of the kept folder first, so Aster's swap can put the newer version there through keep_previous.
        let staged = kept_root(&root).join(format!("{id}.going-back"));
        std::fs::rename(&kept, &staged).map_err(|error| format!("Couldn't take the kept version out ({error})"))?;
        if let Err(error) = crate::emulator_portable::replace_installed(&root, &target, &staged) {
            let _ = std::fs::rename(&staged, &kept);
            return Err(error.into());
        }
        let _ = std::fs::write(target.join(HOLD), &was);
        log(&format!("{id}: went back from {was} to {to} at his press; your saves and settings came along, updates wait until you allow them"));
        Ok(rows())
    }).await.map_err(|_| "Couldn't go back".to_owned())?
}

/// His press on a waiting or held emulator: the update goes ahead at Core's next start.
pub fn allow(id: &str) -> Vec<Row> {
    let root = crate::emulator_portable::directory();
    let target = root.join(id);
    if !id.starts_with('.') && !id.contains(['\\', '/', ':']) && target.is_dir() {
        let _ = std::fs::remove_file(target.join(HOLD));
        if let Some(waiting) = read_json::<Waiting>(&kept_root(&root).join(format!("{id}.waiting"))) {
            let _ = std::fs::write(target.join(ALLOW), &waiting.version);
        }
        log(&format!("{id}: updates allowed at his press; the next start brings the newest version"));
    }
    rows()
}

#[tauri::command]
pub async fn emu_versions() -> Vec<Row> { tauri::async_runtime::spawn_blocking(rows).await.unwrap_or_default() }

#[tauri::command]
pub async fn emu_go_back(id: String) -> Result<Vec<Row>, String> { go_back(id).await }

#[tauri::command]
pub async fn emu_allow_update(id: String) -> Vec<Row> { tauri::async_runtime::spawn_blocking(move || allow(&id)).await.unwrap_or_default() }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_big_step_or_an_unknown_version_could_break_shared_saves() {
        assert_eq!(major("v2.2.1"), Some(2));
        assert_eq!(major("2512"), Some(2512));
        assert_eq!(major("nightly"), None);
        assert!(!could_break_saves(Some("v2.2.1"), "v2.3.0"));
        assert!(could_break_saves(Some("v1.9"), "v2.0"));
        assert!(could_break_saves(None, "v2.0"));
        assert!(could_break_saves(Some("v2.0"), "nightly-abc"));
    }

    #[test]
    fn the_replaced_version_is_kept_and_named() {
        let root = std::env::temp_dir().join(format!("core-emu-keep-{}", std::process::id()));
        let previous = root.join(".previous-intact-dolphin-1");
        std::fs::create_dir_all(&previous).unwrap();
        std::fs::write(previous.join(VERSION), "2509").unwrap();
        keep_previous(&root, "dolphin", &previous);
        assert!(kept_root(&root).join("dolphin").is_dir());
        assert_eq!(read_json::<Kept>(&kept_root(&root).join("dolphin.json")).map(|kept| kept.version).as_deref(), Some("2509"));
        assert!(!previous.exists());
        let _ = std::fs::remove_dir_all(&root);
    }
}
