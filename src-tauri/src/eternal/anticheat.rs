//! Core 3.5.0: the shared anti-cheat check. One place that answers, for a game: clear, no or unsure, with the reason.
//!
//! Before 3.5.0 every feature that must stay out of protected games kept a check of its own: Forge's list and folder
//! markers (forge/anticheat.rs), OptiScaler's folder scan (optiscaler.rs), Quick Resume's online list and markers
//! (resume.rs), the in-game shortcuts (ingame/mod.rs), the keyboard over a game (game_keyboard.rs) and 4K 120 (four_k.rs).
//! This module combines what they know, so each of them, and Aster 1.3's Aster Vision, its window picture
//! (gaming_mode/session/fixed_picture.rs) and its fix for launchers drawn twice, ask the same question:
//!
//! - an emulated game, or a program Core knows as an emulator: clear;
//! - a game Quick Resume's list knows is played online (resume.rs `listed`): no;
//! - a Steam game on Forge's list of games with anti-cheat (forge/anticheat_list.rs, from AreWeAntiCheatYet): no;
//! - anti-cheat files or folders in the game's folder, four levels down (every name any of the old checks knew): no;
//! - a Steam game Steam itself marks as protected by Valve Anti-Cheat (category 8 in appinfo.vdf, read locally): no;
//! - Core can't find or fully read the game's folder, or can't read Steam's own record of a Steam game: unsure;
//! - otherwise: clear.
//!
//! Unsure whenever Core can't tell. A caller that must never touch a protected game runs only on clear. A caller that
//! only ever refused on a found anti-cheat may keep doing so on no, but never refuses less than it did before.
//!
//! One answer per game is kept with its reason (clear and no for 30 minutes, unsure for two, `forget` after an install),
//! and each game's answer is logged once: `[core:anticheat] <game>: <verdict> (<reason>)`. PCGamingWiki is not asked:
//! the pages Core already reads there (dualsense_support.rs) are about controllers, and this check makes no web request.

use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Verdict {
    Clear,
    No,
    Unsure,
}

impl Verdict {
    pub fn word(self) -> &'static str {
        match self { Verdict::Clear => "clear", Verdict::No => "no", Verdict::Unsure => "unsure" }
    }
}

/// The answer for one game.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    pub verdict: Verdict,
    /// Plain words for a log line or a row's detail.
    pub reason: String,
    /// The anti-cheat found, when the answer is no ("Easy Anti-Cheat", "Valve Anti-Cheat"…).
    pub product: Option<String>,
    /// What decided it: emulator, online-list, steam-list, folder, steam-vac, no-folder, unreadable, too-big, no-steam-record, nothing-found.
    pub source: &'static str,
}

impl Answer {
    pub fn clear(&self) -> bool { self.verdict == Verdict::Clear }
    pub fn no(&self) -> bool { self.verdict == Verdict::No }
    fn of(verdict: Verdict, reason: impl Into<String>, product: Option<String>, source: &'static str) -> Answer {
        Answer { verdict, reason: reason.into(), product, source }
    }
}

/// What a scan of the game's folder found.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scan {
    /// No folder to look in (not installed, or Core doesn't know where).
    NoFolder,
    Found(&'static str),
    Clean,
    /// A folder in it couldn't be read (an Xbox app's protected folder, a permission).
    Unreadable,
    /// Too many files to read the first three levels whole.
    TooBig,
}

/// Everything the verdict rests on, gathered before `judge` (which is pure, so tests can cover every rule).
#[derive(Clone, Debug)]
pub struct Facts {
    pub emulated: bool,
    /// Quick Resume's list of games played online.
    pub online: Option<&'static str>,
    /// Forge's list of Steam games with anti-cheat.
    pub listed: Option<&'static str>,
    pub folder: Scan,
    /// A Steam game. Its record in Steam's appinfo.vdf is then read for Valve Anti-Cheat.
    pub steam: bool,
    /// Some(true): Steam marks it as VAC protected; Some(false): read, not marked; None: not read (or not Steam).
    pub vac: Option<bool>,
}

/// The rules, in order. Pure.
pub fn judge(facts: &Facts) -> Answer {
    if facts.emulated { return Answer::of(Verdict::Clear, "an emulated game", None, "emulator"); }
    if let Some(name) = facts.online {
        return Answer::of(Verdict::No, format!("{name} is played online"), Some(name.into()), "online-list");
    }
    if let Some(product) = facts.listed {
        return Answer::of(Verdict::No, format!("{product}, on Core's list of games with anti-cheat"), Some(product.into()), "steam-list");
    }
    if let Scan::Found(product) = facts.folder {
        return Answer::of(Verdict::No, format!("{product} found in its folder"), Some(product.into()), "folder");
    }
    if facts.vac == Some(true) {
        return Answer::of(Verdict::No, "Steam marks it as protected by Valve Anti-Cheat", Some("Valve Anti-Cheat".into()), "steam-vac");
    }
    match facts.folder {
        Scan::NoFolder => return Answer::of(Verdict::Unsure, "Core can't find its folder to look", None, "no-folder"),
        Scan::Unreadable => return Answer::of(Verdict::Unsure, "part of its folder couldn't be read", None, "unreadable"),
        Scan::TooBig => return Answer::of(Verdict::Unsure, "its folder is too big to read whole", None, "too-big"),
        Scan::Found(_) | Scan::Clean => {}
    }
    if facts.steam && facts.vac.is_none() {
        return Answer::of(Verdict::Unsure, "Steam's own record of it couldn't be read", None, "no-steam-record");
    }
    Answer::of(Verdict::Clear, "no anti-cheat in its folder or on Core's lists", None, "nothing-found")
}

// ---- Names anti-cheats leave beside a game -------------------------------------------------------------------------

/// Every anti-cheat file or folder name the old checks knew: Quick Resume's rules (resume.rs `marker`, after Scarlett),
/// Forge's exact names (Core Legacy's catalogue) and OptiScaler's words, which match anywhere in a name.
pub fn marker(name: &str, directory: bool, parent: Option<&str>) -> Option<&'static str> {
    if let Some(found) = crate::eternal::resume::marker(name, directory, parent) { return Some(found); }
    if let Some(found) = crate::eternal::forge::anticheat::exact_marker(name) { return Some(found); }
    crate::eternal::optiscaler::anti_cheat_word(name)
}

/// The game's folder, breadth first, four levels down. Every entry of the first three levels must be read for a clean
/// answer; at most 60,000 entries in all.
pub fn scan(dir: &Path) -> Scan {
    const MAX_DEPTH: u32 = 4;
    const MAX_ENTRIES: usize = 60_000;
    if !dir.is_dir() { return Scan::NoFolder; }
    let mut queue = std::collections::VecDeque::from([(dir.to_path_buf(), 0u32)]);
    let mut seen = 0usize;
    let mut unreadable = false;
    while let Some((folder, depth)) = queue.pop_front() {
        let Ok(entries) = std::fs::read_dir(&folder) else { unreadable = true; continue };
        let parent = folder.file_name().map(|name| name.to_string_lossy().into_owned());
        for entry in entries {
            let Ok(entry) = entry else { unreadable = true; continue };
            seen += 1;
            if seen > MAX_ENTRIES {
                // Out of budget: clean only if what's left is all deeper than the first three levels.
                if depth < 3 || queue.iter().any(|(_, left)| *left < 3) { return Scan::TooBig; }
                return if unreadable { Scan::Unreadable } else { Scan::Clean };
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let directory = entry.file_type().is_ok_and(|kind| kind.is_dir());
            if let Some(product) = marker(&name, directory, parent.as_deref()) { return Scan::Found(product); }
            if directory && depth + 1 < MAX_DEPTH { queue.push_back((entry.path(), depth + 1)); }
        }
    }
    if unreadable { Scan::Unreadable } else { Scan::Clean }
}

// ---- Steam's own mark for Valve Anti-Cheat -------------------------------------------------------------------------

static VAC: LazyLock<Mutex<(Option<std::time::SystemTime>, HashMap<u32, bool>)>> = LazyLock::new(Default::default);

/// Pure: Steam's category 8 ("Valve Anti-Cheat enabled") in one appinfo entry.
pub fn vac_in(data: &[u8], strings: Option<&[String]>) -> bool {
    crate::eternal::steam_types::value_at(data, strings, &["appinfo", "common", "category"], "category_8").is_some_and(|value| value.trim() == "1")
}

/// Whether Steam marks this game as VAC protected. None: Steam's cache couldn't be read or doesn't hold the game.
fn vac(appid: u32) -> Option<bool> {
    let path = crate::eternal::steam_types::appinfo_path()?;
    let stamp = std::fs::metadata(&path).and_then(|meta| meta.modified()).ok()?;
    {
        let mut known = VAC.lock().unwrap_or_else(|e| e.into_inner());
        if known.0 != Some(stamp) { *known = (Some(stamp), HashMap::new()); }
        if let Some(found) = known.1.get(&appid) { return Some(*found); }
    }
    let file = std::fs::File::open(&path).ok()?;
    let wanted = std::collections::HashSet::from([appid]);
    let (_, strings, blocks) = crate::eternal::steam_types::read_blocks(std::io::BufReader::with_capacity(256 * 1024, file), &wanted).ok()?;
    let found = vac_in(blocks.get(&appid)?, strings.as_deref());
    VAC.lock().unwrap_or_else(|e| e.into_inner()).1.insert(appid, found);
    Some(found)
}

// ---- One answer per game, logged once ------------------------------------------------------------------------------

const KEEP_SETTLED: Duration = Duration::from_secs(30 * 60);
const KEEP_UNSURE: Duration = Duration::from_secs(120);

static ANSWERS: LazyLock<Mutex<HashMap<String, (Instant, Answer)>>> = LazyLock::new(Default::default);
static LOGGED: LazyLock<Mutex<HashMap<String, Verdict>>> = LazyLock::new(Default::default);

/// What to check: a library game, or a program found running.
pub struct Subject<'a> {
    /// The cache key: Core's library id, or the game's folder for a program Core didn't launch.
    pub key: String,
    pub name: &'a str,
    pub emulated: bool,
    pub steam_app_id: Option<u32>,
    pub folder: Option<PathBuf>,
    /// The game's program file names ("game.exe"), for Quick Resume's online list.
    pub programs: Vec<String>,
}

fn fresh(at: Instant, answer: &Answer) -> bool {
    at.elapsed() < if answer.verdict == Verdict::Unsure { KEEP_UNSURE } else { KEEP_SETTLED }
}

fn gather(subject: &Subject) -> Facts {
    let mut facts = Facts { emulated: subject.emulated, online: None, listed: None, folder: Scan::NoFolder,
        steam: subject.steam_app_id.is_some(), vac: None };
    if facts.emulated { return facts; }
    // Cheapest first: lists, then the folder, then Steam's cache.
    facts.online = crate::eternal::resume::listed(subject.steam_app_id, &subject.programs);
    if facts.online.is_some() { return facts; }
    facts.listed = subject.steam_app_id.and_then(crate::eternal::forge::anticheat::listed_product);
    if facts.listed.is_some() { return facts; }
    facts.folder = subject.folder.as_deref().map(scan).unwrap_or(Scan::NoFolder);
    if matches!(facts.folder, Scan::Found(_)) { return facts; }
    facts.vac = subject.steam_app_id.and_then(vac);
    facts
}

/// The answer for one game: cached, logged once per game (and again if it changes). Reads files: call it off the main
/// thread (the command below does).
pub fn check(subject: &Subject) -> Answer {
    if let Some((at, answer)) = ANSWERS.lock().unwrap_or_else(|e| e.into_inner()).get(&subject.key) {
        if fresh(*at, answer) { return answer.clone(); }
    }
    let answer = judge(&gather(subject));
    {
        let mut answers = ANSWERS.lock().unwrap_or_else(|e| e.into_inner());
        if answers.len() > 512 { answers.retain(|_, (at, answer)| fresh(*at, answer)); }
        answers.insert(subject.key.clone(), (Instant::now(), answer.clone()));
    }
    let mut logged = LOGGED.lock().unwrap_or_else(|e| e.into_inner());
    if logged.get(&subject.key) != Some(&answer.verdict) {
        logged.insert(subject.key.clone(), answer.verdict);
        crate::log::info(&format!("[core:anticheat] {}: {} ({})", subject.name, answer.verdict.word(), answer.reason));
    }
    answer
}

/// Drops a game's answer (after an install, an update or a move), so the next question looks again.
pub fn forget(key: &str) {
    ANSWERS.lock().unwrap_or_else(|e| e.into_inner()).remove(key);
}

/// A library game. Emulated games (a console platform, or Core's emulation sources) are always clear.
pub fn check_game(game: &crate::model::Game) -> Answer {
    let emulated = game.emulation_platform.is_some() || game.source_id.starts_with("emu-");
    let mut programs: Vec<String> = game.exe_names.iter().map(|name| file_name(name)).collect();
    if let crate::model::Launch::Exe { path, .. } = &game.launch { programs.push(file_name(path)); }
    check(&Subject { key: game.id.clone(), name: &game.name, emulated, steam_app_id: game.steam_app_id,
        folder: game.install_dir.as_deref().map(PathBuf::from), programs })
}

/// A game by its folder and Steam id, when the caller has no library record (Forge's mod records, 4K 120, OptiScaler).
pub fn check_folder(steam_app_id: Option<u32>, dir: &Path) -> Answer {
    let name = dir.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| dir.to_string_lossy().into_owned());
    check(&Subject { key: dir.to_string_lossy().to_lowercase(), name: &name, emulated: false, steam_app_id,
        folder: Some(dir.to_path_buf()), programs: Vec::new() })
}

/// A library game by Core's id. Unsure when Core doesn't have the game.
pub fn check_id(app: &tauri::AppHandle, id: &str) -> Answer {
    use tauri::Manager;
    match app.try_state::<crate::store::AppState>().and_then(|state| crate::find_game(&state, id)) {
        Some(game) => check_game(&game),
        None => Answer::of(Verdict::Unsure, "Core doesn't have this game in its library", None, "no-folder"),
    }
}

/// Without waiting, for a caller on a launch or window thread: true only when the game's answer is already known and clear.
/// An answer not known yet is looked up on a thread of its own, and this time the caller does as if it were not clear.
pub fn clear_now_id(app: &tauri::AppHandle, id: &str) -> bool {
    let known = ANSWERS.lock().unwrap_or_else(|e| e.into_inner()).get(id).filter(|(at, answer)| fresh(*at, answer)).map(|(_, answer)| answer.clear());
    if let Some(clear) = known { return clear; }
    let (app, id) = (app.clone(), id.to_owned());
    warm(format!("id:{id}"), move || { check_id(&app, &id); });
    false
}

/// The same for a running program, by its path.
pub fn clear_now_exe(exe: &str) -> bool {
    let key = exe.to_lowercase();
    let known = EXES.lock().unwrap_or_else(|e| e.into_inner()).get(&key).filter(|(at, answer)| fresh(*at, answer)).map(|(_, answer)| answer.clear());
    if let Some(clear) = known { return clear; }
    let exe = exe.to_owned();
    warm(format!("exe:{key}"), move || {
        let answer = check_exe(crate::eternal::resume::app(), &exe);
        let mut exes = EXES.lock().unwrap_or_else(|e| e.into_inner());
        if exes.len() > 256 { exes.retain(|_, (at, answer)| fresh(*at, answer)); }
        exes.insert(key, (Instant::now(), answer));
    });
    false
}

static EXES: LazyLock<Mutex<HashMap<String, (Instant, Answer)>>> = LazyLock::new(Default::default);
static WARMING: LazyLock<Mutex<std::collections::HashSet<String>>> = LazyLock::new(Default::default);

/// One look-up per game at a time, on its own thread.
fn warm(key: String, work: impl FnOnce() + Send + 'static) {
    if !WARMING.lock().unwrap_or_else(|e| e.into_inner()).insert(key.clone()) { return; }
    let started = std::thread::Builder::new().name("anti-cheat check".into()).spawn({
        let key = key.clone();
        move || { work(); WARMING.lock().unwrap_or_else(|e| e.into_inner()).remove(&key); }
    });
    if started.is_err() { WARMING.lock().unwrap_or_else(|e| e.into_inner()).remove(&key); }
}

/// A program found running (a window in front, a process Aster Vision would join). A program Core knows as an
/// emulator is clear; one inside a library game's folder is that game; otherwise its own folder is looked in.
pub fn check_exe(app: Option<&tauri::AppHandle>, exe: &str) -> Answer {
    if exe.trim().is_empty() { return Answer::of(Verdict::Unsure, "Core can't read which program it is", None, "no-folder"); }
    if crate::eternal::ingame::emulators::emulator_of(exe).is_some() {
        return Answer::of(Verdict::Clear, "an emulator", None, "emulator");
    }
    if let Some(game) = app.and_then(|app| library_game_of(app, exe)) { return check_game(&game); }
    let folder = crate::eternal::game_keyboard::game_root(exe);
    let name = folder.as_ref().and_then(|folder| folder.file_name()).map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| file_name(exe));
    let key = folder.as_ref().map(|folder| folder.to_string_lossy().to_lowercase()).unwrap_or_else(|| exe.to_lowercase());
    check(&Subject { key, name: &name, emulated: false, steam_app_id: steam_app_of(exe), folder, programs: vec![file_name(exe)] })
}

fn file_name(path: &str) -> String { path.rsplit(['\\', '/']).next().unwrap_or(path).to_string() }

/// Pure: whether a program's path lies inside a game's folder.
pub fn inside(exe: &str, folder: &str) -> bool {
    let exe = exe.replace('/', "\\").to_ascii_lowercase();
    let folder = folder.replace('/', "\\").trim_end_matches('\\').to_ascii_lowercase();
    !folder.is_empty() && exe.len() > folder.len() && exe.starts_with(&folder) && exe.as_bytes()[folder.len()] == b'\\'
}

fn library_game_of(app: &tauri::AppHandle, exe: &str) -> Option<crate::model::Game> {
    use tauri::Manager;
    let state = app.try_state::<crate::store::AppState>()?;
    let cache = state.cache.lock().unwrap_or_else(|e| e.into_inner());
    cache.library.iter().chain(&cache.gamepass.games)
        .filter(|game| game.install_dir.as_deref().is_some_and(|dir| inside(exe, dir)))
        // The deepest folder wins (a game inside another's folder).
        .max_by_key(|game| game.install_dir.as_ref().map(String::len).unwrap_or(0))
        .cloned()
}

/// A Steam game's id from its folder under steamapps\common, read from the library's appmanifest files.
fn steam_app_of(exe: &str) -> Option<u32> {
    let lower = exe.replace('/', "\\").to_ascii_lowercase();
    let at = lower.find("\\steamapps\\common\\")?;
    let steamapps = PathBuf::from(&exe[..at + "\\steamapps".len()]);
    let folder = exe[at + "\\steamapps\\common\\".len()..].split(['\\', '/']).next()?.to_ascii_lowercase();
    for entry in std::fs::read_dir(&steamapps).ok()?.flatten() {
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        let Some(id) = name.strip_prefix("appmanifest_").and_then(|rest| rest.strip_suffix(".acf")) else { continue };
        let Ok(text) = std::fs::read_to_string(entry.path()) else { continue };
        if manifest_dir(&text).is_some_and(|dir| dir.eq_ignore_ascii_case(&folder)) { return id.parse().ok(); }
    }
    None
}

/// Pure: `"installdir"` in an appmanifest's text.
fn manifest_dir(text: &str) -> Option<String> {
    text.lines().find_map(|line| {
        let mut parts = line.split('"').filter(|part| !part.trim().is_empty());
        let key = parts.next()?;
        key.eq_ignore_ascii_case("installdir").then(|| parts.next().map(str::to_string)).flatten()
    })
}

/// The page's question (src/eternal/anticheat.ts): the answer for one library game.
#[tauri::command]
pub async fn anticheat_check(app: tauri::AppHandle, game: String) -> Answer {
    tauri::async_runtime::spawn_blocking(move || check_id(&app, &game)).await
        .unwrap_or_else(|_| Answer::of(Verdict::Unsure, "the check stopped", None, "no-folder"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn facts() -> Facts { Facts { emulated: false, online: None, listed: None, folder: Scan::Clean, steam: true, vac: Some(false) } }

    #[test]
    fn emulated_games_are_always_clear() {
        let answer = judge(&Facts { emulated: true, online: Some("Fortnite"), folder: Scan::Found("BattlEye"), ..facts() });
        assert_eq!(answer.verdict, Verdict::Clear);
        assert_eq!(answer.source, "emulator");
    }

    #[test]
    fn lists_folders_and_vac_say_no() {
        assert_eq!(judge(&Facts { online: Some("Apex Legends"), ..facts() }).verdict, Verdict::No);
        assert_eq!(judge(&Facts { listed: Some("Easy Anti-Cheat"), ..facts() }).product.as_deref(), Some("Easy Anti-Cheat"));
        assert_eq!(judge(&Facts { folder: Scan::Found("BattlEye"), ..facts() }).source, "folder");
        let vac = judge(&Facts { vac: Some(true), ..facts() });
        assert_eq!((vac.verdict, vac.source), (Verdict::No, "steam-vac"));
        // A found anti-cheat wins over a folder that couldn't be read whole.
        assert_eq!(judge(&Facts { vac: Some(true), folder: Scan::Unreadable, ..facts() }).verdict, Verdict::No);
    }

    #[test]
    fn unsure_whenever_core_cannot_tell() {
        for folder in [Scan::NoFolder, Scan::Unreadable, Scan::TooBig] {
            assert_eq!(judge(&Facts { folder, ..facts() }).verdict, Verdict::Unsure, "{folder:?}");
        }
        assert_eq!(judge(&Facts { vac: None, ..facts() }).source, "no-steam-record");
        // Not a Steam game: its folder decides.
        assert_eq!(judge(&Facts { steam: false, vac: None, ..facts() }).verdict, Verdict::Clear);
    }

    #[test]
    fn clear_only_when_everything_was_read() {
        let answer = judge(&facts());
        assert!(answer.clear());
        assert_eq!(answer.reason, "no anti-cheat in its folder or on Core's lists");
    }

    #[test]
    fn knows_every_name_the_old_checks_knew() {
        // Quick Resume's prefixes, Forge's exact names, OptiScaler's words.
        assert_eq!(marker("BEClient_x64.dll", false, None), Some("BattlEye"));
        assert_eq!(marker("EasyAntiCheat", true, None), Some("Easy Anti-Cheat"));
        assert_eq!(marker("start_protected_game.exe", false, None), Some("Easy Anti-Cheat"));
        assert_eq!(marker("randgrid.sys", false, None), Some("Ricochet"));
        assert_eq!(marker("vgk.sys", false, None), Some("Vanguard"));
        assert_eq!(marker("FACEIT_client.exe", false, None), Some("FACEIT"));
        assert_eq!(marker("equ8.dll", false, None), Some("EQU8"));
        assert_eq!(marker("Binaries", true, None), None);
        assert_eq!(marker("Game-Win64-Shipping.exe", false, None), None);
    }

    #[test]
    fn scans_a_folder() {
        let root = std::env::temp_dir().join(format!("core-anticheat-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("Game").join("Binaries").join("Win64")).unwrap();
        std::fs::write(root.join("Game").join("Binaries").join("Win64").join("Game.exe"), b"").unwrap();
        assert_eq!(scan(&root), Scan::Clean);
        std::fs::create_dir_all(root.join("Game").join("EasyAntiCheat")).unwrap();
        assert_eq!(scan(&root), Scan::Found("Easy Anti-Cheat"));
        assert_eq!(scan(&root.join("missing")), Scan::NoFolder);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn reads_steams_vac_mark() {
        // appinfo { common { category { category_8 "1" } } }, keys written inline (v28).
        fn key(name: &str) -> Vec<u8> { let mut k = name.as_bytes().to_vec(); k.push(0); k }
        let mut data = Vec::new();
        data.push(0x00); data.extend(key("appinfo"));
        data.push(0x00); data.extend(key("common"));
        data.push(0x01); data.extend(key("type")); data.extend(b"game\0");
        data.push(0x00); data.extend(key("category"));
        data.push(0x01); data.extend(key("category_2")); data.extend(b"1\0");
        data.push(0x01); data.extend(key("category_8")); data.extend(b"1\0");
        data.extend([0x08, 0x08, 0x08]);
        assert!(vac_in(&data, None));
        let without: Vec<u8> = String::from_utf8_lossy(&data).replace("category_8", "category_9").into_bytes();
        assert!(!vac_in(&without, None));
        assert_eq!(crate::eternal::steam_types::common_value(&data, None, "type").as_deref(), Some("game"));
    }

    #[test]
    fn finds_the_game_a_program_belongs_to() {
        assert!(inside(r"D:\Games\Neon\Binaries\Neon.exe", r"D:\Games\Neon"));
        assert!(inside(r"D:/Games/Neon/Neon.exe", r"d:\games\neon\"));
        assert!(!inside(r"D:\Games\NeonTwo\Neon.exe", r"D:\Games\Neon"));
        assert!(!inside(r"D:\Games\Neon", r"D:\Games\Neon"));
        assert_eq!(manifest_dir("\"AppState\"\n{\n\t\"appid\"\t\t\"620\"\n\t\"installdir\"\t\t\"Portal 2\"\n}").as_deref(), Some("Portal 2"));
    }

    #[test]
    fn verdicts_reach_the_page_in_lower_case() {
        let json = serde_json::to_string(&judge(&Facts { folder: Scan::NoFolder, ..facts() })).unwrap();
        assert!(json.contains("\"verdict\":\"unsure\""), "{json}");
        assert!(json.contains("\"product\":null"));
    }
}
