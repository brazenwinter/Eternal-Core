//! Core 3.5.0: Core's own OptiScaler (eternal/optiscaler.rs) is the one his pages use, and it now takes OptiScaler out
//! after a crash as this one does. Here the switch for every game is refused, and a game Core's shared anti-cheat check
//! says no to never gets it (eternal/anticheat.rs), whatever is said below.
//!
//! OptiScaler for one game: FSR or XeSS in place of the upscaler the game came with. Off until the player
//! chooses it. Andrea, 29 Dec: a game with an anti-cheat never has it and is not even listed. One where the player put an
//! OptiScaler of their own is recognised, and nothing in it is touched.
//!
//! Andrea, 27 Dec: with the general switch on, Aster puts it in place by itself just before the first launch of each
//! game that can use it, and takes it out for good from one that crashes. What the player chose for a game always
//! wins, and is kept in the same list: optiscaler.json.
//!
//! The official release (https://github.com/optiscaler/OptiScaler, GPL-3.0) is downloaded the first time it is
//! chosen and accepted only with its known size and SHA-256. No file of the game is replaced: next to its program
//! go one library under a name nobody uses there and two settings files, all the rest in a folder of its own.
//! That folder keeps the list of what was put there, written before the first file: an interrupted change is
//! undone from it, and turning OptiScaler off removes those files and nothing else.
use std::{collections::{BTreeMap, BTreeSet, VecDeque}, io::{Read, Write}, path::{Component, Path, PathBuf},
    sync::{atomic::{AtomicBool, AtomicU64, Ordering}, Mutex, TryLockError}, time::{Duration, Instant}};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

use crate::{model::{Game, Launch}, store::AppState};

const VERSION: &str = "0.9.5";
const URL: &str = "https://github.com/optiscaler/OptiScaler/releases/download/v0.9.5/Optiscaler_0.9.5-final.20261116.7z";
const SIZE: u64 = 70_418_897;
const SHA256: &str = "77e3ed76bed04e1fb32bacb5a72799ff172f3da22ed5231c0cf3e84fe6761662";
const UNPACKED_LIMIT: u64 = 1024 * 1024 * 1024;

const FOLDER: &str = "aster-optiscaler";
const RECORD: &str = "aster.json";
const PART: &str = ".aster-part";
const LIBRARY: &str = "OptiScaler.dll";
const SETTINGS: &str = "OptiScaler.ini";
const NVAPI_SETTINGS: &str = "fakenvapi.ini";
/// What the programs write in their own folder while the game runs.
const WRITTEN: [&str; 4] = ["OptiScaler.log", "fakenvapi.log", "fakenvapi.ini", "dlssg_to_fsr3.log"];

const DOWNLOAD: &str = "OptiScaler could not be downloaded. Check the connection and try again.";
const OCCUPIED: &str = "Another mod is already in this game's folder. Remove it, then try again.";
const REFUSED: &str = "Windows did not let Aster change this game's folder.";
const UNSUITABLE: &str = "OptiScaler can't be used with this game.";
const IN_USE: &str = "Close the game first";
const NOT_KEPT: &str = "Could not save changes";

/// What Aster puts in a game by itself: FSR runs on every card, and is FSR 4 on the ones that have it.
const BY_ITSELF: &str = "fsr";
/// How long the folder of a game may be read while the player waits for it to start.
const PATIENCE: Duration = Duration::from_secs(3);

/// A game that ends this soon after its first start with OptiScaler did not get along with it.
const TOO_SOON: u64 = 60;
/// Played this long, the game works with it.
const LONG_ENOUGH: u64 = 300;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Placed {
    /// From the program's folder.
    path: PathBuf,
    /// None for a settings file, which is Aster's whatever it says now.
    sha256: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Record { version: String, upscaler: String, proxy: PathBuf, complete: bool, proven: bool, files: Vec<Placed> }

/// Where a game's program is: a game that was moved keeps the second part.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Place { root: PathBuf, inside: PathBuf }

/// What is known of one game: where OptiScaler is, or that it stays out.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
struct Choice {
    #[serde(flatten)]
    place: Option<Place>,
    /// Put there by Aster: it goes away with the general switch. What the player chose does not.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    automatic: bool,
    /// The player turned it off, or the game did not get along with it: Aster never puts it there by itself. With a
    /// place, its files are still to be removed.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    off: bool,
}

/// The general switch, and the games by their id, which always has a colon in it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
struct Book {
    #[serde(default)]
    auto: bool,
    /// The last time everybody started over (START_OVER).
    #[serde(default, skip_serializing_if = "none_yet")]
    round: u8,
    /// An anti-cheat was seen at work in these games while they ran: nothing in their folder says it.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    watched: BTreeSet<String>,
    #[serde(flatten)]
    games: BTreeMap<String, Choice>,
}

fn none_yet(round: &u8) -> bool { *round == 0 }

/// Andrea, 29 Dec: whoever had chosen games by hand starts again from the automatic ones.
const START_OVER: u8 = 1;

impl Book {
    /// The games chosen by hand until now, which count as put there by Aster from here on. What was turned off stays off.
    fn start_over(&mut self) -> Vec<String> {
        if self.round >= START_OVER { return Vec::new(); }
        self.round = START_OVER;
        self.games.iter_mut().filter(|(_, choice)| choice.place.is_some() && !choice.off && !choice.automatic)
            .map(|(id, choice)| { choice.automatic = true; id.clone() }).collect()
    }

    /// Nothing of OptiScaler is in this game any more. That it must stay out is still known.
    fn gone(&mut self, id: &str) {
        match self.games.get_mut(id) {
            Some(choice) if choice.off => { choice.place = None; choice.automatic = false; }
            _ => { self.games.remove(id); }
        }
    }
}

/// One change to a game's folder at a time.
static FILES: Mutex<()> = Mutex::new(());
/// With whether it may be written: a list that could not be read still holds every game.
static BOOK: Mutex<Option<(Book, bool)>> = Mutex::new(None);

fn book<T>(app: &AppHandle, act: impl FnOnce(&mut Book) -> T) -> T {
    let path = app.state::<AppState>().dir().join("optiscaler.json");
    let mut held = BOOK.lock().unwrap_or_else(|error| error.into_inner());
    let (known, safe) = held.get_or_insert_with(|| crate::store::read_json(&path, Duration::from_millis(500)));
    let before = known.clone();
    let answer = act(known);
    if *known != before && *safe { crate::store::write_json(&path, known); }
    answer
}

fn choice(app: &AppHandle, id: &str) -> Option<Choice> { book(app, |book| book.games.get(id).cloned()) }
fn place_of(app: &AppHandle, id: &str) -> Option<Place> { choice(app, id)?.place }

/// The list was read, so that what the player turned off is known.
fn book_read(app: &AppHandle) -> bool {
    book(app, |_| ());
    BOOK.lock().unwrap_or_else(|error| error.into_inner()).as_ref().is_some_and(|(_, safe)| *safe)
}

/// The page that lists the games asks again. News of one game only carries its id. Not «aster-optiscaler», which tells the player that a game lost it.
fn changed(app: &AppHandle) { let _ = app.emit("aster-optiscaler-list", ()); }

fn plain(path: &Path) -> bool {
    path.file_name().is_some() && path.components().all(|part| matches!(part, Component::Normal(_)))
}

fn hash(path: &Path) -> std::io::Result<String> {
    let mut file = std::fs::File::open(path)?;
    let mut digest = Sha256::new();
    let mut bytes = [0; 64 * 1024];
    loop {
        let count = file.read(&mut bytes)?;
        if count == 0 { return Ok(format!("{:x}", digest.finalize())); }
        digest.update(&bytes[..count]);
    }
}

// ---- The official release, kept unpacked for the next game.

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Packed { path: PathBuf, size: u64, sha256: String }

fn store() -> PathBuf { crate::paths::get().tools().join("optiscaler") }

/// The unpacked release and its list, when every file is still there.
fn unpacked() -> Option<(PathBuf, Vec<Packed>)> {
    let folder = store().join(VERSION);
    let list: Vec<Packed> = serde_json::from_slice(&std::fs::read(folder.join("index.json")).ok()?).ok()?;
    let files = folder.join("files");
    (has(&list, LIBRARY) && has(&list, SETTINGS) && list.iter().all(|file| plain(&file.path)
        && std::fs::metadata(files.join(&file.path)).is_ok_and(|data| data.is_file() && data.len() == file.size))).then_some((files, list))
}

fn has(list: &[Packed], name: &str) -> bool { list.iter().any(|file| file.path == Path::new(name)) }

fn listed(folder: &Path) -> std::io::Result<Vec<Packed>> {
    let (mut list, mut folders) = (Vec::new(), vec![folder.to_path_buf()]);
    while let Some(next) = folders.pop() {
        for entry in std::fs::read_dir(next)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            if kind.is_dir() { folders.push(entry.path()); }
            else if kind.is_file() {
                let path = entry.path();
                list.push(Packed { size: entry.metadata()?.len(), sha256: hash(&path)?,
                    path: path.strip_prefix(folder).map_err(std::io::Error::other)?.to_path_buf() });
            }
        }
    }
    list.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(list)
}

async fn download(target: &Path) -> Option<()> {
    use tokio::io::AsyncWriteExt;
    let client = reqwest::Client::builder().user_agent("Aster").connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(45)).build().ok()?;
    let mut answer = client.get(URL).send().await.ok()?.error_for_status().ok()?;
    let mut file = tokio::fs::File::create(target).await.ok()?;
    let (mut digest, mut received) = (Sha256::new(), 0u64);
    while let Some(bytes) = answer.chunk().await.ok()? {
        received += bytes.len() as u64;
        if received > SIZE { return None; }
        digest.update(&bytes);
        file.write_all(&bytes).await.ok()?;
    }
    file.sync_all().await.ok()?;
    (received == SIZE && format!("{:x}", digest.finalize()) == SHA256).then_some(())
}

fn unpack(archive: &Path) -> Option<()> {
    let (fresh, ready) = (store().join("unpacking"), store().join(VERSION));
    for old in [&fresh, &ready] { if old.exists() { std::fs::remove_dir_all(old).ok()?; } }
    let files = fresh.join("files");
    std::fs::create_dir_all(&files).ok()?;
    let mut budget = UNPACKED_LIMIT;
    crate::bios_folder::unpack_7z(archive, &files, &mut budget).ok()?;
    let list = listed(&files).ok()?;
    if !has(&list, LIBRARY) || !has(&list, SETTINGS) { return None; }
    std::fs::write(fresh.join("index.json"), serde_json::to_vec(&list).ok()?).ok()?;
    // An antivirus may still be reading the new files.
    (0..10).any(|_| std::fs::rename(&fresh, &ready).is_ok() || { std::thread::sleep(Duration::from_millis(300)); false }).then_some(())
}

/// The general switch was turned on and its release is not here yet.
static WAITING: AtomicBool = AtomicBool::new(false);

async fn ready() -> Result<(PathBuf, Vec<Packed>), &'static str> {
    static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _one = ONE.lock().await;
    if let Some(found) = unpacked() { return Ok(found); }
    std::fs::create_dir_all(store()).map_err(|_| DOWNLOAD)?;
    let archive = store().join("download.7z");
    let done = download(&archive).await;
    let unpacked_now = if done.is_some() {
        let archive = archive.clone();
        tauri::async_runtime::spawn_blocking(move || unpack(&archive)).await.ok().flatten()
    } else { None };
    let _ = std::fs::remove_file(&archive);
    crate::log::info(&format!("optiscaler: version {VERSION} downloaded={} unpacked={}", done.is_some(), unpacked_now.is_some()));
    unpacked_now.and_then(|()| unpacked()).ok_or(DOWNLOAD)
}

// ---- The game: whether OptiScaler has something to do in it, and next to which program.

/// The libraries of DLSS, XeSS and FSR that OptiScaler takes the place of.
const UPSCALERS: [&str; 14] = ["nvngx_dlss.dll", "sl.dlss.dll", "libxess.dll", "libxess_dx11.dll", "amd_fidelityfx_dx12.dll",
    "amd_fidelityfx_loader_dx12.dll", "amd_fidelityfx_upscaler_dx12.dll", "amd_fidelityfx_vk.dll", "amd_fidelityfx_loader_vk.dll",
    "amd_fidelityfx_upscaler_vk.dll", "ffx_fsr3upscaler_x64.dll", "ffx_fsr2_api_x64.dll", "ffx_fsr2_api_dx12_x64.dll", "ffx_fsr2_api_vk_x64.dll"];

#[derive(Debug, Default)]
struct Found {
    programs: Vec<(PathBuf, u64)>,
    libraries: Vec<PathBuf>,
    /// The folder could not be opened, or there was no time to finish.
    unread: bool,
}

fn look(root: &Path, deepest: u8, until: Option<Instant>) -> Found {
    let (mut found, mut seen) = (Found::default(), 0usize);
    let mut folders = VecDeque::from([(root.to_path_buf(), 0)]);
    while let Some((folder, depth)) = folders.pop_front() {
        let Ok(entries) = std::fs::read_dir(&folder) else { found.unread |= depth == 0; continue };
        for entry in entries.flatten() {
            seen += 1;
            if seen > 60_000 { return found; }
            if until.is_some_and(|until| Instant::now() > until) { found.unread = true; return found; }
            let Ok(kind) = entry.file_type() else { continue };
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if name == FOLDER { continue; }
            if kind.is_dir() { if depth < deepest { folders.push_back((entry.path(), depth + 1)); } continue; }
            if !kind.is_file() { continue; }
            if UPSCALERS.contains(&name.as_str()) { found.libraries.push(entry.path()); }
            else if name.ends_with(".exe") && found.programs.len() < 64 && !crate::game_process::helper_image(&name) {
                found.programs.push((entry.path(), entry.metadata().map_or(0, |data| data.len())));
            }
        }
    }
    found
}

/// OptiScaler is made for 64-bit programs only.
pub(crate) fn is_x64(path: &Path) -> bool {
    let read = || -> std::io::Result<bool> {
        use std::io::{Seek, SeekFrom};
        let mut file = std::fs::File::open(path)?;
        let mut start = [0; 64];
        file.read_exact(&mut start)?;
        if &start[..2] != b"MZ" { return Ok(false); }
        file.seek(SeekFrom::Start(u32::from_le_bytes([start[60], start[61], start[62], start[63]]).into()))?;
        let mut header = [0; 6];
        file.read_exact(&mut header)?;
        Ok(header == *b"PE\0\0\x64\x86")
    };
    read().unwrap_or(false)
}

/// The program that draws the game. What a store starts is often a small one that opens the real one elsewhere.
fn drawing_program(found: &Found, known: &[String]) -> Option<PathBuf> {
    found.programs.iter().filter(|(path, _)| is_x64(path)).max_by_key(|(path, size)| {
        let text = path.to_string_lossy().to_lowercase().replace('\\', "/");
        let name = text.rsplit('/').next().unwrap_or_default();
        let mut score = (size / (1024 * 1024)).min(100) as i64;
        if name.ends_with("shipping.exe") { score += 400; }
        if found.libraries.iter().any(|library| library.parent() == path.parent()) { score += 200; }
        if known.iter().any(|known| known == name) { score += 150; }
        if ["/binaries/win64/", "/binaries/wingdk/", "/bin/x64/", "/bin/x64_dx12/"].iter().any(|part| text.contains(part)) { score += 100; }
        if text.contains("/engine/") { score -= 500; }
        score
    }).map(|(path, _)| path.clone())
}

fn game(app: &AppHandle, id: &str) -> Option<Game> {
    app.state::<AppState>().cache.lock().unwrap_or_else(|error| error.into_inner()).library.iter().find(|game| game.id == id).cloned()
}

/// The install folder and the programs the store names, for a game OptiScaler may be offered to by what the library
/// says of it. Its folder is not read here.
fn candidate(game: &Game) -> Option<(PathBuf, Vec<String>)> {
    if game.is_app() || game.site.is_some() || !game.installed || game.emulation_platform.is_some() || game.source_id.starts_with("emu-") { return None; }
    let root = PathBuf::from(game.install_dir.as_deref()?);
    root.parent()?;
    // Windows keeps this folder to itself.
    if root.components().any(|part| part.as_os_str().eq_ignore_ascii_case("WindowsApps")) { return None; }
    let file = |path: &str| Path::new(path).file_name().map(|name| name.to_string_lossy().to_lowercase());
    let mut known: Vec<_> = game.exe_names.iter().filter_map(|name| file(name)).collect();
    if let Launch::Exe { path, .. } = &game.launch { known.extend(file(path)); }
    Some((root, known))
}

/// A game OptiScaler has something to do in: the program that draws it, and where that is.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Fit { inside: PathBuf, program: String }

/// None: the folder could not be read to the end in this time. Some(None): nothing to do in this game.
fn examine(root: &Path, known: &[String], until: Option<Instant>) -> Option<Option<Fit>> {
    let found = look(root, 10, until);
    if found.unread { return None; }
    Some((|| {
        if found.libraries.is_empty() { return None; }
        let program = drawing_program(&found, known)?;
        let name = program.file_name()?.to_string_lossy().into_owned();
        Some(Fit { inside: program.parent()?.strip_prefix(root).ok()?.to_path_buf(), program: name })
    })())
}

fn suitable(app: &AppHandle, id: &str) -> Option<Suitable> {
    let game = game(app, id)?;
    let (root, known) = candidate(&game)?;
    // What was read not long ago, while its program is still there and no update brought an anti-cheat.
    let recent = verdict(&game, &root).flatten().filter(|fit| {
        let folder = root.join(&fit.inside);
        folder.join(&fit.program).is_file() && !theirs(&folder) && !crate::in_game::has_guard(app, &game)
    });
    let fit = match recent { Some(fit) => fit, None => read_game(app, &game, &root, &known, None, STEAM_PATIENCE)?? };
    Some(Suitable { place: Place { root, inside: fit.inside.clone() }, fit })
}

struct Suitable { place: Place, fit: Fit }

// ---- What the games' folders said: two hundred of them take a minute to read, on drives that may be asleep.

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Seen {
    root: PathBuf, size: Option<u64>, at: i64, #[serde(default)] rule: u8, fit: Option<Fit>,
    /// It comes with an anti-cheat. None: Steam did not answer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    guarded: Option<bool>,
    /// The player put an OptiScaler of their own there.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    own: bool,
}

/// How a game is judged: 2 since one with an anti-cheat stays out. Raised, every folder is read again. A new version of
/// Aster alone reads nothing: two hundred folders took a minute and a half after every update.
const RULE: u8 = 2;
/// How long Steam may take to say whether a game has VAC.
const STEAM_PATIENCE: Duration = Duration::from_secs(6);

impl Seen {
    /// What it says is still of use, if only until the folder is read again.
    fn known(&self, root: &Path) -> bool { self.rule == RULE && self.root == root }

    /// Read again once the game was moved or updated, and now and then. A size not known yet says nothing.
    fn current(&self, root: &Path, size: Option<u64>, now: i64) -> bool {
        let days = if self.own { 1 } else { 30 };
        self.known(root) && (self.size == size || self.size.is_none() || size.is_none()) && (now - self.at).abs() < days * 24 * 3600
    }

    /// None: not known yet. Some(None): Aster has nothing to do in this game.
    fn answer(&self) -> Option<Option<Fit>> {
        if self.fit.is_none() || self.own { return Some(None); }
        self.guarded.map(|guarded| self.fit.clone().filter(|_| !guarded))
    }
}

static SEEN: Mutex<Option<BTreeMap<String, Seen>>> = Mutex::new(None);
/// The games nothing could be said of a moment ago: not asked for again and again.
static UNREAD: Mutex<BTreeMap<String, Instant>> = Mutex::new(BTreeMap::new());
const UNREAD_FOR: Duration = Duration::from_secs(300);
fn unread(id: &str) -> bool {
    UNREAD.lock().unwrap_or_else(|error| error.into_inner()).get(id).is_some_and(|at| at.elapsed() < UNREAD_FOR)
}
static READING: AtomicBool = AtomicBool::new(false);

fn seen<T>(act: impl FnOnce(&mut BTreeMap<String, Seen>) -> T) -> T {
    let mut held = SEEN.lock().unwrap_or_else(|error| error.into_inner());
    act(held.get_or_insert_with(|| crate::store::read_json(&seen_file(), Duration::from_millis(500)).0))
}

fn seen_file() -> PathBuf { crate::paths::get().cache().join("optiscaler-games.json") }
fn keep_seen() { seen(|games| crate::store::write_json(&seen_file(), games)); }

/// What is already known of a game's folder, without touching its drive.
fn verdict(game: &Game, root: &Path) -> Option<Option<Fit>> {
    seen(|games| games.get(&game.id).filter(|seen| seen.current(root, game.size_bytes, crate::model::now())).and_then(Seen::answer))
}

/// `patience`: how long Steam may take, when only Steam can say it.
fn read_game(app: &AppHandle, game: &Game, root: &Path, known: &[String], until: Option<Instant>, patience: Duration) -> Option<Option<Fit>> {
    // Only Steam's answer was missing: the folder was read a moment ago.
    let waiting = seen(|games| games.get(&game.id).filter(|seen| seen.current(root, game.size_bytes, crate::model::now()) && seen.answer().is_none())
        .and_then(|seen| seen.fit.clone()));
    let fit = match waiting { Some(fit) => Some(fit), None => examine(root, known, until)? };
    let own = fit.as_ref().is_some_and(|fit| theirs(&root.join(&fit.inside)));
    let guarded = if fit.is_some() && !own { guard(app, game, root, patience) } else { None };
    let now = Seen { root: root.to_path_buf(), size: game.size_bytes, at: crate::model::now(), rule: RULE, fit, guarded, own };
    let answer = now.answer();
    if let (Some(true), Some(fit)) = (guarded, &now.fit) { out_of_a_guarded_one(app, &game.id, root, &fit.inside); }
    seen(|games| games.insert(game.id.clone(), now));
    answer
}

// ---- Games with an anti-cheat: Aster stays out of them, as Aster Vision does.

/// None: Steam did not answer, and nothing was known.
/// Core 4.0.0 (Aster 1.3.6 merge): Core's shared anti-cheat check (eternal/anticheat.rs) answers in place of Aster's question to
/// Steam's store page online (in_game::asked_of_steam): clear is no, no is yes, unsure is None. `_patience` is Aster's wait for
/// Steam, unused here.
fn guard(app: &AppHandle, game: &Game, root: &Path, _patience: Duration) -> Option<bool> {
    if book(app, |book| book.watched.contains(&game.id)) || crate::in_game::has_guard(app, game) { return Some(true); }
    let answer = crate::eternal::anticheat::check_id(app, &game.id);
    (if answer.no() { Some(true) } else if answer.clear() { Some(false) } else { None })
        .or_else(|| seen(|games| games.get(&game.id).filter(|seen| seen.known(root)).and_then(|seen| seen.guarded)).filter(|guarded| !guarded))
}

/// What is known of it, without touching its drive.
fn guard_known(app: &AppHandle, id: &str) -> Option<bool> {
    if book(app, |book| book.watched.contains(id)) { return Some(true); }
    seen(|games| games.get(id).filter(|seen| seen.rule == RULE).and_then(|seen| seen.guarded))
}

/// Before anything is done in the game. None: Steam did not answer.
fn guard_now(app: &AppHandle, id: &str) -> Option<bool> {
    let Some(game) = game(app, id) else { return Some(false) };
    let Some((root, _)) = candidate(&game) else { return Some(false) };
    if book(app, |book| book.watched.contains(id)) { return Some(true); }
    let known = seen(|games| games.get(id).filter(|seen| seen.current(&root, game.size_bytes, crate::model::now())).and_then(|seen| seen.guarded));
    // An update may have brought one since the folder was read.
    if known == Some(false) && crate::in_game::has_guard(app, &game) {
        seen(|games| games.remove(id));
        return Some(true);
    }
    known.or_else(|| guard(app, &game, &root, PATIENCE))
}

/// An anti-cheat was seen at work in the running game.
pub(crate) fn seen_at_work(app: &AppHandle, id: &str) {
    if !book(app, |book| book.watched.insert(id.to_owned())) { return; }
    changed(app);
}

/// Whatever Aster put there goes, also where the list that said so was lost.
fn out_of_a_guarded_one(app: &AppHandle, id: &str, root: &Path, inside: &Path) {
    if place_of(app, id).is_none() {
        if read_record(&root.join(inside)).is_none() { return; }
        let place = Place { root: root.to_path_buf(), inside: inside.to_path_buf() };
        book(app, |book| {
            let choice = book.games.entry(id.to_owned()).or_default();
            if choice.place.is_none() { choice.place = Some(place); choice.automatic = true; }
        });
    }
    // On a thread of its own: whoever asked may be changing a game's files right now.
    let (app, id) = (app.clone(), id.to_owned());
    std::thread::spawn(move || if keep_out(&app, &id) { changed(&app); });
}

/// Takes it out, unless the game is running or being changed: then it goes before its next launch.
fn keep_out(app: &AppHandle, id: &str) -> bool {
    let _one = FILES.lock().unwrap_or_else(|error| error.into_inner());
    let Some(place) = place_of(app, id) else { return true };
    if running(app, id) || crate::library::moving::is_moving(id) || crate::install::updating(id) { return false; }
    take_out(app, id, &place)
}

// ---- An OptiScaler the player put in a game: recognised, never touched.

/// The names it is loaded under.
const LOADED_AS: [&str; 10] = ["OptiScaler.dll", "OptiScaler.asi", "dxgi.dll", "winmm.dll", "version.dll", "dbghelp.dll", "d3d12.dll",
    "wininet.dll", "winhttp.dll", "nvngx.dll"];

fn is_optiscaler(path: &Path) -> bool {
    crate::pick::product_name(&path.to_string_lossy()).is_some_and(|name| name.trim().eq_ignore_ascii_case("OptiScaler"))
}

fn theirs(folder: &Path) -> bool { not_ours(folder, is_optiscaler) }

/// One that is not the file Aster put there, whatever its version.
fn not_ours(folder: &Path, optiscaler: impl Fn(&Path) -> bool) -> bool {
    let record = read_record(folder);
    LOADED_AS.iter().map(|name| (Path::new(name), folder.join(name))).any(|(name, path)| path.is_file() && optiscaler(&path)
        && !record.as_ref().and_then(|record| record.files.iter().find(|file| file.path == name))
            .is_some_and(|file| hash(&path).is_ok_and(|now| Some(now.as_str()) == file.sha256.as_deref())))
}

/// Reads the folders not read yet, one drive beside the other, and says so as the games are found.
fn survey(app: &AppHandle, games: Vec<(Game, PathBuf, Vec<String>)>) {
    if games.is_empty() || READING.swap(true, Ordering::AcqRel) { return; }
    let app = app.clone();
    std::thread::spawn(move || {
        let (asked, count) = (Instant::now(), games.len());
        // What is read is kept along the way: closed in the middle, Aster goes on from there.
        let kept = Mutex::new(Instant::now());
        // Steam did not answer once: the others do not wait for it too.
        let silent = AtomicBool::new(false);
        let mut drives: BTreeMap<_, Vec<_>> = BTreeMap::new();
        for entry in games {
            let drive = entry.1.components().next().map(|part| part.as_os_str().to_ascii_lowercase());
            drives.entry(drive).or_default().push(entry);
        }
        std::thread::scope(|scope| for games in drives.into_values() {
            let (app, kept, silent) = (&app, &kept, &silent);
            scope.spawn(move || for (game, root, known) in games {
                let patience = if silent.load(Ordering::Acquire) { Duration::ZERO } else { STEAM_PATIENCE };
                match read_game(app, &game, &root, &known, None, patience) {
                    Some(Some(_)) => { let _ = app.emit("aster-optiscaler-list", &game.id); }
                    Some(None) => {}
                    None => {
                        if seen(|games| games.get(&game.id).is_some_and(|seen| seen.known(&root) && seen.answer().is_none())) {
                            silent.store(true, Ordering::Release);
                        }
                        UNREAD.lock().unwrap_or_else(|error| error.into_inner()).insert(game.id, Instant::now());
                    }
                }
                let due = { let mut kept = kept.lock().unwrap_or_else(|error| error.into_inner());
                    let due = kept.elapsed() > Duration::from_secs(10); if due { *kept = Instant::now(); } due };
                if due { keep_seen(); }
            });
        });
        keep_seen();
        READING.store(false, Ordering::Release);
        crate::log::info(&format!("optiscaler: {count} game folders read in {} ms", asked.elapsed().as_millis()));
        changed(&app);
        // Steam did not answer: an open page asks again once these games may be asked for again.
        if silent.load(Ordering::Acquire) {
            std::thread::sleep(UNREAD_FOR + Duration::from_secs(1));
            changed(&app);
        }
    });
}

// ---- By itself.
// Andrea, 28 Dec: with the general switch on it goes in every game of the list.

/// Whether what is in a game stays there for its next launch.
fn stays(auto: bool, choice: &Choice) -> bool { choice.place.is_some() && !choice.off && (auto || !choice.automatic) }

impl Place {
    /// Where the program is now: the game may have been moved with everything in it.
    fn folder(&self, app: &AppHandle, id: &str) -> PathBuf {
        if let Some(root) = game(app, id).and_then(|game| game.install_dir).map(PathBuf::from).filter(|root| *root != self.root) {
            let folder = root.join(&self.inside);
            if folder.join(FOLDER).join(RECORD).is_file() {
                // Remembered, or a game removed later on would leave these files in a place nobody knows.
                book(app, |book| if let Some(place) = book.games.get_mut(id).and_then(|choice| choice.place.as_mut()) { place.root = root; });
                return folder;
            }
        }
        self.root.join(&self.inside)
    }
}

// ---- The files in the game's folder.

fn link(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|data| crate::replaced_media::reparse_point(&data))
}

fn read_record(folder: &Path) -> Option<Record> {
    let own = folder.join(FOLDER);
    if link(&own) { return None; }
    let record: Record = serde_json::from_slice(&std::fs::read(own.join(RECORD)).ok()?).ok()?;
    (plain(&record.proxy) && record.files.iter().all(|file| plain(&file.path))).then_some(record)
}

fn write_whole(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let part = with_part(path);
    let mut file = std::fs::File::create(&part)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    std::fs::rename(part, path)
}

fn with_part(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(PART);
    name.into()
}

fn save_record(folder: &Path, record: &Record) -> std::io::Result<()> {
    write_whole(&folder.join(FOLDER).join(RECORD), &serde_json::to_vec(record).map_err(std::io::Error::other)?)
}

/// Sets keys of an ini file and leaves every other line as it is.
fn configure(text: &str, wanted: &[(&str, &str, &str)]) -> String {
    let mut missing: Vec<_> = wanted.to_vec();
    let mut section = String::new();
    let mut lines: Vec<String> = Vec::new();
    for line in text.lines() {
        let line = line.trim_end_matches('\r');
        let bare = line.trim();
        if bare.starts_with('[') && bare.ends_with(']') { section = bare[1..bare.len() - 1].to_owned(); }
        let key = (!bare.starts_with(';')).then(|| bare.split_once('=')).flatten().map(|(key, _)| key.trim());
        match key.and_then(|key| missing.iter().position(|(at, name, _)| at.eq_ignore_ascii_case(&section) && name.eq_ignore_ascii_case(key))) {
            Some(at) => { let (_, name, value) = missing.remove(at); lines.push(format!("{name}={value}")); }
            None => lines.push(line.to_owned()),
        }
    }
    for (at, name, value) in missing {
        let header = format!("[{at}]");
        match lines.iter().position(|line| line.trim().eq_ignore_ascii_case(&header)) {
            Some(row) => lines.insert(row + 1, format!("{name}={value}")),
            None => lines.extend([header, format!("{name}={value}")]),
        }
    }
    lines.join("\r\n") + "\r\n"
}

/// The three keys a choice changes. FSR also means FSR 4 on the cards that have it.
fn upscaler_keys(upscaler: &str) -> [(&'static str, &'static str, &'static str); 3] {
    let (dx11, other) = if upscaler == "xess" { ("xess_12", "xess") } else { ("fsr31", "fsr31") };
    [("Upscalers", "Dx11Upscaler", dx11), ("Upscalers", "Dx12Upscaler", other), ("Upscalers", "VulkanUpscaler", other)]
}

fn settings(text: &str, upscaler: &str) -> String {
    let mut wanted = upscaler_keys(upscaler).to_vec();
    wanted.extend([("Libraries", "OptiDllPath", FOLDER), ("Menu", "DisableSplash", "true"), ("Log", "LogToFile", "false"),
        ("Hotfix", "CheckForUpdate", "false")]);
    configure(text, &wanted)
}

/// The names Windows looks for beside a program. Games drawn with Vulkan never ask for the first one.
fn proxy(folder: &Path, program: &str) -> Option<&'static str> {
    let first = match program.to_ascii_lowercase().as_str() {
        "rdr2.exe" | "bg3.exe" | "nms.exe" | "enshrouded.exe" | "thegreatcircle.exe" => "winmm.dll",
        "forspoken.exe" => "d3d12.dll",
        _ => "dxgi.dll",
    };
    [first, "dxgi.dll", "winmm.dll", "version.dll"].into_iter().find(|name| !folder.join(name).exists())
}

/// Puts OptiScaler beside the program. The library the game loads comes last: until then nothing has changed for it.
fn put(files: &Path, list: &[Packed], folder: &Path, program: &str, upscaler: &str, own_settings: Option<String>) -> Result<(), &'static str> {
    take_away(folder)?;
    if theirs(folder) { return Err(OCCUPIED); }
    let own = folder.join(FOLDER);
    if link(&own) || [SETTINGS, NVAPI_SETTINGS, "OptiScaler.asi", "OptiScaler.log", "Remove_OptiScaler.bat", "Remove OptiScaler.bat"]
        .iter().any(|name| folder.join(name).exists()) { return Err(OCCUPIED); }
    let proxy = PathBuf::from(proxy(folder, program).ok_or(OCCUPIED)?);
    let text = |name: &str| std::fs::read(files.join(name)).map(|bytes| String::from_utf8_lossy(&bytes).into_owned());

    let mut written = vec![(PathBuf::from(SETTINGS), match own_settings {
        Some(kept) => configure(&kept, &upscaler_keys(upscaler)),
        None => settings(&text(SETTINGS).map_err(|_| REFUSED)?, upscaler),
    })];
    if has(list, NVAPI_SETTINGS) {
        let quiet = text(NVAPI_SETTINGS).map_err(|_| REFUSED)?.lines()
            .map(|line| if line.trim_start().starts_with("enable_logs") { "enable_logs=0" } else { line.trim_end_matches('\r') })
            .collect::<Vec<_>>().join("\r\n");
        written.push((PathBuf::from(NVAPI_SETTINGS), quiet + "\r\n"));
    }
    let mut copied: Vec<(&Packed, PathBuf)> = list.iter().filter(|file| {
        let name = file.path.to_string_lossy();
        ![LIBRARY, SETTINGS, NVAPI_SETTINGS].contains(&name.as_ref()) && !name.starts_with("!!") && !name.starts_with("setup_")
    }).map(|file| (file, Path::new(FOLDER).join(&file.path))).collect();
    copied.extend(list.iter().find(|file| file.path == Path::new(LIBRARY)).map(|file| (file, proxy.clone())));
    if copied.iter().any(|(_, path)| folder.join(path).exists()) { return Err(OCCUPIED); }

    let mut record = Record { version: VERSION.into(), upscaler: upscaler.into(), proxy, complete: false, proven: false,
        files: written.iter().map(|(path, _)| Placed { path: path.clone(), sha256: None })
            .chain(copied.iter().map(|(file, path)| Placed { path: path.clone(), sha256: Some(file.sha256.clone()) })).collect() };
    let mut place = || -> std::io::Result<()> {
        std::fs::create_dir_all(&own)?;
        save_record(folder, &record)?;
        for (path, text) in &written { write_whole(&folder.join(path), text.as_bytes())?; }
        for (file, path) in &copied {
            let target = folder.join(path);
            if let Some(parent) = target.parent() { std::fs::create_dir_all(parent)?; }
            let part = with_part(&target);
            std::fs::copy(files.join(&file.path), &part)?;
            if hash(&part)? != file.sha256 { return Err(std::io::ErrorKind::InvalidData.into()); }
            std::fs::File::options().write(true).open(&part)?.sync_all()?;
            std::fs::rename(&part, &target)?;
        }
        record.complete = true;
        save_record(folder, &record)
    };
    place().map_err(|error| {
        crate::log::warn(&format!("optiscaler: not put in place ({:?} {:?}), undone={}", error.kind(), error.raw_os_error(),
            take_away(folder).is_ok()));
        if error.kind() != std::io::ErrorKind::InvalidData { return REFUSED; }
        // Aster's own copy is damaged: without its list it is downloaded again the next time.
        if let Some(release) = files.parent() { let _ = std::fs::remove_file(release.join("index.json")); }
        DOWNLOAD
    })
}

/// Removes what Aster put there, the game's library first: from then on the game is as it was. A file that is no
/// longer the one Aster put belongs to the game or to another mod, and stays.
fn take_away(folder: &Path) -> Result<(), &'static str> { take_away_from(folder, is_optiscaler) }

fn take_away_from(folder: &Path, optiscaler: impl Fn(&Path) -> bool) -> Result<(), &'static str> {
    let own = folder.join(FOLDER);
    let forget = || if !link(&own) {
        let _ = std::fs::remove_file(with_part(&own.join(RECORD)));
        let _ = std::fs::remove_dir(&own);
    };
    if !own.join(RECORD).exists() { forget(); return Ok(()); }
    let mut record = read_record(folder).ok_or(REFUSED)?;
    // On its way out from here on: a removal cut in the middle is finished later, never taken for files gone missing.
    // Without room for this one line the removal goes ahead all the same.
    if record.complete {
        record.complete = false;
        let _ = save_record(folder, &record);
    }
    // The player put an OptiScaler of their own over Aster's, or beside it: the settings and the log are theirs too.
    let theirs = not_ours(folder, optiscaler);
    let replaced = record.files.iter().find(|file| file.path == record.proxy).and_then(|file| Some((file, file.sha256.as_deref()?)))
        .is_some_and(|(file, known)| hash(&folder.join(&file.path)).is_ok_and(|now| now != known));
    let settings = std::fs::read(folder.join(SETTINGS));
    let still_used = settings.as_ref().is_ok_and(|bytes| String::from_utf8_lossy(bytes).lines().any(|line| line.split_once('=')
        .is_some_and(|(key, value)| key.trim().eq_ignore_ascii_case("OptiDllPath") && value.trim() == FOLDER)));
    // Settings without Aster's own line are not the ones Aster wrote.
    let own_copy = theirs || !still_used && (replaced || settings.is_ok());
    let remove = |file: &Placed| -> std::io::Result<()> {
        if own_copy && file.sha256.is_none() { return Ok(()); }
        let path = folder.join(&file.path);
        let part = with_part(&path);
        if part.exists() { std::fs::remove_file(part)?; }
        if let Some(known) = &file.sha256 {
            // A store's update that brings a file of the same name keeps this one beside it (store_managed_updates.rs).
            let mut aside = path.as_os_str().to_owned();
            aside.push(".before-update");
            let aside = PathBuf::from(aside);
            if hash(&aside).is_ok_and(|now| now == *known) { std::fs::remove_file(aside)?; }
        }
        if !path.exists() { return Ok(()); }
        // One that can't be read could be anybody's: it is tried again later.
        if let Some(known) = &file.sha256 {
            if hash(&path)? != *known {
                crate::log::info("optiscaler: a file changed by someone else was left in the game's folder");
                return Ok(());
            }
        }
        std::fs::remove_file(path)
    };
    for file in record.files.iter().filter(|file| file.path == record.proxy) { remove(file).map_err(|_| IN_USE)?; }
    if theirs && still_used {
        // Theirs works with the libraries Aster had put beside it: they stay, and only the list goes.
        crate::log::info("optiscaler: the player's own one is there, its settings and libraries stay");
        return std::fs::remove_file(own.join(RECORD)).map_err(|_| REFUSED);
    }
    let mut kept = record.files.iter().filter(|file| file.path != record.proxy).filter(|file| remove(file).is_err()).count();
    // Turned on in OptiScaler's menu, its log is written beside the program too: put() found none there.
    for path in WRITTEN.iter().map(|name| own.join(name)).chain((!own_copy).then(|| folder.join("OptiScaler.log"))) {
        if path.exists() && std::fs::remove_file(path).is_err() { kept += 1; }
    }
    // The list stays as long as something of it does, to be tried again.
    if kept > 0 { return Err(REFUSED); }
    std::fs::remove_file(own.join(RECORD)).map_err(|_| REFUSED)?;
    let mut folders: Vec<&Path> = record.files.iter().flat_map(|file| file.path.ancestors().skip(1))
        .filter(|path| path.starts_with(FOLDER)).collect();
    folders.sort_by_key(|path| std::cmp::Reverse(path.components().count()));
    folders.dedup();
    // Only empty ones go: something the player added there is not Aster's.
    for path in folders { let _ = std::fs::remove_dir(folder.join(path)); }
    forget();
    Ok(())
}

#[derive(Debug, PartialEq)]
enum Condition { Good, Missing, Replaced }

fn condition(folder: &Path, record: &Record) -> Condition {
    let library = folder.join(&record.proxy);
    let known = record.files.iter().find(|file| file.path == record.proxy).and_then(|file| file.sha256.as_deref());
    match hash(&library) {
        Ok(now) if Some(now.as_str()) == known => {}
        Ok(_) => return Condition::Replaced,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Condition::Missing,
        // Held by something for a moment: nothing is said of it now.
        Err(_) => return Condition::Good,
    }
    if record.files.iter().all(|file| folder.join(&file.path).is_file()) { Condition::Good } else { Condition::Missing }
}

// ---- What the page asks, and what happens around a launch.

fn running(app: &AppHandle, id: &str) -> bool {
    app.state::<AppState>().running.lock().unwrap_or_else(|error| error.into_inner()).iter().any(|game| game.id == id)
}

/// None: the option is not shown for this game. Empty: off.
#[tauri::command]
pub async fn optiscaler_status(app: AppHandle, id: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (auto, choice) = book(&app, |book| (book.auto, book.games.get(&id).cloned()));
        let there = || {
            let place = choice.as_ref().filter(|choice| stays(auto, choice))?.place.as_ref()?;
            let folder = place.folder(&app, &id);
            read_record(&folder).filter(|record| record.complete && !theirs(&folder)).map(|record| record.upscaler)
        };
        match guard_known(&app, &id) {
            Some(true) => return None,
            Some(false) => if let Some(upscaler) = there() { return Some(upscaler); },
            None => {}
        }
        let Suitable { place, .. } = suitable(&app, &id)?;
        if let Some(upscaler) = there() { return Some(upscaler); }
        if choice.is_some() { return Some(String::new()); }
        // The list was lost (a damaged file, Aster's data removed): the game's folder still says it.
        if let Some(record) = read_record(&place.root.join(&place.inside)).filter(|record| record.complete) {
            book(&app, |book| book.games.insert(id.clone(), Choice { place: Some(place), ..Default::default() }));
            return Some(record.upscaler);
        }
        // Not there yet: it will be when the game starts.
        Some(if auto { BY_ITSELF.into() } else { String::new() })
    }).await.ok().flatten()
}

/// The player's own choice for a game.
#[tauri::command]
pub async fn optiscaler_set(app: AppHandle, id: String, upscaler: String) -> Result<String, String> {
    let done = choose(app.clone(), id, upscaler).await;
    changed(&app);
    done
}

async fn choose(app: AppHandle, id: String, upscaler: String) -> Result<String, String> {
    if !["", "fsr", "xess"].contains(&upscaler.as_str()) { return Err(UNSUITABLE.into()); }
    if running(&app, &id) { return Err(IN_USE.into()); }
    // Core: never in a game the shared anti-cheat check says no to (Core's own OptiScaler block).
    if !upscaler.is_empty() {
        let (at, game) = (app.clone(), id.clone());
        let answer = tauri::async_runtime::spawn_blocking(move || crate::eternal::anticheat::check_id(&at, &game)).await.map_err(|error| error.to_string())?;
        if answer.no() { return Err(format!("This game uses {}, so OptiScaler stays off", answer.product.unwrap_or(answer.reason))); }
    }
    // Aster 1.3.6: and never where Aster's own look finds one (its folder, or seen at work); unknown counts as no.
    if !upscaler.is_empty() {
        let (app, id) = (app.clone(), id.clone());
        if tauri::async_runtime::spawn_blocking(move || guard_now(&app, &id).unwrap_or(true)).await.unwrap_or(true) { return Err(UNSUITABLE.into()); }
    }
    let files = if upscaler.is_empty() { None } else { Some(ready().await?) };
    tauri::async_runtime::spawn_blocking(move || {
        let _one = FILES.lock().unwrap_or_else(|error| error.into_inner());
        // The download may have taken a while.
        if running(&app, &id) { return Err(IN_USE); }
        if crate::library::moving::is_moving(&id) || crate::install::updating(&id) { return Err(crate::install::TRANSFER_BUSY); }
        let before = choice(&app, &id);
        let known = before.as_ref().and_then(|choice| choice.place.clone());
        let Some((files, list)) = files else {
            // Written before the first file goes: cut in the middle, it is finished later and never put back.
            book(&app, |book| book.games.entry(id.clone()).or_default().off = true);
            if let Some(place) = known {
                let folder = place.folder(&app, &id);
                // Its drive is not there now: kept as off, and its files go before the next launch.
                if !folder.is_dir() { return Ok(upscaler); }
                take_away(&folder)?;
            }
            book(&app, |book| book.gone(&id));
            crate::log::info(&format!("optiscaler: off for {id}"));
            return Ok(upscaler);
        };
        // Already there: only the choice changes, not what the player set in OptiScaler's own menu.
        if let Some(folder) = known.as_ref().map(|place| place.folder(&app, &id)) {
            if let Some(mut record) = read_record(&folder).filter(|record| record.complete && condition(&folder, record) == Condition::Good && !theirs(&folder)) {
                let path = folder.join(SETTINGS);
                let text = std::fs::read(&path).map_err(|_| REFUSED)?;
                write_whole(&path, configure(&String::from_utf8_lossy(&text), &upscaler_keys(&upscaler)).as_bytes()).map_err(|_| REFUSED)?;
                // Good with the one says nothing about the other.
                record.proven &= record.upscaler == upscaler;
                record.upscaler = upscaler.clone();
                save_record(&folder, &record).map_err(|_| REFUSED)?;
                book(&app, |book| if let Some(choice) = book.games.get_mut(&id) { choice.automatic = false; choice.off = false; });
                return Ok(upscaler);
            }
            take_away(&folder)?;
        }
        let Suitable { place, fit } = suitable(&app, &id).ok_or(UNSUITABLE)?;
        let folder = place.root.join(&place.inside);
        // Known before the first file is there: an interruption is found again at the next start.
        book(&app, |book| book.games.insert(id.clone(), Choice { place: Some(place), ..Default::default() }));
        if let Err(error) = put(&files, &list, &folder, &fit.program, &upscaler, None) {
            // A game it was kept out of stays so.
            let off = before.is_some_and(|choice| choice.off);
            book(&app, |book| {
                if let Some(choice) = book.games.get_mut(&id) { choice.off = off; }
                if !folder.join(FOLDER).join(RECORD).exists() { book.gone(&id); }
            });
            return Err(error);
        }
        crate::log::info(&format!("optiscaler: {VERSION} on for {id}, {upscaler}"));
        Ok(upscaler)
    }).await.map_err(|_| REFUSED.to_owned())?.map_err(str::to_owned)
}

/// One game of the list. on: it will be used at the next launch.
#[derive(Serialize)]
struct Row {
    id: String,
    name: String,
    on: bool,
}

/// reading: more games may still come. downloading: the general switch was turned on and waits for the release.
#[derive(Serialize)]
pub struct Overview { auto: bool, reading: bool, downloading: bool, games: Vec<Row> }

pub(crate) fn installed(app: &AppHandle) -> Vec<Game> {
    let state = app.state::<AppState>();
    let cache = state.cache.lock().unwrap_or_else(|error| error.into_inner());
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    cache.library.iter().filter(|game| game.installed && !game.is_app() && game.install_dir.is_some()).map(|game| {
        let mut game = game.clone();
        if let Some(name) = user.meta.get(&game.id).and_then(|meta| meta.displayed_title()) { game.name = name.to_owned(); }
        game
    }).collect()
}

/// quiet: only what is already known, without waking a drive.
fn overview(app: &AppHandle, quiet: bool) -> Overview {
    let Book { auto, games: choices, watched, .. } = book(app, |book| book.clone());
    let (mut games, mut unknown) = (Vec::new(), Vec::new());
    for game in installed(app) {
        let Some((root, known)) = candidate(&game) else { continue };
        let choice = choices.get(&game.id);
        let there = choice.is_some_and(|choice| stays(auto, choice));
        // What was read before still counts while the folder is read again: the list never starts from nothing.
        let (answer, likely) = seen(|games| games.get(&game.id).filter(|seen| seen.root == root)
            .map_or((None, false), |seen| (seen.answer().filter(|_| seen.known(&root)), seen.fit.is_some())));
        if answer.flatten().is_some() && !watched.contains(&game.id) {
            games.push(Row { on: there || auto && choice.is_none(), id: game.id.clone(), name: game.name.clone() });
        }
        if verdict(&game, &root).is_none() && !unread(&game.id) { unknown.push((likely, (game, root, known))); }
    }
    // The ones that had something to do for it come first: the number is right at once.
    unknown.sort_by_key(|(likely, _)| !likely);
    let unknown = unknown.into_iter().map(|(_, game)| game).collect();
    games.sort_by_cached_key(|game| crate::library::title_sort_key(&game.name));
    if !quiet { survey(app, unknown); }
    Overview { auto, reading: READING.load(Ordering::Acquire), downloading: WAITING.load(Ordering::Acquire), games }
}

async fn overview_now(app: AppHandle, quiet: bool) -> Result<Overview, String> {
    tauri::async_runtime::spawn_blocking(move || overview(&app, quiet)).await.map_err(|error| error.to_string())
}

/// The installed games that can use OptiScaler. Answers at once with the ones already known: while the others are read,
/// «aster-optiscaler-list» says when to ask again.
#[tauri::command]
pub async fn optiscaler_overview(app: AppHandle) -> Result<Overview, String> { overview_now(app, false).await }

/// The general switch. On only once the release is on this PC: nothing is ever downloaded while a game starts.
#[tauri::command]
pub async fn optiscaler_auto(app: AppHandle, on: bool) -> Result<Overview, String> {
    // Core: no switch for every game; turning it off still works and takes out what it put in by itself.
    if on { return Err("Core turns OptiScaler on one game at a time, on the game's own page.".into()); }
    static TURN: AtomicU64 = AtomicU64::new(0);
    let turn = TURN.fetch_add(1, Ordering::AcqRel) + 1;
    if on {
        // Without the list the games the player keeps it out of are not known.
        if !book_read(&app) { return Err(NOT_KEPT.into()); }
        WAITING.store(true, Ordering::Release);
        let done = ready().await;
        if TURN.load(Ordering::Acquire) == turn { WAITING.store(false, Ordering::Release); }
        if let Err(error) = done {
            changed(&app);
            return Err(error.into());
        }
    } else {
        WAITING.store(false, Ordering::Release);
    }
    // Turned off again while it was downloading.
    if TURN.load(Ordering::Acquire) == turn {
        book(&app, |book| book.auto = on);
        crate::log::info(&format!("optiscaler: by itself={on}"));
        if !on { sweep(&app); }
    }
    changed(&app);
    // Turning it off reads no folder.
    overview_now(app, !on).await
}

/// The switch of one game in the list: the same choice its Properties show.
#[tauri::command]
pub async fn optiscaler_allow(app: AppHandle, id: String, on: bool) -> Result<Overview, String> {
    // Switched on here it is the player's own choice, in place at once: it stays with the general switch off.
    let wanted = if on { BY_ITSELF } else { "" };
    let done = choose(app.clone(), id, wanted.to_owned()).await;
    changed(&app);
    done?;
    overview_now(app, false).await
}

/// Takes OptiScaler out and forgets where it was. A drive that is not there now is tried again another time.
fn take_out(app: &AppHandle, id: &str, place: &Place) -> bool {
    let folder = place.folder(app, id);
    let done = folder.is_dir() && take_away(&folder).is_ok();
    crate::log::info(&format!("optiscaler: no longer wanted in {id}, taken out={done}"));
    if done { book(app, |book| book.gone(id)); }
    done
}

/// The general switch was turned off: what Aster put in the games goes, except from one that is running or being
/// moved, where it goes before the next launch.
fn sweep(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let games = book(&app, |book| book.games.clone());
        for (id, choice) in games.into_iter().filter(|(_, choice)| choice.automatic) {
            let Some(place) = choice.place else { continue };
            let _one = FILES.lock().unwrap_or_else(|error| error.into_inner());
            // Turned on again, or chosen by hand, in the meantime.
            if book(&app, |book| book.auto || !book.games.get(&id).is_some_and(|choice| choice.automatic)) { continue; }
            if running(&app, &id) || crate::library::moving::is_moving(&id) || crate::install::updating(&id) { continue; }
            take_out(&app, &id, &place);
        }
        changed(&app);
    });
}

/// Just before the first launch of a game with the general switch on. Whatever is not ready is left for the next one,
/// and a failure leaves the game as it was: the player never waits for a download, and the game always starts.
fn put_by_itself(app: &AppHandle, id: &str) {
    let Some(game) = game(app, id) else { return };
    let Some((root, known)) = candidate(&game) else { return };
    if verdict(&game, &root) == Some(None) { return; }
    let left = |why: &str| crate::log::info(&format!("optiscaler: not put in {id} this time, {why}"));
    let Some((files, list)) = unpacked() else { return left("it is not on this PC yet") };
    if crate::library::moving::is_moving(id) || crate::install::updating(id) { return left("its files are changing"); }
    let _one = match FILES.try_lock() {
        Ok(one) => one,
        Err(TryLockError::Poisoned(error)) => error.into_inner(),
        Err(TryLockError::WouldBlock) => return left("another game is being changed"),
    };
    let asked = Instant::now();
    // Read to the end not long ago, and its program is still there.
    let recent = verdict(&game, &root).flatten().filter(|fit| root.join(&fit.inside).join(&fit.program).is_file());
    let read_before = recent.is_some();
    let fit = if read_before { recent } else {
        let Some(fit) = read_game(app, &game, &root, &known, Some(asked + PATIENCE), PATIENCE) else {
            // Read to the end while the game runs, for its next launch.
            survey(app, vec![(game, root, known)]);
            return left("its folder takes too long to read, or Steam did not answer");
        };
        keep_seen();
        fit
    };
    let Some(fit) = fit else { return };
    let folder = root.join(&fit.inside);
    // An update, or the player, may have been there since the folder was read.
    if read_before && crate::in_game::has_guard(app, &game) || theirs(&folder) {
        seen(|games| games.remove(id));
        survey(app, vec![(game, root, known)]);
        return;
    }
    // The list was lost, or the same folder belongs to two entries of the library: what is there stays as it is.
    let there = read_record(&folder).is_some_and(|record| record.complete);
    let place = Choice { place: Some(Place { root, inside: fit.inside }), automatic: !there, off: false };
    // Known before the first file is there. Turned off or chosen by hand a moment ago: that wins.
    let agreed = book(app, |book| {
        if !book.auto || book.games.contains_key(id) { return false; }
        book.games.insert(id.to_owned(), place);
        true
    });
    if !agreed || there { return; }
    match put(&files, &list, &folder, &fit.program, BY_ITSELF, None) {
        Ok(()) => crate::log::info(&format!("optiscaler: {VERSION} put in {id} by itself, {BY_ITSELF}, {} ms", asked.elapsed().as_millis())),
        Err(why) => {
            book(app, |book| {
                // Another mod is there: the list says off, and it is not tried again at every launch.
                if why == OCCUPIED { if let Some(choice) = book.games.get_mut(id) { choice.off = true; } }
                if !folder.join(FOLDER).join(RECORD).exists() { book.gone(id); }
            });
            left(why);
        }
    }
}

#[derive(Clone, Serialize)]
struct Removed { id: String, name: String, reason: &'static str }

/// Takes OptiScaler out of a game by itself and says so.
fn give_up(app: &AppHandle, id: &str, folder: &Path, reason: &'static str) -> bool {
    // Out for good, and known before the first file goes.
    book(app, |book| if let Some(choice) = book.games.get_mut(id) { choice.off = true; });
    let done = take_away(folder).is_ok();
    crate::log::info(&format!("optiscaler: taken out of {id}, reason={reason} done={done}"));
    if !done { return false; }
    book(app, |book| book.gone(id));
    changed(app);
    let name = game(app, id).map(|game| game.name).unwrap_or_default();
    let _ = app.emit("aster-optiscaler", Removed { id: id.into(), name, reason });
    true
}

/// The game's folder is there and the list is not: nothing of Aster's is in it any more.
fn forgotten(app: &AppHandle, id: &str, folder: &Path) {
    if folder.is_dir() && !folder.join(FOLDER).join(RECORD).exists() && take_away(folder).is_ok() { book(app, |book| book.gone(id)); }
}

/// Just before a game starts.
pub(crate) fn before_launch(app: &AppHandle, id: &str) {
    // Core: never by itself (no switch for every game).
    let (auto, choice) = book(app, |book| (book.auto && crate::eternal::aster_guards::OPTISCALER_EVERY_GAME, book.games.get(id).cloned()));
    if choice.is_none() && !auto { return; }
    LAUNCHER.lock().unwrap_or_else(|error| error.into_inner()).take_if(|left| left.as_str() == id);
    // The same game launched again while it is running.
    if app.state::<AppState>().running.lock().unwrap_or_else(|error| error.into_inner()).iter().any(|game| game.id == id && game.detected) { return; }
    if let Some(place) = choice.as_ref().and_then(|choice| choice.place.as_ref()) {
        // One chosen by hand was judged when it was chosen: no answer now does not take it away.
        let guarded = guard_now(app, id).unwrap_or_else(|| choice.as_ref().is_some_and(|choice| choice.automatic));
        let _one = FILES.lock().unwrap_or_else(|error| error.into_inner());
        // Turned off while the game was running, a removal that could not be finished, or an anti-cheat.
        if guarded || choice.as_ref().is_some_and(|choice| !stays(auto, choice)) { take_out(app, id, place); } else { check(app, id, place); }
        if guarded { return; }
    }
    if auto && book(app, |book| !book.games.contains_key(id)) { put_by_itself(app, id); }
}

/// What is in the game must still be what Aster put there.
fn check(app: &AppHandle, id: &str, place: &Place) {
    let folder = place.folder(app, id);
    let Some(record) = read_record(&folder) else {
        forgotten(app, id, &folder);
        return;
    };
    if !record.complete {
        if take_away(&folder).is_ok() { book(app, |book| book.gone(id)); }
        return;
    }
    // The player's own is there now, over Aster's or beside it: Aster's goes, and nothing is said of it.
    if theirs(&folder) {
        take_out(app, id, place);
        seen(|games| games.remove(id));
        return;
    }
    match condition(&folder, &record) {
        Condition::Good => {}
        Condition::Replaced => { give_up(app, id, &folder, "changed"); }
        // An update or a check of the game's files took some away: they are put back.
        Condition::Missing => {
            let own_settings = std::fs::read(folder.join(SETTINGS)).ok().map(|bytes| String::from_utf8_lossy(&bytes).into_owned());
            let name = suitable(app, id).map(|found| found.fit.program);
            let again = unpacked().zip(name).is_some_and(|((files, list), name)|
                put(&files, &list, &folder, &name, &record.upscaler, own_settings).is_ok());
            if again { crate::log::info(&format!("optiscaler: missing files put back for {id}")); }
            // Aster's own copy is missing, which is no fault of the game: it comes back once there is one.
            else if unpacked().is_none() && choice(app, id).is_some_and(|choice| choice.automatic) { take_out(app, id, place); }
            else if unpacked().is_none() { crate::log::warn(&format!("optiscaler: Aster's own copy is missing, {id} is left as it is this time")); }
            else { give_up(app, id, &folder, "changed"); }
        }
    }
}

/// The game whose launcher was the last thing on screen: nothing is known of how the game itself starts.
static LAUNCHER: Mutex<Option<String>> = Mutex::new(None);

/// The player left the game's launcher, or it is still open and the launch is no longer waited for.
pub(crate) fn only_the_launcher(id: &str) {
    *LAUNCHER.lock().unwrap_or_else(|error| error.into_inner()) = Some(id.to_owned());
}

/// Whether a session this short was a failed start. Many games and launchers end with a small code of their own
/// when the player leaves them, and of a game started outside Aster the code is not known at all: only a crash
/// says it for certain, or a launch from Aster that ended before any window of the game was seen.
fn failed(from_aster: bool, seen: bool, code: Option<u32>) -> bool {
    // An error status of Windows, or a breakpoint; not Ctrl+C or a closed console, and not -1.
    let crash = code.is_some_and(|code| code == 0x8000_0003 || (0xC000_0000..0xF000_0000).contains(&code) && code != 0xC000_013A);
    crash || from_aster && !seen && code != Some(0)
}

/// Whether OptiScaler may be the reason a session ended. Where Aster put it by itself, a crash in the first minutes
/// counts too: nobody asked for it there. A normal close never does: many games answer 1 to one (Andrea's log has
/// thirty of them), so only an error status of Windows is a crash.
fn suspect(automatic: bool, seconds: u64, closed_by_aster: bool, from_aster: bool, seen: bool, code: Option<u32>) -> bool {
    !closed_by_aster && (seconds < TOO_SOON && failed(from_aster, seen, code)
        || automatic && seconds < LONG_ENOUGH && failed(false, true, code))
}

/// `seen`: the game's window was on screen. `code`: how the program ended, when Windows told it.
pub(crate) fn after_session(app: &AppHandle, id: &str, seconds: u64, closed_by_aster: bool, from_aster: bool, seen: bool, code: Option<u32>) {
    if guard_known(app, id) == Some(true) {
        if place_of(app, id).is_none() { return; }
        let (app, id) = (app.clone(), id.to_owned());
        // The program may need a moment to be gone.
        std::thread::spawn(move || for _ in 0..5 {
            std::thread::sleep(Duration::from_secs(2));
            if keep_out(&app, &id) { changed(&app); return; }
        });
        return;
    }
    if seconds >= LONG_ENOUGH {
        if place_of(app, id).is_none() { return; }
        // Not on the caller's thread, which follows every running game: another game's files may be going in place.
        let (app, id) = (app.clone(), id.to_owned());
        std::thread::spawn(move || {
            let _one = FILES.lock().unwrap_or_else(|error| error.into_inner());
            let Some(place) = place_of(&app, &id) else { return };
            let folder = place.folder(&app, &id);
            if let Some(mut record) = read_record(&folder).filter(|record| !record.proven) {
                record.proven = true;
                let _ = save_record(&folder, &record);
            }
        });
    } else if !crate::system::woke_lately() && choice(app, id).is_some_and(|choice| suspect(choice.automatic, seconds, closed_by_aster, from_aster, seen, code)) {
        not_started(app, id);
    }
}

/// The game did not start, or ended at once, the first time with OptiScaler: it goes, so the next start is a clean one.
pub(crate) fn not_started(app: &AppHandle, id: &str) {
    // A launch cut by a sleep of the PC says nothing about it.
    if crate::system::woke_lately() { return; }
    let Some(Choice { place: Some(place), automatic, off: false }) = choice(app, id) else { return };
    let folder = place.folder(app, id);
    let Some(before) = read_record(&folder).filter(|record| automatic || !record.proven) else { return };
    let (app, id) = (app.clone(), id.to_owned());
    std::thread::spawn(move || {
        // The launch was no longer waited for, and the game is there all the same.
        if running(&app, &id) { return; }
        if before.proven {
            // The game worked with it: once may be its own fault. If it happens again before a good session, it goes.
            let _one = FILES.lock().unwrap_or_else(|error| error.into_inner());
            if let Some(mut record) = read_record(&folder).filter(|record| record.complete) {
                record.proven = false;
                let _ = save_record(&folder, &record);
                crate::log::info(&format!("optiscaler: {id} crashed with it, on trial again"));
            }
            return;
        }
        // The program may need a moment to be gone.
        for _ in 0..5 {
            std::thread::sleep(Duration::from_secs(2));
            if running(&app, &id) || LAUNCHER.lock().unwrap_or_else(|error| error.into_inner()).as_ref() == Some(&id) { return; }
            let _one = FILES.lock().unwrap_or_else(|error| error.into_inner());
            // Removed, or changed by the player, while this waited.
            if theirs(&folder) || read_record(&folder).is_none_or(|record| record.upscaler != before.upscaler) { return; }
            if give_up(&app, &id, &folder, "closed") { return; }
        }
    });
}

/// Before a game is uninstalled: its store removes only the files it knows.
pub(crate) fn leave(app: &AppHandle, id: &str) {
    let Some(place) = place_of(app, id) else { return };
    let _one = FILES.lock().unwrap_or_else(|error| error.into_inner());
    let done = take_away(&place.folder(app, id)).is_ok();
    crate::log::info(&format!("optiscaler: {id} is being uninstalled, taken out={done}"));
    if done { book(app, |book| book.gone(id)); }
}

/// Aster is being uninstalled (Traces in Setup.cs): OptiScaler leaves every game, those the player chose too.
/// `data` and `cache` are Aster's folders. What could not be removed is given back, to be named to the player.
pub(crate) fn leave_all(data: &Path, cache: &Path) -> Vec<PathBuf> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Entry { id: String, #[serde(default)] install_dir: Option<PathBuf> }
    #[derive(Deserialize)]
    struct Library { library: Vec<Entry> }
    let list = data.join("optiscaler.json");
    let (mut book, safe): (Book, bool) = crate::store::read_json(&list, Duration::from_secs(2));
    let (seen, _): (BTreeMap<String, Seen>, bool) = crate::store::read_json(&cache.join("optiscaler-games.json"), Duration::ZERO);
    let library: Option<Library> = std::fs::read(data.join("cache.json")).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
    let now: BTreeMap<String, PathBuf> = library.into_iter().flat_map(|library| library.library)
        .filter_map(|game| Some((game.id, game.install_dir?))).collect();
    // Then the folders Aster only looked at: a list that was lost left its files in one of them.
    let known: Vec<_> = book.games.iter().filter_map(|(id, choice)| Some((id.clone(), choice.place.clone()?, true)))
        .chain(seen.into_iter().filter_map(|(id, seen)| Some((id, Place { root: seen.root, inside: seen.fit?.inside }, false)))).collect();
    let mut left = Vec::new();
    // One that does not answer takes seconds to say so: each is asked once.
    let mut drives = BTreeMap::new();
    let mut connected = |folder: &Path| folder.ancestors().last().is_some_and(|drive| *drives.entry(drive.to_path_buf()).or_insert_with(|| drive.is_dir()));
    for (id, place, listed) in known {
        if !place.inside.components().all(|part| matches!(part, Component::Normal(_))) { continue; }
        let mut done = true;
        // Where the game is now comes first: found there, the drive it was moved from does not matter.
        for root in now.get(&id).filter(|root| **root != place.root).into_iter().chain([&place.root]) {
            let folder = root.join(&place.inside);
            if !connected(&folder) {
                if listed { done = false; left.push(folder.join(FOLDER)); }
                continue;
            }
            if !folder.is_dir() { continue; }
            let found = folder.join(FOLDER).join(RECORD).exists();
            // The game may have been closed a moment ago.
            let out = (0..3).any(|attempt| {
                if attempt > 0 { std::thread::sleep(Duration::from_secs(1)); }
                take_away(&folder).is_ok()
            });
            if !out {
                done = false;
                left.push(folder.join(FOLDER));
                left.extend(read_record(&folder).into_iter().flat_map(|record| record.files)
                    .filter(|file| !file.path.starts_with(FOLDER)).map(|file| folder.join(file.path)).filter(|path| path.exists()));
            } else if found {
                // A game uninstalled elsewhere left only these.
                empty_folders(&folder, root);
            }
            if found { break; }
        }
        if listed && done { book.gone(&id); }
    }
    if safe && list.is_file() { crate::store::write_json(&list, &book); }
    left.sort();
    left.dedup();
    left
}

/// Removes the folders with nothing in them, from this one up to the game's. A link goes away also when the game is
/// behind it, so it is where this stops.
fn empty_folders(folder: &Path, root: &Path) {
    for path in folder.ancestors().take_while(|path| path.starts_with(root)) {
        if link(path) || std::fs::remove_dir(path).is_err() { break; }
    }
}

/// At Aster's start: a change that was interrupted is undone, and what is left of a game uninstalled elsewhere goes.
pub(crate) fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
      // Core 4.0.0: Aster's start over with automatic choices stays off (aster_guards::OPTISCALER_START_OVER): choices made by hand
      // stay hand-made, and nothing chosen by hand is taken out.
      let (by_hand, kept) = book(&app, |book| (if crate::eternal::aster_guards::OPTISCALER_START_OVER { book.start_over() } else { Vec::new() }, book.clone()));
      if !by_hand.is_empty() { crate::log::info(&format!("optiscaler: {} games chosen by hand start over", by_hand.len())); }
      // Chosen again by hand in the meantime: that one stays.
      for id in &by_hand { if choice(&app, id).is_some_and(|choice| choice.automatic) { keep_out(&app, id); } }
      for (id, choice) in kept.games {
        if by_hand.contains(&id) { continue; }
        let stays = stays(kept.auto, &choice) && guard_known(&app, &id) != Some(true);
        let Some(place) = choice.place else { continue };
        // Looked at when it is launched: the drives of all these games are not woken at every start.
        if choice.automatic && stays && game(&app, &id).is_some_and(|game| game.installed) { continue; }
        let _one = FILES.lock().unwrap_or_else(|error| error.into_inner());
        if running(&app, &id) { continue; }
        if !stays { take_out(&app, &id, &place); continue; }
        let folder = place.folder(&app, &id);
        let Some(record) = read_record(&folder) else { forgotten(&app, &id, &folder); continue };
        let empty = !std::fs::read_dir(&folder).is_ok_and(|entries| entries.flatten()
            .any(|entry| entry.path().extension().is_some_and(|kind| kind.eq_ignore_ascii_case("exe"))));
        if record.complete && !empty { continue; }
        let done = take_away(&folder).is_ok();
        crate::log::info(&format!("optiscaler: {id} left {}, taken out={done}", if empty { "without its game" } else { "half done" }));
        if !done { continue; }
        book(&app, |book| book.gone(&id));
        if empty { empty_folders(&folder, &place.root); }
      }
      // A new Aster can come with a newer release, and a damaged copy is thrown away: neither waits for a launch.
      if kept.auto && unpacked().is_none() { let _ = tauri::async_runtime::block_on(ready()); }
      // What is not known yet of the games is read once Aster is up, not when the player opens the page.
      std::thread::sleep(Duration::from_secs(30));
      if book(&app, |book| book.auto || book.games.values().any(|choice| choice.place.is_some())) { overview(&app, false); }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Scene { root: PathBuf, files: PathBuf, game: PathBuf, list: Vec<Packed> }
    impl Drop for Scene { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.root); } }

    fn scene(name: &str) -> Scene {
        let root = std::env::temp_dir().join(format!("aster-optiscaler-{name}-{}-{}", std::process::id(), crate::model::now()));
        let (files, game) = (root.join("files"), root.join("game"));
        std::fs::create_dir_all(files.join("D3D12_Optiscaler")).unwrap();
        std::fs::create_dir_all(&game).unwrap();
        for (path, text) in [(LIBRARY, "library"), (SETTINGS, "[Upscalers]\r\n; comment\r\nDx12Upscaler=auto\r\n[Log]\r\nLogToFile=auto\r\n"),
            (NVAPI_SETTINGS, "[fakenvapi]\r\nenable_logs=1\r\n"), ("libxess.dll", "xess"), ("D3D12_Optiscaler/D3D12Core.dll", "core"),
            ("setup_windows.bat", "no"), ("!! EXTRACT ALL !!", "")] {
            std::fs::write(files.join(path), text).unwrap();
        }
        std::fs::write(game.join("Game.exe"), "game").unwrap();
        std::fs::write(game.join("libxess.dll"), "the game's own").unwrap();
        let list = listed(&files).unwrap();
        Scene { root, files, game, list }
    }

    fn names(folder: &Path) -> Vec<String> {
        listed(folder).unwrap().into_iter().map(|file| file.path.to_string_lossy().replace('\\', "/")).collect()
    }

    #[test]
    fn a_game_is_exactly_as_it_was_once_optiscaler_is_off() {
        let scene = scene("round");
        let before = listed(&scene.game).unwrap();
        put(&scene.files, &scene.list, &scene.game, "Game.exe", "fsr", None).unwrap();
        assert_eq!(names(&scene.game), ["Game.exe", "OptiScaler.ini", "aster-optiscaler/D3D12_Optiscaler/D3D12Core.dll",
            "aster-optiscaler/aster.json", "aster-optiscaler/libxess.dll", "dxgi.dll", "fakenvapi.ini", "libxess.dll"]);
        assert_eq!(std::fs::read(scene.game.join("libxess.dll")).unwrap(), b"the game's own");
        let text = std::fs::read_to_string(scene.game.join(SETTINGS)).unwrap();
        assert!(text.contains("; comment") && text.contains("Dx12Upscaler=fsr31") && text.contains("OptiDllPath=aster-optiscaler"));
        assert!(std::fs::read_to_string(scene.game.join(NVAPI_SETTINGS)).unwrap().contains("enable_logs=0"));
        let record = read_record(&scene.game).unwrap();
        assert!(record.complete && !record.proven);
        assert_eq!(condition(&scene.game, &record), Condition::Good);
        std::fs::write(scene.game.join(FOLDER).join("fakenvapi.log"), "x").unwrap();
        std::fs::write(scene.game.join("OptiScaler.log"), "x").unwrap();
        std::fs::copy(scene.game.join("dxgi.dll"), scene.game.join("dxgi.dll.before-update")).unwrap();
        take_away(&scene.game).unwrap();
        assert_eq!(listed(&scene.game).unwrap(), before);
        assert!(!scene.game.join(FOLDER).exists());
    }

    #[test]
    fn uninstalling_aster_takes_it_out_of_every_game() {
        let scene = scene("leave");
        let before = listed(&scene.game).unwrap();
        let (data, cache) = (scene.root.join("Data"), scene.root.join("Cache"));
        let (moved, lost, gone) = (scene.root.join("moved"), scene.root.join("lost/bin"), scene.root.join("gone/bin"));
        for folder in [&data, &cache, &moved, &lost, &gone] { std::fs::create_dir_all(folder).unwrap(); }
        for folder in [&scene.game, &moved, &lost, &gone] { put(&scene.files, &scene.list, folder, "Game.exe", "fsr", None).unwrap(); }
        std::fs::write(lost.join("Game.exe"), "game").unwrap();
        std::fs::write(moved.join("dxgi.dll"), "another mod's").unwrap();
        let at = |root: &Path, inside: &str| Some(Place { root: root.to_path_buf(), inside: inside.into() });
        let absent = (b'D'..=b'Z').rev().map(|letter| PathBuf::from(format!("{}:\\", letter as char))).find(|drive| !drive.is_dir()).unwrap();
        let book = Book { auto: true, ..Book::default() };
        let book = Book { games: BTreeMap::from([
            ("steam:1".into(), Choice { place: at(&scene.game, ""), automatic: true, off: false }),
            ("steam:2".into(), Choice { place: at(&absent.join("before"), ""), ..Default::default() }),
            ("steam:3".into(), Choice { place: at(&scene.root.join("gone"), "bin"), ..Default::default() }),
            ("steam:4".into(), Choice { off: true, ..Default::default() }),
            ("steam:5".into(), Choice { place: at(&absent.join("away"), ""), ..Default::default() }),
        ]), ..book };
        crate::store::write_json(&data.join("optiscaler.json"), &book);
        std::fs::write(data.join("cache.json"), serde_json::json!({ "library": [{ "id": "steam:2", "installDir": moved }, { "id": "steam:9" }] }).to_string()).unwrap();
        let fit = Fit { inside: "bin".into(), program: "Game.exe".into() };
        crate::store::write_json(&cache.join("optiscaler-games.json"), &BTreeMap::from([("steam:6".to_owned(),
            Seen { root: scene.root.join("lost"), size: None, at: 0, rule: RULE, fit: Some(fit), guarded: Some(false), own: false })]));
        assert_eq!(leave_all(&data, &cache), [absent.join("away").join(FOLDER)]);
        assert_eq!(listed(&scene.game).unwrap(), before);
        assert_eq!(names(&moved), ["dxgi.dll"]);
        assert_eq!(names(&lost), ["Game.exe"]);
        assert!(!scene.root.join("gone").exists());
        let kept: Book = crate::store::read_json(&data.join("optiscaler.json"), Duration::ZERO).0;
        assert!(kept.auto && kept.games.keys().eq(["steam:4", "steam:5"]));
    }

    #[test]
    fn a_file_already_in_the_folder_of_its_own_is_never_overwritten() {
        let scene = scene("own");
        std::fs::create_dir_all(scene.game.join(FOLDER)).unwrap();
        std::fs::write(scene.game.join(FOLDER).join("libxess.dll"), "the player's").unwrap();
        assert_eq!(put(&scene.files, &scene.list, &scene.game, "Game.exe", "fsr", None), Err(OCCUPIED));
        assert_eq!(names(&scene.game), ["Game.exe", "aster-optiscaler/libxess.dll", "libxess.dll"]);
        assert_eq!(std::fs::read(scene.game.join(FOLDER).join("libxess.dll")).unwrap(), b"the player's");
    }

    #[test]
    fn only_a_failed_start_takes_optiscaler_away() {
        // Left by the player, whatever the game or its launcher answers; started outside Aster; Steam told nothing.
        for (from_aster, seen, code) in [(true, true, Some(0)), (true, true, Some(1)), (true, true, Some(u32::MAX)), (true, true, None),
            (true, false, Some(0)), (false, false, None), (false, false, Some(1)), (true, true, Some(0xC000_013A))] {
            assert!(!failed(from_aster, seen, code), "{from_aster} {seen} {code:?}");
        }
        // A crash, or gone before any window.
        for (from_aster, seen, code) in [(true, true, Some(0xC000_0005)), (false, false, Some(0xC000_0142)), (true, true, Some(0xE06D_7363)),
            (true, false, Some(1)), (true, false, None)] {
            assert!(failed(from_aster, seen, code), "{from_aster} {seen} {code:?}");
        }
    }

    #[test]
    fn a_list_from_before_the_general_switch_keeps_what_the_player_chose() {
        let old = r#"{"steam:1":{"root":"D:\\Games\\One","inside":"bin"}}"#;
        let mut book: Book = serde_json::from_str(old).unwrap();
        let place = Place { root: "D:\\Games\\One".into(), inside: "bin".into() };
        assert!(!book.auto);
        assert_eq!(book.games["steam:1"], Choice { place: Some(place.clone()), automatic: false, off: false });
        book.auto = true;
        book.games.insert("epic:2".into(), Choice { off: true, ..Default::default() });
        book.games.insert("gog:3".into(), Choice { place: Some(place), automatic: true, off: false });
        let text = serde_json::to_string(&book).unwrap();
        assert_eq!(serde_json::from_str::<Book>(&text).unwrap(), book);
        assert!(text.contains(r#""epic:2":{"off":true}"#), "{text}");
        // Nothing left in the games: only the one it stays out of is still known.
        for id in ["steam:1", "epic:2", "gog:3"] { book.gone(id); }
        assert_eq!(book.games.into_iter().collect::<Vec<_>>(), [("epic:2".to_owned(), Choice { off: true, ..Default::default() })]);
    }

    #[test]
    fn everybody_starts_over_once_and_what_was_turned_off_stays_off() {
        let place = || Some(Place { root: "D:\\Games\\One".into(), inside: "".into() });
        let mut book = Book { games: BTreeMap::from([
            ("steam:1".into(), Choice { place: place(), ..Default::default() }),
            ("steam:2".into(), Choice { place: place(), automatic: true, off: false }),
            ("steam:3".into(), Choice { off: true, ..Default::default() }),
            ("steam:4".into(), Choice { place: place(), automatic: false, off: true }),
        ]), ..Default::default() };
        assert_eq!(book.start_over(), ["steam:1"]);
        assert!(book.games["steam:1"].automatic && book.games["steam:3"].off && book.games["steam:4"].off);
        // Chosen by hand afterwards: that one stays.
        book.games.insert("steam:5".into(), Choice { place: place(), ..Default::default() });
        book.watched.insert("steam:6".into());
        let mut again: Book = serde_json::from_str(&serde_json::to_string(&book).unwrap()).unwrap();
        assert_eq!(again, book);
        assert!(again.start_over().is_empty() && !again.games["steam:5"].automatic);
    }

    #[test]
    fn an_optiscaler_of_the_player_is_recognised_and_never_touched() {
        let scene = scene("theirs");
        let optiscaler = |path: &Path| std::fs::read(path).is_ok_and(|bytes| bytes == b"library" || bytes == b"a newer one");
        assert!(!not_ours(&scene.game, optiscaler));
        put(&scene.files, &scene.list, &scene.game, "Game.exe", "fsr", None).unwrap();
        assert!(!not_ours(&scene.game, optiscaler), "Aster's own");
        std::fs::write(scene.game.join("dxgi.dll"), "a newer one").unwrap();
        assert!(not_ours(&scene.game, optiscaler));
        // Its settings are its own: they stay, with the library.
        std::fs::write(scene.game.join(SETTINGS), "[Libraries]\r\nOptiDllPath = auto\r\n").unwrap();
        std::fs::write(scene.game.join("OptiScaler.log"), "theirs").unwrap();
        take_away_from(&scene.game, optiscaler).unwrap();
        assert_eq!(std::fs::read(scene.game.join("dxgi.dll")).unwrap(), b"a newer one");
        assert!(scene.game.join(SETTINGS).is_file() && scene.game.join("OptiScaler.log").is_file() && !scene.game.join(FOLDER).join(RECORD).exists());
        assert!(not_ours(&scene.game, optiscaler));
    }

    #[test]
    fn beside_an_optiscaler_of_the_player_only_aster_s_goes() {
        let scene = scene("beside");
        let optiscaler = |path: &Path| std::fs::read(path).is_ok_and(|bytes| bytes == b"library" || bytes == b"a newer one");
        put(&scene.files, &scene.list, &scene.game, "Game.exe", "fsr", None).unwrap();
        std::fs::write(scene.game.join("winmm.dll"), "a newer one").unwrap();
        std::fs::write(scene.game.join(SETTINGS), "[Libraries]\r\nOptiDllPath = auto\r\n").unwrap();
        take_away_from(&scene.game, optiscaler).unwrap();
        assert!(!scene.game.join("dxgi.dll").exists() && scene.game.join("winmm.dll").is_file() && scene.game.join(SETTINGS).is_file());
    }

    #[test]
    fn the_player_s_choice_wins_over_the_general_switch() {
        let place = Some(Place { root: "D:\\Games\\One".into(), inside: "".into() });
        let by_hand = Choice { place: place.clone(), automatic: false, off: false };
        let by_aster = Choice { place: place.clone(), automatic: true, off: false };
        assert!(stays(true, &by_hand) && stays(false, &by_hand));
        assert!(stays(true, &by_aster) && !stays(false, &by_aster));
        // Turned off with its files still there: on its way out in every case.
        for auto in [true, false] { assert!(!stays(auto, &Choice { place: place.clone(), automatic: false, off: true })); }
    }

    #[cfg(windows)]
    #[test]
    fn a_link_to_a_games_folder_stays() {
        let scene = scene("link");
        let (link, bare) = (scene.root.join("link"), scene.root.join("bare/bin"));
        std::fs::create_dir_all(&bare).unwrap();
        assert!(std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(&link).arg(&scene.game).output().unwrap().status.success());
        empty_folders(&link, &link);
        assert!(link.join("Game.exe").is_file());
        empty_folders(&bare, bare.parent().unwrap());
        assert!(!bare.parent().unwrap().exists());
    }

    #[test]
    fn a_crash_in_the_first_minutes_counts_only_where_aster_put_it() {
        const CRASH: Option<u32> = Some(0xC000_0005);
        assert!(suspect(true, 200, false, true, true, CRASH) && suspect(true, 200, false, false, true, CRASH));
        assert!(!suspect(false, 200, false, true, true, CRASH));
        for automatic in [true, false] {
            assert!(suspect(automatic, 10, false, true, true, CRASH) && suspect(automatic, 10, false, true, false, None));
            assert!(!suspect(automatic, 10, true, true, true, CRASH), "Aster closed it");
            assert!(!suspect(automatic, LONG_ENOUGH, false, true, true, CRASH), "it had been working");
            // Closed by the player, whatever the game answers.
            for code in [Some(0), Some(1), Some(u32::MAX), None] { assert!(!suspect(automatic, 200, false, true, true, code)); }
            assert!(!suspect(automatic, 200, false, true, false, None));
        }
    }

    #[test]
    fn a_folder_is_read_again_once_something_changed_and_never_judged_by_half() {
        let fit = Some(Fit { inside: "bin".into(), program: "Game.exe".into() });
        let seen = Seen { root: "D:\\Games\\One".into(), size: Some(10), at: 1_000_000, rule: RULE, fit, guarded: Some(false), own: false };
        let root = Path::new("D:\\Games\\One");
        assert!(seen.current(root, Some(10), 1_000_100));
        assert!(!seen.current(Path::new("E:\\Games\\One"), Some(10), 1_000_100) && !seen.current(root, Some(11), 1_000_100));
        assert!(!seen.current(root, Some(10), 1_000_000 + 31 * 24 * 3600));
        // Not known yet, or not any more.
        assert!(seen.current(root, None, 1_000_100) && Seen { size: None, ..seen.clone() }.current(root, Some(10), 1_000_100));
        // Written by an Aster that did not look for an anti-cheat.
        let old = r#"{"root":"D:\\Games\\One","size":10,"at":1000000,"aster":"1.3.5","rule":1,"fit":{"inside":"","program":"Game.exe"}}"#;
        assert!(!serde_json::from_str::<Seen>(old).unwrap().current(root, Some(10), 1_000_100));
        // With an anti-cheat, or an OptiScaler of the player, there is nothing to do; without Steam's answer it is not known.
        assert!(seen.answer().is_some_and(|fit| fit.is_some()));
        assert_eq!(Seen { guarded: Some(true), ..seen.clone() }.answer(), Some(None));
        assert_eq!(Seen { own: true, guarded: None, ..seen.clone() }.answer(), Some(None));
        assert_eq!(Seen { guarded: None, ..seen.clone() }.answer(), None);
        assert!(!Seen { own: true, ..seen.clone() }.current(root, Some(10), 1_000_000 + 2 * 24 * 3600));
        let text = serde_json::to_string(&seen).unwrap();
        assert_eq!(serde_json::from_str::<Seen>(&text).unwrap(), seen);

        let scene = scene("half");
        assert_eq!(examine(&scene.game, &[], Some(Instant::now() - Duration::from_secs(1))), None);
        assert_eq!(examine(&scene.root.join("not there"), &[], None), None);
        // The library is there and no 64-bit program is.
        assert_eq!(examine(&scene.game, &[], None), Some(None));
    }

    #[test]
    fn a_name_in_use_is_left_alone_and_another_mod_is_refused() {
        let scene = scene("taken");
        std::fs::write(scene.game.join("dxgi.dll"), "another mod").unwrap();
        put(&scene.files, &scene.list, &scene.game, "Game.exe", "xess", None).unwrap();
        assert_eq!(read_record(&scene.game).unwrap().proxy, PathBuf::from("winmm.dll"));
        take_away(&scene.game).unwrap();
        assert_eq!(std::fs::read(scene.game.join("dxgi.dll")).unwrap(), b"another mod");
        std::fs::write(scene.game.join(SETTINGS), "placed by hand").unwrap();
        assert_eq!(put(&scene.files, &scene.list, &scene.game, "Game.exe", "fsr", None), Err(OCCUPIED));
        assert_eq!(std::fs::read(scene.game.join(SETTINGS)).unwrap(), b"placed by hand");
        assert!(!scene.game.join(FOLDER).exists());
    }

    #[test]
    fn a_file_the_game_brought_later_is_never_deleted() {
        let scene = scene("update");
        put(&scene.files, &scene.list, &scene.game, "Game.exe", "fsr", None).unwrap();
        std::fs::write(scene.game.join("dxgi.dll"), "from an update").unwrap();
        assert_eq!(condition(&scene.game, &read_record(&scene.game).unwrap()), Condition::Replaced);
        std::fs::write(scene.game.join(FOLDER).join("mine.txt"), "the player's").unwrap();
        take_away(&scene.game).unwrap();
        assert_eq!(names(&scene.game), ["Game.exe", "aster-optiscaler/mine.txt", "dxgi.dll", "libxess.dll"]);
    }

    #[test]
    fn an_interrupted_change_is_undone_and_a_changed_release_never_gets_in() {
        let mut scene = scene("interrupted");
        let before = listed(&scene.game).unwrap();
        put(&scene.files, &scene.list, &scene.game, "Game.exe", "fsr", None).unwrap();
        let mut record = read_record(&scene.game).unwrap();
        record.complete = false;
        save_record(&scene.game, &record).unwrap();
        std::fs::rename(scene.game.join("dxgi.dll"), scene.game.join("dxgi.dll.aster-part")).unwrap();
        take_away(&scene.game).unwrap();
        assert_eq!(listed(&scene.game).unwrap(), before);
        scene.list.iter_mut().find(|file| file.path == Path::new("libxess.dll")).unwrap().sha256 = "0".repeat(64);
        assert_eq!(put(&scene.files, &scene.list, &scene.game, "Game.exe", "fsr", None), Err(DOWNLOAD));
        assert_eq!(listed(&scene.game).unwrap(), before);
        // Cut before the list had its name.
        std::fs::create_dir_all(scene.game.join(FOLDER)).unwrap();
        std::fs::write(with_part(&scene.game.join(FOLDER).join(RECORD)), "half").unwrap();
        take_away(&scene.game).unwrap();
        assert!(!scene.game.join(FOLDER).exists());
    }

    #[test]
    fn a_record_can_never_point_outside_the_folder() {
        let scene = scene("outside");
        std::fs::create_dir_all(scene.game.join(FOLDER)).unwrap();
        let record = Record { version: VERSION.into(), upscaler: "fsr".into(), proxy: "dxgi.dll".into(), complete: true, proven: false,
            files: vec![Placed { path: "../files/OptiScaler.dll".into(), sha256: None }] };
        save_record(&scene.game, &record).unwrap();
        assert!(read_record(&scene.game).is_none());
        assert!(take_away(&scene.game).is_err());
        assert!(scene.files.join(LIBRARY).exists());
    }

    #[test]
    fn the_drawing_program_is_found_also_beside_an_anti_cheat() {
        let scene = scene("look");
        let exe = |path: PathBuf, size: usize| {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            let mut bytes = vec![0; size];
            bytes[..2].copy_from_slice(b"MZ");
            bytes[60] = 64;
            bytes[64..70].copy_from_slice(b"PE\0\0\x64\x86");
            std::fs::write(path, bytes).unwrap();
        };
        let root = scene.root.join("unreal");
        exe(root.join("Game.exe"), 200);
        exe(root.join("Project/Binaries/Win64/Game-Win64-Shipping.exe"), 400);
        std::fs::create_dir_all(root.join("Engine/Plugins/DLSS")).unwrap();
        assert!(look(&root, 10, None).libraries.is_empty());
        std::fs::write(root.join("Engine/Plugins/DLSS/nvngx_dlss.dll"), "x").unwrap();
        let found = look(&root, 10, None);
        assert_eq!(found.libraries.len(), 1);
        assert_eq!(drawing_program(&found, &["game.exe".into()]), Some(root.join("Project/Binaries/Win64/Game-Win64-Shipping.exe")));
        let fit = Some(Some(Fit { inside: "Project/Binaries/Win64".into(), program: "Game-Win64-Shipping.exe".into() }));
        assert_eq!(examine(&root, &[], None), fit);
        exe(root.join("EasyAntiCheat/EasyAntiCheat_EOS_Setup.exe"), 900);
        std::fs::write(root.join("Project/Binaries/Win64/mhyprot3.sys"), "x").unwrap();
        assert_eq!(examine(&root, &[], None), fit);
    }

    #[test]
    fn a_setting_goes_in_its_own_section() {
        let text = configure("[One]\nKey=auto\n[Two]\nKey=auto\n", &[("Two", "Key", "1"), ("Two", "Other", "2"), ("Three", "Key", "3")]);
        assert_eq!(text, "[One]\r\nKey=auto\r\n[Two]\r\nOther=2\r\nKey=1\r\n[Three]\r\nKey=3\r\n");
    }
}
