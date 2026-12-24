//! Core 3.2.0, his standing rule (24 Dec 2026, his words): "Nothing should ever be saved to OneDrive I don't use it".
//!
//! OneDrive's folder backup can move Windows' Documents, Pictures, Videos, Music and Desktop into the OneDrive folder, and
//! then `SHGetKnownFolderPath`, Tauri's `document_dir()` and the like answer the OneDrive path. So nothing Core writes for
//! itself may go to a known folder. Core's own files go under `%LOCALAPPDATA%\Core` (the folder Core already keeps its
//! Club, Saves, RomM, Control and Quick Resume data in): Local AppData is never moved by OneDrive's folder backup, stays on
//! this PC, and has no `.aster-root` marker, so uninstalling never wipes what's in it. Whatever path is chosen is checked:
//! one that runs through a OneDrive folder is never used.
//!
//! - `root()`, `captures()`, `tour_reports()`, `profiles()`: where Core writes its own files now.
//! - `chosen_ok()`: a folder he picked (captures, backups) is used only when it isn't in OneDrive.
//! - `start()`: once, copies (never moves, never deletes) what Core saved in the old places (Documents\Core tour reports,
//!   Documents\Core\Profiles) into the new ones. The old places are still read, so nothing disappears.
//! - `emulator_documents()`: emulators keep their data where Windows says Documents is (the known folder, which OneDrive
//!   may have moved), while `%USERPROFILE%\Documents` can be a different, stale folder. Save sync and backups read both and
//!   use the one that holds the emulator's data. Where an emulator keeps its data isn't changed here.
//!
//! Log lines: `[core:folders] …` (paths only, never anything secret).

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// The folder's name under `%LOCALAPPDATA%` (shared with Core's other own data).
pub const ROOT_NAME: &str = "Core";
pub const CAPTURES: &str = "Captures";
pub const TOUR_REPORTS: &str = "Tour reports";
pub const PROFILES: &str = "Profiles";
/// Where the old places were, under Documents.
pub const OLD_TOUR_REPORTS: &str = "Core tour reports";
pub const OLD_PROFILES: &str = r"Core\Profiles";
/// The note of which old places were already copied (under the root).
const COPIED_NOTE: &str = "folders-copied.json";

// ——— Is it OneDrive? ———

fn lower(path: &Path) -> String { path.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase() }

/// Whether `path` is `root` or inside it (case-insensitive, either slash).
fn inside(path: &Path, root: &Path) -> bool {
    let (path, root) = (lower(path), lower(root));
    !root.is_empty() && (path == root || path.strip_prefix(&root).is_some_and(|rest| rest.starts_with('\\')))
}

/// A folder name OneDrive uses for its own folder: "OneDrive", "OneDrive - Contoso", "OneDrive-Personal".
fn onedrive_name(part: &str) -> bool {
    let part = part.trim().to_lowercase();
    part == "onedrive" || part.starts_with("onedrive -") || part.starts_with("onedrive-") || part.starts_with("onedrive ")
}

/// Pure: a path in OneDrive, by a folder named like OneDrive's or by being inside one of OneDrive's roots.
pub fn in_onedrive(path: &Path, roots: &[PathBuf]) -> bool {
    path.to_string_lossy().split(['\\', '/']).any(onedrive_name) || roots.iter().any(|root| inside(path, root))
}

/// OneDrive's own folders, as Windows tells programs (`OneDrive`, `OneDriveConsumer`, `OneDriveCommercial`).
pub fn onedrive_roots() -> Vec<PathBuf> {
    ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"].iter()
        .filter_map(|name| std::env::var_os(name)).map(PathBuf::from).filter(|path| path.is_absolute()).collect()
}

/// Whether a path is in OneDrive on this PC.
pub fn is_onedrive(path: &Path) -> bool { in_onedrive(path, &onedrive_roots()) }

/// Logs a line once per run (so a check made on every capture doesn't fill the log).
fn log_once(line: String) {
    static SAID: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    let fresh = SAID.get_or_init(Default::default).lock().map(|mut said| said.insert(line.clone())).unwrap_or(true);
    if fresh { crate::log::info(&line); }
}

/// A folder he picked: used only when it isn't in OneDrive. `what`: "captures", "backups".
pub fn chosen_ok(what: &str, path: &Path) -> bool {
    let ok = !is_onedrive(path);
    if !ok { log_once(format!("[core:folders] {what}: the folder picked is in OneDrive ({}), so Core's own folder is used instead", path.display())); }
    ok
}

// ——— Where Core's own files go ———

/// Pure: the first candidate that is a full path and not in OneDrive.
pub fn choose_root(candidates: &[Option<PathBuf>], roots: &[PathBuf]) -> Option<PathBuf> {
    candidates.iter().flatten().find(|path| path.is_absolute() && !in_onedrive(path, roots)).cloned()
}

/// Core's own folder: `%LOCALAPPDATA%\Core`, or Windows' Local AppData folder, or a `Core` folder at the root of the drive
/// Core runs from; never one in OneDrive. Chosen once per run.
pub fn root() -> Option<PathBuf> {
    static ROOT: OnceLock<Option<PathBuf>> = OnceLock::new();
    ROOT.get_or_init(|| {
        let env_local = std::env::var_os("LOCALAPPDATA").map(|local| PathBuf::from(local).join(ROOT_NAME));
        #[cfg(windows)]
        let known_local = known(&windows_sys::Win32::UI::Shell::FOLDERID_LocalAppData).map(|local| local.join(ROOT_NAME));
        #[cfg(not(windows))]
        let known_local: Option<PathBuf> = None;
        let exe = std::env::current_exe().ok();
        let drive = exe.as_deref().and_then(|exe| exe.ancestors().last()).map(Path::to_path_buf)
            .filter(|top| top.to_string_lossy().len() <= 3).map(|top| top.join(ROOT_NAME));
        let candidates = [env_local, known_local, drive];
        let roots = onedrive_roots();
        for refused in candidates.iter().flatten().filter(|path| in_onedrive(path, &roots)) {
            crate::log::warn(&format!("[core:folders] not using {}: it's in OneDrive", refused.display()));
        }
        let chosen = choose_root(&candidates, &roots);
        match &chosen {
            Some(path) => crate::log::info(&format!("[core:folders] Core's own files go to {} (never OneDrive)", path.display())),
            None => crate::log::warn("[core:folders] no local folder outside OneDrive was found for Core's own files"),
        }
        chosen
    }).clone()
}

pub fn captures() -> Option<PathBuf> { root().map(|root| root.join(CAPTURES)) }
pub fn tour_reports() -> Option<PathBuf> { root().map(|root| root.join(TOUR_REPORTS)) }
pub fn profiles() -> Option<PathBuf> { root().map(|root| root.join(PROFILES)) }

// ——— Windows' Documents, both ways ———

#[cfg(windows)]
pub fn known(id: &windows_sys::core::GUID) -> Option<PathBuf> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt};
    use windows_sys::Win32::{System::Com::CoTaskMemFree, UI::Shell::SHGetKnownFolderPath};
    let mut raw = std::ptr::null_mut();
    let ok = unsafe { SHGetKnownFolderPath(id, 0, std::ptr::null_mut(), &mut raw) } >= 0;
    let path = (ok && !raw.is_null()).then(|| {
        let len = (0..32768).take_while(|&i| unsafe { *raw.add(i) } != 0).count();
        PathBuf::from(OsString::from_wide(unsafe { std::slice::from_raw_parts(raw, len) }))
    });
    if !raw.is_null() { unsafe { CoTaskMemFree(raw as _) }; }
    path
}

/// Where Windows says Documents is (OneDrive may have moved it).
#[cfg(windows)]
pub fn known_documents() -> Option<PathBuf> { known(&windows_sys::Win32::UI::Shell::FOLDERID_Documents) }
#[cfg(not(windows))]
pub fn known_documents() -> Option<PathBuf> { std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Documents")) }

/// `%USERPROFILE%\Documents`, the folder Documents was before any move.
pub fn profile_documents() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE").map(|home| PathBuf::from(home).join("Documents")).filter(|path| path.is_absolute())
}

/// Pure: both, the known folder first, the same folder once.
pub fn unique(candidates: impl IntoIterator<Item = Option<PathBuf>>) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    candidates.into_iter().flatten().filter(|path| seen.insert(lower(path))).collect()
}

/// Both Documents folders, the known one first.
pub fn documents_candidates() -> Vec<PathBuf> { unique([known_documents(), profile_documents()]) }

fn has_data(dir: &Path) -> bool { std::fs::read_dir(dir).map(|mut entries| entries.next().is_some()).unwrap_or(false) }

/// Pure: which Documents folder holds an emulator's data (`relatives`, e.g. `PCSX2` or `Dolphin Emulator\GC`): the one
/// where they hold files, else the one where they exist, else the first (the known folder, where the emulator itself
/// looks). Answers the folder and why.
pub fn pick_documents(candidates: &[PathBuf], relatives: &[&str]) -> Option<(PathBuf, &'static str)> {
    if let Some(base) = best_of(candidates, relatives, has_data) { return Some((base, "it holds the data")); }
    if let Some(base) = best_of(candidates, relatives, Path::is_dir) { return Some((base, "the folder is there")); }
    candidates.first().map(|base| (base.clone(), "neither has it yet; where Windows says Documents is"))
}

/// The candidate where the most of `relatives` pass `test` (the first on a tie), if any pass.
fn best_of(candidates: &[PathBuf], relatives: &[&str], test: fn(&Path) -> bool) -> Option<PathBuf> {
    let mut best: Option<(&PathBuf, usize)> = None;
    for base in candidates {
        let n = relatives.iter().filter(|relative| test(&base.join(relative))).count();
        if n > 0 && best.is_none_or(|(_, top)| n > top) { best = Some((base, n)); }
    }
    best.map(|(base, _)| base.clone())
}

/// The Documents folder an emulator's data is in (logged once per emulator and choice).
pub fn emulator_documents(emulator: &str, relatives: &[&str]) -> Option<PathBuf> {
    let candidates = documents_candidates();
    let (chosen, why) = pick_documents(&candidates, relatives)?;
    if candidates.len() > 1 { log_once(format!("[core:folders] {emulator}: reading Documents at {} ({why})", chosen.display())); }
    Some(chosen)
}

/// An emulator's folder under Documents (`relative` like `PCSX2`), in the Documents folder that holds it.
pub fn in_emulator_documents(emulator: &str, relative: &str) -> Option<PathBuf> {
    emulator_documents(emulator, &[relative]).map(|documents| documents.join(relative))
}

// ——— Where Documents really is (tour F1) ———

/// Core 3.2.0 (tour F1): one line saying where Windows' Documents really is and whether it's in OneDrive, beside
/// `%USERPROFILE%\Documents` when that's another folder. Pure. Nothing is moved because of it (F2 waits for his yes).
pub fn documents_line(known: Option<&Path>, profile: Option<&Path>, roots: &[PathBuf]) -> String {
    let Some(known) = known.or(profile) else { return "Windows didn't say where Documents is".to_owned() };
    let mut line = format!("Windows' Documents is {} (in OneDrive: {})", known.display(), if in_onedrive(known, roots) { "yes" } else { "no" });
    if let Some(profile) = profile.filter(|profile| lower(profile) != lower(known)) {
        line.push_str(&format!("; %USERPROFILE%\\Documents is {} (in OneDrive: {})", profile.display(), if in_onedrive(profile, roots) { "yes" } else { "no" }));
    }
    line.push_str(". Nothing is moved because of it");
    line
}

/// The line for this PC (the tour report's self-checks and the start-up log).
pub fn documents_where() -> String {
    documents_line(known_documents().as_deref(), profile_documents().as_deref(), &onedrive_roots())
}

// ——— Copying the old places once ———

/// Pure: copies the files in `from` into `to` (folders too), never over a file already there, never deleting anything.
/// Answers (copied, already there, failed).
pub fn copy_missing(from: &Path, to: &Path) -> (usize, usize, usize) {
    let mut counts = (0, 0, 0);
    let mut stack = vec![(from.to_path_buf(), to.to_path_buf(), 0usize)];
    let mut seen = 0usize;
    while let Some((source, target, depth)) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&source) else { counts.2 += 1; continue };
        if std::fs::create_dir_all(&target).is_err() { counts.2 += 1; continue; }
        for entry in entries.flatten() {
            seen += 1;
            if seen > 5000 { return counts; }
            let (path, into) = (entry.path(), target.join(entry.file_name()));
            match entry.file_type() {
                Ok(kind) if kind.is_dir() && depth < 6 => stack.push((path, into, depth + 1)),
                Ok(kind) if kind.is_file() => {
                    if into.exists() { counts.1 += 1; continue; }
                    let part = into.with_extension(format!("{}core-copy", into.extension().map(|e| format!("{}.", e.to_string_lossy())).unwrap_or_default()));
                    match std::fs::copy(&path, &part).and_then(|_| std::fs::rename(&part, &into)) {
                        Ok(()) => counts.0 += 1,
                        Err(_) => { let _ = std::fs::remove_file(&part); counts.2 += 1; }
                    }
                }
                _ => {}
            }
        }
    }
    counts
}

fn copied_note(root: &Path) -> Vec<String> {
    std::fs::read(root.join(COPIED_NOTE)).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}

fn note_copied(root: &Path, key: &str) {
    let mut done = copied_note(root);
    if done.iter().any(|item| item == key) { return; }
    done.push(key.to_owned());
    let path = root.join(COPIED_NOTE);
    let part = root.join(format!("{COPIED_NOTE}.tmp"));
    let Ok(text) = serde_json::to_vec_pretty(&done) else { return };
    if std::fs::create_dir_all(root).is_ok() && std::fs::write(&part, text).is_ok() { let _ = std::fs::rename(&part, &path); }
}

/// Old places (under either Documents) that hold something, for a relative path like `Core tour reports`.
pub fn old_places(relative: &str) -> Vec<PathBuf> {
    documents_candidates().into_iter().map(|documents| documents.join(relative)).filter(|dir| has_data(dir)).collect()
}

/// Copies one old place into its new folder, once (a copy that failed is tried again next start).
fn copy_once(root: &Path, key: &str, relative: &str, to: &Path) {
    if copied_note(root).iter().any(|item| item == key) { return; }
    let mut failed = 0;
    for from in old_places(relative) {
        if inside(to, &from) || inside(&from, to) { continue; }
        let (copied, there, bad) = copy_missing(&from, to);
        failed += bad;
        crate::log::info(&format!("[core:folders] copied {} ({copied} copied, {there} already there{}) to {}; the old place is kept and still read",
            from.display(), if bad > 0 { format!(", {bad} couldn't be read") } else { String::new() }, to.display()));
    }
    if failed == 0 { note_copied(root, key); }
}

/// Once per start, off the main thread: copies the old places Core wrote to (Documents\Core tour reports and
/// Documents\Core\Profiles) into Core's own folder. Captures aren't copied: Core's old default was Game Bar's own folder,
/// which it still reads in place, and a copy would show every capture twice.
pub fn start() {
    let _ = std::thread::Builder::new().name("core-folders".into()).spawn(|| {
        crate::log::info(&format!("[core:folders] {}", documents_where())); // Core 3.2.0 (tour F1)
        let Some(root) = root() else { return };
        if let Some(to) = tour_reports() { copy_once(&root, "tour-reports", OLD_TOUR_REPORTS, &to); }
        if let Some(to) = profiles() { copy_once(&root, "profiles", OLD_PROFILES, &to); }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("core-folders-{name}-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_onedrive_looking_path_is_refused() {
        let none: Vec<PathBuf> = Vec::new();
        assert!(in_onedrive(Path::new(r"C:\Users\vonn\OneDrive\Documents\Core tour reports"), &none));
        assert!(in_onedrive(Path::new(r"C:\Users\vonn\OneDrive - Contoso\Videos\Captures"), &none));
        assert!(in_onedrive(Path::new(r"C:\Users\vonn\onedrive-personal\Pictures"), &none));
        assert!(in_onedrive(Path::new("/home/vonn/OneDrive/Documents"), &none));
        assert!(!in_onedrive(Path::new(r"C:\Users\vonn\AppData\Local\Core\Captures"), &none));
        assert!(!in_onedrive(Path::new(r"D:\Games\OneDriveless\x"), &none), "only OneDrive's own folder names");
        // OneDrive moved somewhere with another name: Windows' OneDrive variables still say where it is.
        let roots = vec![PathBuf::from(r"E:\Cloud\Mine")];
        assert!(in_onedrive(Path::new(r"E:\Cloud\Mine\Documents"), &roots));
        assert!(in_onedrive(Path::new(r"e:/cloud/mine"), &roots));
        assert!(!in_onedrive(Path::new(r"E:\Cloud\Mine2\Documents"), &roots));
    }

    #[test]
    fn documents_line_says_where_and_whether_onedrive() {
        let roots = vec![PathBuf::from(r"C:\Users\vonn\OneDrive")];
        let moved = documents_line(Some(Path::new(r"C:\Users\vonn\OneDrive\Documents")), Some(Path::new(r"C:\Users\vonn\Documents")), &roots);
        assert!(moved.starts_with(r"Windows' Documents is C:\Users\vonn\OneDrive\Documents (in OneDrive: yes)"), "{moved}");
        assert!(moved.contains(r"%USERPROFILE%\Documents is C:\Users\vonn\Documents (in OneDrive: no)"), "{moved}");
        assert!(moved.ends_with("Nothing is moved because of it"));
        let home = documents_line(Some(Path::new(r"C:\Users\vonn\Documents")), Some(Path::new(r"c:/users/vonn/documents")), &roots);
        assert_eq!(home, r"Windows' Documents is C:\Users\vonn\Documents (in OneDrive: no). Nothing is moved because of it");
        assert_eq!(documents_line(None, None, &roots), "Windows didn't say where Documents is");
    }

    #[test]
    fn the_root_is_never_in_onedrive() {
        let roots = vec![PathBuf::from(r"C:\Users\vonn\OneDrive")];
        let chosen = choose_root(&[Some(PathBuf::from(r"C:\Users\vonn\OneDrive\AppData\Core")), None,
            Some(PathBuf::from(r"C:\Users\vonn\AppData\Local\Core"))], &roots);
        assert_eq!(chosen, Some(PathBuf::from(r"C:\Users\vonn\AppData\Local\Core")));
        assert_eq!(choose_root(&[Some(PathBuf::from(r"C:\Users\vonn\OneDrive\Core"))], &roots), None);
        assert_eq!(choose_root(&[Some(PathBuf::from("relative\\Core"))], &roots), None);
        // On the build machine the real choice is a full path outside OneDrive, if there is one.
        if let Some(root) = root() { assert!(root.is_absolute() && !is_onedrive(&root)); }
    }

    #[test]
    fn documents_are_listed_once_known_first() {
        let list = unique([Some(PathBuf::from(r"C:\Users\v\OneDrive\Documents")), Some(PathBuf::from(r"C:\Users\v\Documents")),
            Some(PathBuf::from(r"c:\users\v\onedrive\documents\"))]);
        assert_eq!(list, vec![PathBuf::from(r"C:\Users\v\OneDrive\Documents"), PathBuf::from(r"C:\Users\v\Documents")]);
    }

    #[test]
    fn the_documents_folder_with_the_data_wins() {
        let known = scratch("known");
        let profile = scratch("profile");
        let candidates = vec![known.clone(), profile.clone()];
        // Neither has it: the known folder, where the emulator looks.
        assert_eq!(pick_documents(&candidates, &["PCSX2"]).map(|(path, _)| path), Some(known.clone()));
        // Only the old profile folder has PCSX2's memory cards: that one.
        std::fs::create_dir_all(profile.join("PCSX2").join("memcards")).unwrap();
        assert_eq!(pick_documents(&candidates, &["PCSX2"]).map(|(path, _)| path), Some(profile.clone()));
        // An empty PCSX2 folder in the known one doesn't beat one with files.
        std::fs::create_dir_all(known.join("PCSX2")).unwrap();
        assert_eq!(pick_documents(&candidates, &["PCSX2"]).map(|(path, _)| path), Some(profile.clone()));
        // Both hold data: the known folder (first).
        std::fs::write(known.join("PCSX2").join("PCSX2.ini"), "x").unwrap();
        assert_eq!(pick_documents(&candidates, &["PCSX2"]).map(|(path, _)| path), Some(known.clone()));
        let _ = std::fs::remove_dir_all(known);
        let _ = std::fs::remove_dir_all(profile);
    }

    #[test]
    fn copying_never_overwrites_or_deletes() {
        let from = scratch("from");
        let to = scratch("to");
        std::fs::write(from.join("a.zip"), "old a").unwrap();
        std::fs::create_dir_all(from.join("sub")).unwrap();
        std::fs::write(from.join("sub").join("b.json"), "b").unwrap();
        std::fs::write(to.join("a.zip"), "new a").unwrap();
        assert_eq!(copy_missing(&from, &to), (1, 1, 0));
        assert_eq!(std::fs::read_to_string(to.join("a.zip")).unwrap(), "new a", "never over a file already there");
        assert_eq!(std::fs::read_to_string(to.join("sub").join("b.json")).unwrap(), "b");
        assert!(from.join("a.zip").is_file() && from.join("sub").join("b.json").is_file(), "the old place is kept");
        assert_eq!(copy_missing(&from, &to), (0, 2, 0), "a second run copies nothing");
        let _ = std::fs::remove_dir_all(from);
        let _ = std::fs::remove_dir_all(to);
    }
}
