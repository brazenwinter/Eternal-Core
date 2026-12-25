//! Where a game's own save file is on this PC, per emulator. Only a game's own save moves (battery saves, a memory card
//! of its own), never save states, and never a card or folder several games share.
//!
//! - RetroArch: `<ROM name>.srm` in its save folder (`savefile_directory` in retroarch.cfg; ":\saves" beside the program by
//!   default), also when the folder is sorted by core or by content (looked for one level down).
//! - DuckStation: the game's own memory card in its memcards folder (DuckStation's default, a card per game). Never its
//!   shared card.
//! - mGBA and melonDS on their own: `<ROM name>.sav` beside the ROM, or in the folder their settings name.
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

/// Core 3.3.0: the same for one console. RetroArch's new systems don't keep a game's save as one `<ROM name>.srm`: Sega CD
/// writes the console's own memory (shared by region) or a cart file, FinalBurn Neo its machines' memory, DOSBox Pure a
/// zip of the drive and ScummVM a folder of slots. Not proven to match RomM's files, so they aren't offered.
pub fn kind_for(preset: &str, platform: Option<&str>) -> Result<Kind, &'static str> {
    match (preset, platform) {
        ("retroarch", Some("sega-cd")) => Err("Sega CD games share the console's own memory; it doesn't sync yet"),
        ("retroarch", Some("fbneo")) => Err("FinalBurn Neo keeps each machine's memory in its own form; it doesn't sync yet"),
        ("retroarch", Some("dos")) => Err("MS-DOS games save onto their own drive; it doesn't sync yet"),
        ("retroarch", Some("scummvm")) => Err("ScummVM keeps all its games' saves in one folder; they don't sync yet"),
        _ => kind(preset),
    }
}

pub fn kind(preset: &str) -> Result<Kind, &'static str> {
    match preset {
        "retroarch" => Ok(Kind::RetroArch),
        "duckstation" => Ok(Kind::DuckStation),
        "mgba" | "melonds" => Ok(Kind::BesideRom),
        "dolphin" => Ok(Kind::Dolphin),
        "pcsx2" => Err("PS2 saves live on a memory card several games share; they don't sync yet"),
        "ppsspp" | "eden" | "azahar" | "rpcs3" | "cemu" | "vita3k" | "xenia" => Err("this emulator keeps each save as a folder; those don't sync yet"),
        "xbased" => Err("the original Xbox keeps its saves in one hard disk folder; it doesn't sync yet"), // Core 3.3.0
        "xemu" => Err("the original Xbox keeps every save inside one hard disk image; it doesn't sync"),
        "mesen" => Err("Core hasn't checked how Mesen's saves match RomM's yet, so they stay on this PC"), // Core 3.3.0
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

/// Core 3.3.0: how RetroArch's settings lay out its saves. `by_core` is None when they don't say (what its version does by
/// itself then isn't known here).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Sort {
    /// Beside the game: the save folder isn't used at all.
    pub beside_game: bool,
    /// In a folder named after the game's own folder, inside the save folder.
    pub by_folder: bool,
    /// In a folder named after the core, inside that.
    pub by_core: Option<bool>,
}

pub fn retroarch_sort(config: Option<&str>) -> Sort {
    let set = |key: &str| config.and_then(|text| retroarch_value(text, key)).map(|value| value == "true");
    Sort { beside_game: set("savefiles_in_content_dir") == Some(true), by_folder: set("sort_savefiles_by_content_enable") == Some(true), by_core: set("sort_savefiles_enable") }
}

/// Core 3.3.0: the folder RetroArch gives this core when it sorts saves by core: the name in its info file ("Snes9x"). Two
/// consoles' games of one name have a save each there, so the newest `<ROM name>.srm` alone may be the other console's.
/// `core`: the core's file without its ending ("snes9x_libretro"). None: it isn't known.
fn retroarch_core_folder(program: &Path, config: Option<&str>, core: &str) -> Option<String> {
    let base = program.parent()?;
    let info = match config.and_then(|text| retroarch_value(text, "libretro_info_path")).unwrap_or("default") {
        "" | "default" => base.join("info"),
        value if value.starts_with(":\\") || value.starts_with(":/") => base.join(&value[2..]),
        value => base.join(value),
    };
    let text = std::fs::read_to_string(info.join(format!("{core}.info"))).ok()?;
    retroarch_value(&text, "corename").filter(|name| plain_name(name)).map(str::to_owned)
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
            // Core 3.3.0: beside the games, or in a folder named after the game's, when its settings say so.
            let sort = retroarch_sort(config.as_deref());
            if sort.beside_game { return rom.parent().map(Path::to_path_buf).into_iter().collect(); }
            let named = rom.parent().and_then(Path::file_name).filter(|_| sort.by_folder);
            retroarch_saves(program, config.as_deref()).map(|root| match named { Some(name) => root.join(name), None => root }).into_iter().collect()
        }
        Kind::DuckStation => {
            // Core 3.3.0: where its settings say, and only its own folder for a portable copy (Core's), so EmuDeck's cards
            // are never taken for the ones it reads.
            use crate::eternal::emu_save_folders::{place, portable, Place};
            let beside = match place("duckstation", program, "memcards") {
                Place::Named(folder) => return Some(folder).filter(|dir| dir.is_dir()).into_iter().collect(),
                Place::Usual(folder) => folder,
                Place::Unread => return Vec::new(),
            };
            if portable("duckstation", program) { return Some(beside).filter(|dir| dir.is_dir()).into_iter().collect(); }
            let mut list = vec![beside];
            // 3.2.0: both Documents folders (Windows' known one, which OneDrive may have moved, and %USERPROFILE%\Documents).
            list.extend(crate::eternal::core_folders::documents_candidates().into_iter().map(|documents| documents.join("DuckStation").join("memcards")));
            list.into_iter().filter(|dir| dir.is_dir()).collect()
        }
        // Core 3.3.0: or the one folder the emulator's settings name for every save (emu_own_saves.rs).
        Kind::BesideRom => crate::eternal::emu_own_saves::preset_of(program).and_then(|preset| crate::eternal::emu_own_saves::save_folder(preset, program))
            .or_else(|| rom.parent().map(Path::to_path_buf)).into_iter().collect(),
        Kind::Dolphin => {
            let mut roots = vec![base.join("User").join("GC")];
            // Core 3.3.0: a portable copy (Core's) reads only its own.
            if !crate::eternal::emu_save_folders::portable("dolphin", program) { roots.extend(crate::eternal::core_folders::documents_candidates().into_iter().map(|documents| documents.join("Dolphin Emulator").join("GC"))); }
            roots.into_iter().filter(|dir| dir.is_dir()).flat_map(|root| {
                ["USA", "EUR", "JAP"].into_iter().flat_map(move |region| ["Card A", "Card B"].into_iter().map({
                    let root = root.clone();
                    move |card| root.join(region).join(card)
                })).collect::<Vec<_>>()
            }).filter(|dir| dir.is_dir()).collect()
        }
    }
}

/// Core 3.3.0: the file seen before as this game's save, only while it's in a folder this emulator uses. After a move from
/// EmuDeck the note still names EmuDeck's card, which the game no longer reads: the same file in the new folder stands in
/// for it, and without one the game's save is learned again.
pub fn remembered(kind: Kind, program: &Path, rom: &Path, file: Option<&str>) -> Option<PathBuf> {
    in_use(Path::new(file?), &folders(kind, program, rom))
}

fn in_use(file: &Path, folders: &[PathBuf]) -> Option<PathBuf> {
    let plain = |path: &Path| path.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase();
    let name = plain(file);
    if folders.iter().any(|folder| name.strip_prefix(&plain(folder)).is_some_and(|rest| rest.starts_with('\\'))) { return Some(file.to_path_buf()); }
    let same = file.file_name()?;
    folders.iter().map(|folder| folder.join(same)).find(|path| path.is_file())
}

/// A file name RomM gave, usable inside an emulator's folder: one plain name, no folders.
pub fn plain_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 200 && !name.starts_with('.') && !name.ends_with(['.', ' '])
        && !name.chars().any(|ch| ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
}

/// Where the game's save is, or will go. `core`: the RetroArch core that plays it (its file's name without the ending);
/// `learned`: the file seen before; `server_name`: RomM's file name for its save.
pub fn save_file(kind: Kind, program: &Path, rom: &Path, core: Option<&str>, learned: Option<&Path>, server_name: Option<&str>) -> Option<PathBuf> {
    if let Some(learned) = learned.filter(|path| has_extension(path, kind)) { return Some(learned.to_path_buf()); }
    let folders = folders(kind, program, rom);
    match kind {
        Kind::RetroArch => {
            let name = format!("{}.srm", stem(rom)?);
            let root = folders.first()?;
            // Core 3.3.0: only where its settings say it looks: a file left there by an older setting is never taken for the save.
            let config = std::fs::read_to_string(program.parent()?.join("retroarch.cfg")).ok();
            let sort = retroarch_sort(config.as_deref());
            let flat = root.join(&name);
            let named = core.and_then(|core| retroarch_core_folder(program, config.as_deref(), core));
            let written = |path: &PathBuf| std::fs::metadata(path).and_then(|meta| meta.modified()).ok();
            if sort.beside_game && (sort.by_folder || sort.by_core == Some(true)) {
                // Beside the games and sorted too: where it already is, never guessed before the first save.
                let inside = rom.parent().and_then(Path::file_name).map(|folder| root.join(folder));
                return [Some(root.clone()), inside].into_iter().flatten()
                    .flat_map(|place| [named.as_ref().map(|core| place.join(core).join(&name)), Some(place.join(&name))]).flatten()
                    .filter(|path| path.is_file()).max_by_key(written);
            }
            if sort.beside_game || sort.by_core == Some(false) { return Some(flat); }
            // Only this game's core's folder: another console's game of the same name is in another. RetroArch makes it the
            // first time it plays anything with that core; before that nothing is guessed.
            let own = named.map(|core| root.join(core));
            if let Some(own) = own.as_ref().filter(|_| sort.by_core == Some(true)) { return own.is_dir().then(|| own.join(&name)); }
            let below: Vec<PathBuf> = match own {
                Some(own) => vec![own.join(&name)],
                None => std::fs::read_dir(root).ok().into_iter().flatten().flatten()
                    .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir())).map(|entry| entry.path().join(&name)).collect(),
            };
            let below = below.into_iter().filter(|path| path.is_file());
            // Sorted by core: which folder is this game's core's isn't known before it saved there once.
            if sort.by_core == Some(true) { return below.max_by_key(written); }
            // Not said: the one written last.
            Some(std::iter::once(flat.clone()).filter(|path| path.is_file()).chain(below).max_by_key(written).unwrap_or(flat))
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
        for console in ["sega-cd", "fbneo", "dos", "scummvm"] { assert!(kind_for("retroarch", Some(console)).is_err(), "{console}"); }
        assert!(kind_for("retroarch", Some("snes")).is_ok() && kind_for("mgba", Some("gba")).is_ok() && kind_for("mesen", Some("nes")).is_err());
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
        assert_eq!(save_file(Kind::RetroArch, &program, &rom, None, None, Some("whatever.srm")),
            Some(root.join("retroarch").join("saves").join("Super Metroid (USA).srm")));
        // Sorted by core: found one level down.
        std::fs::create_dir_all(root.join("retroarch").join("saves").join("Snes9x")).unwrap();
        std::fs::write(root.join("retroarch").join("saves").join("Snes9x").join("Super Metroid (USA).srm"), b"x").unwrap();
        assert_eq!(save_file(Kind::RetroArch, &program, &rom, None, None, None),
            Some(root.join("retroarch").join("saves").join("Snes9x").join("Super Metroid (USA).srm")));
        assert_eq!(save_file(Kind::BesideRom, &program, &rom, None, None, None), Some(root.join("roms").join("Super Metroid (USA).sav")));
        // Its settings say where: a stale file elsewhere is never taken for it.
        let config = root.join("retroarch").join("retroarch.cfg");
        std::fs::write(root.join("retroarch").join("saves").join("Super Metroid (USA).srm"), b"stale").unwrap();
        std::fs::write(&config, "sort_savefiles_enable = \"true\"\n").unwrap();
        assert_eq!(save_file(Kind::RetroArch, &program, &rom, None, None, None),
            Some(root.join("retroarch").join("saves").join("Snes9x").join("Super Metroid (USA).srm")));
        assert_eq!(save_file(Kind::RetroArch, &program, &root.join("roms").join("Never Played.sfc"), None, None, None), None);
        // Another console's game of the same name: its save is never this one's, and RomM's goes where the core reads it.
        let saves = root.join("retroarch").join("saves");
        std::fs::create_dir_all(root.join("retroarch").join("info")).unwrap();
        std::fs::write(root.join("retroarch").join("info").join("genesis_plus_gx_libretro.info"), "display_name = \"Sega (x)\"\ncorename = \"Genesis Plus GX\"\n").unwrap();
        let mega = |core: &str| save_file(Kind::RetroArch, &program, &root.join("roms").join("Super Metroid (USA).md"), Some(core), None, None);
        assert_eq!(mega("genesis_plus_gx_libretro"), None, "no folder of its own yet, and never the SNES game's save");
        std::fs::create_dir_all(saves.join("Genesis Plus GX")).unwrap();
        assert_eq!(mega("genesis_plus_gx_libretro"), Some(saves.join("Genesis Plus GX").join("Super Metroid (USA).srm")));
        assert_eq!(mega("unknown_libretro"), Some(saves.join("Snes9x").join("Super Metroid (USA).srm")));
        std::fs::write(&config, "savefiles_in_content_dir = \"true\"\nsort_savefiles_enable = \"true\"\n").unwrap();
        assert_eq!(mega("genesis_plus_gx_libretro"), None);
        std::fs::write(&config, "sort_savefiles_enable = \"false\"\nsort_savefiles_by_content_enable = \"true\"\n").unwrap();
        assert_eq!(save_file(Kind::RetroArch, &program, &rom, None, None, None),
            Some(root.join("retroarch").join("saves").join("roms").join("Super Metroid (USA).srm")));
        std::fs::write(&config, "savefiles_in_content_dir = \"true\"\n").unwrap();
        assert_eq!(save_file(Kind::RetroArch, &program, &rom, None, None, None), Some(root.join("roms").join("Super Metroid (USA).srm")));
        std::fs::remove_file(&config).unwrap();
        // DuckStation: RomM's name, never a shared card.
        let duck = root.join("duck").join("duckstation.exe");
        std::fs::create_dir_all(root.join("duck").join("memcards")).unwrap();
        assert_eq!(save_file(Kind::DuckStation, &duck, &rom, None, None, Some("Crash Bandicoot (USA)_1.mcd")),
            Some(root.join("duck").join("memcards").join("Crash Bandicoot (USA)_1.mcd")));
        assert_eq!(save_file(Kind::DuckStation, &duck, &rom, None, None, Some("shared_card_1.mcd")), None);
        assert_eq!(save_file(Kind::DuckStation, &duck, &rom, None, None, Some("..\\evil.mcd")), None);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_remembered_file_counts_only_where_the_emulator_reads_now() {
        let root = std::env::temp_dir().join(format!("core-saves-moved-{}", std::process::id()));
        let (old, new) = (root.join("emudeck").join("memcards"), root.join("core").join("memcards"));
        for dir in [&old, &new] { std::fs::create_dir_all(dir).unwrap(); }
        let card = old.join("Crash (USA)_1.mcd");
        std::fs::write(&card, b"old").unwrap();
        assert_eq!(in_use(&card, &[old.clone()]), Some(card.clone()));
        assert_eq!(in_use(&card, &[new.clone()]), None, "EmuDeck's card is never read or written for Core's copy");
        assert_eq!(in_use(&root.join("core").join("memcards-old").join("x.mcd"), &[new.clone()]), None);
        std::fs::write(new.join("Crash (USA)_1.mcd"), b"moved").unwrap();
        assert_eq!(in_use(&card, &[new.clone()]), Some(new.join("Crash (USA)_1.mcd")));
        assert_eq!(remembered(Kind::BesideRom, &root.join("x.exe"), &new.join("x.gba"), None), None);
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
