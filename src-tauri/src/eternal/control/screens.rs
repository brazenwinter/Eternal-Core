//! Core 3.3.0 (tour32/causes/F-screencontrols.md, his rule 25 Dec: "The controls should be locked to each screen ... a double
//! press of the home button to move the controller over to the other screen"; "Lock in both"). Each controller is on one
//! screen: the TV (every controller starts there) or the monitor under it. A controller on the monitor no longer plays the
//! game on the TV:
//! - in Core Control's own mode its virtual pad rests (it stays plugged in, so the game sees no disconnect);
//! - with Steam Input or "Game sees your controller" (the game reads the real pad), the real pad is hidden with HidHide while
//!   it's on the monitor, so the game sees it unplugged, and shown again when it comes back. Through hidhide.rs's own path:
//!   written down first, put back at Core's next start, by the watchdog if Core dies, and at uninstall: never stuck hidden.
//! The DS, 3DS and Wii U two-screen games count as one screen, the TV. The guitar and Wii Remotes stay on the TV.
//!
//! guide.rs's controller loop calls `home_frame` every time round: with the monitor on, the first Home tap waits up to 0.3 s
//! for a second press (home_keys.rs `DoubleHome`), a soft glow shows on that controller's screen as Home goes down, and a
//! double press moves the controller. Without the monitor it passes every Home event through untouched.
//!
//! Log prefix `[core:screens]`.

use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::Mutex;
use std::time::Instant;
use tauri::{AppHandle, Emitter};

use super::engine::Extra;
use crate::eternal::home_keys::{DoubleHome, HomeEvent};

/// A controller whose Home went down, as guide.rs's loop sees it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct HomePad {
    /// SDL's id for the pad (Core Control's players carry the same id).
    pub sdl_id: u32,
    /// eternal/pads.rs's kind ("dualsense", "guitar", ...).
    pub kind: &'static str,
    pub vendor: u16,
    pub product: u16,
    /// SDL's device path, when it has one (names the one pad among two of the same model).
    pub path: Option<String>,
    /// How many connected controllers are this model, this one included.
    pub same_model: usize,
    /// Its place among the connected controllers (1 for the first), for "Controller N" when no Core Control game runs.
    pub number: usize,
}

/// One controller on the monitor: the HidHide entries hidden for it (empty when its game is Core Control's, or none), and its
/// USB ids (a Core Control game that starts meanwhile hides every pad of its players' models by these).
#[derive(Clone, Debug, Default)]
struct OnMonitor { hidden: Vec<String>, number: usize, ids: (u16, u16), path: Option<String>, same_model: usize, refused: bool }

/// Core 3.3.0 (join review): a controller leaves the monitor (back to the TV, unplugged, or the monitor went). Its entries
/// are shown again, unless a Core Control game started since and hides that model for its own virtual pads through the same
/// HidHide record: showing them would let the game hear the real pad beside its virtual one. They then stay hidden until
/// that game ends (its restore shows everything; `after_restore` hides again only pads still on the monitor).
fn show_again(entry: &OnMonitor) {
    if entry.hidden.is_empty() { return; }
    if super::session_hides(entry.ids.0, entry.ids.1) {
        crate::log::info(&format!("[core:screens] controller {} stays hidden until the Core Control game ends (its virtual pad plays)", entry.number));
        return;
    }
    super::hidhide::show_pad(&entry.hidden);
}

static ON_MONITOR: Mutex<BTreeMap<u32, OnMonitor>> = Mutex::new(BTreeMap::new());
/// Core 3.3.0 (review): one change of screen at a time. Hiding takes HidHide up to a second, and in that time the monitor can
/// go, the game can end or Home can be pressed twice again: whichever comes second waits, so a controller is never hidden
/// after it already came back. Never taken in the controller loop.
static MOVING: Mutex<()> = Mutex::new(());
/// The controller that pressed Home last (the page's own "move" and the double press both move this one).
static LAST_HOME: Mutex<Option<HomePad>> = Mutex::new(None);

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> { mutex.lock().unwrap_or_else(|error| error.into_inner()) }

/// Pure: whether a kind of controller can leave the TV (the guitar skips HidHide by design; Dolphin talks to the bar itself).
pub fn can_move(kind: &str) -> bool { !matches!(kind, "guitar" | "wiimote") }

/// Read by Core Control's loop for each player: its real pad is on the monitor.
pub fn on_monitor(sdl_id: u32) -> bool {
    let set = lock(&ON_MONITOR);
    !set.is_empty() && set.contains_key(&sdl_id)
}

/// Core 3.5.0 (tour 3): any controller on the monitor now (the dock shows for it, beside a game too: dock.rs).
pub fn any_on_monitor() -> bool { !lock(&ON_MONITOR).is_empty() }

/// A controller on the monitor sends the game nothing: no keys, no pointer (Core's own actions still run).
pub fn rest(extra: &mut Extra) {
    extra.keys.clear();
    extra.mouse_buttons = 0;
    extra.mouse = (0.0, 0.0);
    extra.wheel = 0;
}

/// How a game hears a controller on the monitor.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hearing {
    /// Core Control's game: its virtual pad rests, still plugged in.
    Rests,
    /// Hidden with HidHide: a game reading the real pad sees it unplugged until it's back.
    Unplugged,
    /// Couldn't be hidden (HidHide missing, set up by another program, not listed apart from its twin, or "Show my
    /// controllers to every program" is on): a game reading the real pad may still hear it.
    MayHear,
}

/// Pure: how a controller moved to the monitor is kept from the game. `session`: a Core Control game runs and this pad is
/// one of its players; `shows_all`: he chose to show his controllers to every program; `hidden`: what HidHide hid for it.
pub fn hearing(session: bool, shows_all: bool, hidden: Option<&[String]>) -> Hearing {
    if session { return Hearing::Rests; }
    if shows_all { return Hearing::MayHear; }
    match hidden { Some(paths) if !paths.is_empty() => Hearing::Unplugged, _ => Hearing::MayHear }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Moved {
    pub player: usize,
    pub screen: &'static str,
    pub stays: bool,
    /// The game sees it unplugged while it's on the monitor (Steam Input or "Game sees your controller").
    pub unplugged: bool,
    /// The game may still hear it (it couldn't be hidden).
    pub may_hear: bool,
    /// Core 3.5.0 (tour 3, board T34Dock "If the monitor can't take it, Core says why"): why it stays on the TV: "kind" (a
    /// guitar or a Wii Remote), "off" (the monitor is asleep and didn't wake), "dockOff", "twoScreens" (dock.rs `refusal`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub why: Option<&'static str>,
}

/// Pure (3.5.0): the move that keeps a controller on the TV, and why.
fn stays(number: usize, why: &'static str) -> Moved { Moved { player: number, screen: "tv", stays: true, unplugged: false, may_hear: false, why: Some(why) } }

fn told(app: &AppHandle, moved: &Moved) { let _ = app.emit_to("main", "core-controller-screen", moved); }

/// Moves this controller to the other screen. None: no monitor (today's double Home applies).
pub fn move_pad(app: &AppHandle, pad: &HomePad) -> Option<Moved> {
    let _one = lock(&MOVING);
    if !crate::eternal::two_screens::present() { crate::eternal::two_screens::layout(app).lower.as_ref()?; }
    let player = super::player_of(pad.sdl_id);
    let number = player.map_or(pad.number.max(1), |index| index + 1);
    if !can_move(pad.kind) {
        crate::log::info(&format!("[core:screens] controller {number} ({}) stays on the TV", pad.kind));
        let moved = stays(number, "kind");
        told(app, &moved);
        return Some(moved);
    }
    let back = lock(&ON_MONITOR).remove(&pad.sdl_id);
    if let Some(entry) = back {
        show_again(&entry);
        crate::log::info(&format!("[core:screens] controller {number} moved to the TV{}", if entry.hidden.is_empty() { "" } else { " (shown to games again)" }));
        let moved = Moved { player: number, screen: "tv", stays: false, unplugged: false, may_hear: false, why: None };
        told(app, &moved);
        return Some(moved);
    }
    // Core 3.5.0 (tour 3, T34Dock): a monitor that can't answer it never takes it. The controller stays on the TV and Core
    // says why (the dock switched off, a game's lower screen there, or a monitor asleep that didn't wake).
    if let Some(why) = crate::eternal::dock::refusal() {
        crate::log::info(&format!("[core:screens] controller {number} stays on the TV: the monitor can't take it ({why})"));
        let moved = stays(number, why);
        told(app, &moved);
        return Some(moved);
    }
    // To the monitor (awake: he looks there now). In a Core Control game its virtual pad rests; otherwise the real pad is
    // hidden from games.
    if !crate::eternal::screen_controls::woke_if_asleep(app) {
        crate::log::warn(&format!("[core:screens] controller {number} stays on the TV: the monitor is asleep and didn't wake"));
        let moved = stays(number, "off");
        told(app, &moved);
        return Some(moved);
    }
    let session = player.is_some() && super::session_active();
    let shows_all = !session && super::shows_all();
    let hidden = if session || shows_all { None } else {
        match super::hidhide::hide_pad(pad.vendor, pad.product, pad.path.as_deref(), pad.same_model) {
            Ok(paths) => {
                if paths.is_empty() {
                    crate::log::warn(&format!("[core:screens] HidHide doesn't list controller {number} ({:04x}:{:04x}) apart from the others: a game reading it may still hear it", pad.vendor, pad.product));
                } else { super::hidhide::start_watchdog(); }
                Some(paths)
            }
            Err(error) => { crate::log::warn(&format!("[core:screens] controller {number} couldn't be hidden from games: {error}")); None }
        }
    };
    let how = hearing(session, shows_all, hidden.as_deref());
    lock(&ON_MONITOR).insert(pad.sdl_id, OnMonitor { hidden: hidden.unwrap_or_default(), number, ids: (pad.vendor, pad.product),
        path: pad.path.clone(), same_model: pad.same_model, refused: false });
    crate::log::info(&format!("[core:screens] controller {number} moved to the monitor ({})", match how {
        Hearing::Rests => "its virtual pad rests",
        Hearing::Unplugged => "hidden: a game reading it sees it unplugged",
        Hearing::MayHear => "a game reading it may still hear it",
    }));
    let moved = Moved { player: number, screen: "monitor", stays: false, unplugged: how == Hearing::Unplugged, may_hear: how == Hearing::MayHear, why: None };
    told(app, &moved);
    Some(moved)
}

/// Pure: which screen a controller is on, for the glow.
pub fn screen_of(on_monitor: bool) -> &'static str { if on_monitor { "monitor" } else { "tv" } }

/// guide.rs's controller loop, every time round, right after the Home reader. `open_allowed`: a tap would open the Control
/// Center (no panel showing, input is Core's); `presses`: the controllers whose Home went down this frame (filled only then);
/// `connected`: whether a pad id is still connected.
pub fn home_frame(app: &AppHandle, double: &mut DoubleHome, now: Instant, events: &mut Vec<HomeEvent>, open_allowed: bool,
    presses: &[HomePad], connected: impl Fn(u32) -> bool) {
    forget_gone(&connected);
    // Core 3.4.0 (second screen 6): the pad that pressed Home is noted first, before any early return, so the page's own
    // Home twice (with a panel open) moves that pad and never an older one; a pad that went is forgotten.
    let (lead, same) = {
        let mut last = lock(&LAST_HOME);
        if last.as_ref().is_some_and(|pad| !connected(pad.sdl_id)) { *last = None; }
        let (lead, same) = lead_of(presses, last.as_ref().map(|pad| pad.sdl_id));
        if let Some(pad) = lead { *last = Some(pad.clone()); }
        (lead, same)
    };
    // Core 3.5.0 (tour 3, T34Dock "Home twice goes there, one Home comes back"): a controller on the monitor holds its tap
    // too, panel or not, and one Home brings it back to the TV instead of opening the Control Center there.
    let away = lock(&LAST_HOME).as_ref().is_some_and(|pad| on_monitor(pad.sdl_id));
    let waits = (open_allowed || away) && crate::eternal::two_screens::present();
    if !waits && !double.waiting() { return; } // the monitor off: every Home event passes untouched, as today
    let out = double.step(now, events, waits, same);
    if out.opened_after_ms.is_some() {
        let back = lock(&LAST_HOME).clone().filter(|pad| on_monitor(pad.sdl_id));
        if let Some(pad) = back {
            if take_tap(events) {
                crate::log::info("[core:screens] Home once on the monitor: the controller comes back to the TV");
                let app = app.clone();
                let _ = std::thread::Builder::new().name("Core controller back".into()).spawn(move || { move_pad(&app, &pad); });
                return;
            }
        }
    }
    if out.glow {
        let screen = screen_of(lead.is_some_and(|pad| on_monitor(pad.sdl_id)));
        let _ = app.emit_to("main", "core-home-glow", serde_json::json!({ "screen": screen }));
        if screen == "monitor" { let _ = app.emit_to("core-dock", "core-dock-glow", serde_json::json!({})); }
    }
    if let Some(after) = out.opened_after_ms {
        crate::log::info(&format!("[core:screens] Home: one press, the Control Center opens ({after} ms after it was let go, waiting for a second)"));
    }
    if out.double {
        if let Some(pad) = lead.cloned() {
            crate::log::info("[core:screens] Home twice: the controller moves to the other screen");
            let app = app.clone();
            // HidHide's client takes a moment: never in the controller loop.
            let _ = std::thread::Builder::new().name("Core controller screen".into()).spawn(move || { move_pad(&app, &pad); });
        }
    }
}

/// Pure (3.5.0): takes the Control Center's tap out of this frame's events. Whether there was one.
fn take_tap(events: &mut Vec<HomeEvent>) -> bool {
    let before = events.len();
    events.retain(|event| !matches!(event, HomeEvent::Tap { .. }));
    events.len() != before
}

/// Pure: whose Home this press is, and whether it's the same controller as the press before. With two pressed together the
/// one that pressed last leads (its second press counts), else the first connected.
fn lead_of(presses: &[HomePad], last: Option<u32>) -> (Option<&HomePad>, bool) {
    match presses.iter().find(|pad| Some(pad.sdl_id) == last) {
        Some(pad) => (Some(pad), true),
        None => (presses.iter().min_by_key(|pad| pad.sdl_id), false),
    }
}

/// A controller that went away while on the monitor is shown again (it comes back as a new controller, on the TV).
fn forget_gone(connected: &impl Fn(u32) -> bool) {
    let gone: Vec<OnMonitor> = {
        let mut set = lock(&ON_MONITOR);
        if set.is_empty() { return; }
        let ids: Vec<u32> = set.keys().copied().filter(|id| !connected(*id)).collect();
        ids.iter().filter_map(|id| set.remove(id)).collect()
    };
    for entry in gone {
        crate::log::info(&format!("[core:screens] controller {} went away while on the monitor: it comes back on the TV", entry.number));
        if !entry.hidden.is_empty() {
            let _ = std::thread::Builder::new().name("Core controller shown".into()).spawn(move || { let _one = lock(&MOVING); show_again(&entry); });
        }
    }
}

/// A Core Control game ended and HidHide showed everything Core hid: a controller still on the monitor is hidden again
/// (the same entries, so never its twin). Core 3.3.0 (review): one that only rested its virtual pad in that game is hidden
/// now too, or the next Steam Input game would hear it from the monitor. Never while he shows every controller.
pub fn after_restore() {
    let _one = lock(&MOVING);
    let entries: Vec<(u32, OnMonitor)> = lock(&ON_MONITOR).iter().map(|(id, entry)| (*id, entry.clone())).collect();
    if entries.is_empty() || super::shows_all() { return; }
    for (id, entry) in entries.into_iter().filter(|(_, entry)| !entry.refused) {
        let hidden = if entry.hidden.is_empty() { super::hidhide::hide_pad(entry.ids.0, entry.ids.1, entry.path.as_deref(), entry.same_model) }
            else { super::hidhide::hide_paths(&entry.hidden) };
        match hidden {
            Ok(paths) if paths.is_empty() => {}
            Ok(paths) => {
                // Gone meanwhile (the loop forgets a controller at once): its entries aren't left hidden.
                let kept = lock(&ON_MONITOR).get_mut(&id).map(|entry| entry.hidden = paths.clone()).is_some();
                if !kept { super::hidhide::show_pad(&paths); continue; }
                super::hidhide::start_watchdog();
                crate::log::info(&format!("[core:screens] a controller still on the monitor is hidden again ({} entries)", paths.len()));
            }
            Err(error) => {
                crate::log::warn(&format!("[core:screens] a controller on the monitor couldn't be hidden again ({error}); a game reading it may hear it"));
                if let Some(entry) = lock(&ON_MONITOR).get_mut(&id) { entry.hidden.clear(); entry.refused = true; }
            }
        }
    }
}

/// The monitor went away: every controller is back on the TV (and shown to games again).
pub fn monitor_changed(app: &AppHandle, here: bool) {
    if here { return; }
    let _one = lock(&MOVING);
    let had = std::mem::take(&mut *lock(&ON_MONITOR));
    if had.is_empty() { return; }
    crate::log::info(&format!("[core:screens] the monitor went away: {} controller(s) back on the TV", had.len()));
    for entry in had.values() { show_again(entry); }
    let _ = app.emit_to("main", "core-controller-screen", serde_json::json!({ "player": 0, "screen": "tv", "all": true }));
}

/// Core 3.4.0 (his 26 Dec log: "controller 1 moved to the monitor (a game reading it may still hear it)" before an emulated
/// game with dead controls): an emulated game started on the TV brings every controller back to the TV, so the game hears
/// them. Core 3.5.0 (tour 3, T34Dock "Starting any game gives every controller back to the TV"): every game now, PC games too
/// (launcher.rs). Off the caller's thread (HidHide takes a moment).
pub fn back_to_tv_for_game(app: &AppHandle, game: &str) {
    if lock(&ON_MONITOR).is_empty() { return; }
    let (app, game) = (app.clone(), game.to_owned());
    std::thread::Builder::new().name("Core screens back to TV".into()).spawn(move || {
        let _one = lock(&MOVING);
        let had = std::mem::take(&mut *lock(&ON_MONITOR));
        if had.is_empty() { return; }
        crate::log::info(&format!("[core:screens] {game} started on the TV: {} controller(s) back on the TV", had.len()));
        for entry in had.values() { show_again(entry); }
        let _ = app.emit_to("main", "core-controller-screen", serde_json::json!({ "player": 0, "screen": "tv", "all": true }));
    }).ok();
}

pub fn report() -> serde_json::Value {
    let set = lock(&ON_MONITOR);
    serde_json::json!({
        "controllersOnMonitor": set.values().map(|entry| entry.number).collect::<Vec<_>>(),
        "controllersHiddenForMonitor": set.values().filter(|entry| !entry.hidden.is_empty()).count(),
    })
}

/// The page's own call (a Home double press it saw itself): moves the controller that pressed Home last.
#[tauri::command]
pub async fn core_controller_move(app: AppHandle) -> Option<Moved> {
    tauri::async_runtime::spawn_blocking(move || {
        let pad = lock(&LAST_HOME).clone()?;
        move_pad(&app, &pad)
    }).await.ok().flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_home_on_the_monitor_takes_the_tap_away() {
        let mut events = vec![HomeEvent::Down, HomeEvent::Tap { held_ms: 80 }];
        assert!(take_tap(&mut events));
        assert_eq!(events, vec![HomeEvent::Down], "the Control Center doesn't open on the TV");
        assert!(!take_tap(&mut events));
        let kept = stays(2, "dockOff");
        assert!(kept.stays && kept.screen == "tv" && kept.why == Some("dockOff"));
    }

    #[test]
    fn the_guitar_and_wii_remotes_stay_on_the_tv() {
        assert!(!can_move("guitar"));
        assert!(!can_move("wiimote"));
        assert!(can_move("dualsense"));
        assert!(can_move("steam2026"));
    }

    #[test]
    fn a_controller_on_the_monitor_sends_the_game_nothing() {
        let mut extra = Extra::default();
        extra.keys.insert(0x41);
        extra.mouse = (3.0, 1.0);
        extra.core.insert("capture".into());
        rest(&mut extra);
        assert!(extra.keys.is_empty());
        assert_eq!(extra.mouse, (0.0, 0.0));
        assert!(extra.core.contains("capture"));
    }

    #[test]
    fn steam_input_and_direct_games_see_a_controller_on_the_monitor_unplugged() {
        let hidden = vec!["HID\\VID_054C&PID_0CE6\\1".to_owned()];
        let (hidden, nothing): (&[String], &[String]) = (hidden.as_slice(), &[]);
        assert_eq!(hearing(true, false, None), Hearing::Rests, "Core Control's game: the virtual pad rests");
        assert_eq!(hearing(false, false, Some(hidden)), Hearing::Unplugged);
        assert_eq!(hearing(false, false, Some(nothing)), Hearing::MayHear, "HidHide doesn't list it apart from its twin");
        assert_eq!(hearing(false, false, None), Hearing::MayHear, "HidHide missing or refused");
        assert_eq!(hearing(false, true, Some(hidden)), Hearing::MayHear, "his choice to show every controller wins");
    }

    #[test]
    fn only_the_same_controller_twice_is_a_double() {
        let pad = |sdl_id| HomePad { sdl_id, kind: "dualsense", ..Default::default() };
        assert_eq!(lead_of(&[pad(3)], None), (Some(&pad(3)), false), "a first press");
        assert_eq!(lead_of(&[pad(3)], Some(3)), (Some(&pad(3)), true));
        assert_eq!(lead_of(&[pad(4)], Some(3)), (Some(&pad(4)), false), "someone else's Home");
        assert_eq!(lead_of(&[pad(4), pad(3)], Some(4)), (Some(&pad(4)), true), "two together: the one that pressed before");
        assert_eq!(lead_of(&[pad(4), pad(3)], None).0, Some(&pad(3)));
        assert_eq!(lead_of(&[], Some(3)), (None, false));
    }

    #[test]
    fn the_glow_goes_to_the_controllers_own_screen() {
        assert_eq!(screen_of(false), "tv");
        assert_eq!(screen_of(true), "monitor");
        assert!(!on_monitor(4242), "every controller starts on the TV");
    }
}
