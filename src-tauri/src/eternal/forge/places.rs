//! Where Forge keeps things (spec, "Files and settings Core keeps"):
//! records and patched ROMs in %LOCALAPPDATA%\Core\Forge, staged mods and replaced originals on the game's own
//! drive in `<drive>:\Core\Forge\<game>`, so placing a mod is a hardlink and never a second copy.

use std::path::{Path, PathBuf};

/// %LOCALAPPDATA%\Core\Forge.
pub fn root() -> PathBuf {
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    local.join("Core").join("Forge")
}

/// The records file. JSON, named as the spec names it (Core has no SQLite here).
pub fn records() -> PathBuf { root().join("forge.db") }
pub fn downloads() -> PathBuf { root().join("downloads") }
pub fn cache() -> PathBuf { root().join("cache") }
pub fn patched() -> PathBuf { root().join("patched") }
pub fn saves() -> PathBuf { root().join("saves") }
pub fn riivolution() -> PathBuf { root().join("riivolution") }

/// A folder name from a game's or mod's name: letters, digits, spaces, dashes and dots, at most 60 characters.
pub fn safe_name(text: &str) -> String {
    let cleaned: String = text.chars()
        .map(|ch| if ch.is_alphanumeric() || " -_.()".contains(ch) { ch } else { ' ' })
        .collect::<String>()
        .split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed: String = cleaned.trim_matches(['.', ' ']).chars().take(60).collect();
    if trimmed.is_empty() { "Game".into() } else { trimmed }
}

/// `<drive>:\Core\Forge\<game>` for a game folder on a drive letter; Forge's own folder otherwise.
pub fn staging_root(game_dir: &Path, game_name: &str) -> PathBuf {
    let text = game_dir.to_string_lossy();
    let bytes = text.as_bytes();
    let name = safe_name(game_name);
    if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && matches!(bytes[2], b'\\' | b'/') {
        let drive = &text[..2];
        return PathBuf::from(format!("{drive}\\")).join("Core").join("Forge").join(name);
    }
    root().join("staging").join(name)
}

pub fn originals(staging: &Path) -> PathBuf { staging.join("_originals") }

/// A game-relative path as Forge stores it: forward slashes, no leading slash, every part plain.
pub fn clean_rel(rel: &str) -> Option<String> {
    let parts: Vec<&str> = rel.split(['/', '\\']).filter(|part| !part.is_empty() && *part != ".").collect();
    if parts.is_empty() || parts.iter().any(|part| *part == ".." || part.contains(':') || part.chars().any(|c| c.is_control() || "<>\"|?*".contains(c))) {
        return None;
    }
    Some(parts.join("/"))
}

/// The key a game-relative path is compared by (Windows paths ignore case).
pub fn key(rel: &str) -> String { rel.to_lowercase() }

pub fn join(base: &Path, rel: &str) -> PathBuf {
    let mut path = base.to_path_buf();
    for part in rel.split('/') { path.push(part); }
    path
}

/// Total bytes of the files under a folder.
pub fn folder_bytes(path: &Path) -> u64 {
    let mut total = 0;
    let mut stack = vec![path.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_symlink() { continue; }
            if kind.is_dir() { stack.push(entry.path()); } else { total += entry.metadata().map(|meta| meta.len()).unwrap_or(0); }
        }
    }
    total
}

/// Every file under `dir`, as paths relative to it (forward slashes).
pub fn files_under(dir: &Path) -> Vec<String> {
    let mut out = Vec::new();
    let mut stack = vec![(dir.to_path_buf(), String::new())];
    while let Some((folder, prefix)) = stack.pop() {
        for entry in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_symlink() { continue; }
            let name = entry.file_name().to_string_lossy().into_owned();
            let rel = if prefix.is_empty() { name } else { format!("{prefix}/{name}") };
            if kind.is_dir() { stack.push((entry.path(), rel)); } else { out.push(rel); }
            if out.len() > 200_000 { return out; }
        }
    }
    out
}

/// Seconds since 1970 of a file's last change.
pub fn modified(path: &Path) -> i64 {
    std::fs::metadata(path).and_then(|meta| meta.modified()).ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |elapsed| elapsed.as_secs() as i64)
}

/// Moves files or folders Forge made to the Recycle Bin (never an outright delete), so a mistake can be undone.
#[cfg(windows)]
pub fn to_recycle_bin(paths: &[PathBuf]) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE, SHFILEOPSTRUCTW};
    let existing: Vec<&PathBuf> = paths.iter().filter(|path| path.exists()).collect();
    if existing.is_empty() { return Ok(()); }
    let mut from: Vec<u16> = Vec::new();
    for path in existing {
        from.extend(path.as_os_str().encode_wide());
        from.push(0);
    }
    from.push(0);
    let mut operation: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
    operation.wFunc = FO_DELETE as _;
    operation.pFrom = from.as_ptr();
    operation.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI) as _;
    let result = unsafe { SHFileOperationW(&mut operation) };
    if result != 0 { return Err(format!("Windows couldn't move it to the Recycle Bin (code {result})")); }
    if operation.fAnyOperationsAborted != 0 { return Err("Windows stopped moving it to the Recycle Bin".into()); }
    Ok(())
}

#[cfg(not(windows))]
pub fn to_recycle_bin(_paths: &[PathBuf]) -> Result<(), String> { Err("Only on Windows".into()) }

/// FNV-1a of a small file (Forge's records keep a hash for files under 8 MB; size and date cover the rest).
pub fn small_hash(path: &Path) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    if meta.len() > 8 * 1024 * 1024 { return None; }
    let bytes = std::fs::read(path).ok()?;
    let mut hash = 0xcbf29ce484222325u64;
    for byte in bytes { hash = (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3); }
    Some(format!("{hash:016x}"))
}

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |elapsed| elapsed.as_secs() as i64)
}

/// A short id: a slug of the name and four hex digits.
pub fn new_id(name: &str) -> String {
    let slug: String = name.to_lowercase().chars().map(|ch| if ch.is_ascii_alphanumeric() { ch } else { '-' }).collect();
    let slug: String = slug.split('-').filter(|part| !part.is_empty()).collect::<Vec<_>>().join("-").chars().take(40).collect();
    let mut random = [0u8; 2];
    let _ = getrandom::getrandom(&mut random);
    format!("{}-{:02x}{:02x}", if slug.is_empty() { "mod" } else { slug.as_str() }, random[0], random[1])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn relative_paths_never_climb() {
        assert_eq!(clean_rel("Data\\meshes/x.nif").as_deref(), Some("Data/meshes/x.nif"));
        assert!(clean_rel("../x").is_none());
        assert!(clean_rel("C:/x").is_none());
        assert_eq!(staging_root(Path::new(r"D:\SteamLibrary\steamapps\common\Skyrim"), "Skyrim: SE"), PathBuf::from(r"D:\Core\Forge\Skyrim SE"));
    }
}
