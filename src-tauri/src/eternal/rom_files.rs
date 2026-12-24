//! Core 1.4.0: Uninstall on a ROM (Vonn's 1.3.0 tour: "Make remove say install on roms, both should be in
//! options with a red icon"). The ROM's files go to the Windows Recycle Bin, never deleted outright, so an
//! Uninstall can always be taken back; RomM keeps its own copy, and Install brings the game back.
//! Only game files are moved: a cue sheet's, GDI's or playlist's tracks beside it go with it; programs and
//! anything that isn't a file are refused.

use std::path::{Path, PathBuf};

const REFUSED: [&str; 10] = ["exe", "dll", "bat", "cmd", "lnk", "msi", "ps1", "sys", "com", "scr"];

fn game_file(path: &Path) -> bool {
    path.is_absolute() && path.is_file()
        && path.extension().and_then(|ext| ext.to_str()).is_none_or(|ext| !REFUSED.iter().any(|bad| ext.eq_ignore_ascii_case(bad)))
}

/// The files a sheet names beside it: a .cue's FILE lines, a .gdi's track files, an .m3u's entries.
fn companions(path: &Path) -> Vec<PathBuf> {
    let Some(ext) = path.extension().and_then(|ext| ext.to_str()).map(str::to_ascii_lowercase) else { return Vec::new() };
    if !["cue", "gdi", "m3u"].contains(&ext.as_str()) { return Vec::new(); }
    let Some(folder) = path.parent() else { return Vec::new() };
    let Ok(text) = std::fs::read_to_string(path) else { return Vec::new() };
    let mut out = Vec::new();
    for line in text.lines().take(200) {
        let line = line.trim();
        let name = match ext.as_str() {
            "cue" => line.strip_prefix("FILE ").and_then(|rest| {
                let rest = rest.trim();
                if let Some(quoted) = rest.strip_prefix('"') { quoted.split('"').next() } else { rest.split_whitespace().next() }
            }).map(str::to_owned),
            "gdi" => {
                // "1 0 4 2352 track01.bin 0" or a quoted name.
                if let Some(start) = line.find('"') { line[start + 1..].split('"').next().map(str::to_owned) }
                else { line.split_whitespace().nth(4).map(str::to_owned) }
            }
            _ => (!line.is_empty() && !line.starts_with('#')).then(|| line.to_owned()),
        };
        let Some(name) = name else { continue };
        // Only files in the same folder or below it: never a path that climbs out.
        if name.contains("..") || Path::new(&name).is_absolute() { continue; }
        let file = folder.join(&name);
        if game_file(&file) && !out.contains(&file) { out.push(file); }
    }
    out
}

#[cfg(windows)]
pub(crate) fn to_recycle_bin(files: &[PathBuf]) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE, SHFILEOPSTRUCTW};
    // A list of names, each ending in a zero, the list ending in another.
    let mut from: Vec<u16> = Vec::new();
    for file in files {
        from.extend(file.as_os_str().encode_wide());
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
pub(crate) fn to_recycle_bin(_files: &[PathBuf]) -> Result<(), String> { Err("Only on Windows".into()) }

/// Moves a ROM's files (and the tracks its sheet names) to the Recycle Bin. The number of files moved.
pub fn recycle(paths: &[String]) -> Result<usize, String> {
    let mut files: Vec<PathBuf> = Vec::new();
    for path in paths.iter().take(16) {
        let path = PathBuf::from(path);
        if !game_file(&path) { continue; }
        for file in std::iter::once(path.clone()).chain(companions(&path)) {
            if !files.contains(&file) { files.push(file); }
        }
    }
    if files.is_empty() { return Err("The game's file isn't on this PC".into()); }
    to_recycle_bin(&files)?;
    crate::log::info(&format!("[core] rom uninstall: {} file(s) moved to the Recycle Bin", files.len()));
    Ok(files.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn programs_are_never_game_files() {
        let dir = std::env::temp_dir().join(format!("core-rom-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let rom = dir.join("game.sfc");
        let program = dir.join("game.exe");
        std::fs::write(&rom, b"x").unwrap();
        std::fs::write(&program, b"x").unwrap();
        assert!(game_file(&rom));
        assert!(!game_file(&program));
        let cue = dir.join("disc.cue");
        std::fs::write(&cue, "FILE \"disc (Track 1).bin\" BINARY\nFILE \"../escape.bin\" BINARY\n").unwrap();
        std::fs::write(dir.join("disc (Track 1).bin"), b"x").unwrap();
        assert_eq!(companions(&cue), vec![dir.join("disc (Track 1).bin")]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
