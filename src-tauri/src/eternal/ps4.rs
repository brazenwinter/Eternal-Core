//! Core 3.1.0 ("Add PS4 to 3.1.0", 23 Dec 2026): PlayStation 4 games through shadPS4.
//!
//! - What a PS4 game is on disk: a folder (CUSA00001 and the like) holding `eboot.bin`, a PS4 executable (its SELF
//!   header, or a decrypted x86-64 ELF), and `sce_sys/param.sfo` with the title. Updates (category `gp`) and add-ons
//!   (`ac`) are folders of their own and aren't games. Aster's scans call `folder_game` for every folder they walk
//!   (rom_discovery.rs, emulators.rs `scan`), ahead of the Vita check, so a PS4 folder is never taken for a Vita one.
//! - The game starts as `shadPS4.exe -f true -g <eboot.bin>` (src/emulator.ts), which is also what shadps4_trophies.rs
//!   reads back: a custom game started by shadPS4.exe with its boot file.
//! - shadPS4 keeps its data in a `user` folder beside it when that folder exists (Core's own install makes one), else in
//!   %APPDATA%\shadPS4. Its firmware modules go in that data folder's `sys_modules` (README: dumped from his own PS4).
//! - `ps4_setup` (after Core installs shadPS4): picks his PS4 game folder (shadPS4's own install folders first, then the
//!   emulation root's `ps4`, else `%LOCALAPPDATA%\Core\PS4 Games`), makes it and `sys_modules`, and tells shadPS4 about
//!   the game folder with its own `--add-game-folder` (hidden, once).
//! Logs `[core:ps4]`. Nothing here has met a real PS4 game yet: he has none on his RomM (23 Dec).

use serde::Serialize;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

fn log(line: &str) { crate::log::info(&format!("[core:ps4] {line}")); }

/// The firmware modules shadPS4's README lists (it loads these from `sys_modules` when they're there).
pub(crate) const MODULES: &[&str] = &[
    "libSceAt9Enc.sprx", "libSceAudiodec.sprx", "libSceAudiodecCpu.sprx", "libSceAudiodecCpuDdp.sprx",
    "libSceAudiodecCpuDtsHdLbr.sprx", "libSceAudiodecCpuHevag.sprx", "libSceAudiodecCpuM4aac.sprx", "libSceAvPlayer.sprx",
    "libSceAvPlayerStreaming.sprx", "libSceBeisobmf.sprx", "libSceBemp2sys.sprx", "libSceCesCs.sprx", "libSceFont.sprx",
    "libSceFontFt.sprx", "libSceFreeTypeOl.sprx", "libSceFreeTypeOptOl.sprx", "libSceFreeTypeOt.sprx", "libSceJpegDec.sprx",
    "libSceJpegEnc.sprx", "libSceJson.sprx", "libSceJson2.sprx", "libSceLibcInternal.sprx", "libSceNgs2.sprx",
    "libScePngEnc.sprx", "libScePsmKitSystem.sprx", "libSceRtc.sprx", "libSceRudp.sprx", "libSceSystemGesture.sprx",
    "libSceUlt.sprx", "libSceWkFontConfig.sprx", "libSceXml.sprx", "libSceDepth.sprx", "libScePadTracker.sprx", "libSceMoveTracker.sprx",
];

/// The ones most games stop without, named first when some are missing.
const MOST_NEEDED: &[&str] = &["libSceLibcInternal.sprx", "libSceNgs2.sprx", "libSceFont.sprx", "libSceJson.sprx", "libSceUlt.sprx", "libSceRtc.sprx"];

/// A PS4 executable: the SELF header (fake-signed too), or a decrypted ELF for x86-64.
pub(crate) fn ps4_executable(header: &[u8]) -> bool {
    if header.len() >= 4 && header[..4] == [0x4F, 0x15, 0x3D, 0x1D] { return true; }
    header.len() >= 20 && header[..4] == *b"\x7FELF" && header[4] == 2 && u16::from_le_bytes([header[18], header[19]]) == 0x3E
}

/// PARAM.SFO's CATEGORY for a game: "gd" (and its variants); "gp" is an update, "ac" an add-on.
pub(crate) fn playable_category(category: Option<&str>) -> bool {
    category.is_none_or(|category| category.trim().to_ascii_lowercase().starts_with("gd"))
}

fn child(dir: &Path, name: &str) -> Option<PathBuf> {
    fs::read_dir(dir).ok()?.flatten().map(|entry| entry.path())
        .find(|path| path.file_name().is_some_and(|file| file.to_string_lossy().eq_ignore_ascii_case(name)))
}

fn head(path: &Path, max: usize) -> Option<Vec<u8>> {
    let mut data = Vec::new();
    fs::File::open(path).ok()?.take(max as u64).read_to_end(&mut data).ok()?;
    Some(data)
}

/// A PS4 game folder: its `eboot.bin` (as Aster keeps the path) and title. None for anything else, updates and add-ons
/// included.
pub(crate) fn folder_game(dir: &Path) -> Option<(PathBuf, String, Option<Vec<u8>>)> {
    let eboot = child(dir, "eboot.bin").filter(|path| path.is_file())?;
    if !ps4_executable(&head(&eboot, 64)?) { return None; }
    let sfo = child(dir, "sce_sys").and_then(|sys| child(&sys, "param.sfo")).and_then(|path| {
        let bytes = head(&path, 65_536)?;
        (bytes.len() < 65_536).then_some(bytes)
    });
    let category = sfo.as_deref().and_then(|bytes| crate::emulators::ps3_text(bytes, b"CATEGORY"));
    if !playable_category(category.as_deref()) { return None; }
    let title = sfo.as_deref().and_then(|bytes| crate::emulators::ps3_text(bytes, b"TITLE")).filter(|title| !title.is_empty())
        .unwrap_or_else(|| dir.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default());
    Some((eboot, title, sfo))
}

/// shadPS4's data folder for an executable: `user` beside it, else %APPDATA%\shadPS4.
pub(crate) fn data_folder(executable: &Path) -> Option<PathBuf> {
    let portable = executable.parent()?.join("user");
    if portable.is_dir() { return Some(portable); }
    std::env::var_os("APPDATA").map(|base| PathBuf::from(base).join("shadPS4"))
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Modules { pub folder: Option<String>, pub found: usize, pub missing: Vec<String> }

pub(crate) fn modules(executable: &Path) -> Modules {
    let Some(folder) = data_folder(executable).map(|data| data.join("sys_modules")) else { return Modules::default() };
    let present: Vec<String> = fs::read_dir(&folder).into_iter().flatten().flatten()
        .map(|entry| entry.file_name().to_string_lossy().to_ascii_lowercase()).collect();
    let mut missing: Vec<String> = MODULES.iter().filter(|name| !present.contains(&name.to_ascii_lowercase())).map(|name| name.to_string()).collect();
    missing.sort_by_key(|name| !MOST_NEEDED.contains(&name.as_str()));
    Modules { folder: Some(folder.to_string_lossy().into_owned()), found: MODULES.len() - missing.len(), missing }
}

/// Readiness (readiness.rs): the line when firmware modules are missing, or None when all are there.
pub(crate) fn module_gap(modules: &Modules) -> Option<String> {
    if modules.missing.is_empty() { return None; }
    let total = MODULES.len();
    Some(if modules.found == 0 {
        format!("Needs its firmware modules ({total} files from your own PS4) in shadPS4's sys_modules folder")
    } else {
        format!("{} of {total} firmware modules missing, {} first", modules.missing.len(), modules.missing[0])
    })
}

/// The game folders shadPS4's own settings list (`installDirs` in user\config.toml), read as plain text.
pub(crate) fn install_dirs(config: &str) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut inside = false;
    for line in config.lines() {
        let line = line.trim();
        if line.starts_with("installDirs") || line.starts_with("install_dirs") { inside = true; }
        if !inside { continue; }
        let mut rest = line;
        while let Some(start) = rest.find(['"', '\'']) {
            let quote = &rest[start..start + 1];
            let after = &rest[start + 1..];
            let Some(end) = after.find(quote) else { break };
            let value = after[..end].replace("\\\\", "\\");
            if !value.is_empty() { out.push(PathBuf::from(value)); }
            rest = &after[end + 1..];
        }
        if line.contains(']') && !line.contains("[[") { inside = false; }
    }
    out
}

fn config_dirs(executable: &Path) -> Vec<PathBuf> {
    data_folder(executable).and_then(|data| fs::read_to_string(data.join("config.toml")).ok())
        .map(|text| install_dirs(&text)).unwrap_or_default()
}

/// emulators.rs discovery: the folders shadPS4 already reads, for its row in Settings and the refresh.
pub(crate) fn known_game_folders(executable: &Path) -> Vec<PathBuf> {
    config_dirs(executable).into_iter().filter(|dir| dir.is_absolute()).collect()
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Setup { pub folder: Option<String>, pub modules: Modules, pub told_shadps4: bool }

fn pick_folder(executable: &Path, emulation_root: Option<&str>) -> Option<PathBuf> {
    if let Some(dir) = known_game_folders(executable).into_iter().find(|dir| dir.is_dir()) { return Some(dir); }
    if let Some(root) = emulation_root.map(str::trim).filter(|root| !root.is_empty() && Path::new(root).is_absolute()) {
        return Some(Path::new(root).join("ps4"));
    }
    std::env::var_os("LOCALAPPDATA").map(|base| PathBuf::from(base).join("Core").join("PS4 Games"))
}

fn add_game_folder(executable: &Path, folder: &Path) -> bool {
    let mut command = std::process::Command::new(executable);
    command.arg("--add-game-folder").arg(folder);
    if let Some(dir) = executable.parent() { command.current_dir(dir); }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let Ok(mut child) = command.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn()
        else { return false };
    // It saves the folder and exits; never left running.
    for _ in 0..100 {
        if let Ok(Some(status)) = child.try_wait() { return status.success(); }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    let _ = child.kill();
    false
}

/// After shadPS4 is installed (one press in Settings or on a console's row): his PS4 game folder and sys_modules.
pub(crate) fn setup(executable: &Path, emulation_root: Option<&str>) -> Setup {
    let Some(folder) = pick_folder(executable, emulation_root) else { return Setup::default() };
    if let Err(error) = fs::create_dir_all(&folder) { crate::log::warn(&format!("[core:ps4] couldn't make the game folder ({error})")); }
    if let Some(data) = data_folder(executable) { let _ = fs::create_dir_all(data.join("sys_modules")); }
    let known = known_game_folders(executable).iter().any(|dir| crate::emulators::emulation_path_key(&dir.to_string_lossy())
        == crate::emulators::emulation_path_key(&folder.to_string_lossy()));
    let told = known || (executable.is_file() && add_game_folder(executable, &folder));
    let modules = modules(executable);
    log(&format!("set up: games in {} ({}), firmware modules {} of {}", folder.display(),
        if known { "shadPS4 already had it" } else if told { "shadPS4 told" } else { "shadPS4 not told; Core still scans it" },
        modules.found, MODULES.len()));
    Setup { folder: Some(folder.to_string_lossy().into_owned()), modules, told_shadps4: told }
}

#[tauri::command]
pub async fn ps4_setup(executable: String, emulation_root: Option<String>) -> Setup {
    tauri::async_runtime::spawn_blocking(move || setup(Path::new(&executable), emulation_root.as_deref())).await.unwrap_or_default()
}

#[tauri::command]
pub async fn ps4_modules(executable: String) -> Modules {
    tauri::async_runtime::spawn_blocking(move || modules(Path::new(&executable))).await.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sfo(pairs: &[(&str, &str)]) -> Vec<u8> {
        // A minimal PSF: header, index, keys, values (utf-8, format 0x0204).
        let mut keys = Vec::new();
        let mut values = Vec::new();
        let mut index = Vec::new();
        for (key, value) in pairs {
            let key_at = keys.len() as u16;
            keys.extend_from_slice(key.as_bytes());
            keys.push(0);
            let data_at = values.len() as u32;
            let mut data = value.as_bytes().to_vec();
            data.push(0);
            let len = data.len() as u32;
            values.extend_from_slice(&data);
            index.extend_from_slice(&key_at.to_le_bytes());
            index.extend_from_slice(&0x0204u16.to_le_bytes());
            index.extend_from_slice(&len.to_le_bytes());
            index.extend_from_slice(&len.to_le_bytes());
            index.extend_from_slice(&data_at.to_le_bytes());
        }
        let keys_at = 20 + index.len() as u32;
        let values_at = keys_at + keys.len() as u32;
        let mut out = b"\0PSF".to_vec();
        out.extend_from_slice(&0x0101u32.to_le_bytes());
        out.extend_from_slice(&keys_at.to_le_bytes());
        out.extend_from_slice(&values_at.to_le_bytes());
        out.extend_from_slice(&(pairs.len() as u32).to_le_bytes());
        out.extend(index);
        out.extend(keys);
        out.extend(values);
        out
    }

    fn game(dir: &Path, eboot: &[u8], pairs: &[(&str, &str)]) {
        fs::create_dir_all(dir.join("sce_sys")).unwrap();
        fs::write(dir.join("eboot.bin"), eboot).unwrap();
        fs::write(dir.join("sce_sys").join("param.sfo"), sfo(pairs)).unwrap();
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("core-ps4-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    const SELF: &[u8] = &[0x4F, 0x15, 0x3D, 0x1D, 0, 1, 1, 0x12, 1, 2, 0, 0];

    #[test]
    fn a_ps4_folder_is_a_game_with_its_title() {
        let dir = scratch("game").join("CUSA00001");
        game(&dir, SELF, &[("CATEGORY", "gd"), ("TITLE", "Bloodborne"), ("TITLE_ID", "CUSA00001")]);
        let (eboot, title, _) = folder_game(&dir).expect("a game");
        assert_eq!(title, "Bloodborne");
        assert!(eboot.ends_with("eboot.bin"));
        let _ = fs::remove_dir_all(dir.parent().unwrap());
    }

    #[test]
    fn updates_add_ons_and_vita_folders_are_not_ps4_games() {
        let root = scratch("not");
        game(&root.join("CUSA00001-patch"), SELF, &[("CATEGORY", "gp"), ("TITLE", "Update")]);
        game(&root.join("CUSA00001-dlc"), SELF, &[("CATEGORY", "ac"), ("TITLE", "Add-on")]);
        // A Vita eboot.bin starts "SCE\0", and a decrypted one is an ARM ELF.
        game(&root.join("PCSE00001"), b"SCE\0\0\0\0\0\0\0\0\0", &[("CATEGORY", "gd"), ("TITLE", "Vita game")]);
        let mut arm = b"\x7FELF\x01\x01\x01\0\0\0\0\0\0\0\0\0\x02\0".to_vec();
        arm.extend_from_slice(&0x28u16.to_le_bytes());
        game(&root.join("PCSE00002"), &arm, &[("CATEGORY", "gd"), ("TITLE", "Vita ELF")]);
        for name in ["CUSA00001-patch", "CUSA00001-dlc", "PCSE00001", "PCSE00002"] {
            assert!(folder_game(&root.join(name)).is_none(), "{name}");
        }
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_decrypted_x86_elf_counts() {
        let mut elf = b"\x7FELF\x02\x01\x01\x09\0\0\0\0\0\0\0\0\xFE\xFF".to_vec();
        elf.extend_from_slice(&0x3Eu16.to_le_bytes());
        assert!(ps4_executable(&elf));
        assert!(ps4_executable(SELF));
        assert!(!ps4_executable(b"SCE\0"));
    }

    #[test]
    fn categories() {
        assert!(playable_category(Some("gd")));
        assert!(playable_category(Some("GDE")));
        assert!(playable_category(None));
        assert!(!playable_category(Some("gp")));
        assert!(!playable_category(Some("ac")));
    }

    #[test]
    fn install_dirs_from_shadps4_config() {
        let text = "[GUI]\ninstallDirs = [\"D:\\\\PS4\\\\Games\", 'E:\\Other']\naddonInstallDir = \"D:\\\\PS4\\\\Addons\"\n";
        assert_eq!(install_dirs(text), vec![PathBuf::from("D:\\PS4\\Games"), PathBuf::from("E:\\Other")]);
        let many = "installDirs = [\n  \"C:\\\\A\",\n  \"C:\\\\B\",\n]\nother = \"x\"\n";
        assert_eq!(install_dirs(many), vec![PathBuf::from("C:\\A"), PathBuf::from("C:\\B")]);
        assert!(install_dirs("[General]\nfullscreen = true\n").is_empty());
    }

    #[test]
    fn module_line() {
        assert_eq!(module_gap(&Modules { folder: None, found: MODULES.len(), missing: vec![] }), None);
        let none = module_gap(&Modules { folder: None, found: 0, missing: MODULES.iter().map(|m| m.to_string()).collect() }).unwrap();
        assert!(none.starts_with("Needs its firmware modules"));
        let some = module_gap(&Modules { folder: None, found: 29, missing: vec!["libSceNgs2.sprx".into(), "libSceXml.sprx".into()] }).unwrap();
        assert_eq!(some, format!("2 of {} firmware modules missing, libSceNgs2.sprx first", MODULES.len()));
    }
}
