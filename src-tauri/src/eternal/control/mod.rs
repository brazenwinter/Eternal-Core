//! Core Control (Core 2.0.0, Mark II): Core reads your real controllers through SDL3, hides them from every other
//! program while a game runs, and gives the game one virtual Xbox pad per player, mapped through each player's
//! profile. Spec: Mark II spec › Core Control; boards M2ControlWidget, M2ControlRemap, M2ControlTester.
//!
//! How it is wired, with the smallest hooks in Aster's files:
//! - guide.rs's controller loop hands every real pad's state to `tick` and plays back what it returns (the game's
//!   rumble, DualSense trigger resistance).
//! - launcher.rs asks `prepare` before a game starts; dualsense_xbox.rs's session calls (`confirm`, `keep`, `end`,
//!   `cancel`) are forwarded here, so a Core Control session lives exactly as long as Aster's own game session.
//! - The engine runs only while a Core Control game session is on, or while the tester or the remap page reads the
//!   pads (2.1.0, tour review: "shouldn't always be in testing mode"). The widget and Settings see only a slow list
//!   of what is connected (`roster`), with no buttons in it.
//! - Core's own menus read the pads directly; since 2.1.0 the frontend applies each pad's default profile to the
//!   menu controls there (src/eternal/control/uiRemap.ts). The Home button, the capture button and View + Menu
//!   always stay Core's (tour review, 20 Dec).
//! - Steam's Xbox configuration support is off only during a Core Control game session, then put back (steam.rs).
//!
//! Modes per game (Core's settings, `eternal.controlGames[gameId]`): "core" (the default), "steam" (Steam Input:
//! nothing hidden, no virtual pad) and "direct" ("Game sees your controller": the same, for games that need the
//! real pad, such as Dolphin with the Wii Remote or DualSense adaptive-trigger games).

pub mod engine;
pub mod hidhide;
pub mod inject;
pub mod model;
pub mod steam;
pub mod store;
pub mod vpad;

use crate::audio_devices::GameProcess;
use model::Profile;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex, OnceLock, Weak};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

static APP: OnceLock<AppHandle> = OnceLock::new();
static ACTIVE: AtomicBool = AtomicBool::new(false);
/// A session ended with DualSense trigger effects still set: the next loop puts them back.
static CLEANUP: AtomicBool = AtomicBool::new(false);
/// Bumped whenever a profile or a choice changes, so players pick up the new profile at once.
static PROFILES: AtomicU64 = AtomicU64::new(0);
static RUNTIME: LazyLock<Mutex<Runtime>> = LazyLock::new(|| Mutex::new(Runtime::default()));
static LIVE: Mutex<Live> = Mutex::new(Live { pads: Vec::new(), lease: None, updated: None, roster: None });

/// Most players Core Control gives virtual pads to.
const PLAYERS: usize = 4;
/// A new Xbox pad seen this soon after Core plugged in a virtual one is Core's own.
const CLAIM: Duration = Duration::from_secs(5);
/// How long the UI keeps reading after its last ask (tester, remap page, action mode).
const LEASE: Duration = Duration::from_secs(3);
/// How often the list of connected pads is refreshed outside the engine (the widget, Settings).
const ROSTER_EVERY: Duration = Duration::from_millis(500);
/// A session whose game process has been gone this long, with no launch still running, is over.
const GONE: Duration = Duration::from_secs(30);

/// One real pad as the controller loop reads it this time round.
#[derive(Clone, Debug)]
pub struct PadSample {
    pub id: u32,
    pub guid: Option<[u8; 16]>,
    pub vendor: u16,
    pub product: u16,
    pub name: String,
    pub buttons: u64,
    pub axes: [i16; 6],
}

/// What the loop should do to a real pad.
pub struct PadOutput {
    pub id: u32,
    /// The game's rumble after the profile's strength (low, high).
    pub rumble: Option<(u16, u16)>,
    /// DualSense trigger effect state (47 bytes, SDL_SendGamepadEffect).
    pub effect: Option<[u8; 47]>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LivePad {
    pub key: String,
    pub id: u32,
    /// 1 to 4; 0 for a fifth pad and later.
    pub player: u8,
    pub kind: &'static str,
    pub name: String,
    pub vendor: u16,
    pub product: u16,
    pub buttons: u64,
    pub axes: [i16; 6],
}

/// `lease`: the tester or remap page asked for live pads (runs the engine's loop); `roster`: something on screen
/// shows the list of pads (a slow refresh, no live buttons).
struct Live { pads: Vec<LivePad>, lease: Option<Instant>, updated: Option<Instant>, roster: Option<Instant> }

struct Session {
    requested_at: Instant,
    renderer: Option<GameProcess>,
    kept: bool,
    launch: Option<Weak<()>>,
    name: String,
    /// When the game's process was first seen gone (the 20-second check in `init`).
    gone_since: Option<Instant>,
}

#[derive(Default)]
struct Player {
    key: String,
    sdl_id: Option<u32>,
    kind: &'static str,
    pad: Option<vpad::Pad>,
    state: engine::State,
    profile: Option<(u64, Option<String>, Profile)>,
    /// The DualSense effect last sent to this pad.
    effect: Option<[u8; 47]>,
    /// The game's rumble as last played on the real pad, renewed while it lasts.
    rumble: (u16, u16),
    rumble_at: Option<Instant>,
}

#[derive(Default)]
struct Runtime {
    sessions: HashMap<String, Session>,
    players: Vec<Player>,
    /// USB ids hidden by HidHide this session.
    hidden: HashSet<(u16, u16)>,
    hiding: bool,
    hide_failed: Option<String>,
    driver: Option<vpad::Driver>,
    retry_after: Option<Instant>,
    ours: HashSet<u32>,
    plugged_at: Option<Instant>,
    seen: HashSet<u32>,
    injector: inject::Injector,
    owner: Option<GameProcess>,
    /// Buttons held when the game came to the front, muted until let go (per SDL id).
    gate: HashMap<u32, (u64, [bool; 3])>,
    order: Vec<String>,
    show_all: bool,
    settings_at: Option<Instant>,
    notice: Option<String>,
}

fn hex(guid: &[u8; 16]) -> String { guid.iter().map(|byte| format!("{byte:02x}")).collect() }

/// A stable name for a pad across restarts: its SDL GUID (two of the same model get #2, #3).
fn keys(samples: &[PadSample]) -> Vec<String> {
    let mut count: HashMap<String, u32> = HashMap::new();
    let mut sorted: Vec<&PadSample> = samples.iter().collect();
    sorted.sort_by_key(|pad| pad.id);
    let mut by_id = HashMap::new();
    for pad in sorted {
        let base = pad.guid.as_ref().map(hex).unwrap_or_else(|| format!("{:04x}{:04x}", pad.vendor, pad.product));
        let n = count.entry(base.clone()).or_insert(0);
        *n += 1;
        by_id.insert(pad.id, if *n == 1 { base } else { format!("{base}#{n}") });
    }
    samples.iter().map(|pad| by_id.remove(&pad.id).unwrap_or_default()).collect()
}

/// Settings Core Control reads from Core's settings (written by the frontend).
fn eternal_setting(key: &str) -> Option<serde_json::Value> {
    let app = APP.get()?;
    let state = app.try_state::<crate::store::AppState>()?;
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    user.settings.aster.as_ref()?.get("eternal")?.get(key).cloned()
}

fn refresh_settings(runtime: &mut Runtime, now: Instant) {
    if runtime.settings_at.is_some_and(|at| now.duration_since(at) < Duration::from_secs(2)) { return; }
    runtime.settings_at = Some(now);
    runtime.order = eternal_setting("controlPlayers").and_then(|value| serde_json::from_value(value).ok()).unwrap_or_default();
    let show_all = eternal_setting("controlShowAll").and_then(|value| value.as_bool()).unwrap_or(false);
    if show_all && !runtime.show_all { release_hiding(runtime); }
    runtime.show_all = show_all;
}

/// Called once from the eternal plugin's setup (main process): clears anything a previous run left hidden, then
/// every 20 seconds ends sessions whose game is gone and keeps Steam's Xbox support in step: off while a Core
/// Control game runs, back as it was otherwise (each change only while Steam is closed).
pub fn init(app: &AppHandle) {
    let _ = APP.set(app.clone());
    std::thread::Builder::new().name("Core Control start".into()).spawn(|| {
        // Never stuck hidden: Core clears its hide list each time it starts.
        hidhide::restore();
        // 2.0.0 left Steam's Xbox support off for good: put it back now if Steam is closed (else at a later check).
        if steam::owes_restore() { steam::restore_xbox_support(); }
        loop {
            std::thread::sleep(Duration::from_secs(20));
            end_gone_sessions(Instant::now());
            if ACTIVE.load(Ordering::Acquire) {
                let show_all = eternal_setting("controlShowAll").and_then(|value| value.as_bool()).unwrap_or(false);
                if !show_all && hidhide::installed() && vpad::driver().is_some() { steam::ensure_xbox_support_off(); }
            } else if steam::owes_restore() {
                steam::restore_xbox_support();
            }
        }
    }).ok();
}

#[cfg(windows)]
fn process_alive(pid: u32) -> bool {
    use windows_sys::Win32::{Foundation::{CloseHandle, WAIT_TIMEOUT}, System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE}};
    unsafe {
        let process = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
        if process.is_null() { return true; } // can't tell (access): count it as running
        let running = WaitForSingleObject(process, 0) == WAIT_TIMEOUT;
        CloseHandle(process);
        running
    }
}
#[cfg(not(windows))]
fn process_alive(_pid: u32) -> bool { true }

/// A session Aster never ended (the game's process went away some other way) stops hiding the pads: otherwise
/// Steam and every other program would be left with a silent virtual pad.
fn end_gone_sessions(now: Instant) {
    let mut runtime = RUNTIME.lock().unwrap_or_else(|error| error.into_inner());
    if runtime.sessions.is_empty() { return; }
    let mut ended = Vec::new();
    for (id, session) in runtime.sessions.iter_mut() {
        let launching = session.launch.as_ref().is_some_and(|launch| launch.strong_count() != 0);
        let gone = !launching && session.renderer.is_some_and(|renderer| !process_alive(renderer.pid));
        if !gone { session.gone_since = None; continue; }
        let since = *session.gone_since.get_or_insert(now);
        if now.duration_since(since) >= GONE { ended.push(id.clone()); }
    }
    for id in ended {
        crate::log::info(&format!("[core] control: {id}'s game has gone, so its session ends"));
        runtime.sessions.remove(&id);
    }
    if runtime.sessions.is_empty() && ACTIVE.load(Ordering::Acquire) { teardown(&mut runtime); }
}

/// True while the controller loop should hand its pads to `tick`: a Core Control game session, the trigger effects
/// to put back after one, or the tester and remap page reading live.
pub fn wanted() -> bool {
    ACTIVE.load(Ordering::Acquire) || CLEANUP.load(Ordering::Acquire)
        || LIVE.lock().ok().and_then(|live| live.lease).is_some_and(|at| at.elapsed() < LEASE)
}

/// True when the slow list of connected pads is due (the widget or Settings shows it, and `tick` isn't running).
pub fn roster_wanted() -> bool {
    LIVE.lock().ok().is_some_and(|live| live.roster.is_some_and(|at| at.elapsed() < LEASE)
        && live.updated.is_none_or(|at| at.elapsed() >= ROSTER_EVERY))
}

/// The controller loop's call while only the list is wanted: who is connected, as which player, with no buttons.
pub fn roster(now: Instant, samples: &[PadSample]) {
    let mut runtime = RUNTIME.lock().unwrap_or_else(|error| error.into_inner());
    refresh_settings(&mut runtime, now);
    let mut live = pad_list(&mut runtime, now, samples);
    for pad in &mut live { pad.buttons = 0; pad.axes = [0; 6]; }
    if let Ok(mut slot) = LIVE.lock() { slot.pads = live; slot.updated = Some(Instant::now()); }
}

/// The pads as players: the saved order first (Settings › Controllers), then the order they connected; Core's own
/// virtual pads (new Xbox pads right after Core plugged one in) left out.
fn pad_list(runtime: &mut Runtime, now: Instant, samples: &[PadSample]) -> Vec<LivePad> {
    let present: HashSet<u32> = samples.iter().map(|pad| pad.id).collect();
    let recent = runtime.plugged_at.is_some_and(|at| now.duration_since(at) < CLAIM);
    for pad in samples {
        if !runtime.seen.contains(&pad.id) && recent && pad.vendor == 0x045e { runtime.ours.insert(pad.id); }
    }
    runtime.seen = present.clone();
    runtime.ours.retain(|id| present.contains(id));
    let owned: Vec<PadSample> = samples.iter().filter(|pad| !runtime.ours.contains(&pad.id)).cloned().collect();
    let names = keys(&owned);
    let mut order: Vec<(usize, &PadSample, String)> = owned.iter().zip(names).enumerate()
        .map(|(n, (pad, key))| (runtime.order.iter().position(|saved| *saved == key).unwrap_or(1000 + n), pad, key)).collect();
    order.sort_by_key(|(rank, pad, _)| (*rank, pad.id));
    order.iter().enumerate().map(|(n, (_, pad, key))| LivePad {
        key: key.clone(), id: pad.id, player: if n < PLAYERS { n as u8 + 1 } else { 0 },
        kind: model::kind_of(pad.vendor, pad.product, &pad.name), name: pad.name.clone(),
        vendor: pad.vendor, product: pad.product, buttons: pad.buttons, axes: pad.axes,
    }).collect()
}

/// The mode a game runs in, before drivers and fallbacks: the player's choice, else "core".
fn chosen_mode(game_id: &str) -> Option<String> {
    eternal_setting("controlGames")?.get(game_id)?.as_str().map(str::to_owned).filter(|mode| matches!(mode.as_str(), "core" | "steam" | "direct"))
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GameRef {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub source_id: String,
    #[serde(default)]
    pub emulation_platform: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GameMode {
    /// What the game will get: core, steam or direct.
    pub mode: String,
    /// The player's own pick, if any (else automatic).
    pub chosen: Option<String>,
    /// Why, in a few words, when the mode isn't the player's pick.
    pub reason: Option<String>,
}

/// What a game gets, and why (also used by the game page's Controller tile).
pub fn effective_mode(game: &GameRef) -> GameMode {
    let chosen = chosen_mode(&game.id);
    let steam_game = game.source == "steam";
    let (mut mode, mut reason) = match chosen.as_deref() {
        Some(mode) => (mode.to_owned(), None),
        None => {
            let appid = steam_game.then(|| game.source_id.parse::<u32>().ok()).flatten();
            if appid.and_then(steam::known) == Some(true) { ("steam".into(), Some("It uses Steam Input's own actions".into())) }
            else if steam_game && crate::eternal::steam_controller::state().present { ("steam".into(), Some("Steam Controller in use, until 2.1.0".into())) }
            else if game.emulation_platform.as_deref().is_some_and(|platform| platform.to_ascii_lowercase().contains("wii") && !platform.to_ascii_lowercase().contains("wiiu"))
                && eternal_setting("wiimote").and_then(|value| value.as_bool()).unwrap_or(true) {
                ("direct".into(), Some("Dolphin takes the Wii Remote itself".into()))
            } else { ("core".into(), None) }
        }
    };
    if mode == "core" {
        if eternal_setting("controlShowAll").and_then(|value| value.as_bool()).unwrap_or(false) {
            mode = "direct".into(); reason = Some("Your controllers are shown to every program".into());
        } else if !hidhide::installed() || vpad::driver().is_none() {
            mode = "direct".into(); reason = Some("Core Control's drivers aren't installed yet".into());
        }
    }
    GameMode { mode, chosen, reason }
}

/// Before a game starts (launcher.rs): true when Core Control takes the game's controllers, so Aster's own
/// DualSense-as-Xbox pad stays out of the way. Hides the pads and plugs in the virtual ones now, because many
/// games look for controllers only as they start.
pub fn prepare(game: &crate::model::Game, requested_at: Instant, launch: Option<Weak<()>>) -> bool {
    let reference = GameRef { id: game.id.clone(), name: game.name.clone(), source: game.source.clone(),
        source_id: game.source_id.clone(), emulation_platform: game.emulation_platform.clone() };
    let mode = effective_mode(&reference);
    crate::log::info(&format!("[core] control: {} runs with {}{}", game.id, mode.mode,
        mode.reason.as_ref().map(|why| format!(" ({why})")).unwrap_or_default()));
    if mode.mode != "core" { return false; }
    {
        let mut runtime = RUNTIME.lock().unwrap_or_else(|error| error.into_inner());
        if runtime.sessions.get(&game.id).is_some_and(|old| old.requested_at >= requested_at) { return true; }
        runtime.sessions.insert(game.id.clone(), Session { requested_at, renderer: None, kept: false, launch, name: game.name.clone(), gone_since: None });
        ACTIVE.store(true, Ordering::Release);
        runtime.notice = None;
        runtime.hide_failed = None;
    }
    // Steam's Xbox support goes off for this session only (when Steam is closed; else the 20-second check tries again).
    steam::ensure_xbox_support_off();
    // The controller loop reads the pads only while asked: ask, and wait a moment for a fresh reading.
    let asked = Instant::now();
    if let Ok(mut live) = LIVE.lock() { live.lease = Some(asked); }
    while asked.elapsed() < Duration::from_millis(400) {
        if LIVE.lock().ok().and_then(|live| live.updated).is_some_and(|at| at >= asked) { break; }
        std::thread::sleep(Duration::from_millis(20));
    }
    let sources: Vec<LivePad> = LIVE.lock().map(|live| live.pads.clone()).unwrap_or_default();
    let hidden: HashSet<(u16, u16)> = RUNTIME.lock().map(|runtime| runtime.hidden.clone()).unwrap_or_default();
    // Hide what is connected now (outside the lock: HidHide's client takes a moment), then plug in a virtual pad
    // for each player before the game starts.
    let ids: Vec<(u16, u16)> = sources.iter().filter(|pad| usable(pad.kind, pad.vendor)).map(|pad| (pad.vendor, pad.product))
        .filter(|ids| !hidden.contains(ids)).collect::<HashSet<_>>().into_iter().collect();
    let result = if ids.is_empty() { Ok(Vec::new()) } else { hidhide::hide(&ids) };
    let mut runtime = RUNTIME.lock().unwrap_or_else(|error| error.into_inner());
    match result {
        Ok(_) if !ids.is_empty() => { runtime.hidden.extend(ids); hidhide::start_watchdog(); }
        Ok(_) => {}
        Err(error) => {
            crate::log::warn(&format!("[core] control: {error}"));
            runtime.notice = Some("Couldn't hide your controllers, so this game sees them as they are".into());
            runtime.hide_failed = Some(error);
        }
    }
    let wanted = sources.iter().filter(|pad| usable(pad.kind, pad.vendor) && runtime.hidden.contains(&(pad.vendor, pad.product))).count().min(PLAYERS);
    let now = Instant::now();
    ensure_driver(&mut runtime, now);
    while runtime.players.len() < wanted { runtime.players.push(Player::default()); }
    for index in 0..wanted { plug(&mut runtime, index, now); }
    true
}

/// Pads Core Control maps: not the Wii Remote (Core's own reader and Dolphin own it) and not Steam's.
fn usable(kind: &str, vendor: u16) -> bool { kind != "wiimote" && vendor != 0x28de }

fn ensure_driver(runtime: &mut Runtime, now: Instant) {
    if runtime.driver.is_none() && runtime.retry_after.is_none_or(|at| now >= at) {
        runtime.driver = vpad::driver();
        if runtime.driver.is_none() { runtime.retry_after = Some(now + Duration::from_secs(10)); }
    }
}

fn plug(runtime: &mut Runtime, index: usize, now: Instant) {
    let Some(driver) = runtime.driver else { return };
    if runtime.players[index].pad.is_some() { return; }
    match vpad::Pad::open(driver) {
        Ok(pad) => {
            runtime.players[index].pad = Some(pad);
            runtime.plugged_at = Some(now);
            crate::log::info(&format!("[core] control: virtual Xbox pad for P{} ({driver:?})", index + 1));
        }
        Err(error) => {
            crate::log::warn(&format!("[core] control: no virtual pad for P{}: {error}", index + 1));
            runtime.retry_after = Some(now + Duration::from_secs(3));
        }
    }
}

pub fn confirm(id: &str, requested_at: Instant, renderer: GameProcess) {
    let mut runtime = RUNTIME.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(session) = runtime.sessions.get_mut(id).filter(|session| session.requested_at == requested_at) { session.renderer = Some(renderer); }
}

pub fn keep(id: &str, requested_at: Instant) {
    let mut runtime = RUNTIME.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(session) = runtime.sessions.get_mut(id).filter(|session| session.requested_at == requested_at) { session.kept = true; }
}

/// The game's session ended (or, with `waiting_only`, a launch that never showed a window was given up).
pub fn finish(id: &str, requested_at: Instant, waiting_only: bool) {
    let mut runtime = RUNTIME.lock().unwrap_or_else(|error| error.into_inner());
    let Some(session) = runtime.sessions.get(id) else { return };
    if session.requested_at != requested_at || waiting_only && (session.renderer.is_some() || session.kept) { return; }
    runtime.sessions.remove(id);
    if runtime.sessions.is_empty() { teardown(&mut runtime); }
}

/// Puts back everything a session changed (except the pads' trigger effects, which the next tick resets).
fn teardown(runtime: &mut Runtime) {
    if runtime.players.iter().any(|player| player.effect.is_some()) { CLEANUP.store(true, Ordering::Release); }
    runtime.injector.release();
    for player in &mut runtime.players { player.pad = None; }
    runtime.owner = None;
    runtime.gate.clear();
    release_hiding(runtime);
    ACTIVE.store(false, Ordering::Release);
    // Steam's Xbox support back as it was (off the caller's thread: it reads and writes Steam's settings file).
    std::thread::Builder::new().name("Core Control Steam".into()).spawn(|| { steam::restore_xbox_support(); }).ok();
    crate::log::info("[core] control: session over, controllers shown again");
}

fn release_hiding(runtime: &mut Runtime) {
    if runtime.hidden.is_empty() && runtime.hide_failed.is_none() { return; }
    runtime.hidden.clear();
    runtime.hide_failed = None;
    // HidHide's client takes a moment; never in the controller loop.
    std::thread::Builder::new().name("Core Control restore".into()).spawn(hidhide::restore).ok();
}

/// The controller loop's call (guide.rs), every time round while `wanted()`.
pub fn tick(now: Instant, foreground: Option<GameProcess>, panel_open: bool, samples: &[PadSample]) -> Vec<PadOutput> {
    let mut runtime = RUNTIME.lock().unwrap_or_else(|error| error.into_inner());
    refresh_settings(&mut runtime, now);

    // Core's own virtual pads show up as new Xbox pads right after they're plugged in: never read them back.
    let live = pad_list(&mut runtime, now, samples);
    if let Ok(mut slot) = LIVE.lock() { slot.pads = live.clone(); slot.updated = Some(Instant::now()); }

    let mut outputs = Vec::new();
    // Sessions a launch gave up on expire after three minutes, as Aster's own do.
    runtime.sessions.retain(|_, session| session.renderer.is_some() || session.kept
        || now.saturating_duration_since(session.requested_at) < Duration::from_secs(180)
        || session.launch.as_ref().is_some_and(|launch| launch.strong_count() != 0));
    if runtime.sessions.is_empty() {
        if ACTIVE.load(Ordering::Acquire) { teardown(&mut runtime); }
        // Trigger resistance goes back to normal once no Core Control game runs.
        for player in &mut runtime.players {
            if let (Some(id), Some(_)) = (player.sdl_id, player.effect.take()) {
                outputs.push(PadOutput { id, rumble: Some((0, 0)), effect: Some(engine::dualsense_effect(&Profile::default_for("dualsense"))) });
            }
        }
        runtime.players.clear();
        CLEANUP.store(false, Ordering::Release);
        return outputs;
    }
    if runtime.show_all || runtime.hide_failed.is_some() { return outputs; }

    // Pads that joined mid-game: hide them too (off the loop), then give them a virtual pad.
    let unhidden: Vec<(u16, u16)> = live.iter().filter(|pad| pad.player > 0 && usable(pad.kind, pad.vendor))
        .map(|pad| (pad.vendor, pad.product)).filter(|ids| !runtime.hidden.contains(ids)).collect::<HashSet<_>>().into_iter().collect();
    // A late Xbox 360 pad would look like ViGEm's own: leave it to the game rather than hide Core's pad.
    let unhidden: Vec<(u16, u16)> = unhidden.into_iter().filter(|ids| *ids != (0x045e, 0x028e) || runtime.driver != Some(vpad::Driver::Vigem)).collect();
    if !unhidden.is_empty() && !runtime.hiding {
        runtime.hiding = true;
        std::thread::Builder::new().name("Core Control hide".into()).spawn(move || {
            let result = hidhide::hide(&unhidden);
            let mut runtime = RUNTIME.lock().unwrap_or_else(|error| error.into_inner());
            runtime.hiding = false;
            match result {
                Ok(_) => { runtime.hidden.extend(unhidden); hidhide::start_watchdog(); }
                Err(error) => crate::log::warn(&format!("[core] control: a new controller couldn't be hidden: {error}")),
            }
        }).ok();
    }

    // Which game is in front decides the profile (auto-switch on focus); only that game gets input.
    // Core 2.1.0: picture in picture's big view takes the controller over the game too (pip.rs).
    let front = foreground.filter(|front| !panel_open && !super::pip::big() && runtime.sessions.values().any(|session| session.renderer == Some(*front)));
    let focus: Option<String> = foreground.and_then(|front| runtime.sessions.iter().find(|(_, session)| session.renderer == Some(front)).map(|(id, _)| id.clone()))
        .or_else(|| runtime.sessions.iter().max_by_key(|(_, session)| session.requested_at).map(|(id, _)| id.clone()));
    if front != runtime.owner {
        runtime.injector.release();
        runtime.gate.clear();
        if front.is_some() {
            for pad in &live { runtime.gate.insert(pad.id, (pad.buttons, [true; 3])); }
        }
        runtime.owner = front;
    }
    ensure_driver(&mut runtime, now);
    let version = PROFILES.load(Ordering::Acquire);
    let players: Vec<&LivePad> = live.iter().filter(|pad| pad.player > 0 && usable(pad.kind, pad.vendor) && runtime.hidden.contains(&(pad.vendor, pad.product))).collect();
    let count = players.len().min(PLAYERS);
    while runtime.players.len() < count { runtime.players.push(Player::default()); }

    let mut keys_down = std::collections::BTreeSet::new();
    let mut mouse_buttons = 0u8;
    let mut mouse = (0.0f32, 0.0f32);
    let mut wheel = 0;
    let owner = runtime.owner;
    for index in 0..runtime.players.len() {
        let source = players.get(index).copied();
        if source.is_some() { plug(&mut runtime, index, now); }
        let gate = source.and_then(|pad| runtime.gate.get(&pad.id).copied());
        let runtime = &mut *runtime;
        let player = &mut runtime.players[index];
        let Some(source) = source else {
            // The player's pad is gone for now: its virtual pad stays, at rest, for when it comes back.
            if let Some(pad) = player.pad.as_mut() { let _ = pad.update(engine::Report::default()); }
            continue;
        };
        if player.key != source.key { player.state = engine::State::default(); player.key = source.key.clone(); player.profile = None; }
        player.sdl_id = Some(source.id);
        player.kind = source.kind;
        let stale = player.profile.as_ref().is_none_or(|(at, game, _)| *at != version || game.as_ref() != focus.as_ref());
        if stale { player.profile = Some((version, focus.clone(), store::resolve(focus.as_deref(), source.kind))); }
        let profile = &player.profile.as_ref().expect("just set").2;
        let mut input = engine::Input { buttons: source.buttons, axes: source.axes };
        if let Some((held, mut axes)) = gate {
            // Whatever was held as the game came to the front stays muted until let go.
            let still = held & input.buttons;
            input.buttons &= !still;
            for (slot, range) in [(0, 0..2), (1, 2..4), (2, 4..6)] {
                if axes[slot] {
                    axes[slot] = input.axes[range.clone()].iter().any(|axis| axis.unsigned_abs() > 4096);
                    for axis in range { input.axes[axis] = 0; }
                }
            }
            runtime.gate.insert(source.id, (still, axes));
        }
        let (report, extra) = if owner.is_some() { engine::map(profile, &input, &mut player.state, now) } else { (engine::Report::default(), engine::Extra::default()) };
        if let Some(pad) = player.pad.as_mut() {
            if let Err(error) = pad.update(report) {
                crate::log::warn(&format!("[core] control: P{} pad interrupted: {error}", index + 1));
                player.pad = None;
                runtime.retry_after = Some(now + Duration::from_secs(1));
            }
        }
        keys_down.extend(extra.keys);
        mouse_buttons |= extra.mouse_buttons;
        mouse.0 += extra.mouse.0;
        mouse.1 += extra.mouse.1;
        wheel += extra.wheel;
        let fresh = player.pad.as_mut().and_then(|pad| pad.feedback()).map(|(low, high)| if owner.is_some() { engine::rumble(profile, low, high) } else { (0, 0) });
        // A lasting vibration is played again every two seconds (SDL's rumble runs for three).
        let renew = fresh.is_none() && player.rumble != (0, 0) && player.rumble_at.is_some_and(|at| now.duration_since(at) >= Duration::from_secs(2));
        let rumble = if owner.is_none() && player.rumble != (0, 0) { Some((0, 0)) } else if renew { Some(player.rumble) } else { fresh };
        if let Some(value) = rumble { player.rumble = value; player.rumble_at = Some(now); }
        let effect = (source.kind == "dualsense").then(|| engine::dualsense_effect(profile)).filter(|state| player.effect.as_ref() != Some(state));
        if let Some(state) = effect { player.effect = Some(state); }
        if rumble.is_some() || effect.is_some() { outputs.push(PadOutput { id: source.id, rumble, effect }); }
    }
    if owner.is_some() { runtime.injector.apply(&keys_down, mouse_buttons, mouse, wheel); }
    outputs
}

// ——— What the frontend asks ———

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlState {
    pub driver: Option<vpad::Driver>,
    pub vibeshine: bool,
    pub vigem: bool,
    pub hidhide: bool,
    pub steam_xbox_off: Option<bool>,
    pub show_all: bool,
    pub game: Option<String>,
    pub game_name: Option<String>,
    pub hidden: bool,
    pub notice: Option<String>,
    pub pads: Vec<LivePad>,
}

#[tauri::command]
pub async fn control_state() -> ControlState {
    tauri::async_runtime::spawn_blocking(|| {
        let (vibeshine, vigem) = vpad::installed();
        // Asking keeps the list of pads fresh while something on screen shows it; it never starts the engine (2.1.0).
        let pads = LIVE.lock().map(|mut live| { live.roster = Some(Instant::now()); live.pads.clone() }).unwrap_or_default();
        let runtime = RUNTIME.lock().unwrap_or_else(|error| error.into_inner());
        let game = runtime.sessions.iter().max_by_key(|(_, session)| session.requested_at).map(|(id, session)| (id.clone(), session.name.clone()));
        ControlState {
            driver: vpad::driver(), vibeshine, vigem, hidhide: hidhide::installed(), steam_xbox_off: steam::xbox_support_off(),
            show_all: runtime.show_all, game: game.as_ref().map(|(id, _)| id.clone()), game_name: game.map(|(_, name)| name),
            hidden: !runtime.hidden.is_empty(), notice: runtime.notice.clone(), pads,
        }
    }).await.unwrap_or_else(|_| ControlState { driver: None, vibeshine: false, vigem: false, hidhide: false, steam_xbox_off: None,
        show_all: false, game: None, game_name: None, hidden: false, notice: None, pads: Vec::new() })
}

/// The pads' live state for the tester, the remap page and action mode; asking keeps the controller loop reading for a
/// few seconds. Nothing else asks for it (2.1.0).
#[tauri::command]
pub async fn control_live() -> Vec<LivePad> {
    let mut live = LIVE.lock().unwrap_or_else(|error| error.into_inner());
    live.lease = Some(Instant::now());
    live.pads.clone()
}

/// A profile or a game's choice changed: players pick it up at once, and every window's menu remap reloads.
fn profiles_changed() {
    PROFILES.fetch_add(1, Ordering::AcqRel);
    if let Some(app) = APP.get() { let _ = app.emit("core-control-profiles", ()); }
}

#[tauri::command]
pub async fn control_profiles(kind: Option<String>) -> Vec<Profile> { store::list(kind.as_deref()) }

/// The profile a game (or no game) uses for a kind of controller, built in when none is saved yet.
#[tauri::command]
pub async fn control_profile(game: Option<String>, kind: String) -> Profile { store::resolve(game.as_deref(), &kind) }

#[tauri::command]
pub async fn control_profile_save(profile: Profile) -> Result<Profile, String> {
    let saved = store::save(profile)?;
    profiles_changed();
    Ok(saved)
}

#[tauri::command]
pub async fn control_profile_new(kind: String, name: String, base: Option<String>) -> Result<Profile, String> {
    if !model::KINDS.contains(&kind.as_str()) { return Err("Unknown kind of controller".into()); }
    let base = base.and_then(|id| store::get(&id));
    let created = store::create(&kind, name.trim(), base.as_ref())?;
    profiles_changed();
    Ok(created)
}

/// A game's own profile for a kind, made from what it uses now (Changes apply to: this game only).
#[tauri::command]
pub async fn control_game_profile(game: String, game_name: String, kind: String) -> Result<Profile, String> {
    let id = store::game_profile_id(&game, &kind);
    if let Some(existing) = store::get(&id) { return Ok(existing); }
    let mut profile = store::resolve(Some(&game), &kind);
    profile.id = id;
    profile.name = game_name.chars().take(48).collect();
    profile.game = Some(game);
    profile.game_name = Some(game_name);
    let saved = store::save(profile)?;
    profiles_changed();
    Ok(saved)
}

#[tauri::command]
pub async fn control_profile_choose(game: String, kind: String, profile: Option<String>) -> Result<(), String> {
    store::choose(&game, &kind, profile.as_deref())?;
    profiles_changed();
    Ok(())
}

#[tauri::command]
pub async fn control_game(game: GameRef) -> GameMode {
    if game.source == "steam" {
        if let Ok(appid) = game.source_id.parse::<u32>() { let _ = steam::uses_steam_input(appid).await; }
    }
    tauri::async_runtime::spawn_blocking(move || effective_mode(&game)).await
        .unwrap_or(GameMode { mode: "core".into(), chosen: None, reason: None })
}

/// Settings › Controllers › "Show my controllers to every program": on shows everything again at once.
#[tauri::command]
pub async fn control_show_all(on: bool) {
    let mut runtime = RUNTIME.lock().unwrap_or_else(|error| error.into_inner());
    runtime.show_all = on;
    runtime.settings_at = Some(Instant::now());
    if on {
        for player in &mut runtime.players { player.pad = None; }
        runtime.injector.release();
        runtime.hidden.clear();
        std::thread::Builder::new().name("Core Control restore".into()).spawn(hidhide::restore).ok();
    }
}
