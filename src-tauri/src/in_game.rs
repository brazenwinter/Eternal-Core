// Aster Vision, © 2026 LoZazaMastro. GPL-3.0-or-later with the terms in in-game/NOTICE.md: keep this line.
//! Aster inside a game's own picture: the performance overlay (performance_overlay.rs), and the achievements that nothing
//! else can show over a game in exclusive fullscreen. On until the player turns it off in Settings, Video (Andrea, 28 Dec).
//!
//! The other half is in-game/ (C), a small library that only copies finished pictures onto the frame the game is
//! about to show. The pictures are made here and left in a block of shared memory: no text, no file and no
//! connection inside the game.
//!
//! Two ways in, both the ones Windows and Vulkan have for this:
//! - an emulator Aster starts gets the library as a Vulkan layer, named in the environment of that one program;
//! - a Direct3D game that is already running gets it with SetWindowsHookEx, on the thread of its own window; for a
//!   32-bit one, a small 32-bit program asks Windows for that (in-game/enter_32.c).
//!
//! Core: off for every game. Only a game he switched on (settings `eternal.asterVision`) and that Core's shared
//! anti-cheat check calls clear gets it, and never an emulator (eternal/aster_guards.rs). Aster's words below are its own.
//!
//! Which games is the player's choice (Andrea, 28 Dec): the switch in Settings, and the same one in the properties of every
//! game, also while the game is running. Until the player chooses, it is on, and off in a game that comes with an
//! anti-cheat (`guarded`). An online mode or the store it comes from change nothing; `refused` only knows what cannot work.
//! It is always done in the open: where Windows or the game says no, the game goes on without it until it is started again.
//! A game that crashes with the library inside is left alone from then on, until the player turns either switch on again.
//!
//! A Windows app of the Store runs in a closed box (AppContainer): it gets a block only it and the player can open, under
//! the only name it can see, and leave to read Aster's copy of the library.
//!
//! How it went is in the log at the end of every session: frames drawn and missed, the frame rate and what the
//! drawing took of the game's time.
//!
//! The same library keeps a Direct3D game, from 8 to 12, out of exclusive fullscreen (in-game/screen.c), as gamescope does on
//! Linux: in_game_turn.rs comes in front of it once as it starts, and from then on it stays in a window of its own size
//! and in_game_picture.rs shows it as large as the screen. The TV then never changes mode again, and Aster's own windows
//! are drawn over the game at the resolution of the TV.
use std::{collections::{BTreeMap, BTreeSet}, ffi::OsString, path::{Path, PathBuf},
    sync::{atomic::{fence, AtomicBool, AtomicI32, AtomicI64, AtomicU32, AtomicU64, Ordering}, Mutex}, time::{Duration, Instant}};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use windows_sys::Win32::Foundation::HWND;

use crate::store::AppState;

const LIBRARY: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/aster_in_game.dll"));
/// For 32-bit games: the same library, and the program that has Windows bring it into one. Empty where they were not built.
const LIBRARY_32: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/aster_in_game_32.dll"));
const ENTER_32: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/aster_in_game_32.exe"));
const LAYER: &str = "VK_LAYER_ASTER_in_game";
const BLOCKED: &str = "Windows did not let Aster use this feature on this PC.";

const TICK: Duration = Duration::from_millis(250);
const REST: Duration = Duration::from_secs(1);
/// The numbers change this often: faster cannot be read.
const READING: Duration = Duration::from_millis(500);
/// The same window in front for this long: the game is past its launcher and its first screens.
const SETTLED: Duration = Duration::from_secs(6);
/// The same for a game that has already gone well: the sooner the library is there, the less the player sees of it.
const SETTLED_BEFORE: Duration = Duration::from_millis(1500);
/// While a game that may be kept is coming up under its launch window.
const QUICK: Duration = Duration::from_millis(50);
/// How long after a game has taken the screen it may still be taken from it for a moment. Later the player is playing.
const TURN: std::ops::Range<u64> = 1000..30_000;
/// The same under the launch window, where the player sees nothing of it.
const TURN_COVERED: std::ops::Range<u64> = 500..30_000;
/// And how long after the program began, as Windows counts it (two minutes).
const STARTING: u64 = 120 * 10_000_000;
/// A crash this soon is taken for the library's fault at once; later it takes two.
const TOO_SOON: Duration = Duration::from_secs(300);
/// How it is going is written this often in a long session.
const REPORT: Duration = Duration::from_secs(600);
/// Frames drawn for this long: a power cut from here on says nothing about the game.
const GOING_WELL: Duration = Duration::from_secs(60);
/// A game in front that is neither kept nor on a screen of its own after this long is made full screen as any other.
const UNKEPT_GRACE: Duration = Duration::from_millis(1500);

// ---- What the player chose, and the games that did not get along with it.

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
struct Book {
    /// None until the player touches the switch: it is on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    on: Option<bool>,
    /// The game the library is going into, written before it does. Still here at the next start: that one ended badly.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    trying: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    strikes: BTreeMap<String, u32>,
    /// Left alone from now on: a game by its id, an emulator as «program:name.exe».
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    out: BTreeSet<String>,
    /// The game about to be kept out of exclusive fullscreen, written before it is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    keeping: Option<String>,
    /// Drawn in, but not kept: it did not go well.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    unkept: BTreeSet<String>,
    /// Went well for a while: looked at sooner the next time.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    known: BTreeSet<String>,
    /// Did not ask for the screen again when it was taken away as they started: not done to them any more.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    unturned: BTreeSet<String>,
    /// Drawn with Vulkan by an emulator, and seen doing it: the launch window waits for the first frame.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    framed: BTreeSet<String>,
    /// The screen each kept game makes for itself: with this it can be kept from its first request, and the TV never changes mode.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    own: BTreeMap<String, [u32; 3]>,
}

impl Book {
    fn wanted(&self) -> bool { self.on != Some(false) }
    /// The note goes with its own game: another one may have started meanwhile.
    fn tried(&mut self, id: &str) { if self.trying.as_deref() == Some(id) { self.trying = None; } }
    fn strike(&mut self, key: &str) -> bool {
        let count = self.strikes.entry(key.to_owned()).or_default();
        *count += 1;
        let out = *count >= 2;
        if out { self.leave(key); }
        out
    }
    fn leave(&mut self, key: &str) {
        self.strikes.remove(key);
        self.own.remove(key);
        self.out.insert(key.to_owned());
    }
    fn unkeep(&mut self, id: &str) {
        self.strikes.remove(&format!("kept:{id}"));
        self.own.remove(id);
        self.unkept.insert(id.to_owned());
    }
    /// The player has turned it on again for this game: it starts anew, with nothing held against it.
    fn forgive(&mut self, id: &str) {
        self.out.remove(id);
        self.strikes.remove(id);
        self.strikes.remove(&format!("kept:{id}"));
        self.unkept.remove(id);
        self.unturned.remove(id);
        self.own.remove(id);
        // Its emulator may have been left out with it.
        if id.starts_with("custom:emu-") { self.out.retain(|key| !key.starts_with("program:")); }
    }
    /// Aster's last run ended while the library was going into a game. Once may be a power cut.
    fn interrupted(&mut self) -> Option<(String, bool)> {
        if let Some(id) = self.keeping.take() {
            let count = self.strikes.entry(format!("kept:{id}")).or_default();
            *count += 1;
            if *count >= 2 { self.unkeep(&id); }
        }
        let key = self.trying.take()?;
        let out = self.strike(&key);
        Some((key, out))
    }
}

/// With whether it may be written: a file that could not be read keeps the feature off and is not replaced.
static BOOK: Mutex<Option<(Book, bool)>> = Mutex::new(None);
static ON: AtomicBool = AtomicBool::new(false);
/// Windows did not let the library in: the switch says off, whatever was chosen, and turning it on says why.
static REFUSED: AtomicBool = AtomicBool::new(false);

fn book<T>(app: &AppHandle, act: impl FnOnce(&mut Book) -> T) -> T {
    let path = app.state::<AppState>().dir().join("in-game.json");
    let mut held = BOOK.lock().unwrap_or_else(|error| error.into_inner());
    let (known, safe) = held.get_or_insert_with(|| {
        let (mut book, safe): (Book, bool) = crate::store::read_json(&path, Duration::from_millis(500));
        if !safe { book.on = Some(false); }
        (book, safe)
    });
    let before = known.clone();
    let answer = act(known);
    if *known != before && *safe { crate::store::write_json(&path, known); }
    answer
}

/// `out`: what is left alone after a crash. Its own switch says so.
#[derive(Clone, Serialize)]
pub(crate) struct Status { on: bool, out: Vec<String> }
fn status(app: &AppHandle) -> Status { book(app, |book| Status { on: book.wanted() && !REFUSED.load(Ordering::Acquire), out: book.out.iter().cloned().collect() }) }

#[tauri::command(async)]
pub(crate) fn in_game_status(app: AppHandle) -> Status { status(&app) }

/// The player turns it on again for a game it was left out of after a crash.
#[tauri::command(async)]
pub(crate) fn in_game_again(app: AppHandle, id: String) -> Status {
    forgiven(&app, &[&id]);
    status(&app)
}

/// Whether a choice made now is kept. A file that could not be read is tried again.
fn writable(app: &AppHandle) -> bool {
    BOOK.lock().unwrap_or_else(|error| error.into_inner()).take_if(|(_, safe)| !*safe);
    book(app, |_| ());
    BOOK.lock().unwrap_or_else(|error| error.into_inner()).as_ref().is_some_and(|(_, safe)| *safe)
}

/// Turned on, the library is loaded here first: where Windows refuses it, no game ever sees it.
#[tauri::command(async)]
pub(crate) fn in_game_set(app: AppHandle, on: bool) -> Result<Status, &'static str> {
    if !writable(&app) { return Err("Could not save changes"); }
    if on && loaded().is_none() { return Err(BLOCKED); }
    if on { REFUSED.store(false, Ordering::Release); }
    book(&app, |book| {
        // Turned on again, every game gets another chance.
        if on && !book.wanted() { book.out.clear(); book.strikes.clear(); book.unkept.clear(); book.unturned.clear(); book.own.clear(); }
        book.on = Some(on);
    });
    CHOICES.fetch_add(1, Ordering::AcqRel);
    crate::log::info(&format!("in game: turned {}", if on { "on" } else { "off" }));
    ON.store(on, Ordering::Release);
    if on { work(&app); }
    Ok(status(&app))
}

/// Counts what the player chooses: a running game that was decided about is looked at again.
static CHOICES: AtomicU32 = AtomicU32::new(0);

/// The games the player has turned it off for, in their properties.
pub(crate) fn turned_off(state: &AppState) -> BTreeSet<String> {
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    user.settings.aster.as_ref().and_then(|settings| settings.get("gameCompositorOff")).and_then(serde_json::Value::as_object)
        .map(|games| games.iter().filter(|(_, off)| off.as_bool() == Some(true)).map(|(id, _)| id.clone()).collect()).unwrap_or_default()
}

/// After the settings are saved. A game turned on again by hand gets another chance: the player's choice comes before
/// what Aster remembers of it.
pub(crate) fn chosen(app: &AppHandle, before: &BTreeSet<String>) {
    // Core: his switch per game may have changed; a running game is looked at again, and a first game switched on starts it.
    CHOICES.fetch_add(1, Ordering::AcqRel);
    if !ON.load(Ordering::Acquire) && crate::eternal::aster_guards::aster_vision_any(app) { start(app); }
    let now = turned_off(&app.state::<AppState>());
    let again: Vec<&String> = before.difference(&now).collect();
    if !again.is_empty() { forgiven(app, &again); }
}
fn forgiven(app: &AppHandle, again: &[&String]) {
    book(app, |book| for id in again { book.forgive(id); });
    CHOICES.fetch_add(1, Ordering::AcqRel);
    crate::log::info(&format!("in game: turned on again for {again:?}"));
}

// ---- Games with an anti-cheat: Aster stays out of them by itself, and the player's own choice comes first.

/// What was found, for each game asked about. The second is for good: the anti-cheat was seen in the running game.
static GUARDED: Mutex<BTreeMap<String, (bool, bool)>> = Mutex::new(BTreeMap::new());

fn guard_known(id: &str) -> Option<(bool, bool)> { GUARDED.lock().unwrap_or_else(|error| error.into_inner()).get(id).copied() }

fn guard_found(id: &str, guarded: bool, seen: bool) {
    let before = GUARDED.lock().unwrap_or_else(|error| error.into_inner()).insert(id.to_owned(), (guarded, seen));
    if guarded && !before.is_some_and(|(guarded, _)| guarded) { crate::log::info(&format!("in game: {id} is left alone, for its anti-cheat")); }
}

/// Emulated games, sites and apps have none: no folder is looked at for them.
fn never_guarded(game: &crate::model::Game) -> bool {
    game.is_app() || game.site.is_some() || game.emulation_platform.is_some() || game.source_id.starts_with("emu-")
}

/// VAC leaves no file, and a page kept from an older Aster does not say: Steam is asked, for this answer alone.
/// None when Steam did not answer: that is not a «no».
pub(crate) fn asked_of_steam(app: &AppHandle, game: &crate::model::Game, patience: Duration) -> Option<bool> {
    let Some(appid) = game.steam_app_id.filter(|_| game.source == "steam" && !never_guarded(game)) else { return Some(false) };
    let told = app.state::<AppState>().cache.lock().unwrap_or_else(|error| error.into_inner())
        .details.get(&appid).is_some_and(|page| page.get("antiCheat").is_some());
    if told { return Some(false); }
    if patience.is_zero() { return None; }
    tauri::async_runtime::block_on(async { tokio::time::timeout(patience, crate::art::steam_anti_cheat(appid)).await.ok().flatten() })
}

/// The game comes with an anti-cheat: in its folder, elsewhere on the PC, or by Steam's own page (VAC has no files).
pub(crate) fn has_guard(app: &AppHandle, game: &crate::model::Game) -> bool {
    if never_guarded(game) { return false; }
    if game.exe_names.iter().any(|name| crate::setup_pad::watched_elsewhere(name)) { return true; }
    if let crate::model::Launch::Exe { path, .. } = &game.launch {
        if crate::setup_pad::anti_cheat(Path::new(path)).is_some() { return true; }
    }
    if game.install_dir.as_deref().is_some_and(|root| crate::setup_pad::anti_cheat_within(Path::new(root)).is_some()) { return true; }
    game.source == "steam" && game.steam_app_id.is_some_and(|appid| app.state::<AppState>().cache.lock().unwrap_or_else(|error| error.into_inner())
        .details.get(&appid).and_then(|page| page.get("antiCheat")).and_then(serde_json::Value::as_bool) == Some(true))
}

/// At every launch, out of its way: an update may have brought an anti-cheat, or taken it away.
pub(crate) fn look_at(app: &AppHandle, id: &str) {
    // Core 4.0.0: switched off (aster_guards::ASTER_ANTICHEAT_LOOK). Core reads Steam's own file on the PC instead (eternal/anticheat.rs).
    if !crate::eternal::aster_guards::ASTER_ANTICHEAT_LOOK { return; }
    static LOOKING: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
    let looking = || LOOKING.lock().unwrap_or_else(|error| error.into_inner());
    if !looking().insert(id.to_owned()) { return; }
    let (app, own) = (app.clone(), id.to_owned());
    let started = std::thread::Builder::new().name("anti-cheat".into()).spawn(move || {
        if !guard_known(&own).is_some_and(|(_, seen)| seen) {
            if let Some(game) = crate::find_game(&app.state::<AppState>(), &own) {
                // Without an answer from Steam Aster stays out, and asks again at the next launch.
                let guarded = has_guard(&app, &game) || asked_of_steam(&app, &game, Duration::from_secs(6)).unwrap_or_else(|| {
                    crate::log::info(&format!("in game: Steam did not say whether {own} has an anti-cheat"));
                    guard_known(&own).is_none_or(|(guarded, _)| guarded)
                });
                if !guard_known(&own).is_some_and(|(_, seen)| seen) { guard_found(&own, guarded, false); }
            }
        }
        LOOKING.lock().unwrap_or_else(|error| error.into_inner()).remove(&own);
    });
    if started.is_err() { looking().remove(id); }
}

/// Aster stays out of this game: the player said so, or said nothing and it has an anti-cheat. Asked many times a second, also
/// by the launch window: the folder is never looked at here, and until the answer is there Aster stays out.
fn left_out(app: &AppHandle, id: &str) -> bool {
    // Core 4.0.0 (Aster 1.3.5 merge): Core's own rule decides, as in 3.5.0: his switch for this game and the shared anti-cheat
    // check (eternal/aster_guards.rs). Aster's own look (look_at, which asks Steam's store page online) is never started from
    // here; a game Aster already found guarded (in `refused`) stays out too.
    crate::launcher::compositor_off_now(app, id) || !crate::eternal::aster_guards::aster_vision_now(app, id)
        || guard_known(id).is_some_and(|(guarded, _)| guarded)
}

/// For the switch in the game's properties. A «no» is looked at again: the game's page may have arrived meanwhile.
#[tauri::command(async)]
pub(crate) fn in_game_guarded(app: AppHandle, id: String) -> bool {
    if guard_known(&id).is_some_and(|(guarded, _)| guarded) { return true; }
    let found = crate::find_game(&app.state::<AppState>(), &id).is_some_and(|game| has_guard(&app, &game));
    if found { guard_found(&id, true, false); }
    found
}

pub(crate) fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Some((key, out)) = book(&app, Book::interrupted) {
            crate::log::warn(&format!("in game: Aster ended while drawing in {key}, left alone={out}"));
        }
        clean_up();
        // Windows can say no only because it was asked too early, at sign-in without the network yet. Asked twice more, never again.
        for wait in [0, 60, 300] {
            std::thread::sleep(Duration::from_secs(wait));
            // Turned off, or on by hand, in the meantime. Core: only while a game has it switched on.
            if !book(&app, |book| book.wanted()) || ON.load(Ordering::Acquire) || !crate::eternal::aster_guards::aster_vision_any(&app) { return; }
            if loaded().is_some() {
                REFUSED.store(false, Ordering::Release);
                ON.store(true, Ordering::Release);
                work(&app);
                return;
            }
            REFUSED.store(true, Ordering::Release);
            crate::log::warn("in game: Windows did not let the library in");
        }
    });
}

// ---- The library on disk, and in this process.

fn folder() -> PathBuf { crate::paths::get().tools().join("in-game") }

fn library_name() -> String {
    use sha2::{Digest, Sha256};
    static NAME: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    // Named after what is in it: a game may still hold the one of an older Aster.
    NAME.get_or_init(|| format!("aster_in_game-{}.dll", &format!("{:x}", Sha256::digest(LIBRARY))[..12])).clone()
}

/// The program looks for the library that has its own name: one name for both.
fn name_32(kind: &str) -> String {
    use sha2::{Digest, Sha256};
    static NAME: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    format!("aster_in_game_32-{}.{kind}", NAME.get_or_init(|| format!("{:x}", Sha256::new().chain_update(LIBRARY_32).chain_update(ENTER_32).finalize())[..12].to_owned()))
}

fn on_disk(name: String, content: &[u8]) -> Option<PathBuf> {
    if content.is_empty() { return None; }
    std::fs::create_dir_all(folder()).ok()?;
    let path = folder().join(name);
    if !std::fs::read(&path).is_ok_and(|bytes| bytes == content) { std::fs::write(&path, content).ok()?; }
    Some(path)
}

fn library_path() -> Option<PathBuf> { on_disk(library_name(), LIBRARY) }
fn program_32() -> Option<PathBuf> { on_disk(name_32("dll"), LIBRARY_32).and(on_disk(name_32("exe"), ENTER_32)) }

/// The copies of older versions. One a game still holds stays for the next time.
fn clean_up() {
    let Ok(entries) = std::fs::read_dir(folder()) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let old = name.starts_with("aster_in_game-") && name.ends_with(".dll") && name != library_name()
            || name.starts_with("aster_in_game_32-") && name != name_32("dll") && name != name_32("exe");
        if old { let _ = std::fs::remove_file(entry.path()); }
    }
}

type Arrive = unsafe extern "system" fn(i32, usize, isize) -> isize;
type Find = unsafe extern "C" fn(*const Block) -> i32;

#[derive(Clone, Copy)]
struct Loaded { module: usize, arrive: Arrive, find: Find }

fn loaded() -> Option<Loaded> {
    use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    static LOADED: Mutex<Option<Loaded>> = Mutex::new(None);
    let mut held = LOADED.lock().unwrap_or_else(|error| error.into_inner());
    if held.is_none() {
        let wide = wide(&library_path()?.to_string_lossy());
        unsafe {
            let module = LoadLibraryW(wide.as_ptr());
            if module.is_null() {
                crate::log::warn(&format!("in game: library refused os_error={:?}", std::io::Error::last_os_error().raw_os_error()));
                return None;
            }
            let arrive = GetProcAddress(module, c"aster_arrive".as_ptr().cast())?;
            let find = GetProcAddress(module, c"aster_find".as_ptr().cast())?;
            *held = Some(Loaded { module: module as usize, arrive: std::mem::transmute::<unsafe extern "system" fn() -> isize, Arrive>(arrive),
                find: std::mem::transmute::<unsafe extern "system" fn() -> isize, Find>(find) });
        }
    }
    *held
}

fn wide(text: &str) -> Vec<u16> { text.encode_utf16().chain(std::iter::once(0)).collect() }

// ---- Windows apps, which run in a box of their own.

/// Who a process runs as: its user, or the box (AppContainer) of a Windows app. None for a program that has no box.
fn identity(process: windows_sys::Win32::Foundation::HANDLE, which: windows_sys::Win32::Security::TOKEN_INFORMATION_CLASS) -> Option<String> {
    use windows_sys::Win32::{Foundation::{CloseHandle, LocalFree}, Security::{Authorization::ConvertSidToStringSidW, GetTokenInformation, TOKEN_QUERY}, System::Threading::OpenProcessToken};
    let (mut token, mut size, mut text) = (std::ptr::null_mut(), 0, std::ptr::null_mut());
    // Both answers begin with the address of the identity, which follows in the same room.
    let mut answer = [0usize; 32];
    unsafe {
        if OpenProcessToken(process, TOKEN_QUERY, &mut token) == 0 { return None; }
        let read = GetTokenInformation(token, which, answer.as_mut_ptr().cast(), std::mem::size_of_val(&answer) as u32, &mut size) != 0;
        CloseHandle(token);
        if !read || answer[0] == 0 || ConvertSidToStringSidW(answer[0] as _, &mut text) == 0 { return None; }
        let length = (0..).take_while(|at| *text.add(*at) != 0).count();
        let said = String::from_utf16_lossy(std::slice::from_raw_parts(text, length));
        LocalFree(text.cast());
        Some(said)
    }
}

/// Only the real Windows apps. Most games of the Store and of Game Pass are ordinary programs in a package.
fn package(pid: u32) -> Option<String> {
    use windows_sys::Win32::{Foundation::CloseHandle, Security::TokenAppContainerSid, System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION}};
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() { return None; }
        let found = identity(process, TokenAppContainerSid);
        CloseHandle(process);
        found
    }
}

/// The name of a game's block as Aster has to say it. The library always says «Local», which in a Windows app is its box.
fn block_name(pid: u32, package: Option<&str>) -> String {
    match package {
        Some(package) => format!("AppContainerNamedObjects\\{package}\\Aster.InGame.{pid}"),
        None => format!("Local\\Aster.InGame.{pid}"),
    }
}

/// Rights written the way Windows writes them (SDDL).
struct Rights(windows_sys::Win32::Security::PSECURITY_DESCRIPTOR);
impl Drop for Rights { fn drop(&mut self) { unsafe { windows_sys::Win32::Foundation::LocalFree(self.0); } } }
impl Rights {
    fn new(text: &str) -> Option<Self> {
        use windows_sys::Win32::Security::Authorization::{ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1};
        let mut made = std::ptr::null_mut();
        (unsafe { ConvertStringSecurityDescriptorToSecurityDescriptorW(wide(text).as_ptr(), SDDL_REVISION_1, &mut made, std::ptr::null_mut()) } != 0).then_some(Self(made))
    }
    /// For the player and that one app, which may read and write. Windows apps run below every other program: without the
    /// last part the block could not be written from there.
    fn of_block(package: &str) -> Option<Self> {
        let player = identity(unsafe { windows_sys::Win32::System::Threading::GetCurrentProcess() }, windows_sys::Win32::Security::TokenUser)?;
        Self::new(&format!("D:P(A;;GA;;;{player})(A;;GA;;;SY)(A;;0x6;;;{package})S:(ML;;NW;;;LW)"))
    }
}

/// Lets Windows apps read and run this one file, Aster's own copy of the library, and nothing more. Who may write it
/// comes from its folder, as before.
fn open_to_apps(library: &Path) -> bool {
    use windows_sys::Win32::Security::{Authorization::{SetNamedSecurityInfoW, SE_FILE_OBJECT}, GetSecurityDescriptorDacl, DACL_SECURITY_INFORMATION, UNPROTECTED_DACL_SECURITY_INFORMATION};
    let Some(rights) = Rights::new("D:(A;;0x1200a9;;;S-1-15-2-1)(A;;0x1200a9;;;S-1-15-2-2)") else { return false };
    let (mut there, mut list, mut usual) = (0, std::ptr::null_mut(), 0);
    let error = unsafe {
        if GetSecurityDescriptorDacl(rights.0, &mut there, &mut list, &mut usual) == 0 || list.is_null() { return false; }
        SetNamedSecurityInfoW(wide(&library.to_string_lossy()).as_ptr(), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION | UNPROTECTED_DACL_SECURITY_INFORMATION,
            std::ptr::null_mut(), std::ptr::null_mut(), list, std::ptr::null())
    };
    if error != 0 { crate::log::warn(&format!("in game: the library could not be opened to Windows apps, os_error={error}")); }
    error == 0
}

// ---- The memory both sides see (in-game/in_game.h).

const MAGIC: u32 = 0x4754_5341;
const PROTOCOL: u32 = 4;
const FAULTED: &str = "the library failed in it";
const LINE: usize = 0;
const CARD: usize = 1;
const FIRST: u32 = 4096;
const ROOM: [u32; 2] = [1024 * 512 * 4, 1600 * 400 * 4];
const TOTAL: u32 = FIRST + ROOM[0] + ROOM[1];
fn place_of(which: usize) -> u32 { FIRST + ROOM[..which].iter().sum::<u32>() }

const IN_PLACE: i32 = 1;
const FRAMES: i32 = 2;
const LEFT: i32 = 3;
const FAULT: i32 = 4;

#[repr(C)]
struct Picture {
    seq: AtomicI32, visible: AtomicU32, width: AtomicU32, height: AtomicU32, radius: AtomicU32, across: AtomicI32, down: AtomicI32,
    margin_x: AtomicU32, margin_y: AtomicU32, offset: AtomicU32, room: AtomicU32, drawn: AtomicI32,
}

#[repr(C)]
struct Block {
    magic: AtomicU32, protocol: AtomicU32, bytes: AtomicU32, aster: AtomicU32,
    beat: AtomicI64,
    window: AtomicU64,
    dxgi_stamp: AtomicU32, dxgi_size: AtomicU32, methods: AtomicU32, asked_hz: AtomicI32,
    state: AtomicI32, reason: AtomicI32, width: AtomicI32, height: AtomicI32, frames: AtomicI32, occluded: AtomicI32,
    last: AtomicI64,
    cost: AtomicI64, worst: AtomicI64,
    drawn: AtomicI32, missed: AtomicI32,
    pictures: [Picture; 2],
    keep: AtomicI32, pace: AtomicI32, able: AtomicI32, full: AtomicI32, ready: AtomicI32, kept: AtomicI32,
    asks: AtomicI32, returned: AtomicI32, resizes: AtomicI32, effect: AtomicI32,
    api: AtomicI32,
    /// Direct3D 9: written and read by the library alone.
    nine: [AtomicU32; 6],
    turn: AtomicI32, period: AtomicI32, hdr: AtomicI32, known: AtomicI32, app: AtomicI32,
}
const _: () = assert!(std::mem::size_of::<Block>() == 288 && std::mem::offset_of!(Block, known) == 280 && std::mem::offset_of!(Block, app) == 284 && std::mem::offset_of!(Block, api) == 240 && std::mem::offset_of!(Block, pictures) == 104 && std::mem::offset_of!(Block, keep) == 200);

/// `app`: of a Windows app. What is written in the block is believed less there: it comes from inside a box.
struct Shared { mapping: usize, view: usize, app: bool }
impl Drop for Shared {
    fn drop(&mut self) {
        use windows_sys::Win32::{Foundation::CloseHandle, System::Memory::{UnmapViewOfFile, MEMORY_MAPPED_VIEW_ADDRESS}};
        // The game keeps its own view of it: without a beat it draws nothing more.
        self.block().beat.store(0, Ordering::Release);
        unsafe {
            UnmapViewOfFile(MEMORY_MAPPED_VIEW_ADDRESS { Value: self.view as *mut _ });
            CloseHandle(self.mapping as _);
        }
    }
}

impl Shared {
    fn new(name: &str) -> Option<Self> { Self::made(name, None) }
    fn of_game(pid: u32) -> Option<Self> {
        let package = package(pid);
        Self::made(&block_name(pid, package.as_deref()), package.as_deref())
    }
    /// Only a new one: a name somebody else already took is not used.
    fn made(name: &str, package: Option<&str>) -> Option<Self> {
        use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;
        use windows_sys::Win32::{Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, INVALID_HANDLE_VALUE},
            System::Memory::{CreateFileMappingW, MapViewOfFile, FILE_MAP_READ, FILE_MAP_WRITE, PAGE_READWRITE}};
        let name = wide(name);
        let rights = match package { Some(package) => Some(Rights::of_block(package)?), None => None };
        let given = rights.as_ref().map(|rights| SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: rights.0, bInheritHandle: 0 });
        let shared = unsafe {
            let mapping = CreateFileMappingW(INVALID_HANDLE_VALUE, given.as_ref().map_or(std::ptr::null(), std::ptr::from_ref), PAGE_READWRITE, 0, TOTAL, name.as_ptr());
            if mapping.is_null() { return None; }
            let view = if GetLastError() == ERROR_ALREADY_EXISTS { std::ptr::null_mut() }
                else { MapViewOfFile(mapping, FILE_MAP_READ | FILE_MAP_WRITE, 0, 0, 0).Value };
            if view.is_null() { CloseHandle(mapping); return None; }
            Self { mapping: mapping as usize, view: view as usize, app: package.is_some() }
        };
        let block = shared.block();
        block.app.store(package.is_some().into(), Ordering::Relaxed);
        block.protocol.store(PROTOCOL, Ordering::Relaxed);
        block.bytes.store(TOTAL, Ordering::Relaxed);
        block.aster.store(std::process::id(), Ordering::Relaxed);
        for (which, picture) in block.pictures.iter().enumerate() {
            picture.offset.store(place_of(which), Ordering::Relaxed);
            picture.room.store(ROOM[which], Ordering::Relaxed);
        }
        shared.beat();
        block.magic.store(MAGIC, Ordering::Release);
        Some(shared)
    }
    /// The one of a game the library is already in: Aster was closed or updated while it was running.
    fn again(pid: u32) -> Option<Self> {
        use windows_sys::Win32::{Foundation::CloseHandle, System::Memory::{MapViewOfFile, OpenFileMappingW, FILE_MAP_READ, FILE_MAP_WRITE}};
        let package = package(pid);
        let name = wide(&block_name(pid, package.as_deref()));
        let shared = unsafe {
            let mapping = OpenFileMappingW(FILE_MAP_READ | FILE_MAP_WRITE, 0, name.as_ptr());
            if mapping.is_null() { return None; }
            let view = MapViewOfFile(mapping, FILE_MAP_READ | FILE_MAP_WRITE, 0, 0, TOTAL as usize).Value;
            if view.is_null() { CloseHandle(mapping); return None; }
            Self { mapping: mapping as usize, view: view as usize, app: package.is_some() }
        };
        let block = shared.block();
        let same = block.magic.load(Ordering::Acquire) == MAGIC && block.protocol.load(Ordering::Relaxed) == PROTOCOL && block.bytes.load(Ordering::Relaxed) == TOTAL;
        if !same || !(IN_PLACE..=FRAMES).contains(&block.state.load(Ordering::Acquire)) { return None; }
        block.aster.store(std::process::id(), Ordering::Relaxed);
        block.turn.store(0, Ordering::Relaxed);
        // One that is kept stays so: let go for a moment, it could take the screen back for itself.
        block.keep.store(if shared.app { 0 } else if block.kept.load(Ordering::Acquire) == 1 { 1 } else { 2 }, Ordering::Relaxed);
        for which in [LINE, CARD] { shared.show(which, None); }
        shared.beat();
        Some(shared)
    }
    /// Zeroed by Windows, aligned to a page, larger than a block and all atomics: it is one from the first moment.
    fn block(&self) -> &Block { unsafe { &*(self.view as *const Block) } }
    fn beat(&self) {
        let now = unsafe { windows_sys::Win32::System::SystemInformation::GetTickCount64() };
        self.block().beat.store(now as i64, Ordering::Release);
    }
    /// Leaves a picture for the next frame, or takes it away. The number it will be known by.
    fn show(&self, which: usize, picture: Option<(&Pixels, Corner)>) -> i32 {
        let to = &self.block().pictures[which];
        let before = to.seq.load(Ordering::Relaxed);
        to.seq.store(before.wrapping_add(1) | 1, Ordering::Relaxed);
        fence(Ordering::SeqCst);
        to.visible.store(u32::from(picture.is_some()), Ordering::Relaxed);
        if let Some((pixels, corner)) = picture {
            to.width.store(pixels.width, Ordering::Relaxed);
            to.height.store(pixels.height, Ordering::Relaxed);
            to.radius.store(pixels.radius, Ordering::Relaxed);
            to.across.store(corner.across, Ordering::Relaxed);
            to.down.store(corner.down, Ordering::Relaxed);
            to.margin_x.store(corner.margin_x, Ordering::Relaxed);
            to.margin_y.store(corner.margin_y, Ordering::Relaxed);
            let room = (ROOM[which] / 4) as usize;
            if pixels.data.len() > room { to.visible.store(0, Ordering::Relaxed); }
            else {
                // Not where the block says it is: the game can write there, and Aster would write wherever it says.
                let at = self.view + place_of(which) as usize;
                unsafe { std::ptr::copy_nonoverlapping(pixels.data.as_ptr(), at as *mut u32, pixels.data.len()); }
            }
        }
        fence(Ordering::SeqCst);
        // Even, and never zero: that is a picture nobody made.
        let after = match (before.wrapping_add(1) | 1).wrapping_add(1) { 0 => 2, other => other };
        to.seq.store(after, Ordering::Release);
        after
    }
}

// ---- The pictures.

pub(crate) struct Pixels { pub(crate) width: u32, pub(crate) height: u32, pub(crate) radius: u32, pub(crate) data: Vec<u32> }
#[derive(Clone, Copy, Debug, PartialEq)]
struct Corner { across: i32, down: i32, margin_x: u32, margin_y: u32 }

pub(crate) const DARK: u32 = 0x17_18_1C;
pub(crate) const WHITE: u32 = 0xF5_F6_F8;
const GREY: u32 = 0xA9_AC_B4;

/// A drawing surface of Windows' own, with the player's own fonts: every language Aster speaks can be written on it.
pub(crate) struct Canvas { dc: windows_sys::Win32::Graphics::Gdi::HDC, bitmap: *mut std::ffi::c_void, before: *mut std::ffi::c_void, bits: *mut u32, width: i32, height: i32 }
impl Drop for Canvas {
    fn drop(&mut self) {
        use windows_sys::Win32::Graphics::Gdi::{DeleteDC, DeleteObject, SelectObject};
        unsafe { SelectObject(self.dc, self.before); DeleteObject(self.bitmap); DeleteDC(self.dc); }
    }
}

pub(crate) struct Font(*mut std::ffi::c_void);
impl Drop for Font { fn drop(&mut self) { unsafe { windows_sys::Win32::Graphics::Gdi::DeleteObject(self.0); } } }
impl Font {
    /// Grey edges, not coloured ones: those are made for a monitor's own pixels, not for a game's picture.
    pub(crate) fn new(name: &str, size: i32, weight: i32) -> Option<Self> {
        use windows_sys::Win32::Graphics::Gdi::{CreateFontW, ANTIALIASED_QUALITY, CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, OUT_TT_PRECIS};
        let name = wide(name);
        let font = unsafe { CreateFontW(-size, 0, 0, 0, weight, 0, 0, 0, DEFAULT_CHARSET as u32, OUT_TT_PRECIS as u32,
            CLIP_DEFAULT_PRECIS as u32, ANTIALIASED_QUALITY as u32, 0, name.as_ptr()) };
        (!font.is_null()).then_some(Self(font))
    }
}

impl Canvas {
    pub(crate) fn dc(&self) -> windows_sys::Win32::Graphics::Gdi::HDC { self.dc }
    pub(crate) fn width(&self) -> i32 { self.width }
    pub(crate) fn new(width: i32, height: i32) -> Option<Self> {
        use windows_sys::Win32::Graphics::Gdi::{CreateCompatibleDC, CreateDIBSection, DeleteDC, SelectObject, SetBkMode, BITMAPINFO,
            BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, TRANSPARENT};
        if width <= 0 || height <= 0 { return None; }
        unsafe {
            let dc = CreateCompatibleDC(std::ptr::null_mut());
            if dc.is_null() { return None; }
            let mut info: BITMAPINFO = std::mem::zeroed();
            info.bmiHeader = BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: width, biHeight: -height,
                biPlanes: 1, biBitCount: 32, biCompression: BI_RGB, ..std::mem::zeroed() };
            let mut bits = std::ptr::null_mut();
            let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
            if bitmap.is_null() || bits.is_null() { DeleteDC(dc); return None; }
            let before = SelectObject(dc, bitmap);
            SetBkMode(dc, TRANSPARENT as i32);
            let canvas = Self { dc, bitmap, before, bits: bits.cast(), width, height };
            canvas.pixels().fill(DARK);
            Some(canvas)
        }
    }
    #[allow(clippy::mut_from_ref)]
    pub(crate) fn pixels(&self) -> &mut [u32] {
        unsafe {
            windows_sys::Win32::Graphics::Gdi::GdiFlush();
            std::slice::from_raw_parts_mut(self.bits, (self.width * self.height) as usize)
        }
    }
    pub(crate) fn finish(self, radius: u32) -> Pixels {
        Pixels { width: self.width as u32, height: self.height as u32, radius, data: self.pixels().to_vec() }
    }
}

fn measure(dc: windows_sys::Win32::Graphics::Gdi::HDC, font: &Font, text: &str) -> (i32, i32) {
    use windows_sys::Win32::{Foundation::SIZE, Graphics::Gdi::{GetTextExtentPoint32W, SelectObject}};
    let text: Vec<u16> = text.encode_utf16().collect();
    let mut size = SIZE { cx: 0, cy: 0 };
    unsafe {
        let before = SelectObject(dc, font.0);
        GetTextExtentPoint32W(dc, text.as_ptr(), text.len() as i32, &mut size);
        SelectObject(dc, before);
    }
    (size.cx, size.cy)
}

/// On one line, with dots where it does not fit.
pub(crate) fn write(canvas: &Canvas, font: &Font, text: &str, colour: u32, at: (i32, i32), room: (i32, i32)) {
    use windows_sys::Win32::{Foundation::RECT, Graphics::Gdi::{DrawTextW, SelectObject, SetTextColor, DT_END_ELLIPSIS, DT_NOPREFIX, DT_SINGLELINE, DT_VCENTER}};
    // Nothing to write is a pointer to nowhere, and Windows would read it.
    if text.is_empty() { return; }
    let text: Vec<u16> = text.encode_utf16().collect();
    let mut place = RECT { left: at.0, top: at.1, right: at.0 + room.0, bottom: at.1 + room.1 };
    unsafe {
        let before = SelectObject(canvas.dc, font.0);
        SetTextColor(canvas.dc, (colour & 0xFF) << 16 | colour & 0xFF00 | colour >> 16 & 0xFF);
        DrawTextW(canvas.dc, text.as_ptr(), text.len() as i32, &mut place, DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX | DT_END_ELLIPSIS);
        SelectObject(canvas.dc, before);
    }
}

/// How large one unit of a 1080p screen is on this one.
pub(crate) fn unit(frame: u32, largest: f32) -> f32 { (frame as f32 / 1080.0).clamp(0.6, largest) }
pub(crate) fn sized(value: f32, unit: f32) -> i32 { (value * unit).round() as i32 }

/// An achievement: its picture, its name and what it is for.
fn card(title: &str, detail: &str, icon: Option<&image::DynamicImage>, frame: u32) -> Option<Pixels> {
    let unit = unit(frame, 2.8);
    let (big, small) = (Font::new("Segoe UI Semibold", sized(20.0, unit), 600)?, Font::new("Segoe UI", sized(16.0, unit), 400)?);
    let probe = Canvas::new(1, 1)?;
    let (pad, side, gap) = (sized(16.0, unit), sized(60.0, unit), sized(16.0, unit));
    let text = pad + side + gap;
    let wanted = measure(probe.dc, &big, title).0.max(measure(probe.dc, &small, detail).0) + 4;
    let width = (text + wanted + sized(22.0, unit)).clamp(sized(300.0, unit), sized(560.0, unit)).min(1600);
    let height = pad * 2 + side;
    let canvas = Canvas::new(width, height)?;
    match icon {
        Some(icon) => {
            let icon = crate::art_thumbs::scale(icon.clone(), side as u32, side as u32, true).into_rgba8();
            let to = canvas.pixels();
            for (x, y, pixel) in icon.enumerate_pixels() {
                let at = ((y as i32 + pad) * width + x as i32 + pad) as usize;
                let mix = |shift: u32, over: u8| {
                    let under = DARK >> shift & 0xFF;
                    ((under * (255 - u32::from(pixel[3])) + u32::from(over) * u32::from(pixel[3]) + 127) / 255) << shift
                };
                if let Some(spot) = to.get_mut(at) { *spot = mix(16, pixel[0]) | mix(8, pixel[1]) | mix(0, pixel[2]); }
            }
        }
        None => {
            // A full star, in the symbol font of both Windows 10 and 11.
            let symbols = Font::new("Segoe MDL2 Assets", sized(34.0, unit), 400)?;
            write(&canvas, &symbols, "\u{E735}", 0xF2_C1_4E, (pad + sized(13.0, unit), pad), (side, side));
        }
    }
    let room = width - text - sized(14.0, unit);
    if detail.is_empty() { write(&canvas, &big, title, WHITE, (text, pad), (room, side)); }
    else {
        write(&canvas, &big, title, WHITE, (text, pad), (room, sized(32.0, unit)));
        write(&canvas, &small, detail, GREY, (text, pad + sized(31.0, unit)), (room, sized(26.0, unit)));
    }
    Some(canvas.finish(sized(14.0, unit) as u32))
}

// ---- The numbers.

/// Frames per second between two readings of (frames, moment of the last one). None while there is nothing new, or
/// after a pause: the time the game stood still is not a slow frame.
fn rate(before: (i32, i64), now: (i32, i64), frequency: i64) -> Option<f64> {
    let (frames, ticks) = (now.0.wrapping_sub(before.0), now.1 - before.1);
    if frames <= 0 || ticks <= 0 || frequency <= 0 || before.1 == 0 { return None; }
    let seconds = ticks as f64 / frequency as f64;
    let fps = f64::from(frames) / seconds;
    (seconds < 3.0 && fps < 5000.0).then_some(fps)
}

// ---- The games it is in now.

#[derive(Clone, Copy, PartialEq)]
enum Way { Vulkan, Direct3d { pid: u32, birth: u64 } }

struct Session {
    serial: u64,
    id: String,
    program: String,
    way: Way,
    shared: Shared,
    began: Instant,
    /// How the program ended, and how long it had run.
    ended: Option<(Option<u32>, Duration)>,
    gone: Option<Instant>,
    trying: bool,
    reported: (i32, i32),
    read: Option<((i32, i64), Instant)>,
    /// The player turned the drawing off for this game while it was running.
    hidden: bool,
    /// Every reading of the frame rate, for the log.
    rates: Vec<u16>,
    told: Option<Instant>,
    /// Said once: the program never came to this library, or never showed it a frame.
    silent: bool,
    screen: Screen,
}

/// What is known of the screens of a game: the one it makes for itself, and the desktop's.
#[derive(Default)]
struct Screen {
    own: Option<Mode>,
    desktop: Option<Mode>,
    /// It should be kept, and nobody has written that down yet.
    wished: bool,
    noted: bool,
    since: Option<Instant>,
    ever: bool,
    /// Why it is not kept any more in this session.
    stopped: Option<&'static str>,
    told: (i32, i32, i32),
    asked: Vec<Instant>,
    alone: Option<Instant>,
    /// When the library had said its word.
    readied: Option<Instant>,
    /// The panel has already waited for it once.
    waited: Option<Instant>,
    /// Since when it has owned the screen, and whether it was taken from it once (in_game_turn.rs).
    owned: Option<Instant>,
    turned: bool,
    /// Its own screen is only remembered from another time, and it has not asked for it: it may be in a window now.
    changed: bool,
    /// When Windows was last asked whether the desktop is in HDR.
    hdr: Option<Instant>,
}

use crate::screen_truth::Mode;

/// How many refreshes of the desktop make one of the game's own screen: a game that runs at the pace of a screen at 60
/// would run twice as fast on one at 120. Where no whole number does, as 60 on 144, one, and how long its own lasts in
/// microseconds. None for a screen no game has.
fn kept_pace(desktop: Mode, own: Mode) -> Option<(i32, i32)> {
    if own.width < 320 || own.height < 200 || own.hz < 20 || desktop.hz < 20 { return None; }
    let pace = (f64::from(desktop.hz) / f64::from(own.hz)).round() as u32;
    // 59 and 60 are the same screen, said in two ways.
    Some(if (1..=4).contains(&pace) && (own.hz * pace).abs_diff(desktop.hz) <= pace.max(2) { (pace as i32, 0) } else { (1, (1_000_000 / own.hz) as i32) })
}

/// The mean, and what the worst hundredth of the readings stayed under.
fn summary(rates: &[u16]) -> Option<(f64, u16)> {
    let mut sorted = rates.to_vec();
    sorted.sort_unstable();
    let low = *sorted.get(sorted.len() / 100)?;
    Some((sorted.iter().map(|rate| f64::from(*rate)).sum::<f64>() / sorted.len() as f64, low))
}

/// What the library accepts (in-game/shared.c).
#[cfg(test)]
pub(crate) fn fits(picture: &Pixels) -> bool {
    picture.data.len() * 4 <= ROOM[LINE] as usize && picture.width <= 2048 && picture.height <= 512 && picture.radius <= 48 && picture.radius * 2 <= picture.width.min(picture.height)
}

static SESSIONS: Mutex<Vec<Session>> = Mutex::new(Vec::new());
static SERIAL: AtomicU64 = AtomicU64::new(1);

fn sessions() -> std::sync::MutexGuard<'static, Vec<Session>> { SESSIONS.lock().unwrap_or_else(|error| error.into_inner()) }

pub(crate) fn ticks() -> i64 { let mut now = 0; unsafe { windows_sys::Win32::System::Performance::QueryPerformanceCounter(&mut now) }; now }
pub(crate) fn frequency() -> i64 { let mut found = 0; unsafe { windows_sys::Win32::System::Performance::QueryPerformanceFrequency(&mut found) }; found }

impl Session {
    fn new(id: &str, program: &str, way: Way, shared: Shared) -> Self {
        // What the library counted for an earlier Aster is not news.
        let load = |value: &AtomicI32| value.load(Ordering::Acquire);
        let told = (load(&shared.block().asks), load(&shared.block().returned), load(&shared.block().kept));
        Self { serial: SERIAL.fetch_add(1, Ordering::Relaxed), id: id.to_owned(), program: program.to_ascii_lowercase(), way, shared, began: Instant::now(),
            ended: None, gone: None, trying: true, reported: (0, 0), read: None,
            hidden: false, rates: Vec::new(), told: None, silent: false, screen: Screen { told, ..Screen::default() } }
    }
    fn window(&self) -> HWND { self.shared.block().window.load(Ordering::Acquire) as usize as HWND }

    /// Keeps the game's screen, or lets it go. Some(window) when a window is left that nobody makes full screen.
    fn screen_tick(&mut self, allowed: bool) -> Option<(isize, u32)> {
        let Way::Direct3d { pid, .. } = self.way else { return None };
        let block = self.shared.block();
        // A Windows app never owns the screen as other games do: there is nothing to keep it from.
        if self.shared.app || block.able.load(Ordering::Acquire) == 0 { return None; }
        let load = |value: &AtomicI32| value.load(Ordering::Acquire);
        let (full, kept) = (load(&block.full) == 1, load(&block.kept));
        let window = self.window();
        let front = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() } == window;
        let screen = &mut self.screen;
        if let Some((now, saved)) = crate::screen_truth::modes(window) {
            if full && front {
                // Only while it shows frames: after a sleep the desktop is back, and the game has not said yet that it lost the screen.
                if screen.own.is_none() || ticks() - block.last.load(Ordering::Acquire) < frequency() / 2 { screen.own = Some(now); screen.desktop.get_or_insert(saved); }
            }
            else if !full || Some(now) != screen.own { screen.desktop = Some(now); }
        }
        // Chosen in the game's own settings while it is kept: it never reaches the screen, it can only be heard here.
        let hz = load(&block.asked_hz);
        // Only for a picture the library does not keep on any desktop: a window shows it whole on one that is in HDR.
        if (load(&block.ready) < 0 || load(&block.hdr) != 0) && screen.hdr.is_none_or(|at| at.elapsed() > Duration::from_secs(2)) {
            screen.hdr = Some(Instant::now());
            block.hdr.store(crate::display_modes::hdr_on(window as isize).into(), Ordering::Release);
        }
        if !full && hz > 1 { if let Some(own) = screen.own.as_mut() { own.hz = hz as u32; } }
        let pace = screen.own.zip(screen.desktop).map(|(own, desktop)| kept_pace(desktop, own));
        let (asks, returned) = (load(&block.asks), load(&block.returned));
        if asks != screen.told.0 {
            for _ in 0..asks.wrapping_sub(screen.told.0).clamp(0, 16) { screen.asked.push(Instant::now()); }
            screen.asked.retain(|at| at.elapsed() < Duration::from_secs(3));
        }
        // After a sleep the screen comes back in steps, and a game may ask for it at each: that says nothing of the rest.
        if screen.stopped.is_none() && !crate::system::woke_lately() {
            if returned != screen.told.1 { screen.stopped = Some("exclusive returned without a request"); }
            else if screen.asked.len() > 6 { screen.stopped = Some("it keeps asking"); }
            if let Some(why) = screen.stopped { crate::log::info(&format!("in game: {} keep-out off reason={why}", self.id)); }
        }
        if (asks, returned, kept) != screen.told {
            screen.told = (asks, returned, kept);
            let say = |mode: Option<Mode>| mode.map_or_else(|| "unknown".to_owned(), |mode| mode.to_string());
            crate::log::info(&format!("in game: {} api={} kept={kept} asks={asks} returned={returned} resizes={} occluded={} own={} desktop={} pace={} effect={} frame={}x{}", self.id, load(&block.api),
                load(&block.resizes), load(&block.occluded), say(screen.own), say(screen.desktop), load(&block.pace), load(&block.effect), load(&block.width), load(&block.height)));
        }
        let wanted = allowed && ON.load(Ordering::Acquire) && screen.stopped.is_none();
        screen.wished = wanted && !screen.noted && matches!(pace, Some(Some(_)));
        let keep = match pace {
            _ if !wanted => 0,
            Some(Some((pace, period))) if screen.noted => {
                block.period.store(period, Ordering::Release);
                block.pace.store(pace, Ordering::Release);
                1
            }
            Some(None) => 0,
            _ if kept == 1 => 1,
            _ => 2,
        };
        if block.keep.swap(keep, Ordering::AcqRel) != keep { crate::log::info(&format!("in game: {} keep={keep}", self.id)); }
        if full && front { screen.owned.get_or_insert_with(Instant::now); }
        if kept == 1 { screen.ever = true; screen.since.get_or_insert_with(Instant::now); } else { screen.since = None; }
        if keep != 1 || kept != 0 || full || !front { screen.alone = None; return None; }
        // In front, in a window, and not kept after all: Aster makes it full screen as it does with the others.
        let since = *screen.alone.get_or_insert_with(Instant::now);
        // What is only remembered moves no window, and is forgotten if the game does not ask for its screen any more.
        if screen.owned.is_none() && !screen.ever {
            screen.changed = since.elapsed() > UNKEPT_GRACE * 7;
            return None;
        }
        // Asked again for a few seconds: gaming_mode.rs first wants to see it out of its own full screen for a while.
        (since.elapsed() > UNKEPT_GRACE && since.elapsed() < UNKEPT_GRACE * 4).then_some((window as isize, pid))
    }

    /// It has just started, on a screen of its own: the moment to take it away once.
    fn wants_turn(&self, when: std::ops::Range<u64>) -> bool {
        if !self.starting() { return false; }
        let block = self.shared.block();
        let load = |value: &AtomicI32| value.load(Ordering::Acquire);
        !self.screen.turned && load(&block.keep) == 1 && load(&block.kept) == 0 && load(&block.full) == 1 && load(&block.ready) == 0
            && self.screen.owned.is_some_and(|since| when.contains(&(since.elapsed().as_millis() as u64)))
            && unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() } == self.window()
    }

    /// The library can come in late, with the player already in the middle of the game.
    fn starting(&self) -> bool {
        matches!(self.way, Way::Direct3d { birth, .. } if crate::launch_curtain::filetime_now().saturating_sub(birth) <= STARTING)
    }

    /// Whether it has a picture as large as the screen. Already behind the panel, so that it is there when the game
    /// comes back; and until the window fills the screen, once the game is let go. Andrea, 28 Dec (Revelations): after
    /// its first video the game went to a window by itself; the picture left at once, and Windows' frame was there until
    /// the window was made full screen. The picture goes by itself when the window fills the screen (in_game_picture.rs).
    fn pictured(&self) -> bool {
        let block = self.shared.block();
        let load = |value: &AtomicI32| value.load(Ordering::Acquire);
        !self.shared.app && (load(&block.kept) != 0 || load(&block.keep) == 1 && load(&block.ready) == 1 && load(&block.full) == 0
            && (self.screen.owned.is_some() || self.screen.ever) && self.screen.alone.is_none_or(|since| since.elapsed() < UNKEPT_GRACE * 4))
    }

    /// Whether its window is Aster's to show, or is about to be: nobody else gives it another size.
    fn spared(&self) -> bool {
        let block = self.shared.block();
        !self.shared.app && (block.kept.load(Ordering::Acquire) == 1
            // One that is only remembered is a window as any other until it asks for its screen.
            || block.keep.load(Ordering::Acquire) == 1 && (self.screen.owned.is_some() || self.screen.ever) && self.screen.alone.is_none_or(|since| since.elapsed() < UNKEPT_GRACE))
    }
    fn state(&self) -> (i32, i32) {
        let block = self.shared.block();
        (block.state.load(Ordering::Acquire), block.reason.load(Ordering::Acquire))
    }
    /// Frames are passing now, and can be drawn on.
    fn drawing(&self) -> bool {
        let last = self.shared.block().last.load(Ordering::Acquire);
        self.state() == (FRAMES, 0) && last > 0 && ticks() - last < frequency()
    }
    fn frame(&self) -> u32 { self.shared.block().height.load(Ordering::Acquire).clamp(0, 16_384) as u32 }

    fn way(&self) -> &'static str { if self.way == Way::Vulkan { "Vulkan" } else { "Direct3D" } }

    /// What there is to judge this by, in one line of the log.
    fn report(&self) {
        let block = self.shared.block();
        let count = |counter: &AtomicI32| counter.load(Ordering::Acquire) as u32;
        let micros = |ticks: i64| ticks as f64 * 1e6 / frequency().max(1) as f64;
        let (drawn, missed) = (count(&block.drawn), count(&block.missed));
        let (mean, low) = summary(&self.rates).map_or((0.0, 0), |(mean, low)| (mean, low));
        crate::log::info(&format!("in game report: {} program={} {} state={:?} frame={}x{} minutes={} frames={} drawn={drawn} missed={missed} \
            fps_mean={mean:.1} fps_low={low} cost_us_mean={:.1} cost_us_worst={:.0}", self.id, self.program, self.way(), self.state(),
            block.width.load(Ordering::Relaxed), block.height.load(Ordering::Relaxed), self.began.elapsed().as_secs() / 60, count(&block.frames),
            micros(block.cost.load(Ordering::Acquire)) / f64::from((drawn + missed).max(1)), micros(block.worst.load(Ordering::Acquire))));
    }

    fn hide(&mut self) {
        for which in [LINE, CARD] { self.shared.show(which, None); }
        self.read = None;
    }

    fn tick(&mut self, off: bool) {
        self.shared.beat();
        let state = self.state();
        if state != self.reported {
            self.reported = state;
            let block = self.shared.block();
            crate::log::info(&format!("in game: {} {} state={} reason={} frame={}x{} after_s={}", self.id, self.way(), state.0, state.1, block.width.load(Ordering::Relaxed),
                block.height.load(Ordering::Relaxed), self.began.elapsed().as_secs()));
        }
        if !self.silent && state.0 < FRAMES && self.began.elapsed() > Duration::from_secs(45) {
            self.silent = true;
            crate::log::info(&format!("in game: {} program={} {}", self.id, self.program,
                if state.0 == 0 { "never came to the library: it does not draw with Vulkan, or Vulkan went on without it" } else { "has shown no frame yet" }));
        }
        if off != self.hidden {
            self.hidden = off;
            self.hide();
            crate::log::info(&format!("in game: {} hidden={off} by its own switch", self.id));
        }
        if off || self.read.is_some_and(|(_, at)| at.elapsed() < READING) { return; }
        if self.told.get_or_insert_with(Instant::now).elapsed() > REPORT { self.told = Some(Instant::now()); self.report(); }
        let block = self.shared.block();
        let now = (block.frames.load(Ordering::Acquire), block.last.load(Ordering::Acquire));
        let before = self.read.replace((now, Instant::now()));
        let Some(fps) = before.and_then(|(before, _)| rate(before, now, frequency())) else { return };
        if self.rates.len() < 100_000 { self.rates.push(fps.round() as u16); }
    }
}

/// What the library has to say about the game in front, for the performance overlay.
/// `can`: it draws there, also while the game shows no frame for a while; `draws`: frames are passing now.
pub(crate) struct Inside { pub(crate) serial: u64, pub(crate) can: bool, pub(crate) draws: bool, pub(crate) height: u32, pub(crate) frames: i32, pub(crate) last: i64 }

/// None where it is not in this game, or the player turned it off there.
pub(crate) fn inside(id: &str, pid: u32) -> Option<Inside> {
    // Asked before the sessions are held: `hides_others` looks among them too.
    let taken = exclusive() && crate::screen_truth::hides_others(unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() });
    let sessions = sessions();
    // The newest: that of an emulator closed a moment ago may still be there.
    let session = sessions.iter().rev().find(|session| !session.hidden && match session.way { Way::Vulkan => session.id == id, Way::Direct3d { pid: own, .. } => own == pid })?;
    let block = session.shared.block();
    // In the game's own picture only where no window can be seen (Andrea, 28 Dec: a graph that moves with the screen, a
    // background that can be seen through). A window over the game does both, is as sharp as the screen, and costs the game
    // nothing; also over the picture of Lossless Scaling, which would enlarge what is drawn here and make frames of it.
    let full = block.full.load(Ordering::Acquire) == 1;
    let own = (session.way == Way::Vulkan || !session.pictured()) && (full || taken && !crate::lossless_scaling::scales(id));
    Some(Inside { serial: session.serial, can: session.state() == (FRAMES, 0) && own, draws: session.drawing() && own, height: session.frame(),
        frames: block.frames.load(Ordering::Acquire), last: block.last.load(Ordering::Acquire) })
}

/// Which Direct3D the program shows its frames with, once the library has seen one.
pub(crate) fn api(pid: u32) -> Option<i32> {
    let sessions = sessions();
    let session = sessions.iter().find(|session| matches!(session.way, Way::Direct3d { pid: own, .. } if own == pid))?;
    Some(session.shared.block().api.load(Ordering::Acquire)).filter(|api| *api != 0)
}

/// The performance overlay in the game's own picture, in the top left corner, or away from it.
pub(crate) fn draw(serial: u64, picture: Option<(&Pixels, u32)>) {
    if let Some(session) = sessions().iter().find(|session| session.serial == serial) {
        session.shared.show(LINE, picture.filter(|_| !session.hidden).map(|(pixels, margin)| (pixels, Corner { across: -1, down: -1, margin_x: margin, margin_y: margin })));
    }
}

fn beat() { for session in sessions().iter() { session.shared.beat(); } }

/// One thread, only while the switch is on: it looks for a game to draw in and keeps the numbers true.
fn work(app: &AppHandle) {
    static WORKING: AtomicBool = AtomicBool::new(false);
    if WORKING.swap(true, Ordering::AcqRel) { return; }
    let app = app.clone();
    let started = std::thread::Builder::new().name("Aster in games".into()).spawn(move || {
        let mut seen = Seen::default();
        while ON.load(Ordering::Acquire) {
            let busy = !sessions().is_empty();
            if busy {
                // Asked before the sessions are held: two locks are never taken in two orders.
                let ids: Vec<String> = sessions().iter().map(|session| session.id.clone()).collect();
                let off: Vec<String> = ids.into_iter().filter(|id| left_out(&app, id)).collect();
                for session in sessions().iter_mut() { let off = off.contains(&session.id); session.tick(off); }
                screens(&app, &off);
                going_well(&app);
                left_behind(&app);
            }
            look_for_game(&app, &mut seen);
            let covered = crate::launch_curtain::covered();
            std::thread::sleep(if covered.as_ref().is_some_and(|(id, _)| hurried(&app, id)) { QUICK }
                else if covered.is_none() && sessions().is_empty() { REST } else { TICK });
        }
        for session in sessions().iter_mut() {
            session.report();
            session.hide();
            session.shared.block().keep.store(0, Ordering::Release);
            session.shared.block().beat.store(0, Ordering::Release);
        }
        WORKING.store(false, Ordering::Release);
        // Turned on again while this one was leaving.
        if ON.load(Ordering::Acquire) { work(&app); }
    });
    if started.is_err() { WORKING.store(false, Ordering::Release); }
}

/// The games that own the screen, or did.
fn screens(app: &AppHandle, off: &[String]) {
    let ids: Vec<String> = sessions().iter().filter(|session| session.way != Way::Vulkan).map(|session| session.id.clone()).collect();
    if ids.is_empty() { return; }
    // Asked before the sessions are held, as above.
    let (unkept, unturned) = book(app, |book| (book.unkept.clone(), book.unturned.clone()));
    let allowed: Vec<String> = ids.into_iter().filter(|id| !off.contains(id) && !unkept.contains(id)).collect();
    let (mut wished, mut well, mut alone, mut pictures, mut turns) = (Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let (held, mut changed) = (held(), Vec::new());
    for session in sessions().iter_mut() {
        alone.extend(session.screen_tick(allowed.contains(&session.id)));
        if session.screen.wished { wished.push(session.id.clone()); }
        if session.pictured() { pictures.push(session.serial); }
        if session.screen.changed { session.screen.changed = false; session.screen.own = None; changed.push(session.id.clone()); }
        if session.wants_turn(if held.as_ref() == Some(&session.id) { TURN_COVERED } else { TURN }) && !unturned.contains(&session.id) { turns.push((session.serial, session.window() as isize, session.id.clone())); }
        if session.screen.since.is_some_and(|since| since.elapsed() > GOING_WELL) { well.push((session.id.clone(), session.screen.own)); }
    }
    for id in wished {
        book(app, |book| if ON.load(Ordering::Acquire) { book.keeping = Some(id.clone()); });
        for session in sessions().iter_mut().filter(|session| session.id == id) { session.screen.noted = true; }
    }
    if !well.is_empty() {
        book(app, |book| {
            if let Some(id) = book.keeping.take_if(|id| well.iter().any(|(well, _)| well == id)) { book.strikes.remove(&format!("kept:{id}")); }
            for (id, own) in well { if let Some(own) = own { book.own.insert(id, [own.width, own.height, own.hz]); } }
        });
    }
    for id in changed { book(app, |book| book.own.remove(&id)); }
    for serial in pictures { crate::in_game_picture::show(serial); }
    for (serial, window, id) in turns {
        // Under the launch window, or once the launch is over: never in the moment between the two, with the game just shown.
        let cover = crate::launch_curtain::covered().filter(|(covered, _)| *covered == id && held.as_ref() == Some(&id)).map(|(_, window)| window);
        if crate::guide::presented() || crate::panel_hold::active() || cover.is_none() && crate::launch_curtain::watching(&id) { continue; }
        for session in sessions().iter_mut().filter(|session| session.serial == serial) { session.screen.turned = true; }
        let app = app.clone();
        crate::in_game_turn::take(serial, window, cover, move |done| {
            crate::log::info(&format!("in game: {id} taken off its own screen as it starts: {}", match done { Ok(took) => format!("kept, ms={}", took.as_millis()), Err(why) => why.to_owned() }));
            // Only what the game itself did: a slow moment or another window says nothing about the next time.
            if !crate::system::woke_lately() && matches!(done, Err("the game did not let the screen go" | "its picture has more than eight bits" | "the game did not ask for the screen again")) {
                book(&app, |book| book.unturned.insert(id));
            }
        });
    }
    for (window, pid) in alone { crate::gaming_mode::fit_now(window, pid, true); }
}

// ---- Under the launch window: the game is shown once, as it will stay.

/// A game that owns the screen as Windows has it: nothing else can be seen, not even the launch window.
pub(crate) fn exclusive() -> bool {
    use windows_sys::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_RUNNING_D3D_FULL_SCREEN};
    let mut state = 0;
    unsafe { SHQueryUserNotificationState(&mut state) == 0 && state == QUNS_RUNNING_D3D_FULL_SCREEN }
}

/// Whether Aster would keep this game, as far as the player and the times before say.
fn may_keep(app: &AppHandle, id: &str) -> bool {
    !book(app, |book| book.out.contains(id) || book.unkept.contains(id)) && !left_out(app, id)
}

/// The own screen of a game that has been kept before.
fn remembered(app: &AppHandle, id: &str) -> Option<Mode> {
    book(app, |book| book.own.get(id).copied()).filter(|_| may_keep(app, id)).map(|[width, height, hz]| Mode { width, height, hz })
}

/// The game has put the TV in a size of its own. Windows does not always call that its full screen: LEGO Indiana Jones 2 at
/// 1024x768 was shown like that, and taken off its own screen three seconds later, in front of the player (Andrea, 28 Dec).
fn switched(window: HWND) -> bool {
    // A stream may set a size of its own without saving it.
    !window.is_null() && crate::launch_curtain::covers_its_monitor(window)
        && crate::screen_truth::modes(window).is_some_and(|(now, saved)| (now.width, now.height) != (saved.width, saved.height))
        && !crate::gaming_mode::streaming_session()
}

/// Under its launch window every moment counts for a game that has the screen, or is about to ask for it. The others wait as ever.
fn hurried(app: &AppHandle, id: &str) -> bool {
    remembered(app, id).is_some()
        || (exclusive() || switched(unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() })) && may_keep(app, id)
}

/// How long the launch window stays for a game that asked for its screen the other times and has not done it yet, and for one
/// that is being kept: the turn takes one to two seconds, the picture under one.
const COMING: Duration = Duration::from_millis(1500);
const WORKING: Duration = Duration::from_secs(8);

#[derive(Clone, Copy, Debug, PartialEq)]
enum Step { Never, Coming, Working, Turning, Ready }

fn stays(step: Step, waited: Duration) -> bool {
    match step {
        Step::Never | Step::Ready => false,
        Step::Coming => waited < COMING,
        Step::Working => waited < WORKING,
        // It has shorter limits of its own, and in the middle of it there is nothing to show.
        Step::Turning => waited < WORKING * 2,
    }
}

/// The launch window that is waiting: whose, since when, when it last asked, and whether it has had its answer.
#[derive(Clone)]
struct Wait { serial: u64, id: String, since: Instant, last: Instant, over: bool }
static WAIT: Mutex<Option<Wait>> = Mutex::new(None);
/// The program the library is going into: every check has said yes. And the last one it stayed out of.
static ENTERING: AtomicU32 = AtomicU32::new(0);
static LEFT_OUT: AtomicU32 = AtomicU32::new(0);

/// Aster Vision is on for this game: the launch window goes by what the game shows.
pub(crate) fn leads(app: &AppHandle, id: &str) -> bool {
    ON.load(Ordering::Acquire) && !crate::launcher::compositor_off_now(app, id) && crate::eternal::aster_guards::aster_vision_now(app, id)
}

/// The game whose launch window is waiting this very moment.
fn held() -> Option<String> {
    WAIT.lock().unwrap_or_else(|error| error.into_inner()).as_ref().filter(|wait| !wait.over && wait.last.elapsed() < Duration::from_millis(300)).map(|wait| wait.id.clone())
}

/// Asked by the launch window when everything else is ready: true while the game is about to be kept and its picture is
/// not there yet. As gamescope does, what was on the screen stays until the new picture is whole. A game Aster stays out of
/// is never waited for, and after one «no» there is no other wait in the same launch, unless the launch window stays anyway
/// for a game that has shown nothing yet (`unseen`).
pub(crate) fn unready(app: &AppHandle, serial: u64, id: &str, pid: u32, window: HWND, unseen: bool) -> bool {
    if !ON.load(Ordering::Acquire) { return false; }
    let now = Instant::now();
    let mut wait = WAIT.lock().unwrap_or_else(|error| error.into_inner()).clone().filter(|wait| wait.serial == serial)
        .unwrap_or_else(|| Wait { serial, id: id.to_owned(), since: now, last: now, over: false });
    if wait.over { return false; }
    let step = if may_keep(app, id) { step(app, id, pid, window) } else { Step::Never };
    wait.last = now;
    // The game can still ask for its screen while the launch window is there for the picture.
    if unseen && step == Step::Never {
        wait.since = now;
        *WAIT.lock().unwrap_or_else(|error| error.into_inner()) = Some(wait);
        return false;
    }
    wait.over = !stays(step, wait.since.elapsed());
    // An emulator that does not draw with Vulkan any more: not waited for the next time.
    if wait.over && step == Step::Working { book(app, |book| book.framed.remove(id)); }
    if wait.over && step != Step::Never { crate::log::info(&format!("in game: {id} launch window waited ms={} until={step:?}", wait.since.elapsed().as_millis())); }
    let over = wait.over;
    *WAIT.lock().unwrap_or_else(|error| error.into_inner()) = Some(wait);
    !over
}

fn step(app: &AppHandle, id: &str, pid: u32, window: HWND) -> Step {
    if crate::in_game_turn::under_way() { return Step::Turning; }
    let remembered = remembered(app, id).is_some();
    let (unturned, framed) = book(app, |book| (book.unturned.contains(id), book.framed.contains(id)));
    let sessions = sessions();
    if let Some(session) = sessions.iter().rev().find(|session| session.way == Way::Vulkan && session.id == id) { return first_frame(framed, session.state().0); }
    let Some(session) = sessions.iter().rev().find(|session| matches!(session.way, Way::Direct3d { pid: own, .. } if own == pid)) else {
        // One that neither has the screen nor is known to ask for it is shown as it is, whatever the library is doing: Hogwarts
        // Legacy, still loading, kept it at the door for five seconds with the picture there (Andrea, 28 Dec).
        return if !(remembered || exclusive() || switched(window)) { Step::Never }
            else if ENTERING.load(Ordering::Acquire) == pid { Step::Working }
            else if LEFT_OUT.load(Ordering::Acquire) != pid { Step::Coming } else { Step::Never };
    };
    let block = session.shared.block();
    let load = |value: &AtomicI32| value.load(Ordering::Acquire);
    // A game in HDR is a «no» only until the library hears that the desktop is in HDR too (screen_tick), and has shown it a frame.
    let refused = load(&block.ready) < 0 && session.screen.hdr.is_some_and(|at| at.elapsed() > TICK);
    if load(&block.keep) == 0 || refused || load(&block.state) == LEFT || session.screen.stopped.is_some() { return Step::Never; }
    if load(&block.kept) == 1 { return if crate::in_game_picture::steady(session.serial, window, session.screen.since) { Step::Ready } else { Step::Working }; }
    // Until it has seen a few frames the library cannot say whose the screen is; with Direct3D 8 it asks Windows again half a
    // second later. Not for long: some games have these libraries and show their frames another way.
    let inside = session.began.elapsed();
    let early = inside < COMING * 2 && (load(&block.frames) < 3 || load(&block.api) == 8 && inside < Duration::from_millis(700));
    if load(&block.full) == 1 || exclusive() || early && switched(window) { return if session.screen.turned || unturned || !session.starting() { Step::Never } else { Step::Working }; }
    if remembered && !session.screen.turned { Step::Coming } else { Step::Never }
}

/// An emulator has a loading screen of its own before the game's first frame (Eden, two seconds and a half).
fn first_frame(framed: bool, state: i32) -> Step {
    if !framed || state > FRAMES { Step::Never } else if state == FRAMES { Step::Ready } else { Step::Working }
}

/// Where the library is with its screen, for in_game_turn.rs. None once the session is over.
pub(crate) struct Turn { pub(crate) asked: i32, pub(crate) full: bool, pub(crate) ready: i32, pub(crate) kept: bool }

pub(crate) fn turn(serial: u64) -> Option<Turn> {
    let sessions = sessions();
    let block = sessions.iter().find(|session| session.serial == serial)?.shared.block();
    let load = |value: &AtomicI32| value.load(Ordering::Acquire);
    Some(Turn { asked: load(&block.turn), full: load(&block.full) == 1, ready: load(&block.ready), kept: load(&block.kept) == 1 })
}

pub(crate) fn ask_turn(serial: u64) -> bool {
    sessions().iter().find(|session| session.serial == serial).map(|session| session.shared.block().turn.store(1, Ordering::Release)).is_some()
}

/// A game kept out of exclusive fullscreen, for its picture. None once it is over.
pub(crate) struct Kept { pub(crate) window: isize, pub(crate) pid: u32, pub(crate) id: String }

pub(crate) fn kept(serial: u64) -> Option<Kept> {
    let sessions = sessions();
    let session = sessions.iter().find(|session| session.serial == serial && session.pictured())?;
    let Way::Direct3d { pid, .. } = session.way else { return None };
    Some(Kept { window: session.window() as isize, pid, id: session.id.clone() })
}

/// Its picture cannot be shown as it should: the game fills the screen by itself.
pub(crate) fn give_up(serial: u64, why: &'static str) {
    if let Some(session) = sessions().iter_mut().find(|session| session.serial == serial) {
        session.screen.stopped = Some(why);
        session.shared.block().keep.store(0, Ordering::Release);
        crate::log::info(&format!("in game: {} keep-out off reason={why}", session.id));
    }
}

/// Whether this window is one Aster shows as large as the screen while it keeps its own size.
pub(crate) fn kept_window(window: HWND) -> bool {
    ON.load(Ordering::Acquire) && !window.is_null()
        && sessions().iter().any(|session| session.way != Way::Vulkan && session.window() == window && session.spared())
}

/// The game under the panel is still leaving the screen: the library in it has a word to say to Windows first, which it
/// can only say with a frame. Asked for once: a game that shows none behind the panel is not waited for again.
pub(crate) fn settling(pid: u32) -> bool {
    if !ON.load(Ordering::Acquire) { return false; }
    let mut sessions = sessions();
    let Some(session) = sessions.iter_mut().find(|session| matches!(session.way, Way::Direct3d { pid: own, .. } if own == pid)) else { return false };
    let block = session.shared.block();
    if block.keep.load(Ordering::Acquire) != 1 || block.kept.load(Ordering::Acquire) != 0 { return false; }
    match block.ready.load(Ordering::Acquire) {
        0 => {}
        // A moment more: its window is taking its own size.
        1 => return session.screen.readied.get_or_insert_with(Instant::now).elapsed() < Duration::from_millis(150),
        _ => return false,
    }
    session.screen.waited.get_or_insert_with(Instant::now).elapsed() < Duration::from_secs(3)
}

/// Aster is closing: the games it keeps fill the screen by themselves.
pub(crate) fn leave(app: &AppHandle) {
    // First of all: the thread that keeps the numbers would write both again.
    ON.store(false, Ordering::Release);
    for session in sessions().iter() {
        session.shared.block().keep.store(0, Ordering::Release);
        session.shared.block().beat.store(0, Ordering::Release);
    }
    // Closed on purpose: nothing went wrong.
    book(app, |book| { book.keeping = None; book.trying = None; });
}

/// The library has been in the game for a while: its note goes.
fn going_well(app: &AppHandle) {
    let mut done = Vec::new();
    for session in sessions().iter_mut().filter(|session| session.trying && session.began.elapsed() > GOING_WELL) {
        session.trying = false;
        done.push((session.id.clone(), session.way == Way::Vulkan && session.state().0 == FRAMES));
    }
    for (id, framed) in done {
        book(app, |book| {
            book.tried(&id);
            if framed { book.framed.insert(id.clone()); }
            book.known.insert(id);
        });
    }
}

/// The library stopped by itself in a game, or a game ended and nobody told.
fn left_behind(app: &AppHandle) {
    let mut gone = Vec::new();
    sessions().retain_mut(|session| {
        let state = session.state();
        let dead = matches!(session.way, Way::Direct3d { pid, birth } if crate::launch_curtain::live_process_creation(pid) != Some(birth));
        let stopped = state.0 == LEFT && session.way != Way::Vulkan;
        // A game that is gone waits a moment for `after_session`, which knows how it ended.
        let forgotten = dead && session.gone.get_or_insert_with(Instant::now).elapsed() > Duration::from_secs(60);
        if stopped || forgotten { session.report(); gone.push((session.id.clone(), state.1)); }
        !(stopped || forgotten)
    });
    for (id, reason) in gone {
        crate::log::info(&format!("in game: {id} left, reason={reason}"));
        book(app, |book| {
            book.tried(&id);
            if reason == FAULT { book.leave(&id); }
        });
    }
}

// ---- How a game ended.

/// An error status of Windows, or a breakpoint: not Ctrl+C or a closed console, and not the small codes programs end with.
fn crash(code: Option<u32>) -> bool {
    code.is_some_and(|code| code == 0x8000_0003 || (0xC000_0000..0xD000_0000).contains(&code) && code != 0xC000_013A)
}
/// A C++ error nobody caught. Eden ends with it when the graphics card has no memory left, never when the player leaves
/// it. Other programs can cause that too: a strike, and never out at once.
const UNCAUGHT: u32 = 0xE06D_7363;
const AT_START: Duration = Duration::from_secs(30);

#[derive(Debug, PartialEq)]
enum Verdict { Fine, Strike, Out }

fn verdict(code: Option<u32>, lasted: Duration, closed_by_aster: bool) -> Verdict {
    if !closed_by_aster && code == Some(UNCAUGHT) { return Verdict::Strike; }
    if closed_by_aster || !crash(code) { Verdict::Fine } else if lasted < TOO_SOON { Verdict::Out } else { Verdict::Strike }
}

fn conclude(app: &AppHandle, serial: u64, code: Option<u32>, closed_by_aster: bool) {
    let session = {
        let mut sessions = sessions();
        let Some(at) = sessions.iter().position(|session| session.serial == serial) else { return };
        sessions.remove(at)
    };
    let (own, lasted) = session.ended.unwrap_or((None, session.began.elapsed()));
    let code = own.or(code);
    // The library never came to life in it: whatever happened, it was not there.
    let there = session.state().0 >= IN_PLACE;
    let found = if there && !crate::system::woke_lately() { verdict(code, lasted, closed_by_aster) } else { Verdict::Fine };
    book(app, |book| {
        book.tried(&session.id);
        if book.keeping.as_deref() == Some(session.id.as_str()) { book.keeping = None; }
        match found {
            // Kept out of its own screen, that is the first suspect: the drawing goes on without it.
            Verdict::Strike | Verdict::Out if session.screen.ever => book.unkeep(&session.id),
            Verdict::Fine => if !crate::system::woke_lately() { book.strikes.remove(&session.id); }
            Verdict::Strike => { book.strike(&session.id); }
            Verdict::Out => {
                book.leave(&session.id);
                // An emulator that dies while it starts does so with every game.
                if session.way == Way::Vulkan && lasted < AT_START { book.leave(&format!("program:{}", session.program)); }
            }
        }
    });
    session.report();
    crate::log::info(&format!("in game: {} ended state={:?} code={code:?} lasted_s={} verdict={found:?}", session.id, session.state(), lasted.as_secs()));
}

/// The launcher saw the session end. `code`: how the program ended, when Windows told it.
pub(crate) fn after_session(app: &AppHandle, id: &str, closed_by_aster: bool, code: Option<u32>) {
    let Some(serial) = sessions().iter().find(|session| session.id == id).map(|session| session.serial) else { return };
    let app = app.clone();
    std::thread::spawn(move || {
        // Who started an emulator hears its code from Windows a moment later.
        std::thread::sleep(Duration::from_millis(1500));
        conclude(&app, serial, code, closed_by_aster);
    });
}

/// An emulator Aster started is gone.
pub(crate) fn emulator_closed(app: &AppHandle, serial: u64, code: Option<u32>) {
    let mut known = false;
    if let Some(session) = sessions().iter_mut().find(|session| session.serial == serial) {
        session.ended = Some((code, session.began.elapsed()));
        known = true;
    }
    if !known { return; }
    // Gone before the launcher followed it: nobody else will say so.
    std::thread::sleep(Duration::from_secs(10));
    conclude(app, serial, code, false);
}

/// The emulator could not be started.
pub(crate) fn forget(app: &AppHandle, serial: u64) {
    let gone = {
        let mut sessions = sessions();
        sessions.iter().position(|session| session.serial == serial).map(|at| sessions.remove(at))
    };
    if let Some(session) = gone { book(app, |book| book.tried(&session.id)); }
}

// ---- Vulkan: the emulators Aster starts.

/// What the environment of the program gets, and the number to say how it ended.
pub(crate) struct Prepared { pub(crate) serial: u64, pub(crate) variables: Vec<(&'static str, OsString)> }

/// Added to what the player may have there already.
fn added(name: &'static str, ours: OsString) -> (&'static str, OsString) {
    match std::env::var_os(name).filter(|before| !before.is_empty()) {
        Some(mut before) => { before.push(";"); before.push(ours); (name, before) }
        None => (name, ours),
    }
}

fn manifest(library: &str) -> String {
    serde_json::json!({ "file_format_version": "1.2.0", "layer": {
        "name": LAYER, "type": "GLOBAL", "library_path": format!(".\\{library}"), "api_version": "1.4.0",
        "implementation_version": "1", "description": "Aster",
        "functions": { "vkNegotiateLoaderLayerInterfaceVersion": "vkNegotiateLoaderLayerInterfaceVersion" },
    } }).to_string()
}

pub(crate) fn emulator(app: &AppHandle, id: &str, path: &Path) -> Option<Prepared> {
    if !ON.load(Ordering::Acquire) { return None; }
    // Core: its Vulkan layer stays off; and were it ever on, only for a game he switched on and that is clear.
    if !crate::eternal::aster_guards::ASTER_VISION_EMULATORS || !crate::eternal::aster_guards::aster_vision(app, id) { return None; }
    let program = path.file_name()?.to_string_lossy().to_ascii_lowercase();
    if book(app, |book| book.out.contains(id) || book.out.contains(&format!("program:{program}"))) {
        crate::log::info(&format!("in game: {id} is left alone"));
        return None;
    }
    if crate::launcher::compositor_off_now(app, id) {
        crate::log::info(&format!("in game: {id} not drawn in, turned off for it"));
        return None;
    }
    if !crate::optiscaler::is_x64(path) { return None; }
    library_path()?;
    let (text, at) = (manifest(&library_name()), folder().join("aster_in_game.json"));
    if !std::fs::read(&at).is_ok_and(|bytes| bytes == text.as_bytes()) { std::fs::write(&at, text).ok()?; }
    let mut nonce = [0u8; 16];
    getrandom::getrandom(&mut nonce).ok()?;
    let name = format!("Local\\Aster.InGame.{}", nonce.iter().map(|byte| format!("{byte:02x}")).collect::<String>());
    let session = Session::new(id, &program, Way::Vulkan, Shared::new(&name)?);
    let serial = session.serial;
    book(app, |book| book.trying = Some(id.to_owned()));
    sessions().push(session);
    // Where the player has a folder of layers of their own, Vulkan does not look at the other variable.
    let place = if std::env::var_os("VK_LAYER_PATH").is_some_and(|own| !own.is_empty()) { "VK_LAYER_PATH" } else { "VK_ADD_LAYER_PATH" };
    crate::log::info(&format!("in game: {id} program={program} starts with the library, as a Vulkan layer"));
    Some(Prepared { serial, variables: vec![added(place, folder().into_os_string()), added("VK_INSTANCE_LAYERS", LAYER.into()),
        ("ASTER_IN_GAME", name.into()), ("ASTER_IN_GAME_PROGRAM", program.into())] })
}

// ---- Direct3D: a game that is already running.

/// The processes already decided about, and the window that is being watched.
#[derive(Default)]
struct Seen { decided: Vec<(u32, u64)>, front: Option<(isize, Instant)>, again: Option<Instant>, choices: u32 }

enum Answer { Yes(String, String), No(&'static str), Later(&'static str) }

/// A kept game has made its window again: the new one is small as the old one was, and nothing else tells it is the game.
fn new_window(front: HWND) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindow, GetWindowThreadProcessId, IsWindow, IsWindowVisible, GW_OWNER};
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(front, &mut pid) };
    if unsafe { IsWindowVisible(front) == 0 || !GetWindow(front, GW_OWNER).is_null() } { return; }
    for session in sessions().iter() {
        let own = matches!(session.way, Way::Direct3d { pid: own, birth } if own == pid && crate::launch_curtain::live_process_creation(pid) == Some(birth));
        if own && unsafe { IsWindow(session.window()) } == 0 { session.shared.block().window.store(front as u64, Ordering::Release); }
    }
}

/// The window the game itself has: a Windows app is shown in one that belongs to Windows, with its own inside it or beside it.
fn own_window(front: HWND, pid: u32) -> Option<HWND> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowExW, GetWindowThreadProcessId};
    let owned = |window: HWND| { let mut owner = 0; unsafe { GetWindowThreadProcessId(window, &mut owner) }; owner == pid };
    if owned(front) { return Some(front); }
    let class = wide("Windows.UI.Core.CoreWindow");
    [front, std::ptr::null_mut()].into_iter().find_map(|parent| {
        let next = |after: &HWND| Some(unsafe { FindWindowExW(parent, *after, class.as_ptr(), std::ptr::null()) }).filter(|window| !window.is_null());
        std::iter::successors(next(&std::ptr::null_mut()), next).take(256).find(|window| owned(*window))
    })
}

fn look_for_game(app: &AppHandle, seen: &mut Seen) {
    let choices = CHOICES.load(Ordering::Acquire);
    if seen.choices != choices { *seen = Seen { choices, ..Seen::default() }; }
    let front = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() };
    if front.is_null() || crate::panel_hold::active() { seen.front = None; return; }
    new_window(front);
    let Some(process) = crate::launcher::confirmed_foreground_game(app, front) else { seen.front = None; return };
    let key = (process.pid, process.created);
    if let Some(session) = sessions().iter().find(|session| session.way == Way::Direct3d { pid: key.0, birth: key.1 }) {
        // Some games make their window again when a video setting changes.
        if let Some(window) = own_window(front, key.0) { session.shared.block().window.store(window as u64, Ordering::Release); }
        return;
    }
    if seen.decided.contains(&key) { return; }
    if seen.front.is_none_or(|(window, _)| window != front as isize) { seen.front = Some((front as isize, Instant::now())); seen.again = None; }
    // The PC slept meanwhile: neither its hours nor its first moments awake say anything of the game.
    if let Some((_, since)) = seen.front.as_mut().filter(|(_, since)| !crate::system::asleep(*since, Instant::now()).is_zero()) { *since = Instant::now(); }
    let before = crate::launcher::game_of_window(front).is_some_and(|id| book(app, |book| book.known.contains(&id)));
    // Under its launch window: one that has the screen is past its launcher, and one that went well has been here before.
    let covered = crate::launcher::game_of_window(front).is_some_and(|id| crate::launch_curtain::covered().is_some_and(|(covered, _)| covered == id) && hurried(app, &id));
    if seen.front.is_some_and(|(_, since)| since.elapsed() < if covered { Duration::ZERO } else if before { SETTLED_BEFORE } else { SETTLED }) || seen.again.is_some_and(|at| Instant::now() < at) { return; }
    if crate::launcher::game_of_window(front).is_some_and(|id| left_out(app, &id)) {
        // Not a last word: the choice can change while the game runs.
        seen.again = Some(Instant::now() + Duration::from_secs(2));
        return;
    }
    // Aster was closed or updated while this game was running: what it left there is taken up again.
    if let Some(shared) = Shared::again(process.pid) {
        seen.decided.push(key);
        let Some(id) = crate::launcher::game_of_window(front).filter(|id| !book(app, |book| book.out.contains(id))) else { return };
        shared.block().window.store(own_window(front, process.pid).unwrap_or(front) as u64, Ordering::Release);
        crate::log::info(&format!("in game: {id} library already in pid={}", process.pid));
        let program = crate::launcher::exe_of(process.pid).and_then(|exe| Some(Path::new(&exe).file_name()?.to_string_lossy().into_owned())).unwrap_or_default();
        sessions().push(Session::new(&id, &program, Way::Direct3d { pid: key.0, birth: key.1 }, shared));
        return;
    }
    let answer = refused(app, front, process.pid);
    let (id, program) = match answer {
        Answer::Later(why) => {
            // A game may bring its picture up late, but not this late.
            if seen.front.is_some_and(|(_, since)| since.elapsed() > Duration::from_secs(300)) {
                crate::log::info(&format!("in game: pid={} not drawn in, {why}", process.pid));
                seen.decided.push(key);
            }
            // Under the launch window its libraries come up any moment.
            if !covered { LEFT_OUT.store(process.pid, Ordering::Release); }
            seen.again = Some(Instant::now() + if covered { QUICK } else { Duration::from_secs(if before { 1 } else { 5 }) });
            return;
        }
        Answer::No(why) => {
            crate::log::info(&format!("in game: pid={} not drawn in, {why}", process.pid));
            LEFT_OUT.store(process.pid, Ordering::Release);
            seen.decided.push(key);
            return;
        }
        Answer::Yes(id, program) => (id, program),
    };
    if seen.decided.len() > 64 { seen.decided.remove(0); }
    seen.decided.push(key);
    book(app, |book| book.trying = Some(id.clone()));
    let own = remembered(app, &id);
    ENTERING.store(process.pid, Ordering::Release);
    match enter(front, process.pid, process.created) {
        Ok(shared) => {
            crate::log::info(&format!("in game: {id} library in pid={}", process.pid));
            shared.block().known.store(i32::from(own.is_some()), Ordering::Release);
            let mut session = Session::new(&id, &program, Way::Direct3d { pid: key.0, birth: key.1 }, shared);
            // Written down before it is, as ever; and at once: the game may be about to ask for its screen.
            if own.is_some() {
                book(app, |book| if ON.load(Ordering::Acquire) { book.keeping = Some(id.clone()); });
                (session.screen.own, session.screen.noted) = (own, true);
                session.screen_tick(may_keep(app, &id));
            }
            sessions().push(session);
        }
        Err(why) => {
            // Gone while the library was going in: without a note it would happen again at every launch.
            LEFT_OUT.store(process.pid, Ordering::Release);
            let gone = crate::launch_curtain::live_process_creation(process.pid) != Some(process.created);
            crate::log::info(&format!("in game: {id} not drawn in, {why}, gone={gone}"));
            book(app, |book| {
                book.tried(&id);
                if why == FAULTED { book.leave(&id); } else if gone && !crate::system::woke_lately() { book.strike(&id); }
            });
        }
    }
    ENTERING.store(0, Ordering::Release);
}

/// Whether the library stays out of this game. Only what cannot work: which games it may go into is the player's to say.
fn refused(app: &AppHandle, front: HWND, pid: u32) -> Answer {
    use Answer::{Later, No, Yes};
    let Some(id) = crate::launcher::game_of_window(front) else { return No("unknown game") };
    if book(app, |book| book.out.contains(&id)) { return No("it is left alone") }
    if crate::app_controller::process_elevated(pid) { return No("it runs as administrator") }
    // An emulator gets the library as it starts, with Vulkan.
    let emulated = |game: &crate::model::Game| game.emulation_platform.is_some() || game.source_id.starts_with("emu-");
    match crate::find_game(&app.state::<AppState>(), &id) { None => return No("unknown game"), Some(game) if emulated(&game) => return No("it is an emulator"), _ => {} }
    // Core: never where the shared anti-cheat check says no or isn't sure.
    if !crate::eternal::aster_guards::aster_vision(app, &id) { return No("Core's anti-cheat check is not clear, or it is switched off for this game") }
    let Some(exe) = crate::launcher::exe_of(pid) else { return No("its program could not be read") };
    let program = Path::new(&exe).file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    // A Windows app is in Windows' window before its own is there.
    if own_window(front, pid).is_none() { return Later("its window is not there") }
    if narrow(pid) && program_32().is_none() { return No("it is not 64-bit") }
    let Some(modules) = modules(pid) else { return No("its libraries could not be read") };
    if let Some(why) = already_inside(&modules) { return No(why) }
    // One that is only seen here: in the folder of the program itself, or already at work in it.
    // At work OptiScaler stays out for good, whatever was chosen here; a file beside the program may be an old leftover.
    let at_work = modules.iter().any(|(name, _)| crate::setup_pad::anti_cheat_name(name));
    if at_work { crate::optiscaler::seen_at_work(app, &id); }
    if crate::launcher::compositor_choice(app, &id).is_none() && (at_work || crate::setup_pad::anti_cheat(Path::new(&exe)).is_some()) {
        guard_found(&id, true, true);
        return Later("it has an anti-cheat")
    }
    let has = |library: &str| modules.iter().any(|(name, _)| name == library);
    if !has("d3d9.dll") && !own_eight(&modules) && !(has("dxgi.dll") && ["d3d11.dll", "d3d12.dll", "d3d10.dll", "d3d10_1.dll"].into_iter().any(has)) { return Later("no Direct3D") }
    Yes(id, program)
}

/// Whether it runs as a 32-bit program. Asked of Windows: the files of a game of the Store cannot be read.
fn narrow(pid: u32) -> bool {
    use windows_sys::Win32::{Foundation::CloseHandle, System::Threading::{IsWow64Process, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION}};
    let mut narrow = 0;
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() { return false; }
        let known = IsWow64Process(process, &mut narrow) != 0;
        CloseHandle(process);
        known && narrow != 0
    }
}

/// Every library in the program, by its small name and where it is.
pub(crate) fn modules(pid: u32) -> Option<Vec<(String, String)>> {
    use windows_sys::Win32::{Foundation::{CloseHandle, GetLastError, ERROR_BAD_LENGTH, INVALID_HANDLE_VALUE},
        System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Module32FirstW, Module32NextW, MODULEENTRY32W, TH32CS_SNAPMODULE, TH32CS_SNAPMODULE32}};
    let text = |wide: &[u16]| String::from_utf16_lossy(&wide[..wide.iter().position(|unit| *unit == 0).unwrap_or(wide.len())]).to_ascii_lowercase();
    unsafe {
        // Windows answers this way while libraries come and go.
        let snapshot = (0..5).find_map(|_| {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPMODULE | TH32CS_SNAPMODULE32, pid);
            if snapshot != INVALID_HANDLE_VALUE { return Some(Some(snapshot)); }
            if GetLastError() != ERROR_BAD_LENGTH { return Some(None); }
            std::thread::sleep(Duration::from_millis(30));
            None
        }).flatten()?;
        let mut entry: MODULEENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<MODULEENTRY32W>() as u32;
        let (mut found, mut more) = (Vec::new(), Module32FirstW(snapshot, &mut entry));
        while more != 0 {
            found.push((text(&entry.szModule), text(&entry.szExePath)));
            more = Module32NextW(snapshot, &mut entry);
        }
        CloseHandle(snapshot);
        (!found.is_empty()).then_some(found)
    }
}

/// In Windows' own folder.
pub(crate) fn of_windows(name: &str, path: &str) -> bool { ["system32", "syswow64"].iter().any(|own| path.ends_with(&format!("\\{own}\\{name}"))) }

/// Direct3D 8 as Windows has it. One in the game's folder is a wrapper (dgVoodoo, d3d8to9, DXVK): such a game shows its
/// frames with what the wrapper is made of, and is judged by that.
fn own_eight(modules: &[(String, String)]) -> bool { modules.iter().any(|(name, path)| name == "d3d8.dll" && of_windows(name, path)) }

/// OptiScaler has its settings beside it, under whatever name the game loads it. It hands the frames on to Windows' own
/// library, and both work in the same game (Andrea, 28 Dec: tried on his TV with Direct3D 11 and 12).
/// The settings alone are not enough: where ReShade or DXVK already had the name, OptiScaler goes in beside it under another.
fn of_optiscaler(path: &str) -> bool {
    Path::new(path).with_file_name("OptiScaler.ini").is_file()
        && crate::pick::product_name(path).is_some_and(|name| name.trim().eq_ignore_ascii_case("OptiScaler"))
}

/// Another program's library that does the same work.
fn already_inside(modules: &[(String, String)]) -> Option<&'static str> {
    const GRAPHICS: [&str; 5] = ["dxgi.dll", "d3d11.dll", "d3d10.dll", "d3d12.dll", "d3d9.dll"];
    const MODS: [&str; 5] = ["reshade", "specialk", "dxvk", "enbseries", "aster_in_game"];
    for (name, path) in modules {
        if GRAPHICS.contains(&name.as_str()) && !of_windows(name, path) && !of_optiscaler(path) { return Some("a mod draws its picture") }
        if MODS.iter().any(|known| name.starts_with(known)) { return Some("a mod draws its picture") }
    }
    None
}

/// Windows brings the library in with a message to the game's own window. It stays until the game ends.
fn enter(front: HWND, pid: u32, birth: u64) -> Result<Shared, &'static str> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowThreadProcessId, PostThreadMessageW, SetWindowsHookExW, UnhookWindowsHookEx, WH_GETMESSAGE, WM_NULL};
    let window = own_window(front, pid).ok_or("its window is gone")?;
    let narrow = narrow(pid);
    let shared = Shared::of_game(pid).ok_or("no shared memory")?;
    if shared.app && !(if narrow { on_disk(name_32("dll"), LIBRARY_32) } else { library_path() }).is_some_and(|library| open_to_apps(&library)) { return Err("Windows refused the library") }
    let block = shared.block();
    block.window.store(window as u64, Ordering::Relaxed);
    // Windows already shows its apps in a window as large as the screen.
    block.keep.store(if shared.app { 0 } else { 2 }, Ordering::Release);
    let mut owner = 0;
    let thread = unsafe { GetWindowThreadProcessId(window, &mut owner) };
    if thread == 0 || owner != pid || crate::launch_curtain::live_process_creation(pid) != Some(birth) { return Err("its window is gone") }
    if narrow { return enter_32(pid, thread, shared); }
    let library = loaded().ok_or("Windows refused the library")?;
    if unsafe { (library.find)(shared.block()) } == 0 { return Err("this Windows is not known") }
    let hook = unsafe { SetWindowsHookExW(WH_GETMESSAGE, Some(library.arrive), library.module as _, thread) };
    if hook.is_null() { return Err("Windows refused the message") }
    let asked = Instant::now();
    while asked.elapsed() < Duration::from_secs(5) && block.state.load(Ordering::Acquire) == 0 {
        unsafe { PostThreadMessageW(thread, WM_NULL, 0, 0) };
        std::thread::sleep(Duration::from_millis(100));
        beat();
        shared.beat();
    }
    unsafe { UnhookWindowsHookEx(hook) };
    arrived(shared)
}

/// The same from outside: Windows takes a 32-bit library only from a 32-bit program.
fn enter_32(pid: u32, thread: u32, shared: Shared) -> Result<Shared, &'static str> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let program = program_32().ok_or("Windows refused the library")?;
    let name = block_name(pid, package(pid).as_deref());
    let mut running = std::process::Command::new(program).args([thread.to_string(), name]).creation_flags(CREATE_NO_WINDOW).spawn()
        .map_err(|error| { crate::log::warn(&format!("in game: the 32-bit program did not start: {error}")); "Windows refused the library" })?;
    let asked = Instant::now();
    let ended = loop {
        beat();
        shared.beat();
        if let Ok(Some(status)) = running.try_wait() { break status.code(); }
        if asked.elapsed() > Duration::from_secs(12) { let _ = running.kill(); let _ = running.wait(); break None; }
        std::thread::sleep(Duration::from_millis(50));
    };
    if ended != Some(0) { crate::log::info(&format!("in game: the 32-bit program ended with {ended:?}")); }
    arrived(shared)
}

fn arrived(shared: Shared) -> Result<Shared, &'static str> {
    let block = shared.block();
    match block.state.load(Ordering::Acquire) {
        0 => Err("it did not answer"),
        LEFT => Err(match block.reason.load(Ordering::Acquire) { 1 => "a mod draws its picture", 2 => "this Windows is not known", FAULT => FAULTED, _ => "the library could not start" }),
        _ => Ok(shared),
    }
}

// ---- An achievement over a game that lets nothing else be seen.

fn corner(position: Option<&str>, frame: u32, overlay: u32) -> Corner {
    let unit = unit(frame, 2.8);
    let position = position.unwrap_or("top-right");
    let (across, down) = (if position.ends_with("left") { -1 } else if position.ends_with("center") { 0 } else { 1 }, if position.starts_with("bottom") { 1 } else { -1 });
    let margin = sized(28.0, unit) as u32;
    // Under the performance overlay, which is in that corner already.
    Corner { across, down, margin_x: margin, margin_y: if (across, down) == (-1, -1) && overlay > 0 { overlay + margin / 2 } else { margin } }
}

/// True when the game in front can show it: then this says it, or hands it back if no frame took it.
pub(crate) fn achievement(app: &AppHandle, notice: &serde_json::Value, stay: u64) -> bool {
    if !ON.load(Ordering::Acquire) { return false; }
    let front = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() };
    let mut pid = 0;
    unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(front, &mut pid) };
    let Some((serial, frame)) = sessions().iter().find(|session| matches!(session.way, Way::Direct3d { pid: own, .. } if own == pid) && !session.hidden && session.drawing())
        .map(|session| (session.serial, session.frame())) else { return false };
    let (app, notice) = (app.clone(), notice.clone());
    std::thread::Builder::new().name("Aster achievement in game".into()).spawn(move || {
        // One at a time.
        static TURN: Mutex<()> = Mutex::new(());
        let _turn = TURN.lock().unwrap_or_else(|error| error.into_inner());
        let shown = shown(&notice, serial, frame, stay);
        crate::log::info(&format!("in game: achievement drawn={shown}"));
        if !shown { crate::notice_overlay::defer(&app, notice, stay); }
    }).is_ok()
}

fn shown(notice: &serde_json::Value, serial: u64, frame: u32, stay: u64) -> bool {
    let text = |value: Option<&serde_json::Value>| value.and_then(serde_json::Value::as_str).unwrap_or_default().trim().to_owned();
    let title = text(notice.get("text"));
    if title.is_empty() { return false; }
    let source = Some(text(notice.pointer("/media/icon"))).filter(|icon| !icon.is_empty())
        .or_else(|| Some(text(notice.pointer("/media/squareCovers/0"))).filter(|icon| !icon.is_empty()));
    let icon = source.and_then(|source| tauri::async_runtime::block_on(async move {
        tokio::time::timeout(Duration::from_secs(2), crate::art_preview::read(&source)).await.ok()?.ok()
    })).and_then(|bytes| crate::art_thumbs::reader(&bytes).ok()?.decode().ok());
    let Some(pixels) = card(&title, &text(notice.pointer("/media/detail")), icon.as_ref(), frame) else { return false };
    let place = corner(notice.get("position").and_then(serde_json::Value::as_str), frame, crate::performance_overlay::inside_height());
    let with = |act: &mut dyn FnMut(&Session) -> bool| sessions().iter().find(|session| session.serial == serial).is_some_and(act);
    let mut number = 0;
    if !with(&mut |session| { number = session.shared.show(CARD, Some((&pixels, place))); true }) { return false; }
    let asked = Instant::now();
    let mut drawn = false;
    while !drawn && asked.elapsed() < Duration::from_millis(1500) {
        std::thread::sleep(Duration::from_millis(50));
        drawn = with(&mut |session| session.shared.block().pictures[CARD].drawn.load(Ordering::Acquire) == number);
    }
    if drawn { std::thread::sleep(Duration::from_millis(stay.clamp(3000, 12_000))); }
    with(&mut |session| { session.shared.show(CARD, None); true });
    drawn
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_is_whole_before_it_is_announced() {
        let name = format!("Local\\Aster.InGame.test.{}", std::process::id());
        let shared = Shared::new(&name).unwrap();
        assert!(Shared::new(&name).is_none());
        let pixels = Pixels { width: 4, height: 4, radius: 1, data: vec![0x11_22_33; 16] };
        let place = Corner { across: 1, down: -1, margin_x: 8, margin_y: 9 };
        let first = shared.show(CARD, Some((&pixels, place)));
        assert!(first != 0 && first & 1 == 0);
        let picture = &shared.block().pictures[CARD];
        assert_eq!((picture.visible.load(Ordering::Relaxed), picture.width.load(Ordering::Relaxed), picture.offset.load(Ordering::Relaxed)), (1, 4, FIRST + ROOM[0]));
        let second = shared.show(CARD, None);
        assert!(second > first && picture.visible.load(Ordering::Relaxed) == 0);
        picture.seq.store(-3, Ordering::Relaxed);
        assert_ne!(shared.show(CARD, None), 0);
        // What the game writes in the block never moves where Aster writes.
        picture.offset.store(u32::MAX, Ordering::Relaxed);
        shared.show(CARD, Some((&pixels, place)));
        assert_eq!(unsafe { *((shared.view + place_of(CARD) as usize) as *const u32) }, 0x11_22_33);
    }

    #[test]
    fn a_windows_app_has_a_block_of_its_own() {
        assert_eq!((package(std::process::id()), narrow(std::process::id())), (None, false));
        assert_eq!(block_name(7, None), "Local\\Aster.InGame.7");
        assert_eq!(block_name(7, Some("S-1-15-2-9")), "AppContainerNamedObjects\\S-1-15-2-9\\Aster.InGame.7");
        // The rights are ones Windows takes, and leave the block to the player.
        let shared = Shared::made(&format!("Local\\Aster.InGame.app.{}", std::process::id()), Some("S-1-15-2-9-9-9-9-9-9-9")).unwrap();
        assert!(shared.app && shared.block().app.load(Ordering::Relaxed) == 1);
    }

    #[test]
    fn it_is_on_until_the_player_turns_it_off() {
        let read = |text: &str| serde_json::from_str::<Book>(text).unwrap().wanted();
        assert!(Book::default().wanted() && read("{}") && read(r#"{"on":true}"#) && !read(r#"{"on":false}"#));
    }

    #[test]
    fn a_game_turned_on_again_by_hand_starts_anew() {
        let mut book = Book { unkept: ["steam:1".into()].into(), unturned: ["steam:1".into()].into(), known: ["steam:1".into()].into(), ..Book::default() };
        book.strikes.insert("kept:steam:1".into(), 1);
        for id in ["steam:1", "steam:2", "custom:emu-a", "program:eden.exe"] { book.leave(id); }
        book.forgive("steam:1");
        assert_eq!(book, Book { out: ["steam:2".into(), "custom:emu-a".into(), "program:eden.exe".into()].into(), known: ["steam:1".into()].into(), ..Book::default() });
        assert!(!book.strike("steam:1"));
        book.forgive("custom:emu-a");
        assert_eq!(book.out, ["steam:2".to_owned()].into());
    }

    #[test]
    fn a_picture_too_large_is_not_shown() {
        let shared = Shared::new(&format!("Local\\Aster.InGame.large.{}", std::process::id())).unwrap();
        let pixels = Pixels { width: 1025, height: 512, radius: 1, data: vec![0; 1025 * 512] };
        shared.show(LINE, Some((&pixels, Corner { across: 0, down: 0, margin_x: 0, margin_y: 0 })));
        assert_eq!(shared.block().pictures[LINE].visible.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn the_card_fits_in_its_room_on_every_screen() {
        for frame in [480, 720, 1080, 1440, 2160, 4320] {
            let long = "W".repeat(400);
            let card = card(&long, &long, None, frame).unwrap();
            assert!(card.data.len() * 4 <= ROOM[CARD] as usize && card.width <= 1600 && card.radius <= 48, "{frame}");
        }
    }

    #[test]
    fn frames_are_counted_by_the_game_and_a_pause_is_not_a_slow_frame() {
        assert_eq!(rate((100, 1000), (130, 1500), 1000), Some(60.0));
        assert_eq!(rate((100, 1000), (100, 1000), 1000), None);
        assert_eq!(rate((0, 0), (30, 500), 1000), None);
        assert_eq!(rate((100, 1000), (101, 9000), 1000), None);
        assert_eq!(rate((i32::MAX, 1000), (i32::MIN + 29, 1500), 1000), Some(60.0));
    }

    #[test]
    fn the_log_tells_the_mean_and_the_worst_readings() {
        let mut rates = vec![60; 198];
        rates.extend([20, 30]);
        assert_eq!(summary(&rates).map(|(mean, low)| (mean.round(), low)), Some((60.0, 60)));
        assert_eq!(summary(&[]), None);
        assert_eq!(summary(&[30, 60]), Some((45.0, 30)));
    }

    #[test]
    fn a_game_that_crashes_is_left_alone_and_a_normal_end_is_not_a_crash() {
        let (soon, late) = (Duration::from_secs(20), Duration::from_secs(4000));
        assert_eq!(verdict(Some(0xC000_0005), soon, false), Verdict::Out);
        assert_eq!(verdict(Some(0xC000_0005), late, false), Verdict::Strike);
        assert_eq!(verdict(Some(0xC000_0005), soon, true), Verdict::Fine);
        assert_eq!((verdict(Some(UNCAUGHT), soon, false), verdict(Some(UNCAUGHT), Duration::from_secs(60), false)), (Verdict::Strike, Verdict::Strike));
        assert_eq!(verdict(Some(UNCAUGHT), soon, true), Verdict::Fine);
        for code in [None, Some(0), Some(1), Some(u32::MAX), Some(0xC000_013A)] { assert_eq!(verdict(code, soon, false), Verdict::Fine, "{code:?}"); }
        let mut book = Book::default();
        assert!(!book.strike("steam:1"));
        assert!(book.strike("steam:1"));
        assert!(book.out.contains("steam:1") && book.strikes.is_empty());
    }

    #[test]
    fn one_power_cut_does_not_leave_a_game_out() {
        let mut book = Book { trying: Some("steam:1".into()), ..Book::default() };
        assert_eq!(book.interrupted(), Some(("steam:1".into(), false)));
        assert_eq!(book.interrupted(), None);
        book.trying = Some("steam:1".into());
        assert_eq!(book.interrupted(), Some(("steam:1".into(), true)));
    }

    #[test]
    fn a_kept_game_keeps_its_pace_on_every_desktop() {
        let mode = |width, height, hz| Mode { width, height, hz };
        let tv = mode(3840, 2160, 120);
        let whole = |pace| Some((pace, 0));
        assert_eq!(kept_pace(tv, mode(1920, 1080, 60)), whole(2));
        assert_eq!((kept_pace(tv, mode(1920, 1080, 59)), kept_pace(tv, mode(1920, 1080, 120)), kept_pace(tv, mode(1920, 1080, 119))), (whole(2), whole(1), whole(1)));
        assert_eq!((kept_pace(tv, mode(1920, 1080, 30)), kept_pace(mode(3840, 2160, 60), mode(1280, 720, 59))), (whole(4), whole(1)));
        // The desktop's own mode, and one larger than it.
        assert_eq!((kept_pace(tv, tv), kept_pace(tv, mode(4096, 2160, 60))), (whole(1), whole(2)));
        // No refresh of the desktop fits.
        assert_eq!((kept_pace(mode(3840, 2160, 144), mode(1920, 1080, 60)), kept_pace(tv, mode(1920, 1080, 24)), kept_pace(tv, mode(1920, 1080, 50))), (Some((1, 16_666)), Some((1, 41_666)), Some((1, 20_000))));
        assert_eq!((kept_pace(tv, mode(160, 100, 60)), kept_pace(tv, mode(1920, 1080, 1))), (None, None));
    }

    #[test]
    fn the_launch_window_waits_for_a_picture_that_is_coming_and_never_for_long() {
        let after = Duration::from_millis;
        // The switch off, a game Aster stays out of, a borderless one: not a moment more than before.
        assert!(!stays(Step::Never, after(0)) && !stays(Step::Ready, after(0)));
        assert!(stays(Step::Coming, after(1400)) && !stays(Step::Coming, after(1500)));
        assert!(stays(Step::Working, after(7900)) && !stays(Step::Working, after(8000)));
        assert!(stays(Step::Turning, after(8000)));
        // An emulator is waited for only where its frames have been seen before.
        assert_eq!((first_frame(false, 0), first_frame(true, 0), first_frame(true, IN_PLACE)), (Step::Never, Step::Working, Step::Working));
        assert_eq!((first_frame(true, FRAMES), first_frame(true, LEFT)), (Step::Ready, Step::Never));
        assert!(TURN_COVERED.start < TURN.start && TURN_COVERED.end == TURN.end);
    }

    #[test]
    fn the_own_screen_of_a_game_is_remembered_until_it_goes_wrong() {
        // A book of an older Aster has none, and one without is written as before.
        let mut book: Book = serde_json::from_str(r#"{"on":true,"known":["steam:1"]}"#).unwrap();
        // Core 3.5.0: the key with its quotes ("known" holds the letters "own" too; docs/eternal/FOR-ASTER.md).
        assert!(book.own.is_empty() && !serde_json::to_string(&book).unwrap().contains("\"own\""));
        book.own.insert("steam:1".into(), [1920, 1080, 60]);
        book.own.insert("steam:2".into(), [640, 480, 60]);
        let again: Book = serde_json::from_str(&serde_json::to_string(&book).unwrap()).unwrap();
        assert_eq!(again, book);
        book.unkeep("steam:1");
        book.leave("steam:2");
        assert!(book.own.is_empty() && book.unkept.contains("steam:1") && book.out.contains("steam:2"));
    }

    #[test]
    fn a_game_that_goes_wrong_while_kept_is_still_drawn_in() {
        let mut book = Book { keeping: Some("steam:1".into()), ..Book::default() };
        assert_eq!(book.interrupted(), None);
        assert!(book.unkept.is_empty());
        book.keeping = Some("steam:1".into());
        book.interrupted();
        assert!(book.unkept.contains("steam:1") && book.out.is_empty() && book.strikes.is_empty());
    }

    #[test]
    fn a_mod_keeps_the_library_out_and_an_anticheat_does_not() {
        let own = |name: &str| (name.to_owned(), format!("c:\\windows\\system32\\{name}"));
        let plain = vec![own("d3d11.dll"), own("dxgi.dll"), own("d3d12.dll")];
        assert_eq!(already_inside(&plain), None);
        // A game's own copy of a part of Direct3D 12, and the libraries of a 32-bit one.
        assert_eq!(already_inside(&[("d3d12core.dll".into(), "d:\\games\\one\\d3d12\\d3d12core.dll".into()), ("d3d9.dll".into(), "c:\\windows\\syswow64\\d3d9.dll".into())]), None);
        for (name, path) in [("dxgi.dll", "d:\\games\\one\\dxgi.dll"), ("reshade64.dll", "d:\\games\\one\\reshade64.dll"),
            ("d3d12.dll", "d:\\games\\one\\d3d12.dll")] {
            let mut with = plain.clone();
            with.push((name.into(), path.into()));
            assert!(already_inside(&with).is_some(), "{name}");
        }
        // Another mod's dxgi.dll stays a mod, also with OptiScaler's settings beside it.
        let folder = std::env::temp_dir().join(format!("aster-optiscaler-beside-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let mut with = plain.clone();
        with.push(("dxgi.dll".into(), folder.join("dxgi.dll").to_string_lossy().into_owned()));
        assert!(already_inside(&with).is_some());
        std::fs::write(folder.join("OptiScaler.ini"), "").unwrap();
        assert!(already_inside(&with).is_some());
        std::fs::remove_dir_all(folder).unwrap();
        // That is for the player to choose (Andrea, 28 Dec).
        assert_eq!(already_inside(&[("easyanticheat_x64.dll".into(), "d:\\games\\one\\easyanticheat_x64.dll".into())]), None);
        // Direct3D 8: Windows' own, and a wrapper that shows its frames with something else.
        let wrapper = [("d3d8.dll".to_owned(), "d:\\games\\one\\d3d8.dll".to_owned())];
        assert!(own_eight(&[("d3d8.dll".into(), "c:\\windows\\syswow64\\d3d8.dll".into())]) && !own_eight(&wrapper));
        assert_eq!(already_inside(&wrapper), None);
    }

    #[test]
    fn a_card_under_the_overlay_does_not_cover_it() {
        assert!(corner(Some("top-left"), 1080, 280).margin_y > 280);
        assert_eq!(corner(Some("top-left"), 1080, 0), Corner { across: -1, ..corner(Some("top-right"), 1080, 280) });
        assert_eq!((corner(Some("bottom-center"), 1080, 0).across, corner(Some("bottom-center"), 1080, 0).down), (0, 1));
    }
}
