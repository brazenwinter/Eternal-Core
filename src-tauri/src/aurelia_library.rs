//! Steam library work done by Aurelia (https://github.com/Drackrath/Aurelia, by Drackrath,
//! GPL-3.0-or-later) once its Steam session is linked: update checks and downloads, file
//! checks, moves between Steam libraries and uninstalls, all without Steam's window. Without
//! the session, or whenever Aurelia declines before touching a file, the Steam client does the
//! work as before.
//!
//! Updates follow Aurelia's own design (src/steam_client/stage.rs): while Steam is open the new
//! build downloads into a stage beside the game, and only moving it in needs Steam closed,
//! because a running Steam writes its own copy of the game's record back. Aster closes Steam for
//! that only when nothing needs it: no game running or starting and no Steam download, in
//! console and desktop mode alike. Steam then starts again with -silent while Aster keeps its
//! startup and self-update windows hidden (steam_update_client::open_silently). Pads keep
//! working throughout, since Aster reads them itself, and the Steam Controller's desktop mouse
//! stays off while Steam is away (steam_controller.rs). Otherwise the
//! staged update waits and goes in as soon as Steam closes by itself.
//!
//! Games still start through Steam whenever Steam knows them (Steam Input, the overlay,
//! achievements, cloud saves and DRM need it): only the new-install gap in aurelia_steam.rs
//! starts a game's program directly.
//!
//! Part of Aster, GPL-3.0-or-later.
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use aurelia::core::error::{classify, ErrorKind};
use aurelia::core::models::{DownloadProgressState, DownloadState, LibraryGame};
use aurelia::steam_client::SteamClient;
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};

use crate::failure::{self, Code, Failure};
use crate::install::{self, Progress};
use crate::model::Game;
use crate::store::AppState;

const UPDATE_FAILED: &str = "The update didn't finish";
const NO_ROOM: &str = "Not enough disk space";
const GAME_RUNNING: &str = "Close the game before updating it";
const MOVE_UNAVAILABLE: &str = "This game can't be moved";
const MOVE_CANCELED: &str = "Move canceled. The game is still where it was.";
const NOT_A_LIBRARY: &str = "Choose one of your Steam libraries";
const ALREADY_THERE: &str = "This game is already in that library";
const MOVE_FAILED: &str = "The game couldn't be moved. It stays where it was";
const STEAM_IN_USE: &str = "Steam is in use right now. Try again when no game is running";
const MOVING: &str = "Steam is busy moving a game. Try again when it's done";
const GOING_IN: &str = "Steam is closed for a moment while an update goes in. Try again when it's done"; // Core 3.3.0
const UNINSTALL_FAILED: &str = "Some game files are in use. Close the game and try again.";

/// Aurelia's own check is a Steam request per game: often enough to catch a patch the same day.
const CHECK_EVERY: Duration = Duration::from_secs(2 * 60 * 60);
const FIRST_CHECK: Duration = Duration::from_secs(3 * 60);
/// A check this old no longer stands in for the other ways Aster finds updates.
const CHECK_KEPT: Duration = Duration::from_secs(3 * 60 * 60);
/// A game launched through Steam may take this long to show up as running.
const LAUNCH_SETTLE: Duration = Duration::from_secs(180);
/// Between two attempts to restart Steam for the same staged updates.
const RESTART_RETRY: Duration = Duration::from_secs(10 * 60);
/// A Steam game waits at most this long while an update goes in.
const LAUNCH_WAIT: Duration = Duration::from_secs(240);

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// Run on Aurelia's runtime from a thread outside any async runtime.
fn block<T: Send + 'static>(work: impl Future<Output = T> + Send + 'static) -> Option<T> {
    let rt = crate::aurelia_steam::runtime().ok()?;
    rt.block_on(rt.spawn(work)).ok()
}

// ---- Steam closed by Aster --------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq)]
enum Hold {
    /// Staged updates are going in; a Steam game waits for them.
    Update,
    /// A game is moving to another library; a Steam game can't start meanwhile.
    Move,
}

struct Gate {
    hold: Option<Hold>,
    /// Steam launches between their request and the game showing up as running.
    launching: usize,
    last_launch: Option<Instant>,
    /// Core 3.3.0: starts (or restarts) of Steam itself under way, for no game.
    starting: usize,
}

static GATE: Mutex<Gate> = Mutex::new(Gate { hold: None, launching: 0, last_launch: None, starting: 0 });

/// Held by a Steam launch until its request has gone out.
pub(crate) struct LaunchPermit;

impl Drop for LaunchPermit {
    fn drop(&mut self) {
        let mut gate = lock(&GATE);
        gate.launching = gate.launching.saturating_sub(1);
        gate.last_launch = Some(Instant::now());
    }
}

/// A Steam game starts only while Steam is Steam's own: it waits for an update going in and is
/// refused during a move, so a launch never starts Steam halfway through either.
pub(crate) async fn launch_permit() -> Result<LaunchPermit, String> {
    let deadline = Instant::now() + LAUNCH_WAIT;
    loop {
        {
            let mut gate = lock(&GATE);
            match gate.hold {
                Some(Hold::Move) => return Err(MOVING.into()),
                Some(Hold::Update) if Instant::now() < deadline => {}
                _ => {
                    gate.launching += 1;
                    return Ok(LaunchPermit);
                }
            }
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}

/// Core 3.3.0: held by whatever else starts a closed Steam, or closes it and starts it again, until its request has gone
/// out: a move or an update going in keeps Steam closed for its files, and a Steam started in the middle would take them.
pub(crate) struct StartPermit;

impl Drop for StartPermit {
    fn drop(&mut self) {
        let mut gate = lock(&GATE);
        gate.starting = gate.starting.saturating_sub(1);
    }
}

/// How long a start waits for updates going in, which takes moments. A move can take an hour: that is said at once.
const START_WAIT: Duration = Duration::from_secs(60);

/// None: not yet.
fn ask_start(since: Instant) -> Option<Result<StartPermit, String>> {
    let mut gate = lock(&GATE);
    match gate.hold {
        None => { gate.starting += 1; Some(Ok(StartPermit)) }
        Some(Hold::Move) => Some(Err(MOVING.into())),
        Some(Hold::Update) if since.elapsed() >= START_WAIT => Some(Err(GOING_IN.into())),
        Some(Hold::Update) => None,
    }
}

pub(crate) async fn start_permit() -> Result<StartPermit, String> {
    let since = Instant::now();
    loop {
        if let Some(answer) = ask_start(since) { return answer; }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}

/// `start_permit` for a thread that may wait.
pub(crate) fn start_permit_here() -> Result<StartPermit, String> {
    let since = Instant::now();
    loop {
        if let Some(answer) = ask_start(since) { return answer; }
        std::thread::sleep(Duration::from_millis(500));
    }
}

/// Core 3.4.0 (code check N0240): `start_permit` without waiting, for a press that opens a link (its thread mustn't stall).
pub(crate) fn start_permit_now() -> Result<StartPermit, String> {
    ask_start(Instant::now()).unwrap_or_else(|| Err(GOING_IN.into()))
}

/// Ends the hold however the work ends.
struct Held;

impl Drop for Held {
    fn drop(&mut self) {
        lock(&GATE).hold = None;
    }
}

/// Steam's own record of the game it runs right now.
fn steam_runs_a_game() -> bool {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Valve\Steam").ok()
        .and_then(|key| key.get_value::<u32, _>("RunningAppID").ok())
        .is_some_and(|id| id != 0)
}

/// When a game was last seen running. Steam uploads cloud saves after a game ends, so it is
/// left alone for a while after that.
static LAST_GAME: Mutex<Option<Instant>> = Mutex::new(None);
const AFTER_GAME: Duration = Duration::from_secs(120);

pub(crate) fn note_games(app: &AppHandle) {
    // Core 3.3.0: a game suspended in Quick Resume counts as running (eternal/resume.rs also calls this every 3 s, so the
    // two minutes hold while the worker below is busy).
    if !lock(&app.state::<AppState>().running).is_empty() || crate::eternal::resume::any_parked() || steam_runs_a_game() {
        *lock(&LAST_GAME) = Some(Instant::now());
    }
}

/// Why Steam can't be closed now, if anything stops it. Only games and Steam's own work do: the
/// restart happens in console and desktop mode alike, and every pad keeps driving Aster through
/// it because Aster reads them itself (guide.rs, steam_controller.rs), never through Steam.
fn busy_reason(app: &AppHandle, gate: &Gate) -> Option<&'static str> {
    if gate.hold.is_some() { return Some("busy"); }
    if gate.launching > 0 || gate.starting > 0 || gate.last_launch.is_some_and(|at| at.elapsed() < LAUNCH_SETTLE) { return Some("launch"); }
    note_games(app);
    if lock(&LAST_GAME).is_some_and(|at| at.elapsed() < AFTER_GAME) { return Some("game"); }
    if !crate::library::steam::downloading().is_empty() { return Some("steam-download"); }
    if crate::aurelia_steam::installing() { return Some("install"); }
    if crate::eternal::steam_silent::driving_install() { return Some("steam-download"); } // Core 3.3.0: Core is asking Steam for a download
    None
}

/// Core 3.3.0: why nothing else may close Steam now (eternal/aster_guards.rs `steam_must_stay`): a game, or this file's own work.
pub(crate) fn steam_must_stay(app: &AppHandle) -> Option<&'static str> {
    {
        let gate = lock(&GATE);
        if gate.hold.is_some() { return Some("Steam is busy with a game's files. Try again when it's done"); }
        // Core 3.5.0 (code check N0669): the game may take minutes to show as running after its launch went out.
        if gate.launching > 0 || gate.last_launch.is_some_and(|at| at.elapsed() < LAUNCH_SETTLE) {
            return Some("A game is starting. Steam restarts only with nothing in the way");
        }
    }
    app.try_state::<AppState>()?;
    note_games(app);
    lock(&LAST_GAME).is_some_and(|at| at.elapsed() < AFTER_GAME)
        .then_some("A game is running, suspended or closed in the last two minutes. Steam restarts only with nothing in the way")
}

/// Take Steam for `hold`. With `need_free` Steam must also be free to close.
fn take_steam(app: &AppHandle, hold: Hold, need_free: bool) -> Result<Held, &'static str> {
    let mut gate = lock(&GATE);
    if need_free {
        if let Some(reason) = busy_reason(app, &gate) { return Err(reason); }
    } else if gate.hold.is_some() || gate.launching > 0 || gate.starting > 0 {
        return Err("busy");
    }
    gate.hold = Some(hold);
    Ok(Held)
}

/// Close Steam the way Aurelia does (SteamClient::shutdown_steam: `steam.exe -shutdown`, then
/// wait for it to exit). A slow exit gets a second half minute before giving up.
fn close_steam() -> bool {
    if SteamClient::steam_is_running() && SteamClient::shutdown_steam().is_err() {
        let deadline = Instant::now() + Duration::from_secs(30);
        while SteamClient::steam_is_running() {
            if Instant::now() >= deadline { return false; }
            std::thread::sleep(Duration::from_millis(500));
        }
    }
    true
}

/// Start Steam again out of sight: -silent, with its startup and self-update windows hidden.
fn open_steam_hidden() {
    if SteamClient::steam_is_running() { return; }
    let started = crate::library::steam::steam_client()
        .is_some_and(|client| crate::steam_update_client::open_silently(&client, "").is_ok());
    if started {
        crate::log::info("[steam.updates] Steam started again in the background");
    } else {
        failure::warn(Code::SteamRestartFailed, "steam updates: Steam didn't start again");
    }
}

/// Core 3.4.0: after a close that timed out, Steam may still finish closing. It's watched for two minutes and
/// started again out of sight if it does, so it's never left closed (one watcher at a time).
fn reopen_if_it_closes_late() {
    static WATCHING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    use std::sync::atomic::Ordering;
    if !SteamClient::steam_is_running() { return open_steam_hidden(); }
    if WATCHING.swap(true, Ordering::SeqCst) { return; }
    std::thread::spawn(|| {
        let until = Instant::now() + Duration::from_secs(120);
        while Instant::now() < until {
            std::thread::sleep(Duration::from_secs(2));
            if !SteamClient::steam_is_running() {
                crate::log::info("[steam.updates] Steam closed late; starting it again in the background");
                open_steam_hidden();
                break;
            }
        }
        WATCHING.store(false, Ordering::SeqCst);
    });
}

/// A game Aster installed beside an open Steam is unknown to that Steam until it starts again, and a game
/// started without Steam misses what Steam does first: the install script, the cloud saves, its agreement.
/// As soon as Steam is free it is restarted out of sight, the way staged updates go in, so the game then
/// starts through Steam like any other. While Steam is busy (a game, a download) the wait goes on.
pub(crate) fn let_steam_read_new_installs(app: &AppHandle) {
    static WATCHING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    use std::sync::atomic::Ordering;
    if WATCHING.swap(true, Ordering::SeqCst) { return; }
    let app = app.clone();
    std::thread::spawn(move || {
        let start = Instant::now();
        let mut said = "";
        // Core 3.3.0: as long as it takes (he may play all evening), and the row in Activities says why it waits.
        while start.elapsed() < Duration::from_secs(24 * 60 * 60) {
            std::thread::sleep(Duration::from_secs(5));
            if !crate::aurelia_steam::any_waiting() { break; }
            let held = match take_steam(&app, Hold::Update, true) {
                Ok(held) => held,
                Err(reason) => {
                    if reason != said { crate::log::info(&format!("[steam.install] Steam restarts to read the new game when it is free ({reason})")); }
                    if reason != said { crate::eternal::direct_jobs::restart_waits(&app, reason); }
                    said = reason;
                    continue;
                }
            };
            crate::log::info("[steam.install] closing Steam so that it reads the new game");
            let closed = close_steam();
            if !closed { failure::warn(Code::SteamRestartFailed, "steam install: Steam didn't close; the new game starts beside it"); }
            // Never left closed.
            if closed { open_steam_hidden(); } else { reopen_if_it_closes_late(); }
            drop(held);
            if closed { break; }
            // Core 3.4.0: Steam wouldn't close (a dialog open, say): asked again after a while, not every few seconds.
            let pause = Instant::now() + RESTART_RETRY;
            while Instant::now() < pause && crate::aurelia_steam::any_waiting() { std::thread::sleep(Duration::from_secs(5)); }
        }
        WATCHING.store(false, Ordering::SeqCst);
    });
}

// ---- Jobs ---------------------------------------------------------------------------------

enum Job {
    Update { appid: u32, asked: bool },
    Verify(u32),
    /// Steam › Properties › General › Language: the game's language depots swapped by Aurelia.
    Language { appid: u32, language: String },
    /// DLC the account owns, installed into the game from its DLC list (steam_dlc.rs).
    Dlc { appid: u32, dlcs: Vec<u32> },
}

/// Language switches downloaded and staged, waiting like staged updates for Steam to be free.
static LANGUAGE_WAITING: Mutex<BTreeMap<u32, String>> = Mutex::new(BTreeMap::new());
/// DLC still to go in, the first one staged, waiting the same way.
static DLC_WAITING: Mutex<BTreeMap<u32, Vec<u32>>> = Mutex::new(BTreeMap::new());
/// Core 3.4.0: DLC chosen after a staged one, queued again once Steam is back instead of downloaded while Core
/// keeps Steam closed.
static DLC_AFTER: Mutex<Vec<(u32, Vec<u32>)>> = Mutex::new(Vec::new());

fn queue_dlc_after(app: &AppHandle) {
    let after = std::mem::take(&mut *lock(&DLC_AFTER));
    for (appid, dlcs) in after {
        let id = format!("steam:{appid}");
        if let Err(failure) = install_dlc(app, &id, dlcs) {
            crate::log::warn(&format!("[steam.dlc] {id}: the rest of the DLC couldn't be queued again ({})", failure.message()));
        }
    }
}

static QUEUE: Mutex<VecDeque<Job>> = Mutex::new(VecDeque::new());
static WAKE: Condvar = Condvar::new();
/// Games with a job queued or running, so a second request joins the first.
static TAKEN: Mutex<BTreeSet<u32>> = Mutex::new(BTreeSet::new());

impl Job {
    fn appid(&self) -> u32 {
        match self { Self::Update { appid, .. } | Self::Verify(appid) | Self::Language { appid, .. } | Self::Dlc { appid, .. } => *appid }
    }
}

fn enqueue(appid: u32, job: Job) -> bool {
    if !lock(&TAKEN).insert(appid) { return false; }
    lock(&STOPPED).remove(&appid);
    // Core 3.3.0: a place in Core's one line for every store, before the worker sees the job.
    crate::eternal::download_queue::join(&format!("steam:{appid}"), crate::eternal::download_queue::Route::SteamLibrary);
    lock(&QUEUE).push_back(job);
    WAKE.notify_one();
    true
}

/// Core 3.3.0: the line moved: the worker looks whether one of its jobs may start.
pub(crate) fn line_moved() { WAKE.notify_one(); }

/// Core 3.3.0: jobs he canceled while they ran.
static STOPPED: Mutex<BTreeSet<u32>> = Mutex::new(BTreeSet::new());

/// Core 3.3.0: the first job whose turn it is in Core's line.
fn whose_turn(queue: &VecDeque<Job>) -> Option<usize> {
    use crate::eternal::download_queue::{turn, Turn};
    queue.iter().position(|job| turn(&format!("steam:{}", job.appid())) != Turn::Wait)
}

/// Core 3.3.0: Cancel on an update, file check, language or DLC of the direct route. One that waits goes at once; one that
/// runs stops at its next file and leaves the game as it was (it writes beside the game until it goes in).
pub(crate) fn cancel_job(app: &AppHandle, id: &str) -> bool {
    let Some(appid) = steam_appid(id) else { return false };
    let waiting = {
        let mut queue = lock(&QUEUE);
        let at = queue.iter().position(|job| job.appid() == appid);
        at.and_then(|at| queue.remove(at)).is_some()
    };
    if waiting {
        lock(&TAKEN).remove(&appid);
        install::mark_content(id, None);
        crate::eternal::download_queue::leave(id);
        publish(app, id, "canceled", 0, 0);
        return true;
    }
    if !lock(&TAKEN).contains(&appid) || lock(&MOVES).contains(&appid) { return false; }
    lock(&STOPPED).insert(appid);
    true
}

/// Core 3.3.0: what is downloaded and waits for Steam to be free, for its row in the queue.
pub(crate) fn staged() -> Vec<(String, &'static str)> {
    let waiting: Vec<u32> = lock(&WAITING).keys().copied().collect();
    waiting.into_iter().map(|appid| (format!("steam:{appid}"), if lock(&LANGUAGE_WAITING).contains_key(&appid) { "language" }
        else if lock(&DLC_WAITING).contains_key(&appid) { "dlc" } else { "update" })).collect()
}

/// How a staged update waits.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Ready {
    /// Downloaded beside the game: closing Steam for a moment puts it in.
    Staged,
    /// No room for a stage: the update downloads in place once Steam is closed by the player.
    SteamClosed,
}

static WAITING: Mutex<BTreeMap<u32, Ready>> = Mutex::new(BTreeMap::new());
/// The installed build each waiting update was prepared for.
static WAITING_FROM: Mutex<BTreeMap<u32, u64>> = Mutex::new(BTreeMap::new());
/// Updates already announced as waiting, so the player hears once per update.
static ANNOUNCED: Mutex<BTreeSet<u32>> = Mutex::new(BTreeSet::new());

struct Found {
    at: Instant,
    /// Title and the build installed when the update was found.
    titles: BTreeMap<u32, (String, Option<u64>)>,
}

/// Another build is in place than the one an update was found for: Steam, or the player in Steam's window,
/// updated the game meanwhile. An unreadable record says nothing.
fn superseded(before: Option<u64>, now: Option<u64>) -> bool {
    matches!((before, now), (Some(before), Some(now)) if before != now)
}

static FOUND: Mutex<Option<Found>> = Mutex::new(None);

/// The updates Aurelia's last check found, while that check is recent: it compares each
/// installed depot with the one Steam serves on the game's branch, betas included, which is
/// more exact than a build number. None without the session or a recent check.
pub(crate) fn found_updates() -> Option<Vec<(u32, String)>> {
    if !crate::aurelia_steam::linked_now() { return None; }
    let titles = lock(&FOUND).as_ref().filter(|found| found.at.elapsed() < CHECK_KEPT)?.titles.clone();
    // The check is kept for hours: a game Steam updated since then has no update to show.
    Some(titles.into_iter().filter(|(id, (_, before))| !superseded(*before, installed_build(*id)))
        .map(|(id, (title, _))| (id, title)).collect())
}

fn forget_update(appid: u32) {
    if let Some(found) = lock(&FOUND).as_mut() { found.titles.remove(&appid); }
    lock(&WAITING_FROM).remove(&appid);
    leave_waiting(appid);
    lock(&ANNOUNCED).remove(&appid);
}

/// Core 3.5.0 (code check N0668): one game's waiting entry is shared by its update, language and DLC; it goes only
/// when none of them still waits, so finishing one kind doesn't strand the other.
fn leave_waiting(appid: u32) {
    let others = lock(&LANGUAGE_WAITING).contains_key(&appid) || lock(&DLC_WAITING).contains_key(&appid)
        || lock(&WAITING_FROM).contains_key(&appid);
    if !others { lock(&WAITING).remove(&appid); }
}

/// Steam is never closed for an update it has already put in itself.
fn drop_superseded() {
    let waiting: Vec<(u32, u64)> = lock(&WAITING_FROM).iter().map(|(id, build)| (*id, *build)).collect();
    for (appid, before) in waiting {
        if lock(&LANGUAGE_WAITING).contains_key(&appid) || lock(&DLC_WAITING).contains_key(&appid) { continue; }
        if !superseded(Some(before), installed_build(appid)) { continue; }
        crate::log::info(&format!("[steam.updates] steam:{appid}: Steam updated it meanwhile, nothing left to put in"));
        forget_update(appid);
        if let Some(path) = crate::library::steam::manifest_path(appid) { aurelia::steam_client::drop_stage_if_steam_installed(&path); }
    }
}

/// The player asked for this update: Aurelia takes it when its session is linked. False leaves
/// it to Steam.
pub(crate) fn take_update(app: &AppHandle, id: &str) -> bool {
    let Some(appid) = steam_appid(id) else { return false };
    if !crate::aurelia_steam::linked_now() || install::updating(id) { return false; }
    if enqueue(appid, Job::Update { appid, asked: true }) {
        publish(app, id, "pending", 0, 0);
    }
    true
}

fn steam_appid(id: &str) -> Option<u32> {
    id.strip_prefix("steam:")?.parse().ok().filter(|appid| *appid > 0)
}

/// Starts the worker that checks, downloads and puts in updates, one job at a time.
pub(crate) fn start(app: AppHandle) {
    if !crate::eternal::direct_downloads::library_worker_starts() { return; } // Core 3.3.0: only with his switch on; also asked when he turns it on
    let _ = std::thread::Builder::new().name("steam-library".into()).spawn(move || worker(app));
}

fn worker(app: AppHandle) {
    // Reads the session once, so the async commands know whether it is linked.
    let _ = crate::aurelia_steam::linked();
    let mut next_check = Instant::now() + FIRST_CHECK;
    let mut last_restart: Option<Instant> = None;
    let mut last_reason = "";
    loop {
        let job = {
            let queue = lock(&QUEUE);
            // Core 3.3.0: the job whose turn it is in Core's line, not simply the first (turn() answers the same again).
            let (mut queue, _) = WAKE.wait_timeout_while(queue, Duration::from_secs(20), |queue| whose_turn(queue).is_none())
                .unwrap_or_else(|e| e.into_inner());
            whose_turn(&queue).and_then(|at| queue.remove(at))
        };
        if let Some(job) = job {
            let appid = match job {
                Job::Update { appid, asked } => { update(&app, appid, asked); appid }
                Job::Verify(appid) => { verify(&app, appid); appid }
                Job::Language { appid, language } => { switch_language(&app, appid, language); appid }
                Job::Dlc { appid, dlcs } => { install_dlcs(&app, appid, dlcs); appid }
            };
            lock(&TAKEN).remove(&appid);
            lock(&STOPPED).remove(&appid);
            crate::eternal::download_queue::leave(&format!("steam:{appid}")); // Core 3.3.0
            continue;
        }
        note_games(&app);
        if !crate::aurelia_steam::linked() { continue; }
        if Instant::now() >= next_check {
            check(&app);
            next_check = Instant::now() + CHECK_EVERY;
            continue;
        }
        put_in_waiting(&app, &mut last_restart, &mut last_reason);
    }
}

// ---- Progress -------------------------------------------------------------------------------

fn publish(app: &AppHandle, id: &str, state: &str, downloaded: u64, total: u64) {
    let downloaded = if total > 0 { downloaded.min(total) } else { downloaded };
    let percent = if total > 0 { (100.0 * downloaded as f64 / total as f64) as f32 } else { 0.0 };
    install::publish_update(app, Progress {
        id: id.to_owned(), state: state.to_owned(), percent, downloaded, total, error: None, error_code: None,
    }, "steam");
}

fn publish_failure(app: &AppHandle, id: &str, failure: Failure) {
    install::publish_update(app, Progress {
        id: id.to_owned(), state: "error".into(), error_code: failure.code.published(),
        error: Some(failure.into_message()), ..Default::default()
    }, "steam");
}

fn game_running(app: &AppHandle, id: &str) -> bool {
    crate::eternal::resume::in_use(app, id) // Core 3.3.0: also one suspended in Quick Resume
}

fn installed_build(appid: u32) -> Option<u64> {
    let path = crate::library::steam::manifest_path(appid)?;
    crate::library::steam::read_title_manifest(appid, &path)?.build_id
}

/// A stage Aurelia left for this game, beside the library's common folder or inside the game.
fn stage_on_disk(appid: u32) -> bool {
    let Some(path) = crate::library::steam::manifest_path(appid) else { return false };
    let Some(apps) = path.parent() else { return false };
    let beside = apps.join("aurelia-staging").join(appid.to_string());
    let inside = install_dir(&path).map(|dir| dir.join(".aurelia-staging").join(appid.to_string()));
    beside.is_dir() || inside.is_some_and(|dir| dir.is_dir())
}

fn install_dir(manifest: &Path) -> Option<PathBuf> {
    let text = std::fs::read_to_string(manifest).ok()?;
    let document = crate::vdf::parse(text.trim_start_matches('\u{feff}'));
    let folder = document.get("AppState")?.str("installdir")?.to_owned();
    if folder.is_empty() || folder.contains(['\\', '/', ':']) || folder == "." || folder == ".." { return None; }
    Some(manifest.parent()?.join("common").join(folder))
}

/// What one run of Aurelia's update came to.
enum Pass {
    /// The new build is in place.
    Applied,
    /// Downloaded and staged; Steam has to close for it to go in.
    Staged,
    /// Nothing staged: the update can only go in with Steam closed.
    SteamClosed,
    /// Steam is updating the game itself.
    SteamHasIt,
    /// There is nothing to update after all.
    Nothing,
    /// Declined before writing a file: Steam can still do it.
    Declined(&'static str),
    Failed(Failure),
    /// Core 3.3.0: he canceled it.
    Stopped,
}

async fn run_update(app: AppHandle, id: String, appid: u32) -> Pass {
    run_pass(app, id, appid, Work::Update).await
}

/// What one pass of Aurelia does to an installed game.
enum Work {
    Update,
    /// Its language switch.
    Language(String),
    /// One owned DLC put into the game's folder and appmanifest.
    Dlc(u32),
}

/// One run of Aurelia's update, language switch or DLC install: all of them stage beside the
/// game while Steam is open and need Steam closed only to move the stage in.
async fn run_pass(app: AppHandle, id: String, appid: u32, work: Work) -> Pass {
    let Ok(mut client) = SteamClient::new() else { return Pass::Declined("unavailable") };
    if client.restore_session().await.is_err() { return Pass::Declined("session"); }
    if matches!(work, Work::Update) && aurelia::core::config::game_pin_state(appid).await.0 { return Pass::Nothing; }
    let shared = Arc::new(std::sync::RwLock::new(DownloadState::default()));
    let abort = shared.read().map(|state| state.abort_signal.clone()).unwrap_or_default(); // Core 3.3.0: Cancel
    let started = match &work {
        Work::Language(language) => client.set_game_language(appid, language, shared).await,
        Work::Dlc(dlc) => {
            // Aurelia installs a DLC into whichever game it belongs to: only into this one.
            if client.resolve_dlc_parent(*dlc).await != Some(appid) { return Pass::Declined("other-game"); }
            client.install_game(*dlc, aurelia::core::models::DepotPlatform::Windows,
                aurelia::steam_client::InstallOptions::default(), shared).await
        }
        Work::Update => client.update_game(appid, shared).await,
    };
    let mut events = match started {
        Ok(events) => events,
        Err(error) => return match classify(&error).kind {
            ErrorKind::SteamDownloading => Pass::SteamHasIt,
            ErrorKind::NotFound => Pass::Declined("not-installed"),
            _ => Pass::Declined("refused"),
        },
    };
    let (mut wrote, mut total, mut next_report) = (false, 0u64, Instant::now());
    // Core 3.3.0: Cancel stops the download where Aurelia looks for it, between files.
    let canceled = || lock(&STOPPED).contains(&appid);
    loop {
        if canceled() { abort.store(true, std::sync::atomic::Ordering::Release); }
        let event = match tokio::time::timeout(Duration::from_millis(500), events.recv()).await {
            Err(_) => continue,
            Ok(None) => break,
            Ok(Some(event)) => event,
        };
        match event.state {
            DownloadProgressState::Completed => return Pass::Applied,
            DownloadProgressState::Failed if canceled() => return Pass::Stopped,
            DownloadProgressState::Failed => {
                return match event.error_kind {
                    Some(ErrorKind::SteamRunning) if wrote || stage_on_disk(appid) => Pass::Staged,
                    Some(ErrorKind::SteamRunning) => Pass::SteamClosed,
                    Some(ErrorKind::SteamDownloading) => Pass::SteamHasIt,
                    // Core 3.5.0 (code check N0670): "nothing to do" only for an update; a language or DLC change failed.
                    Some(ErrorKind::SteamConfigMismatch) if matches!(work, Work::Update) => Pass::Nothing,
                    Some(ErrorKind::SteamConfigMismatch) => Pass::Declined("config"),
                    Some(ErrorKind::DiskFull) => Pass::Failed(Failure::fixed(Code::SteamDiskFull, NO_ROOM)),
                    kind if !wrote => {
                        crate::log::info(&format!("steam update steam:{appid}: Aurelia declined kind={kind:?}"));
                        Pass::Declined("refused")
                    }
                    kind => {
                        failure::warn(Code::SteamDirectUpdateFailed, &format!("steam update steam:{appid}: stopped kind={kind:?}"));
                        Pass::Failed(Failure::fixed(Code::SteamDirectUpdateFailed, UPDATE_FAILED))
                    }
                };
            }
            DownloadProgressState::Queued => {}
            state => {
                wrote |= event.bytes_downloaded > 0;
                if event.total_bytes > 0 { total = event.total_bytes; }
                if Instant::now() >= next_report {
                    publish(&app, &id, "downloading", event.bytes_downloaded, total);
                    install::show_phase(&app, &id, (state == DownloadProgressState::Verifying).then_some(install::Phase::Verifying));
                    next_report = Instant::now() + Duration::from_secs(1);
                }
            }
        }
    }
    if canceled() { return Pass::Stopped; }
    Pass::Failed(Failure::fixed(Code::SteamDirectUpdateFailed, UPDATE_FAILED))
}

/// One update: the player's request (`asked`) or one the check found.
fn update(app: &AppHandle, appid: u32, asked: bool) {
    let id = format!("steam:{appid}");
    if game_running(app, &id) {
        if asked { publish_failure(app, &id, Failure::fixed(Code::SteamDirectUpdateFailed, GAME_RUNNING)); }
        // Core 3.3.0: one the check found has had its row since it joined the queue; the next check finds it again.
        else { publish(app, &id, "untracked", 0, 0); }
        return;
    }
    let before = installed_build(appid);
    publish(app, &id, "pending", 0, 0);
    let pass = block(run_update(app.clone(), id.clone(), appid))
        .unwrap_or(Pass::Declined("unavailable"));
    settle(app, &id, appid, before, pass, asked);
}

fn settle(app: &AppHandle, id: &str, appid: u32, before: Option<u64>, pass: Pass, asked: bool) {
    match pass {
        Pass::Applied => {
            forget_update(appid);
            if installed_build(appid) != before {
                crate::log::info(&format!("[steam.updates] steam:{appid} updated without Steam's window"));
                publish(app, id, "done", 0, 0);
            } else {
                publish(app, id, "untracked", 0, 0);
            }
        }
        Pass::Staged | Pass::SteamClosed => {
            let ready = if matches!(pass, Pass::Staged) { Ready::Staged } else { Ready::SteamClosed };
            lock(&WAITING).insert(appid, ready);
            match before {
                Some(build) => { lock(&WAITING_FROM).insert(appid, build); }
                None => { lock(&WAITING_FROM).remove(&appid); }
            }
            crate::log::info(&format!("[steam.updates] steam:{appid} ready, waiting for Steam to be free"));
            publish(app, id, "untracked", 0, 0);
        }
        Pass::SteamHasIt | Pass::Nothing => {
            if matches!(pass, Pass::Nothing) { forget_update(appid); }
            publish(app, id, "untracked", 0, 0);
        }
        Pass::Declined(why) => {
            failure::log("INFO", Code::SteamDirectDeclined, &format!("steam update steam:{appid}: left to Steam ({why})"));
            publish(app, id, "untracked", 0, 0);
            if asked {
                if let Err(error) = tauri::async_runtime::block_on(crate::steam_install::start_update(app, id)) {
                    publish_failure(app, id, Failure::new(Code::SteamUpdateUnconfirmed, error));
                }
            }
        }
        Pass::Failed(failure) => {
            lock(&WAITING).remove(&appid);
            lock(&WAITING_FROM).remove(&appid);
            publish_failure(app, id, failure);
        }
        // Core 3.3.0. 3.4.0 (code check 39): a canceled update leaves the waiting list too, or it started again 20 s later.
        Pass::Stopped => { lock(&WAITING).remove(&appid); publish(app, id, "canceled", 0, 0) }
    }
}

/// Put in the updates waiting for Steam: at once when Steam is closed, or by closing Steam for
/// a moment when nothing needs it. Told to the player once when they have to wait.
fn put_in_waiting(app: &AppHandle, last_restart: &mut Option<Instant>, last_reason: &mut &'static str) {
    drop_superseded();
    let waiting: Vec<(u32, Ready)> = lock(&WAITING).iter().map(|(id, ready)| (*id, *ready)).collect();
    if waiting.is_empty() { return; }
    if !SteamClient::steam_is_running() {
        for (appid, ready) in waiting {
            let id = format!("steam:{appid}");
            if game_running(app, &id) { continue; }
            // A stage goes in within moments: a Steam launch waits for it. An in-place update
            // is a whole download, so launches go on as usual and Aurelia keeps Steam's files safe.
            let _held = match ready {
                Ready::Staged => match take_steam(app, Hold::Update, false) { Ok(held) => Some(held), Err(_) => return },
                Ready::SteamClosed => None,
            };
            put_in_reserved(app, appid);
        }
        queue_dlc_after(app);
        return;
    }
    let staged: Vec<u32> = waiting.iter().filter(|(_, ready)| *ready == Ready::Staged).map(|(id, _)| *id).collect();
    let ready_now = !staged.is_empty() && last_restart.is_none_or(|at| at.elapsed() >= RESTART_RETRY);
    let taken = if ready_now { take_steam(app, Hold::Update, true) } else { Err("waiting") };
    let held = match taken {
        Ok(held) => held,
        Err(reason) => {
            if reason != *last_reason {
                crate::log::info(&format!("[steam.updates] {} update(s) wait: Steam is not free ({reason})", waiting.len()));
                *last_reason = reason;
            }
            announce(app, waiting.iter().map(|(id, _)| *id));
            return;
        }
    };
    *last_restart = Some(Instant::now());
    *last_reason = "";
    crate::log::info(&format!("[steam.updates] closing Steam to put in {} update(s)", staged.len()));
    if !close_steam() {
        failure::warn(Code::SteamRestartFailed, "steam updates: Steam didn't close; the updates keep waiting");
        drop(held);
        // Steam may have closed after all, or close in a moment: never leave it closed.
        reopen_if_it_closes_late();
        return;
    }
    for appid in staged {
        if !game_running(app, &format!("steam:{appid}")) { put_in_reserved(app, appid); }
    }
    open_steam_hidden();
    drop(held);
    queue_dlc_after(app);
}

/// Core 3.4.0 (code check 39): the game is reserved for the whole update going in, as queued jobs are, so a move or an
/// uninstall waits and Cancel reaches it. A game that already has a job running keeps its turn for the next pass.
fn put_in_reserved(app: &AppHandle, appid: u32) {
    if !lock(&TAKEN).insert(appid) { return; }
    lock(&STOPPED).remove(&appid);
    put_in(app, appid);
    lock(&TAKEN).remove(&appid);
    lock(&STOPPED).remove(&appid);
}

/// Aurelia's update again, now with Steam closed: the stage is reused and moved in.
fn put_in(app: &AppHandle, appid: u32) {
    let id = format!("steam:{appid}");
    if let Some(language) = lock(&LANGUAGE_WAITING).get(&appid).cloned() {
        publish(app, &id, "installing", 0, 0);
        let pass = block(run_pass(app.clone(), id.clone(), appid, Work::Language(language.clone())))
            .unwrap_or(Pass::Declined("unavailable"));
        return settle_language(app, &id, appid, language, pass);
    }
    if let Some(dlcs) = lock(&DLC_WAITING).remove(&appid) {
        lock(&WAITING).remove(&appid);
        // Core 3.4.0: with Steam closed, only the staged DLC goes in; the rest is queued again once Steam is back.
        let (now, later) = dlcs.split_at(dlcs.len().min(1));
        if !later.is_empty() { lock(&DLC_AFTER).push((appid, later.to_vec())); }
        return install_dlcs(app, appid, now.to_vec());
    }
    let before = installed_build(appid);
    publish(app, &id, "installing", 0, 0);
    let pass = block(run_update(app.clone(), id.clone(), appid)).unwrap_or(Pass::Declined("unavailable"));
    match pass {
        // Steam came back meanwhile: the update keeps waiting, as it was.
        Pass::Staged | Pass::SteamClosed => publish(app, &id, "untracked", 0, 0),
        Pass::Declined(why) => {
            failure::log("INFO", Code::SteamDirectDeclined, &format!("steam update steam:{appid}: staged update left to Steam ({why})"));
            lock(&WAITING).remove(&appid);
            publish(app, &id, "untracked", 0, 0);
        }
        pass => settle(app, &id, appid, before, pass, false),
    }
}

// ---- Game language ------------------------------------------------------------------------------

const LANGUAGE_FAILED: &str = "The game's language couldn't be changed";

/// The languages Steam offers for an installed game (its language depots, English included) and
/// the one it has, as Steam › Properties › General shows them. Read by Aurelia from Steam's app
/// info; nothing is written. None without Aurelia's session.
pub(crate) async fn languages(appid: u32) -> Option<(Vec<String>, String)> {
    if !crate::aurelia_steam::linked_now() { return None; }
    tauri::async_runtime::spawn_blocking(move || block(async move {
        let mut client = SteamClient::new().ok()?;
        client.restore_session().await.ok()?;
        if client.is_offline() { return None; }
        let preview = client.install_preview(appid, aurelia::core::models::DepotPlatform::Windows,
            &aurelia::steam_client::DlcSelection::All).await.ok()?;
        let current = preview.installed_language.or(preview.default_language).unwrap_or_else(|| "english".into());
        Some((preview.languages, current))
    }).flatten()).await.ok().flatten()
}

/// The player chose another language in the game's Properties: Aurelia swaps the language depots
/// in the same queue as updates, and the swap goes in when Steam is free, as staged updates do.
pub(crate) fn change_language(app: &AppHandle, id: &str, language: &str) -> Result<(), Failure> {
    let unavailable = || Failure::fixed(Code::StoreLanguageUnavailable, LANGUAGE_FAILED);
    let appid = steam_appid(id).ok_or_else(unavailable)?;
    if !crate::aurelia_steam::linked_now() { return Err(unavailable()); }
    if game_running(app, id) { return Err(Failure::fixed(Code::SteamDirectLanguageFailed, "Close the game first")); }
    if install::updating(id) { return Err(Failure::fixed(Code::SteamBusy, "Steam is busy with this game. Try again when it has finished")); }
    let language = language.trim().to_ascii_lowercase();
    if language.is_empty() || language.len() > 32 || !language.bytes().all(|b| b.is_ascii_lowercase()) { return Err(unavailable()); }
    // Core 3.5.0 (code check N0667): as `install_dlc`, a game with another job says so.
    if !enqueue(appid, Job::Language { appid, language }) {
        return Err(Failure::fixed(Code::SteamBusy, "Steam is busy with this game. Try again when it has finished"));
    }
    publish(app, id, "pending", 0, 0);
    Ok(())
}

fn switch_language(app: &AppHandle, appid: u32, language: String) {
    let id = format!("steam:{appid}");
    if game_running(app, &id) {
        return publish_failure(app, &id, Failure::fixed(Code::SteamDirectLanguageFailed, "Close the game first"));
    }
    publish(app, &id, "pending", 0, 0);
    let pass = block(run_pass(app.clone(), id.clone(), appid, Work::Language(language.clone())))
        .unwrap_or(Pass::Declined("unavailable"));
    settle_language(app, &id, appid, language, pass);
}

fn settle_language(app: &AppHandle, id: &str, appid: u32, language: String, pass: Pass) {
    match pass {
        Pass::Applied | Pass::Nothing => {
            lock(&LANGUAGE_WAITING).remove(&appid);
            leave_waiting(appid);
            crate::log::info(&format!("[steam.language] steam:{appid} now in {language}"));
            publish(app, id, "done", 0, 0);
        }
        Pass::Staged | Pass::SteamClosed => {
            // Like a staged update: in as soon as Steam can close for a moment, or closes by itself.
            lock(&LANGUAGE_WAITING).insert(appid, language);
            lock(&WAITING).insert(appid, if matches!(pass, Pass::Staged) { Ready::Staged } else { Ready::SteamClosed });
            crate::log::info(&format!("[steam.language] steam:{appid} staged, waiting for Steam to be free"));
            publish(app, id, "untracked", 0, 0);
        }
        Pass::SteamHasIt => {
            lock(&LANGUAGE_WAITING).remove(&appid);
            leave_waiting(appid);
            publish_failure(app, id, Failure::fixed(Code::SteamBusy, "Steam is busy with this game. Try again when it has finished"));
        }
        Pass::Declined(why) => {
            lock(&LANGUAGE_WAITING).remove(&appid);
            leave_waiting(appid);
            failure::warn(Code::SteamDirectLanguageFailed, &format!("steam language steam:{appid}: declined ({why})"));
            publish_failure(app, id, Failure::fixed(Code::SteamDirectLanguageFailed, LANGUAGE_FAILED));
        }
        Pass::Failed(failure) => {
            lock(&LANGUAGE_WAITING).remove(&appid);
            leave_waiting(appid);
            let failure = if failure.is(Code::SteamDiskFull) { failure }
                else { Failure::fixed(Code::SteamDirectLanguageFailed, LANGUAGE_FAILED) };
            publish_failure(app, id, failure);
        }
        Pass::Stopped => { // Core 3.3.0
            lock(&LANGUAGE_WAITING).remove(&appid);
            leave_waiting(appid);
            publish(app, id, "canceled", 0, 0);
        }
    }
}

// ---- DLC ------------------------------------------------------------------------------------------

const DLC_FAILED: &str = "The DLC couldn't be installed";

/// The player picked DLC they own from the game's DLC list: Aurelia downloads them into the game,
/// in the same queue as updates, and they go in when Steam is free, as staged updates do.
pub(crate) fn install_dlc(app: &AppHandle, id: &str, dlcs: Vec<u32>) -> Result<(), Failure> {
    let unavailable = || Failure::fixed(Code::SteamDlcUnavailable, DLC_FAILED);
    let appid = steam_appid(id).ok_or_else(unavailable)?;
    if !crate::aurelia_steam::linked_now() || dlcs.is_empty() { return Err(unavailable()); }
    if game_running(app, id) { return Err(Failure::fixed(Code::SteamDirectDlcFailed, "Close the game first")); }
    let busy = || Failure::fixed(Code::SteamBusy, "Steam is busy with this game. Try again when it has finished");
    if install::updating(id) || !enqueue(appid, Job::Dlc { appid, dlcs }) { return Err(busy()); }
    install::mark_content(id, Some("dlc"));
    publish(app, id, "pending", 0, 0);
    Ok(())
}

/// One DLC after the other. One that has to wait for Steam keeps the rest waiting behind it.
fn install_dlcs(app: &AppHandle, appid: u32, dlcs: Vec<u32>) {
    let id = format!("steam:{appid}");
    // The row says DLC, not update, until this run ends however it ends.
    struct Marked<'a>(&'a str);
    impl Drop for Marked<'_> {
        fn drop(&mut self) { install::mark_content(self.0, None); }
    }
    install::mark_content(&id, Some("dlc"));
    let _marked = Marked(&id);
    if game_running(app, &id) {
        return publish_failure(app, &id, Failure::fixed(Code::SteamDirectDlcFailed, "Close the game first"));
    }
    // Core 3.4.0: DLC already staged and waiting for Steam goes in with this choice, not dropped by it.
    let dlcs = {
        let mut all = lock(&DLC_WAITING).remove(&appid).unwrap_or_default();
        for dlc in dlcs { if !all.contains(&dlc) { all.push(dlc); } }
        all
    };
    for (at, dlc) in dlcs.iter().enumerate() {
        publish(app, &id, "pending", 0, 0);
        let pass = block(run_pass(app.clone(), id.clone(), appid, Work::Dlc(*dlc)))
            .unwrap_or(Pass::Declined("unavailable"));
        if !settle_dlc(app, &id, appid, &dlcs[at..], pass) { return; }
    }
    lock(&WAITING).remove(&appid);
    lock(&ANNOUNCED).remove(&appid);
    publish(app, &id, "done", 0, 0);
}

/// Whether the next DLC can go on.
fn settle_dlc(app: &AppHandle, id: &str, appid: u32, left: &[u32], pass: Pass) -> bool {
    let dlc = left.first().copied().unwrap_or_default();
    match pass {
        Pass::Applied | Pass::Nothing => {
            crate::log::info(&format!("[steam.dlc] steam:{appid} has DLC {dlc}"));
            true
        }
        Pass::Staged | Pass::SteamClosed => {
            lock(&DLC_WAITING).insert(appid, left.to_vec());
            lock(&WAITING).insert(appid, if matches!(pass, Pass::Staged) { Ready::Staged } else { Ready::SteamClosed });
            crate::log::info(&format!("[steam.dlc] steam:{appid} DLC {dlc} staged, waiting for Steam to be free"));
            publish(app, id, "untracked", 0, 0);
            false
        }
        Pass::SteamHasIt => {
            publish_failure(app, id, Failure::fixed(Code::SteamBusy, "Steam is busy with this game. Try again when it has finished"));
            false
        }
        Pass::Declined(why) => {
            failure::warn(Code::SteamDirectDlcFailed, &format!("steam dlc steam:{appid} {dlc}: declined ({why})"));
            publish_failure(app, id, Failure::fixed(Code::SteamDirectDlcFailed, DLC_FAILED));
            false
        }
        Pass::Failed(failure) => {
            let failure = if failure.is(Code::SteamDiskFull) { failure }
                else { Failure::fixed(Code::SteamDirectDlcFailed, DLC_FAILED) };
            publish_failure(app, id, failure);
            false
        }
        Pass::Stopped => { publish(app, id, "canceled", 0, 0); false } // Core 3.3.0
    }
}

fn announce(app: &AppHandle, appids: impl Iterator<Item = u32>) {
    for appid in appids {
        if lock(&ANNOUNCED).insert(appid) {
            // A DLC waiting for Steam is told as what it is, never as the game's update.
            let event = if lock(&DLC_WAITING).contains_key(&appid) { "steam-dlc-ready" } else { "steam-update-ready" };
            let _ = app.emit_to("main", event, format!("steam:{appid}"));
        }
    }
}

// ---- The check --------------------------------------------------------------------------------

/// The installed Steam games Aster lists: id, title, folder, and whether Steam is told to
/// update the game only when it starts (AutoUpdateBehavior 1), which Aster keeps to.
fn installed(app: &AppHandle) -> Vec<(u32, String, PathBuf, bool)> {
    let games: Vec<Game> = lock(&app.state::<AppState>().cache).library.iter()
        .filter(|game| game.source == "steam" && game.installed && !game.steam_license_revoked)
        .cloned().collect();
    games.into_iter().filter_map(|game| {
        let appid: u32 = game.source_id.parse().ok().filter(|id| *id > 0)?;
        if game.id != format!("steam:{appid}") { return None; }
        let manifest = crate::library::steam::manifest_path(appid)?;
        let dir = install_dir(&manifest)?;
        let text = std::fs::read_to_string(&manifest).ok()?;
        let document = crate::vdf::parse(text.trim_start_matches('\u{feff}'));
        let on_launch = document.get("AppState").and_then(|state| state.str("AutoUpdateBehavior")) == Some("1");
        Some((appid, game.name, dir, on_launch))
    }).collect()
}

async fn find_updates(games: Vec<(u32, String, PathBuf)>) -> Result<Vec<u32>, &'static str> {
    let mut client = SteamClient::new().map_err(|_| "unavailable")?;
    client.restore_session().await.map_err(|_| "session")?;
    if client.is_offline() { return Err("offline"); }
    let mut list: Vec<LibraryGame> = games.into_iter().filter_map(|(appid, name, dir)| serde_json::from_value(json!({
        "app_id": appid, "name": name, "playtime_forever_minutes": null, "last_played": null,
        "is_installed": true, "install_path": dir.to_string_lossy(),
    })).ok()).collect();
    client.check_for_updates(&mut list).await.map_err(|_| "check")?;
    let mut found = Vec::new();
    for game in list.into_iter().filter(|game| game.update_available && !game.steam_config_mismatch) {
        if !aurelia::core::config::game_pin_state(game.app_id).await.0 { found.push(game.app_id); }
    }
    Ok(found)
}

fn check(app: &AppHandle) {
    let games = installed(app);
    if games.is_empty() { return; }
    let titles: BTreeMap<u32, (String, bool)> = games.iter().map(|(id, name, _, on_launch)| (*id, (name.clone(), *on_launch))).collect();
    let request = games.into_iter().map(|(id, name, dir, _)| (id, name, dir)).collect();
    let found = match block(find_updates(request)) {
        Some(Ok(found)) => found,
        Some(Err(why)) => {
            failure::log("INFO", Code::SteamDirectCheckFailed, &format!("steam updates: no check now ({why})"));
            return;
        }
        None => return,
    };
    crate::log::info(&format!("[steam.updates] Aurelia found {} update(s)", found.len()));
    let mut list = BTreeMap::new();
    for appid in &found {
        if let Some((title, _)) = titles.get(appid) { list.insert(*appid, (title.clone(), installed_build(*appid))); }
    }
    *lock(&FOUND) = Some(Found { at: Instant::now(), titles: list });
    // While a game runs its bandwidth stays its own, as with Steam's own downloads.
    if !lock(&app.state::<AppState>().running).is_empty() { return; }
    for appid in found {
        let id = format!("steam:{appid}");
        let on_launch = titles.get(&appid).is_some_and(|(_, on_launch)| *on_launch);
        if on_launch || lock(&WAITING).contains_key(&appid) || install::updating(&id) { continue; }
        if enqueue(appid, Job::Update { appid, asked: false }) { publish(app, &id, "pending", 0, 0); } // Core 3.3.0: seen in the queue
    }
}

// ---- Checking files ----------------------------------------------------------------------------

#[tauri::command]
pub(crate) async fn steam_verify_game(app: AppHandle, state: tauri::State<'_, AppState>, id: String) -> Result<(), String> {
    crate::steam_access::verify(&state)?;
    let game = crate::find_game(&state, &id).filter(|game| game.installed && game.source == "steam")
        .ok_or("Game not found — refresh the library")?;
    if game_running(&app, &game.id) { return Err("Close the game first".into()); }
    let appid = steam_appid(&game.id).ok_or("Game not found — refresh the library")?;
    if install::updating(&game.id) { return Err("Steam is busy with this game. Try again when it has finished".into()); }
    // Without Aurelia's session (a sign-in from Steam's web page, an older Aster) the Steam client
    // checks the files itself, asked in the background like Aster's updates: same pill, same toast.
    if !crate::aurelia_steam::linked_now() {
        let player = crate::steam_access::verified_player(&state)?;
        if !lock(&TAKEN).insert(appid) { return Err("Steam is busy with this game. Try again when it has finished".into()); }
        lock(&STOPPED).remove(&appid);
        publish(&app, &game.id, "pending", 0, 0);
        let _ = std::thread::Builder::new().name("steam-verify".into()).spawn(move || {
            verify_with_steam(&app, appid, player);
            lock(&STOPPED).remove(&appid);
            lock(&TAKEN).remove(&appid);
        });
        return Ok(());
    }
    // Core 3.5.0 (code check N0667): a game with another job says so instead of accepting and dropping the check.
    if !enqueue(appid, Job::Verify(appid)) { return Err("Steam is busy with this game. Try again when it has finished".into()); }
    publish(&app, &game.id, "pending", 0, 0);
    Ok(())
}

/// How long Steam may take to show that it started checking.
const VERIFY_START: Duration = Duration::from_secs(90);

/// The modification time of the game's record, which Steam rewrites when a check ends.
fn record_written(path: &Path) -> Option<std::time::SystemTime> {
    std::fs::metadata(path).ok()?.modified().ok()
}

/// Steam's own file check, followed through the game's record and Steam's download list. Steam is
/// asked through its library page; when that isn't open to Aster, through steam://validate with
/// Steam's startup windows kept out of sight.
fn verify_with_steam(app: &AppHandle, appid: u32, player: Option<u32>) {
    let id = format!("steam:{appid}");
    let finish = |ok: bool, error: Option<&str>| {
        publish(app, &id, "untracked", 0, 0);
        let payload = match error {
            None if ok => json!({ "id": id, "ok": true }),
            _ => json!({ "id": id, "ok": false, "error": error.unwrap_or("The files couldn't be checked") }),
        };
        let _ = app.emit_to("main", "steam-files-checked", payload);
    };
    let Some(path) = crate::library::steam::manifest_path(appid) else { return finish(false, None) };
    let before = record_written(&path);
    let asked = Instant::now();
    let through_page = player.is_some_and(|user| {
        tauri::async_runtime::block_on(crate::steam_update_client::verify_app(appid, user)).is_ok()
    });
    if !through_page {
        // Core 3.3.0: this can start a closed Steam.
        let _permit = match start_permit_here() {
            Ok(permit) => permit,
            Err(why) => return finish(false, Some(&why)),
        };
        let opened = crate::library::steam::steam_client().is_some_and(|client|
            crate::steam_update_client::open_silently(&client, &format!("steam://validate/{appid}")).is_ok());
        if !opened {
            failure::warn(Code::SteamClientVerifyFailed, &format!("steam verify steam:{appid}: Steam couldn't be asked"));
            return finish(false, None);
        }
    }
    crate::log::info(&format!("[steam.verify] steam:{appid} asked Steam to check the files (page={through_page})"));
    let mut seen = false;
    let mut quiet = 0u32;
    let mut sys = sysinfo::System::new();
    loop {
        std::thread::sleep(Duration::from_millis(700));
        // Core 3.5.0 (code check N0666): Cancel stops following the check (Steam's own check isn't asked to stop).
        if lock(&STOPPED).contains(&appid) {
            crate::log::info(&format!("[steam.verify] steam:{appid} canceled; no longer following Steam's check"));
            return publish(app, &id, "canceled", 0, 0);
        }
        let record = crate::library::steam::read_title_manifest(appid, &path);
        let live = tauri::async_runtime::block_on(crate::steam_update_client::live_transfer(appid));
        let phase = record.and_then(|m| m.transfer_phase());
        if let Some(now) = &live {
            seen = true;
            quiet = 0;
            publish(app, &id, now.phase, now.downloaded, now.total);
        } else if let (Some(m), Some(phase)) = (record, phase) {
            seen = true;
            quiet = 0;
            let (done, total) = if phase == "downloading" { (m.downloaded.unwrap_or(0), m.to_download) } else { (m.staged, m.to_stage) };
            publish(app, &id, phase, done, total);
        } else {
            let rewritten = record_written(&path).is_some_and(|at| Some(at) != before);
            let settled = record.is_some_and(|m| m.installed() && m.flags & (32 | 128) == 0);
            if settled && (seen || rewritten) {
                // Two quiet reads in a row: the check is over, not between two steps.
                quiet += 1;
                if quiet >= 2 {
                    crate::log::info(&format!("[steam.verify] steam:{appid} files checked by Steam"));
                    return finish(true, None);
                }
            } else if !seen && asked.elapsed() >= VERIFY_START {
                failure::warn(Code::SteamClientVerifyFailed, &format!("steam verify steam:{appid}: Steam didn't start the check"));
                return finish(false, Some("Steam didn't start checking the files. Try again"));
            }
        }
        if seen && !crate::steam_install::steam_running(&mut sys) {
            failure::warn(Code::SteamClientVerifyFailed, &format!("steam verify steam:{appid}: Steam closed during the check"));
            return finish(false, None);
        }
    }
}

async fn run_verify(app: AppHandle, id: String, appid: u32) -> Result<(), Option<ErrorKind>> {
    let mut client = SteamClient::new().map_err(|_| None)?;
    client.restore_session().await.map_err(|_| None)?;
    let shared = Arc::new(std::sync::RwLock::new(DownloadState::default()));
    let abort = shared.read().map(|state| state.abort_signal.clone()).unwrap_or_default(); // Core 3.3.0: Cancel
    let mut events = client.verify_game(appid, shared).await.map_err(|error| Some(classify(&error).kind))?;
    let mut next_report = Instant::now();
    loop {
        if lock(&STOPPED).contains(&appid) { abort.store(true, std::sync::atomic::Ordering::Release); }
        let event = match tokio::time::timeout(Duration::from_millis(500), events.recv()).await {
            Err(_) => continue,
            Ok(None) => break,
            Ok(Some(event)) => event,
        };
        match event.state {
            DownloadProgressState::Completed => return Ok(()),
            DownloadProgressState::Failed => return Err(event.error_kind),
            DownloadProgressState::Queued => {}
            state => if Instant::now() >= next_report {
                let phase = if state == DownloadProgressState::Downloading { "downloading" } else { "installing" };
                publish(&app, &id, phase, event.bytes_downloaded, event.total_bytes);
                install::show_phase(&app, &id, (state == DownloadProgressState::Verifying).then_some(install::Phase::Verifying));
                next_report = Instant::now() + Duration::from_secs(1);
            }
        }
    }
    Err(None)
}

fn verify(app: &AppHandle, appid: u32) {
    let id = format!("steam:{appid}");
    if game_running(app, &id) { // Core 3.3.0: started, or suspended, while it waited its turn
        publish(app, &id, "untracked", 0, 0);
        let _ = app.emit_to("main", "steam-files-checked", json!({ "id": id, "ok": false, "error": "Close the game first" }));
        return;
    }
    let result = block(run_verify(app.clone(), id.clone(), appid)).unwrap_or(Err(None));
    if result.is_err() && lock(&STOPPED).contains(&appid) { return publish(app, &id, "canceled", 0, 0); } // Core 3.3.0
    publish(app, &id, "untracked", 0, 0);
    let payload = match result {
        Ok(()) => {
            crate::log::info(&format!("[steam.verify] steam:{appid} files checked"));
            json!({ "id": id, "ok": true })
        }
        Err(kind) => {
            failure::warn(Code::SteamDirectVerifyFailed, &format!("steam verify steam:{appid}: stopped kind={kind:?}"));
            let error = match kind {
                Some(ErrorKind::DiskFull) => NO_ROOM,
                Some(ErrorKind::SteamDownloading) => "Steam is busy with this game. Try again when it has finished",
                _ => "The files couldn't be checked",
            };
            json!({ "id": id, "ok": false, "error": error })
        }
    };
    let _ = app.emit_to("main", "steam-files-checked", payload);
}

// ---- Moving ------------------------------------------------------------------------------------

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct MoveProgress {
    id: String,
    copied: u64,
    total: u64,
    /// "verifying" while Aurelia checks the copied files; nothing while they move.
    #[serde(skip_serializing_if = "Option::is_none")]
    phase: Option<&'static str>,
}

/// Move a Steam game to another of the player's Steam libraries with Aurelia's planned move,
/// which puts everything back if it fails. It is local work on Steam's own files, so it needs
/// no Steam sign-in. Steam has to be closed while the files move: Aster closes it only when
/// nothing needs it, and starts it again out of sight. A destination on a drive without a
/// library becomes a new one, as Steam's «Add drive» makes it.
pub(crate) async fn move_game(app: &AppHandle, game: &Game, destination: &str) -> Result<(), String> {
    let appid = steam_appid(&game.id).filter(|appid| game.source_id == appid.to_string()).ok_or(MOVE_UNAVAILABLE)?;
    let target = PathBuf::from(destination);
    if !target.is_absolute() { return Err(NOT_A_LIBRARY.into()); }
    if !target.join("steamapps").is_dir() && !crate::steam_new_library::creatable(&target) { return Err(NOT_A_LIBRARY.into()); }
    if !enqueue_move(appid) { return Err("Steam is busy with this game. Try again when it has finished".into()); }
    let (app, id) = (app.clone(), game.id.clone());
    let result = tauri::async_runtime::spawn_blocking(move || {
        let result = move_now(&app, &id, appid, target);
        lock(&MOVES).remove(&appid);
        lock(&MOVE_STOPPED).remove(&appid);
        lock(&TAKEN).remove(&appid);
        result
    }).await.map_err(|_| MOVE_FAILED.to_owned())?;
    result.map_err(String::from)
}

/// Steam games moving now, and the moves the player canceled.
static MOVES: Mutex<BTreeSet<u32>> = Mutex::new(BTreeSet::new());
static MOVE_STOPPED: Mutex<BTreeSet<u32>> = Mutex::new(BTreeSet::new());

fn enqueue_move(appid: u32) -> bool {
    if !lock(&TAKEN).insert(appid) { return false; }
    lock(&MOVES).insert(appid);
    true
}

/// Stop a move: Aurelia puts every file back and the new library keeps nothing of it. False when
/// this game isn't moving.
pub(crate) fn cancel_move(id: &str) -> bool {
    let Some(appid) = steam_appid(id) else { return false };
    if !lock(&MOVES).contains(&appid) { return false; }
    lock(&MOVE_STOPPED).insert(appid);
    aurelia::library::relocate::stop_move(appid);
    true
}

/// The drive letter a path is on, upper case.
fn drive_of(path: &Path) -> Option<char> {
    let full = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let text = full.to_string_lossy();
    let text = text.strip_prefix(r"\\?\").unwrap_or(&text);
    let mut chars = text.chars();
    let letter = chars.next().filter(char::is_ascii_alphabetic)?;
    (chars.next() == Some(':')).then(|| letter.to_ascii_uppercase())
}

/// The other Steam libraries a game can move to, with their free space, then the drives without
/// a library, where the move makes one. No Steam sign-in is needed.
pub(crate) async fn move_destinations(game: &Game) -> Result<Vec<crate::store_game_operations::MoveDestination>, String> {
    let appid = steam_appid(&game.id).filter(|appid| game.source_id == appid.to_string()).ok_or(MOVE_UNAVAILABLE)?;
    tauri::async_runtime::spawn_blocking(move || {
        use crate::store_game_operations::{disk_space, drives, MoveDestination};
        let current = crate::library::steam::manifest_path(appid)
            .and_then(|manifest| Some(manifest.parent()?.parent()?.to_path_buf())).ok_or(MOVE_UNAVAILABLE)?;
        let current = current.canonicalize().unwrap_or(current);
        let roots = block(aurelia::library::all_library_roots()).unwrap_or_default();
        let roots: Vec<PathBuf> = roots.into_iter().filter(|root| root.join("steamapps").is_dir()).collect();
        let with_library: BTreeSet<char> = roots.iter().filter_map(|root| drive_of(root)).collect();
        let mut seen = BTreeSet::new();
        let mut list: Vec<MoveDestination> = roots.into_iter()
            .filter(|root| root.canonicalize().map_or(true, |full| full != current && seen.insert(full)))
            .map(|root| MoveDestination {
                path: root.to_string_lossy().into_owned(),
                label: root.to_string_lossy().into_owned(),
                free_bytes: disk_space::available(&root.join("steamapps"), None),
            }).collect();
        for drive in drives() {
            let root = PathBuf::from(&drive.root);
            if drive_of(&root).is_none_or(|letter| with_library.contains(&letter)) { continue; }
            let Some(folder) = crate::steam_new_library::candidate(&root) else { continue };
            let free = disk_space::available(&root, None);
            list.push(MoveDestination {
                label: format!("{} · {}", drive.name, folder.to_string_lossy()),
                path: folder.to_string_lossy().into_owned(),
                free_bytes: free,
            });
        }
        Ok(list)
    }).await.map_err(|_| MOVE_FAILED.to_owned())?
}

type MovePlan = aurelia::library::relocate::plan::MovePlan;

/// Aurelia's check of a move, safe while Steam runs. The target must be one of the libraries
/// Steam knows, or the one this move has just made (`made`).
async fn plan_move(appid: u32, target: PathBuf, made: bool) -> Result<MovePlan, Option<ErrorKind>> {
    let same = |a: &Path, b: &Path| a.canonicalize().ok().is_some_and(|a| b.canonicalize().ok() == Some(a));
    let roots = aurelia::library::all_library_roots().await;
    if !made && !roots.iter().any(|root| same(root, &target)) { return Err(Some(ErrorKind::InvalidInput)); }
    let client = SteamClient::new().map_err(|_| None)?;
    client.plan_move(appid, target, None).await.map_err(|error| Some(classify(&error).kind))
}

async fn run_move(app: AppHandle, id: String, plan: MovePlan) -> Result<(), Option<ErrorKind>> {
    let total = plan.total_bytes;
    let client = SteamClient::new().map_err(|_| None)?;
    let mut events = client.move_install(plan).await.map_err(|error| Some(classify(&error).kind))?;
    let mut next = Instant::now();
    while let Some(event) = events.recv().await {
        match event.state {
            DownloadProgressState::Completed => return Ok(()),
            DownloadProgressState::Failed => return Err(event.error_kind),
            state => if Instant::now() >= next {
                let phase = (state == DownloadProgressState::Verifying).then_some("verifying");
                let _ = app.emit_to("main", "aster:game-move-progress",
                    MoveProgress { id: id.clone(), copied: event.bytes_downloaded, total, phase });
                next = Instant::now() + Duration::from_millis(500);
            }
        }
    }
    Err(None)
}

fn move_now(app: &AppHandle, id: &str, appid: u32, target: PathBuf) -> Result<(), Failure> {
    let failed = |kind: Option<ErrorKind>| {
        failure::warn(Code::SteamDirectMoveFailed, &format!("steam move steam:{appid}: kind={kind:?}"));
        match kind {
            Some(ErrorKind::AlreadyInstalled) => Failure::fixed(Code::SteamDirectMoveFailed, ALREADY_THERE),
            Some(ErrorKind::DiskFull) => Failure::fixed(Code::SteamDiskFull, NO_ROOM),
            _ => Failure::fixed(Code::SteamDirectMoveFailed, MOVE_FAILED),
        }
    };
    let expected = crate::library::steam::manifest_path(appid).ok_or_else(|| failed(None))?;
    // A drive without a library: its folders now (Steam ignores a library it doesn't list), its
    // entry in Steam's list once Steam is closed. All of it goes again unless the move finishes.
    let mut new_library = if target.join("steamapps").is_dir() { None } else {
        Some(crate::steam_new_library::NewLibrary::prepare(&target).map_err(|_| {
            failure::warn(Code::SteamLibraryCreateFailed, &format!("steam move steam:{appid}: the new library folder couldn't be made"));
            Failure::fixed(Code::SteamLibraryCreateFailed, MOVE_FAILED)
        })?)
    };
    // Checked first, with Steam open: nothing changes yet.
    let plan = match block(plan_move(appid, target.clone(), new_library.is_some())).unwrap_or(Err(None)) {
        Ok(plan) => plan,
        Err(Some(ErrorKind::InvalidInput)) => return Err(Failure::fixed(Code::SteamDirectMoveFailed, NOT_A_LIBRARY)),
        Err(kind) => return Err(failed(kind)),
    };
    if plan.src_manifest.canonicalize().ok() != expected.canonicalize().ok() { return Err(failed(None)); }
    // Between drives the whole game is copied: refuse before closing Steam when it can't fit.
    if drive_of(&target) != drive_of(&expected) {
        let free = crate::store_game_operations::disk_space::available(&target.join("steamapps"), None);
        if free.is_some_and(|free| free < plan.total_bytes) { return Err(Failure::fixed(Code::SteamDiskFull, NO_ROOM)); }
    }
    let steam_was_open = SteamClient::steam_is_running();
    let held = take_steam(app, Hold::Move, steam_was_open).map_err(|reason| {
        crate::log::info(&format!("[steam.move] steam:{appid} waits: Steam is not free ({reason})"));
        Failure::fixed(Code::SteamBusy, STEAM_IN_USE)
    })?;
    let stopped = || lock(&MOVE_STOPPED).contains(&appid);
    let canceled = || {
        crate::log::info(&format!("[steam.move] steam:{appid} move canceled; the game stays where it was"));
        Failure::fixed(Code::SteamDirectMoveFailed, MOVE_CANCELED)
    };
    if stopped() {
        drop(held);
        return Err(canceled());
    }
    if steam_was_open && !close_steam() {
        drop(held);
        reopen_if_it_closes_late();
        return Err(failed(None));
    }
    if let Some(library) = new_library.as_mut() {
        let registered = crate::library::steam::steam_root().ok_or(()).and_then(|root| library.register(&root).map_err(|_| ()));
        if registered.is_err() {
            failure::warn(Code::SteamLibraryCreateFailed, &format!("steam move steam:{appid}: Steam's library list couldn't be changed"));
            drop(new_library);
            if steam_was_open { open_steam_hidden(); }
            drop(held);
            return Err(Failure::fixed(Code::SteamLibraryCreateFailed, MOVE_FAILED));
        }
        crate::log::info(&format!("[steam.move] steam:{appid} new Steam library made on the chosen drive"));
    }
    // Aurelia only adds the game's own folder under steamapps\common; that folder too goes
    // when the move doesn't finish, so the other library is left exactly as it was.
    let common = plan.dest_library.join("steamapps").join("common");
    let had_common = common.exists();
    let total = plan.total_bytes;
    let moved = if stopped() { Err(None) } else { block(run_move(app.clone(), id.to_owned(), plan)).unwrap_or(Err(None)) };
    if moved.is_err() && !had_common { let _ = std::fs::remove_dir(&common); }
    // Steam's list is put back, or the new library kept, before Steam reads it again.
    match new_library {
        Some(library) if moved.is_ok() => library.keep(),
        other => drop(other),
    }
    if steam_was_open { open_steam_hidden(); }
    drop(held);
    match moved {
        Ok(()) => {
            let _ = app.emit_to("main", "aster:game-move-progress", MoveProgress { id: id.to_owned(), copied: total, total, phase: None });
            crate::log::info(&format!("[steam.move] steam:{appid} moved to another library"));
            Ok(())
        }
        Err(_) if stopped() => Err(canceled()),
        Err(kind) => Err(failed(kind)),
    }
}

// ---- Uninstalling --------------------------------------------------------------------------------

/// Aurelia removes the copy whose record it finds first; None when that isn't `expected`.
async fn remove(appid: u32, expected: PathBuf) -> Option<Result<(), ErrorKind>> {
    let file = format!("appmanifest_{appid}.acf");
    let found = aurelia::library::all_library_roots().await.into_iter()
        .map(|root| root.join("steamapps").join(&file)).find(|path| path.exists())?;
    if found.canonicalize().ok()? != expected { return None; }
    let client = SteamClient::new().ok()?;
    Some(client.uninstall_game(appid, false).await.map_err(|error| classify(&error).kind))
}

pub(crate) enum Removal {
    Done,
    /// Nothing was touched: Steam's own uninstall goes ahead.
    Declined,
    Failed(String),
}

/// Remove a game with Aurelia while Steam is closed, the case where Steam's own uninstall can't
/// be asked for. With Steam open Steam removes it, so its own records stay right. `manifest` is
/// the record Aster already checked; Aurelia must find the same one.
pub(crate) fn uninstall(appid: u32, manifest: &Path) -> Removal {
    if !crate::aurelia_steam::linked_now() || SteamClient::steam_is_running() || lock(&GATE).hold.is_some() {
        return Removal::Declined;
    }
    // Core 3.3.0: Aurelia removes the record's folder without asking who else uses it; Steam knows.
    if !crate::eternal::direct_jobs::folder_is_its_own(appid, manifest) {
        crate::log::info(&format!("[steam.uninstall] steam:{appid} shares its folder with another game; left to Steam"));
        return Removal::Declined;
    }
    if !lock(&TAKEN).insert(appid) { return Removal::Declined; }
    let result = manifest.canonicalize().ok().and_then(|expected| block(remove(appid, expected)).flatten());
    lock(&TAKEN).remove(&appid);
    match result {
        None => Removal::Declined,
        Some(Ok(())) => {
            forget_update(appid);
            crate::log::info(&format!("[steam.uninstall] steam:{appid} removed without Steam's window"));
            Removal::Done
        }
        Some(Err(kind)) => {
            failure::warn(Code::SteamDirectUninstallFailed, &format!("steam uninstall steam:{appid}: kind={kind:?}"));
            Removal::Failed(UNINSTALL_FAILED.into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steam_ids_are_read_strictly() {
        assert_eq!(steam_appid("steam:570"), Some(570));
        assert_eq!(steam_appid("steam:0"), None);
        assert_eq!(steam_appid("epic:570"), None);
        assert_eq!(steam_appid("steam:x"), None);
    }

    #[test]
    fn a_game_list_entry_reads_as_aurelia_expects() {
        let game: LibraryGame = serde_json::from_value(json!({
            "app_id": 570, "name": "Dota 2", "playtime_forever_minutes": null, "last_played": null,
            "is_installed": true, "install_path": r"D:\SteamLibrary\steamapps\common\dota 2 beta",
        })).unwrap();
        assert_eq!(game.app_id, 570);
        assert!(game.is_installed && !game.update_available);
        assert_eq!(game.active_branch, "public");
    }

    #[test]
    fn a_launch_waits_for_an_update_and_is_refused_during_a_move() {
        lock(&GATE).hold = Some(Hold::Move);
        let refused = tauri::async_runtime::block_on(launch_permit());
        assert!(refused.is_err());
        // Core 3.3.0: nor does anything else start Steam then.
        assert!(tauri::async_runtime::block_on(start_permit()).is_err() && start_permit_here().is_err());
        lock(&GATE).hold = Some(Hold::Update);
        assert!(ask_start(Instant::now()).is_none(), "an update going in takes moments: wait");
        lock(&GATE).hold = None;
        let start = start_permit_here().unwrap();
        assert_eq!(lock(&GATE).starting, 1);
        drop(start);
        assert_eq!(lock(&GATE).starting, 0);
        let permit = tauri::async_runtime::block_on(launch_permit()).unwrap();
        assert_eq!(lock(&GATE).launching, 1);
        drop(permit);
        let gate = lock(&GATE);
        assert_eq!(gate.launching, 0);
        assert!(gate.last_launch.is_some());
    }
}
