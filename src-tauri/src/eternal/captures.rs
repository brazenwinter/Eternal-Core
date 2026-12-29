//! Core 1.4.0, the Media page (board T14Media): every screenshot and clip already on the PC, read where it is
//! (nothing is copied or moved): Steam's screenshots, Xbox Game Bar's captures (Videos › Captures), Core's own
//! (capture.rs, in the same folder or the one chosen in Settings) and the emulators' screenshot folders.

use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};
use tauri::{AppHandle, Manager};

const LIMIT: usize = 6000;
const PICTURES: [&str; 4] = ["png", "jpg", "jpeg", "webp"];
const VIDEOS: [&str; 3] = ["mp4", "webm", "mkv"];

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Capture {
    pub path: String,
    /// "screenshot" or "clip".
    pub kind: &'static str,
    /// "steam", "gamebar", "core" or "emulator".
    pub source: &'static str,
    /// The game as the source names it (a Steam screenshot gives only its app id, see `steam_app_id`).
    pub game: Option<String>,
    pub steam_app_id: Option<u32>,
    /// For an emulator's screenshot: which emulator ("RetroArch", "Dolphin"...).
    pub emulator: Option<String>,
    /// When it was taken, ms since 1970 (the file's time).
    pub taken_at: u64,
    pub bytes: u64,
}

fn kind_of(path: &Path) -> Option<&'static str> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    if PICTURES.contains(&extension.as_str()) { Some("screenshot") } else if VIDEOS.contains(&extension.as_str()) { Some("clip") } else { None }
}

fn time_of(meta: &std::fs::Metadata) -> u64 {
    meta.modified().or_else(|_| meta.created()).ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

/// 2.1.0: a video of under 16 KB that hasn't changed for two minutes is a recording with no picture in it (the 1 KB
/// "Game Bar · Clip" files of the 2.0.0 tour): Media leaves it out rather than show an empty tile. Core's own empty
/// clips go to the Recycle Bin as they end (capture.rs); other programs' files are only left out, never touched.
fn empty_clip(path: &Path, meta: &std::fs::Metadata) -> bool {
    if kind_of(path) != Some("clip") || meta.len() >= 16 * 1024 { return false; }
    meta.modified().ok().and_then(|time| time.elapsed().ok()).is_some_and(|age| age.as_secs() > 120)
}

/// The files of one folder (and, to `depth`, its subfolders) that are pictures or videos.
fn files(folder: &Path, depth: usize, out: &mut Vec<(PathBuf, std::fs::Metadata)>) {
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    for entry in entries.flatten() {
        if out.len() >= LIMIT * 2 { return; }
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            // Steam's small copies of each screenshot sit in "thumbnails".
            if depth > 0 && !entry.file_name().to_string_lossy().eq_ignore_ascii_case("thumbnails") { files(&path, depth - 1, out); }
        } else if kind_of(&path).is_some() && meta.len() > 0 && !empty_clip(&path, &meta) {
            out.push((path, meta));
        }
    }
}

/// "Starfield 2026-12-20 21-12-03" → "Starfield"; "Super Mario World-201220-211203" → "Super Mario World";
/// "Elden Ring 2026-12-17 20-01-55 (2)" → "Elden Ring" (Windows numbers a second file of the same name).
pub(crate) fn game_from_name(stem: &str) -> Option<String> {
    let mut words: Vec<&str> = stem.split([' ', '_']).collect();
    let datelike = |word: &str| {
        let digits = word.chars().filter(char::is_ascii_digit).count();
        digits >= 4 && word.chars().all(|ch| ch.is_ascii_digit() || matches!(ch, '-' | '.' | '(' | ')'))
    };
    let counter = |word: &str| word.strip_prefix('(').and_then(|rest| rest.strip_suffix(')'))
        .is_some_and(|number| !number.is_empty() && number.chars().all(|ch| ch.is_ascii_digit()));
    while words.last().is_some_and(|word| counter(word)) { words.pop(); }
    while words.last().is_some_and(|word| datelike(word) || word.is_empty()) { words.pop(); }
    let mut name = words.join(" ");
    // RetroArch: "<content>-201220-211203".
    while let Some(at) = name.rfind('-') {
        if datelike(&name[at + 1..]) { name.truncate(at); } else { break; }
    }
    let name = name.trim().trim_end_matches(['-', '.']).trim().to_owned();
    (!name.is_empty()).then_some(name)
}

/// Where each emulator keeps its screenshots, under its own folder (portable) or Documents.
const EMULATOR_FOLDERS: [(&str, &str); 12] = [
    ("RetroArch", "screenshots"), ("Dolphin", r"User\ScreenShots"), ("PCSX2", "snaps"), ("DuckStation", "screenshots"),
    ("PPSSPP", r"memstick\PSP\SCREENSHOT"), ("Cemu", "screenshots"), ("RPCS3", "screenshots"), ("Ryujinx", "screenshots"),
    ("Eden", "screenshots"), ("Xenia", "screenshots"), ("Azahar", "screenshots"), ("melonDS", "screenshots"),
];
const DOCUMENTS: [(&str, &str); 4] = [
    ("Dolphin", r"Dolphin Emulator\ScreenShots"), ("PCSX2", r"PCSX2\snaps"), ("DuckStation", r"DuckStation\screenshots"), ("PPSSPP", r"PPSSPP\PSP\SCREENSHOT"),
];

fn emulator_name(folder: &Path) -> Option<&'static str> {
    let name = folder.file_name()?.to_string_lossy().to_ascii_lowercase();
    EMULATOR_FOLDERS.iter().map(|(emulator, _)| *emulator).find(|emulator| name.contains(&emulator.to_ascii_lowercase()))
}


pub(crate) fn list(app: &AppHandle) -> Vec<Capture> {
    let mut found: Vec<Capture> = Vec::new();
    let mut seen = HashSet::new();
    let mut folders: Vec<PathBuf> = Vec::new();
    let mut push = |found: &mut Vec<Capture>, path: PathBuf, meta: &std::fs::Metadata, source: &'static str, game: Option<String>,
        steam_app_id: Option<u32>, emulator: Option<String>| {
        let key = path.to_string_lossy().to_lowercase();
        if !seen.insert(key) { return; }
        let Some(kind) = kind_of(&path) else { return };
        if empty_clip(&path, meta) { return; }
        found.push(Capture { path: path.to_string_lossy().into_owned(), kind, source, game, steam_app_id, emulator,
            taken_at: time_of(meta), bytes: meta.len() });
    };

    // Core's own, with the game each came from.
    let index: HashMap<String, String> = super::capture::index().into_iter()
        .map(|entry| (entry.path.to_lowercase(), entry.game)).collect();
    for (path, game) in &index {
        let path = PathBuf::from(path);
        if let Ok(meta) = std::fs::metadata(&path) {
            if let Some(parent) = path.parent() { folders.push(parent.to_owned()); }
            let name = game.clone();
            push(&mut found, path, &meta, "core", Some(name), None, None);
        }
    }

    // Game Bar's folder (and Core's chosen folder, for captures made before the index).
    let mut capture_folders = vec![];
    if let Some(folder) = super::capture::game_bar_folder() { capture_folders.push((folder, "gamebar")); }
    let saving_to = super::capture::folder();
    if let Some(folder) = saving_to.clone() { capture_folders.push((folder, "core")); }
    // 3.2.0: a folder he picked before that turned out to be in OneDrive isn't saved to any more, but what's in it still shows.
    if let Some(folder) = super::capture::chosen_folder().filter(|chosen| saving_to.as_ref() != Some(chosen)) { capture_folders.push((folder, "core")); }
    for (folder, source) in capture_folders {
        let mut list = Vec::new();
        files(&folder, 0, &mut list);
        if !list.is_empty() { folders.push(folder.clone()); }
        for (path, meta) in list {
            let game = path.file_stem().and_then(|stem| game_from_name(&stem.to_string_lossy()));
            push(&mut found, path, &meta, source, game, None, None);
        }
    }

    // Steam: userdata\<account>\760\remote\<app id>\screenshots.
    if let Some(steam) = crate::library::steam::steam_root() {
        for account in std::fs::read_dir(steam.join("userdata")).into_iter().flatten().flatten() {
            let remote = account.path().join("760").join("remote");
            for app_dir in std::fs::read_dir(&remote).into_iter().flatten().flatten() {
                let Some(id) = app_dir.file_name().to_str().and_then(|name| name.parse::<u32>().ok()) else { continue };
                let shots = app_dir.path().join("screenshots");
                let mut list = Vec::new();
                files(&shots, 0, &mut list);
                if !list.is_empty() { folders.push(shots.clone()); }
                for (path, meta) in list { push(&mut found, path, &meta, "steam", None, Some(id), None); }
            }
        }
    }

    // The emulators, portable (their own folder) or in Documents.
    let settings = app.state::<crate::store::AppState>().user.lock().map(|user| user.settings.clone()).ok();
    let mut emulator_roots: Vec<(String, PathBuf)> = Vec::new();
    if let Some(settings) = settings.as_ref() {
        for folder in crate::emulators::emulator_folders(settings) {
            let named = emulator_name(&folder);
            for (emulator, sub) in EMULATOR_FOLDERS {
                if named.is_some_and(|name| name != emulator) { continue; }
                let candidate = folder.join(sub);
                if candidate.is_dir() { emulator_roots.push((emulator.to_owned(), candidate)); }
            }
        }
    }
    // 3.2.0: both Documents folders (where Windows says it is, which OneDrive may have moved, and %USERPROFILE%\Documents).
    for documents in crate::eternal::core_folders::documents_candidates() {
        for (emulator, sub) in DOCUMENTS { let candidate = documents.join(sub); if candidate.is_dir() { emulator_roots.push((emulator.to_owned(), candidate)); } }
    }
    for (emulator, root) in emulator_roots {
        let mut list = Vec::new();
        // Dolphin keeps one folder per game (named by its game id); the others keep one flat folder.
        files(&root, 1, &mut list);
        for (path, meta) in list {
            let parent = path.parent().map(Path::to_owned);
            if let Some(parent) = parent.as_ref() { folders.push(parent.clone()); }
            let game = if emulator == "Dolphin" && parent.as_deref() != Some(root.as_path()) {
                parent.as_ref().and_then(|p| p.file_name()).map(|name| name.to_string_lossy().into_owned())
            } else { path.file_stem().and_then(|stem| game_from_name(&stem.to_string_lossy())) };
            push(&mut found, path, &meta, "emulator", game, None, Some(emulator.clone()));
        }
    }

    // The pages may show what was found: picture and video files in these folders only.
    let scope = app.asset_protocol_scope();
    folders.sort();
    folders.dedup();
    for folder in folders { let _ = scope.allow_directory(&folder, false); }

    found.sort_by(|a, b| b.taken_at.cmp(&a.taken_at));
    found.truncate(LIMIT);
    found
}

/// A capture listed by `list` (never any other file): only these may be copied or sent to the Recycle Bin.
fn known(app: &AppHandle, path: &str) -> Option<PathBuf> {
    let wanted = path.to_lowercase();
    list(app).into_iter().find(|capture| capture.path.to_lowercase() == wanted).map(|capture| PathBuf::from(capture.path))
}

/// Core 3.2.0 (Send to your phone, phone_send.rs): of these paths, the ones `list` has (one listing for all of them), in
/// the order asked. Only these files may leave the PC for his phone.
pub(crate) fn known_paths(app: &AppHandle, paths: &[String]) -> Vec<PathBuf> {
    let listed: HashMap<String, String> = list(app).into_iter().map(|capture| (capture.path.to_lowercase(), capture.path)).collect();
    let mut seen = HashSet::new();
    paths.iter().filter_map(|path| listed.get(&path.to_lowercase())).filter(|path| seen.insert(path.to_lowercase())).map(PathBuf::from).collect()
}

/// Share: the file goes on the clipboard, ready to paste into a chat, a mail or a folder.
pub(crate) fn copy(app: &AppHandle, path: &str) -> Result<(), String> {
    let path = known(app, path).ok_or("That capture is gone")?;
    clipboard::put_file(&path)
}

/// Delete (asked first on the page): to the Recycle Bin, never straight off the disk. A drive without a Recycle
/// Bin (a network share, a memory card) is refused rather than emptied.
pub(crate) fn recycle(app: &AppHandle, path: &str) -> Result<(), String> {
    let path = known(app, path).ok_or("That capture is gone")?;
    recycle_noted(&path)
}

/// 2.1.0: one of Core's own clips that came out empty, straight after it was written: to the Recycle Bin.
pub(crate) fn recycle_own(path: &Path) -> Result<(), String> { recycle_noted(path) }

/// Core 3.5.0 (drawing 51): every capture Core moves to the bin is noted (eternal/recycled.rs).
fn recycle_noted(path: &Path) -> Result<(), String> {
    let bytes = std::fs::metadata(path).map_or(0, |meta| meta.len());
    bin::recycle(path)?;
    super::recycled::note(&[(path.to_path_buf(), bytes)]);
    Ok(())
}

#[cfg(windows)]
mod clipboard {
    use std::{os::windows::process::CommandExt, path::Path};
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    /// Windows' own Set-Clipboard puts the file there as Explorer's Copy does (a file, not its path as text).
    pub(super) fn put_file(path: &Path) -> Result<(), String> {
        // Core 3.4.0: the path goes in through the environment, never inside the command text, so a window title's curly quote
        // (PowerShell reads those as quotes too) neither breaks the command nor runs as code.
        let status = std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", "Set-Clipboard -LiteralPath $env:CORE_FILE"])
            .env("CORE_FILE", path)
            .creation_flags(CREATE_NO_WINDOW).status().map_err(|_| "Couldn't copy it".to_owned())?;
        if status.success() { Ok(()) } else { Err("Couldn't copy it".into()) }
    }
}
#[cfg(not(windows))]
mod clipboard {
    pub(super) fn put_file(_: &std::path::Path) -> Result<(), String> { Err("Sharing needs Windows".into()) }
}

#[cfg(windows)]
mod bin {
    use std::{os::windows::ffi::OsStrExt, path::Path};
    use windows_sys::Win32::{Storage::FileSystem::{GetDriveTypeW, GetVolumePathNameW}, UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO,
        FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FOF_WANTNUKEWARNING, FO_DELETE, SHFILEOPSTRUCTW}};
    const DRIVE_FIXED: u32 = 3;

    pub(super) fn recycle(path: &Path) -> Result<(), String> {
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
        let mut volume = [0u16; 261];
        if unsafe { GetVolumePathNameW(wide.as_ptr(), volume.as_mut_ptr(), volume.len() as u32) } == 0
            || unsafe { GetDriveTypeW(volume.as_ptr()) } != DRIVE_FIXED {
            return Err("That drive has no Recycle Bin, so Core leaves the file where it is".into());
        }
        let from: Vec<u16> = path.as_os_str().encode_wide().chain([0, 0]).collect();
        let mut operation = SHFILEOPSTRUCTW {
            hwnd: std::ptr::null_mut(), wFunc: FO_DELETE, pFrom: from.as_ptr(), pTo: std::ptr::null(),
            // Into the Recycle Bin only: with "want nuke warning", Windows asks instead of deleting for good.
            fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI | FOF_WANTNUKEWARNING) as u16,
            fAnyOperationsAborted: 0, hNameMappings: std::ptr::null_mut(), lpszProgressTitle: std::ptr::null(),
        };
        let result = unsafe { SHFileOperationW(&mut operation) };
        if result != 0 || operation.fAnyOperationsAborted != 0 { return Err("Windows kept the file".into()); }
        crate::log::info("media: a capture went to the Recycle Bin");
        Ok(())
    }
}
#[cfg(not(windows))]
mod bin {
    pub(super) fn recycle(_: &std::path::Path) -> Result<(), String> { Err("Needs Windows".into()) }
}

#[cfg(test)]
mod tests {
    use super::game_from_name;
    #[test]
    fn names_lose_their_dates() {
        assert_eq!(game_from_name("Starfield 2026-12-20 21-12-03").as_deref(), Some("Starfield"));
        assert_eq!(game_from_name("Super Mario World-201220-211203").as_deref(), Some("Super Mario World"));
        assert_eq!(game_from_name("Elden Ring 2026-12-17 20-01-55 (2)").as_deref(), Some("Elden Ring"));
        assert_eq!(game_from_name("20261220").as_deref(), None);
    }
}
