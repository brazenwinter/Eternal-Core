//! Core 3.3.0: saves that stay with the games. mGBA and melonDS on their own write each game's save (and save states)
//! beside the ROM, unless their settings name a folder of their own: mGBA's `savegamePath` and `savestatePath`
//! (config.ini), melonDS's `SaveFilePath` and `SavestatePath` (melonDS.toml). backup.rs copies those files only (never the
//! games beside them), and save sync (places.rs) follows the folder.
//!
//! EmuDeck always names a folder. `bring` says what a move (emu_move.rs) copies: the files of that folder into the one Core's
//! copy reads, or into `saves` and `states` in Core's copy's own data folder, which `tell` then names in its settings. Both
//! emulators read `<that folder>/<game>.sav` and nothing deeper (mGBA 0.10.5 core/directories.c, melonDS 1.1 getAssetPath).

use std::path::{Path, PathBuf};

/// Whether this emulator keeps its saves this way.
pub fn beside_games(preset: &str) -> bool { matches!(preset, "mgba" | "melonds") }

/// Which emulator a program is, for the callers that only have its path.
pub fn preset_of(program: &Path) -> Option<&'static str> {
    let name = program.file_name()?.to_str()?.to_ascii_lowercase();
    match name.as_str() { "mgba.exe" => Some("mgba"), "melonds.exe" => Some("melonds"), _ => None }
}

/// A save or a save state of either (`.sav`, mGBA's `.ss0` to `.ss9`, melonDS's `.ml1` to `.ml8`).
pub fn is_save(name: &str) -> bool {
    let Some((stem, extension)) = name.rsplit_once('.') else { return false };
    !stem.is_empty() && matches!(extension.to_ascii_lowercase().as_bytes(), b"sav" | [b's', b's', b'0'..=b'9'] | [b'm', b'l', b'0'..=b'9'])
}

/// The same for one of the two: "saves" or "states".
pub fn is_a(name: &str, what: &str) -> bool {
    is_save(name) && (what == "saves") == name.to_ascii_lowercase().ends_with(".sav")
}

/// Pure: one value of mGBA's config.ini (any section), when it's set.
pub fn mgba_value(config: &str, key: &str) -> Option<String> {
    config.lines().find_map(|line| {
        let (name, value) = line.trim().split_once('=')?;
        (name.trim().eq_ignore_ascii_case(key)).then(|| value.trim().trim_matches('"').to_owned())
    }).filter(|value| !value.is_empty())
}

/// Pure: one value of melonDS.toml, at the top or inside one of its tables (`[Instance0]`), when it's set.
pub fn melonds_value(config: &str, key: &str) -> Option<String> {
    fn find(table: &dyn toml_edit::TableLike, key: &str, depth: usize) -> Option<String> {
        if let Some(value) = table.get(key).and_then(|item| item.as_str()).map(str::trim).filter(|value| !value.is_empty()) { return Some(value.to_owned()); }
        if depth == 0 { return None; }
        table.iter().filter_map(|(_, item)| item.as_table_like()).find_map(|inner| find(inner, key, depth - 1))
    }
    let document = config.parse::<toml_edit::DocumentMut>().ok()?;
    find(document.as_table(), key, 2)
}

/// The settings files the emulator may read, the portable one first.
fn configs(preset: &str, program: &Path) -> Vec<PathBuf> {
    let Some(base) = program.parent() else { return Vec::new() };
    let known = |name: &str| std::env::var_os(name).map(PathBuf::from).filter(|path| path.is_absolute());
    let mut list = Vec::new();
    match preset {
        "mgba" => {
            if base.join("portable.ini").is_file() { return vec![base.join("config.ini")]; }
            list.extend(known("APPDATA").map(|dir| dir.join(r"mGBA").join("config.ini")));
        }
        "melonds" => {
            if base.join("portable").is_dir() { return vec![base.join("portable").join("melonDS.toml")]; }
            list.push(base.join("melonDS.toml"));
            list.extend(known("LOCALAPPDATA").map(|dir| dir.join("melonDS").join("melonDS").join("melonDS.toml")));
        }
        _ => {}
    }
    list
}

/// The folders its settings name for saves and save states, as (what, folder): none means beside each game.
pub fn own_folders(preset: &str, program: &Path) -> Vec<(&'static str, PathBuf)> { read_folders(preset, program).unwrap_or_default() }

/// Whether its settings say where its saves are: false when they're there but can't be read, or are melonDS's older kind
/// (melonDS.ini), which melonDS only takes over at its next start.
pub fn readable(preset: &str, program: &Path) -> bool {
    let files = configs(preset, program);
    let old = preset == "melonds" && !files.iter().any(|file| file.is_file()) && files.iter().any(|file| file.with_extension("ini").is_file());
    !old && read_folders(preset, program).is_ok()
}

/// The same, with Err when its settings are there but can't be read.
fn read_folders(preset: &str, program: &Path) -> Result<Vec<(&'static str, PathBuf)>, ()> {
    let Some(base) = program.parent() else { return Ok(Vec::new()) };
    let Some(file) = configs(preset, program).into_iter().find(|path| path.is_file()) else { return Ok(Vec::new()) };
    let text = std::fs::read_to_string(file).map_err(|_| ())?;
    if preset == "melonds" && text.parse::<toml_edit::DocumentMut>().is_err() { return Err(()); }
    let read = |mgba: &str, melonds: &str| if preset == "mgba" { mgba_value(&text, mgba) } else { melonds_value(&text, melonds) };
    Ok([("saves", read("savegamePath", "SaveFilePath")), ("states", read("savestatePath", "SavestatePath"))].into_iter()
        .filter_map(|(what, value)| Some((what, base.join(value?)))).collect())
}

/// The folder a portable copy keeps its data in (Core's own always are): its settings are there too.
fn portable_data(preset: &str, program: &Path) -> Option<PathBuf> {
    let base = program.parent()?;
    match preset {
        "mgba" if base.join("portable.ini").is_file() => Some(base.to_path_buf()),
        "melonds" => Some(base.join("portable")).filter(|folder| folder.is_dir()),
        _ => None,
    }
}

/// Core 3.3.0: "saves" or "states" a move copies: from where, into where, and whether Core's copy has to be told of it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Bring { pub what: &'static str, pub from: PathBuf, pub into: PathBuf, pub tell: bool }

/// Whether `folder` holds a file of that kind, at most `depth` folders down.
fn holds(folder: &Path, what: &str, depth: u32) -> bool {
    std::fs::read_dir(folder).into_iter().flatten().flatten().take(100_000).any(|entry| match entry.file_type() {
        Ok(kind) if kind.is_dir() => depth > 0 && holds(&entry.path(), what, depth - 1),
        Ok(_) => entry.file_name().to_str().is_some_and(|name| is_a(name, what)),
        Err(_) => false,
    })
}

/// What to copy so that Core's copy (`into`) finds the saves of `from`, or why it wouldn't find them. `games`: the folders the
/// games are in. Saves beside the games need nothing, unless Core's copy looks in a folder of its own.
pub fn bring(preset: &str, from: &Path, into: &Path, games: &[String]) -> Result<Vec<Bring>, String> {
    if !beside_games(preset) { return Ok(Vec::new()); }
    let theirs = read_folders(preset, from).map_err(|()| "Core couldn't read where this copy keeps its saves, so it stays as it is")?;
    let mine = read_folders(preset, into).map_err(|()| "Core couldn't read where its own copy keeps saves, so nothing was switched")?;
    let folder = |list: &[(&'static str, PathBuf)], what: &str| list.iter().find(|(kind, _)| *kind == what).map(|(_, folder)| folder.clone());
    let beside = |what: &str| games.iter().any(|folder| holds(Path::new(folder), what, 4));
    let played = configs(preset, into).iter().any(|file| file.is_file());
    let mut list = Vec::new();
    for what in ["saves", "states"] {
        match (folder(&theirs, what), folder(&mine, what)) {
            (Some(there), mine) => {
                if !there.is_dir() {
                    // The emulator makes a folder for states itself the first time.
                    if what == "states" && there.parent().is_some_and(Path::is_dir) { continue; }
                    return Err(format!("This copy keeps its saves in {}, which isn't there now, so it stays as it is", there.display()));
                }
                if mine.as_ref().is_some_and(|mine| same(&mine.to_string_lossy(), &there.to_string_lossy())) || !holds(&there, what, 0) { continue; }
                let tell = mine.is_none();
                // Told of a folder now, Core's copy wouldn't look beside the games any more.
                if tell && played && beside(what) {
                    return Err("Core's own copy already has saves beside the games, and it can't use both, so this copy stays as it is".into());
                }
                let into = match mine {
                    Some(mine) => mine,
                    None => portable_data(preset, into).ok_or("Core couldn't read where its own copy keeps saves, so nothing was switched")?.join(what),
                };
                list.push(Bring { what, from: there, into, tell });
            }
            (None, Some(mine)) if beside(what) => {
                return Err(format!("This copy keeps its saves beside the games, but Core's own keeps them in {}, so this copy stays as it is", mine.display()));
            }
            _ => {}
        }
    }
    Ok(list)
}

/// Pure: the settings of Core's copy with those folders named. None when they can't be read.
fn told(preset: &str, text: &str, own: &[Bring]) -> Option<String> {
    let named = own.iter().filter(|one| one.tell).map(|one| Some((one.what == "saves", one.into.to_str()?.replace('\\', "/")))).collect::<Option<Vec<_>>>()?;
    if preset == "mgba" {
        let mut next = text.to_owned();
        for (saves, folder) in named {
            crate::emulators::emulator_ini::set_or_add_windows(&mut next, "ports.qt", if saves { "savegamePath" } else { "savestatePath" }, &folder)?;
        }
        return Some(next);
    }
    let mut document = text.parse::<toml_edit::DocumentMut>().ok()?;
    let table = document.entry("Instance0").or_insert(toml_edit::Item::Table(toml_edit::Table::new())).as_table_like_mut()?;
    for (saves, folder) in named { table.insert(if saves { "SaveFilePath" } else { "SavestatePath" }, toml_edit::value(folder)); }
    Some(document.to_string())
}

/// Names the folders `bring` chose in the settings of Core's copy. Err: the file that couldn't be changed.
pub fn tell(preset: &str, into: &Path, own: &[Bring]) -> Result<(), String> {
    let name = if preset == "mgba" { "config.ini" } else { "melonDS.toml" };
    let file = portable_data(preset, into).ok_or(name)?.join(name);
    let text = match std::fs::read_to_string(&file) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(_) => return Err(name.into()),
    };
    let next = told(preset, &text, own).ok_or(name)?;
    let part = file.with_file_name(format!("{name}.core-copy"));
    std::fs::write(&part, next).and_then(|()| std::fs::rename(&part, &file)).map_err(|_| { let _ = std::fs::remove_file(&part); name.to_owned() })
}

/// The one folder every game's save goes to, when the settings name one.
pub fn save_folder(preset: &str, program: &Path) -> Option<PathBuf> {
    own_folders(preset, program).into_iter().find(|(what, _)| *what == "saves").map(|(_, folder)| folder)
}

/// Copies the save files under `from` into `to`, folders kept, never anything else (the games stay out). Returns how many.
/// Core 3.4.0 (code check note N0056): counting what couldn't be copied; `replace` puts each file in through a temporary
/// file and a rename (a restore, so a copy that breaks off never cuts the live save short). (Join: the old uncounted
/// `copy_saves` had no caller left and went.)
pub fn copy_saves_counted(from: &Path, to: &Path, budget: &mut u64, replace: bool, failed: &mut u32) -> u32 {
    let mut seen = 0;
    walk(from, to, budget, 4, &mut seen, replace, failed)
}

fn walk(from: &Path, to: &Path, budget: &mut u64, depth: u32, seen: &mut u32, replace: bool, failed: &mut u32) -> u32 {
    let mut copied = 0;
    for entry in std::fs::read_dir(from).into_iter().flatten().flatten() {
        *seen += 1;
        if *seen > 100_000 { return copied; }
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_symlink() { continue; }
        let target = to.join(entry.file_name());
        if kind.is_dir() {
            if depth > 0 { copied += walk(&entry.path(), &target, budget, depth - 1, seen, replace, failed); }
            continue;
        }
        if !entry.file_name().to_str().is_some_and(is_save) { continue; }
        let size = entry.metadata().map(|meta| meta.len()).unwrap_or(u64::MAX);
        if size > *budget || std::fs::create_dir_all(to).is_err() { *failed += 1; continue; }
        // A save the emulator holds open is skipped when backing up (counted, so a restore says so).
        let done = if replace { crate::eternal::safe_files::copy_replace(&entry.path(), &target).is_ok() } else { std::fs::copy(entry.path(), &target).is_ok() };
        if done { *budget -= size; copied += 1; } else { *failed += 1; }
    }
    copied
}

/// Where the games of a copied folder were, written beside the copies so they go back to the same place.
const PLACE: &str = "folder.txt";

/// Copies the saves of one emulator into a restore point (`target` is its folder there). `folders`: its games' folders.
pub fn keep(preset: &str, program: &Path, folders: &[String], target: &Path, budget: &mut u64, failed: &mut u32) -> bool {
    let mut copied = 0;
    for (what, folder) in own_folders(preset, program) { copied += copy_saves_counted(&folder, &target.join("own").join(what), budget, false, failed); }
    for (index, folder) in folders.iter().enumerate().filter(|(_, folder)| Path::new(folder.as_str()).is_absolute()) {
        let into = target.join("games").join(index.to_string());
        let found = copy_saves_counted(Path::new(folder), &into.join("files"), budget, false, failed);
        if found > 0 {
            if std::fs::write(into.join(PLACE), folder).is_ok() { copied += found; } else { *failed += 1; }
        }
    }
    copied > 0
}

/// Puts them back: only into a folder that's still one of the emulator's own or his games', never into OneDrive.
pub fn put_back(preset: &str, program: &Path, folders: &[String], source: &Path) -> Result<(), String> {
    const FAILED: &str = "Couldn't put the saves back";
    let mut budget = u64::MAX;
    // Core 3.4.0 (code check 1, note N0056): every file through a temporary file and a rename, and any that didn't go
    // back is an error, not only "none did".
    let mut put = |from: &Path, to: &Path| -> Result<(), String> {
        if !from.is_dir() { return Ok(()); }
        if crate::eternal::core_folders::is_onedrive(to) { return Err("Those saves were in OneDrive, where Core never writes".into()); }
        let mut failed = 0;
        let copied = copy_saves_counted(from, to, &mut budget, true, &mut failed);
        if failed > 0 { return Err(format!("{failed} save file(s) couldn't be put back. Is the emulator still open?")); }
        if copied == 0 { return Err(FAILED.into()); }
        Ok(())
    };
    for (what, folder) in own_folders(preset, program) { put(&source.join("own").join(what), &folder)?; }
    let mut skipped: Vec<String> = Vec::new();
    for entry in std::fs::read_dir(source.join("games")).into_iter().flatten().flatten() {
        let Ok(was) = std::fs::read_to_string(entry.path().join(PLACE)) else { continue };
        let was = was.trim();
        if !folders.iter().any(|folder| same(folder, was)) {
            crate::log::warn(&format!("[core] backup: {preset} saves not put back into {was}: its games aren't there any more"));
            skipped.push(was.to_owned());
            continue;
        }
        put(&entry.path().join("files"), Path::new(was))?;
    }
    if !skipped.is_empty() { return Err(format!("Saves for {} weren't put back: those games aren't there any more", skipped.join(", "))); }
    Ok(())
}

fn same(a: &str, b: &str) -> bool {
    let plain = |text: &str| text.replace('/', "\\").trim_end_matches('\\').to_lowercase();
    plain(a) == plain(b)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_saves_and_states_count() {
        for name in ["Zelda.sav", "Zelda.SAV", "Zelda.ss1", "Mario Kart DS.ml3"] { assert!(is_save(name), "{name}"); }
        for name in ["Zelda.gba", "Zelda.nds", "Zelda.srm", ".sav", "sav", "Zelda.ssx", "Zelda.ml", "Zelda.ss10"] { assert!(!is_save(name), "{name}"); }
    }

    #[test]
    fn folders_of_their_own_are_read_from_the_settings() {
        let mgba = "[ports.qt]\nsavegamePath=C:/Saves/GBA\nsavestatePath=\n";
        assert_eq!(mgba_value(mgba, "savegamePath").as_deref(), Some("C:/Saves/GBA"));
        assert_eq!(mgba_value(mgba, "savestatePath"), None);
        let melonds = "Other = 1\n[Instance0]\nSaveFilePath = 'D:\\Saves\\DS'\nSavestatePath = \"\"\n";
        assert_eq!(melonds_value(melonds, "SaveFilePath").as_deref(), Some(r"D:\Saves\DS"));
        assert_eq!(melonds_value(melonds, "SavestatePath"), None);
        assert_eq!(melonds_value("not toml [", "SaveFilePath"), None);
        assert_eq!(preset_of(Path::new("C:/e/mGBA.exe")), Some("mgba"));
        assert_eq!(preset_of(Path::new("C:/e/retroarch.exe")), None);
        assert!(is_a("Zelda.SAV", "saves") && !is_a("Zelda.SAV", "states") && is_a("Zelda.ss1", "states") && !is_a("Zelda.gba", "states"));
    }

    #[test]
    fn cores_copy_is_told_of_the_folder_and_nothing_else_changes() {
        let own = [Bring { what: "saves", from: "D:/x".into(), into: PathBuf::from(r"C:\Core\saves"), tell: true },
            Bring { what: "states", from: "D:/y".into(), into: "D:/mine".into(), tell: false }];
        let mgba = told("mgba", "[ports.qt]\nvolume=256\n", &own).unwrap();
        assert_eq!((mgba_value(&mgba, "savegamePath").as_deref(), mgba_value(&mgba, "savestatePath")), (Some("C:/Core/saves"), None));
        assert!(mgba.contains("volume=256") && mgba.starts_with("[ports.qt]"));
        assert_eq!(mgba_value(&told("mgba", "", &own).unwrap(), "savegamePath").as_deref(), Some("C:/Core/saves"));
        let melonds = told("melonds", "[Instance0]\nEnableCheats = true\n[Screen]\nFilter = true\n", &own).unwrap();
        assert_eq!(melonds_value(&melonds, "SaveFilePath").as_deref(), Some("C:/Core/saves"));
        assert!(melonds.contains("EnableCheats = true") && melonds.contains("[Screen]") && !melonds.contains("SavestatePath"));
        assert!(told("melonds", "", &own).unwrap().contains("[Instance0]"));
        assert!(told("melonds", "not toml [", &own).is_none());
    }

    #[test]
    fn a_move_brings_a_folder_of_saves_or_says_why_not() {
        let root = std::env::temp_dir().join(format!("core-own-bring-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (theirs, core, saves, games) = (root.join("deck").join("melonDS.exe"), root.join("core").join("melonDS.exe"), root.join("saves"), root.join("roms"));
        for folder in [&root.join("deck"), &root.join("core").join("portable"), &games] { std::fs::create_dir_all(folder).unwrap(); }
        let roms = [games.to_string_lossy().into_owned()];
        let look = || bring("melonds", &theirs, &core, &roms);
        let named = |folder: &Path| format!("[Instance0]\nSaveFilePath = '{0}'\nSavestatePath = '{0}'\n", folder.display());
        std::fs::write(theirs.with_file_name("melonDS.toml"), named(&saves)).unwrap();
        assert!(look().unwrap_err().contains("isn't there now"));
        std::fs::create_dir_all(&saves).unwrap();
        assert_eq!(look(), Ok(Vec::new()), "nothing saved yet");
        std::fs::write(saves.join("Mario.sav"), "1").unwrap();
        let data = root.join("core").join("portable");
        let told = Bring { what: "saves", from: saves.clone(), into: data.join("saves"), tell: true };
        assert_eq!(look(), Ok(vec![told.clone()]));
        // A save beside the games is only Core's own copy's once that has run.
        std::fs::write(games.join("Kirby.sav"), "2").unwrap();
        assert_eq!(look(), Ok(vec![told]));
        std::fs::write(data.join("melonDS.toml"), "").unwrap();
        assert!(look().unwrap_err().contains("beside the games"));
        // Core's copy has a folder: they go there.
        std::fs::write(data.join("melonDS.toml"), named(&root.join("mine"))).unwrap();
        assert_eq!(look(), Ok(vec![Bring { what: "saves", from: saves.clone(), into: root.join("mine"), tell: false }]));
        // Theirs are beside the games, where Core's copy wouldn't look.
        std::fs::write(theirs.with_file_name("melonDS.toml"), "").unwrap();
        assert!(look().unwrap_err().contains("beside the games"));
        std::fs::write(theirs.with_file_name("melonDS.toml"), "not toml [").unwrap();
        assert!(look().unwrap_err().contains("couldn't read"));
        assert_eq!(bring("dolphin", &theirs, &core, &roms), Ok(Vec::new()));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn saves_beside_the_games_come_and_go_without_the_games() {
        let root = std::env::temp_dir().join(format!("core-own-saves-{}", std::process::id()));
        let games = root.join("roms").join("gba");
        std::fs::create_dir_all(games.join("hacks")).unwrap();
        std::fs::create_dir_all(root.join("mgba")).unwrap();
        std::fs::write(root.join("mgba").join("portable.ini"), "").unwrap();
        for (name, bytes) in [("Zelda.gba", "game"), ("Zelda.sav", "save"), ("Zelda.ss1", "state"), ("hacks/Emerald.sav", "hack")] {
            std::fs::write(games.join(name), bytes).unwrap();
        }
        let program = root.join("mgba").join("mGBA.exe");
        let folders = vec![games.to_string_lossy().into_owned()];
        let point = root.join("point");
        let mut budget = u64::MAX;
        let mut failed = 0;
        assert!(keep("mgba", &program, &folders, &point, &mut budget, &mut failed));
        assert_eq!(failed, 0);
        assert!(!point.join("games").join("0").join("files").join("Zelda.gba").exists(), "the game stays out");
        std::fs::write(games.join("Zelda.sav"), "newer").unwrap();
        put_back("mgba", &program, &folders, &point).unwrap();
        assert_eq!(std::fs::read(games.join("Zelda.sav")).unwrap(), b"save");
        assert_eq!(std::fs::read(games.join("hacks").join("Emerald.sav")).unwrap(), b"hack");
        assert_eq!(std::fs::read(games.join("Zelda.gba")).unwrap(), b"game");
        // Another folder than the one they came from is never written.
        std::fs::write(games.join("Zelda.sav"), "mine").unwrap();
        // Core 3.4.0 (note N0056): and that is said, not a quiet success.
        assert!(put_back("mgba", &program, &[root.join("elsewhere").to_string_lossy().into_owned()], &point).unwrap_err().contains("aren't there"));
        assert_eq!(std::fs::read(games.join("Zelda.sav")).unwrap(), b"mine");
        let _ = std::fs::remove_dir_all(&root);
    }
}
