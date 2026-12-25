//! Core 3.3.0: where an emulator really keeps its saves. backup.rs `emulator_folders` names the usual folders; each emulator
//! can also be told to keep them somewhere else in its own settings (EmuDeck does, for one). This reads those settings, for
//! the restore points (backup.rs), the move into Core's own copy (emu_move.rs) and save sync (saves/places.rs):
//!
//! - RetroArch `savefile_directory`, `savestate_directory` · PCSX2 `[Folders]` · DuckStation `[MemoryCards] Directory`,
//!   `[Folders] SaveStates` · Dolphin `NANDRootPath` · RPCS3 `config/vfs.yml` and its user · Vita3K `pref-path` (portable
//!   copies use `portable\fs`) and its user · Cemu `mlc_path` · PPSSPP `installed.txt` · Eden and Azahar `[Data Storage]` ·
//!   Xenia `content_root` · Mesen's own folders · Mednafen `filesys.path_*` · MAME `*_directory` · shadPS4 `saveDataPath`.
//! - `also()`: single cards and folders kept apart from those (Dolphin's cards, Flycast's memory units, a DuckStation card).
//! - `carried()`: the choices without which Core's copy wouldn't read the saves it was given (which card is in which slot).
//!
//! Settings that can't be read are never guessed, and a folder they name that isn't there is never passed over (`missing`):
//! the move then stops and says so. Only reads; nothing is written here.

use std::path::{Path, PathBuf};

use super::core_folders::documents_candidates;

/// Where one of `emulator_folders`' folders is for a copy.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Place {
    /// The usual place in the copy's own folder (an emulator that isn't portable may have it in Documents or AppData).
    Usual(PathBuf),
    /// Where its settings say, there or not.
    Named(PathBuf),
    /// Its settings can't be read, so nobody knows.
    Unread,
}

impl Place {
    pub fn path(self) -> Option<PathBuf> { match self { Self::Usual(path) | Self::Named(path) => Some(path), Self::Unread => None } }
}

/// A card or folder kept apart from the usual folders.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Also {
    /// Its name in a restore point.
    pub key: String,
    /// A file or a folder, there or not.
    pub path: PathBuf,
    /// Where it belongs in a copy that uses the usual folders.
    pub into: String,
    pub states: bool,
    /// The folder its settings name for it, while the emulator reads it from there.
    pub folder: Option<PathBuf>,
}

/// `relative` (written with `\`) under `base`.
pub fn under(base: &Path, relative: &str) -> PathBuf {
    let mut path = base.to_path_buf();
    path.extend(relative.split(['\\', '/']).filter(|part| !part.is_empty()));
    path
}

/// Whether a folder of `emulator_folders` holds save states, not saves.
pub fn is_states(relative: &str) -> bool { relative.to_ascii_lowercase().contains("state") || relative == "sta" || relative == "mcs" }

/// Whether finding this folder means the saves were found (not states, trophies or Switch players alone).
pub fn holds_saves(relative: &str) -> bool { !is_states(relative) && !relative.ends_with("trophy") && relative != SWITCH_PLAYERS }

/// Eden's players (`profiles.dat` and their pictures): each Switch save belongs to one of them, so without this folder Core's
/// copy shows no saves at all. The whole way down: EmuDeck makes `avators` itself a link, and only the top of a walk is followed.
pub const SWITCH_PLAYERS: &str = r"user\nand\system\save\8000000000000010\su\avators";

// ——— Reading settings ———

/// A settings file's text: None when it isn't there, Err when it can't be read. Not strict about its encoding.
fn read(path: &Path) -> Result<Option<String>, ()> {
    match std::fs::metadata(path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Ok(meta) if meta.is_file() && meta.len() <= 4 * 1024 * 1024 =>
            std::fs::read(path).map(|bytes| Some(String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}').to_owned())).map_err(|_| ()),
        _ => Err(()),
    }
}

/// The settings that say where an emulator's folders are.
struct Settings {
    file: PathBuf,
    /// What its folders start from.
    root: PathBuf,
    /// The usual folders are under `root` too (a portable copy); else they're looked for in Documents and AppData as before.
    own: bool,
}

fn known(name: &str) -> Option<PathBuf> { std::env::var_os(name).map(PathBuf::from).filter(|path| path.is_absolute()) }

fn settings(preset: &str, program: &Path) -> Option<Settings> {
    let base = program.parent()?;
    let own = |file: &str| Some(Settings { file: under(base, file), root: base.to_path_buf(), own: true });
    let there = |list: Vec<(PathBuf, &str)>, own: bool| list.into_iter().map(|(root, file)| Settings { file: under(&root, file), root, own })
        .find(|settings| settings.file.is_file());
    let documents = |folder: &'static str, file: &'static str| documents_candidates().into_iter().map(move |dir| (dir.join(folder), file));
    let roaming = |folder: &str, file: &'static str| known("APPDATA").map(|dir| (dir.join(folder), file));
    match preset {
        "pcsx2" => {
            let marker = base.join("portable.txt");
            if !marker.is_file() && !base.join("portable.ini").is_file() { return there(documents("PCSX2", r"inis\PCSX2.ini").collect(), false); }
            // portable.txt may name a folder of its own.
            let root = base.join(read(&marker).ok().flatten().unwrap_or_default().trim());
            Some(Settings { file: under(&root, r"inis\PCSX2.ini"), root, own: true })
        }
        "duckstation" => {
            if base.join("portable.txt").is_file() || base.join("settings.ini").is_file() { return own("settings.ini"); }
            there(documents("DuckStation", "settings.ini").collect(), false)
                .or_else(|| there(known("LOCALAPPDATA").map(|dir| (dir.join("DuckStation"), "settings.ini")).into_iter().collect(), true))
        }
        "dolphin" => {
            if base.join("portable.txt").is_file() || base.join("User").is_dir() { return own(r"User\Config\Dolphin.ini"); }
            there(documents("Dolphin Emulator", r"Config\Dolphin.ini").chain(roaming("Dolphin Emulator", r"Config\Dolphin.ini")).collect(), false)
        }
        "cemu" => {
            let portable = base.join("portable");
            if portable.is_dir() { return Some(Settings { file: portable.join("settings.xml"), root: portable, own: true }); }
            if base.join("settings.xml").is_file() { return own("settings.xml"); }
            there(roaming("Cemu", "settings.xml").into_iter().collect(), false)
        }
        "flycast" => own("emu.cfg"),
        "eden" if base.join("user").is_dir() => own(r"user\config\qt-config.ini"),
        "eden" => there(roaming("eden", r"config\qt-config.ini").into_iter().collect(), false),
        "azahar" if base.join("user").is_dir() => own(r"user\config\qt-config.ini"),
        "azahar" => there(roaming("Azahar", r"config\qt-config.ini").into_iter().collect(), false),
        "xenia" => {
            const FILES: [&str; 2] = ["xenia-canary.config.toml", "xenia.config.toml"];
            there(FILES.iter().map(|file| (base.to_path_buf(), *file)).collect(), true)
                .or_else(|| there(FILES.iter().flat_map(|file| documents("Xenia", file)).collect(), false))
        }
        "mesen" if base.join("settings.json").is_file() => own("settings.json"),
        "mesen" => there(documents("MesenCE", "settings.json").chain(documents("Mesen2", "settings.json")).collect(), false),
        "mednafen" => own("mednafen.cfg"),
        "mame" if base.join("ini").join("mame.ini").is_file() && !base.join("mame.ini").is_file() => own(r"ini\mame.ini"),
        "mame" => own("mame.ini"),
        "shadps4" if base.join("user").is_dir() => own(r"user\config.toml"),
        "shadps4" => there(roaming("shadPS4", "config.toml").into_iter().collect(), false),
        "retroarch" => own("retroarch.cfg"),
        "xbased" => own("xbased.ini"),
        "xemu" if base.join("xemu.toml").is_file() => own("xemu.toml"),
        "xemu" => there(roaming(r"xemu\xemu", "xemu.toml").into_iter().collect(), false),
        _ => None,
    }
}

/// Whether this copy's folders are in its own folder for sure, so Documents and AppData have nothing of it.
pub fn portable(preset: &str, program: &Path) -> bool {
    let beside = |name: &str| program.with_file_name(name);
    match preset {
        // PPSSPP looks in Documents only when installed.txt is there and names nothing else.
        "ppsspp" => match read(&beside("installed.txt")) {
            Ok(None) => beside("memstick").is_dir(),
            Ok(Some(text)) => !text.lines().next().unwrap_or_default().trim().is_empty(),
            Err(()) => false,
        },
        "xenia" if beside("portable.txt").is_file() => true,
        _ => settings(preset, program).is_some_and(|settings| settings.own),
    }
}

/// Whether this copy was ever used: its settings are there (each emulator writes them the first time it runs).
pub fn used(preset: &str, program: &Path) -> bool {
    let Some(base) = program.parent() else { return false };
    let root = super::emu_move::data_root(program, preset).unwrap_or_else(|| base.to_path_buf());
    match preset {
        "rpcs3" => root.join("config.yml").is_file() || root.join("config").is_dir() || root.join("GuiConfigs").is_dir(),
        "vita3k" => root.join("config.yml").is_file(),
        "ppsspp" => [under(base, r"memstick\PSP\SYSTEM\ppsspp.ini"), base.join("installed.txt")].iter().any(|path| path.is_file()),
        "shadps4" => settings(preset, program).is_some_and(|settings| settings.file.is_file() || settings.file.with_extension("json").is_file()),
        _ => settings(preset, program).is_some_and(|settings| settings.file.is_file()),
    }
}

// ——— What the settings say ———

/// One value of an .ini: Err when the file has it twice, None when it isn't set.
fn ini(text: &str, group: &str, key: &str) -> Result<Option<String>, ()> {
    crate::emulators::emulator_ini::optional_windows_value(text, group, key).ok_or(())
        .map(|value| value.map(|value| value.trim().trim_matches('"').to_owned()).filter(|value| !value.is_empty()))
}

/// The same from Eden's and Azahar's settings, which write a `\` twice.
fn qt(text: &str, key: &str) -> Result<Option<String>, ()> {
    Ok(ini(text, "Data%20Storage", key)?.map(|value| value.replace("\\\\", "\\")))
}

/// Pure: a `key value` line of Mednafen's and MAME's settings.
fn spaced(text: &str, key: &str) -> Option<String> {
    text.lines().filter_map(|line| line.trim().split_once(char::is_whitespace)).find(|(name, _)| *name == key)
        .map(|(_, value)| value.trim().trim_matches('"').to_owned()).filter(|value| !value.is_empty())
}

/// Pure: Cemu's `<mlc_path>`.
fn cemu_mlc(text: &str) -> Option<String> {
    let (_, rest) = text.split_once("<mlc_path>")?;
    let value = rest.split_once("</mlc_path>")?.0.trim();
    let value = value.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&");
    (!value.is_empty()).then_some(value)
}

/// Pure: Mesen's folder of its own for `what` ("SaveData", "SaveState"), when that's switched on.
fn mesen_folder(text: &str, what: &str) -> Result<Option<String>, ()> {
    if text.trim().is_empty() { return Ok(None); }
    let document: serde_json::Value = serde_json::from_str(text).map_err(|_| ())?;
    let Some(preferences) = document.get("Preferences") else { return Ok(None) };
    if preferences.get(format!("Override{what}Folder")).and_then(serde_json::Value::as_bool) != Some(true) { return Ok(None); }
    Ok(preferences.get(format!("{what}Folder")).and_then(serde_json::Value::as_str).filter(|folder| !folder.trim().is_empty()).map(str::to_owned))
}

/// Pure: shadPS4's `saveDataPath`, in any of its tables.
fn shadps4_saves(text: &str) -> Result<Option<String>, ()> {
    let document = text.parse::<toml_edit::DocumentMut>().map_err(|_| ())?;
    let named = document.as_table().iter().filter_map(|(_, item)| item.as_table_like()?.get("saveDataPath")?.as_str())
        .map(str::trim).find(|path| !path.is_empty()).map(str::to_owned);
    Ok(named)
}

/// The folder an emulator's settings name for `relative`, and what follows it: None when they name none.
fn named(preset: &str, relative: &str, text: &str) -> Result<Option<(String, &'static str)>, ()> {
    let folder = |value: Option<String>, tail: &'static str| Ok(value.map(|value| (value, tail)));
    match (preset, relative) {
        ("pcsx2", "memcards") => folder(ini(text, "Folders", "MemoryCards")?, ""),
        ("pcsx2", "sstates") => folder(ini(text, "Folders", "Savestates")?, ""),
        ("duckstation", "memcards") => folder(ini(text, "MemoryCards", "Directory")?, ""),
        ("duckstation", "savestates") => folder(ini(text, "Folders", "SaveStates")?, ""),
        ("dolphin", r"User\Wii\title") => folder(ini(text, "General", "NANDRootPath")?, "title"),
        ("cemu", _) => folder(cemu_mlc(text), r"usr\save"),
        ("eden", r"user\nand\user\save") => match qt(text, "save_directory")? {
            Some(own) => folder(Some(own), r"user\save"),
            None => folder(qt(text, "nand_directory")?, r"user\save"),
        },
        ("eden", SWITCH_PLAYERS) => folder(qt(text, "nand_directory")?, r"system\save\8000000000000010\su\avators"),
        ("azahar", r"user\sdmc\Nintendo 3DS") if custom_storage(text) => folder(qt(text, "sdmc_directory")?, "Nintendo 3DS"),
        ("mesen", "Saves") => folder(mesen_folder(text, "SaveData")?, ""),
        ("mesen", "SaveStates") => folder(mesen_folder(text, "SaveState")?, ""),
        ("mednafen", "sav") => folder(spaced(text, "filesys.path_sav"), ""),
        ("mednafen", "mcs") => folder(spaced(text, "filesys.path_state"), ""),
        ("mame", "nvram") => folder(spaced(text, "nvram_directory"), ""),
        ("mame", "sta") => folder(spaced(text, "state_directory"), ""),
        ("shadps4", r"user\savedata") => folder(shadps4_saves(text)?, ""),
        _ => Ok(None),
    }
}

/// Azahar's settings keep the 3DS's storage in folders of their own.
pub fn custom_storage(text: &str) -> bool {
    matches!(ini(text, "Data%20Storage", "use_custom_storage"), Ok(Some(value)) if value.eq_ignore_ascii_case("true"))
}

/// PPSSPP's memory stick when `installed.txt` moves it: the folder on its first line (true: it names one), or Documents\PPSSPP.
fn ppsspp_memstick(base: &Path) -> Result<Option<(PathBuf, bool)>, ()> {
    let Some(text) = read(&base.join("installed.txt"))? else { return Ok(None) };
    let line = text.lines().next().unwrap_or_default().trim();
    if line.is_empty() { return super::core_folders::in_emulator_documents("ppsspp", "PPSSPP").map(|folder| Some((folder, false))).ok_or(()); }
    Ok(Some((base.join(line), true)))
}

/// Vita3K's saves for its user (`user-id`, else the only one there, else the first Vita3K makes).
fn vita_user(storage: &Path, user: Option<String>) -> PathBuf {
    let users = under(storage, r"ux0\user");
    let user = user.or_else(|| {
        let mut found = std::fs::read_dir(&users).ok()?.flatten().filter(|entry| entry.path().is_dir())
            .map(|entry| entry.file_name().to_string_lossy().into_owned()).filter(|name| name.bytes().all(|byte| byte.is_ascii_digit()));
        found.next().filter(|_| found.next().is_none())
    }).unwrap_or_else(|| "00".into());
    users.join(user)
}

/// Where a folder is, and the folder the settings name on the way there (None: the emulator's own usual place).
struct Found { path: PathBuf, named: Option<PathBuf> }

/// Pure: whether a folder is `root` or inside it, whatever the slashes and capitals.
fn inside(folder: &Path, root: &Path) -> bool {
    let plain = |path: &Path| path.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase();
    let (folder, root) = (plain(folder), plain(root));
    folder.strip_prefix(&root).is_some_and(|rest| rest.is_empty() || rest.starts_with('\\'))
}

fn look(preset: &str, program: &Path, relative: &str, usual: &Path) -> Result<Found, ()> {
    let base = program.parent().ok_or(())?;
    let own_place = |path: PathBuf| Ok(Found { path, named: None });
    match preset {
        "rpcs3" => {
            let root = crate::emulator_bios::rpcs3_data_root(base, std::env::var_os("RPCS3_CONFIG_DIR").as_deref()).ok_or(())?;
            let (disk, user) = crate::rpcs3_trophies::save_disk(&root).ok_or(())?;
            let what = relative.rsplit('\\').next().unwrap_or(relative);
            let named = Some(disk.clone()).filter(|disk| !inside(disk, &root));
            return Ok(Found { path: disk.join("home").join(user).join(what), named });
        }
        "vita3k" => {
            let Ok((storage, user)) = crate::vita3k_trophies::save_storage(program) else { return Err(()) };
            let standard = known("APPDATA").map(|dir| dir.join("Vita3K"));
            let named = Some(storage.clone()).filter(|storage| !base.join("portable").is_dir() && !standard.is_some_and(|dir| inside(storage, &dir)));
            return Ok(Found { path: vita_user(&storage, user).join(relative.rsplit('\\').next().unwrap_or(relative)), named });
        }
        "ppsspp" => {
            let Some((stick, named)) = ppsspp_memstick(base)? else { return own_place(usual.to_path_buf()) };
            let named = named.then(|| stick.clone());
            let inner = relative.strip_prefix(r"memstick\PSP\").unwrap_or(relative);
            let psp = if stick.file_name().is_some_and(|name| name.eq_ignore_ascii_case("PSP")) { stick } else { stick.join("PSP") };
            return Ok(Found { path: psp.join(inner), named });
        }
        _ => {}
    }
    let Some(settings) = settings(preset, program) else { return own_place(usual.to_path_buf()) };
    let text = read(&settings.file)?.unwrap_or_default();
    // One inside the emulator's own folder is only not made yet when it isn't there.
    let elsewhere = |folder: PathBuf| Some(folder).filter(|folder| !inside(folder, base) && !inside(folder, &settings.root));
    match preset {
        "retroarch" => {
            let (key, beside) = if relative == "states" { ("savestate_directory", "savestates_in_content_dir") } else { ("savefile_directory", "savefiles_in_content_dir") };
            let path = super::emu_move::retroarch_dir(&text, key, &settings.root, relative);
            // Told to keep them beside the games, it doesn't use the folder at all.
            let named = elsewhere(path.clone()).filter(|_| super::emu_move::config_value(&text, beside).as_deref() != Some("true"));
            return Ok(Found { path, named });
        }
        "xenia" => {
            let (storage, content) = crate::xenia_achievements::storage_settings(&text).ok_or(())?;
            let set = |value: Option<String>| value.filter(|value| !value.trim().is_empty());
            let (storage, content) = (set(storage), set(content));
            if storage.is_some() || content.is_some() {
                let root = settings.root.join(storage.unwrap_or_default());
                return Ok(match content {
                    Some(content) => { let path = root.join(content); Found { path: path.clone(), named: elsewhere(path) } }
                    None => Found { path: root.join("content"), named: elsewhere(root) },
                });
            }
        }
        _ => if let Some((value, tail)) = named(preset, relative, &text)? {
            let folder = settings.root.join(value);
            // Eden passes over a folder that isn't there and uses its own (EmuDeck's settings name one of yuzu's).
            if preset != "eden" || folder.is_dir() { return Ok(Found { path: under(&folder, tail), named: elsewhere(folder) }); }
        }
    }
    own_place(if settings.own { inside_root(preset, &settings.root, relative, usual) } else { usual.to_path_buf() })
}

/// The usual folder of a copy whose data folder is `root`. Only DuckStation in AppData and a PCSX2 told so are elsewhere.
fn inside_root(preset: &str, root: &Path, relative: &str, usual: &Path) -> PathBuf {
    if matches!(preset, "pcsx2" | "duckstation") { under(root, relative) } else { usual.to_path_buf() }
}

/// Where `relative` (one of `emulator_folders`' own folders) is for the copy at `program`.
pub fn place(preset: &str, program: &Path, relative: &str) -> Place {
    let Some(root) = super::emu_move::data_root(program, preset) else { return Place::Unread };
    let usual = under(&root, relative);
    match look(preset, program, relative, &usual) {
        Ok(found) if found.path == usual => Place::Usual(usual),
        Ok(found) => Place::Named(found.path),
        Err(()) => Place::Unread,
    }
}

/// The folder this copy's settings name for `relative`, or a link in its place leads to, when it isn't there now (a drive
/// that's away, a folder renamed). A folder that isn't made yet is no such thing: that emulator has no saves so far.
pub fn missing(preset: &str, program: &Path, relative: &str) -> Option<PathBuf> {
    let usual = under(&super::emu_move::data_root(program, preset)?, relative);
    let found = look(preset, program, relative, &usual).ok()?;
    found.named.filter(|folder| !folder.is_dir()).or_else(|| broken_link(&found.path))
}

/// Where a link on the way to `path` leads, when that isn't there (EmuDeck links whole folders to its own drive).
fn broken_link(path: &Path) -> Option<PathBuf> {
    let link = path.ancestors().find(|part| std::fs::symlink_metadata(part).is_ok())?;
    if std::fs::metadata(link).is_ok() { return None; }
    Some(std::fs::read_link(link).unwrap_or_else(|_| link.to_path_buf()))
}

// ——— Cards and folders of their own ———

/// Pure: a Dolphin card file for each region ("MemoryCardA.USA.raw"): Dolphin puts the region of the game in the name.
fn dolphin_cards(path: &Path) -> Vec<(&'static str, PathBuf)> {
    let (Some(stem), Some(extension)) = (path.file_stem().and_then(|stem| stem.to_str()), path.extension().and_then(|ext| ext.to_str())) else { return Vec::new() };
    let plain = match stem.rsplit_once('.') { Some((plain, region)) if matches!(region.to_ascii_uppercase().as_str(), "USA" | "EUR" | "JAP" | "JPN") => plain, _ => stem };
    ["USA", "EUR", "JAP"].into_iter().map(|region| (region, path.with_file_name(format!("{plain}.{region}.{extension}")))).collect()
}

/// Pure: Dolphin's folder card for each region: the name at the end is swapped when it's a region's, else the region goes under it.
fn dolphin_folder(path: &Path, region: &str) -> PathBuf {
    if path.file_name().is_some_and(|name| ["USA", "EUR", "JAP"].iter().any(|known| name == *known)) { path.with_file_name(region) } else { path.join(region) }
}

/// The cards and folders this copy's settings keep apart from its usual ones, there or not.
pub fn also(preset: &str, program: &Path) -> Vec<Also> {
    let Some(settings) = settings(preset, program) else { return Vec::new() };
    let Ok(Some(text)) = read(&settings.file) else { return Vec::new() };
    let value = |group: &str, key: &str| ini(&text, group, key).ok().flatten();
    let mut list = Vec::new();
    let mut add = |key: String, path: PathBuf, into: String, states: bool, folder: Option<PathBuf>| list.push(Also { key, path, into, states, folder });
    // The folder a card's file is in.
    let holder = |card: &Path| card.parent().filter(|_| card.is_absolute()).map(Path::to_path_buf);
    match preset {
        "dolphin" => for (slot, usual) in [("A", "8"), ("B", "255")] {
            // What's in the slot: a folder of saves (8) or one card file (1). The other's path isn't read.
            let holds = value("Core", &format!("Slot{slot}")).unwrap_or_else(|| usual.into());
            // A folder card: "…\USA", with the other regions beside it.
            if let Some(folder) = value("Core", &format!("GCIFolder{slot}Path")).map(PathBuf::from) {
                let named = dolphin_folder(&folder, "USA").parent().filter(|_| holds == "8" && folder.is_absolute()).map(Path::to_path_buf);
                for region in ["USA", "EUR", "JAP"] {
                    add(format!("gci-{slot}-{region}"), dolphin_folder(&folder, region), format!(r"User\GC\{region}\Card {slot}"), false, named.clone());
                }
            }
            if let Some(card) = value("Core", &format!("Memcard{slot}Path")).map(PathBuf::from) {
                for (region, file) in dolphin_cards(&card) {
                    add(format!("card-{slot}-{region}.raw"), file, format!(r"User\GC\MemoryCard{slot}.{region}.raw"), false, holder(&card).filter(|_| holds == "1"));
                }
            }
        },
        "flycast" => for (key, name) in [("Dreamcast.VMUPath", "vmu"), ("Dreamcast.SavePath", "memory"), ("Dreamcast.SavestatePath", "states")] {
            if let Some(folder) = value("config", key).map(|folder| settings.root.join(folder)) {
                add(name.into(), folder.clone(), "data".into(), name == "states", Some(folder).filter(|folder| !inside(folder, &settings.root)));
            }
        },
        "duckstation" => for slot in [1, 2] {
            let Some(card) = value("MemoryCards", &format!("Card{slot}Path")).map(PathBuf::from).filter(|card| card.is_absolute()) else { continue };
            let Some(name) = card.file_name().map(|name| name.to_string_lossy().into_owned()) else { continue };
            // Only a slot set to one shared card reads it.
            let shared = value("MemoryCards", &format!("Card{slot}Type")).is_some_and(|kind| kind.eq_ignore_ascii_case("Shared"));
            let folder = holder(&card).filter(|_| shared);
            add(format!("card{slot}-{name}"), card, format!(r"memcards\{name}"), false, folder);
        },
        _ => {}
    }
    list
}

// ——— What Core's copy has to be told ———

/// The settings that decide which of the copied saves is read: (group, key, the emulator's own default).
fn deciding(preset: &str) -> &'static [(&'static str, &'static str, &'static str)] {
    match preset {
        "pcsx2" => &[("MemoryCards", "Slot1_Filename", "Mcd001.ps2"), ("MemoryCards", "Slot2_Filename", "Mcd002.ps2"),
            ("MemoryCards", "Slot1_Enable", "true"), ("MemoryCards", "Slot2_Enable", "true")],
        "duckstation" => &[("MemoryCards", "Card1Type", "PerGameTitle"), ("MemoryCards", "Card2Type", "None"),
            ("MemoryCards", "Card1Path", "shared_card_1.mcd"), ("MemoryCards", "Card2Path", "shared_card_2.mcd")],
        "dolphin" => &[("Core", "SlotA", "8"), ("Core", "SlotB", "255")],
        "flycast" => &[("config", "PerGameVmu", "no")],
        _ => &[],
    }
}

/// Pure: `to` (Core's copy's settings) with the choices of `from` that decide which saves are read, where Core's still has
/// the emulator's own default. None when nothing has to change; Err when either can't be read.
pub fn carried(preset: &str, from: &str, to: &str) -> Result<Option<String>, ()> {
    let mut next = to.to_owned();
    for (group, key, default) in deciding(preset) {
        let Some(mut theirs) = ini(from, group, key)? else { continue };
        // A card elsewhere on the disk was copied in beside the others, under its own name.
        if key.ends_with("Path") { theirs = theirs.rsplit(['\\', '/']).next().unwrap_or_default().to_owned(); }
        let mine = ini(to, group, key)?;
        let same = |a: &str, b: &str| a.eq_ignore_ascii_case(b);
        if theirs.is_empty() || mine.as_deref().map_or(same(&theirs, default), |mine| same(mine, &theirs) || !same(mine, default)) { continue; }
        crate::emulators::emulator_ini::set_or_add_windows(&mut next, group, key, &theirs).ok_or(())?;
    }
    Ok((next != to).then_some(next))
}

/// The settings file `carried` is about, and its text ("" when it isn't there yet).
pub fn deciding_file(preset: &str, program: &Path) -> Option<Result<(PathBuf, String), ()>> {
    if deciding(preset).is_empty() { return None; }
    let settings = settings(preset, program)?;
    Some(read(&settings.file).map(|text| (settings.file, text.unwrap_or_default())))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("core-save-folders-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write(path: PathBuf, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    #[test]
    fn each_emulators_settings_say_where_its_saves_are() {
        let set = |preset: &str, relative: &str, text: &str| named(preset, relative, text).unwrap().map(|(value, tail)| format!("{value}|{tail}"));
        let pcsx2 = "[Folders]\nMemoryCards = Z:\\Emulation\\saves\\pcsx2\\saves\nSavestates = sstates\n";
        assert_eq!(set("pcsx2", "memcards", pcsx2).as_deref(), Some(r"Z:\Emulation\saves\pcsx2\saves|"));
        assert_eq!(set("pcsx2", "sstates", pcsx2).as_deref(), Some("sstates|"));
        assert_eq!(set("pcsx2", "memcards", ""), None);
        assert!(named("pcsx2", "memcards", "[Folders]\nMemoryCards = a\nMemoryCards = b\n").is_err(), "twice: never guessed");
        assert_eq!(set("pcsx2", "memcards", "[Folders]\nMemoryCards = \\\\server\\saves\n").as_deref(), Some(r"\\server\saves|"));
        assert_eq!(set("duckstation", "memcards", "[MemoryCards]\nDirectory = D:\\cards\n").as_deref(), Some(r"D:\cards|"));
        assert_eq!(set("dolphin", r"User\Wii\title", "[General]\nNANDRootPath = D:/Wii\n").as_deref(), Some("D:/Wii|title"));
        assert_eq!(set("cemu", r"mlc01\usr\save", "<content>\n<mlc_path>D:\\R&amp;D\\mlc01</mlc_path>\n</content>").as_deref(), Some(r"D:\R&D\mlc01|usr\save"));
        assert_eq!(set("cemu", r"mlc01\usr\save", "<content><mlc_path></mlc_path></content>"), None);
        assert_eq!(set("mednafen", "sav", "filesys.path_sav D:\\saves\nfilesys.path_savbackup b\n").as_deref(), Some(r"D:\saves|"));
        assert_eq!(set("mame", "nvram", "cfg_directory           cfg\nnvram_directory         \"D:\\my nvram\"\n").as_deref(), Some(r"D:\my nvram|"));
        let qt = "[Data%20Storage]\nuse_custom_storage=true\nsdmc_directory=Z:\\\\saves\\\\sdmc\nnand_directory\\default=false\nnand_directory=D:/nand\n";
        assert_eq!(set("azahar", r"user\sdmc\Nintendo 3DS", qt).as_deref(), Some(r"Z:\saves\sdmc|Nintendo 3DS"));
        assert_eq!(set("azahar", r"user\sdmc\Nintendo 3DS", &qt.replace("=true", "=false")), None);
        assert_eq!(set("eden", r"user\nand\user\save", qt).as_deref(), Some(r"D:/nand|user\save"));
        assert_eq!(set("eden", SWITCH_PLAYERS, qt).as_deref(), Some(r"D:/nand|system\save\8000000000000010\su\avators"));
        let mesen = r#"{"Preferences":{"OverrideSaveDataFolder":true,"SaveDataFolder":"D:/nes","OverrideSaveStateFolder":false,"SaveStateFolder":"D:/x"}}"#;
        assert_eq!(set("mesen", "Saves", mesen).as_deref(), Some("D:/nes|"));
        assert_eq!(set("mesen", "SaveStates", mesen), None);
    }

    #[test]
    fn a_copy_told_to_keep_its_cards_elsewhere_is_followed() {
        let root = scratch("place");
        let (program, cards) = (root.join("pcsx2").join("pcsx2-qt.exe"), root.join("saves").join("cards"));
        write(root.join("pcsx2").join("portable.ini"), "");
        assert!(portable("pcsx2", &program) && !used("pcsx2", &program));
        assert_eq!(place("pcsx2", &program, "memcards"), Place::Usual(root.join("pcsx2").join("memcards")));
        write(under(&root, r"pcsx2\inis\PCSX2.ini"), &format!("[Folders]\nMemoryCards = {}\nSavestates = sstates\n", cards.display()));
        assert!(used("pcsx2", &program));
        assert_eq!(place("pcsx2", &program, "memcards"), Place::Named(cards));
        assert_eq!(place("pcsx2", &program, "sstates"), Place::Usual(root.join("pcsx2").join("sstates")));
        // PPSSPP's installed.txt, with or without the PSP folder in it.
        let psp = root.join("ppsspp").join("PPSSPPWindows64.exe");
        write(root.join("ppsspp").join("installed.txt"), &format!("{}\n", root.join("stick").display()));
        assert_eq!(place("ppsspp", &psp, r"memstick\PSP\SAVEDATA"), Place::Named(under(&root, r"stick\PSP\SAVEDATA")));
        // A Cemu that names its mlc01, in a portable folder.
        write(under(&root, r"cemu\portable\settings.xml"), &format!("<content><mlc_path>{}</mlc_path></content>", root.join("mlc").display()));
        assert_eq!(place("cemu", &root.join("cemu").join("Cemu.exe"), r"mlc01\usr\save"), Place::Named(under(&root, r"mlc\usr\save")));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn eden_passes_over_a_folder_that_isnt_there() {
        let root = scratch("eden");
        let program = root.join("eden.exe");
        let (saves, gone) = (r"user\nand\user\save", root.join("yuzu").join("nand"));
        let settings = |key: &str| format!("[Data%20Storage]\n{key}={}\n{key}\\default=true\n", gone.display().to_string().replace('\\', "\\\\"));
        for key in ["nand_directory", "save_directory"] {
            write(under(&root, r"user\config\qt-config.ini"), &settings(key));
            assert_eq!(place("eden", &program, saves), Place::Usual(under(&root, saves)), "{key}");
            assert_eq!(missing("eden", &program, saves), None, "{key}");
        }
        std::fs::create_dir_all(&gone).unwrap();
        assert_eq!(place("eden", &program, saves), Place::Named(under(&gone, r"user\save")));
        write(under(&root, r"user\config\qt-config.ini"), &settings("nand_directory"));
        assert_eq!(place("eden", &program, SWITCH_PLAYERS), Place::Named(under(&gone, r"system\save\8000000000000010\su\avators")));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn only_a_named_folder_that_isnt_there_is_missing() {
        let root = scratch("missing");
        let program = root.join("cemu").join("Cemu.exe");
        let saves = r"mlc01\usr\save";
        write(under(&root, r"cemu\portable\settings.xml"), "<content></content>");
        assert_eq!(missing("cemu", &program, saves), None, "its own place, not made yet");
        write(under(&root, r"cemu\portable\settings.xml"), &format!("<content><mlc_path>{}</mlc_path></content>", root.join("mlc").display()));
        assert_eq!(missing("cemu", &program, saves), Some(root.join("mlc")));
        std::fs::create_dir_all(root.join("mlc")).unwrap();
        assert_eq!(missing("cemu", &program, saves), None, "there, with no saves in it yet");
        write(under(&root, r"cemu\portable\settings.xml"), &format!("<content><mlc_path>{}</mlc_path></content>", root.join("cemu").join("other").display()));
        assert_eq!(missing("cemu", &program, saves), None, "in Cemu's own folder: only not made yet");
        assert!(inside(Path::new("C:/Emu/Cemu/mlc"), Path::new(r"c:\emu\cemu\")) && !inside(Path::new("C:/Emu/Cemu2"), Path::new("C:/Emu/Cemu")));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_ppsspp_that_isnt_told_otherwise_is_portable() {
        let root = scratch("ppsspp");
        let program = root.join("PPSSPPWindows64.exe");
        assert!(!portable("ppsspp", &program));
        std::fs::create_dir_all(root.join("memstick")).unwrap();
        assert!(portable("ppsspp", &program));
        write(root.join("installed.txt"), "");
        assert!(!portable("ppsspp", &program), "Documents");
        write(root.join("installed.txt"), "D:\\PSP\n");
        assert!(portable("ppsspp", &program), "a folder of its own, never Documents");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn cards_of_their_own_are_listed_for_each_region() {
        let cards = dolphin_cards(Path::new("/x/Mine.EUR.raw"));
        assert_eq!(cards.iter().map(|(region, path)| (*region, path.file_name().unwrap().to_str().unwrap().to_owned())).collect::<Vec<_>>(),
            [("USA", "Mine.USA.raw".to_owned()), ("EUR", "Mine.EUR.raw".to_owned()), ("JAP", "Mine.JAP.raw".to_owned())]);
        let root = scratch("also");
        write(root.join("portable.txt"), "");
        write(under(&root, r"User\Config\Dolphin.ini"), &format!("[Core]\nGCIFolderAPath = {}\n", root.join("cards").join("USA").display()));
        let list = also("dolphin", &root.join("Dolphin.exe"));
        assert_eq!(list.iter().map(|entry| entry.key.as_str()).collect::<Vec<_>>(), ["gci-A-USA", "gci-A-EUR", "gci-A-JAP"]);
        assert_eq!((list[1].path.clone(), list[1].into.as_str()), (root.join("cards").join("EUR"), r"User\GC\EUR\Card A"));
        assert_eq!(list[1].folder, Some(root.join("cards")));
        // No region at its end: Dolphin puts one under it. In a slot that holds something else, the path isn't read.
        write(under(&root, r"User\Config\Dolphin.ini"), &format!("[Core]\nGCIFolderAPath = {}\nSlotA = 1\n", root.join("cards").display()));
        let list = also("dolphin", &root.join("Dolphin.exe"));
        assert_eq!((list[1].path.clone(), list[1].folder.clone()), (root.join("cards").join("EUR"), None));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn cores_copy_is_told_which_card_to_read_unless_he_chose_one_there() {
        let theirs = "[MemoryCards]\nSlot1_Enable = true\nSlot1_Filename = Mcd001 folder.ps2\nSlot2_Filename = Mcd002.ps2\n";
        let mine = "[UI]\nSettingsVersion = 1\n[MemoryCards]\nSlot1_Filename = Mcd001.ps2\n";
        assert_eq!(carried("pcsx2", theirs, mine).unwrap().as_deref(), Some("[UI]\nSettingsVersion = 1\n[MemoryCards]\nSlot1_Filename = Mcd001 folder.ps2\n"));
        assert_eq!(carried("pcsx2", theirs, "[MemoryCards]\nSlot1_Filename = Mine.ps2\n"), Ok(None));
        assert_eq!(carried("pcsx2", "[MemoryCards]\nSlot1_Filename = Mcd001.ps2\n", mine), Ok(None));
        let shared = carried("duckstation", "[MemoryCards]\nCard1Type = Shared\nCard1Path = D:\\cards\\all.mcd\n", "").unwrap().unwrap();
        assert!(shared.contains("Card1Type = Shared") && shared.contains("Card1Path = all.mcd"), "{shared}");
        assert_eq!(carried("ppsspp", theirs, mine), Ok(None));
    }

    #[test]
    fn states_and_trophies_alone_are_not_saves() {
        for relative in ["saves", "memcards", r"User\GC", "data", "hdd", "content", r"user\home"] { assert!(holds_saves(relative), "{relative}"); }
        for relative in ["states", "sstates", "SaveStates", "sta", "mcs", r"ux0\user\00\trophy", SWITCH_PLAYERS] { assert!(!holds_saves(relative), "{relative}"); }
    }
}
