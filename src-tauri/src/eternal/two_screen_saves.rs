//! Core 3.3.0 (S1): the save of a DS game that plays in melonDS for one launch, across from RetroArch and back. A lost save
//! can't be undone, so the rules are:
//!
//! - RetroArch's save goes to melonDS only when it's a whole DS save and the two histories say so: the file both last agreed on
//!   (its MD5) decides, not the clock. Only two saves that never agreed fall back to "the newer one" (more than 2 s, FAT's step),
//!   and there only RetroArch's may win. Anything unclear, damaged, compressed, read-only, in OneDrive or in a folder that can't
//!   be written: the game opens with RetroArch on one screen, as before 3.3.0 (`start` answers why).
//! - What's under way is noted (`two-screens-saves.json` in Core's folder) before the game opens, so a crash, a power cut or Core
//!   closing first never leaves the new save behind in melonDS: it goes back when melonDS closes, at the next start, before the
//!   next DS launch and before RomM's sync, whichever comes first.
//! - Nothing is replaced without a copy beside it: the first replaced file as `<name>.before-two-screens`, never touched again;
//!   later, a save the other one grew from as `<name>.last-two-screens` (one, the latest); two different histories as
//!   `<name>.before-two-screens-2`, `-3`… A save RetroArch wrote meanwhile is never replaced.
//! - Files are written whole beside the target, flushed to the disk, read back and only then put in place.
//! - RetroArch's automatic state (`<name>.state.auto`) is older than the save that comes back and would load over it, so it's
//!   renamed with the same `.before-two-screens` ending. Save states don't carry.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime};

use super::saves::md5;
use super::saves::places::{retroarch_saves, retroarch_sort, retroarch_value};

/// The name RetroArch gives the one core whose `.srm` is a DS save as melonDS writes it (Core's own DS core).
const CORE_FOLDER: &str = "melonDS DS";
pub const CORE_FILE: &str = "melondsds_libretro";
const LARGEST: u64 = 64 * 1024 * 1024;

// ——— Is it a DS save? ———

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Looks {
    Good,
    /// Right size, nothing in it (a game that never saved).
    Blank,
    /// Not a whole DS save: empty, half written, compressed by RetroArch, or another emulator's form.
    Odd,
}

/// Pure: a DS cartridge's memory is 512 bytes to 64 MB, always a power of two; both emulators write all of it.
pub fn looks(bytes: &[u8]) -> Looks {
    if bytes.starts_with(b"#RZIP") || bytes.len() < 512 || bytes.len() as u64 > LARGEST || !bytes.len().is_power_of_two() { return Looks::Odd; }
    if bytes.iter().all(|byte| *byte == 0) || bytes.iter().all(|byte| *byte == 0xFF) { return Looks::Blank; }
    Looks::Good
}

struct Side { bytes: Vec<u8>, hash: String, modified: Option<SystemTime>, looks: Looks }
impl Side { fn seen(&self) -> Seen<'_> { Seen { hash: &self.hash, modified: self.modified, looks: self.looks } } }

/// A save as it is now. None: there is none. Err: it's there but can't be read, which is never the same thing.
fn side(path: &Path) -> Result<Option<Side>, String> {
    let meta = match std::fs::metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("{} can't be read ({error})", path.display())),
    };
    if !meta.is_file() || meta.len() > LARGEST { return Err(format!("{} isn't a DS save", path.display())); }
    let bytes = std::fs::read(path).map_err(|error| format!("{} can't be read ({error})", path.display()))?;
    Ok(Some(Side { hash: md5::hex(&bytes), looks: looks(&bytes), modified: meta.modified().ok(), bytes }))
}

// ——— Which one the game opens ———

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Way {
    /// melonDS opens the save it has (or none).
    AsItIs,
    /// RetroArch's save goes to melonDS first.
    Across,
    /// Not sure: RetroArch plays it on one screen.
    Stay(&'static str),
}

/// What the rule looks at of one save.
#[derive(Clone, Copy, Debug)]
pub struct Seen<'a> { pub hash: &'a str, pub modified: Option<SystemTime>, pub looks: Looks }

/// Pure: the rule. `agreed`: the MD5 both sides had when they were last the same.
pub fn decide(retro: Option<Seen>, melon: Option<Seen>, agreed: Option<&str>) -> Way {
    let Some(retro) = retro else { return Way::AsItIs };
    match retro.looks {
        Looks::Blank => return Way::AsItIs,
        Looks::Odd => return Way::Stay("RetroArch's save isn't a whole, plain DS save"),
        Looks::Good => {}
    }
    let Some(melon) = melon else { return Way::Across };
    if melon.hash == retro.hash { return Way::AsItIs; }
    if melon.looks != Looks::Good { return Way::Across; }
    if agreed == Some(retro.hash) { return Way::AsItIs; } // only melonDS's moved on
    if agreed == Some(melon.hash) { return Way::Across; } // only RetroArch's moved on
    let newer = retro.modified.zip(melon.modified).and_then(|(retro, melon)| retro.duration_since(melon).ok()).is_some_and(|by| by > Duration::from_secs(2));
    if newer { Way::Across } else { Way::Stay("melonDS has another save of this game, and which one goes on isn't clear") }
}

// ——— The note of what's under way ———

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Record {
    pub rom: PathBuf,
    pub retro_program: PathBuf,
    /// RetroArch's save, and the other place it may read when its settings don't say (an empty saves folder).
    pub retro: PathBuf,
    pub retro_also: Option<PathBuf>,
    pub melon: PathBuf,
    /// The MD5 both had when they were last the same.
    pub agreed: Option<String>,
    /// The game was opened in melonDS and its save hasn't been brought back yet.
    pub open: bool,
    /// Which run of Core opened it.
    pub run: u64,
    pub retro_at_start: Option<String>,
    pub also_at_start: Option<String>,
    pub melon_size_at_start: Option<u64>,
}
type Records = BTreeMap<String, Record>;

/// One at a time: the game's end, RomM's sync, a launch and Core's start may all want to bring a save back.
static ONE: Mutex<()> = Mutex::new(());
/// The games opened in melonDS by this run of Core and not closed yet.
static PLAYING: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> { mutex.lock().unwrap_or_else(|error| error.into_inner()) }

fn run_id() -> u64 {
    static RUN: OnceLock<u64> = OnceLock::new();
    *RUN.get_or_init(|| SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|at| at.as_nanos() as u64).unwrap_or(1).max(1))
}

fn book() -> Option<PathBuf> { super::core_folders::root().map(|root| root.join("two-screens-saves.json")) }

/// Err: the note is there but can't be read now (nothing may be decided without it). One that is no note at all is kept aside.
fn load(book: &Path) -> Result<Records, String> {
    let text = match std::fs::read(book) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Records::new()),
        Err(error) => return Err(format!("Core's note of two-screen saves can't be read ({error})")),
    };
    serde_json::from_slice(&text).or_else(|_| {
        let aside = free_name(book, "unreadable").ok_or("Core's note of two-screen saves is damaged")?;
        std::fs::rename(book, &aside).map_err(|error| format!("Core's note of two-screen saves is damaged ({error})"))?;
        Ok(Records::new())
    })
}

fn save(book: &Path, records: &Records) -> Result<(), String> {
    put(&serde_json::to_vec_pretty(records).map_err(|error| error.to_string())?, book)
}

// ——— Writing ———

fn with_ending(path: &Path, ending: &str) -> PathBuf {
    path.with_file_name(format!("{}.{ending}", path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default()))
}

/// `<name>.<ending>`, or with -2, -3… when that's taken: never one that exists.
fn free_name(path: &Path, ending: &str) -> Option<PathBuf> {
    std::iter::once(with_ending(path, ending)).chain((2..10_000).map(|n| with_ending(path, &format!("{ending}-{n}")))).find(|path| !path.exists())
}

/// Puts these bytes at `to` in one step: written whole beside it, flushed, read back, then renamed over it.
pub(super) fn put(bytes: &[u8], to: &Path) -> Result<(), String> {
    use std::io::Write;
    if super::core_folders::is_onedrive(to) { return Err("that folder is in OneDrive".into()); }
    if let Some(parent) = to.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
    let temp = with_ending(to, "core-two-screens.tmp");
    let written = std::fs::File::create(&temp).and_then(|mut file| { file.write_all(bytes)?; file.sync_all() }).map_err(|error| error.to_string())
        .and_then(|()| if std::fs::read(&temp).is_ok_and(|back| back == bytes) { Ok(()) } else { Err("it didn't read back the same".into()) })
        .and_then(|()| std::fs::rename(&temp, to).map_err(|error| error.to_string()));
    if written.is_err() { let _ = std::fs::remove_file(&temp); }
    written
}

/// Keeps a save that's about to be replaced. `grown`: the new one grew from it, so only the latest of those is kept.
fn keep(old: &[u8], of: &Path, grown: bool) -> Result<(), String> {
    const ENDING: &str = "before-two-screens";
    let first = with_ending(of, ENDING);
    if !first.exists() { return put(old, &first); }
    if grown { return put(old, &with_ending(of, "last-two-screens")); }
    for n in 1..10_000 {
        let name = if n == 1 { first.clone() } else { with_ending(of, &format!("{ENDING}-{n}")) };
        if !name.exists() { return put(old, &name); }
        if std::fs::read(&name).is_ok_and(|kept| kept == old) { return Ok(()); }
    }
    Err("there's no free name to keep the replaced save under".into())
}

/// Puts a save at `to`, keeping the one there first. Nothing is replaced when it couldn't be kept.
fn replace(bytes: &[u8], to: &Path, grown: bool) -> Result<(), String> {
    match std::fs::read(to) {
        Ok(old) if old == bytes => return Ok(()),
        Ok(old) if !old.is_empty() && looks(&old) != Looks::Blank => keep(&old, to, grown)?,
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }
    put(bytes, to)
}

/// Whether a save can be written there: not in OneDrive, not read-only, and the folder takes a file.
fn writable(save: &Path) -> Result<(), String> {
    if super::core_folders::is_onedrive(save) { return Err(format!("{} is in OneDrive, where Core never writes", save.display())); }
    if std::fs::metadata(save).is_ok_and(|meta| meta.permissions().readonly()) { return Err(format!("{} is read-only", save.display())); }
    let probe = with_ending(save, "core-two-screens.try");
    let folder = save.parent().ok_or("no folder for the save")?;
    let made = !folder.is_dir();
    std::fs::create_dir_all(folder).and_then(|()| std::fs::write(&probe, b"")).map_err(|error| format!("nothing can be written in {} ({error})", folder.display()))?;
    let _ = std::fs::remove_file(&probe);
    // A folder made only to try it goes again: left there, `retro_places` would take it for one RetroArch made.
    if made { let _ = std::fs::remove_dir(folder); }
    Ok(())
}

// ——— Where the two emulators keep it ———

/// RetroArch's save of a DS game, and the second place it may read when nothing on this PC says whether it sorts saves by
/// core. Err: a setting for this core or game alone changes it.
fn retro_places(program: &Path, rom: &Path) -> Result<(PathBuf, Option<PathBuf>), String> {
    let base = program.parent().ok_or("RetroArch's folder isn't known")?;
    let config = match std::fs::read_to_string(base.join("retroarch.cfg")) {
        Ok(text) => Some(text),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(format!("retroarch.cfg can't be read ({error})")),
    };
    let stem = rom.file_stem().ok_or("the game has no name")?.to_string_lossy().into_owned();
    let folder = rom.parent().ok_or("the game has no folder")?;
    let content = folder.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    // RetroArch's overrides: this core's, this folder's, this game's.
    for one in [CORE_FOLDER, content.as_str(), stem.as_str()] {
        let text = std::fs::read_to_string(base.join("config").join(CORE_FOLDER).join(format!("{one}.cfg"))).unwrap_or_default();
        if ["savefile_directory", "sort_savefiles_enable", "sort_savefiles_by_content_enable", "savefiles_in_content_dir"].iter().any(|key| retroarch_value(&text, key).is_some()) {
            return Err("RetroArch keeps this game's save by a setting of its own".into());
        }
    }
    let name = format!("{stem}.srm");
    let sort = retroarch_sort(config.as_deref());
    if sort.beside_game {
        // Whether it sorts there too isn't known here, so nothing is guessed.
        if sort.by_folder || sort.by_core == Some(true) { return Err("RetroArch keeps its saves beside the games and sorted, and where exactly isn't known".into()); }
        return Ok((folder.join(name), None));
    }
    let mut root = retroarch_saves(program, config.as_deref()).ok_or("RetroArch's save folder isn't known")?;
    if sort.by_folder { root = root.join(&content); }
    let (flat, sorted) = (root.join(&name), root.join(CORE_FOLDER).join(&name));
    match sort.by_core {
        Some(true) => return Ok((sorted, None)),
        Some(false) => return Ok((flat, None)),
        None => {}
    }
    // Not said: where it is, else how the other saves lie.
    let at = |path: &Path| std::fs::metadata(path).and_then(|meta| meta.modified()).ok();
    match (at(&flat), at(&sorted)) {
        (Some(one), Some(other)) => return Ok(if other > one { (sorted, Some(flat)) } else { (flat, Some(sorted)) }),
        (Some(_), None) => return Ok((flat, None)),
        (None, Some(_)) => return Ok((sorted, None)),
        (None, None) => {}
    }
    let holds = |folder: &Path| std::fs::read_dir(folder).into_iter().flatten().flatten()
        .any(|entry| entry.path().extension().is_some_and(|ending| ending.eq_ignore_ascii_case("srm")));
    if root.join(CORE_FOLDER).is_dir() { return Ok((sorted, None)); }
    if holds(&root) { return Ok((flat, None)); }
    if std::fs::read_dir(&root).into_iter().flatten().flatten().any(|entry| entry.path().is_dir() && holds(&entry.path())) { return Ok((sorted, None)); }
    Ok((flat, Some(sorted)))
}

/// melonDS names the save after the game file, and for a zip after the file inside it. Err: it can't be told which.
fn melon_stem(rom: &Path) -> Result<String, String> {
    let stem = |path: &Path| path.file_stem().map(|stem| stem.to_string_lossy().into_owned()).filter(|stem| !stem.is_empty());
    let ending = rom.extension().map(|ending| ending.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    match ending.as_str() {
        "zip" => {
            let mut names = zip_names(rom).ok_or("the zip can't be read")?.into_iter()
                .filter(|name| [".nds", ".srl", ".dsi"].iter().any(|ending| name.to_ascii_lowercase().ends_with(ending)));
            match (names.next(), names.next()) {
                (Some(name), None) => name.rsplit(['/', '\\']).next().and_then(|name| stem(Path::new(name))),
                _ => return Err("the zip doesn't hold exactly one DS game".into()),
            }
        }
        "7z" | "rar" | "gz" | "tar" | "zst" => return Err("melonDS names the save after the file inside the archive, which Core can't see".into()),
        _ => stem(rom),
    }.ok_or_else(|| "the game has no name".into())
}

fn zip_names(path: &Path) -> Option<Vec<String>> {
    let archive = zip::ZipArchive::new(std::fs::File::open(path).ok()?).ok()?;
    let names = archive.file_names().map(|name| name.ok().map(|name| name.into_owned())).collect(); // one unreadable name: none
    names
}

fn melon_place(program: &Path, rom: &Path) -> Result<PathBuf, String> {
    if !super::emu_own_saves::readable("melonds", program) { return Err("melonDS's settings can't be read".into()); }
    let folder = super::emu_own_saves::save_folder("melonds", program).or_else(|| rom.parent().map(Path::to_path_buf)).ok_or("the game has no folder")?;
    Ok(folder.join(format!("{}.sav", melon_stem(rom)?)))
}

/// RetroArch's automatic state of this game, wherever its settings put it (at most two folders down).
fn auto_states(program: &Path, rom: &Path) -> Vec<PathBuf> {
    let (Some(base), Some(stem)) = (program.parent(), rom.file_stem()) else { return Vec::new() };
    let config = std::fs::read_to_string(base.join("retroarch.cfg")).unwrap_or_default();
    let name = format!("{}.state.auto", stem.to_string_lossy());
    let mut folders = vec![super::emu_move::retroarch_dir(&config, "savestate_directory", base, "states")];
    if retroarch_value(&config, "savestates_in_content_dir") == Some("true") { folders = rom.parent().map(Path::to_path_buf).into_iter().collect(); }
    else {
        // Sorted by core, or by the game's folder and then by core. Another console's game of the same name has its own core folder.
        let content = rom.parent().and_then(Path::file_name).map(|name| name.to_os_string());
        let root = folders[0].clone();
        folders.push(root.join(CORE_FOLDER));
        if let Some(content) = content { folders.extend([root.join(&content), root.join(&content).join(CORE_FOLDER)]); }
    }
    folders.into_iter().map(|folder| folder.join(&name)).filter(|path| path.is_file()).collect()
}

// ——— Across, and back ———

/// Before the game opens in melonDS. Ok: what was done, for the log. Err: why RetroArch plays it instead (nothing changed that
/// anyone would miss).
fn start_in(book: &Path, run: u64, id: &str, rom: &Path, retro_program: &Path, melon_program: &Path) -> Result<&'static str, String> {
    let mut records = load(book)?;
    let mut record = records.get(id).cloned().unwrap_or_default();
    if record.open { return Err("the save of its last two-screen play isn't back in RetroArch yet".into()); }
    let (retro_at, also_at) = retro_places(retro_program, rom)?;
    let melon_at = melon_place(melon_program, rom)?;
    // What both last agreed on says nothing of other files: after a move to another RetroArch, or for Forge's patched copy, an
    // old save there would count as "moved on" and replace the newer one.
    if record.melon != melon_at || (record.retro != retro_at && record.retro_also.as_ref() != Some(&retro_at)) { record.agreed = None; }
    for place in [Some(&retro_at), also_at.as_ref(), Some(&melon_at)].into_iter().flatten() { writable(place)?; }
    let (retro, melon) = (side(&retro_at)?, side(&melon_at)?);
    let also = match &also_at { Some(path) => side(path)?, None => None };
    let way = decide(retro.as_ref().map(Side::seen), melon.as_ref().map(Side::seen), record.agreed.as_deref());
    let mut size = melon.as_ref().map(|side| side.bytes.len() as u64);
    let said = match (way, &retro) {
        (Way::Stay(why), _) => return Err(why.into()),
        (Way::Across, Some(retro)) => {
            let grown = melon.as_ref().is_some_and(|melon| record.agreed.as_deref() == Some(&melon.hash));
            replace(&retro.bytes, &melon_at, grown).map_err(|error| format!("the save couldn't be copied to melonDS ({error})"))?;
            size = Some(retro.bytes.len() as u64);
            record.agreed = Some(retro.hash.clone());
            "RetroArch's save copied to melonDS for two screens"
        }
        _ => {
            if let (Some(retro), Some(melon)) = (&retro, &melon) { if retro.hash == melon.hash { record.agreed = Some(retro.hash.clone()); } }
            if melon.is_some() { "melonDS has the save already" } else { "no save yet" }
        }
    };
    records.insert(id.to_owned(), Record {
        rom: rom.to_path_buf(), retro_program: retro_program.to_path_buf(), retro: retro_at, retro_also: also_at, melon: melon_at, agreed: record.agreed,
        open: true, run, retro_at_start: retro.map(|side| side.hash), also_at_start: also.map(|side| side.hash), melon_size_at_start: size,
    });
    save(book, &records)?;
    Ok(said)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Back { Nothing, Same, Copied, Kept(&'static str) }

/// After the game: melonDS's save goes back to RetroArch. `clean`: Core saw melonDS close (after a crash or a power cut a save
/// of another size may be half written). `force`: also when the note says it's done already. Err: it couldn't be, try again.
fn back_in(book: &Path, id: &str, clean: bool, force: bool) -> Result<Back, String> {
    let mut records = load(book)?;
    let Some(record) = records.get(id).cloned().filter(|record| record.open || force) else { return Ok(Back::Nothing) };
    let (retro, melon) = (side(&record.retro)?, side(&record.melon)?);
    let retro_hash = retro.as_ref().map(|side| side.hash.clone());
    let mut agreed = record.agreed.clone();
    let done = match &melon {
        Some(melon) if !record.open && Some(&melon.hash) == agreed.as_ref() => return Ok(Back::Nothing), // brought back already
        None => Back::Kept("the game didn't write a save"),
        Some(melon) if Some(&melon.hash) == retro_hash.as_ref() => { agreed = Some(melon.hash.clone()); Back::Same }
        Some(melon) if melon.looks == Looks::Odd => Back::Kept("melonDS's file isn't a whole save"),
        Some(melon) if melon.looks == Looks::Blank && retro.is_some() => Back::Kept("melonDS's save is blank"),
        Some(melon) if !clean && record.melon_size_at_start.is_some_and(|size| size != melon.bytes.len() as u64) => { agreed = None; Back::Kept("melonDS's save changed its size as Core or the PC stopped, so it may be half written") }
        // Still the save both had: only RetroArch's moved on, so what they agreed on stands and its save goes across next time.
        Some(melon) if Some(&melon.hash) == agreed.as_ref() => Back::Kept("the game saved nothing, and RetroArch's save changed meanwhile"),
        Some(_) if retro_hash != record.retro_at_start => { agreed = None; Back::Kept("RetroArch's save changed meanwhile, so both are kept") }
        Some(melon) => {
            // RetroArch's save last: once it's the same as melonDS's, a second try (a file in use, a crash here) finds nothing to do.
            for state in auto_states(&record.retro_program, &record.rom) {
                let aside = free_name(&state, "before-two-screens").ok_or("no free name for the automatic state")?;
                std::fs::rename(&state, &aside).map_err(|error| format!("the automatic state couldn't be renamed ({error})"))?;
            }
            if let Some(also) = &record.retro_also {
                if side(also)?.map(|side| side.hash) == record.also_at_start { replace(&melon.bytes, also, false)?; }
            }
            replace(&melon.bytes, &record.retro, retro_hash.is_some() && retro_hash == record.agreed)?;
            agreed = Some(melon.hash.clone());
            Back::Copied
        }
    };
    if let Some(record) = records.get_mut(id) {
        record.open = false;
        if matches!(done, Back::Same | Back::Copied) { record.retro_at_start = agreed.clone(); }
        record.agreed = agreed;
    }
    save(book, &records)?;
    Ok(done)
}

fn melon_running() -> bool { super::procs::running("melonDS.exe") }

/// Brings one game's save back, a few times when a file is in use. True: nothing is left to bring back.
fn bring(id: &str, force: bool) -> bool {
    let Some(book) = book() else { return true };
    let mut last = String::new();
    for attempt in 0..12 {
        if attempt > 0 { std::thread::sleep(Duration::from_millis(250)); }
        let _one = lock(&ONE);
        let clean = load(&book).ok().and_then(|records| records.get(id).map(|record| record.run == run_id())).unwrap_or(true);
        match back_in(&book, id, clean, force) {
            Ok(Back::Nothing) => return true,
            Ok(Back::Same) => { crate::log::info(&format!("[core:twoscreens] DS {id}: both saves are the same; nothing to bring back")); return true; }
            Ok(Back::Copied) => { crate::log::info(&format!("[core:twoscreens] DS {id}: melonDS's save copied back to RetroArch")); return true; }
            Ok(Back::Kept(why)) => { crate::log::info(&format!("[core:twoscreens] DS {id}: RetroArch's save stays as it was: {why}")); return true; }
            Err(error) => last = error,
        }
    }
    crate::log::warn(&format!("[core:twoscreens] DS {id}: the save isn't back in RetroArch yet ({last}); melonDS's stays, and Core tries again before the next launch and at the next start"));
    false
}

fn record(id: &str) -> Option<Record> { book().and_then(|book| load(&book).ok()).and_then(|mut records| records.remove(id)) }
fn open(id: &str) -> Option<Record> { record(id).filter(|record| record.open) }
/// Its melonDS has closed: this run of Core saw it end, or no melonDS runs at all.
fn over(id: &str, record: &Record) -> bool { record.run == run_id() && !lock(&PLAYING).iter().any(|game| game == id) || !melon_running() }

/// Before a two-screen DS launch (emulators.rs). Err: RetroArch plays it on one screen, and why.
pub fn start(id: &str, rom: &Path, retro_program: &Path, melon_program: &Path) -> Result<(), String> {
    let book = book().ok_or("Core has no folder of its own for its notes")?;
    let _one = lock(&ONE);
    let said = start_in(&book, run_id(), id, rom, retro_program, melon_program)?;
    lock(&PLAYING).push(id.to_owned());
    crate::log::info(&format!("[core:twoscreens] DS {id}: {said}"));
    Ok(())
}

/// The game closed (or never opened).
pub fn ended(id: &str) {
    lock(&PLAYING).retain(|game| game != id);
    bring(id, true);
}

/// Before any launch of a DS game: a save still in melonDS comes back first. False: it's still there.
pub fn settle(id: &str) -> bool {
    match open(id) { None => true, Some(record) if over(id, &record) => bring(id, false), Some(_) => false }
}

/// Everything left by an earlier run, or by files that were in use (Core's start, a move of an emulator).
pub fn settle_all() {
    let Some(records) = book().and_then(|book| load(&book).ok()) else { return };
    for (id, _) in records.iter().filter(|(id, record)| record.open && over(id, record)) { bring(id, false); }
}

/// Whether a save of an earlier run of Core is still to come back.
pub fn left_over() -> bool {
    book().and_then(|book| load(&book).ok()).is_some_and(|records| records.values().any(|record| record.open && record.run != run_id()))
}

/// Before a move of an emulator: whether a save is still with melonDS after `settle_all` (a game that's open or suspended), or
/// the note can't be read. Moved then, RetroArch's older save would be the one its new copy gets.
pub fn still_out() -> bool {
    book().is_some_and(|book| load(&book).map_or(true, |records| records.values().any(|record| record.open)))
}

/// Before RomM's sync looks at the game's save: waits (at most 8 s) for it to be back. A suspended game still holds its own.
pub fn wait(id: &str) {
    let until = std::time::Instant::now() + Duration::from_secs(8);
    while let Some(record) = open(id) {
        if over(id, &record) { bring(id, false); return; }
        if super::resume::parked(id) || std::time::Instant::now() > until { return; }
        std::thread::sleep(Duration::from_millis(200));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A PC with RetroArch and a portable melonDS, and one DS game.
    struct Pc { root: PathBuf, rom: PathBuf, retro: PathBuf, melon: PathBuf, retro_program: PathBuf, melon_program: PathBuf }

    fn save_of(what: u8) -> Vec<u8> { let mut bytes = vec![0xFF; 8192]; bytes[..64].fill(what); bytes }

    impl Pc {
        fn new(name: &str) -> Pc {
            let root = std::env::temp_dir().join(format!("core-two-saves-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&root);
            for dir in ["retroarch/saves", "melonds/portable", "roms/nds"] { std::fs::create_dir_all(root.join(dir)).unwrap(); }
            std::fs::write(root.join("retroarch/retroarch.cfg"), "sort_savefiles_enable = \"false\"\n").unwrap();
            let rom = root.join("roms/nds/Mario Kart DS (USA).nds");
            std::fs::write(&rom, b"rom").unwrap();
            Pc { retro: root.join("retroarch/saves/Mario Kart DS (USA).srm"), melon: root.join("roms/nds/Mario Kart DS (USA).sav"),
                retro_program: root.join("retroarch/retroarch.exe"), melon_program: root.join("melonds/melonDS.exe"), rom, root }
        }
        fn book(&self) -> PathBuf { self.root.join("book.json") }
        fn start(&self) -> Result<&'static str, String> { start_in(&self.book(), 1, "g", &self.rom, &self.retro_program, &self.melon_program) }
        fn back(&self, clean: bool) -> Result<Back, String> { back_in(&self.book(), "g", clean, clean) }
        fn read(&self, path: &Path) -> Vec<u8> { std::fs::read(path).unwrap_or_default() }
        /// Every save of `what` that's anywhere on the PC.
        fn has(&self, what: &[u8]) -> bool {
            [self.root.join("retroarch/saves"), self.root.join("roms/nds")].iter().flat_map(|dir| std::fs::read_dir(dir).unwrap().flatten())
                .any(|entry| std::fs::read(entry.path()).is_ok_and(|bytes| bytes == what))
        }
    }
    impl Drop for Pc { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.root); } }

    fn write_at(path: &Path, bytes: &[u8], ago: u64) {
        std::fs::write(path, bytes).unwrap();
        std::fs::File::options().write(true).open(path).unwrap().set_modified(SystemTime::now() - Duration::from_secs(ago)).unwrap();
    }

    #[test]
    fn only_a_whole_ds_save_counts() {
        assert_eq!(looks(&save_of(1)), Looks::Good);
        assert_eq!(looks(&vec![0xFF; 65536]), Looks::Blank);
        for odd in [Vec::new(), vec![1; 100], vec![1; 524_288 + 122], [b"#RZIPv\x01#".to_vec(), vec![1; 504]].concat()] { assert_eq!(looks(&odd), Looks::Odd, "{}", odd.len()); }
    }

    #[test]
    fn the_history_decides_and_the_clock_only_without_one() {
        let at = |seconds| Some(SystemTime::UNIX_EPOCH + Duration::from_secs(seconds));
        let one = |hash, seconds| Some(Seen { hash, modified: at(seconds), looks: Looks::Good });
        assert_eq!(decide(None, one("m", 9), None), Way::AsItIs);
        assert_eq!(decide(one("r", 1), None, None), Way::Across);
        assert_eq!(decide(one("same", 1), one("same", 90), None), Way::AsItIs);
        // melonDS's grew from the save both had, but its clock says older; and the other way round.
        assert_eq!(decide(one("both", 900), one("m", 1), Some("both")), Way::AsItIs);
        assert_eq!(decide(one("r", 1), one("both", 900), Some("both")), Way::Across);
        // Never agreed, or both moved on: RetroArch's when it's clearly newer, else not sure.
        assert_eq!(decide(one("r", 900), one("m", 1), Some("old")), Way::Across);
        assert!(matches!(decide(one("r", 3), one("m", 1), None), Way::Stay(_)), "2 s is no evidence (FAT)");
        assert!(matches!(decide(one("r", 1), one("m", 900), None), Way::Stay(_)));
        // A broken or blank file never wins over a whole one.
        let broken = Some(Seen { hash: "x", modified: at(900), looks: Looks::Odd });
        assert_eq!(decide(one("r", 1), broken, Some("r")), Way::Across);
        assert!(matches!(decide(broken, one("m", 1), None), Way::Stay(_)));
        assert_eq!(decide(Some(Seen { hash: "x", modified: at(900), looks: Looks::Blank }), one("m", 1), None), Way::AsItIs);
    }

    #[test]
    fn a_save_goes_across_and_back_and_the_first_one_is_never_lost() {
        let pc = Pc::new("round");
        write_at(&pc.retro, &save_of(1), 100);
        assert!(pc.start().is_ok());
        assert_eq!(pc.read(&pc.melon), save_of(1));
        for play in 2..6 {
            std::fs::write(&pc.melon, save_of(play)).unwrap();
            assert_eq!(pc.back(true), Ok(Back::Copied));
            assert_eq!(pc.read(&pc.retro), save_of(play));
            assert!(pc.start().is_ok());
        }
        assert_eq!(pc.back(true), Ok(Back::Same), "the game didn't save");
        assert_eq!(pc.read(&with_ending(&pc.retro, "before-two-screens")), save_of(1), "his save from before the first two-screen game");
        assert_eq!(pc.read(&with_ending(&pc.retro, "last-two-screens")), save_of(4));
        assert!(!with_ending(&pc.retro, "before-two-screens-2").exists(), "no pile of copies");
        // The monitor off: a play in RetroArch, then two screens again.
        std::fs::write(&pc.retro, save_of(9)).unwrap();
        write_at(&pc.melon, &save_of(5), 0);
        assert!(pc.start().is_ok());
        assert_eq!(pc.read(&pc.melon), save_of(9), "RetroArch's moved on, whatever the clocks say");
    }

    #[test]
    fn core_closed_or_the_power_cut_during_the_game() {
        let pc = Pc::new("cut");
        write_at(&pc.retro, &save_of(1), 100);
        pc.start().unwrap();
        std::fs::write(&pc.melon, save_of(2)).unwrap();
        // Nothing opens the game two-screen again before that save is back.
        assert!(pc.start().is_err());
        assert_eq!(pc.back(false), Ok(Back::Copied));
        assert_eq!(pc.back(false), Ok(Back::Nothing));
        assert_eq!(pc.read(&pc.retro), save_of(2));
        // Cut while melonDS was writing: a file of another size, or nothing in it, never replaces RetroArch's.
        for half in [vec![7; 4096], vec![7; 5000], vec![0; 8192], Vec::new()] {
            pc.start().unwrap();
            std::fs::write(&pc.melon, &half).unwrap();
            assert!(matches!(pc.back(false), Ok(Back::Kept(_))), "{}", half.len());
            assert_eq!(pc.read(&pc.retro), save_of(2));
            write_at(&pc.retro, &save_of(2), 0);
            write_at(&pc.melon, &half, 50);
        }
        pc.start().unwrap();
        assert_eq!(pc.read(&pc.melon), save_of(2));
    }

    #[test]
    fn a_save_retroarch_got_meanwhile_is_never_replaced() {
        let pc = Pc::new("both");
        write_at(&pc.retro, &save_of(1), 100);
        pc.start().unwrap();
        std::fs::write(&pc.melon, save_of(2)).unwrap();
        std::fs::write(&pc.retro, save_of(3)).unwrap(); // RomM's came down, or he played it there
        assert!(matches!(pc.back(true), Ok(Back::Kept(_))));
        assert_eq!((pc.read(&pc.retro), pc.read(&pc.melon)), (save_of(3), save_of(2)));
        // Not sure which: RetroArch plays it, until its save is clearly the newer one; melonDS's is kept then.
        write_at(&pc.retro, &save_of(3), 50);
        assert!(pc.start().is_err());
        write_at(&pc.melon, &save_of(2), 100);
        pc.start().unwrap();
        for save in 2..4 { assert!(pc.has(&save_of(save)), "{save}"); }
        // The game saved nothing while RomM's came down: that one goes on, whatever the clocks say.
        write_at(&pc.retro, &save_of(4), 200);
        assert!(matches!(pc.back(true), Ok(Back::Kept(_))));
        assert!(pc.start().is_ok());
        assert_eq!(pc.read(&pc.melon), save_of(4));
    }

    #[test]
    fn a_first_save_made_on_two_screens_reaches_retroarch() {
        let pc = Pc::new("first");
        pc.start().unwrap();
        assert_eq!(pc.back(true), Ok(Back::Kept("the game didn't write a save")));
        pc.start().unwrap();
        std::fs::write(&pc.melon, save_of(4)).unwrap();
        assert_eq!(pc.back(true), Ok(Back::Copied));
        assert_eq!(pc.read(&pc.retro), save_of(4));
        // Closed too early by someone else, then really closed: still brought back.
        pc.start().unwrap();
        assert_eq!(pc.back(false), Ok(Back::Same));
        std::fs::write(&pc.melon, save_of(5)).unwrap();
        assert_eq!(pc.back(true), Ok(Back::Copied));
        assert_eq!(pc.back(true), Ok(Back::Nothing));
    }

    #[test]
    fn retroarchs_automatic_state_doesnt_load_over_the_save_that_came_back() {
        let pc = Pc::new("state");
        let states = pc.root.join("retroarch/states").join(CORE_FOLDER);
        std::fs::create_dir_all(&states).unwrap();
        let state = states.join("Mario Kart DS (USA).state.auto");
        std::fs::write(&state, b"old").unwrap();
        write_at(&pc.retro, &save_of(1), 100);
        pc.start().unwrap();
        assert_eq!(pc.back(true), Ok(Back::Same));
        assert!(state.is_file(), "nothing changed, so it stays");
        pc.start().unwrap();
        std::fs::write(&pc.melon, save_of(2)).unwrap();
        assert_eq!(pc.back(true), Ok(Back::Copied));
        assert!(!state.exists());
        assert_eq!(std::fs::read(with_ending(&state, "before-two-screens")).unwrap(), b"old");
    }

    #[test]
    fn a_bring_back_that_stops_halfway_is_finished_the_next_time() {
        let pc = Pc::new("halfway");
        let states = pc.root.join("retroarch/states");
        std::fs::create_dir_all(&states).unwrap();
        let state = states.join("Mario Kart DS (USA).state.auto");
        write_at(&pc.retro, &save_of(1), 100);
        pc.start().unwrap();
        std::fs::write(&pc.melon, save_of(2)).unwrap();
        assert_eq!(pc.back(true), Ok(Back::Copied));
        std::fs::write(&state, b"old").unwrap(); // a play in RetroArch
        pc.start().unwrap();
        std::fs::write(&pc.melon, save_of(3)).unwrap();
        // The replaced save can't be kept, so RetroArch's stays; its state never outlives the save.
        let last = with_ending(&pc.retro, "last-two-screens");
        std::fs::create_dir_all(last.join("in the way")).unwrap();
        assert!(pc.back(true).is_err());
        assert_eq!(pc.read(&pc.retro), save_of(2));
        assert!(!state.exists(), "gone before the save changes: afterwards nothing would look at it again");
        std::fs::remove_dir_all(&last).unwrap();
        assert_eq!(pc.back(true), Ok(Back::Copied));
        assert_eq!((pc.read(&pc.retro), pc.read(&last)), (save_of(3), save_of(2)));
    }

    #[test]
    fn an_older_save_in_another_retroarch_never_counts_as_moved_on() {
        let pc = Pc::new("moved");
        write_at(&pc.retro, &save_of(1), 500);
        pc.start().unwrap();
        // Core's RetroArch got the old save while the game was open; the new one went back to EmuDeck's.
        let core = pc.root.join("core/retroarch.exe");
        std::fs::create_dir_all(pc.root.join("core/saves")).unwrap();
        std::fs::write(pc.root.join("core/retroarch.cfg"), "sort_savefiles_enable = \"false\"\n").unwrap();
        let there = pc.root.join("core/saves/Mario Kart DS (USA).srm");
        write_at(&there, &save_of(1), 500);
        std::fs::write(&pc.melon, save_of(2)).unwrap();
        assert_eq!(pc.back(true), Ok(Back::Copied));
        let start = || start_in(&pc.book(), 1, "g", &pc.rom, &core, &pc.melon_program);
        assert!(start().is_err(), "not clear which goes on");
        assert_eq!((pc.read(&pc.melon), pc.read(&there)), (save_of(2), save_of(1)));
        // The save moved too, as it should be: the two are the same and the game opens.
        write_at(&there, &save_of(2), 0);
        assert_eq!(start(), Ok("melonDS has the save already"));
    }

    #[test]
    fn retroarchs_place_follows_its_settings() {
        let pc = Pc::new("places");
        let (config, saves) = (pc.root.join("retroarch/retroarch.cfg"), pc.root.join("retroarch/saves"));
        let name = "Mario Kart DS (USA).srm";
        let place = || retro_places(&pc.retro_program, &pc.rom);
        assert_eq!(place(), Ok((saves.join(name), None)));
        std::fs::write(&config, "sort_savefiles_enable = \"true\"\nsort_savefiles_by_content_enable = \"true\"\n").unwrap();
        assert_eq!(place(), Ok((saves.join("nds").join(CORE_FOLDER).join(name), None)));
        std::fs::write(&config, "savefiles_in_content_dir = \"true\"\n").unwrap();
        assert_eq!(place(), Ok((pc.rom.with_extension("srm"), None)));
        std::fs::write(&config, "savefiles_in_content_dir = \"true\"\nsort_savefiles_enable = \"true\"\n").unwrap();
        assert!(place().is_err());
        // Not said, and an empty folder: both places get the save.
        std::fs::write(&config, "").unwrap();
        assert_eq!(place(), Ok((saves.join(name), Some(saves.join(CORE_FOLDER).join(name)))));
        pc.start().unwrap();
        assert_eq!(pc.back(true), Ok(Back::Kept("the game didn't write a save")));
        assert!(!saves.join(CORE_FOLDER).exists(), "trying a folder isn't RetroArch sorting by core");
        pc.start().unwrap();
        std::fs::write(&pc.melon, save_of(6)).unwrap();
        assert_eq!(pc.back(true), Ok(Back::Copied));
        assert_eq!((pc.read(&saves.join(name)), pc.read(&saves.join(CORE_FOLDER).join(name))), (save_of(6), save_of(6)));
        // Then RetroArch writes one of them: that's the one.
        write_at(&saves.join(name), &save_of(6), 100);
        assert_eq!(place(), Ok((saves.join(CORE_FOLDER).join(name), Some(saves.join(name)))));
        // A setting for this core alone: not guessed.
        std::fs::create_dir_all(pc.root.join("retroarch/config").join(CORE_FOLDER)).unwrap();
        std::fs::write(pc.root.join("retroarch/config").join(CORE_FOLDER).join("melonDS DS.cfg"), "savefile_directory = \"D:\\x\"\n").unwrap();
        assert!(place().is_err());
    }

    #[test]
    fn an_unclear_save_leaves_everything_as_it_was() {
        let pc = Pc::new("odd");
        for odd in [Vec::new(), [b"#RZIPv\x01#".to_vec(), vec![1; 504]].concat()] {
            std::fs::write(&pc.retro, &odd).unwrap();
            assert!(pc.start().is_err());
            assert_eq!(pc.read(&pc.retro), odd);
            assert!(!pc.melon.exists() && !pc.book().exists());
        }
        assert!(melon_stem(Path::new("a/Game.7z")).is_err());
        assert_eq!(melon_stem(Path::new("a/Game v1.1.nds")).as_deref(), Ok("Game v1.1"));
        // A note that can't be read is kept aside, never written over.
        std::fs::write(pc.book(), b"{ half").unwrap();
        write_at(&pc.retro, &save_of(1), 0);
        pc.start().unwrap();
        assert_eq!(std::fs::read(with_ending(&pc.book(), "unreadable")).unwrap(), b"{ half");
    }
}
