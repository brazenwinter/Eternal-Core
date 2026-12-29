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

/// Total bytes of a file, or of every file in a folder.
fn bytes_of(path: &Path) -> u64 {
    let Ok(meta) = std::fs::symlink_metadata(path) else { return 0 };
    if !meta.is_dir() { return meta.len(); }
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

/// Core 3.4.0 (code check 7): what goes to the Recycle Bin must be able to go there. Windows deletes for good, with no
/// error, anything on a drive without a bin (a network share, a removable drive) or bigger than the bin holds. So: a
/// fixed drive only (as captures.rs checks), the bin's size for that drive read first when Windows keeps one, and
/// "warn before deleting for good" as the last safeguard, so Windows asks instead of erasing.
#[cfg(windows)]
pub(crate) fn to_recycle_bin(files: &[PathBuf]) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{GetDriveTypeW, GetVolumeNameForVolumeMountPointW, GetVolumePathNameW};
    use windows_sys::Win32::UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FOF_WANTNUKEWARNING, FO_DELETE, SHFILEOPSTRUCTW};
    const DRIVE_FIXED: u32 = 3;
    let files: Vec<&PathBuf> = files.iter().filter(|path| path.exists()).collect();
    if files.is_empty() { return Ok(()); }
    let sizes: Vec<(PathBuf, u64)> = files.iter().map(|file| ((*file).clone(), bytes_of(file))).collect();
    // Per drive: what's going there, then its bin's size where Windows says.
    let mut per_volume: Vec<(Vec<u16>, u64)> = Vec::new();
    for file in &files {
        let wide: Vec<u16> = file.as_os_str().encode_wide().chain([0]).collect();
        let mut volume = [0u16; 261];
        if unsafe { GetVolumePathNameW(wide.as_ptr(), volume.as_mut_ptr(), volume.len() as u32) } == 0
            || unsafe { GetDriveTypeW(volume.as_ptr()) } != DRIVE_FIXED {
            crate::log::warn(&format!("[core:files] {} is on a drive without a Recycle Bin; left where it is", file.display()));
            return Err("That drive has no Recycle Bin, so Core leaves the files where they are".into());
        }
        let end = volume.iter().position(|c| *c == 0).unwrap_or(volume.len());
        let key = volume[..end].to_vec();
        let size = bytes_of(file);
        match per_volume.iter_mut().find(|(known, _)| *known == key) { Some(slot) => slot.1 += size, None => per_volume.push((key, size)) }
    }
    for (volume, size) in &per_volume {
        let mut root: Vec<u16> = volume.clone();
        root.push(0);
        let mut name = [0u16; 64];
        if unsafe { GetVolumeNameForVolumeMountPointW(root.as_ptr(), name.as_mut_ptr(), name.len() as u32) } == 0 { continue; }
        let end = name.iter().position(|c| *c == 0).unwrap_or(name.len());
        let text = String::from_utf16_lossy(&name[..end]);
        let Some(guid) = text.split('{').nth(1).and_then(|rest| rest.split('}').next()) else { continue };
        let key = format!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket\Volume\{{{guid}}}");
        let Ok(bin) = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(key) else { continue };
        if bin.get_value::<u32, _>("NukeOnDelete").is_ok_and(|on| on != 0) {
            return Err("The Recycle Bin is turned off for that drive, so Core leaves the files where they are".into());
        }
        if let Ok(megabytes) = bin.get_value::<u32, _>("MaxCapacity") {
            if *size > u64::from(megabytes) * 1024 * 1024 {
                crate::log::warn(&format!("[core:files] {} MB won't fit in the Recycle Bin ({megabytes} MB); left where it is", size / 1_048_576));
                return Err("It's bigger than the Recycle Bin holds, so Core leaves it where it is".into());
            }
        }
    }
    // A list of names, each ending in a zero, the list ending in another.
    let mut from: Vec<u16> = Vec::new();
    for file in &files {
        from.extend(file.as_os_str().encode_wide());
        from.push(0);
    }
    from.push(0);
    let mut operation: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
    operation.wFunc = FO_DELETE as _;
    operation.pFrom = from.as_ptr();
    operation.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI | FOF_WANTNUKEWARNING) as _;
    let result = unsafe { SHFileOperationW(&mut operation) };
    if result != 0 { return Err(format!("Windows couldn't move it to the Recycle Bin (code {result})")); }
    if operation.fAnyOperationsAborted != 0 { return Err("Windows stopped moving it to the Recycle Bin".into()); }
    // Core 3.5.0 (drawing 51): noted, so emptying the bin can say what Core put there.
    super::recycled::note(&sizes);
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
        // Core 3.4.0 (code check note N0185): a playlist's discs bring their own tracks too (an .m3u of .cue sheets).
        let mut found: Vec<PathBuf> = vec![path.clone()];
        for sheet in companions(&path) {
            let tracks = companions(&sheet);
            found.push(sheet);
            found.extend(tracks);
        }
        for file in found {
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
