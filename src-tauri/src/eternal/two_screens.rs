//! Core 3.3.0: the second screen (his photo: the LG TV on the wall, a Sceptre monitor centred below it). Boards Tour32Screens
//! (R3), Tour32TwoScreens (S1), Tour32Dock, Tour32DockLooks, Tour32DockBoth (S3) and Tour32Second (S2).
//!
//! His rule (25 Dec, his words): "It should be well integrated into every part of core when it's there but not relied on at
//! all In case it's not there." So everything here answers "no monitor" quietly: nothing is written, nothing shows, and Core
//! looks exactly as today. If the monitor goes away mid-use, whatever was on it comes back to the TV by itself.
//!
//! This file holds the part every piece shares: which screen is the TV (Choose the screen's pick, never changed here:
//! about a dozen windows follow `chosen_id`), which one is "the lower screen", and a watch that says when it comes and goes.
//!
//! - The TV: Core's chosen screen (`outputDisplay`), else Windows' main one.
//! - The lower screen: his pick (`eternal.lowerScreen`, matched like the chosen screen so Windows renumbering doesn't lose it),
//!   else the screen under the TV that overlaps it most, else, with exactly two screens, the other one. With three or more
//!   and none under the TV, there is none until he picks one (the Settings row asks).
//!
//! Log prefix `[core:second]`.

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::AppHandle;

use super::screen_choice::Screen;

/// A screen this close (in pixels) under the TV's bottom edge still counts as below it (Windows' arrangement is dragged by
/// hand, so the edges rarely meet exactly).
const SLACK: i32 = 48;

/// Pure: the screen under the TV. Its top edge is at or under the TV's bottom edge (within `SLACK`) and, of those, it
/// overlaps the TV most from side to side. None of them: with exactly two screens, the other one. Otherwise none.
pub fn below<'a>(screens: &'a [Screen], tv: &Screen) -> Option<&'a Screen> {
    let tv_bottom = tv.y + tv.height as i32;
    let overlap = |screen: &Screen| {
        let left = screen.x.max(tv.x);
        let right = (screen.x + screen.width as i32).min(tv.x + tv.width as i32);
        (right - left).max(0)
    };
    let under = screens.iter()
        .filter(|screen| screen.id != tv.id && screen.y + SLACK >= tv_bottom && overlap(screen) > 0)
        .max_by_key(|screen| overlap(screen));
    under.or_else(|| {
        let others: Vec<&Screen> = screens.iter().filter(|screen| screen.id != tv.id).collect();
        (screens.len() == 2 && others.len() == 1).then(|| others[0])
    })
}

/// Pure: which screen is the TV: the chosen one, else Windows' main one, else the first.
/// Core 3.3.0 (review): the chosen one also when Windows has just renumbered it (`same`); taking the main screen instead could
/// name the TV "the lower screen" for a few seconds, and put the dock on it.
pub fn tv_of<'a>(screens: &'a [Screen], chosen: Option<&str>, same: impl Fn(&str, &str) -> bool) -> Option<&'a Screen> {
    super::screen_choice::pick(screens, chosen, same)
        .or_else(|| screens.iter().find(|screen| screen.primary))
        .or_else(|| screens.first())
}

/// Pure: the lower screen, from his pick (matched by `same`, as the chosen screen is) or the rule above. Never the TV.
pub fn lower_of<'a>(screens: &'a [Screen], tv: &Screen, picked: Option<&str>, same: impl Fn(&str, &str) -> bool) -> (Option<&'a Screen>, bool) {
    if let Some(picked) = picked.filter(|picked| !picked.is_empty()) {
        let found = screens.iter().find(|screen| screen.id == picked).or_else(|| screens.iter().find(|screen| same(&screen.id, picked)));
        // His pick, when it's on and isn't the TV. When it's off, there is no lower screen (never a guess in its place).
        return (found.filter(|screen| screen.id != tv.id), false);
    }
    (below(screens, tv), true)
}

/// What the page and every piece of the second screen read.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Layout {
    pub screens: Vec<Screen>,
    pub tv: Option<Screen>,
    pub lower: Option<Screen>,
    /// The lower screen was found by the rule (not his pick).
    pub auto: bool,
    /// Three or more screens and none under the TV: the Settings row asks him once.
    pub ask: bool,
}

/// Core's own settings (the frontend writes them under `aster.eternal`).
pub(crate) fn eternal_value(app: &AppHandle, key: &str) -> Option<serde_json::Value> {
    use tauri::Manager;
    let state = app.try_state::<crate::store::AppState>()?;
    let user = state.user.lock().ok()?;
    user.settings.aster.as_ref()?.get("eternal")?.get(key).cloned()
}
pub(crate) fn eternal_bool(app: &AppHandle, key: &str, default: bool) -> bool {
    eternal_value(app, key).and_then(|value| value.as_bool()).unwrap_or(default)
}

static PRESENT: AtomicBool = AtomicBool::new(false);
static LAST: Mutex<Option<Layout>> = Mutex::new(None);

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> { mutex.lock().unwrap_or_else(|error| error.into_inner()) }

/// Whether a lower screen is on now (the watch's last look; cheap, for every quick question).
pub fn present() -> bool { PRESENT.load(Ordering::Relaxed) }
/// The watch's last look.
pub fn last() -> Option<Layout> { lock(&LAST).clone() }

/// Reads Windows' screens now.
#[cfg(windows)]
pub fn layout(app: &AppHandle) -> Layout {
    let screens = crate::display_modes::core_screens();
    // The saved choice when screen_choice.rs hasn't looked yet (Core just started).
    let chosen = super::screen_choice::chosen_id().or_else(|| crate::display_modes::destination(app));
    let Some(tv) = tv_of(&screens, chosen.as_deref(), crate::display_modes::same_screen).cloned() else {
        // No screen at all for a moment (they all woke or slept): nothing under the TV either.
        PRESENT.store(false, Ordering::Relaxed);
        return Layout { screens, ..Default::default() };
    };
    let picked = eternal_value(app, "lowerScreen").and_then(|value| value.as_str().map(str::to_owned));
    let (lower, auto) = lower_of(&screens, &tv, picked.as_deref(), crate::display_modes::same_screen);
    let lower = lower.cloned();
    let ask = lower.is_none() && picked.is_none() && screens.len() > 2;
    let layout = Layout { screens, tv: Some(tv), lower, auto, ask };
    PRESENT.store(layout.lower.is_some(), Ordering::Relaxed);
    *lock(&LAST) = Some(layout.clone());
    layout
}
#[cfg(not(windows))]
pub fn layout(_app: &AppHandle) -> Layout { Layout::default() }

/// The lower screen's id now, if it is on.
pub fn lower_id(app: &AppHandle) -> Option<String> { layout(app).lower.map(|screen| screen.id) }

type Listener = Box<dyn Fn(&AppHandle, bool) + Send + Sync>;
static LISTENERS: Mutex<Vec<Listener>> = Mutex::new(Vec::new());

/// Each piece that puts something on the monitor (the dock, a game or a film opened there) hears when it comes and goes,
/// and takes its things back to the TV by itself.
pub fn when_changed(listener: impl Fn(&AppHandle, bool) + Send + Sync + 'static) { lock(&LISTENERS).push(Box::new(listener)); }

/// How many screens Windows has on: one number it keeps ready.
#[cfg(windows)]
fn screens_on() -> i32 {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CMONITORS};
    unsafe { GetSystemMetrics(SM_CMONITORS) }
}

/// Where the lower screen is: its id and its place on the desktop. A TV that changes resolution moves the monitor under it
/// without the monitor changing at all.
type Spot = (String, i32, i32, u32, u32);
fn spot_of(screen: &Screen) -> Spot { (screen.id.clone(), screen.x, screen.y, screen.width, screen.height) }

/// Looks every two seconds; a change counts once it has held for two looks (a monitor waking comes and goes for a moment).
pub fn start(app: &AppHandle) {
    // S1: a two-screen game's settings left by a crash go back; a monitor going away mid-game folds the game to the TV.
    // The same for a DS save that melonDS still holds (two_screen_saves.rs).
    super::two_screen_games::finish_later();
    when_changed(|app, here| if !here { super::two_screen_games::monitor_gone(app); });
    when_changed(super::dock::monitor_changed); // S3: the dock goes with the monitor
    when_changed(super::second_open::monitor_changed); // S2: a game or a film on the monitor comes back to the TV
    when_changed(super::control::screens::monitor_changed); // every controller back on the TV
    #[cfg(windows)]
    {
        use tauri::Emitter;
        let app = app.clone();
        let _ = std::thread::Builder::new().name("Core second screen".into()).spawn(move || {
            while tauri::Manager::try_state::<crate::store::AppState>(&app).is_none() { std::thread::sleep(Duration::from_millis(250)); }
            let mut known: Option<Option<Spot>> = None;
            let mut seen: Option<Option<Spot>> = None;
            loop {
                // Core 3.3.0 (review): with one screen on there's nothing to read: no question to the display driver, every two
                // seconds, on a PC without the monitor.
                let now = if screens_on() < 2 && !present() { Layout::default() } else { layout(&app) };
                let id = now.lower.as_ref().map(spot_of);
                let steady = seen.as_ref() == Some(&id);
                seen = Some(id.clone());
                if let Some(screen) = now.lower.as_ref().filter(|_| steady) { super::dock::back_in_place(&app, screen); }
                if steady && known.as_ref() != Some(&id) {
                    let first = known.is_none();
                    known = Some(id.clone());
                    let here = id.is_some();
                    if !here { super::screen_controls::monitor_gone(); }
                    match (&now.lower, first) {
                        (Some(screen), _) => crate::log::info(&format!("[core:second] lower screen: {} ({}x{} at {},{}){}", screen.name,
                            screen.width, screen.height, screen.x, screen.y, if now.auto { ", found under the TV" } else { ", his pick" })),
                        (None, true) => crate::log::info("[core:second] no lower screen: Core works on the TV alone"),
                        (None, false) => crate::log::info("[core:second] the lower screen went away: what was on it comes back to the TV"),
                    }
                    if !first || here {
                        let listeners = lock(&LISTENERS);
                        for listener in listeners.iter() { listener(&app, here); }
                    }
                    let _ = app.emit_to("main", "core-second-screen", serde_json::json!({ "present": here }));
                }
                std::thread::sleep(Duration::from_secs(2));
            }
        });
    }
    #[cfg(not(windows))]
    let _ = app;
}

/// What the tour report says about the second screen: whether there is one, the monitor over the cable, and (S3) the dock's
/// measured cost beside a game. Screen names only, nothing private.
pub fn report(app: &AppHandle) -> serde_json::Value {
    let now = layout(app);
    let mut out = serde_json::json!({
        "lowerScreen": now.lower.as_ref().map(|screen| format!("{} {}x{} at {},{}", screen.name, screen.width, screen.height, screen.x, screen.y)),
        "foundUnderTheTv": now.lower.as_ref().map(|_| now.auto),
        "screensOn": now.screens.len(),
    });
    if let (Some(map), Some(more)) = (out.as_object_mut(), super::screen_controls::report().as_object()) {
        for (key, value) in more { map.insert(key.clone(), value.clone()); }
    }
    if let Some(map) = out.as_object_mut() {
        // S1: whether DS games can move to melonDS, and the switches as he left them.
        map.insert("melonDsForTwoScreens".into(), super::two_screen_games::core_melonds().is_some().into());
        map.insert("twoScreenGames".into(), eternal_bool(app, "twoScreens", true).into());
        // S3: the dock and its frame-cost gate (under 1% beside a game, or off beside games).
        if let Some(more) = super::dock::report().as_object() { for (key, value) in more { map.insert(key.clone(), value.clone()); } }
        if let Some(more) = super::second_open::report(app).as_object() { for (key, value) in more { map.insert(key.clone(), value.clone()); } }
        if let Some(more) = super::control::screens::report().as_object() { for (key, value) in more { map.insert(key.clone(), value.clone()); } }
    }
    out
}

/// Every screen, the TV and the lower screen, for Settings › Video and the Screens card.
#[tauri::command]
pub async fn core_second_screen(app: AppHandle) -> Result<Layout, String> {
    tauri::async_runtime::spawn_blocking(move || layout(&app)).await.map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn screen(id: &str, x: i32, y: i32, width: u32, height: u32) -> Screen {
        Screen { id: id.into(), name: id.into(), device: id.into(), primary: x == 0 && y == 0, x, y, width, height, hz: 60, hdr: None }
    }
    fn same(a: &str, b: &str) -> bool { a.split_once('|').map(|(_, m)| m) == b.split_once('|').map(|(_, m)| m) }

    #[test]
    fn the_monitor_under_the_tv_is_found() {
        // His photo: a 4K TV, the 1080p monitor centred under it.
        let screens = [screen("tv", 0, 0, 3840, 2160), screen("desk", 960, 2160, 1920, 1080)];
        assert_eq!(below(&screens, &screens[0]).map(|s| s.id.as_str()), Some("desk"));
        // Dragged a little off in Windows' arrangement: still under it.
        let screens = [screen("tv", 0, 0, 3840, 2160), screen("desk", 900, 2130, 1920, 1080)];
        assert_eq!(below(&screens, &screens[0]).map(|s| s.id.as_str()), Some("desk"));
    }

    #[test]
    fn beside_with_two_screens_is_still_the_other_but_three_ask() {
        let two = [screen("tv", 0, 0, 3840, 2160), screen("desk", 3840, 0, 1920, 1080)];
        assert_eq!(below(&two, &two[0]).map(|s| s.id.as_str()), Some("desk"));
        let three = [screen("tv", 0, 0, 3840, 2160), screen("left", -1920, 0, 1920, 1080), screen("right", 3840, 0, 1920, 1080)];
        assert!(below(&three, &three[0]).is_none());
        // Three, one of them under the TV: that one, the most overlapped.
        let three = [screen("tv", 0, 0, 3840, 2160), screen("a", 3000, 2160, 1920, 1080), screen("b", 960, 2160, 1920, 1080)];
        assert_eq!(below(&three, &three[0]).map(|s| s.id.as_str()), Some("b"));
    }

    #[test]
    fn one_screen_has_no_lower_screen() {
        let one = [screen("tv", 0, 0, 3840, 2160)];
        assert!(below(&one, &one[0]).is_none());
        assert!(lower_of(&one, &one[0], None, same).0.is_none());
    }

    #[test]
    fn his_pick_wins_and_is_matched_when_renumbered_and_never_guessed() {
        let screens = [screen(r"\\.\DISPLAY1|tv", 0, 0, 3840, 2160), screen(r"\\.\DISPLAY3|desk", 960, 2160, 1920, 1080)];
        let (found, auto) = lower_of(&screens, &screens[0], Some(r"\\.\DISPLAY2|desk"), same);
        assert_eq!((found.map(|s| s.x), auto), (Some(960), false));
        let (found, _) = lower_of(&screens, &screens[0], Some(r"\\.\DISPLAY2|gone"), same);
        assert!(found.is_none(), "his pick is off: no lower screen, never another in its place");
        let (found, _) = lower_of(&screens, &screens[0], Some(r"\\.\DISPLAY1|tv"), same);
        assert!(found.is_none(), "the TV is never the lower screen");
    }

    #[test]
    fn the_tv_is_the_chosen_screen_else_the_main_one() {
        let screens = [screen("desk", 0, 0, 1920, 1080), screen("tv", 1920, 0, 3840, 2160)];
        let exact = |a: &str, b: &str| a == b;
        assert_eq!(tv_of(&screens, Some("tv"), exact).map(|s| s.id.as_str()), Some("tv"));
        assert_eq!(tv_of(&screens, None, exact).map(|s| s.id.as_str()), Some("desk"));
        assert_eq!(tv_of(&screens, Some("primary"), exact).map(|s| s.id.as_str()), Some("desk"));
        assert_eq!(tv_of(&screens, Some("gone"), exact).map(|s| s.id.as_str()), Some("desk"));
        // Windows renumbered its screens a moment ago: still the TV, never the main one in its place.
        let screens = [screen(r"\\.\DISPLAY1|desk", 0, 0, 1920, 1080), screen(r"\\.\DISPLAY3|tv", 1920, 0, 3840, 2160)];
        assert_eq!(tv_of(&screens, Some(r"\\.\DISPLAY2|tv"), same).map(|s| s.x), Some(1920));
    }

    #[test]
    fn a_monitor_moved_by_the_tvs_resolution_is_a_change() {
        let (at_4k, at_1080) = (screen("desk", 960, 2160, 1920, 1080), screen("desk", 0, 1080, 1920, 1080));
        assert_ne!(spot_of(&at_4k), spot_of(&at_1080));
        assert_eq!(spot_of(&at_4k), spot_of(&at_4k.clone()));
    }
}
