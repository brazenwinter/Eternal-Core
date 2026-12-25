//! Core 3.3.0 (board T25Screen): the screen for Core and his games, on a PC with a TV and a desk monitor.
//!
//! Aster 1.1 brought the choice itself (`outputDisplay`, display_modes.rs: Core's window and a game's window are moved to the
//! chosen screen) and Windows' main display for as long as Gaming Mode is on (`outputMainInGaming`, given back on leaving and
//! after a crash). Core adds:
//! - a trial: a new choice counts once he says "Keep it" within 15 seconds, else Core goes back by itself, so a wrong pick
//!   can't leave him with a black TV. The countdown is here and not in the page: the page may be on a screen he can't see.
//! - a watch: the chosen screen is off or unplugged, Core is on the one that's left; it returns, Core moves back.
//! - one answer to "which screen is Core on" for every small window Core shows over a game (picture in picture, the Control
//!   Center's panel, notices, the mic badge, the stick dial, the recording chip, Core Control's list) and for what changes the
//!   display itself (120 Hz for a game, the HDR CRT, Keep HDR on).

use serde::Serialize;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::AppHandle;

/// How long he has to say "Keep it" (the board's 15 seconds).
pub const TRIAL: Duration = Duration::from_secs(15);
/// The settings' word for "whatever Windows has as its main screen" (Aster's own).
const WINDOWS_MAIN: &str = "primary";

/// One screen that is on: Windows' names for it, where it sits on the desktop and what it shows.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Screen {
    pub id: String,
    pub name: String,
    /// Windows' own name for it (\\.\DISPLAY1).
    pub device: String,
    pub primary: bool,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub hz: u32,
    pub hdr: Option<bool>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub screens: Vec<Screen>,
    /// The id of the chosen screen as Windows names it now; None: Windows' main screen (nothing chosen, or "primary").
    pub chosen: Option<String>,
    /// A screen is chosen and isn't on now: Core is on the one that's left until it returns.
    pub away: bool,
    /// Milliseconds left to say "Keep it", while a new choice is being tried.
    pub trying: Option<u64>,
}

struct Trial { display: String, until: Option<Instant>, turn: u64 }
static TRIED: Mutex<Option<Trial>> = Mutex::new(None);
static TURN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// The chosen screen as Windows has it now (id, device), refreshed by the watch and after every choice.
static CHOSEN: Mutex<Option<(String, String)>> = Mutex::new(None);

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> { mutex.lock().unwrap_or_else(|error| error.into_inner()) }

/// display_modes.rs `destination` asks this first (one Core line): the screen being tried, before the saved one.
pub(crate) fn tried() -> Option<String> { lock(&TRIED).as_ref().map(|trial| trial.display.clone()) }

/// Pure: whether a saved choice names a screen at all (not empty, not "whatever is main").
pub fn names_a_screen(choice: &str) -> bool { !choice.is_empty() && choice != WINDOWS_MAIN }

/// Pure: which of these screens a saved choice means, by `same` (Windows can renumber its outputs).
pub fn pick<'a>(screens: &'a [Screen], choice: Option<&str>, same: impl Fn(&str, &str) -> bool) -> Option<&'a Screen> {
    let wanted = choice.filter(|choice| names_a_screen(choice))?;
    screens.iter().find(|screen| screen.id == wanted).or_else(|| screens.iter().find(|screen| same(&screen.id, wanted)))
}

/// Pure: the watch's rule. A new set of screens counts once it has been the same for two looks in a row (a TV waking up
/// comes and goes for a moment), and only once.
#[derive(Default)]
pub struct Settled { known: Option<Vec<String>>, seen: Option<Vec<String>> }
impl Settled {
    /// True when `now` has just become the settled set. The very first look only takes note.
    pub fn look(&mut self, mut now: Vec<String>) -> bool {
        now.sort();
        let steady = self.seen.as_ref() == Some(&now);
        self.seen = Some(now.clone());
        if self.known.is_none() { self.known = Some(now); return false; }
        if !steady || now.is_empty() || self.known.as_ref() == Some(&now) { return false; }
        self.known = Some(now);
        true
    }
}

#[cfg(windows)]
mod native {
    use super::*;
    use tauri::{Emitter, Manager};
    use windows_sys::Win32::{
        Foundation::{HWND, LPARAM, RECT},
        Graphics::Gdi::{EnumDisplayMonitors, GetMonitorInfoW, MonitorFromWindow, HDC, HMONITOR, MONITORINFO, MONITORINFOEXW, MONITOR_DEFAULTTONEAREST},
    };

    fn monitors() -> Vec<(HMONITOR, String, RECT)> {
        unsafe extern "system" fn each(monitor: HMONITOR, _: HDC, _: *mut RECT, list: LPARAM) -> i32 {
            let list = unsafe { &mut *(list as *mut Vec<(HMONITOR, String, RECT)>) };
            let mut info = MONITORINFOEXW::default();
            info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
            if unsafe { GetMonitorInfoW(monitor, (&mut info as *mut MONITORINFOEXW).cast::<MONITORINFO>()) } != 0 {
                let end = info.szDevice.iter().position(|unit| *unit == 0).unwrap_or(info.szDevice.len());
                list.push((monitor, String::from_utf16_lossy(&info.szDevice[..end]), info.monitorInfo.rcMonitor));
            }
            1
        }
        let mut list: Vec<(HMONITOR, String, RECT)> = Vec::new();
        unsafe { EnumDisplayMonitors(std::ptr::null_mut(), std::ptr::null(), Some(each), &mut list as *mut _ as LPARAM) };
        list
    }

    /// The chosen screen now, read from Windows; kept for the quick questions below.
    fn refresh(app: &AppHandle) -> (Vec<Screen>, Option<Screen>, bool) {
        let choice = crate::display_modes::destination(app);
        let screens = crate::display_modes::core_screens();
        let found = pick(&screens, choice.as_deref(), crate::display_modes::same_screen).cloned();
        *lock(&CHOSEN) = found.as_ref().map(|screen| (screen.id.clone(), screen.device.clone()));
        let away = found.is_none() && choice.as_deref().is_some_and(names_a_screen);
        (screens, found, away)
    }

    fn chosen() -> Option<(HMONITOR, RECT)> {
        // While the PC streams to another device the stream's own screen is the one in use (as in Aster's position_window).
        if crate::gaming_mode::streaming_session() { return None; }
        let device = lock(&CHOSEN).as_ref().map(|(_, device)| device.clone())?;
        monitors().into_iter().find(|(_, name, _)| *name == device).map(|(monitor, _, rect)| (monitor, rect))
    }

    /// The screen for a small window of Core's: the chosen one, else the one the window in front is on.
    pub(crate) fn monitor_for(front: HWND) -> HMONITOR {
        // Core 3.3.0 (S1): a two-screen game's window on the monitor answers for its window on the TV.
        let front = crate::eternal::two_screen_games::tv_window_for(front as isize) as HWND;
        chosen().map_or_else(|| unsafe { MonitorFromWindow(front, MONITOR_DEFAULTTONEAREST) }, |(monitor, _)| monitor)
    }
    pub(crate) fn chosen_monitor() -> Option<HMONITOR> { chosen().map(|(monitor, _)| monitor) }
    pub(crate) fn chosen_rect() -> Option<RECT> { chosen().map(|(_, rect)| rect) }
    /// Windows' name for the chosen screen, ended by a zero, for the calls that change a display's mode.
    pub(crate) fn chosen_device() -> Option<Vec<u16>> {
        if crate::gaming_mode::streaming_session() { return None; }
        lock(&CHOSEN).as_ref().map(|(_, device)| device.encode_utf16().chain([0]).collect())
    }

    /// A full-screen window of Core's own that Windows opens on its main screen (a sign-in page) goes to Core's screen.
    pub(crate) fn follow_core(window: HWND) {
        if let Some(id) = chosen_id() { crate::display_modes::position_window(window, &id, true); }
    }

    pub(super) fn status(app: &AppHandle) -> Status {
        let (screens, found, away) = refresh(app);
        let trying = lock(&TRIED).as_ref().and_then(|trial| trial.until)
            .map(|until| until.saturating_duration_since(Instant::now()).as_millis() as u64);
        Status { screens, chosen: found.map(|screen| screen.id), away, trying }
    }

    /// Windows' main display first (every screen's place on the desktop follows from it), then Core and the game.
    fn place(app: &AppHandle) {
        crate::display_modes::sync_main(app, false);
        if crate::display_modes::destination(app).is_some() { crate::display_modes::apply_destination(app, false); }
        else {
            if let Some(main) = app.get_window("main") {
                if let Ok(hwnd) = main.hwnd() { crate::display_modes::position_window(hwnd.0, WINDOWS_MAIN, main.is_fullscreen().unwrap_or(true)); }
            }
            crate::launch_curtain::move_game_to_display(WINDOWS_MAIN);
        }
        refresh(app);
    }

    pub(super) fn try_screen(app: &AppHandle, display: String) -> Result<Status, String> {
        if crate::gaming_mode::streaming_session() { return Err("Display changes are paused while this PC is streaming".into()); }
        let screens = crate::display_modes::core_screens();
        let name = if display == WINDOWS_MAIN { "Windows' main screen".to_owned() } else {
            screens.iter().find(|screen| screen.id == display).map(|screen| screen.name.clone())
                .ok_or("The selected display changed. Open display settings again.")?
        };
        let turn = TURN.fetch_add(1, std::sync::atomic::Ordering::AcqRel) + 1;
        *lock(&TRIED) = Some(Trial { display, until: Some(Instant::now() + TRIAL), turn });
        crate::log::info(&format!("[core:display] trying {name} for Core and games, 15 s to keep it"));
        place(app);
        let later = app.clone();
        let _ = std::thread::Builder::new().name("Core screen trial".into()).spawn(move || {
            std::thread::sleep(TRIAL);
            let over = {
                let mut tried = lock(&TRIED);
                let over = tried.as_ref().is_some_and(|trial| trial.turn == turn && trial.until.is_some());
                if over { *tried = None; }
                over
            };
            if !over { return; }
            crate::log::info("[core:display] nobody kept the new screen: back to the one before");
            place(&later);
            let _ = later.emit_to("main", "core-screens", serde_json::json!({ "back": true }));
        });
        Ok(status(app))
    }

    /// "Keep it": the trial's clock stops, and the page saves the choice (the settings are the page's to write), then says
    /// so with `saved`. Until then the tried screen stays the answer, so nothing moves in between.
    pub(super) fn keep() -> bool {
        let mut tried = lock(&TRIED);
        let Some(trial) = tried.as_mut().filter(|trial| trial.until.is_some_and(|until| Instant::now() < until)) else { return false; };
        trial.until = None;
        true
    }

    /// The trial is over: saved, or "Go back".
    pub(super) fn done(app: &AppHandle, kept: bool) -> Status {
        if lock(&TRIED).take().is_some() {
            crate::log::info(if kept { "[core:display] the new screen is kept" } else { "[core:display] back to the screen before" });
            place(app);
        }
        let status = status(app);
        let _ = app.emit_to("main", "core-screens", serde_json::json!({ "back": false, "here": status.chosen.is_some(), "away": status.away }));
        status
    }

    /// Looks every two seconds at which screens are on (a list Windows keeps ready) and which one is chosen.
    pub(super) fn watch(app: AppHandle) {
        let mut settled = Settled::default();
        let mut choice = None;
        loop {
            let names: Vec<String> = monitors().into_iter().map(|(_, name, _)| name).collect();
            let changed = settled.look(names);
            let now = crate::display_modes::destination(&app);
            if changed || now != choice {
                choice = now;
                let (screens, found, away) = refresh(&app);
                if changed && choice.as_deref().is_some_and(names_a_screen) && !crate::gaming_mode::streaming_session() {
                    crate::log::info(&format!("[core:display] {} screen(s) on now; the chosen one is {}", screens.len(),
                        if away { "off: Core opens on the one that's left" } else { "on: Core goes to it" }));
                    place(&app);
                }
                let _ = app.emit_to("main", "core-screens", serde_json::json!({ "back": false, "here": found.is_some(), "away": away }));
            }
            std::thread::sleep(Duration::from_secs(2));
        }
    }
}
#[cfg(windows)]
pub(crate) use native::{chosen_device, chosen_monitor, chosen_rect, follow_core, monitor_for};

/// The chosen screen's id, for Aster's display commands (None: Windows' main screen).
pub(crate) fn chosen_id() -> Option<String> { lock(&CHOSEN).as_ref().map(|(id, _)| id.clone()) }

pub fn start(app: &AppHandle) {
    #[cfg(windows)]
    {
        let app = app.clone();
        let _ = std::thread::Builder::new().name("Core screens".into()).spawn(move || {
            // Aster's settings are managed a moment after the plugins start.
            while tauri::Manager::try_state::<crate::store::AppState>(&app).is_none() { std::thread::sleep(Duration::from_millis(250)); }
            native::watch(app);
        });
    }
    #[cfg(not(windows))]
    let _ = app;
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|error| error.to_string())
}

/// Every screen that is on, the chosen one, and a trial under way.
#[tauri::command]
pub async fn core_screens(app: AppHandle) -> Result<Status, String> {
    #[cfg(windows)] { blocking(move || native::status(&app)).await }
    #[cfg(not(windows))] { let _ = app; Err("Display modes are unavailable".into()) }
}

/// Moves Core (and a game that runs) to a screen for 15 seconds; `core_screen_keep` in time makes it stay.
#[tauri::command]
pub async fn core_screen_try(app: AppHandle, display: String) -> Result<Status, String> {
    #[cfg(windows)] { blocking(move || native::try_screen(&app, display)).await? }
    #[cfg(not(windows))] { let _ = (app, display); Err("Display modes are unavailable".into()) }
}

/// "Keep it", in time. False: the 15 seconds were over and Core is back where it was.
#[tauri::command]
pub async fn core_screen_keep() -> bool {
    #[cfg(windows)] { native::keep() }
    #[cfg(not(windows))] { false }
}

/// The trial is over: `kept` once the page has saved the choice, or false for "Go back".
#[tauri::command]
pub async fn core_screen_done(app: AppHandle, kept: bool) -> Result<Status, String> {
    #[cfg(windows)] { blocking(move || native::done(&app, kept)).await }
    #[cfg(not(windows))] { let _ = (app, kept); Err("Display modes are unavailable".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn screen(id: &str, x: i32) -> Screen {
        Screen { id: id.into(), name: id.into(), device: id.split('|').next().unwrap_or_default().into(), primary: x == 0, x, y: 0,
            width: 1920, height: 1080, hz: 60, hdr: None }
    }
    fn same(a: &str, b: &str) -> bool { a.split_once('|').map(|(_, m)| m) == b.split_once('|').map(|(_, m)| m) }

    #[test]
    fn a_choice_finds_its_screen_even_renumbered_and_never_guesses() {
        let screens = [screen(r"\\.\DISPLAY1|desk", 0), screen(r"\\.\DISPLAY3|tv", 1920)];
        assert_eq!(pick(&screens, Some(r"\\.\DISPLAY3|tv"), same).map(|s| s.x), Some(1920));
        assert_eq!(pick(&screens, Some(r"\\.\DISPLAY2|tv"), same).map(|s| s.x), Some(1920));
        assert!(pick(&screens, Some(r"\\.\DISPLAY2|other"), same).is_none());
        assert!(pick(&screens, Some("primary"), same).is_none());
        assert!(pick(&screens, None, same).is_none());
    }

    #[test]
    fn screens_count_once_they_have_settled() {
        let list = |names: &[&str]| names.iter().map(|name| name.to_string()).collect::<Vec<_>>();
        let mut settled = Settled::default();
        assert!(!settled.look(list(&["a", "b"])), "the first look only takes note");
        assert!(!settled.look(list(&["b", "a"])), "the order says nothing");
        assert!(!settled.look(list(&["a"])), "the TV went off a moment ago");
        assert!(settled.look(list(&["a"])));
        assert!(!settled.look(list(&["a"])), "said once");
        assert!(!settled.look(list(&["a", "b"])));
        assert!(!settled.look(list(&["a"])), "a flicker is no change");
        assert!(!settled.look(list(&["a"])));
        assert!(!settled.look(list(&[])), "no screen at all: nothing to move to");
        assert!(!settled.look(list(&[])));
    }

    #[test]
    fn only_a_real_screen_is_a_choice() {
        assert!(names_a_screen(r"\\.\DISPLAY1|x"));
        assert!(!names_a_screen("primary") && !names_a_screen(""));
    }
}
