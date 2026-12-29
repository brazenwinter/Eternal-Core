//! Core 3.4.0 (board M34Keys): Core's keyboard over a game. Hold Home + Y over a game and the small black keyboard Core already
//! has (external_keyboard.rs, the "external-keyboard" overlay) opens over it, for a chat, a name or a code. A quick Home + Y
//! stays play or pause. Home first, so the game never gets the presses while the keyboard is up (Core Control stops feeding the
//! game, guide.rs); B closes it and nothing is typed; Enter puts the words in the game.
//!
//! Never in a game with anti-cheat: typed keys could look like a cheat there. Core 3.5.0: the shared anti-cheat check
//! (eternal/anticheat.rs) decides. Core says so once, over the game ("Core won't type into this game").

use tauri::{AppHandle, Emitter};

/// Pure: the folder a game's anti-cheat would sit in, from its program's path. A Steam game's own folder under
/// steamapps\common; else the program's folder, or the one above an Unreal or similar Binaries\Win64 layout.
pub fn game_root(exe: &str) -> Option<std::path::PathBuf> {
    let path = std::path::Path::new(exe);
    let lower = exe.replace('/', "\\").to_ascii_lowercase();
    if let Some(at) = lower.find("\\steamapps\\common\\") {
        let rest = &exe[at + "\\steamapps\\common\\".len()..];
        let name = rest.split(['\\', '/']).next().filter(|name| !name.is_empty())?;
        return Some(std::path::PathBuf::from(&exe[..at + "\\steamapps\\common\\".len()]).join(name));
    }
    let mut folder = path.parent()?.to_path_buf();
    for _ in 0..3 {
        let name = folder.file_name().map(|name| name.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
        if !matches!(name.as_str(), "win64" | "win32" | "x64" | "x86" | "binaries" | "bin" | "bin64" | "retail" | "shipping") { break; }
        match folder.parent() { Some(up) if up.parent().is_some() => folder = up.to_path_buf(), _ => break }
    }
    Some(folder)
}

#[derive(Clone, serde::Serialize)]
struct Answer { opened: bool, refused: Option<&'static str>, anti_cheat: Option<String> }

/// guide.rs, on hold Home + Y over a game: the keyboard over the window in front, unless the game has anti-cheat.
#[cfg(windows)]
pub(crate) fn open(app: &AppHandle, window: windows_sys::Win32::Foundation::HWND) {
    use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;
    if crate::external_keyboard::dismiss(app) { crate::log::info("[core:keys] hold Home + Y: the keyboard over the game closed"); return; }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(window, &mut pid) };
    let exe = (pid != 0).then(|| crate::launcher::exe_of(pid)).flatten();
    // Core 3.5.0: the shared anti-cheat check (eternal/anticheat.rs); its no keeps the keyboard off, as a found anti-cheat did.
    let found = exe.as_deref().map(|exe| crate::eternal::anticheat::check_exe(Some(app), exe))
        .filter(|answer| answer.no()).map(|answer| answer.product.unwrap_or_else(|| "anti-cheat".into()));
    let answer = if let Some(name) = found {
        crate::log::info(&format!("[core:keys] the keyboard stays off over this game: {name}"));
        Answer { opened: false, refused: Some("anti-cheat"), anti_cheat: Some(name) }
    } else if exe.is_none() {
        crate::log::info("[core:keys] the game's program couldn't be read, so Core can't check for anti-cheat; the keyboard stays off");
        Answer { opened: false, refused: Some("unknown"), anti_cheat: None }
    } else {
        let opened = crate::external_keyboard::open_over_game(app, window);
        crate::log::info(&format!("[core:keys] hold Home + Y: the keyboard over the game opened={opened}"));
        Answer { opened, refused: (!opened).then_some("not-in-front"), anti_cheat: None }
    };
    let _ = app.emit_to("main", "core-game-keyboard", answer);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_game_folder_for_the_anti_cheat_check() {
        assert_eq!(game_root(r"D:\SteamLibrary\steamapps\common\Neon Courier\Binaries\Win64\Neon-Win64-Shipping.exe"),
            Some(std::path::PathBuf::from(r"D:\SteamLibrary\steamapps\common\").join("Neon Courier")));
        assert_eq!(game_root(r"D:\Games\Ember\Binaries\Win64\Ember.exe"), Some(std::path::PathBuf::from(r"D:\Games\Ember")));
        assert_eq!(game_root(r"D:\Games\Lantern\Lantern.exe"), Some(std::path::PathBuf::from(r"D:\Games\Lantern")));
    }
}
