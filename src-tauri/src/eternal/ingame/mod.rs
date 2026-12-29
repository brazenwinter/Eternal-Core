//! Core 3.0.0 (Mark III): the in-game shortcut actions behind Home + a stick (shortcuts plan, signed off 22 Dec; boards
//! ScStick, ScLeft, ScInGame). The controls worker reads Home and the sticks; the page (src/eternal/ingame/actions.ts)
//! calls these commands; nothing here reads a pad.
//!
//! Right stick, emulators: save your place, load the last save, fast-forward on/off, rewind while held. Each emulator gets
//! its own key or command (emulators.rs); where it has none the dial says so. Left stick, PC games: the last 30 seconds as
//! a clip (clip.rs, its own switch), the game's own sound off/on (the mixer's per-program mute), Lossless Scaling on/off
//! (lossless.rs, its own key), the FPS counter (the page's own switch, perf/state.ts).
//! Core never sends keys to a game with anti-cheat (so Lossless Scaling is dimmed there) or to one running as
//! administrator (Windows would drop them), and never brings a window forward to press a key.
//! Every action is logged as `[core:ingame] <action> in <game> via <key or command>: <result>`.

pub mod clip;
pub mod dial;
pub mod emulators;
mod keys;

use emulators::{EmuAction, Emulator, Way};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::AppHandle;

// ---- What is in front ----------------------------------------------------------------------------------------------

#[derive(Clone, Debug, Default)]
pub(crate) struct Front {
    pub pid: u32,
    pub exe: String,
    pub window: isize,
    /// Core's library id for the game, when Core launched it.
    pub game_id: Option<String>,
    pub title: String,
    pub emulator: Option<&'static Emulator>,
}

/// Programs that are never "the game" (the desktop, Steam's own windows, Windows' frames).
fn never_a_game(file: &str) -> bool {
    let file = file.to_ascii_lowercase();
    ["explorer.exe", "steam.exe", "steamwebhelper.exe", "applicationframehost.exe", "shellexperiencehost.exe",
        "startmenuexperiencehost.exe", "searchhost.exe", "lockapp.exe", "textinputhost.exe", "gamebar.exe", "lossless scaling.exe"]
        .contains(&file.as_str())
}

/// The window in front, when it's a game's or an emulator's (not Core's, not the desktop's, not an app's in the library).
#[cfg(windows)]
pub(crate) fn front(app: &AppHandle) -> Option<Front> {
    use tauri::Manager;
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    let window = unsafe { GetForegroundWindow() };
    if window.is_null() { return None; }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(window, &mut pid) };
    if pid == 0 || pid == std::process::id() || crate::eternal::resume::parked_pid(pid) { return None; }
    let exe = crate::launcher::exe_of(pid)?;
    let file = crate::launcher::file_name(&exe).to_string();
    if never_a_game(&file) { return None; }
    let game_id = crate::launcher::window_game_id(pid);
    let game = game_id.as_deref().and_then(|id| app.try_state::<crate::store::AppState>().and_then(|state| crate::find_game(&state, id)));
    if game.as_ref().is_some_and(|game| game.is_app()) { return None; }
    // A game Core launched for a console counts as emulated even when Core doesn't know the emulator by name.
    let emulator = emulators::emulator_of(&file)
        .or_else(|| game.as_ref().and_then(|game| game.emulation_platform.as_ref()).map(|_| &emulators::UNKNOWN));
    let title = game.as_ref().map(|game| game.name.clone())
        .unwrap_or_else(|| file.trim_end_matches(".exe").trim_end_matches(".EXE").to_string());
    Some(Front { pid, exe, window: window as isize, game_id, title, emulator })
}
#[cfg(not(windows))]
pub(crate) fn front(_app: &AppHandle) -> Option<Front> { None }

/// The window in front, with the page's word on whether it's an emulated game (the controls worker's frontGame, which
/// also decides which stick it lets through): the two always agree on the stick. Its "PC game" leaves out an emulator
/// Core knows by name; its "emulated" makes an unknown program an emulator whose keys aren't set.
fn front_hinted(app: &AppHandle, emulated: Option<bool>) -> Option<Front> {
    let mut front = front(app)?;
    match emulated {
        Some(false) if front.emulator.is_some() => {
            static SAID: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
            if SAID.swap(front.pid, Ordering::Relaxed) != front.pid {
                crate::log::info(&format!("[core:ingame] {} is an emulator here, but the page has it as a PC game: the left stick's", front.title));
            }
            front.emulator = None;
        }
        Some(true) if front.emulator.is_none() => front.emulator = Some(&emulators::UNKNOWN),
        _ => {}
    }
    Some(front)
}

// ---- Anti-cheat ----------------------------------------------------------------------------------------------------

/// Answers per process, so a dial refresh never asks again.
static ANTI_CHEAT: LazyLock<Mutex<HashMap<u32, Option<String>>>> = LazyLock::new(Default::default);

/// The anti-cheat this game runs, if any. Core 3.5.0: the shared anti-cheat check (eternal/anticheat.rs), which holds
/// what this function knew before (Quick Resume's online list, Forge's list, anti-cheat files in the game's folder) and
/// more. Its no dims what sends keys, as a found anti-cheat did; emulators are always clear.
fn anti_cheat(app: &AppHandle, front: &Front) -> Option<String> {
    if front.emulator.is_some() { return None; }
    if let Some(known) = ANTI_CHEAT.lock().unwrap_or_else(|e| e.into_inner()).get(&front.pid) { return known.clone(); }
    let game = front.game_id.as_deref().and_then(|id| {
        use tauri::Manager;
        app.try_state::<crate::store::AppState>().and_then(|state| crate::find_game(&state, id))
    });
    let answer = match game.as_ref().filter(|game| game.install_dir.as_deref().is_some_and(|dir| std::path::Path::new(dir).is_dir())) {
        Some(game) => crate::eternal::anticheat::check_game(game),
        None => crate::eternal::anticheat::check_exe(Some(app), &front.exe),
    };
    // The program in front counts for the online list too, as it did before 3.5.0.
    let file = front.exe.rsplit(['\\', '/']).next().unwrap_or(&front.exe).to_ascii_lowercase();
    let online = crate::eternal::resume::listed(game.as_ref().and_then(|game| game.steam_app_id), &[file]).map(|name| format!("{name} is played online"));
    let found = answer.no().then(|| answer.product.unwrap_or_else(|| "anti-cheat".into())).or(online);
    let mut cache = ANTI_CHEAT.lock().unwrap_or_else(|e| e.into_inner());
    if cache.len() > 64 { cache.clear(); }
    cache.insert(front.pid, found.clone());
    found
}

// ---- The context the dial draws ------------------------------------------------------------------------------------

#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ActionState {
    pub id: &'static str,
    pub available: bool,
    /// Why not: no-game, wrong-stick, anti-cheat, admin, no-states, no-rewind, not-set, cannot, not-installed, clip-off.
    pub reason: Option<&'static str>,
    /// For the log and the dial's detail: the key or command it will use.
    pub how: Option<String>,
}

#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    /// "emulator" | "pc" | "none"
    pub kind: &'static str,
    /// The game's name (or the program's, for a game Core didn't launch).
    pub title: Option<String>,
    pub emulator: Option<String>,
    /// What the emulator plays ("PlayStation 2"), for "PlayStation 2 can't".
    pub console: Option<String>,
    pub anti_cheat: Option<String>,
    pub admin: bool,
    /// The four emulator actions, then the four PC ones.
    pub actions: Vec<ActionState>,
    pub fast_forward: bool,
    /// Fast-forward is on in an emulator that still runs (the small sign stays while it's on).
    pub fast_forward_any: bool,
    pub game_muted: bool,
    pub lossless_installed: bool,
    pub lossless_scaling: bool,
    pub clip: clip::ClipState,
}

/// RetroArch's port answer, kept a few seconds (each ask waits up to 250 ms).
static RETRO_PORT: LazyLock<Mutex<Option<(Instant, bool)>>> = LazyLock::new(Default::default);
fn retro_port() -> bool {
    let mut slot = RETRO_PORT.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((at, answer)) = *slot { if at.elapsed() < Duration::from_secs(5) { return answer; } }
    let answer = keys::retroarch_listening();
    *slot = Some((Instant::now(), answer));
    answer
}

/// Whether Core's emulator shortcut scheme is on and written into this emulator (it moves saving to F2 there).
fn scheme_written(app: &AppHandle, front: &Front) -> bool {
    crate::emulators::core_hotkeys::scheme_save_key(app, front.pid).is_some()
}

/// What decides an emulator's keys, read once per look: Core's scheme written into it, RetroArch's port answering.
fn emu_inputs(app: &AppHandle, front: &Front, emulator: &Emulator) -> (bool, bool) {
    (emulator.scheme && scheme_written(app, front), emulator.program == "retroarch" && retro_port())
}

pub(crate) fn context(app: &AppHandle, emulated: Option<bool>) -> Context {
    let front = front_hinted(app, emulated);
    let clip = clip::state();
    let lossless = crate::eternal::lossless::state();
    let mut context = Context { kind: "none", clip, lossless_installed: lossless.installed, lossless_scaling: lossless.scaling,
        fast_forward_any: fast_forward_any(), ..Default::default() };
    let Some(front) = front else {
        context.actions = ALL.iter().map(|id| ActionState { id, available: false, reason: Some("no-game"), how: None }).collect();
        return context;
    };
    context.title = Some(front.title.clone());
    dial::warm(app); // Core 3.4.0 (tour 2): the dial's window is ready before Home + stick first needs it
    context.admin = keys::elevated_above_core(front.pid).unwrap_or(false);
    context.game_muted = mute::is_muted(front.pid);
    if let Some(emulator) = front.emulator {
        context.kind = "emulator";
        context.emulator = Some(emulator.name.into());
        context.console = Some(emulator.console.into());
        context.fast_forward = fast_forward_on(front.pid);
        let (written, port) = emu_inputs(app, &front, emulator);
        for id in ALL {
            context.actions.push(match EmuAction::from_id(id) {
                Some(action) => {
                    let way = emulators::way(emulator, action, written, port);
                    let reason = if context.admin { Some("admin") } else { emulators::unavailable(way, emulator, action) };
                    ActionState { id, available: reason.is_none(), reason, how: Some(emulators::describe(way)) }
                }
                None => ActionState { id, available: false, reason: Some("wrong-stick"), how: None },
            });
        }
    } else {
        context.kind = "pc";
        context.anti_cheat = anti_cheat(app, &front);
        for id in ALL {
            let reason = pc_reason(id, context.anti_cheat.is_some(), context.lossless_installed, context.admin, context.clip.on);
            context.actions.push(ActionState { id, available: reason.is_none(), reason, how: None });
        }
    }
    context
}

/// Why a shortcut can't run in a PC game (None: it can). Signed off 22 Dec: no key is ever sent to a game with anti-cheat,
/// so only Lossless Scaling (which works by its key) is dimmed there; the clip, the game's sound and the FPS counter send
/// no key and still work. An administrator's game drops Core's keys the same way.
fn pc_reason(id: &str, anti_cheat: bool, lossless_installed: bool, admin: bool, clip_on: bool) -> Option<&'static str> {
    match id {
        id if id.starts_with("emu.") => Some("wrong-stick"),
        "pc.lossless" if anti_cheat => Some("anti-cheat"),
        "pc.lossless" if !lossless_installed => Some("not-installed"),
        "pc.lossless" if admin => Some("admin"),
        "pc.clip30" if !clip_on => Some("clip-off"),
        _ => None,
    }
}

pub const ALL: &[&str] = &["emu.save", "emu.load", "emu.ffToggle", "emu.rewind", "pc.clip30", "pc.gameMute", "pc.lossless", "pc.fps"];

// ---- Running an action ---------------------------------------------------------------------------------------------

#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub id: String,
    /// done | unavailable | failed | ignored (a phase this action doesn't use) | page (the page does it: the FPS counter)
    pub state: &'static str,
    pub reason: Option<&'static str>,
    /// For a toggle: on after the action.
    pub on: Option<bool>,
    pub title: Option<String>,
    pub emulator: Option<String>,
    pub console: Option<String>,
    pub how: Option<String>,
    /// For a save or load: the slot Core uses ("8", "1", "newest"), or None for the emulator's selected slot.
    pub slot: Option<&'static str>,
    pub message: Option<String>,
}

fn log(outcome: &Outcome, phase: &str) {
    // The page logs the FPS counter itself, once it has switched it (ingame_log).
    if outcome.state == "ignored" || outcome.state == "page" { return; }
    let game = match (&outcome.title, &outcome.emulator) {
        (Some(title), Some(emulator)) if !title.eq_ignore_ascii_case(emulator) => format!("{title} ({emulator})"),
        (Some(title), _) => title.clone(),
        (None, Some(emulator)) => emulator.clone(),
        (None, None) => "nothing in front".into(),
    };
    let result = match outcome.state {
        "done" => match outcome.on { Some(true) => "done, now on".to_string(), Some(false) => "done, now off".into(), None => "done".into() },
        "unavailable" => format!("not available ({})", outcome.reason.unwrap_or("?")),
        other => format!("{other}{}", outcome.message.as_deref().map(|m| format!(" ({m})")).unwrap_or_default()),
    };
    crate::log::info(&format!("[core:ingame] {} {phase} in {game} via {}: {result}", outcome.id, outcome.how.as_deref().unwrap_or("-")));
}

/// The last run of each action, so a press and the hold after it (load) never run twice.
static LAST: LazyLock<Mutex<HashMap<String, Instant>>> = LazyLock::new(Default::default);
fn debounced(id: &str, window: Duration) -> bool {
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    let now = Instant::now();
    if last.get(id).is_some_and(|at| now.duration_since(*at) < window) { return true; }
    last.insert(id.to_owned(), now);
    false
}

pub(crate) fn run(app: &AppHandle, id: &str, phase: &str, emulated: Option<bool>) -> Outcome {
    let outcome = run_inner(app, id, phase, emulated);
    log(&outcome, phase);
    // In true exclusive full screen Windows hides every overlay, the dial too: the controller buzzes to confirm it
    // (the plan's stick overlay notes). A DualSense taps its coils; other pads have no tap Core can send yet.
    if outcome.state == "done" && phase != "release" && exclusive_full_screen() {
        #[cfg(windows)]
        { let tapped = crate::pad_haptics::tap(13); crate::log::info(&format!("[core:ingame] exclusive full screen: confirm tap sent={tapped}")); }
    }
    outcome
}

/// Windows says a Direct3D game holds the screen in exclusive full screen (overlays don't show there).
#[cfg(windows)]
fn exclusive_full_screen() -> bool {
    let mut state = 0;
    unsafe { windows_sys::Win32::UI::Shell::SHQueryUserNotificationState(&mut state) };
    state == 3 // QUNS_RUNNING_D3D_FULL_SCREEN
}
#[cfg(not(windows))]
fn exclusive_full_screen() -> bool { false }

/// Whether an action does anything on this phase (see run_inner).
fn phase_used(id: &str, phase: &str) -> bool {
    match id {
        "emu.rewind" => matches!(phase, "press" | "release"),
        "emu.load" => phase == "hold",
        _ => phase == "press",
    }
}

fn run_inner(app: &AppHandle, id: &str, phase: &str, emulated: Option<bool>) -> Outcome {
    let mut outcome = Outcome { id: id.to_owned(), state: "ignored", ..Default::default() };
    if !ALL.contains(&id) { outcome.state = "failed"; outcome.message = Some("unknown action".into()); return outcome; }
    // Which phases each action uses (home_keys.rs StickReader): rewind runs while held (press starts, release stops);
    // load runs only on its hold, once the 0.6 s ring has filled (its press starts the ring and its release cancels it,
    // both on the page, so a slip never costs progress); the rest run on press.
    if !phase_used(id, phase) { return outcome; }
    // 3.4.0 (code check 21, N0129): a release counts even when it comes before its press has started the rewind (the press
    // looks up the window and the emulator's port first); the press then lets go at once.
    if id == "emu.rewind" && phase == "release" { REWIND_RELEASES.fetch_add(1, Ordering::AcqRel); return stop_held(id, outcome); }
    if id == "emu.rewind" { REWIND_PRESS_SAW.store(REWIND_RELEASES.load(Ordering::Acquire), Ordering::Release); }
    let window = if id == "emu.load" { Duration::from_millis(1200) } else { Duration::from_millis(250) };
    if debounced(id, window) { outcome.message = Some("again too soon".into()); return outcome; }

    let Some(front) = front_hinted(app, emulated) else {
        outcome.state = "unavailable";
        outcome.reason = Some("no-game");
        return outcome;
    };
    outcome.title = Some(front.title.clone());
    // The FPS counter is the page's own switch (perf/state.ts); it works in anti-cheat games too, since no key is sent.
    if id == "pc.fps" {
        if front.emulator.is_some() { outcome.state = "unavailable"; outcome.reason = Some("wrong-stick"); }
        else { outcome.state = "page"; outcome.how = Some("Core's FPS counter".into()); }
        return outcome;
    }
    let admin = keys::elevated_above_core(front.pid).unwrap_or(false);
    if let Some(action) = EmuAction::from_id(id) {
        let Some(emulator) = front.emulator else { outcome.state = "unavailable"; outcome.reason = Some("wrong-stick"); return outcome; };
        outcome.emulator = Some(emulator.name.into());
        outcome.console = Some(emulator.console.into());
        let (written, port) = emu_inputs(app, &front, emulator);
        let way = emulators::way(emulator, action, written, port);
        outcome.how = Some(emulators::describe(way));
        outcome.slot = emulators::slot(way);
        if admin { outcome.state = "unavailable"; outcome.reason = Some("admin"); return outcome; }
        if let Some(reason) = emulators::unavailable(way, emulator, action) { outcome.state = "unavailable"; outcome.reason = Some(reason); return outcome; }
        return run_emulator(&front, action, way, outcome);
    }
    if front.emulator.is_some() { outcome.state = "unavailable"; outcome.reason = Some("wrong-stick"); return outcome; }
    match id {
        "pc.clip30" => {
            outcome.how = Some("rolling recording".into());
            match clip::save(app, front.pid) {
                Ok(saved) => { outcome.state = "done"; outcome.message = Some(saved); }
                Err(clip::Refused::Off) => { outcome.state = "unavailable"; outcome.reason = Some("clip-off"); }
                Err(clip::Refused::Failed(message)) => { outcome.state = "failed"; outcome.message = Some(message); }
            }
        }
        "pc.gameMute" => {
            outcome.how = Some("the mixer's per-program mute".into());
            match mute::toggle(&front) {
                Ok(on) => { outcome.state = "done"; outcome.on = Some(on); }
                Err(message) => { outcome.state = "failed"; outcome.message = Some(message); }
            }
        }
        "pc.lossless" => {
            let lossless = crate::eternal::lossless::state();
            outcome.how = Some(format!("Lossless Scaling's key ({})", lossless.hotkey));
            if let Some(product) = anti_cheat(app, &front) {
                outcome.state = "unavailable"; outcome.reason = Some("anti-cheat"); outcome.message = Some(product);
            } else if !lossless.installed {
                outcome.state = "unavailable"; outcome.reason = Some("not-installed");
            } else if admin {
                outcome.state = "unavailable"; outcome.reason = Some("admin");
            } else {
                match crate::eternal::lossless::toggle(app, front.game_id.clone(), 0, 2, false) {
                    Ok(on) => { outcome.state = "done"; outcome.on = Some(on); }
                    Err(message) => { outcome.state = "failed"; outcome.message = Some(message); }
                }
            }
        }
        _ => {}
    }
    outcome
}

// ---- Emulator keys, held and toggled -------------------------------------------------------------------------------

/// A key or command kept going while the stick is held (rewind), or a held fast-forward (PPSSPP), with its stop switch.
struct Held { id: &'static str, pid: u32, stop: Arc<AtomicBool> }
static HELD: LazyLock<Mutex<Vec<Held>>> = LazyLock::new(Default::default);
/// 3.4.0 (code check 21): rewind releases so far, and the count the latest press saw when it began.
static REWIND_RELEASES: AtomicU64 = AtomicU64::new(0);
static REWIND_PRESS_SAW: AtomicU64 = AtomicU64::new(0);
/// Emulators (by process) Core turned fast-forward on in, as Core counts its own presses.
static FAST: LazyLock<Mutex<Vec<u32>>> = LazyLock::new(Default::default);

fn fast_forward_on(pid: u32) -> bool { FAST.lock().unwrap_or_else(|e| e.into_inner()).contains(&pid) }
/// Any emulator still running with Core's fast-forward on; ones that closed are forgotten.
fn fast_forward_any() -> bool {
    let mut fast = FAST.lock().unwrap_or_else(|e| e.into_inner());
    fast.retain(|pid| crate::launch_curtain::live_process_creation(*pid).is_some());
    !fast.is_empty()
}

/// Starts a held key or a repeat on its own thread. It stops on `stop`, or by itself once the emulator isn't in front any
/// more (so a key is never left down in another window), or after `limit`.
fn start_held(id: &'static str, pid: u32, way: Way, limit: Duration) -> bool {
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    if let Way::Hold { vk } = way { if !keys::key(vk, true) { return false; } }
    HELD.lock().unwrap_or_else(|e| e.into_inner()).push(Held { id, pid, stop });
    if id == "emu.rewind" && REWIND_RELEASES.load(Ordering::Acquire) != REWIND_PRESS_SAW.load(Ordering::Acquire) {
        flag.store(true, Ordering::Release);
        crate::log::info("[core:ingame] emu.rewind: let go before it started; stopped at once");
    }
    std::thread::spawn(move || {
        let started = Instant::now();
        let mut next = Instant::now();
        loop {
            let in_front = crate::eternal::procs::foreground_pid() == Some(pid);
            if flag.load(Ordering::Acquire) || !in_front || started.elapsed() > limit {
                if !in_front && !flag.load(Ordering::Acquire) {
                    crate::log::info(&format!("[core:ingame] {id}: let go by itself, the emulator isn't in front any more"));
                }
                break;
            }
            match way {
                Way::Repeat { vk, every_ms } if Instant::now() >= next => { keys::tap(vk, 0); next = Instant::now() + Duration::from_millis(every_ms); }
                Way::Retro { command, .. } => { keys::retroarch(command); }
                _ => {}
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        if let Way::Hold { vk } = way { keys::key(vk, false); }
        HELD.lock().unwrap_or_else(|e| e.into_inner()).retain(|held| !Arc::ptr_eq(&held.stop, &flag));
        if id == "emu.ffToggle" { FAST.lock().unwrap_or_else(|e| e.into_inner()).retain(|p| *p != pid); }
    });
    true
}

fn stop_held(id: &str, mut outcome: Outcome) -> Outcome {
    let held = HELD.lock().unwrap_or_else(|e| e.into_inner());
    let mut stopped = false;
    for entry in held.iter().filter(|held| held.id == id) { entry.stop.store(true, Ordering::Release); stopped = true; }
    if stopped { outcome.state = "done"; outcome.on = Some(false); outcome.how = Some("let go".into()); }
    outcome
}

fn run_emulator(front: &Front, action: EmuAction, way: Way, mut outcome: Outcome) -> Outcome {
    // The emulator must already be in front: Core never brings it forward.
    if crate::eternal::procs::foreground_pid() != Some(front.pid) {
        outcome.state = "failed"; outcome.message = Some("the emulator isn't in front".into());
        return outcome;
    }
    let sent = match (action, way) {
        (EmuAction::Rewind, Way::Hold { .. } | Way::Repeat { .. } | Way::Retro { repeat: true, .. }) => {
            // A rewind already running (a second press without a release) is stopped first.
            let _ = stop_held("emu.rewind", Outcome::default());
            outcome.on = Some(true);
            start_held("emu.rewind", front.pid, way, Duration::from_secs(60))
        }
        (EmuAction::FastForward, _) => {
            let was = fast_forward_on(front.pid);
            let sent = match way {
                // PPSSPP: its key held down from on until off.
                Way::Hold { .. } if was => { let _ = stop_held("emu.ffToggle", Outcome::default()); true }
                Way::Hold { .. } => start_held("emu.ffToggle", front.pid, way, Duration::from_secs(4 * 3600)),
                Way::Tap { vk, mods } => keys::tap(vk, mods),
                Way::Retro { command, .. } => keys::retroarch(command),
                _ => false,
            };
            if sent {
                let mut fast = FAST.lock().unwrap_or_else(|e| e.into_inner());
                if was { fast.retain(|pid| *pid != front.pid); } else { fast.push(front.pid); }
                outcome.on = Some(!was);
            }
            sent
        }
        (_, Way::Tap { vk, mods }) => keys::tap(vk, mods),
        (_, Way::Seq(keys)) => keys::sequence(keys),
        (_, Way::Retro { command, .. }) => keys::retroarch(command),
        _ => false,
    };
    if sent { outcome.state = "done"; } else { outcome.state = "failed"; outcome.message = Some("Windows didn't take the key".into()); }
    outcome
}

// ---- The game's own sound ------------------------------------------------------------------------------------------

mod mute {
    use super::Front;
    use std::sync::{LazyLock, Mutex};

    /// What Core muted: the game's program (to unmute it again) and its sessions' processes.
    struct Muted { exe: String, folder: Option<String>, pids: Vec<u32> }
    static MUTED: LazyLock<Mutex<Option<Muted>>> = LazyLock::new(Default::default);

    pub fn is_muted(pid: u32) -> bool {
        MUTED.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|muted| muted.pids.contains(&pid))
    }

    /// The game's sound sessions: its own process, and any other program in its folder that plays (a game's sound can come
    /// from a child process). Never Core's, never another app's, so music and party chat keep playing.
    fn game_sessions(pid: u32, exe: &str) -> Vec<u32> {
        let folder = own_folder(exe);
        crate::eternal::mixer::app_sessions().into_iter().filter(|session| !session.core && (session.pid == pid
            || folder.as_ref().is_some_and(|folder| session.path.as_ref()
                .is_some_and(|path| path.to_string_lossy().to_lowercase().replace('/', "\\").starts_with(folder.as_str())))))
            .map(|session| session.pid).collect()
    }

    /// The game's own folder, for its child processes' sound: never a drive's root or a folder many programs share.
    pub(super) fn own_folder(exe: &str) -> Option<String> {
        let path = exe.to_lowercase().replace('/', "\\");
        let (folder, _) = path.trim_end_matches('\\').rsplit_once('\\')?;
        let depth = folder.split('\\').filter(|part| !part.is_empty()).count();
        let last = folder.rsplit('\\').next().unwrap_or("");
        let shared = ["program files", "program files (x86)", "windows", "system32", "desktop", "downloads", "games", "common"];
        (depth >= 2 && !shared.contains(&last)).then(|| format!("{folder}\\"))
    }

    /// Mutes the game in front, or unmutes it if Core muted it. Answers whether it's muted now.
    pub fn toggle(front: &Front) -> Result<bool, String> {
        let mut slot = MUTED.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(muted) = slot.take() {
            if muted.pids.contains(&front.pid) || muted.exe.eq_ignore_ascii_case(&front.exe) {
                for pid in game_sessions(front.pid, &front.exe).into_iter().chain(muted.pids.iter().copied()) {
                    crate::eternal::mixer::set_pid_mute(pid, false);
                }
                return Ok(false);
            }
            // Another game was muted: its sound comes back first.
            unmute_left_over(&muted);
        }
        let pids = game_sessions(front.pid, &front.exe);
        if pids.is_empty() { return Err("the game isn't making any sound Windows can see".into()); }
        for pid in &pids { crate::eternal::mixer::set_pid_mute(*pid, true); }
        let folder = own_folder(&front.exe);
        *slot = Some(Muted { exe: front.exe.clone(), folder, pids });
        drop(slot);
        watch();
        Ok(true)
    }

    /// Windows keeps a program's mute for its next run, so a game Core muted is unmuted once it closes: any session left
    /// from its program or folder is unmuted, and the record goes.
    fn unmute_left_over(muted: &Muted) {
        for session in crate::eternal::mixer::app_sessions() {
            let path = session.path.as_ref().map(|path| path.to_string_lossy().to_lowercase());
            let ours = muted.pids.contains(&session.pid) || path.as_ref().is_some_and(|path| path == &muted.exe.to_lowercase()
                || muted.folder.as_ref().is_some_and(|folder| path.replace('/', "\\").starts_with(folder.as_str())));
            if ours && !session.core { crate::eternal::mixer::set_pid_mute(session.pid, false); }
        }
    }

    fn watch() {
        static WATCHING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if WATCHING.swap(true, std::sync::atomic::Ordering::AcqRel) { return; }
        std::thread::spawn(|| {
            loop {
                std::thread::sleep(std::time::Duration::from_secs(2));
                let mut slot = MUTED.lock().unwrap_or_else(|e| e.into_inner());
                let Some(muted) = slot.as_ref() else { break };
                let alive = muted.pids.iter().any(|pid| crate::launch_curtain::live_process_creation(*pid).is_some());
                if !alive {
                    unmute_left_over(muted);
                    crate::log::info("[core:ingame] pc.gameMute: the muted game closed, its sound is back on for next time");
                    *slot = None;
                    break;
                }
            }
            WATCHING.store(false, std::sync::atomic::Ordering::Release);
        });
    }
}

// ---- Commands (the eternal plugin's invoke list, mod.rs) -------------------------------------------------------------

#[tauri::command]
pub async fn ingame_context(app: AppHandle, emulated: Option<bool>) -> Context {
    tauri::async_runtime::spawn_blocking(move || context(&app, emulated)).await.unwrap_or_default()
}

#[tauri::command]
pub async fn ingame_action(app: AppHandle, id: String, phase: String, emulated: Option<bool>) -> Outcome {
    let fallback = Outcome { id: id.clone(), state: "failed", message: Some("Core couldn't run it".into()), ..Default::default() };
    tauri::async_runtime::spawn_blocking(move || run(&app, &id, &phase, emulated)).await.unwrap_or(fallback)
}

/// The page logs what it ran itself (the FPS counter) in the same line shape.
#[tauri::command]
pub fn ingame_log(line: String) {
    let line: String = line.chars().filter(|ch| !ch.is_control()).take(300).collect();
    crate::log::info(&format!("[core:ingame] {line}"));
}

/// 3.4.0 (his 3.3.0 tour 2: Home + a stick froze Core in a game): async. The plain command ran on the main thread and its
/// first call built the dial's window there, inside the page's call, which waits on the main thread itself.
#[tauri::command]
pub async fn ingame_dial(app: AppHandle, state: serde_json::Value, visible: bool) {
    let _ = tauri::async_runtime::spawn_blocking(move || dial::set(&app, state, visible)).await;
}

#[tauri::command]
pub fn ingame_dial_state() -> Option<serde_json::Value> { dial::last() }

/// 3.4.0 (code check 45, N0127): async; turning it off closes the recorder and its file, which is slow work.
#[tauri::command]
pub async fn ingame_clip_set(app: AppHandle, on: bool) {
    let _ = tauri::async_runtime::spawn_blocking(move || clip::set_enabled(&app, on)).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_and_steam_are_never_the_game() {
        assert!(never_a_game("explorer.exe"));
        assert!(never_a_game("SteamWebHelper.exe"));
        assert!(!never_a_game("eldenring.exe"));
    }

    #[test]
    fn a_load_press_and_its_hold_run_once() {
        assert!(!debounced("test.load", Duration::from_millis(1200)));
        assert!(debounced("test.load", Duration::from_millis(1200)));
    }

    #[test]
    fn a_game_s_own_folder_is_never_a_shared_one() {
        assert_eq!(mute::own_folder(r"C:\Games\Elden Ring\Game\eldenring.exe").as_deref(), Some(r"c:\games\elden ring\game\"));
        assert_eq!(mute::own_folder(r"D:\SteamLibrary\steamapps\common\Hades\x64\Hades.exe").as_deref(), Some(r"d:\steamlibrary\steamapps\common\hades\x64\"));
        assert_eq!(mute::own_folder(r"C:\game.exe"), None);
        assert_eq!(mute::own_folder(r"C:\Games\game.exe"), None);
        assert_eq!(mute::own_folder(r"C:\Users\Vonn\Desktop\game.exe"), None);
        assert_eq!(mute::own_folder(r"D:\SteamLibrary\steamapps\common\game.exe"), None);
    }

    #[test]
    fn load_waits_for_its_hold_and_rewind_for_its_release() {
        let used = phase_used;
        assert!(!used("emu.load", "press") && used("emu.load", "hold") && !used("emu.load", "release"));
        assert!(used("emu.rewind", "press") && used("emu.rewind", "release"));
        assert!(used("emu.save", "press") && !used("emu.save", "hold"));
    }

    #[test]
    fn anti_cheat_dims_only_lossless_scaling() {
        assert_eq!(pc_reason("pc.lossless", true, true, false, true), Some("anti-cheat"));
        for id in ["pc.clip30", "pc.gameMute", "pc.fps"] {
            assert_eq!(pc_reason(id, true, true, false, true), None, "{id} sends no key, so it works with anti-cheat");
        }
        assert_eq!(pc_reason("pc.lossless", false, false, false, true), Some("not-installed"));
        assert_eq!(pc_reason("pc.lossless", false, true, true, true), Some("admin"));
        assert_eq!(pc_reason("pc.lossless", false, true, false, true), None);
        assert_eq!(pc_reason("pc.clip30", false, true, false, false), Some("clip-off"));
        assert_eq!(pc_reason("emu.save", false, true, false, true), Some("wrong-stick"));
    }

    #[test]
    fn every_contract_id_is_known() {
        for id in ["emu.save", "emu.load", "emu.ffToggle", "emu.rewind", "pc.clip30", "pc.gameMute", "pc.lossless", "pc.fps"] {
            assert!(ALL.contains(&id));
        }
    }
}
