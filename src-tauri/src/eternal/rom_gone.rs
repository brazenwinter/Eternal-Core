//! Core 4.0.0 (Vonn, 29 Dec 2026: "Xbox 360 games are showing up as play instead of install and wont install from romm").
//!
//! His "Send new games to server" script deletes the PC copy of a game once RomM has it. Only the start-up refresh took such
//! games out of the library, so until the next start the game still said Play and the RomM server's tile (with Install)
//! stayed hidden. This checks the files while Core runs: one game when its page opens or Play is pressed, every emulated
//! game when Emulation opens or Core gets the screen back. It is the start-up prune's own rule (`RomCheck::gone`, Aster
//! 1.3.0): only a file that is gone while its console's folder is there counts, so an unplugged drive or a missing folder
//! drops nothing; and the game is parked (`moves::park`), its hours, choices and pictures kept for when the file comes back.
//! Nothing is deleted. Declared inside emulators.rs (one `#[path]` line) to use the refresh's own private checks.

use super::*;

/// Parks the emulated games whose file is gone while their console's folder is there. `only`: that one game (its id
/// without "custom:"); None: every emulated game. Answers the ids it parked. Gives way (parks nothing) while an import,
/// a library refresh's prune or a theme download holds the library.
pub(crate) async fn park_gone(app: &AppHandle, only: Option<&str>) -> Vec<String> {
    let (Ok(_themes), Ok(_soundbites)) = (crate::replaced_media::THEME_DOWNLOADS.try_write(), crate::replaced_media::SOUNDBITE_DOWNLOADS.try_write())
        else { return Vec::new() };
    let Ok(_importing) = IMPORTS.try_lock() else { return Vec::new() };
    let single = only.is_some();
    let only = only.map(str::to_owned);
    let handle = app.clone();
    // The disk is read off the async threads (the folders, then one look at each file), the `user` lock held only to copy.
    let gone = tauri::async_runtime::spawn_blocking(move || {
        let state = handle.state::<AppState>();
        let settings = state.user.lock().unwrap().settings.clone();
        if emulation_library_removed(&settings) { return Vec::new(); }
        let bindings = emulation_refresh_bindings(&settings);
        let checks = rom_checks(&state.user.lock().unwrap(), &bindings, &|_: &str| true);
        gone_among(checks, only.as_deref())
    }).await.unwrap_or_default();
    if gone.is_empty() { return gone; }
    let state = app.state::<AppState>();
    match moves::park(&state, &gone) {
        Ok(parked) if parked > 0 => {
            crate::log::info(&format!("[core:emulation] {parked} game(s) left the library while Core ran, their ROM files are gone ({})",
                if single { "checked on its page or Play" } else { "checked on Emulation or coming back to Core" }));
            gone
        }
        Ok(_) => Vec::new(),
        Err(error) => {
            crate::log::warn(&format!("[core:emulation] could not take out the games whose ROM is gone: {error}"));
            Vec::new()
        }
    }
}

/// The games among `checks` (one, with `only`) whose file is gone while their console's folder is there.
fn gone_among(checks: Vec<RomCheck>, only: Option<&str>) -> Vec<String> {
    checks.into_iter().filter(|check| only.is_none_or(|id| check.id == id)).filter_map(RomCheck::gone).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_file_gone_from_a_folder_that_is_there_counts() {
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("core-rom-gone-{}-{stamp}", std::process::id()));
        let folder = root.join("xbox360");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("ABCDEF0123"), [0u8; 8]).unwrap();
        std::fs::write(folder.join("Halo 3.iso"), [0u8; 8]).unwrap();
        let game = |id: &str, file: &str| CustomGame {
            id: id.into(), name: id.into(), path: String::new(), args: Vec::new(),
            rom_path: Some(display_path(&folder.join(file))), emulator_profile: None, target: None,
        };
        let user = crate::store::UserData { custom: vec![game("emu-package", "ABCDEF0123"), game("emu-iso", "Halo 3.iso")], ..Default::default() };
        let folder_path = display_path(&folder);
        let bindings = [RefreshBinding {
            key: emulation_path_key(&folder_path), folder: folder_path, platform: Some("xbox360".into()),
            profile: serde_json::from_value(serde_json::json!({
                "id": "x360", "name": "Xenia", "executable": "", "extensions": ["iso"], "arguments": ["{rom}"], "kind": "files", "preset": "xenia"
            })).unwrap(),
        }];
        let checks = || rom_checks(&user, &bindings, &|_: &str| true);
        // Both files there: nothing.
        assert!(gone_among(checks(), None).is_empty());
        // His script sends the package to RomM and deletes the PC copy while Core runs.
        std::fs::remove_file(folder.join("ABCDEF0123")).unwrap();
        assert_eq!(gone_among(checks(), None), vec!["emu-package".to_owned()]);
        assert_eq!(gone_among(checks(), Some("emu-package")), vec!["emu-package".to_owned()], "its page or Play");
        assert!(gone_among(checks(), Some("emu-iso")).is_empty(), "another game's page parks nothing");
        // The whole folder away (an unplugged drive, a folder moved): nothing is dropped.
        let copies = checks();
        std::fs::remove_dir_all(&root).unwrap();
        assert!(gone_among(copies, None).is_empty());
    }
}
