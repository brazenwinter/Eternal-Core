//! Settings › System › «Free up space»: what can go without losing a game, a save or a setting. Every item is
//! measured first and cleared only when the person asks for that item. Nothing here runs by itself.
//!
//! - Files that programs left in the person's temporary folder. One goes only when nothing in it was written for a
//!   week and Windows lets Aster rename it, which it refuses while a program has any of it open.
//! - The Recycle Bin.
//! - The shaders Steam kept for games that are in none of its libraries any more.
//! - The effects the graphics driver prepared: it prepares them again. Files in use stay.

use std::{fs, path::{Path, PathBuf}, sync::Mutex, time::{Duration, SystemTime}};

#[derive(serde::Serialize)]
pub(crate) struct Reclaimable { id: &'static str, bytes: u64 }

const UNTOUCHED: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const IDS: [&str; 4] = ["temporary", "recycle", "steam-shaders", "graphics"];
static CLEARING: Mutex<()> = Mutex::new(());

/// A folder of this disk, never a link that leads somewhere else.
fn plain_folder(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|meta| meta.is_dir() && !crate::replaced_media::reparse_point(&meta))
}

/// Every file under a folder, links left alone. False when some of it could not be read.
fn each_file(folder: &Path, visit: &mut dyn FnMut(&Path, &fs::Metadata)) -> bool {
    let mut whole = true;
    let mut pending = vec![folder.to_path_buf()];
    while let Some(folder) = pending.pop() {
        let Ok(entries) = fs::read_dir(&folder) else { whole = false; continue };
        for entry in entries {
            let Some((path, meta)) = entry.ok().and_then(|entry| Some((entry.path(), fs::symlink_metadata(entry.path()).ok()?))) else { whole = false; continue };
            if crate::replaced_media::reparse_point(&meta) { whole = false; }
            else if meta.is_dir() { pending.push(path); }
            else { visit(&path, &meta); }
        }
    }
    whole
}

/// A copied or extracted file keeps the date it was written: the day it arrived here counts too.
fn untouched(meta: &fs::Metadata, now: SystemTime) -> bool {
    [meta.modified(), meta.created()].into_iter()
        .all(|date| date.is_ok_and(|date| now.duration_since(date).is_ok_and(|age| age >= UNTOUCHED)))
}

/// The size of one entry of the temporary folder, when all of it is old enough to go.
fn left_behind(path: &Path, now: SystemTime) -> Option<u64> {
    let meta = fs::symlink_metadata(path).ok()?;
    if crate::replaced_media::reparse_point(&meta) || !untouched(&meta, now) { return None; }
    if !meta.is_dir() { return Some(meta.len()); }
    let (mut bytes, mut old) = (0u64, true);
    let whole = each_file(path, &mut |_, meta| { bytes = bytes.saturating_add(meta.len()); old &= untouched(meta, now); });
    (whole && old).then_some(bytes)
}

/// Whether no program has any of it open. Moving a folder does not prove it: a program started from there may have
/// no file open any more, and a folder deleted in part under a running program is worse than one that stays.
fn unused(path: &Path) -> bool {
    let free = |file: &Path, meta: &fs::Metadata| {
        let mut options = fs::OpenOptions::new();
        options.write(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            const DELETE: u32 = 0x0001_0000;
            // Windows refuses to write to a program that is running. A read-only file cannot be asked that way.
            if meta.permissions().readonly() { options.access_mode(DELETE); }
            options.share_mode(0);
        }
        #[cfg(not(windows))]
        let _ = meta;
        options.open(file).is_ok()
    };
    let Ok(meta) = fs::symlink_metadata(path) else { return false };
    if !meta.is_dir() { return free(path, &meta); }
    let mut all = true;
    let whole = each_file(path, &mut |file, meta| { all = all && free(file, meta); });
    whole && all
}

fn temporary(folder: &Path, clear: bool) -> u64 {
    let now = SystemTime::now();
    let Ok(entries) = fs::read_dir(folder) else { return 0 };
    let mut total = 0u64;
    for (index, entry) in entries.flatten().enumerate() {
        let path = entry.path();
        // Something empty frees nothing, and a program may expect to find it there.
        let Some(bytes) = left_behind(&path, now).filter(|bytes| *bytes > 0) else { continue };
        if clear {
            // Windows refuses this while a file inside is open. Out of its place, nobody opens it any more: it is
            // looked at once again there, and goes whole or comes back whole.
            let aside = folder.join(format!("aster-clear-{}-{index}", std::process::id()));
            if !unused(&path) || fs::rename(&path, &aside).is_err() { continue; }
            let gone = left_behind(&aside, now).is_some() && unused(&aside)
                && (if plain_folder(&aside) { fs::remove_dir_all(&aside) } else { fs::remove_file(&aside) }).is_ok();
            if !gone { let _ = fs::rename(&aside, &path); continue; }
        }
        total = total.saturating_add(bytes);
    }
    total
}

/// Shaders of Steam games that none of its libraries has any more. Nothing when Steam's list, or one of the drives
/// in it, cannot be read now: a game there would look uninstalled.
fn orphan_shaders(libraries: &[PathBuf]) -> Vec<PathBuf> {
    let apps: Vec<PathBuf> = libraries.iter().map(|library| library.join("steamapps")).collect();
    let mut installed = std::collections::HashSet::new();
    for folder in &apps {
        let Ok(entries) = fs::read_dir(folder) else { return Vec::new() };
        for entry in entries {
            let Ok(entry) = entry else { return Vec::new() };
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if let Some(id) = name.strip_prefix("appmanifest_").and_then(|name| name.split('.').next()?.parse::<u32>().ok()) { installed.insert(id); }
        }
    }
    apps.iter().map(|folder| folder.join("shadercache")).filter(|folder| plain_folder(folder))
        .filter_map(|folder| fs::read_dir(folder).ok()).flat_map(|entries| entries.flatten())
        // Steam numbers its own games below this; the numbers above belong to games the person added by hand.
        .filter(|entry| entry.file_name().to_str().and_then(|name| name.parse::<u32>().ok())
            .is_some_and(|id| id > 0 && id < 1 << 31 && !installed.contains(&id)))
        .map(|entry| entry.path()).filter(|path| plain_folder(path)).collect()
}

fn folders_with(folders: &[PathBuf], clear: bool) -> u64 {
    let mut total = 0u64;
    for folder in folders {
        each_file(folder, &mut |path, meta| {
            if !clear || fs::remove_file(path).is_ok() { total = total.saturating_add(meta.len()); }
        });
    }
    total
}

#[cfg(windows)]
mod places {
    use super::*;

    fn local() -> Option<PathBuf> { std::env::var_os("LOCALAPPDATA").map(PathBuf::from).filter(|path| path.is_absolute()) }

    /// The person's own temporary folder where Windows puts it. Moved elsewhere, it may be shared with other things.
    pub(super) fn temporary() -> Option<PathBuf> {
        let folder = local()?.join("Temp");
        (plain_folder(&folder) && fs::canonicalize(std::env::temp_dir()).ok()? == fs::canonicalize(&folder).ok()?).then_some(folder)
    }

    pub(super) fn steam_shaders() -> Vec<PathBuf> {
        crate::library::steam::steam_root().and_then(|root| crate::library::steam::cancellation_libraries(&root))
            .map(|libraries| orphan_shaders(&libraries)).unwrap_or_default()
    }

    pub(super) fn graphics() -> Vec<PathBuf> {
        let Some(local) = local() else { return Vec::new() };
        let low = local.with_file_name("LocalLow");
        [(&local, "NVIDIA", "DXCache"), (&local, "NVIDIA", "GLCache"), (&low, "NVIDIA", r"PerDriverVersion\DXCache"), (&low, "NVIDIA", r"PerDriverVersion\GLCache"),
            (&local, "AMD", "DxCache"), (&local, "AMD", "DxcCache"), (&local, "AMD", "Dx9Cache"), (&local, "AMD", "VkCache"), (&local, "AMD", "OglCache"),
            (&low, "Intel", "ShaderCache")]
            .into_iter().filter(|(base, maker, _)| plain_folder(&base.join(maker)))
            .map(|(base, maker, cache)| base.join(maker).join(cache)).filter(|path| plain_folder(path)).collect()
    }

    pub(super) fn recycle(clear: bool) -> u64 {
        use windows_sys::Win32::UI::Shell::{SHEmptyRecycleBinW, SHQueryRecycleBinW, SHERB_NOCONFIRMATION, SHERB_NOPROGRESSUI, SHERB_NOSOUND, SHQUERYRBINFO};
        let held = || {
            let mut info: SHQUERYRBINFO = unsafe { std::mem::zeroed() };
            info.cbSize = std::mem::size_of::<SHQUERYRBINFO>() as u32;
            if unsafe { SHQueryRecycleBinW(std::ptr::null(), &mut info) } == 0 { info.i64Size.max(0) as u64 } else { 0 }
        };
        let before = held();
        if !clear || before == 0 { return before; }
        unsafe { SHEmptyRecycleBinW(std::ptr::null_mut(), std::ptr::null(), SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND); }
        before.saturating_sub(held())
    }
}

#[cfg(not(windows))]
mod places {
    use super::PathBuf;
    pub(super) fn temporary() -> Option<PathBuf> { None }
    pub(super) fn steam_shaders() -> Vec<PathBuf> { Vec::new() }
    pub(super) fn graphics() -> Vec<PathBuf> { Vec::new() }
    pub(super) fn recycle(_: bool) -> u64 { 0 }
}

fn handle(id: &str, clear: bool) -> u64 {
    match id {
        "temporary" => places::temporary().map_or(0, |folder| temporary(&folder, clear)),
        "recycle" => places::recycle(clear),
        "steam-shaders" => folders_with(&places::steam_shaders(), clear),
        "graphics" => folders_with(&places::graphics(), clear),
        _ => 0,
    }
}

#[tauri::command]
pub(crate) async fn free_space_status() -> Vec<Reclaimable> {
    tauri::async_runtime::spawn_blocking(|| IDS.into_iter().map(|id| Reclaimable { id, bytes: handle(id, false) }).collect())
        .await.unwrap_or_default()
}

/// Clears one item and answers with the bytes that really went.
#[tauri::command]
pub(crate) async fn free_space_clear(state: tauri::State<'_, crate::store::AppState>, id: String) -> Result<u64, String> {
    // The tests' copy of Aster never touches this PC's files.
    if crate::isolated_data_dir().is_some() { return Ok(0); }
    let Some(id) = IDS.into_iter().find(|known| *known == id) else { return Ok(0) };
    if id == "graphics" && state.running.lock().map_or(true, |running| !running.is_empty()) { return Err("Close the game first".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let _one = CLEARING.lock().unwrap_or_else(|error| error.into_inner());
        let bytes = handle(id, true);
        crate::log::info(&format!("free up space: {id}, {} MB", bytes / (1024 * 1024)));
        bytes
    }).await.map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let base = std::env::temp_dir().join(format!("aster-free-space-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        base
    }

    #[test]
    fn what_a_program_wrote_this_week_stays() {
        let base = folder("temporary");
        fs::create_dir_all(base.join("program")).unwrap();
        fs::write(base.join("program").join("new.tmp"), b"new").unwrap();
        fs::write(base.join("alone.tmp"), b"new").unwrap();
        assert_eq!(temporary(&base, true), 0);
        assert!(base.join("program").join("new.tmp").is_file() && base.join("alone.tmp").is_file());
        let later = SystemTime::now() + UNTOUCHED + Duration::from_secs(60);
        assert_eq!(left_behind(&base.join("program"), later), Some(3));
        fs::remove_dir_all(&base).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_folder_with_a_file_open_is_in_use() {
        let base = folder("open");
        fs::create_dir_all(base.join("inner")).unwrap();
        let file = base.join("inner").join("data");
        fs::write(&file, b"data").unwrap();
        assert!(unused(&base) && unused(&file));
        let open = fs::File::open(&file).unwrap();
        assert!(!unused(&base) && !unused(&file));
        drop(open);
        assert!(unused(&base));
        assert_eq!(fs::read(&file).unwrap(), b"data");
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn only_shaders_of_games_no_library_has_are_left_over() {
        let base = folder("shaders");
        let (one, two) = (base.join("one"), base.join("two"));
        for library in [&one, &two] { fs::create_dir_all(library.join("steamapps").join("shadercache")).unwrap(); }
        for id in ["10", "20", "30", "3000000000", "notes"] { fs::create_dir_all(one.join("steamapps").join("shadercache").join(id)).unwrap(); }
        fs::write(one.join("steamapps").join("appmanifest_10.acf"), b"").unwrap();
        fs::write(two.join("steamapps").join("appmanifest_20.acf"), b"").unwrap();
        assert_eq!(orphan_shaders(&[one.clone(), two.clone()]), [one.join("steamapps").join("shadercache").join("30")]);
        assert!(orphan_shaders(&[one, base.join("unplugged")]).is_empty());
        fs::remove_dir_all(&base).unwrap();
    }
}
