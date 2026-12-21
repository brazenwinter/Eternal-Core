//! Core 2.0.0: "Launch through…" — a per-game program that starts a game instead of its own launch
//! target (for example a mod manager).
//!
//! Some games are started through another program the player chooses: a mod manager's launcher, a
//! script that sets an environment up first, a different build. Core keeps that choice per
//! game in `settings.aster.eternal.gameLaunchers` as `{ program, args?, cwd? }` and starts the program,
//! with the game's location added as the last argument unless the program's own arguments already have
//! it, from the game's folder unless `cwd` says otherwise.
//!
//! Where it plugs in: `launcher::launch` has one Core line (hotspot, like the launch_skip.rs line beside
//! it) that asks this module for an override after the emulator has been resolved. An emulated game keeps
//! its emulator: the emulator is the game's launch target, and the override is for a game started from its
//! own target. Nothing changes when no override is set, so a game nobody has chosen a program for launches
//! exactly as before.

#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};

use crate::model::{Game, Launch};

/// Longest program or folder path accepted, in bytes.
pub(crate) const MAX_PATH: usize = 4096;
/// Longest arguments string accepted, in bytes (the same limit the Launch options field uses).
pub(crate) const MAX_ARGS: usize = 2048;

/// One game's launch-through choice, as `settings.aster.eternal.gameLaunchers[<game id>]` holds it.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Override {
    /// The program that starts the game (an .exe, a script or a shortcut's target).
    pub program: String,
    /// Arguments for the program; the game's own location is added after these unless it already appears.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub args: String,
    /// Folder to start the program in; the game's folder when empty.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub cwd: String,
}

/// The game's own location as an argument: its program and arguments, or its URI. Empty for a game Core
/// has no target for.
pub(crate) fn target_argument(game: &Game) -> String {
    let quote = |text: &str| {
        if !text.is_empty() && !text.chars().any(|ch| ch.is_whitespace() || ch == '"') {
            text.to_string()
        } else {
            format!("\"{}\"", text.replace('"', "\\\""))
        }
    };
    match &game.launch {
        Launch::Exe { path, args, .. } => {
            let mut parts = vec![quote(path.trim())];
            parts.extend(args.iter().filter(|arg| !arg.trim().is_empty()).map(|arg| quote(arg.trim())));
            parts.join(" ")
        }
        Launch::Uri { uri } => uri.trim().to_string(),
    }
}

/// The program and folder an override should start: the chosen program (a folder's package, when the chosen
/// path is a folder), and `cwd` or the game's own folder. None when the program is missing or somewhere the
/// player can't read it from.
pub(crate) fn resolve(settings: &crate::store::Settings, game: &Game) -> Option<Override> {
    let chosen = super::launcher_override_value(settings, &game.id)?;
    let program = PathBuf::from(&chosen.program);
    let program = if program.is_dir() { package_in(&program)? } else { program };
    if !program.is_file() {
        crate::log::warn(&format!("[core] launch {}: the program it launches through is missing ({})", game.id, program.display()));
        return None;
    }
    let cwd = if !chosen.cwd.is_empty() {
        let folder = PathBuf::from(&chosen.cwd);
        if !folder.is_dir() {
            crate::log::warn(&format!("[core] launch {}: the folder it launches from is missing ({})", game.id, folder.display()));
            return None;
        }
        folder
    } else {
        game.install_dir.as_deref().map(PathBuf::from).filter(|folder| folder.is_dir())
            .or_else(|| program.parent().map(Path::to_path_buf)).unwrap_or_default()
    };
    Some(Override { program: program.to_string_lossy().to_string(), args: chosen.args, cwd: cwd.to_string_lossy().to_string() })
}

/// A program inside a folder the player chose: the first .exe, or the .bat/.cmd script, at its top.
fn package_in(folder: &Path) -> Option<PathBuf> {
    let entries = std::fs::read_dir(folder).ok()?;
    let mut found: Vec<PathBuf> = entries.filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| path.is_file() && path.extension().and_then(|ext| ext.to_str()).is_some_and(|ext| {
            let ext = ext.to_ascii_lowercase();
            ext == "exe" || ext == "bat" || ext == "cmd"
        }))
        .collect();
    found.sort_by(|a, b| a.file_name().cmp(&b.file_name()));
    found.into_iter().next()
}

/// What the override adds to the command line: the program's own arguments, then the game's location
/// unless those arguments already name it (then the player typed the game's place in themselves).
pub(crate) fn arguments(over: &Override, game: &Game) -> Result<Vec<String>, String> {
    let mut args: Vec<String> = crate::launch_arguments::parse(&over.args)?.into_iter()
        .map(|arg| arg.to_string_lossy().to_string()).collect();
    let target = target_argument(game);
    let game_path = match &game.launch { Launch::Exe { path, .. } => path.trim(), Launch::Uri { .. } => "" };
    let named = !target.is_empty() && over.args.to_ascii_lowercase().contains(&target.to_ascii_lowercase())
        || !game_path.is_empty() && over.args.to_ascii_lowercase().contains(&game_path.to_ascii_lowercase());
    if !named && !target.is_empty() { args.push(target); }
    Ok(args)
}

/// The command that starts the game through the override, with Core's usual environment: Steam's ids for a
/// Steam game (a tool that asks Steam for its login needs them), and the launcher's own folder.
pub(crate) fn command(over: &Override, game: &Game) -> Result<std::process::Command, String> {
    let mut command = std::process::Command::new(&over.program);
    // Core starts programs from its own window; a tool or a script that opens a console must be allowed
    // its own window (CREATE_NEW_CONSOLE = 0x10), or some start with no window to show at all.
    #[cfg(windows)]
    command.creation_flags(0x0000_0010);
    command.args(arguments(over, game)?);
    if !over.cwd.is_empty() { command.current_dir(&over.cwd); }
    if game.source == "steam" {
        if let Ok(appid) = game.source_id.parse::<u32>() {
            command.env("SteamAppId", appid.to_string()).env("SteamGameId", appid.to_string());
        }
    }
    crate::log::info(&format!("[core] launch {}: through {}", game.id, over.program));
    Ok(command)
}

/// Checks one choice before it is saved: the program exists (a file, or a folder holding one), the folder
/// exists, no control characters, and the lengths are within bounds. Returns the choice as it should be
/// stored (trimmed).
pub(crate) fn valid(program: &str, args: &str, cwd: &str) -> Result<Override, String> {
    let program = program.trim();
    if program.is_empty() { return Err("Choose a program to launch this game through".into()); }
    if program.len() > MAX_PATH || args.len() > MAX_ARGS || cwd.len() > MAX_PATH {
        return Err("The program's path or arguments are too long".into());
    }
    if program.chars().chain(args.chars()).chain(cwd.chars()).any(char::is_control) {
        return Err("The program's path or arguments contain characters that aren't allowed".into());
    }
    if !Path::new(program).is_absolute() {
        return Err("Choose a program by its full path".into());
    }
    let path = Path::new(program);
    if !path.is_file() && !(path.is_dir() && package_in(path).is_some()) {
        return Err(format!("No program found at {program}"));
    }
    let cwd = cwd.trim();
    if !cwd.is_empty() {
        if !Path::new(cwd).is_absolute() || !Path::new(cwd).is_dir() {
            return Err(format!("No folder found at {cwd}"));
        }
    }
    Ok(Override { program: program.to_string(), args: args.trim().to_string(), cwd: cwd.to_string() })
}

/// A quick check for a choice loaded from settings (the same rules as `valid`, without the messages): used
/// by the settings panel to mark a row whose program has gone.
pub(crate) fn exists(program: &str) -> bool {
    let path = Path::new(program);
    path.is_file() || (path.is_dir() && package_in(path).is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A minimal game built through serde so it doesn't list every field `Game` has.
    fn game(path: &str, args: &[&str]) -> Game {
        let args: Vec<String> = args.iter().map(|arg| arg.to_string()).collect();
        serde_json::from_value(serde_json::json!({
            "id": "steam:1", "source": "steam", "sourceId": "1", "name": "Test",
            "installDir": r"C:\Games\Test",
            "launch": { "kind": "exe", "path": path, "args": args },
            "steamAppId": null, "lastPlayed": null, "addedAt": null
        })).expect("a game")
    }

    #[test]
    fn the_game_is_the_last_argument_and_a_quoted_path_stays_quoted() {
        let over = Override { program: r"C:\Tools\modman.exe".into(), args: "-x".into(), cwd: String::new() };
        let args = arguments(&over, &game(r"C:\Games\Test\TestGame_x64.exe", &["-windowed"])).unwrap();
        assert_eq!(args.first().map(String::as_str), Some("-x"));
        assert!(args.iter().any(|arg| arg.contains(r"C:\Games\Test\TestGame_x64.exe")));
        let spaced = arguments(&over, &game(r"C:\Games\My Test\game.exe", &[])).unwrap();
        assert_eq!(spaced.last().unwrap(), "\"C:\\Games\\My Test\\game.exe\"");
    }

    #[test]
    fn arguments_that_already_name_the_game_are_left_alone() {
        let over = Override { program: r"C:\Tools\tool.exe".into(), args: r#"--exe "C:\Games\Test\game.exe" --fast"#.into(), cwd: String::new() };
        let args = arguments(&over, &game(r"C:\Games\Test\game.exe", &[])).unwrap();
        assert_eq!(args, vec!["--exe".to_string(), r"C:\Games\Test\game.exe".to_string(), "--fast".to_string()]);
    }

    #[test]
    fn an_argument_with_braces_is_not_treated_as_naming_the_game() {
        let over = Override { program: r"C:\Tools\tool.exe".into(), args: "--game {path}".into(), cwd: String::new() };
        let args = arguments(&over, &game(r"C:\Games\Test\game.exe", &[])).unwrap();
        assert_eq!(args.len(), 2, "the player's placeholder stays and the game's location is still added");
        assert!(args.iter().any(|arg| arg.contains(r"C:\Games\Test\game.exe")));
    }

    #[test]
    fn a_choice_needs_a_program_that_exists() {
        assert!(valid("", "", "").is_err());
        assert!(valid("modman.exe", "", "").is_err(), "not a full path");
        let dir = std::env::temp_dir().join("eternal-launcher-override-test");
        let _ = std::fs::create_dir_all(&dir);
        let exe = dir.join("modman.exe");
        let _ = std::fs::write(&exe, b"");
        let exe_text = exe.to_string_lossy().to_string();
        let dir_text = dir.to_string_lossy().to_string();
        if exe.is_file() {
            assert!(valid(&exe_text, "-x", "").is_ok());
            assert!(valid(&exe_text, "-x", &dir_text).is_ok());
        }
        // A control character is refused even when the path itself is real.
        assert!(valid(&format!("{exe_text}\n"), "", "").is_err());
        assert!(valid(&dir.join("missing.exe").to_string_lossy(), "", "").is_err());
        let _ = std::fs::remove_file(&exe);
        let _ = std::fs::remove_dir(&dir);
    }
}
