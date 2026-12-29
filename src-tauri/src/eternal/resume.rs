//! Core 2.1.0: Quick Resume and enhanced sleep (board T20Resume, signed off 21 Dec).
//!
//! A game is suspended by holding every one of its processes still (ntdll's `NtSuspendProcess`, the call Process
//! Explorer uses), its sound muted, and its memory pushed out to the page file (`K32EmptyWorkingSet`) so the next game
//! has the RAM. Resuming lets the processes go, waits until the game's window answers again (Windows shows a
//! "Not responding" ghost over a window that hasn't pumped messages for a while) and brings it to the front.
//!
//! The approach follows Scarlett's Quick Resume (github.com/Eltarras/scarlett, MIT, C#): the code here is Core's own
//! Rust; the anti-cheat marker names and the protected-games list are adapted from Scarlett's AntiCheatCheck.cs (MIT
//! notice in docs/eternal/CREDITS.md) and made stricter: Core also refuses when any anti-cheat program, service or
//! driver is running, when a game runs as administrator, when Forge's anti-cheat list knows it, and when in doubt.
//!
//! While suspended a game is parked, not played: no playtime (launcher.rs's tracker asks `parked_time`), no focus
//! keeper, no keep-the-screen-on, no performance overlay. The list survives a restart of Core (the processes keep
//! running frozen) in %LOCALAPPDATA%\Core\QuickResume\suspended.json, never before it has been read, through a
//! temporary file and a rename, with the previous copy kept beside it. A restart of Windows ends suspended games:
//! the next start says which were lost.
//!
//! Sleep (power.rs): the game in front is suspended first, kept in RAM (no paging out: waking stays quick), then the PC
//! sleeps; on wake it waits in Quick Resume. A launch makes room first: suspended games kept in RAM are paged out, and
//! while less than ~10 GB of commit is free the oldest suspended game is closed, given 30 s to save.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const GB: u64 = 1 << 30;
/// Commit kept free before a launch (Scarlett's ReserveBytes).
const RESERVE: u64 = 10 * GB;
/// Below this, suspended games give way even without a launch: Windows itself would start failing to allocate.
const LOW: u64 = 2 * GB;
const WATCH: Duration = Duration::from_secs(3);
/// How long a game closed to make room gets to save and quit.
const SAVE_GRACE: Duration = Duration::from_secs(30);
/// How long a resumed game's window gets to answer before Core brings it forward anyway.
const ANSWER_WAIT: Duration = Duration::from_secs(10);
const STATE_EVENT: &str = "core-resume";
const PHASE_EVENT: &str = "core-resume-phase";

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub struct Proc {
    pub pid: u32,
    /// The process's creation time, so a reused pid is never taken for the game.
    pub created: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub title: String,
    /// Unix milliseconds.
    pub suspended_at: i64,
    /// What it holds (commit: RAM and page file), measured as it was suspended.
    pub memory_bytes: u64,
    pub processes: Vec<Proc>,
    /// The process that owns the game's window: once it's gone, so is the game.
    pub anchor: Proc,
    /// Processes Core muted (they weren't muted before).
    #[serde(default)]
    pub muted: Vec<u32>,
    /// Suspended for sleep: still in RAM, paged out only when a launch needs the room.
    #[serde(default)]
    pub in_ram: bool,
}

#[derive(Serialize, Deserialize, Default)]
struct File {
    version: u32,
    games: Vec<Entry>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct Verdict {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

impl Verdict {
    fn yes() -> Self { Self { ok: true, reason: None } }
    fn no(reason: impl Into<String>) -> Self { Self { ok: false, reason: Some(reason.into()) } }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    pub id: String,
    pub title: String,
    pub suspended_at: i64,
    pub memory_bytes: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// Newest first.
    pub suspended: Vec<Shown>,
    /// Whether each running game (not suspended) can be suspended now, and if not, why.
    pub verdicts: HashMap<String, Verdict>,
    /// Commit free now and the reserve Core keeps, for the widget's memory line.
    pub free_bytes: u64,
    /// Titles a Windows restart ended while suspended, told once.
    pub lost: Vec<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Phase<'a> {
    id: &'a str,
    title: &'a str,
    /// suspended | resuming | resumed | failed | closing | closed | ended | made-room | kept
    phase: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<&'a str>,
    /// Suspended for sleep (no notice).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    sleep: bool,
}

#[derive(Default)]
struct Park {
    since: Option<Instant>,
    owed: Duration,
}

#[derive(Default)]
struct State {
    loaded: bool,
    games: Vec<Entry>,
    verdicts: HashMap<String, Verdict>,
    park: HashMap<String, Park>,
    lost: Vec<String>,
}

static STATE: LazyLock<Mutex<State>> = LazyLock::new(Default::default);
/// One suspend, resume or close at a time.
static OPS: Mutex<()> = Mutex::new(());
static APP: OnceLock<AppHandle> = OnceLock::new();

fn state() -> MutexGuard<'static, State> { STATE.lock().unwrap_or_else(|e| e.into_inner()) }
fn ops() -> MutexGuard<'static, ()> { OPS.lock().unwrap_or_else(|e| e.into_inner()) }

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

// ---- Parked: what the rest of Core asks ---------------------------------------------------------------------------

/// Whether a game is suspended.
pub fn parked(id: &str) -> bool { state().games.iter().any(|game| game.id == id) }

/// Core 3.3.0: whether any game is suspended (Steam then never restarts, aurelia_library.rs `note_games`).
pub fn any_parked() -> bool { !state().games.is_empty() }

/// Core 3.3.0: the game runs, or is suspended in Quick Resume: its files are in use, so nothing updates, checks, moves or
/// changes them (after Core restarted, a suspended game is no longer among Aster's running ones).
pub fn in_use(app: &AppHandle, id: &str) -> bool {
    parked(id) || app.try_state::<crate::store::AppState>()
        .is_some_and(|state| state.running.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|session| session.id == id))
}

/// Core 3.3.0: any game runs or is suspended: nothing may come over it (a store's own setup programs wait).
pub fn any_in_use(app: &AppHandle) -> bool {
    any_parked() || app.try_state::<crate::store::AppState>()
        .is_some_and(|state| !state.running.lock().unwrap_or_else(|e| e.into_inner()).is_empty())
}

/// Core 3.3.0: Core's app, once this module started (never in Setup's uninstall run).
pub fn app() -> Option<&'static AppHandle> { APP.get() }

/// The suspended games' names, newest first (power_guard.rs, for Windows' shutdown screen).
pub fn suspended_titles() -> Vec<String> { shown(&state()).into_iter().map(|game| game.title).collect() }

/// Whether a process belongs to a suspended game.
pub fn parked_pid(pid: u32) -> bool { state().games.iter().any(|game| game.processes.iter().any(|p| p.pid == pid)) }

/// launcher.rs's tracker, each poll: the time this game spent suspended since it last asked, so that time is never
/// counted as played. None when it wasn't suspended.
pub fn parked_time(id: &str) -> Option<Duration> {
    let mut state = state();
    let park = state.park.get_mut(id)?;
    let now = Instant::now();
    let mut owed = std::mem::take(&mut park.owed);
    if let Some(since) = park.since.as_mut() {
        owed += now.saturating_duration_since(*since);
        *since = now;
    }
    if park.since.is_none() { state.park.remove(id); }
    (!owed.is_zero()).then_some(owed)
}

fn park_start(state: &mut State, id: &str) { state.park.entry(id.to_owned()).or_default().since = Some(Instant::now()); }

fn park_end(state: &mut State, id: &str) {
    if let Some(park) = state.park.get_mut(id) {
        if let Some(since) = park.since.take() { park.owed += since.elapsed(); }
    }
}

// ---- Settings ---------------------------------------------------------------------------------------------------

fn eternal_setting(app: &AppHandle, key: &str) -> Option<serde_json::Value> {
    let state = app.try_state::<crate::store::AppState>()?;
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    user.settings.aster.as_ref()?.get("eternal")?.get(key).cloned()
}

/// Settings › Quick Resume (on unless switched off).
fn enabled(app: &AppHandle) -> bool { eternal_setting(app, "quickResume").and_then(|v| v.as_bool()).unwrap_or(true) }

/// The game's "Never suspend" (`eternal.neverSuspend`, game ids).
fn never_suspend(app: &AppHandle, id: &str) -> bool {
    eternal_setting(app, "neverSuspend").and_then(|v| v.as_array().cloned()).unwrap_or_default()
        .iter().any(|value| value.as_str() == Some(id))
}

// ---- Persistence ------------------------------------------------------------------------------------------------

fn folder() -> Option<PathBuf> { std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("QuickResume")) }

// ---- Lost when Windows ended the session (Core 2.4.0) -------------------------------------------------------------
// His 22 Dec log: Windows ended the session at 3:20 AM with Red Dead Redemption suspended. The game went first, Core's
// watch dropped it from the list ("ended while suspended"), and then Core went too, so the notice never showed and the
// next start found nothing to report. Now the titles are written down while the session ends, and the next start tells
// him in Activities which game was lost.

/// When (Unix ms) Windows last asked to end the session.
static SESSION_ENDING_AT: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);
const LOST_AT_END: &str = "lost-at-session-end.json";

/// Windows asked to end the session (power_guard.rs). `ending`: it's really ending now (WM_ENDSESSION), so the games
/// still suspended are written down as lost.
pub fn windows_ending_session(ending: bool) {
    SESSION_ENDING_AT.store(now_ms(), std::sync::atomic::Ordering::SeqCst);
    if ending {
        // Core 3.4.0: Windows keeps a program's mute after it ends, so Core's own mutes go while the suspended games'
        // processes still exist; otherwise the game has no sound the next time it's played.
        let muted: Vec<u32> = state().games.iter().flat_map(|game| game.muted.iter().copied()).collect();
        for pid in muted { platform::unmute(pid); }
        note_lost_at_end(&suspended_titles());
    }
}

fn session_ending() -> bool { now_ms() - SESSION_ENDING_AT.load(std::sync::atomic::Ordering::SeqCst) < 120_000 }

fn note_lost_at_end(titles: &[String]) {
    if titles.is_empty() { return; }
    let Some(dir) = folder() else { return };
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join(LOST_AT_END);
    let mut all: Vec<String> = std::fs::read(&path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
    for title in titles { if !all.contains(title) { all.push(title.clone()); } }
    if let Ok(bytes) = serde_json::to_vec(&all) {
        if std::fs::write(&path, bytes).is_ok() {
            crate::log::info(&format!("[core] quick resume: the session is ending; noted as lost: {}", titles.join(", ")));
        }
    }
}

/// Read once at start, then the note is gone (a marker of Core's own, not his data).
fn take_lost_at_end() -> Vec<String> {
    let Some(path) = folder().map(|dir| dir.join(LOST_AT_END)) else { return Vec::new() };
    let titles: Vec<String> = std::fs::read(&path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
    if path.exists() { let _ = std::fs::remove_file(&path); }
    if !titles.is_empty() {
        crate::log::info(&format!("[core] quick resume: Windows ended the session with {} suspended; telling him in Activities", titles.join(", ")));
    }
    titles
}

fn read_file(path: &std::path::Path) -> Option<File> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

/// Reads the list once, at start. A file that won't read falls back to the previous copy; with neither, the list
/// starts empty and is written again only after a real change.
fn load() -> Vec<Entry> {
    let Some(dir) = folder() else { return Vec::new() };
    let main = dir.join("suspended.json");
    if !main.exists() { return Vec::new(); }
    read_file(&main).or_else(|| read_file(&dir.join("suspended.prev.json"))).map(|file| file.games).unwrap_or_default()
}

/// Saves the list (only once it has been read): a temporary file, the old one kept as the previous copy, a rename.
fn save(state: &State) {
    if !state.loaded { return; }
    let Some(dir) = folder() else { return };
    if std::fs::create_dir_all(&dir).is_err() { return; }
    let Ok(bytes) = serde_json::to_vec_pretty(&File { version: 1, games: state.games.clone() }) else { return };
    let main = dir.join("suspended.json");
    let temporary = dir.join("suspended.json.tmp");
    if std::fs::write(&temporary, bytes).is_err() { return; }
    if main.exists() { let _ = std::fs::copy(&main, dir.join("suspended.prev.json")); }
    if let Err(error) = std::fs::rename(&temporary, &main) {
        crate::log::warn(&format!("[core] quick resume: couldn't save the list ({error})"));
    }
}

// ---- Events -----------------------------------------------------------------------------------------------------

fn shown(state: &State) -> Vec<Shown> {
    let mut list: Vec<Shown> = state.games.iter().map(|game| Shown {
        id: game.id.clone(), title: game.title.clone(), suspended_at: game.suspended_at, memory_bytes: game.memory_bytes,
    }).collect();
    list.sort_by(|a, b| b.suspended_at.cmp(&a.suspended_at));
    list
}

/// What the frontend shows (`lost` is handed over once).
pub fn snapshot(take_lost: bool) -> Snapshot {
    let free_bytes = platform::headroom();
    let mut state = state();
    let lost = if take_lost { std::mem::take(&mut state.lost) } else { state.lost.clone() };
    Snapshot { suspended: shown(&state), verdicts: state.verdicts.clone(), free_bytes, lost }
}

fn emit_state(app: &AppHandle) {
    let _ = app.emit(STATE_EVENT, snapshot(false));
    super::power_guard::sync(app); // Core 2.2.0: Windows' shutdown screen names the suspended games
}

fn emit_phase(app: &AppHandle, id: &str, title: &str, phase: &str, reason: Option<&str>, sleep: bool) {
    let _ = app.emit(PHASE_EVENT, Phase { id, title, phase, reason, sleep });
}

fn title_of(app: &AppHandle, id: &str) -> String {
    app.try_state::<crate::store::AppState>().and_then(|state| crate::find_game(&state, id)).map(|game| game.name)
        .unwrap_or_else(|| "the game".to_owned())
}

// ---- Start and the watch ----------------------------------------------------------------------------------------

/// At start (the plugin's setup): read the list, keep the games whose processes are still there (Core restarted, the
/// games didn't), note the ones a Windows restart ended, and start the 3-second watch.
pub fn init(app: &AppHandle) {
    if APP.set(app.clone()).is_err() { return; }
    let saved = load();
    let mut kept = Vec::new();
    let mut lost = Vec::new();
    for entry in saved {
        if platform::alive(entry.anchor) { kept.push(entry); }
        else {
            // Any helper still held is let go, so nothing stays frozen with nobody to wake it.
            for process in &entry.processes { platform::thaw(*process); }
            lost.push(entry.title.clone());
        }
    }
    // Core 2.4.0: games Windows ended while it was ending the session (they went before Core could note them as lost).
    for title in take_lost_at_end() {
        if !lost.contains(&title) && !kept.iter().any(|entry| entry.title == title) { lost.push(title); }
    }
    {
        let mut state = state();
        state.loaded = true;
        for entry in &kept { park_start(&mut state, &entry.id); }
        let changed = !lost.is_empty();
        state.games = kept;
        if !lost.is_empty() {
            crate::log::info(&format!("[core] quick resume: ended while Core was away (restart): {}", lost.join(", ")));
        }
        state.lost = lost;
        if changed { save(&state); }
    }
    let app = app.clone();
    let _ = std::thread::Builder::new().name("core-quick-resume".into()).spawn(move || watch(app));
}

fn watch(app: AppHandle) {
    let mut tick = 0u32;
    loop {
        std::thread::sleep(WATCH);
        tick = tick.wrapping_add(1);
        if app.try_state::<crate::store::AppState>().is_none() { continue; }
        #[cfg(windows)]
        crate::aurelia_library::note_games(&app); // Core 3.3.0: when a game was last there, for Steam's two quiet minutes
        // Never alongside a suspend, resume or close in progress: those keep the list themselves.
        let ended = match OPS.try_lock() { Ok(_guard) => prune_ended(&app), Err(_) => false };
        let verdicts = refresh_verdicts(&app);
        if ended || verdicts { emit_state(&app); }
        // Every 30 s: when Windows is nearly out of commit, the oldest suspended game gives way.
        if tick % 10 == 0 && !state().games.is_empty() && platform::headroom() < LOW {
            let _guard = ops();
            if let Some(oldest) = oldest(None) {
                crate::log::warn("[core] quick resume: commit nearly gone; closing the oldest suspended game");
                gentle_close(&app, &oldest);
            }
        }
    }
}

/// Games that ended while suspended (a crash, Windows, a launcher): dropped from the list; helpers left let go.
fn prune_ended(app: &AppHandle) -> bool {
    let gone: Vec<Entry> = {
        let state = state();
        state.games.iter().filter(|game| !platform::alive(game.anchor)).cloned().collect()
    };
    if gone.is_empty() { return false; }
    for entry in &gone {
        for process in &entry.processes { platform::thaw(*process); }
        for &pid in &entry.muted { platform::unmute(pid); }
        crate::log::info(&format!("[core] quick resume: {} ended while suspended", entry.title));
        emit_phase(app, &entry.id, &entry.title, "ended", None, false);
    }
    // Core 2.4.0: Windows is ending the session, so this window may not live to show the notice: the next start does.
    if session_ending() { note_lost_at_end(&gone.iter().map(|entry| entry.title.clone()).collect::<Vec<_>>()); }
    let mut state = state();
    for entry in &gone {
        park_end(&mut state, &entry.id);
        state.games.retain(|game| game.id != entry.id);
    }
    save(&state);
    true
}

/// Running games, not suspended and not apps: (id, started).
fn running_games(app: &AppHandle) -> Vec<String> {
    let Some(state) = app.try_state::<crate::store::AppState>() else { return Vec::new() };
    let ids: Vec<String> = state.running.lock().unwrap_or_else(|e| e.into_inner()).iter()
        .filter(|session| session.detected).map(|session| session.id.clone()).collect();
    ids.into_iter().filter(|id| crate::find_game(&state, id).is_some_and(|game| !game.is_app()) && !parked(id)).collect()
}

fn refresh_verdicts(app: &AppHandle) -> bool {
    let next: HashMap<String, Verdict> = running_games(app).into_iter().map(|id| { let verdict = check(app, &id); (id, verdict) }).collect();
    let mut state = state();
    if state.verdicts == next { return false; }
    state.verdicts = next;
    true
}

// ---- The refusal rules ------------------------------------------------------------------------------------------

/// Whether this running game may be suspended now, and if not, one plain reason. In doubt, it may not.
pub fn check(app: &AppHandle, id: &str) -> Verdict {
    let enabled = enabled(app);
    let Some(state) = app.try_state::<crate::store::AppState>() else { return Verdict::no("Core is still starting.") };
    let game = crate::find_game(&state, id);
    let rules = Rules { parked: parked(id), enabled, known: game.is_some(), app: game.as_ref().is_some_and(|game| game.is_app()),
        never: never_suspend(app, id) };
    if let Some(verdict) = rules.verdict(game.as_ref().map_or("this game", |game| game.name.as_str())) { return verdict; }
    match game { Some(game) => platform::check(&game), None => Verdict::no("Core doesn't know this game.") }
}

/// The rules that come before anything is asked of Windows, in the order they're said. None: Windows is asked next.
#[derive(Clone, Copy, Default)]
pub(crate) struct Rules { pub parked: bool, pub enabled: bool, pub known: bool, pub app: bool, pub never: bool }

impl Rules {
    pub(crate) fn verdict(self, name: &str) -> Option<Verdict> {
        if self.parked { return Some(Verdict::no("It's already suspended.")); }
        if !self.enabled { return Some(Verdict::no("Quick Resume is off in Settings.")); }
        if !self.known { return Some(Verdict::no("Core doesn't know this game.")); }
        if self.app { return Some(Verdict::no("Only games can be suspended.")); }
        if self.never { return Some(Verdict::no(format!("You set {name} to never suspend."))); }
        None
    }
}

/// What Windows and the game's files said, in the order Core asks (cheapest and least intrusive first: a game's own
/// libraries are read only when nothing else refused). Each None is "nothing found"; Err is "couldn't tell".
pub(crate) struct Findings<'a> {
    pub name: &'a str,
    pub emulated: bool,
    pub processes_found: bool,
    pub online: Option<&'a str>,
    pub forge: Option<String>,
    /// None: no folder to scan. Some(Err): the folder couldn't be read.
    pub folder: Option<Result<Option<&'static str>, ()>>,
    pub running: Option<&'static str>,
}

impl Findings<'_> {
    /// Everything up to the game's own libraries. Some: refused. None: read them next (`after_modules`).
    pub(crate) fn verdict(&self) -> Option<Verdict> {
        let name = self.name;
        if !self.processes_found { return Some(Verdict::no(format!("Core can't find {name}'s processes, so it won't risk it."))); }
        if let Some(listed) = self.online {
            return Some(Verdict::no(format!("{listed} is played online; suspending it would drop you from the game.")));
        }
        if let Some(product) = &self.forge { return Some(Verdict::no(format!("{name} uses {product}, so Core won't suspend it."))); }
        // No folder, or one Core can't read (a Store game's): only the game's own libraries can clear it (after_modules).
        if !self.emulated {
            if let Some(Ok(Some(product))) = self.folder {
                return Some(Verdict::no(format!("{name} uses {product}, so Core won't suspend it.")));
            }
        }
        if let Some(product) = self.running {
            return Some(Verdict::no(format!("{product} is running, so Core won't suspend games right now.")));
        }
        None
    }

    /// The game's own libraries, once read. `modules`: Err when they couldn't be read.
    pub(crate) fn after_modules(&self, modules: Result<Option<&'static str>, ()>) -> Option<Verdict> {
        let name = self.name;
        let unreadable = !self.emulated && !matches!(self.folder, Some(Ok(None)));
        match modules {
            Ok(Some(product)) => Some(Verdict::no(format!("{name} has {product} loaded, so Core won't suspend it."))),
            Err(()) if unreadable => Some(Verdict::no(format!("Core can't look inside {name} for anti-cheat, so it won't risk it."))),
            _ => None,
        }
    }
}

/// The suspended game to close next to make room: the oldest, never the one being launched, never one tried already.
pub(crate) fn next_to_close<'a>(games: &'a [Entry], launching: Option<&str>, tried: &[String]) -> Option<&'a Entry> {
    games.iter().filter(|game| Some(game.id.as_str()) != launching && !tried.contains(&game.id)).min_by_key(|game| game.suspended_at)
}

/// Processes already held by another suspended game (two games on one emulator mustn't thaw each other).
pub(crate) fn held_by_others(games: &[Entry], id: &str) -> Vec<Proc> {
    games.iter().filter(|game| game.id != id).flat_map(|game| game.processes.iter().copied()).collect()
}

/// How far a page file Windows manages can still grow: up to three times the RAM, at most an eighth of its drive,
/// keeping 2 GB of the drive free (Scarlett's FreeCommit). `commit_limit` is RAM plus today's page file.
pub(crate) fn page_file_room(ram: u64, commit_limit: u64, drive_total: u64, drive_available: u64) -> u64 {
    let current = commit_limit.saturating_sub(ram);
    let cap = (3 * ram).min(drive_total / 8).max(current);
    cap.saturating_sub(current).min(drive_available.saturating_sub(2 * GB))
}

/// One game from the protected list (adapted from Scarlett's AntiCheatCheck.cs, MIT; see CREDITS.md), plus online games
/// whose session a freeze would drop. By Steam app id where it's certain, and by program name for every store.
pub(crate) struct Listed { pub name: &'static str, pub steam: &'static [u32], pub programs: &'static [&'static str] }

pub(crate) const ONLINE: &[Listed] = &[
    Listed { name: "Counter-Strike 2", steam: &[730], programs: &["cs2.exe"] },
    Listed { name: "Dota 2", steam: &[570], programs: &["dota2.exe"] },
    Listed { name: "Team Fortress 2", steam: &[440], programs: &["tf_win64.exe", "tf.exe"] },
    Listed { name: "Deadlock", steam: &[1422450], programs: &["deadlock.exe", "project8.exe"] },
    Listed { name: "Roblox", steam: &[], programs: &["robloxplayerbeta.exe"] },
    Listed { name: "VALORANT", steam: &[], programs: &["valorant.exe", "valorant-win64-shipping.exe"] },
    Listed { name: "League of Legends", steam: &[], programs: &["league of legends.exe", "leagueclient.exe"] },
    Listed { name: "Call of Duty", steam: &[1938090, 1962663, 2933620],
        programs: &["cod.exe", "modernwarfare.exe", "blackopscoldwar.exe", "blackops4.exe", "blackops3.exe", "s2_mp64_ship.exe", "iw7_ship.exe"] },
    Listed { name: "Fortnite", steam: &[], programs: &["fortniteclient-win64-shipping.exe", "fortniteclient-win64-shipping_eac.exe",
        "fortniteclient-win64-shipping_be.exe", "fortniteclient-win64-shipping_eac_eos.exe", "fortnitelauncher.exe"] },
    Listed { name: "Apex Legends", steam: &[1172470], programs: &["r5apex.exe", "r5apex_dx12.exe"] },
    Listed { name: "PUBG: BATTLEGROUNDS", steam: &[578080], programs: &["tslgame.exe"] },
    Listed { name: "Rainbow Six Siege", steam: &[359550], programs: &["rainbowsix.exe", "rainbowsix_be.exe", "rainbowsix_vulkan.exe"] },
    Listed { name: "Destiny 2", steam: &[1085660], programs: &["destiny2.exe"] },
    Listed { name: "EA SPORTS FC", steam: &[2195250, 2669320], programs: &["fc24.exe", "fc25.exe", "fc26.exe"] },
    Listed { name: "Genshin Impact", steam: &[], programs: &["genshinimpact.exe", "yuanshen.exe"] },
    Listed { name: "Honkai: Star Rail", steam: &[], programs: &["starrail.exe"] },
    Listed { name: "Zenless Zone Zero", steam: &[], programs: &["zenlesszonezero.exe"] },
    Listed { name: "Forza Horizon 5", steam: &[1551360], programs: &["forzahorizon5.exe"] },
    Listed { name: "Forza Horizon 6", steam: &[], programs: &["forzahorizon6.exe"] },
    Listed { name: "Escape from Tarkov", steam: &[], programs: &["escapefromtarkov.exe"] },
    Listed { name: "Rust", steam: &[252490], programs: &["rustclient.exe"] },
    Listed { name: "Grand Theft Auto V", steam: &[271590, 3240220], programs: &["gta5.exe", "gta5_enhanced.exe", "playgtav.exe"] },
    // Core's own additions: competitive and always-online games a freeze would drop from their match or server.
    Listed { name: "Overwatch 2", steam: &[2357570], programs: &["overwatch.exe"] },
    Listed { name: "Marvel Rivals", steam: &[2767030], programs: &["marvel-win64-shipping.exe", "marvelrivals_launcher.exe"] },
    Listed { name: "THE FINALS", steam: &[2073850], programs: &["discovery.exe"] },
    Listed { name: "Rocket League", steam: &[252950], programs: &["rocketleague.exe"] },
    Listed { name: "Halo Infinite", steam: &[1240440], programs: &["haloinfinite.exe"] },
    Listed { name: "Hunt: Showdown 1896", steam: &[594650], programs: &["huntgame.exe"] },
    Listed { name: "DayZ", steam: &[221100], programs: &["dayz_x64.exe"] },
    Listed { name: "Dead by Daylight", steam: &[381210], programs: &["deadbydaylight-win64-shipping.exe"] },
    Listed { name: "NARAKA: BLADEPOINT", steam: &[1203220], programs: &["narakabladepoint.exe"] },
    Listed { name: "Battlefield", steam: &[1517290, 2807960], programs: &["bf2042.exe", "bf6.exe"] },
    Listed { name: "ARC Raiders", steam: &[1808500], programs: &["pioneergame.exe"] },
    Listed { name: "Delta Force", steam: &[2507950], programs: &[] },
    Listed { name: "Warframe", steam: &[230410], programs: &["warframe.x64.exe"] },
    Listed { name: "Path of Exile", steam: &[238960, 2694490], programs: &["pathofexile.exe", "pathofexile_x64.exe", "pathofexilesteam.exe",
        "pathofexile_x64steam.exe"] },
    Listed { name: "Lost Ark", steam: &[1599340], programs: &["lostark.exe"] },
    Listed { name: "Diablo IV", steam: &[2344520], programs: &["diablo iv.exe"] },
    Listed { name: "World of Warcraft", steam: &[], programs: &["wow.exe", "wowclassic.exe"] },
];

pub(crate) fn listed(steam: Option<u32>, programs: &[String]) -> Option<&'static str> {
    ONLINE.iter().find(|entry| steam.is_some_and(|id| entry.steam.contains(&id))
        || programs.iter().any(|program| entry.programs.iter().any(|known| program.eq_ignore_ascii_case(known))))
        .map(|entry| entry.name)
}

/// Anti-cheat files and folders in a game's folder (names after Scarlett's MatchEntry, MIT): (anti-cheat, its name).
pub(crate) fn marker(name: &str, directory: bool, parent: Option<&str>) -> Option<&'static str> {
    let lower = name.to_ascii_lowercase();
    let starts = |prefix: &str| lower.starts_with(prefix);
    if directory {
        if lower.contains("easyanticheat") { return Some("Easy Anti-Cheat"); }
        if lower.contains("battleye") { return Some("BattlEye"); }
        if starts("eaanticheat") { return Some("EA anti-cheat"); }
        if lower == "gameguard" { return Some("GameGuard"); }
        if starts("xigncode") { return Some("XIGNCODE3"); }
        if lower.contains("anticheatexpert") { return Some("Anti-Cheat Expert"); }
        return None;
    }
    if lower == "start_protected_game.exe" || starts("easyanticheat") { return Some("Easy Anti-Cheat"); }
    if starts("beservice") || starts("beclient") { return Some("BattlEye"); }
    if starts("eaanticheat") { return Some("EA anti-cheat"); }
    if lower == "randgrid.sys" { return Some("Ricochet"); }
    if starts("mhyprot") || starts("hoyokprotect") { return Some("HoYoverse anti-cheat"); }
    if starts("gamemon") { return Some("GameGuard"); }
    if lower == "x3.xem" { return Some("XIGNCODE3"); }
    if starts("ace-") { return Some("Anti-Cheat Expert"); }
    if parent.is_some_and(|p| p.eq_ignore_ascii_case("pb")) && (starts("pbsvc") || starts("pbcl")) { return Some("PunkBuster"); }
    None
}

/// Anti-cheat programs, services and drivers, by name without ".exe" (Scarlett's list, MIT, plus the services and
/// kernel drivers behind them). Unlike Scarlett, Core counts Vanguard and PunkBuster for every game: in doubt, refuse.
pub(crate) fn anticheat_program(name: &str) -> Option<&'static str> {
    let lower = name.to_ascii_lowercase();
    let lower = lower.strip_suffix(".exe").or_else(|| lower.strip_suffix(".sys")).unwrap_or(&lower).to_owned();
    let starts = |prefix: &str| lower.starts_with(prefix);
    if starts("easyanticheat") || starts("eaclauncher") || lower == "start_protected_game" { return Some("Easy Anti-Cheat"); }
    if starts("beservice") || lower == "bedaisy" { return Some("BattlEye"); }
    if starts("eaanticheat") { return Some("EA anti-cheat"); }
    if matches!(lower.as_str(), "vgc" | "vgk" | "vgtray") { return Some("Riot Vanguard"); }
    if starts("randgrid") || starts("atvi-randgrid") { return Some("Ricochet"); }
    if starts("gamemon") || starts("npggsvc") { return Some("GameGuard"); }
    if starts("ace-") || starts("sguard64") || starts("sguardsvc64") || starts("anticheatexpert") { return Some("Anti-Cheat Expert"); }
    if starts("mhyprot") || starts("hoyokprotect") { return Some("HoYoverse anti-cheat"); }
    if starts("faceit") { return Some("FACEIT"); }
    if starts("pnkbstr") { return Some("PunkBuster"); }
    if starts("xhunter") || starts("xigncode") { return Some("XIGNCODE3"); }
    if starts("equ8") { return Some("EQU8"); }
    None
}

/// Libraries loaded in the game that belong to an anti-cheat (Scarlett's MatchModule, MIT, plus a catch-all).
pub(crate) fn anticheat_module(name: &str) -> Option<&'static str> {
    let lower = name.to_ascii_lowercase();
    let starts = |prefix: &str| lower.starts_with(prefix);
    if starts("easyanticheat") { return Some("Easy Anti-Cheat"); }
    if starts("beclient") { return Some("BattlEye"); }
    if starts("eaanticheat") { return Some("EA anti-cheat"); }
    if starts("gameguard") || starts("npgg") || starts("gamemon") { return Some("GameGuard"); }
    if lower == "x3.xem" { return Some("XIGNCODE3"); }
    if starts("ace-") || starts("anticheatexpert") { return Some("Anti-Cheat Expert"); }
    if starts("pbcl") || starts("pbag") || starts("pbsv") { return Some("PunkBuster"); }
    if starts("mhyprot") || starts("hoyokprotect") { return Some("HoYoverse anti-cheat"); }
    if lower.contains("anticheat") { return Some("an anti-cheat"); }
    None
}

/// Programs that are never frozen with a game, whatever folder they run from.
pub(crate) fn never_frozen(file: &str) -> bool {
    matches!(file.to_ascii_lowercase().as_str(),
        "explorer.exe" | "steam.exe" | "steamwebhelper.exe" | "steamservice.exe" | "gameoverlayui.exe" | "gameoverlayui64.exe"
        | "epicgameslauncher.exe" | "epicwebhelper.exe" | "eadesktop.exe" | "eabackgroundservice.exe" | "upc.exe" | "uplaywebcore.exe"
        | "battle.net.exe" | "agent.exe" | "galaxyclient.exe" | "galaxyclient helper.exe" | "gogservice.exe" | "rockstarservice.exe"
        | "launcher.exe" | "socialclubhelper.exe" | "msedgewebview2.exe" | "msedge.exe" | "conhost.exe" | "werfault.exe" | "dwm.exe"
        | "crashpad_handler.exe" | "crashreportclient.exe" | "unitycrashhandler64.exe" | "unitycrashhandler32.exe")
}

// ---- Suspend, resume, close -------------------------------------------------------------------------------------

/// Suspends a running game (Quick Resume). `in_ram`: for sleep, its memory stays put.
pub fn suspend(app: &AppHandle, id: &str, in_ram: bool) -> Result<Shown, String> {
    let _guard = ops();
    freeze(app, id, in_ram, true, true)
}

fn freeze(app: &AppHandle, id: &str, in_ram: bool, front: bool, checked: bool) -> Result<Shown, String> {
    // Core 3.3.0: the Control Center lets go of the game first ("Pause the game under the Control Center"): one hand on it.
    #[cfg(windows)]
    {
        let rested = crate::panel_hold::active() || crate::setup_pad::holding();
        crate::guide::let_game_go();
        if rested { std::thread::sleep(Duration::from_millis(120)); } // it draws again before its picture is taken
    }
    if checked {
        let verdict = check(app, id);
        if !verdict.ok { return Err(verdict.reason.unwrap_or_else(|| "Core won't suspend it.".into())); }
    }
    let title = title_of(app, id);
    let held: Vec<Proc> = held_by_others(&state().games, id);
    // 2.5.0: the picture of where he left off, while the game still draws. Not when a close that failed suspends it
    // again (`checked` false): that picture would be its "Quit?" box.
    let mut picture = |window: isize, pids: &[u32]| if checked { take_picture(id, &title, window, pids) };
    let entry = platform::freeze(id, &title, &held, in_ram, &mut picture)?;
    let shown = Shown { id: entry.id.clone(), title: entry.title.clone(), suspended_at: entry.suspended_at, memory_bytes: entry.memory_bytes };
    crate::log::info(&format!("[core] quick resume: suspended {title} ({} processes, {} MB{})", entry.processes.len(),
        entry.memory_bytes / (1 << 20), if in_ram { ", kept in RAM" } else { "" }));
    {
        let mut state = state();
        state.games.retain(|game| game.id != id);
        park_start(&mut state, id);
        state.games.push(entry);
        state.verdicts.remove(id);
        save(&state);
    }
    // The frozen window never stays in front: Core comes forward, where the pad always works.
    if front { core_to_front(app); }
    emit_phase(app, id, &title, "suspended", None, in_ram);
    emit_state(app);
    super::saves::after_suspend(app, id); // Core 3.1.0 (emulation item 1): the game's own save goes to RomM, in the background
    Ok(shown)
}

// ---- Quick Resume's picture (2.5.0) ---------------------------------------------------------------------------

/// Where a game's resume picture lives: Core's own data (%LOCALAPPDATA%\Core\QuickResume\pictures), one per game,
/// kept after a close ("Where you stopped"). Never in the captures folder, so Media never lists it.
pub(crate) fn picture_path(id: &str) -> Option<PathBuf> {
    folder().map(|folder| folder.join("pictures").join(format!("{}.png", picture_name(id))))
}

/// A game's id as a file name ("steam:1245620" → "steam_1245620").
pub(crate) fn picture_name(id: &str) -> String {
    let name: String = id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '.' { c } else { '_' }).collect();
    let name = name.trim_matches('.').to_owned();
    if name.is_empty() { "game".into() } else { name }
}

/// Takes the picture into a new file and puts it in place only once it saved, so a failed one never loses the last.
/// Logs "took the resume picture for <game>" or why not.
fn take_picture(id: &str, title: &str, window: isize, pids: &[u32]) {
    let Some(path) = picture_path(id) else {
        crate::log::warn(&format!("[core:resume] didn't take the resume picture for {title}: no data folder"));
        return;
    };
    if let Some(parent) = path.parent() {
        if let Err(error) = std::fs::create_dir_all(parent) {
            crate::log::warn(&format!("[core:resume] didn't take the resume picture for {title}: its folder ({error})"));
            return;
        }
    }
    let fresh = path.with_extension("new.png");
    let started = Instant::now();
    match crate::eternal::capture::resume_picture(window, pids, &fresh).and_then(|how| {
        std::fs::rename(&fresh, &path).map(|()| how).map_err(|error| format!("couldn't put it in place ({error})"))
    }) {
        Ok(how) => crate::log::info(&format!("[core:resume] took the resume picture for {title} ({how}, {} ms)", started.elapsed().as_millis())),
        Err(reason) => {
            let _ = std::fs::remove_file(&fresh);
            crate::log::info(&format!("[core:resume] didn't take the resume picture for {title}: {reason}"));
        }
    }
}

/// What the page needs to show a game's picture: where it is, and when it was taken (ms).
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Picture { pub path: String, pub at: i64 }

/// The game's resume picture, if Core has one, with the page allowed to read it.
pub fn picture(app: &AppHandle, id: &str) -> Option<Picture> {
    let path = picture_path(id)?;
    let modified = std::fs::metadata(&path).ok()?.modified().ok()?;
    let at = modified.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as i64;
    let _ = app.asset_protocol_scope().allow_file(&path);
    Some(Picture { path: path.to_string_lossy().into_owned(), at })
}

/// Core's window in front, on the main thread (as guide.rs's `guide_show_main` does it).
fn core_to_front(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || crate::launcher::to_front(&handle));
}

/// Lets a suspended game go without bringing it forward, and waits (up to 10 s) until its window answers again.
fn thaw_entry(app: &AppHandle, entry: &Entry) -> bool {
    for process in &entry.processes { platform::thaw(*process); }
    for &pid in &entry.muted { platform::unmute(pid); }
    {
        let mut state = state();
        park_end(&mut state, &entry.id);
        state.games.retain(|game| game.id != entry.id);
        save(&state);
    }
    emit_state(app);
    platform::alive(entry.anchor) && platform::wait_for_answer(&entry.processes, ANSWER_WAIT)
}

/// Core 3.4.0 (code check 36): a close that failed suspends the game again: the usual way first, then from the process
/// list saved when it was first suspended. Answers whether it is suspended again.
fn suspend_again(app: &AppHandle, entry: &Entry) -> Result<(), String> {
    let first = match freeze(app, &entry.id, false, false, false) { Ok(_) => return Ok(()), Err(why) => why };
    let again = platform::freeze_saved(entry).map_err(|why| format!("{first}; {why}"))?;
    crate::log::info(&format!("[core] quick resume: {} suspended again from its saved process list", entry.title));
    {
        let mut state = state();
        state.games.retain(|game| game.id != entry.id);
        park_start(&mut state, &entry.id);
        state.games.push(again);
        save(&state);
    }
    emit_phase(app, &entry.id, &entry.title, "suspended", None, false);
    emit_state(app);
    Ok(())
}

fn entry(id: &str) -> Option<Entry> { state().games.iter().find(|game| game.id == id).cloned() }

/// Resumes a suspended game and brings it to the front.
pub fn resume(app: &AppHandle, id: &str) -> Result<(), String> {
    let _guard = ops();
    let Some(entry) = entry(id) else { return Err("It isn't suspended any more.".into()) };
    emit_phase(app, id, &entry.title, "resuming", None, false);
    if !platform::alive(entry.anchor) {
        thaw_entry(app, &entry);
        emit_phase(app, id, &entry.title, "failed", Some("It ended while it was suspended."), false);
        return Err("It ended while it was suspended.".into());
    }
    let answered = thaw_entry(app, &entry);
    if !answered { crate::log::warn(&format!("[core] quick resume: {} took over 10 s to answer; brought forward anyway", entry.title)); }
    let front = crate::launcher::switch_to(app, id) || platform::front(&entry.processes);
    crate::log::info(&format!("[core] quick resume: resumed {} (front={front})", entry.title));
    emit_phase(app, id, &entry.title, "resumed", None, false);
    Ok(())
}

/// Core 3.4.0 (his 26 Dec ask, every way back wakes it first): window_dashboard.rs's focus of a window whose process is
/// suspended. Some(resumed) when it was suspended.
pub fn wake_pid(pid: u32) -> Option<bool> {
    let app = APP.get()?;
    let id = state().games.iter().find(|game| game.processes.iter().any(|process| process.pid == pid)).map(|game| game.id.clone())?;
    crate::log::info(&format!("[core] quick resume: woken first, its window was asked for ({id})"));
    Some(resume(app, &id).is_ok())
}

/// launcher.rs's `switch_to` for a suspended game: resume it instead (switching to a frozen window would only show
/// "Not responding"). Some(result) when the game was suspended.
pub fn switch_to(app: &AppHandle, id: &str) -> Option<bool> {
    if !parked(id) { return None; }
    Some(resume(app, id).is_ok())
}

/// launcher.rs's `close`: a suspended game is let go first, so it can hear the request to close and save.
pub fn before_close(app: &AppHandle, id: &str) {
    if !parked(id) { return; }
    let _guard = ops();
    if let Some(entry) = entry(id) {
        emit_phase(app, id, &entry.title, "closing", None, false);
        // Core 3.1.0 (QR1, H2): its windows stay under Core while it wakes to close; what shows is logged (quiet_close.rs).
        crate::eternal::quiet_close::begin(app, &entry.title, entry.processes.iter().map(|process| process.pid).collect());
        thaw_entry(app, &entry);
    }
}

/// Core 3.3.0: `close` for a suspended game that isn't among Aster's running ones (Core restarted, or it left the library):
/// the usual close would only wake it, and it would play on unseen while the page says it closed. Woken off screen, asked to
/// close and given `SAVE_GRACE`; one that won't is suspended again. None: the usual close has it.
pub fn close_unlisted(app: &AppHandle, id: &str) -> Option<Result<(), String>> {
    let listed = app.try_state::<crate::store::AppState>()
        .is_some_and(|state| state.running.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|session| session.id == id));
    if listed || !parked(id) { return None; }
    let _guard = ops();
    let entry = entry(id)?;
    emit_phase(app, id, &entry.title, "closing", None, false);
    crate::eternal::quiet_close::begin(app, &entry.title, entry.processes.iter().map(|process| process.pid).collect());
    thaw_entry(app, &entry);
    platform::ask_to_close(&entry.processes);
    let deadline = Instant::now() + SAVE_GRACE;
    while Instant::now() < deadline && platform::alive(entry.anchor) { std::thread::sleep(Duration::from_millis(100)); }
    if !platform::alive(entry.anchor) {
        crate::log::info(&format!("[core] quick resume: closed {}, which wasn't among the running games", entry.title));
        emit_phase(app, id, &entry.title, "closed", None, false);
        return Some(Ok(()));
    }
    crate::eternal::quiet_close::failed();
    // Core 3.4.0 (code check 36): suspended again from the saved process list, and the result checked: a game that
    // couldn't be suspended again is said to be running (it plays on with sound), never "suspended" or "closed".
    match suspend_again(app, &entry) {
        Ok(()) => {
            crate::log::warn(&format!("[core] quick resume: {} didn't close in 30 s; suspended again", entry.title));
            Some(Err(format!("{} wouldn't close, so it stays suspended.", entry.title)))
        }
        Err(why) => {
            crate::log::warn(&format!("[core] quick resume: {} didn't close in 30 s and couldn't be suspended again ({why}); it's still running", entry.title));
            emit_phase(app, id, &entry.title, "running", None, false);
            Some(Err(format!("{} wouldn't close and couldn't be suspended again, so it's still running.", entry.title)))
        }
    }
}

/// How long a game ended frozen gets to disappear (a big one takes a moment to let go of its memory).
const END_WAIT: Duration = Duration::from_secs(3);

/// Ends a suspended game at once, frozen as it is (no save). When Windows refuses, it stays in Quick Resume and this says so:
/// dropped from the list, nothing could ever wake it again.
pub fn force_close(app: &AppHandle, id: &str) -> Result<(), String> {
    let _guard = ops();
    let Some(entry) = entry(id) else { return Err("It isn't suspended any more.".into()) };
    // Windows remembers a program's mute after it ends: left muted, the game would have no sound the next time it's played.
    for &pid in &entry.muted { platform::unmute(pid); }
    for process in &entry.processes { platform::kill(*process); }
    let deadline = Instant::now() + END_WAIT;
    while platform::alive(entry.anchor) && Instant::now() < deadline { std::thread::sleep(Duration::from_millis(50)); }
    if platform::alive(entry.anchor) {
        crate::log::warn(&format!("[core] quick resume: Windows didn't let Core end {}; it stays suspended", entry.title));
        return Err(format!("Windows didn't let Core end {}.", entry.title));
    }
    // A helper Windows wouldn't end is let go, so nothing stays frozen with nobody to wake it.
    for process in &entry.processes { platform::thaw(*process); }
    crate::launcher::mark_closed(id.to_owned());
    {
        let mut state = state();
        park_end(&mut state, id);
        state.games.retain(|game| game.id != id);
        save(&state);
    }
    crate::log::info(&format!("[core] quick resume: force closed {}", entry.title));
    emit_phase(app, id, &entry.title, "closed", None, false);
    emit_state(app);
    Ok(())
}

/// Closes a suspended game giving it time to save: let go, asked to close, 30 s. One that won't end (a "Quit?" box,
/// a save that never ends) is suspended again and stays in Quick Resume, unless Warp's skip-the-prompt is on and a
/// prompt is up, when it's ended as Warp does. True when it ended.
fn gentle_close(app: &AppHandle, entry: &Entry) -> bool {
    emit_phase(app, &entry.id, &entry.title, "closing", None, false);
    if !thaw_entry(app, entry) && !platform::alive(entry.anchor) { return true; }
    platform::ask_to_close(&entry.processes);
    let deadline = Instant::now() + SAVE_GRACE;
    while Instant::now() < deadline && platform::alive(entry.anchor) {
        std::thread::sleep(Duration::from_millis(500));
    }
    if !platform::alive(entry.anchor) {
        crate::log::info(&format!("[core] quick resume: closed {} to make room", entry.title));
        emit_phase(app, &entry.id, &entry.title, "made-room", None, false);
        return true;
    }
    let pids: Vec<u32> = entry.processes.iter().map(|p| p.pid).collect();
    if crate::eternal::warp::warp_on() && crate::eternal::warp::prompt_up(&pids) {
        let closed = crate::launcher::close(app, &entry.id).is_ok();
        if closed { emit_phase(app, &entry.id, &entry.title, "made-room", None, false); }
        return closed;
    }
    // Core 3.4.0 (code check 36): the result of suspending it again is checked, and the real state reported.
    match suspend_again(app, entry) {
        Ok(()) => {
            crate::log::warn(&format!("[core] quick resume: {} didn't close in 30 s; suspended again", entry.title));
            emit_phase(app, &entry.id, &entry.title, "kept", None, false);
        }
        Err(why) => {
            crate::log::warn(&format!("[core] quick resume: {} didn't close in 30 s and couldn't be suspended again ({why}); it's still running", entry.title));
            emit_phase(app, &entry.id, &entry.title, "running", None, false);
        }
    }
    false
}

fn oldest(except: Option<&str>) -> Option<Entry> { next_to_close(&state().games, except, &[]).cloned() }

/// launcher.rs's `launch`: room for the new game. Games kept in RAM for sleep are paged out; then, while less than
/// ~10 GB of commit is free, the oldest suspended game is closed (given 30 s to save). A game that won't close stays.
pub fn before_launch(app: &AppHandle, id: &str) {
    if state().games.is_empty() { return; }
    let _guard = ops();
    let in_ram: Vec<Entry> = state().games.iter().filter(|game| game.in_ram).cloned().collect();
    for entry in &in_ram { platform::trim(&entry.processes); }
    if !in_ram.is_empty() {
        let mut state = state();
        for game in state.games.iter_mut() { game.in_ram = false; }
        save(&state);
    }
    let mut tried: Vec<String> = Vec::new();
    while platform::headroom() < RESERVE {
        let Some(entry) = next_to_close(&state().games, Some(id), &tried).cloned() else { break };
        tried.push(entry.id.clone());
        gentle_close(app, &entry);
    }
}

/// The game in front (or, with Core in front, the one game being played), for sleep.
fn front_game(app: &AppHandle) -> Option<String> {
    let running = running_games(app);
    if let Some(pid) = platform::foreground_pid() {
        if let Some(id) = crate::launcher::window_game_id(pid).filter(|id| running.contains(id)) { return Some(id); }
    }
    let state = app.try_state::<crate::store::AppState>()?;
    let sessions = state.running.lock().unwrap_or_else(|e| e.into_inner()).clone();
    sessions.into_iter().filter(|session| running.contains(&session.id)).max_by_key(|session| session.started_at).map(|session| session.id)
}

/// power.rs, just before Windows sleeps: the game in front is suspended (kept in RAM) and waits in Quick Resume.
pub fn before_sleep() {
    let Some(app) = APP.get() else { return };
    let Some(id) = front_game(app) else { return };
    let _guard = ops();
    match freeze(app, &id, true, true, true) {
        Ok(game) => crate::log::info(&format!("[core] quick resume: {} suspended for sleep", game.title)),
        Err(reason) => crate::log::info(&format!("[core] quick resume: sleeping without suspending {id}: {reason}")),
    }
    // Give Core's window a moment to come forward before Windows sleeps, so waking shows Core.
    std::thread::sleep(Duration::from_millis(300));
}

// ---- Commands ---------------------------------------------------------------------------------------------------

#[tauri::command]
pub async fn resume_state() -> Snapshot {
    tauri::async_runtime::spawn_blocking(|| snapshot(true)).await.unwrap_or_else(|_| Snapshot {
        suspended: Vec::new(), verdicts: HashMap::new(), free_bytes: 0, lost: Vec::new(),
    })
}

#[tauri::command]
pub async fn resume_check(app: AppHandle, id: String) -> Verdict {
    tauri::async_runtime::spawn_blocking(move || check(&app, &id)).await.unwrap_or_else(|_| Verdict::no("Core couldn't check it."))
}

#[tauri::command]
pub async fn resume_suspend(app: AppHandle, id: String) -> Result<Shown, String> {
    tauri::async_runtime::spawn_blocking(move || suspend(&app, &id, false)).await.map_err(|_| "Core couldn't suspend it.".to_owned())?
}

#[tauri::command]
pub async fn resume_resume(app: AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || resume(&app, &id)).await.map_err(|_| "Core couldn't resume it.".to_owned())?
}

/// Lets a suspended game go without bringing it forward (before Core's own close asks it to quit).
#[tauri::command]
pub async fn resume_release(app: AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || before_close(&app, &id)).await.map_err(|_| "Core couldn't wake it.".to_owned())
}

/// 2.5.0: the game's resume picture (path and when it was taken), or null when Core has none.
#[tauri::command]
pub async fn resume_picture(app: AppHandle, id: String) -> Option<Picture> {
    tauri::async_runtime::spawn_blocking(move || picture(&app, &id)).await.ok().flatten()
}

#[tauri::command]
pub async fn resume_force_close(app: AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || force_close(&app, &id)).await.map_err(|_| "Core couldn't close it.".to_owned())?
}

// ---- Windows ----------------------------------------------------------------------------------------------------

#[cfg(windows)]
mod platform {
    use super::{anticheat_module, anticheat_program, listed, marker, never_frozen, now_ms, page_file_room, Entry, Findings, Proc, Verdict};
    use std::collections::HashMap;
    use std::path::Path;
    use std::sync::{LazyLock, Mutex};
    use std::time::{Duration, Instant};
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, HWND, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Threading::{OpenProcess, TerminateProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
        PROCESS_SET_QUOTA, PROCESS_SUSPEND_RESUME, PROCESS_TERMINATE};

    #[link(name = "ntdll")]
    unsafe extern "system" {
        fn NtSuspendProcess(process: HANDLE) -> i32;
        fn NtResumeProcess(process: HANDLE) -> i32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn K32EmptyWorkingSet(process: HANDLE) -> i32;
        fn K32GetProcessMemoryInfo(process: HANDLE, counters: *mut Counters, size: u32) -> i32;
    }

    /// PROCESS_MEMORY_COUNTERS_EX.
    #[repr(C)]
    #[derive(Default)]
    struct Counters {
        cb: u32,
        page_fault_count: u32,
        peak_working_set_size: usize,
        working_set_size: usize,
        quota_peak_paged_pool_usage: usize,
        quota_paged_pool_usage: usize,
        quota_peak_non_paged_pool_usage: usize,
        quota_non_paged_pool_usage: usize,
        pagefile_usage: usize,
        peak_pagefile_usage: usize,
        private_usage: usize,
    }

    struct Handle(HANDLE);
    impl Drop for Handle {
        fn drop(&mut self) { unsafe { CloseHandle(self.0) }; }
    }

    fn open(process: Proc, rights: u32) -> Option<Handle> {
        if !alive(process) { return None; }
        let handle = unsafe { OpenProcess(rights, 0, process.pid) };
        (!handle.is_null()).then(|| Handle(handle))
    }

    pub fn alive(process: Proc) -> bool { crate::launch_curtain::live_process_creation(process.pid) == Some(process.created) }

    fn file_of(pid: u32) -> Option<String> {
        crate::launcher::exe_of(pid).map(|path| crate::launcher::file_name(&path).to_owned())
    }

    pub fn foreground_pid() -> Option<u32> { crate::eternal::procs::foreground_pid() }

    /// The game's processes, as the tracker knows them, less Core, launchers and anything another suspended game holds.
    fn processes(id: &str, held: &[Proc]) -> Vec<Proc> {
        let own = std::process::id();
        crate::launcher::game_audio_processes(id).into_iter()
            .map(|process| Proc { pid: process.pid, created: process.created })
            .filter(|process| process.pid != own && !held.contains(process))
            .filter(|process| file_of(process.pid).is_none_or(|file| !never_frozen(&file)))
            .collect()
    }

    fn area(hwnd: HWND) -> i64 {
        use windows_sys::Win32::Foundation::RECT;
        use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowRect;
        let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        if unsafe { GetWindowRect(hwnd, &mut rect) } == 0 { return 0; }
        i64::from(rect.right - rect.left).max(0) * i64::from(rect.bottom - rect.top).max(0)
    }

    fn largest_window(pids: &[u32]) -> Option<HWND> {
        crate::launcher::main_windows(pids).into_iter().max_by_key(|hwnd| area(*hwnd)).filter(|hwnd| area(*hwnd) > 0)
    }

    fn window_pid(hwnd: HWND) -> u32 {
        let mut pid = 0u32;
        unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(hwnd, &mut pid) };
        pid
    }

    // -- the refusal rules

    /// Folder scans, by folder: a game's files don't gain an anti-cheat while Core runs. Some(None): clean;
    /// Some(Some(product)): found; a folder that couldn't be read isn't kept.
    static SCANS: LazyLock<Mutex<HashMap<String, Option<&'static str>>>> = LazyLock::new(Default::default);

    /// Anti-cheat files three folders deep (Scarlett's depth). Err: the folder (or a folder in it) couldn't be read.
    fn scan(dir: &Path) -> Result<Option<&'static str>, ()> {
        let key = dir.to_string_lossy().to_lowercase();
        if let Some(found) = SCANS.lock().unwrap_or_else(|e| e.into_inner()).get(&key) { return Ok(*found); }
        let mut unreadable = false;
        let mut stack = vec![(dir.to_path_buf(), 0u32)];
        let mut seen = 0usize;
        let mut found = None;
        'walk: while let Some((folder, depth)) = stack.pop() {
            let Ok(entries) = std::fs::read_dir(&folder) else { unreadable = true; continue };
            let parent = folder.file_name().map(|name| name.to_string_lossy().into_owned());
            for entry in entries.flatten() {
                seen += 1;
                if seen > 40_000 { break 'walk; }
                let name = entry.file_name().to_string_lossy().into_owned();
                let directory = entry.file_type().is_ok_and(|kind| kind.is_dir());
                if let Some(product) = marker(&name, directory, parent.as_deref()) { found = Some(product); break 'walk; }
                if directory && depth < 3 { stack.push((entry.path(), depth + 1)); }
            }
        }
        if found.is_none() && unreadable { return Err(()); }
        SCANS.lock().unwrap_or_else(|e| e.into_inner()).insert(key, found);
        Ok(found)
    }

    /// Each process's libraries, read at most once a minute: a game's anti-cheat loads as it starts, and the verdicts are
    /// refreshed every 3 seconds, so the game isn't opened that often.
    static MODULE_SCANS: LazyLock<Mutex<HashMap<(u32, u64), (Instant, Result<Option<&'static str>, ()>)>>> = LazyLock::new(Default::default);
    const MODULE_RESCAN: Duration = Duration::from_secs(60);

    /// An anti-cheat library loaded in one of these processes. Err: a process's libraries couldn't be read.
    fn modules(processes: &[Proc]) -> Result<Option<&'static str>, ()> {
        let mut failed = false;
        let mut scans = MODULE_SCANS.lock().unwrap_or_else(|e| e.into_inner());
        scans.retain(|_, (at, _)| at.elapsed() < MODULE_RESCAN * 10);
        for process in processes {
            let key = (process.pid, process.created);
            let cached = scans.get(&key).filter(|(at, _)| at.elapsed() < MODULE_RESCAN).map(|(_, result)| *result);
            let result = match cached {
                Some(result) => result,
                None => { let result = modules_read(std::slice::from_ref(process)); scans.insert(key, (Instant::now(), result)); result }
            };
            match result { Ok(Some(product)) => return Ok(Some(product)), Err(()) => failed = true, Ok(None) => {} }
        }
        if failed { Err(()) } else { Ok(None) }
    }

    fn modules_read(processes: &[Proc]) -> Result<Option<&'static str>, ()> {
        use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Module32FirstW, Module32NextW,
            MODULEENTRY32W, TH32CS_SNAPMODULE, TH32CS_SNAPMODULE32};
        let mut failed = false;
        for process in processes {
            unsafe {
                let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPMODULE | TH32CS_SNAPMODULE32, process.pid);
                if snapshot == INVALID_HANDLE_VALUE || snapshot.is_null() { failed = true; continue; }
                let mut entry = MODULEENTRY32W { dwSize: std::mem::size_of::<MODULEENTRY32W>() as u32, ..Default::default() };
                let mut more = Module32FirstW(snapshot, &mut entry) != 0;
                let mut found = None;
                while more {
                    let end = entry.szModule.iter().position(|unit| *unit == 0).unwrap_or(entry.szModule.len());
                    if let Some(product) = anticheat_module(&String::from_utf16_lossy(&entry.szModule[..end])) { found = Some(product); break; }
                    more = Module32NextW(snapshot, &mut entry) != 0;
                }
                CloseHandle(snapshot);
                if found.is_some() { return Ok(found); }
            }
        }
        if failed { Err(()) } else { Ok(None) }
    }

    /// Any anti-cheat program running, or service or driver started.
    fn anticheat_running() -> Option<&'static str> {
        use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW,
            PROCESSENTRY32W, TH32CS_SNAPPROCESS};
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snapshot != INVALID_HANDLE_VALUE && !snapshot.is_null() {
                let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
                let mut more = Process32FirstW(snapshot, &mut entry) != 0;
                let mut found = None;
                while more {
                    let end = entry.szExeFile.iter().position(|unit| *unit == 0).unwrap_or(entry.szExeFile.len());
                    if let Some(product) = anticheat_program(&String::from_utf16_lossy(&entry.szExeFile[..end])) { found = Some(product); break; }
                    more = Process32NextW(snapshot, &mut entry) != 0;
                }
                CloseHandle(snapshot);
                if found.is_some() { return found; }
            }
        }
        services().into_iter().find_map(|name| anticheat_program(&name))
    }

    /// The names of every started service and driver.
    fn services() -> Vec<String> {
        use windows_sys::Win32::Foundation::ERROR_MORE_DATA;
        use windows_sys::Win32::System::Services::{CloseServiceHandle, EnumServicesStatusExW, OpenSCManagerW, ENUM_SERVICE_STATUS_PROCESSW,
            SC_ENUM_PROCESS_INFO, SC_MANAGER_ENUMERATE_SERVICE, SERVICE_ACTIVE, SERVICE_DRIVER, SERVICE_WIN32};
        let mut names = Vec::new();
        unsafe {
            let manager = OpenSCManagerW(std::ptr::null(), std::ptr::null(), SC_MANAGER_ENUMERATE_SERVICE);
            if manager.is_null() { return names; }
            // u64s, so the records laid over the buffer are aligned.
            let mut buffer = vec![0u64; 32 * 1024];
            let mut resume = 0u32;
            for _ in 0..8 {
                let (mut needed, mut count) = (0u32, 0u32);
                let ok = EnumServicesStatusExW(manager, SC_ENUM_PROCESS_INFO, SERVICE_WIN32 | SERVICE_DRIVER, SERVICE_ACTIVE,
                    buffer.as_mut_ptr() as *mut u8, (buffer.len() * 8) as u32, &mut needed, &mut count, &mut resume, std::ptr::null()) != 0;
                let more = !ok && windows_sys::Win32::Foundation::GetLastError() == ERROR_MORE_DATA;
                let items = std::slice::from_raw_parts(buffer.as_ptr() as *const ENUM_SERVICE_STATUS_PROCESSW, count as usize);
                for item in items {
                    let name = item.lpServiceName;
                    if name.is_null() { continue; }
                    let mut len = 0usize;
                    while *name.add(len) != 0 && len < 512 { len += 1; }
                    names.push(String::from_utf16_lossy(std::slice::from_raw_parts(name, len)));
                }
                if !more { break; }
                if needed as usize > buffer.len() * 8 { buffer = vec![0u64; needed as usize / 8 + 512]; }
            }
            CloseServiceHandle(manager);
        }
        names
    }

    /// Whether a process runs with an administrator's token. None: Windows wouldn't say.
    fn elevated(process: Proc) -> Option<bool> {
        use windows_sys::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
        let handle = open(process, PROCESS_QUERY_LIMITED_INFORMATION)?;
        unsafe {
            let mut token: HANDLE = std::ptr::null_mut();
            if OpenProcessToken(handle.0, TOKEN_QUERY, &mut token) == 0 { return None; }
            let token = Handle(token);
            let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
            let mut size = 0u32;
            let ok = GetTokenInformation(token.0, TokenElevation, &mut elevation as *mut _ as *mut core::ffi::c_void,
                std::mem::size_of::<TOKEN_ELEVATION>() as u32, &mut size) != 0;
            ok.then_some(elevation.TokenIsElevated != 0)
        }
    }

    fn core_elevated() -> bool {
        elevated(Proc { pid: std::process::id(), created: crate::launch_curtain::live_process_creation(std::process::id()).unwrap_or(0) })
            .unwrap_or(false)
    }

    pub fn check(game: &crate::model::Game) -> Verdict {
        let name = game.name.as_str();
        let processes = processes(&game.id, &[]);
        let programs: Vec<String> = processes.iter().filter_map(|process| file_of(process.pid)).collect();
        let emulated = game.emulation_platform.is_some() || game.source_id.starts_with("emu-");
        let dir = game.install_dir.as_deref().map(Path::new).filter(|dir| dir.is_dir());
        // Cheapest and least intrusive first; each step only once the ones before it found nothing. A game's own
        // libraries are read last, so a protected game is never opened that way when anything else already says no.
        let mut findings = Findings { name, emulated, processes_found: !processes.is_empty(),
            // A non-Steam copy's Steam id is a name match: still the same game, so it counts too (stricter).
            online: listed(game.steam_app_id, &programs), forge: None, folder: None, running: None };
        if let Some(refused) = findings.verdict() { return refused; }
        if !emulated {
            if let Some(dir) = dir {
                let forge = crate::eternal::forge::anticheat::check(game.steam_app_id, dir);
                if forge.protected { findings.forge = Some(forge.product.unwrap_or_else(|| "anti-cheat".into())); }
                if findings.forge.is_none() { findings.folder = Some(scan(dir)); }
            }
        }
        if let Some(refused) = findings.verdict() { return refused; }
        findings.running = anticheat_running();
        if let Some(refused) = findings.verdict() { return refused; }
        if let Some(refused) = findings.after_modules(modules(&processes)) { return refused; }
        let anchor = largest_window(&processes.iter().map(|p| p.pid).collect::<Vec<_>>()).map(window_pid)
            .filter(|pid| processes.iter().any(|p| p.pid == *pid));
        for process in &processes {
            match elevated(*process) {
                Some(true) if !core_elevated() => return Verdict::no(format!("{name} runs as administrator, so Windows won't let Core hold it.")),
                None if Some(process.pid) == anchor => return Verdict::no(format!("Windows won't say how {name} runs, so Core won't risk it.")),
                _ => {}
            }
        }
        let main = processes.iter().copied().find(|p| Some(p.pid) == anchor).unwrap_or(processes[0]);
        if open(main, PROCESS_SUSPEND_RESUME).is_none() {
            return Verdict::no(format!("Windows won't let Core hold {name}."));
        }
        Verdict::yes()
    }

    // -- memory

    fn private_bytes(handle: &Handle) -> u64 {
        let size = std::mem::size_of::<Counters>() as u32;
        let mut counters = Counters { cb: size, ..Default::default() };
        if unsafe { K32GetProcessMemoryInfo(handle.0, &mut counters, size) } == 0 { return 0; }
        counters.private_usage as u64
    }

    /// Pushes frozen processes' memory out to the page file.
    pub fn trim(processes: &[Proc]) {
        for process in processes {
            if let Some(handle) = open(*process, PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SET_QUOTA) {
                unsafe { K32EmptyWorkingSet(handle.0) };
            }
        }
    }

    /// Commit Windows can still hand out: what's free now, plus what a page file Windows manages can still grow by.
    pub fn headroom() -> u64 {
        use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
        let mut status: MEMORYSTATUSEX = unsafe { std::mem::zeroed() };
        status.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        if unsafe { GlobalMemoryStatusEx(&mut status) } == 0 { return u64::MAX; }
        status.ullAvailPageFile.saturating_add(page_file_growth(status.ullTotalPhys, status.ullTotalPageFile))
    }

    /// How far a system-managed page file can still grow: up to three times the RAM, at most an eighth of its drive,
    /// keeping 2 GB of the drive free (Scarlett's FreeCommit). Nothing for a fixed size.
    fn page_file_growth(ram: u64, commit_limit: u64) -> u64 {
        use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
        let Some(drive) = system_managed_drive() else { return 0 };
        let root: Vec<u16> = format!("{drive}:\\").encode_utf16().chain(Some(0)).collect();
        let (mut available, mut total, mut free) = (0u64, 0u64, 0u64);
        if unsafe { GetDiskFreeSpaceExW(root.as_ptr(), &mut available, &mut total, &mut free) } == 0 { return 0; }
        page_file_room(ram, commit_limit, total, available)
    }

    /// The drive of a page file Windows sizes itself ("?:\pagefile.sys", or one with sizes 0 0), if any.
    fn system_managed_drive() -> Option<char> {
        use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_MULTI_SZ};
        let key: Vec<u16> = "SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Memory Management".encode_utf16().chain(Some(0)).collect();
        let value: Vec<u16> = "PagingFiles".encode_utf16().chain(Some(0)).collect();
        let mut buffer = vec![0u16; 2048];
        let mut size = (buffer.len() * 2) as u32;
        let status = unsafe { RegGetValueW(HKEY_LOCAL_MACHINE, key.as_ptr(), value.as_ptr(), RRF_RT_REG_MULTI_SZ, std::ptr::null_mut(),
            buffer.as_mut_ptr() as *mut core::ffi::c_void, &mut size) };
        if status != 0 { return None; }
        let text = String::from_utf16_lossy(&buffer[..(size as usize / 2).min(buffer.len())]);
        let system = std::env::var("SystemDrive").ok().and_then(|drive| drive.chars().next()).unwrap_or('C');
        for line in text.split('\0').map(str::trim).filter(|line| !line.is_empty()) {
            let parts: Vec<&str> = line.split_whitespace().collect();
            let path = parts.first().copied().unwrap_or("");
            if path.starts_with("?:") { return Some(system); }
            let sizes = &parts[1..];
            if sizes.is_empty() || sizes.iter().all(|size| *size == "0") { return path.chars().next(); }
        }
        None
    }

    // -- sound

    pub fn unmute(pid: u32) { let _ = crate::eternal::mixer::set_pid_mute(pid, false); }

    // -- freezing

    /// A full-screen game often keeps its window always on top, which a frozen game can't let go of: it's asked to
    /// drop that first (Scarlett does the same).
    fn drop_topmost(pids: &[u32]) {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, HWND_NOTOPMOST,
            SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, WS_EX_TOPMOST};
        let mut dropped = false;
        for hwnd in crate::launcher::main_windows(pids) {
            unsafe {
                if GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOPMOST as isize != 0 {
                    SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
                    dropped = true;
                }
            }
        }
        if dropped { std::thread::sleep(Duration::from_millis(120)); }
    }

    pub fn freeze(id: &str, title: &str, held: &[Proc], in_ram: bool, picture: &mut dyn FnMut(isize, &[u32])) -> Result<Entry, String> {
        let processes = processes(id, held);
        if processes.is_empty() { return Err(format!("Core can't find {title}'s processes.")); }
        let pids: Vec<u32> = processes.iter().map(|p| p.pid).collect();
        let window = largest_window(&pids);
        // 2.5.0: the resume picture, before anything changes.
        picture(window.map_or(0, |hwnd| hwnd as isize), &pids);
        let anchor_pid = window.map(window_pid).filter(|pid| pids.contains(pid)).unwrap_or(pids[0]);
        let anchor = processes.iter().copied().find(|p| p.pid == anchor_pid).unwrap_or(processes[0]);
        drop_topmost(&pids);
        // Sound first: muted while it can still be heard going quiet, and put back on resume.
        let mut muted = Vec::new();
        for &pid in &pids {
            if crate::eternal::mixer::set_pid_mute(pid, true) { muted.push(pid); }
        }
        let mut frozen: Vec<(Proc, Handle)> = Vec::new();
        for process in &processes {
            let handle = open(*process, PROCESS_SUSPEND_RESUME | PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SET_QUOTA)
                .or_else(|| open(*process, PROCESS_SUSPEND_RESUME | PROCESS_QUERY_LIMITED_INFORMATION));
            let taken = handle.filter(|handle| unsafe { NtSuspendProcess(handle.0) } >= 0);
            match taken {
                Some(handle) => frozen.push((*process, handle)),
                None if process.pid == anchor.pid => {
                    // The game itself can't be held: everything goes back as it was.
                    for (_, handle) in &frozen { unsafe { NtResumeProcess(handle.0) }; }
                    for &pid in &muted { unmute(pid); }
                    return Err(format!("Windows didn't let Core hold {title}."));
                }
                None => crate::log::info(&format!("[core] quick resume: {title}: helper {} left running (Windows refused)", process.pid)),
            }
        }
        let memory_bytes = frozen.iter().map(|(_, handle)| private_bytes(handle)).sum();
        if !in_ram {
            for (_, handle) in &frozen { unsafe { K32EmptyWorkingSet(handle.0) }; }
        }
        Ok(Entry {
            id: id.to_owned(), title: title.to_owned(), suspended_at: now_ms(), memory_bytes,
            processes: frozen.iter().map(|(process, _)| *process).collect(), anchor, muted, in_ram,
        })
    }

    /// Core 3.4.0 (code check 36): suspends a game again from the process list Core saved when it first suspended it
    /// (after a Core restart its running record is gone, so `freeze` can't find it). The game itself must be held.
    pub fn freeze_saved(saved: &Entry) -> Result<Entry, String> {
        let live: Vec<Proc> = saved.processes.iter().copied().filter(|process| alive(*process)).collect();
        if !alive(saved.anchor) { return Err(format!("{} isn't running any more.", saved.title)); }
        let mut muted = Vec::new();
        for process in &live { if crate::eternal::mixer::set_pid_mute(process.pid, true) { muted.push(process.pid); } }
        let mut frozen: Vec<(Proc, Handle)> = Vec::new();
        for process in &live {
            let handle = open(*process, PROCESS_SUSPEND_RESUME | PROCESS_QUERY_LIMITED_INFORMATION);
            match handle.filter(|handle| unsafe { NtSuspendProcess(handle.0) } >= 0) {
                Some(handle) => frozen.push((*process, handle)),
                None if process.pid == saved.anchor.pid => {
                    for (_, handle) in &frozen { unsafe { NtResumeProcess(handle.0) }; }
                    for &pid in &muted { unmute(pid); }
                    return Err(format!("Windows didn't let Core hold {}.", saved.title));
                }
                None => {}
            }
        }
        let memory_bytes = frozen.iter().map(|(_, handle)| private_bytes(handle)).sum();
        for (_, handle) in &frozen { unsafe { K32EmptyWorkingSet(handle.0) }; }
        Ok(Entry { id: saved.id.clone(), title: saved.title.clone(), suspended_at: now_ms(), memory_bytes,
            processes: frozen.iter().map(|(process, _)| *process).collect(), anchor: saved.anchor, muted, in_ram: false })
    }

    /// Lets one frozen process go (once: Windows counts suspends, so another holder's own freeze stays).
    pub fn thaw(process: Proc) {
        if let Some(handle) = open(process, PROCESS_SUSPEND_RESUME) { unsafe { NtResumeProcess(handle.0) }; }
    }

    pub fn kill(process: Proc) {
        if let Some(handle) = open(process, PROCESS_TERMINATE) { unsafe { TerminateProcess(handle.0, 1) }; }
    }

    /// Waits until the game's main window answers a message (Windows' ghost goes once it does).
    pub fn wait_for_answer(processes: &[Proc], wait: Duration) -> bool {
        use windows_sys::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, SMTO_NORMAL, WM_NULL};
        let pids: Vec<u32> = processes.iter().map(|p| p.pid).collect();
        let deadline = Instant::now() + wait;
        loop {
            let Some(hwnd) = largest_window(&pids) else { return true };
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() { return false; }
            let mut result = 0usize;
            let answered = unsafe { SendMessageTimeoutW(hwnd, WM_NULL, 0, 0, SMTO_NORMAL, left.as_millis().min(u128::from(u32::MAX)) as u32, &mut result) } != 0;
            if answered { return true; }
            if Instant::now() >= deadline { return false; }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    pub fn front(processes: &[Proc]) -> bool {
        let pids: Vec<u32> = processes.iter().map(|p| p.pid).collect();
        largest_window(&pids).is_some_and(crate::launcher::focus_window_firmly)
    }

    /// What Alt+F4 sends, to each of the game's windows.
    pub fn ask_to_close(processes: &[Proc]) {
        use windows_sys::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_CLOSE};
        let pids: Vec<u32> = processes.iter().map(|p| p.pid).collect();
        for hwnd in crate::launcher::main_windows(&pids) { unsafe { PostMessageW(hwnd, WM_CLOSE, 0, 0) }; }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{Entry, Proc, Verdict};
    use std::time::Duration;
    pub fn alive(_: Proc) -> bool { false }
    pub fn foreground_pid() -> Option<u32> { None }
    pub fn check(_: &crate::model::Game) -> Verdict { Verdict::no("Quick Resume needs Windows.") }
    pub fn trim(_: &[Proc]) {}
    pub fn headroom() -> u64 { u64::MAX }
    pub fn unmute(_: u32) {}
    pub fn freeze(_: &str, _: &str, _: &[Proc], _: bool, _: &mut dyn FnMut(isize, &[u32])) -> Result<Entry, String> { Err("Quick Resume needs Windows.".into()) }
    pub fn thaw(_: Proc) {}
    pub fn freeze_saved(_: &Entry) -> Result<Entry, String> { Err("Quick Resume needs Windows.".into()) }
    pub fn kill(_: Proc) {}
    pub fn wait_for_answer(_: &[Proc], _: Duration) -> bool { false }
    pub fn front(_: &[Proc]) -> bool { false }
    pub fn ask_to_close(_: &[Proc]) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picture_names_are_file_safe() {
        assert_eq!(picture_name("steam:1245620"), "steam_1245620");
        assert_eq!(picture_name("emu:snes/Super Metroid (USA).sfc"), "emu_snes_Super_Metroid__USA_.sfc");
        assert_eq!(picture_name(".."), "game");
        assert_eq!(picture_name(""), "game");
        assert!(picture_path("steam:1").map_or(true, |path| path.ends_with("pictures/steam_1.png") || path.ends_with("pictures\\steam_1.png")));
    }

    #[test]
    fn lists_match_by_id_and_program() {
        assert_eq!(listed(Some(730), &[]), Some("Counter-Strike 2"));
        assert_eq!(listed(None, &["R5Apex.exe".into()]), Some("Apex Legends"));
        assert_eq!(listed(Some(1245620), &["eldenring.exe".into()]), None);
    }

    #[test]
    fn anticheat_names() {
        assert_eq!(anticheat_program("EasyAntiCheat_EOS.exe"), Some("Easy Anti-Cheat"));
        assert_eq!(anticheat_program("vgk"), Some("Riot Vanguard"));
        assert_eq!(anticheat_program("Steam.exe"), None);
        assert_eq!(marker("BEClient_x64.dll", false, None), Some("BattlEye"));
        assert_eq!(marker("pbsvc.exe", false, Some("pb")), Some("PunkBuster"));
        assert_eq!(marker("pbsvc.exe", false, Some("data")), None);
        assert_eq!(anticheat_module("EasyAntiCheat_x64.dll"), Some("Easy Anti-Cheat"));
        assert_eq!(anticheat_module("d3d12.dll"), None);
    }

    fn entry(id: &str, at: i64, pids: &[u32]) -> Entry {
        let processes: Vec<Proc> = pids.iter().map(|&pid| Proc { pid, created: u64::from(pid) * 10 }).collect();
        Entry { id: id.into(), title: id.into(), suspended_at: at, memory_bytes: 0, anchor: processes[0], processes,
            muted: Vec::new(), in_ram: false }
    }

    fn findings(name: &str) -> Findings<'_> {
        Findings { name, emulated: false, processes_found: true, online: None, forge: None, folder: Some(Ok(None)), running: None }
    }

    #[test]
    fn settings_rules_come_first_in_order() {
        let ok = Rules { parked: false, enabled: true, known: true, app: false, never: false };
        assert!(ok.verdict("Hades").is_none());
        let reason = |rules: Rules| rules.verdict("Hades").and_then(|verdict| verdict.reason).unwrap();
        assert_eq!(reason(Rules { parked: true, enabled: false, ..ok }), "It's already suspended.");
        assert_eq!(reason(Rules { enabled: false, never: true, ..ok }), "Quick Resume is off in Settings.");
        assert_eq!(reason(Rules { known: false, ..ok }), "Core doesn't know this game.");
        assert_eq!(reason(Rules { app: true, ..ok }), "Only games can be suspended.");
        assert_eq!(reason(Rules { never: true, ..ok }), "You set Hades to never suspend.");
        assert!(!Rules::default().verdict("x").unwrap().ok);
    }

    #[test]
    fn findings_refuse_with_one_reason() {
        assert!(findings("Hades").verdict().is_none());
        assert!(findings("Hades").after_modules(Ok(None)).is_none());
        fn no(findings: Findings<'_>) -> String { findings.verdict().unwrap().reason.unwrap() }
        assert!(no(Findings { processes_found: false, ..findings("Hades") }).contains("can't find"));
        assert!(no(Findings { online: Some("Apex Legends"), ..findings("Apex") }).starts_with("Apex Legends is played online"));
        assert!(no(Findings { forge: Some("BattlEye".into()), ..findings("DayZ") }).contains("uses BattlEye"));
        assert!(no(Findings { folder: Some(Ok(Some("Easy Anti-Cheat"))), ..findings("Elden") }).contains("Easy Anti-Cheat"));
        assert!(no(Findings { running: Some("Riot Vanguard"), ..findings("Hades") }).starts_with("Riot Vanguard is running"));
        // Online comes before anti-cheat: one plain reason, the most useful one.
        let both = Findings { online: Some("Fortnite"), running: Some("Easy Anti-Cheat"), ..findings("Fortnite") };
        assert!(no(both).starts_with("Fortnite"));
    }

    #[test]
    fn unreadable_games_are_refused_when_in_doubt() {
        // A folder Core couldn't read is cleared only by reading the game's libraries.
        let store = Findings { folder: Some(Err(())), ..findings("Forza") };
        assert!(store.verdict().is_none());
        assert!(store.after_modules(Ok(None)).is_none());
        assert!(store.after_modules(Err(())).unwrap().reason.unwrap().contains("won't risk it"));
        // No folder at all counts as unreadable too.
        let nowhere = Findings { folder: None, ..findings("Loose") };
        assert!(!nowhere.after_modules(Err(())).unwrap().ok);
        // A clean folder and unreadable libraries (a protected helper) is still fine.
        assert!(findings("Hades").after_modules(Err(())).is_none());
        // An anti-cheat library always refuses, emulated or not.
        let emulated = Findings { emulated: true, folder: None, ..findings("Dolphin") };
        assert!(emulated.after_modules(Err(())).is_none());
        assert!(!emulated.after_modules(Ok(Some("an anti-cheat"))).unwrap().ok);
        // An emulator's folder markers don't count (the ROM isn't the emulator), but a running anti-cheat does.
        let emulated_marked = Findings { folder: Some(Ok(Some("BattlEye"))), ..emulated };
        assert!(emulated_marked.verdict().is_none());
    }

    #[test]
    fn room_is_made_oldest_first() {
        let games = vec![entry("b", 200, &[2]), entry("a", 100, &[1]), entry("c", 300, &[3])];
        assert_eq!(next_to_close(&games, None, &[]).map(|game| game.id.as_str()), Some("a"));
        assert_eq!(next_to_close(&games, Some("a"), &[]).map(|game| game.id.as_str()), Some("b"));
        assert_eq!(next_to_close(&games, None, &["a".into(), "b".into()]).map(|game| game.id.as_str()), Some("c"));
        assert!(next_to_close(&games, Some("c"), &["a".into(), "b".into()]).is_none());
        assert!(next_to_close(&[], None, &[]).is_none());
    }

    #[test]
    fn processes_held_by_another_game_are_skipped() {
        let games = vec![entry("one", 1, &[10, 11]), entry("two", 2, &[20])];
        let held = held_by_others(&games, "one");
        assert_eq!(held, vec![Proc { pid: 20, created: 200 }]);
        assert_eq!(held_by_others(&games, "three").len(), 3);
        // A reused pid (other start time) isn't the held process.
        assert!(!held.contains(&Proc { pid: 20, created: 1 }));
    }

    #[test]
    fn page_file_room_follows_windows_limits() {
        // 32 GB RAM, 8 GB page file now, a 1 TB drive with 500 GB free: up to 96 GB, so 88 GB more.
        assert_eq!(page_file_room(32 * GB, 40 * GB, 1024 * GB, 500 * GB), 88 * GB);
        // A small drive: an eighth of it caps the file.
        assert_eq!(page_file_room(32 * GB, 40 * GB, 256 * GB, 200 * GB), 24 * GB);
        // Almost no free space: 2 GB is always left.
        assert_eq!(page_file_room(32 * GB, 40 * GB, 1024 * GB, 3 * GB), GB);
        assert_eq!(page_file_room(32 * GB, 40 * GB, 1024 * GB, GB), 0);
        // Already past the cap: no more growth.
        assert_eq!(page_file_room(16 * GB, 80 * GB, 1024 * GB, 500 * GB), 0);
    }

    #[test]
    fn services_drivers_and_helpers() {
        assert_eq!(anticheat_program("BEDaisy.sys"), Some("BattlEye"));
        assert_eq!(anticheat_program("vgk.sys"), Some("Riot Vanguard"));
        assert_eq!(anticheat_program("EasyAntiCheat_EOS"), Some("Easy Anti-Cheat"));
        assert_eq!(anticheat_program("FACEIT"), Some("FACEIT"));
        assert_eq!(anticheat_program("atvi-randgrid_sr"), Some("Ricochet"));
        assert_eq!(anticheat_program("mhyprot3"), Some("HoYoverse anti-cheat"));
        assert_eq!(anticheat_program("Audiosrv"), None);
        assert_eq!(marker("EasyAntiCheat", true, None), Some("Easy Anti-Cheat"));
        assert_eq!(marker("BattlEye", true, None), Some("BattlEye"));
        assert_eq!(marker("Binaries", true, None), None);
        assert!(never_frozen("Steam.exe") && never_frozen("steamwebhelper.exe") && never_frozen("explorer.exe"));
        assert!(!never_frozen("eldenring.exe"));
        assert_eq!(listed(None, &["CS2.EXE".into()]), Some("Counter-Strike 2"));
        assert_eq!(listed(Some(1172470), &[]), Some("Apex Legends"));
    }

    #[test]
    fn parked_time_counts_once() {
        let mut state = State::default();
        park_start(&mut state, "g");
        std::thread::sleep(Duration::from_millis(5));
        park_end(&mut state, "g");
        *STATE.lock().unwrap() = state;
        assert!(parked_time("g").is_some());
        assert!(parked_time("g").is_none());
    }
}
