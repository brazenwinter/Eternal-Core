//! Where a game's own save file is on this PC, per emulator. Only a game's own save moves (battery saves, a memory card
//! of its own), never save states, and never a card or folder several games share.
//!
//! - RetroArch: `<ROM name>.srm` in its save folder (`savefile_directory` in retroarch.cfg; ":\saves" beside the program by
//!   default), also when the folder is sorted by core or by content (looked for one level down).
//! - DuckStation: the game's own memory card in its memcards folder (DuckStation's default, a card per game). Never its
//!   shared card.
//! - mGBA and melonDS on their own: `<ROM name>.sav` beside the ROM.
//! - Dolphin: a GameCube save kept as a .gci file (GCI folder mode); its whole-card .raw files are shared, so never.
//!
//! When the rule can't name the file before the first play (DuckStation's card is named after the game's title, Dolphin's
//! .gci after its code), the file is learned: the save file of that kind that changed while the game ran, or RomM's own
//! file name for it. Everything else (PPSSPP, PCSX2, Eden, Azahar, RPCS3, Cemu, Vita3K, xemu, Xenia, Flycast, Mednafen,
//! MAME) keeps saves in folders or shared containers: not synced in 3.1.0, and the reason says so.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// How the emulator keeps a game's save.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    RetroArch,
    DuckStation,
    BesideRom,
    Dolphin,
}

pub fn kind(preset: &str) -> Result<Kind, &'static str> {
    match preset {
        "retroarch" => Ok(Kind::RetroArch),
        "duckstation" => Ok(Kind::DuckStation),
        "mgba" | "melonds" => Ok(Kind::BesideRom),
        "dolphin" => Ok(Kind::Dolphin),
        "pcsx2" => Err("PS2 saves live on a memory card several games share; they don't sync yet"),
        "ppsspp" | "eden" | "azahar" | "rpcs3" | "cemu" | "vita3k" | "xenia" => Err("this emulator keeps each save as a folder; those don't sync yet"),
        "xemu" => Err("the original Xbox keeps every save inside one hard disk image; it doesn't sync"),
        "flycast" | "mednafen" | "mame" => Err("this emulator keeps saves several games share; they don't sync yet"),
        _ => Err("Core doesn't know where this emulator keeps saves yet"),
    }
}

/// The save extensions a kind uses (lower case).
fn extensions(kind: Kind) -> &'static [&'static str] {
    match kind {
        Kind::RetroArch => &["srm"],
        Kind::DuckStation => &["mcd"],
        Kind::BesideRom => &["sav"],
        Kind::Dolphin => &["gci"],
    }
}

/// A file several games share, never synced as one game's save.
pub fn shared(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.starts_with("shared_card") || lower.starts_with("memorycard") || lower.ends_with(".raw") || lower.starts_with("mcd00")
}

fn stem(rom: &Path) -> Option<String> { rom.file_stem().map(|stem| stem.to_string_lossy().into_owned()) }

fn has_extension(path: &Path, kind: Kind) -> bool {
    path.extension().and_then(|ext| ext.to_str()).is_some_and(|ext| extensions(kind).iter().any(|wanted| ext.eq_ignore_ascii_case(wanted)))
}

/// One value of a RetroArch config line (`key = "value"`), the first one set.
pub fn retroarch_value<'a>(config: &'a str, key: &str) -> Option<&'a str> {
    config.lines().find_map(|line| {
        let line = line.trim();
        if line.starts_with('#') { return None; }
        let (name, value) = line.split_once('=')?;
        (name.trim() == key).then(|| value.trim().trim_matches('"'))
    })
}

/// RetroArch's save folder: `savefile_directory` (":\" is the program's folder), else "saves" beside the program.
pub fn retroarch_saves(program: &Path, config: Option<&str>) -> Option<PathBuf> {
    let base = program.parent()?;
    let value = config.and_then(|text| retroarch_value(text, "savefile_directory")).unwrap_or("default");
    Some(match value {
        "" | "default" => base.join("saves"),
        value if value.starts_with(":\\") || value.starts_with(":/") => base.join(&value[2..]),
        value => {
            let path = PathBuf::from(value);
            if path.is_absolute() { path } else { base.join(path) }
        }
    })
}

/// The emulator's own folders for one game's save: where to look and where a save from RomM goes.
pub fn folders(kind: Kind, program: &Path, rom: &Path) -> Vec<PathBuf> {
    let Some(base) = program.parent() else { return Vec::new() };
    match kind {
        Kind::RetroArch => {
            let config = std::fs::read_to_string(base.join("retroarch.cfg")).ok();
            retroarch_saves(program, config.as_deref()).into_iter().collect()
        }
        Kind::DuckStation => {
            let mut list = vec![base.join("memcards")];
            // 3.2.0: both Documents folders (Windows' known one, which OneDrive may have moved, and %USERPROFILE%\Documents).
            list.extend(crate::eternal::core_folders::documents_candidates().into_iter().map(|documents| documents.join("DuckStation").join("memcards")));
            list.into_iter().filter(|dir| dir.is_dir()).collect()
        }
        Kind::BesideRom => rom.parent().map(Path::to_path_buf).into_iter().collect(),
        Kind::Dolphin => {
            let mut roots = vec![base.join("User").join("GC")];
            roots.extend(crate::eternal::core_folders::documents_candidates().into_iter().map(|documents| documents.join("Dolphin Emulator").join("GC")));
            roots.into_iter().filter(|dir| dir.is_dir()).flat_map(|root| {
                ["USA", "EUR", "JAP"].into_iter().flat_map(move |region| ["Card A", "Card B"].into_iter().map({
                    let root = root.clone();
                    move |card| root.join(region).join(card)
                })).collect::<Vec<_>>()
            }).filter(|dir| dir.is_dir()).collect()
        }
    }
}

/// A file name RomM gave, usable inside an emulator's folder: one plain name, no folders.
pub fn plain_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 200 && !name.starts_with('.') && !name.ends_with(['.', ' '])
        && !name.chars().any(|ch| ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
}

/// Where the game's save is, or will go. `learned`: the file seen before; `server_name`: RomM's file name for its save.
pub fn save_file(kind: Kind, program: &Path, rom: &Path, learned: Option<&Path>, server_name: Option<&str>) -> Option<PathBuf> {
    if let Some(learned) = learned.filter(|path| has_extension(path, kind)) { return Some(learned.to_path_buf()); }
    let folders = folders(kind, program, rom);
    match kind {
        Kind::RetroArch => {
            let name = format!("{}.srm", stem(rom)?);
            let root = folders.first()?;
            // Sorted save folders (by core or by content): the file one level down, if it's there.
            if root.join(&name).is_file() { return Some(root.join(&name)); }
            let below = std::fs::read_dir(root).ok().into_iter().flatten().flatten()
                .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
                .map(|entry| entry.path().join(&name)).find(|path| path.is_file());
            Some(below.unwrap_or_else(|| root.join(name)))
        }
        Kind::BesideRom => Some(folders.first()?.join(format!("{}.sav", stem(rom)?))),
        Kind::DuckStation | Kind::Dolphin => {
            let name = server_name.filter(|name| plain_name(name) && !shared(name) && has_extension(Path::new(name), kind))?;
            // Dolphin: the region folder from the game code in the name ("01-GALE-…": E USA, P EUR, J JAP).
            if kind == Kind::Dolphin {
                let region = name.split('-').nth(1).and_then(|code| code.chars().nth(3)).map(|letter| match letter {
                    'P' | 'D' | 'F' | 'S' | 'I' | 'X' | 'Y' => "EUR",
                    'J' => "JAP",
                    _ => "USA",
                })?;
                return folders.iter().find(|dir| dir.parent().is_some_and(|parent| parent.ends_with(region)) && dir.ends_with("Card A"))
                    .map(|dir| dir.join(name));
            }
            Some(folders.first()?.join(name))
        }
    }
}

/// When each save file of the kind in these folders was last written, to see which one a game wrote while it ran.
pub fn snapshot(kind: Kind, folders: &[PathBuf]) -> HashMap<PathBuf, SystemTime> {
    let mut seen = HashMap::new();
    for dir in folders {
        let mut stack = vec![(dir.clone(), 0)];
        while let Some((dir, depth)) = stack.pop() {
            for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten().take(5000) {
                let path = entry.path();
                let Ok(meta) = entry.metadata() else { continue };
                if meta.is_dir() { if depth < 1 && kind == Kind::RetroArch { stack.push((path, depth + 1)); } continue; }
                if !has_extension(&path, kind) || path.file_name().is_some_and(|name| shared(&name.to_string_lossy())) { continue; }
                if let Ok(modified) = meta.modified() { seen.insert(path, modified); }
            }
        }
    }
    seen
}

/// The one save file written while the game ran, if exactly one was (two or more: not sure which is the game's).
pub fn written_during(before: &HashMap<PathBuf, SystemTime>, after: &HashMap<PathBuf, SystemTime>) -> Option<PathBuf> {
    let changed: Vec<&PathBuf> = after.iter().filter(|(path, at)| before.get(*path).is_none_or(|old| old < *at)).map(|(path, _)| path).collect();
    (changed.len() == 1).then(|| changed[0].clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retroarch_saves_follow_its_config() {
        let program = Path::new("C:/Core/Emulators/retroarch/retroarch.exe");
        let base = Path::new("C:/Core/Emulators/retroarch");
        assert_eq!(retroarch_saves(program, None), Some(base.join("saves")));
        assert_eq!(retroarch_saves(program, Some("savefile_directory = \"default\"")), Some(base.join("saves")));
        assert_eq!(retroarch_saves(program, Some("savefile_directory = \":\\saves\"")), Some(base.join("saves")));
        assert_eq!(retroarch_value("# savefile_directory = \"x\"\nsavefile_directory = \"y\"", "savefile_directory"), Some("y"));
    }

    #[test]
    fn only_a_games_own_save_is_ever_synced() {
        assert!(kind("retroarch").is_ok() && kind("duckstation").is_ok() && kind("dolphin").is_ok());
        assert!(kind("pcsx2").is_err() && kind("ppsspp").is_err() && kind("xemu").is_err());
        assert!(shared("shared_card_1.mcd") && shared("MemoryCardA.USA.raw") && shared("Mcd001.ps2"));
        assert!(!shared("Final Fantasy VII (USA) (Disc 1)_1.mcd"));
        // Never a save state: no kind has a state's extension.
        for kind in [Kind::RetroArch, Kind::DuckStation, Kind::BesideRom, Kind::Dolphin] {
            for state in ["state", "state1", "sstate", "p2s", "ppst", "sav.state"] {
                assert!(!extensions(kind).contains(&state));
            }
        }
        assert!(plain_name("Game_1.mcd") && !plain_name("..\\x.mcd") && !plain_name("a/b.srm"));
    }

    #[test]
    fn a_save_from_romm_goes_where_the_emulator_reads_it() {
        let root = std::env::temp_dir().join(format!("core-saves-places-{}", std::process::id()));
        let program = root.join("retroarch").join("retroarch.exe");
        std::fs::create_dir_all(root.join("retroarch").join("saves")).unwrap();
        let rom = root.join("roms").join("Super Metroid (USA).sfc");
        assert_eq!(save_file(Kind::RetroArch, &program, &rom, None, Some("whatever.srm")),
            Some(root.join("retroarch").join("saves").join("Super Metroid (USA).srm")));
        // Sorted by core: found one level down.
        std::fs::create_dir_all(root.join("retroarch").join("saves").join("Snes9x")).unwrap();
        std::fs::write(root.join("retroarch").join("saves").join("Snes9x").join("Super Metroid (USA).srm"), b"x").unwrap();
        assert_eq!(save_file(Kind::RetroArch, &program, &rom, None, None),
            Some(root.join("retroarch").join("saves").join("Snes9x").join("Super Metroid (USA).srm")));
        assert_eq!(save_file(Kind::BesideRom, &program, &rom, None, None), Some(root.join("roms").join("Super Metroid (USA).sav")));
        // DuckStation: RomM's name, never a shared card.
        let duck = root.join("duck").join("duckstation.exe");
        std::fs::create_dir_all(root.join("duck").join("memcards")).unwrap();
        assert_eq!(save_file(Kind::DuckStation, &duck, &rom, None, Some("Crash Bandicoot (USA)_1.mcd")),
            Some(root.join("duck").join("memcards").join("Crash Bandicoot (USA)_1.mcd")));
        assert_eq!(save_file(Kind::DuckStation, &duck, &rom, None, Some("shared_card_1.mcd")), None);
        assert_eq!(save_file(Kind::DuckStation, &duck, &rom, None, Some("..\\evil.mcd")), None);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_file_written_while_playing_is_the_games() {
        let t0 = SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(100);
        let t1 = t0 + std::time::Duration::from_secs(60);
        let before = HashMap::from([(PathBuf::from("a.mcd"), t0), (PathBuf::from("b.mcd"), t0)]);
        let after = HashMap::from([(PathBuf::from("a.mcd"), t0), (PathBuf::from("b.mcd"), t1)]);
        assert_eq!(written_during(&before, &after), Some(PathBuf::from("b.mcd")));
        let new = HashMap::from([(PathBuf::from("a.mcd"), t1), (PathBuf::from("c.mcd"), t1)]);
        assert_eq!(written_during(&before, &new), None, "two changed: not sure which is the game's");
    }
}
