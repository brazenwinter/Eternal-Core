//! Core 3.3.0 (board T25Queue, approved 24 Dec 2026): one download line for every store.
//!
//! Aster queues downloads per store, so two stores could download at once. Core keeps one line: one download at a time, in
//! his order. It holds what Aster downloads itself (Epic, GOG, Amazon, Ubisoft and Steam's direct route) and what Core asks
//! Steam's app for: Core asks Steam only when a game's turn comes. What a store's own program downloads by itself (Xbox,
//! the EA app, Battle.net, Ubisoft Connect, an update Steam starts alone) can't be held back and isn't in the line.
//!
//! The line only says whose turn it is; each route still does its own work and leaves the line however it ends:
//! - `join` when the download is asked for, `wait` or `turn` until it may start, `leave` at the end.
//! - Pause: a download not started keeps its place and is passed over. One that runs is stopped by its route, which keeps
//!   the files and asks `pause_asked` instead of ending: a new Epic, GOG, Amazon or Ubisoft game, and a new Steam game on
//!   the direct route. Updates and file checks would start over, so they have no Pause, only Cancel.
//! - "Download now" puts a download first; the running one steps back behind it where it can pause.

use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::install;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Route {
    /// A new Epic, GOG, Amazon or Ubisoft game Aster downloads (store_game_operations.rs).
    Store,
    /// Its updates, language, DLC and file checks.
    StoreChange,
    /// A new Steam game on the direct route (steam_install.rs, aurelia_steam.rs).
    SteamDirect,
    /// Updates, file checks, language and DLC on the direct route (aurelia_library.rs).
    SteamLibrary,
    /// A new Steam game through Steam's app, out of sight (eternal/steam_install.rs).
    SteamApp,
    /// An update Steam's app is asked for.
    SteamUpdate,
}

impl Route {
    /// Whether a running one can stop and go on later from the same files.
    fn pauses(self) -> bool { matches!(self, Self::Store | Self::SteamDirect) }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State { Waiting, Running, Held }

/// Why a running download was stopped: to stay paused, or to let another go first.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Stop { Pause, Swap }

#[derive(Clone, PartialEq, Debug)]
struct Entry { id: String, route: Route, state: State, stop: Option<Stop> }

/// Whether a download may start now. Gone: it was taken out of the line meanwhile.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Turn { Go, Wait, Gone }

/// What a press in the queue came to for the running download it needs out of the way.
#[derive(Clone, PartialEq, Debug)]
enum Next { Nothing, StopRunning(String, Route) }

#[derive(Default)]
struct Line(Vec<Entry>);

impl Line {
    fn at(&self, id: &str) -> Option<usize> { self.0.iter().position(|entry| entry.id == id) }
    fn entry(&mut self, id: &str) -> Option<&mut Entry> { self.0.iter_mut().find(|entry| entry.id == id) }
    fn first_waiting(&self) -> usize { self.0.iter().position(|entry| entry.state != State::Running).unwrap_or(self.0.len()) }

    fn join(&mut self, id: &str, route: Route) {
        if self.at(id).is_some() { return; }
        self.0.push(Entry { id: id.to_owned(), route, state: State::Waiting, stop: None });
    }

    fn leave(&mut self, id: &str) -> bool {
        let before = self.0.len();
        self.0.retain(|entry| entry.id != id);
        self.0.len() != before
    }

    /// One at a time: the first that isn't paused starts once nothing runs.
    fn turn(&mut self, id: &str) -> Turn {
        let Some(at) = self.at(id) else { return Turn::Gone };
        if self.0[at].state == State::Running { return Turn::Go; }
        if self.0.iter().any(|entry| entry.state == State::Running) { return Turn::Wait; }
        if self.0.iter().position(|entry| entry.state == State::Waiting) != Some(at) { return Turn::Wait; }
        let mut entry = self.0.remove(at);
        entry.state = State::Running;
        self.0.insert(0, entry);
        Turn::Go
    }

    /// How many go before it: the running one and those waiting in front. None when it isn't waiting.
    fn ahead(&self, id: &str) -> Option<usize> {
        let at = self.at(id).filter(|at| self.0[*at].state == State::Waiting)?;
        Some(self.0[..at].iter().filter(|entry| entry.state != State::Held).count())
    }

    /// One place up or down among those not running.
    fn step(&mut self, id: &str, down: bool) -> bool {
        let first = self.first_waiting();
        let Some(at) = self.at(id).filter(|at| *at >= first) else { return false };
        let to = if down { at + 1 } else if at > first { at - 1 } else { return false };
        if to >= self.0.len() { return false; }
        self.0.swap(at, to);
        true
    }

    fn front(&mut self, id: &str) -> bool {
        let first = self.first_waiting();
        let Some(at) = self.at(id).filter(|at| *at >= first) else { return false };
        let entry = self.0.remove(at);
        self.0.insert(first, entry);
        true
    }

    /// Download now: first in line, and the running one steps back where it can pause.
    fn now(&mut self, id: &str) -> Option<Next> {
        if self.entry(id)?.state == State::Running { return Some(Next::Nothing); }
        self.entry(id)?.state = State::Waiting;
        self.front(id);
        let running = self.0.iter_mut().find(|entry| entry.state == State::Running && entry.route.pauses() && entry.stop.is_none());
        Some(match running {
            Some(entry) => { entry.stop = Some(Stop::Swap); Next::StopRunning(entry.id.clone(), entry.route) }
            None => Next::Nothing,
        })
    }

    /// None: a running one that can't pause.
    fn pause(&mut self, id: &str) -> Option<Next> {
        let entry = self.entry(id)?;
        if entry.state != State::Running { entry.state = State::Held; return Some(Next::Nothing); }
        if !entry.route.pauses() { return None; }
        entry.stop = Some(Stop::Pause);
        Some(Next::StopRunning(entry.id.clone(), entry.route))
    }

    fn resume(&mut self, id: &str) -> bool {
        match self.entry(id) {
            Some(entry) if entry.state == State::Held => { entry.state = State::Waiting; true }
            // Resume pressed before the pause took hold.
            Some(entry) if entry.stop == Some(Stop::Pause) => { entry.stop = Some(Stop::Swap); true }
            _ => false,
        }
    }

    /// The route stopped: for a pause it keeps its place (held, or waiting right behind the one that went first).
    fn stopped(&mut self, id: &str) -> Option<State> {
        let at = self.at(id)?;
        let stop = self.0[at].stop.take()?;
        let mut entry = self.0.remove(at);
        entry.state = if stop == Stop::Pause { State::Held } else { State::Waiting };
        let state = entry.state;
        let behind = (self.first_waiting() + usize::from(stop == Stop::Swap)).min(self.0.len());
        self.0.insert(behind, entry);
        Some(state)
    }

    /// The route gave up for now and keeps what it has: paused, though nobody asked.
    fn hold(&mut self, id: &str) -> bool {
        let Some(at) = self.at(id) else { return false };
        let mut entry = self.0.remove(at);
        (entry.state, entry.stop) = (State::Held, None);
        let first = self.first_waiting();
        self.0.insert(first, entry);
        true
    }
}

static LINE: Mutex<Line> = Mutex::new(Line(Vec::new()));
static CHANGED: tokio::sync::Notify = tokio::sync::Notify::const_new();

fn line() -> MutexGuard<'static, Line> { LINE.lock().unwrap_or_else(|e| e.into_inner()) }

/// A download for the page: its place is its order here.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Row { pub id: String, pub route: Route, pub state: State, /** It can pause, waiting or running. */ pub pauses: bool }

/// Downloaded, waiting for Steam to be free (a game runs or is suspended) to go in: "update", "language" or "dlc". Or the
/// programs a store ships with a game: "extras" while they wait for a game to close, "extrasRunning" while they run.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Staged { pub id: String, pub what: &'static str }

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot { pub line: Vec<Row>, pub staged: Vec<Staged> }

/// The games whose shipped programs (Visual C++, DirectX…) wait or run (store_game_operations.rs `run_prerequisites`).
static EXTRAS: Mutex<Vec<(String, bool)>> = Mutex::new(Vec::new());
fn lock_extras() -> std::sync::MutexGuard<'static, Vec<(String, bool)>> { EXTRAS.lock().unwrap_or_else(|e| e.into_inner()) }

/// `Some(running)` puts a game's programs on the page, None takes them off.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn extras(id: &str, now: Option<bool>) {
    {
        let mut extras = lock_extras();
        extras.retain(|(game, _)| game != id);
        if let Some(running) = now { extras.push((id.to_owned(), running)); }
    }
    poke();
}

pub fn snapshot() -> Snapshot {
    let rows = line().0.iter().map(|entry| Row {
        id: entry.id.clone(), route: entry.route, state: entry.state, pauses: entry.state != State::Running || entry.route.pauses(),
    }).collect();
    #[allow(unused_mut)]
    let mut staged: Vec<Staged> = lock_extras().iter().map(|(id, running)| Staged { id: id.clone(), what: if *running { "extrasRunning" } else { "extras" } }).collect();
    #[cfg(windows)]
    staged.extend(crate::aurelia_library::staged().into_iter().map(|(id, what)| Staged { id, what }));
    Snapshot { line: rows, staged }
}

/// Everyone waiting looks again, the rows get their places, and the page hears of it.
pub fn poke() {
    CHANGED.notify_waiters();
    #[cfg(windows)]
    crate::aurelia_library::line_moved();
    let Some(app) = super::resume::app() else { return };
    let places: Vec<(String, usize)> = {
        let line = line();
        line.0.iter().filter_map(|entry| Some((entry.id.clone(), line.ahead(&entry.id)?))).collect()
    };
    // Rows of Steam's app route are the page's own; this finds none for them and does nothing.
    for (id, ahead) in places { install::set_position(app, &id, ahead); }
    use tauri::Emitter;
    let _ = app.emit("core-download-queue", snapshot());
}

/// Takes a place at the end of the line (nothing if it has one). Answers how many go first.
pub fn join(id: &str, route: Route) -> usize {
    let ahead = { let mut line = line(); line.join(id, route); line.ahead(id).unwrap_or(0) };
    poke();
    ahead
}

/// Out of the line, however it ended; the next one starts. False when it had no place.
pub fn leave(id: &str) -> bool {
    let left = line().leave(id);
    if left { poke(); }
    left
}

/// First among those waiting (a Steam download that stood aside for a game).
pub fn front(id: &str) { if line().front(id) { poke(); } }

/// Whether it may start now; taking the turn if so.
pub fn turn(id: &str) -> Turn {
    let (turn, taken) = {
        let mut line = line();
        let before = line.entry(id).map(|entry| entry.state);
        let turn = line.turn(id);
        (turn, turn == Turn::Go && before != Some(State::Running))
    };
    if taken { crate::log::info(&format!("[core:queue] {id}: its turn")); poke(); }
    turn
}

/// Waits for its turn. False when `stopped` says so or it left the line.
pub async fn wait(id: &str, stopped: impl Fn() -> bool) -> bool {
    loop {
        let changed = CHANGED.notified();
        if stopped() { return false; }
        match turn(id) { Turn::Go => return true, Turn::Gone => return false, Turn::Wait => {} }
        // The timeout is for `stopped`, which the line doesn't know of.
        let _ = tokio::time::timeout(Duration::from_secs(1), changed).await;
    }
}

/// `wait` for a thread outside any async runtime.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn wait_here(id: &str, stopped: impl Fn() -> bool) -> bool {
    loop {
        if stopped() { return false; }
        match turn(id) { Turn::Go => return true, Turn::Gone => return false, Turn::Wait => std::thread::sleep(Duration::from_millis(400)) }
    }
}

/// The route stopped: true when it was only paused, so it keeps its files and waits for its turn again.
pub fn pause_asked(id: &str) -> bool {
    let (state, route) = {
        let mut line = line();
        let route = line.entry(id).map(|entry| entry.route);
        (line.stopped(id), route)
    };
    let Some(state) = state else { return false };
    crate::log::info(&format!("[core:queue] {id}: stopped, {}", if state == State::Held { "paused" } else { "another goes first" }));
    show(id, route, state, None);
    poke();
    true
}

/// The route stopped by itself (no network, a full drive) and keeps its files: it rests, paused, with why on its row, and the
/// next one goes on. False when it has no place any more.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn hold(id: &str, why: &str) -> bool {
    let (held, route) = {
        let mut line = line();
        let route = line.entry(id).map(|entry| entry.route);
        (line.hold(id), route)
    };
    if !held { return false; }
    crate::log::info(&format!("[core:queue] {id}: paused by itself ({why})"));
    show(id, route, State::Held, Some(why));
    poke();
    true
}

/// A direct Steam download's entry keeps to what the line does with it (eternal/direct_jobs.rs).
fn note(id: &str, route: Option<Route>, paused: bool) {
    if route == Some(Route::SteamDirect) { super::direct_jobs::set_paused(id, paused); }
}

/// The running one was asked to stop: true to stay paused, false to let another go first (eternal/direct_jobs.rs writes it down).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn stopping(id: &str) -> Option<bool> { line().entry(id).and_then(|entry| entry.stop).map(|stop| stop == Stop::Pause) }

/// Cancel wins over a pause that hasn't taken hold.
pub fn cancel_over_pause(id: &str) { if let Some(entry) = line().entry(id) { entry.stop = None; } }

pub fn route(id: &str) -> Option<Route> { line().entry(id).map(|entry| entry.route) }
#[cfg_attr(not(windows), allow(dead_code))]
pub fn running(id: &str) -> bool { line().entry(id).is_some_and(|entry| entry.state == State::Running) }

/// The row of a download Aster publishes itself reads "paused", or waits again, with the bytes it had.
fn show(id: &str, route: Option<Route>, state: State, why: Option<&str>) {
    let (Some(app), Some(route)) = (super::resume::app(), route) else { return };
    if !route.pauses() { return; } // the page reads the others' state from the line
    let last = install::active().into_iter().find(|row| row.id == id).unwrap_or_default();
    let row = install::Progress { id: id.to_owned(), state: if state == State::Held { "paused" } else { "pending" }.into(),
        error: why.map(str::to_owned), error_code: None, ..last };
    if route == Route::SteamDirect { install::publish_steam(app, row, true, 0) } else { install::publish(app, row) }
}

fn stop_running(id: &str, route: Route) {
    crate::log::info(&format!("[core:queue] {id}: asked to stop for now"));
    match route {
        Route::Store => crate::store_game_operations::stop_for_now(id),
        #[cfg(windows)]
        Route::SteamDirect => { if let Some(appid) = appid(id) { crate::aurelia_steam::cancel(appid); } }
        _ => {}
    }
}

fn appid(id: &str) -> Option<u32> { id.strip_prefix("steam:")?.parse().ok().filter(|appid| *appid > 0) }

/// Pause, from the queue or from the row's own Pause. False: not in the line, or it can't pause.
pub fn pause(id: &str) -> bool {
    let (next, route) = { let mut line = line(); (line.pause(id), line.entry(id).map(|entry| entry.route)) };
    if next.is_some() { note(id, route, true); }
    match next {
        None => return false,
        Some(Next::Nothing) => show(id, route, State::Held, None),
        Some(Next::StopRunning(id, route)) => stop_running(&id, route),
    }
    poke();
    true
}

/// A paused one takes its turn again. False: it isn't paused here.
pub fn resume(id: &str) -> bool {
    let (went, route) = { let mut line = line(); (line.resume(id), line.entry(id).map(|entry| entry.route)) };
    if !went { return false; }
    note(id, route, false);
    if !running(id) { show(id, route, State::Waiting, None); }
    poke();
    true
}

/// A press in the queue: "now", "up", "down", "pause" or "resume".
pub fn act(id: &str, action: &str) -> Result<(), String> {
    const GONE: &str = "This download isn't waiting any more";
    match action {
        "now" => {
            let (next, held, route) = {
                let mut line = line();
                let held = line.entry(id).is_some_and(|entry| entry.state == State::Held);
                let route = line.entry(id).map(|entry| entry.route);
                (line.now(id).ok_or(GONE)?, held, route)
            };
            if held { note(id, route, false); show(id, route, State::Waiting, None); }
            if let Next::StopRunning(id, route) = next { stop_running(&id, route); }
            poke();
            Ok(())
        }
        "up" | "down" => {
            if line().step(id, action == "down") { poke(); }
            Ok(())
        }
        "pause" => if pause(id) { Ok(()) } else { Err("This one can't pause. It would start over".into()) },
        "resume" => if resume(id) { Ok(()) } else { Err(GONE.into()) },
        _ => Err("Not a queue action".into()),
    }
}

// ---- Steam's app ------------------------------------------------------------------------------------------------------

/// How a Steam download in Steam's own hands looks, every few seconds.
#[derive(Clone, PartialEq, Debug)]
struct Seen { state: String, bytes: u64 }

/// Whether the line still waits for it. Steam can sit on a download (its own pause, a game, its error): the next store's
/// goes on then, and Steam's finishes by itself. A finished one's row goes at once, so two looks without a row that was there
/// (or with Steam's record saying the game is ready) end the turn; only one that never showed gets a minute to.
fn still_steams(row: Option<&Seen>, gone: Gone, unchanged: Duration) -> bool {
    match row {
        None => if gone.seen || gone.ready { gone.looks < 2 } else { gone.missing < Duration::from_secs(60) },
        Some(seen) => match seen.state.as_str() {
            "paused" | "done" | "error" | "canceled" | "untracked" => false,
            "installing" => unchanged < Duration::from_secs(20 * 60),
            _ => unchanged < Duration::from_secs(5 * 60),
        },
    }
}

/// While there is no row: whether there was one, for how many looks and how long there hasn't been, and whether Steam's record
/// says the game is installed with nothing left to do.
#[derive(Clone, Copy, Debug)]
struct Gone { seen: bool, looks: u32, missing: Duration, ready: bool }

fn ready_on_record(id: &str) -> bool {
    use crate::library::steam::{manifest_path, read_title_manifest};
    appid(id).and_then(|appid| read_title_manifest(appid, &manifest_path(appid)?))
        .is_some_and(|record| record.installed() && record.transfer_phase().is_none())
}

/// Keeps the turn while Steam's app downloads it, from its row.
pub fn follow_steam(id: &str) {
    let id = id.to_owned();
    std::thread::spawn(move || {
        let (mut last, mut changed, mut there): (Option<Seen>, Instant, Instant) = (None, Instant::now(), Instant::now());
        let (mut seen, mut looks) = (false, 0u32);
        loop {
            std::thread::sleep(Duration::from_secs(1));
            if !running(&id) { return; }
            let row = install::active().into_iter().find(|row| row.id == id).map(|row| Seen { state: row.state, bytes: row.downloaded });
            if row.is_some() { (seen, looks, there) = (true, 0, Instant::now()); } else { looks += 1; }
            if row != last { changed = Instant::now(); last = row.clone(); }
            let gone = Gone { seen, looks, missing: there.elapsed(), ready: row.is_none() && !seen && ready_on_record(&id) };
            if !still_steams(row.as_ref(), gone, changed.elapsed()) {
                crate::log::info(&format!("[core:queue] {id}: Steam's turn is over ({})", row.map_or("no row".into(), |row| row.state)));
                leave(&id);
                return;
            }
        }
    });
}

/// An update Steam's app is asked for, once its turn comes. Ok also when he took it out of the line first.
#[cfg_attr(not(windows), allow(dead_code))]
pub async fn steam_update(app: &tauri::AppHandle, id: &str) -> Result<(), String> {
    join(id, Route::SteamUpdate);
    if !wait(id, || false).await { return Ok(()); }
    let asked = if super::resume::in_use(app, id) { Err("Close the game before updating it".into()) }
        else { crate::steam_install::start_update(app, id).await };
    if asked.is_ok() { follow_steam(id); } else { leave(id); }
    asked
}

/// Update all: each in the line, its row told when Steam wouldn't take it.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn steam_updates(app: &tauri::AppHandle, appids: &[u32]) {
    for appid in appids {
        let (app, id) = (app.clone(), format!("steam:{appid}"));
        // Its place now, in the order asked; the task only waits for the turn.
        join(&id, Route::SteamUpdate);
        tauri::async_runtime::spawn(async move {
            if let Err(error) = steam_update(&app, &id).await {
                install::publish_update(&app, install::Progress { id, state: "error".into(), error: Some(error), ..Default::default() }, "steam");
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn order(line: &Line) -> Vec<&str> { line.0.iter().map(|entry| entry.id.as_str()).collect() }
    fn four() -> Line {
        let mut line = Line::default();
        line.join("epic:1", Route::Store);
        line.join("gog:2", Route::StoreChange);
        line.join("ubisoft:3", Route::Store);
        line.join("steam:4", Route::SteamApp);
        assert_eq!(line.turn("epic:1"), Turn::Go);
        line
    }

    #[test]
    fn one_download_at_a_time_whatever_the_store() {
        let mut line = four();
        for id in ["gog:2", "ubisoft:3", "steam:4"] { assert_eq!(line.turn(id), Turn::Wait); }
        assert_eq!(line.turn("epic:1"), Turn::Go, "asking again keeps the turn");
        assert_eq!((line.ahead("gog:2"), line.ahead("steam:4"), line.ahead("epic:1")), (Some(1), Some(3), None));
        assert!(line.leave("epic:1"));
        assert_eq!(line.turn("ubisoft:3"), Turn::Wait);
        assert_eq!(line.ahead("gog:2"), Some(0));
        assert_eq!(line.turn("gog:2"), Turn::Go);
        assert_eq!(line.turn("epic:1"), Turn::Gone);
    }

    #[test]
    fn his_order_counts_and_the_running_one_stays_put() {
        let mut line = four();
        assert!(line.step("steam:4", false) && line.step("steam:4", false));
        assert_eq!(order(&line), ["epic:1", "steam:4", "gog:2", "ubisoft:3"]);
        assert!(!line.step("steam:4", false), "never above the running one");
        assert!(!line.step("ubisoft:3", true) && !line.step("epic:1", true));
        line.leave("epic:1");
        assert_eq!(line.turn("gog:2"), Turn::Wait);
        assert_eq!(line.turn("steam:4"), Turn::Go);
    }

    #[test]
    fn a_paused_one_keeps_its_place_and_is_passed_over() {
        let mut line = four();
        assert_eq!(line.pause("gog:2"), Some(Next::Nothing));
        assert_eq!(line.ahead("ubisoft:3"), Some(1), "a paused one isn't counted");
        line.leave("epic:1");
        assert_eq!(line.turn("gog:2"), Turn::Wait);
        assert_eq!(line.turn("ubisoft:3"), Turn::Go);
        assert!(line.resume("gog:2") && !line.resume("gog:2"));
        line.leave("ubisoft:3");
        assert_eq!(line.turn("gog:2"), Turn::Go, "its place was before Steam's");
        assert_eq!(line.pause("gog:2"), None, "an update can't pause once it runs");
    }

    #[test]
    fn a_running_download_pauses_only_once_its_route_stopped() {
        let mut line = four();
        assert_eq!(line.pause("epic:1"), Some(Next::StopRunning("epic:1".into(), Route::Store)));
        assert_eq!(line.turn("gog:2"), Turn::Wait);
        assert_eq!(line.stopped("epic:1"), Some(State::Held));
        assert_eq!(line.stopped("epic:1"), None, "a stop nobody asked for is a cancel or an error");
        assert_eq!(line.turn("gog:2"), Turn::Go);
        // Resume before the pause took hold: it stops, then goes on.
        let mut line = four();
        line.pause("epic:1");
        assert!(line.resume("epic:1"));
        assert_eq!(line.stopped("epic:1"), Some(State::Waiting));
    }

    #[test]
    fn one_that_gives_up_for_now_rests_and_lets_the_next_go() {
        let mut line = four();
        line.now("steam:4"); // asked to step back at that very moment
        assert!(line.hold("epic:1") && !line.hold("gone:9"));
        assert_eq!(line.turn("epic:1"), Turn::Wait);
        assert_eq!(line.stopped("epic:1"), None, "nothing is left to stop");
        assert_eq!(line.turn("steam:4"), Turn::Go);
        assert!(line.resume("epic:1"));
    }

    #[test]
    fn download_now_goes_first_and_the_running_one_comes_right_after() {
        let mut line = four();
        assert_eq!(line.now("steam:4"), Some(Next::StopRunning("epic:1".into(), Route::Store)));
        assert_eq!(line.turn("steam:4"), Turn::Wait, "not before the other one stopped");
        assert_eq!(line.stopped("epic:1"), Some(State::Waiting));
        assert_eq!(order(&line), ["steam:4", "epic:1", "gog:2", "ubisoft:3"]);
        assert_eq!(line.turn("epic:1"), Turn::Wait);
        assert_eq!(line.turn("steam:4"), Turn::Go);
        // Steam's app can't be paused from here: the next one only goes first in line.
        assert_eq!(line.now("ubisoft:3"), Some(Next::Nothing));
        assert_eq!(order(&line), ["steam:4", "ubisoft:3", "epic:1", "gog:2"]);
        assert_eq!(line.now("gone:9"), None);
    }

    #[test]
    fn steam_keeps_its_turn_only_while_it_works_on_it() {
        let (soon, minute, ten) = (Duration::from_secs(3), Duration::from_secs(61), Duration::from_secs(600));
        let seen = |state: &str| Seen { state: state.into(), bytes: 1 };
        let gone = |seen, looks, missing, ready| Gone { seen, looks, missing, ready };
        // Never showed: a minute. Showed and went, or already on Steam's record: two looks, so ten updates don't wait ten minutes.
        assert!(still_steams(None, gone(false, 3, soon, false), soon) && !still_steams(None, gone(false, 61, minute, false), minute));
        assert!(still_steams(None, gone(true, 1, soon, false), soon) && !still_steams(None, gone(true, 2, soon, false), soon));
        assert!(still_steams(None, gone(false, 1, soon, true), soon) && !still_steams(None, gone(false, 2, soon, true), soon));
        let here = gone(true, 0, Duration::ZERO, false);
        assert!(still_steams(Some(&seen("downloading")), here, minute) && !still_steams(Some(&seen("downloading")), here, ten));
        assert!(still_steams(Some(&seen("installing")), here, ten));
        assert!(!still_steams(Some(&seen("paused")), here, soon));
    }
}
