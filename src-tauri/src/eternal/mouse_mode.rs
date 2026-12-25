//! Core 3.3.0 (board T25MouseMode): mouse and keyboard mode is Aster 1.1's (guide.rs, guide_gesture.rs `PadMouseOverride`,
//! app_controller.rs `Scope::Anywhere`), on Home + R3 in Core with its keyboard on Y. This file holds what Core adds:
//! - the crimson ring round the pointer for as long as it's on, so he can always see that it is;
//! - it never lingers: back on Core's own screen for a second, it is off for every program;
//! - "Mouse mode when it opens", per game (settings `aster.eternal.mouseOnOpen`): on by itself, once as it opens, for
//!   something that only works with a mouse; off again when he leaves it or turns it off;
//! - hold Y opens the keyboard in an app or a web page, where a tap on Y is Esc.

use std::time::{Duration, Instant};

/// Core's two press lengths (src/eternal/controls/map.ts: TAP_LIMIT_MS and HOLD_MS).
const TAP_LIMIT: Duration = Duration::from_millis(420);
const HOLD: Duration = Duration::from_millis(600);
/// How long Core's own window is in front before the mode goes off: closing one launcher window for the next can show Core
/// for a moment, and that isn't going back to it.
const BACK_IN_CORE: Duration = Duration::from_secs(1);

/// Pure: hold Y (alone) for 0.6 s: the keyboard. It answers once per press, and never for a press that began elsewhere.
#[derive(Default)]
pub struct HoldY { armed: bool, since: Option<Instant>, spent: bool }

impl HoldY {
    /// `pad`: Y is down, and another button with it; None where hold Y means nothing. True when the keyboard should open.
    pub fn step(&mut self, now: Instant, pad: Option<(bool, bool)>) -> bool {
        let Some((down, other)) = pad else { *self = Self::default(); return false; };
        if !down { *self = Self { armed: true, ..Self::default() }; return false; }
        if !self.armed { return false; }
        self.spent |= other;
        let since = *self.since.get_or_insert(now);
        if self.spent || now.saturating_duration_since(since) < HOLD { return false; }
        self.spent = true;
        true
    }
}

/// Pure: a tap on Y where a hold means something else: Esc goes out as Y is let go, and not at all after a longer press.
#[derive(Default)]
pub struct TapY { since: Option<Instant> }

impl TapY {
    pub fn step(&mut self, now: Instant, down: bool) -> bool {
        if down { self.since.get_or_insert(now); return false; }
        self.since.take().is_some_and(|since| now.saturating_duration_since(since) < TAP_LIMIT)
    }
}

/// Pure: going back to Core turns the mode off (see BACK_IN_CORE).
#[derive(Default)]
pub struct BackInCore { since: Option<Instant> }

impl BackInCore {
    pub fn step(&mut self, now: Instant, in_core: bool) -> bool {
        if !in_core { self.since = None; return false; }
        now.saturating_duration_since(*self.since.get_or_insert(now)) >= BACK_IN_CORE
    }
}

/// Pure: when to ask whose window came to the front. Core can take a moment to know a game's program after its window shows, so
/// it asks again every 0.4 s for 20 s, and not once more after the answer until another program has been in front.
#[derive(Default)]
pub struct Opened { front: u32, since: Option<Instant>, asked: Option<Instant>, done: bool,
    /// The programs that already opened with the mode on, by process and when it started.
    opened: Vec<(u32, Option<u64>)> }

impl Opened {
    /// `open`: a program of someone else's is in front, with nothing of Core's over it.
    pub fn look(&mut self, now: Instant, front: u32, open: bool) -> bool {
        if self.front != front { *self = Self { front, opened: std::mem::take(&mut self.opened), ..Self::default() }; }
        if self.done || front == 0 || !open { return false; }
        let since = *self.since.get_or_insert(now);
        if now.saturating_duration_since(since) > Duration::from_secs(20) { self.done = true; return false; }
        if self.asked.is_some_and(|at| now.saturating_duration_since(at) < Duration::from_millis(400)) { return false; }
        self.asked = Some(now);
        true
    }
    pub fn known(&mut self) { self.done = true; }

    /// The mode starts by itself once per program (`created`: when it started, as a process id is used again): one he turned
    /// it off in, or came back to from Core, doesn't get it again. True the first time.
    pub fn first(&mut self, pid: u32, created: Option<u64>) -> bool {
        if self.opened.contains(&(pid, created)) { return false; }
        if self.opened.len() >= 32 { self.opened.remove(0); }
        self.opened.push((pid, created));
        true
    }
}

/// Pure: whether the settings turn the mode on for this game when it opens.
pub fn wanted_on_open(eternal: Option<&serde_json::Value>, id: &str) -> bool {
    eternal.and_then(|eternal| eternal.get("mouseOnOpen")).and_then(|list| list.as_array())
        .is_some_and(|list| list.iter().any(|entry| entry.as_str() == Some(id)))
}

pub fn on_open(app: &tauri::AppHandle, id: &str) -> bool {
    use tauri::Manager;
    let Some(state) = app.try_state::<crate::store::AppState>() else { return false };
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    wanted_on_open(user.settings.aster.as_ref().and_then(|aster| aster.get("eternal")), id)
}

/// Pure: the ring as straight-alpha BGRA rows, `size` pixels wide: a crimson circle (#E0314A) with a soft glow, see-through inside.
pub fn ring_pixels(size: usize) -> Vec<u32> {
    let scale = size as f64 / 84.0;
    let (centre, radius, half, blur) = (size as f64 / 2.0, 28.0 * scale, 1.75 * scale, 5.0 * scale);
    (0..size * size).map(|index| {
        let (x, y) = ((index % size) as f64 + 0.5 - centre, (index / size) as f64 + 0.5 - centre);
        let away = ((x * x + y * y).sqrt() - radius).abs();
        let line = (half + 0.5 - away).clamp(0.0, 1.0);
        let glow = 0.45 * (-(away * away) / (2.0 * blur * blur)).exp();
        let alpha = (line + glow * (1.0 - line)).min(1.0);
        if alpha < 1.0 / 255.0 { 0 } else { ((alpha * 255.0).round() as u32) << 24 | 0x00E0_314A }
    }).collect()
}

/// Pure: the ring's size for a screen of this height: 84 px at 1080p, the same share of a 4K TV.
pub fn ring_size(height: i32) -> usize { ((height.max(480) * 84 + 540) / 1080).clamp(48, 256) as usize }

#[cfg(windows)]
mod ring {
    use super::*;
    use std::sync::{atomic::{AtomicBool, AtomicU64, Ordering}, OnceLock};
    use windows_sys::Win32::{
        Foundation::{HWND, POINT},
        Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST},
        UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow, DispatchMessageW, GetCursorInfo, PeekMessageW, SetWindowPos, ShowWindow,
            CURSORINFO, CURSOR_SHOWING, HWND_TOPMOST, MSG, PM_REMOVE, SWP_NOACTIVATE, SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_SHOWWINDOW,
            SW_HIDE, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP},
    };

    static RUNNING: AtomicBool = AtomicBool::new(false);
    /// When the controller loop last said the mode is on, in ms since START. The ring goes by itself when that stops.
    static SAID: AtomicU64 = AtomicU64::new(0);
    static START: OnceLock<Instant> = OnceLock::new();
    const STALE_MS: u64 = 700;

    fn clock() -> u64 { START.get_or_init(Instant::now).elapsed().as_millis() as u64 + 1 }

    /// The controller loop, every pass: whether the pad is the mouse of the program in front.
    pub(crate) fn tick(on: bool) {
        SAID.store(if on { clock() } else { 0 }, Ordering::Release);
        if !on || RUNNING.swap(true, Ordering::AcqRel) { return; }
        if std::thread::Builder::new().name("Core mouse ring".into()).spawn(|| { follow(); RUNNING.store(false, Ordering::Release); }).is_err() {
            RUNNING.store(false, Ordering::Release);
        }
    }

    pub(crate) fn on() -> bool {
        let said = SAID.load(Ordering::Acquire);
        said != 0 && clock().saturating_sub(said) < STALE_MS
    }

    /// The window belongs to this thread and goes with it: click-through, never focused, over everything.
    fn follow() {
        let mut window: Option<(HWND, usize)> = None;
        let mut shown: Option<(i32, i32)> = None;
        while on() {
            unsafe {
                let mut message: MSG = std::mem::zeroed();
                while PeekMessageW(&mut message, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 { DispatchMessageW(&message); }
                let mut cursor: CURSORINFO = std::mem::zeroed();
                cursor.cbSize = std::mem::size_of::<CURSORINFO>() as u32;
                // A game that has taken the pointer away (it turns the view with the mouse) has nothing to put a ring round.
                let at = (GetCursorInfo(&mut cursor) != 0 && cursor.flags & CURSOR_SHOWING != 0).then_some(cursor.ptScreenPos);
                match at {
                    Some(at) => {
                        let size = ring_size(screen_height(at));
                        if window.is_some_and(|(_, made)| made != size) {
                            if let Some((old, _)) = window.take() { DestroyWindow(old); }
                            shown = None;
                        }
                        if window.is_none() { window = make(size).map(|made| (made, size)); }
                        let Some((ring, _)) = window else { return };
                        if shown != Some((at.x, at.y)) {
                            let half = size as i32 / 2;
                            SetWindowPos(ring, HWND_TOPMOST, at.x - half, at.y - half, 0, 0, SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_NOSIZE | SWP_SHOWWINDOW);
                            shown = Some((at.x, at.y));
                        }
                    }
                    None => if let Some((ring, _)) = window.filter(|_| shown.take().is_some()) { ShowWindow(ring, SW_HIDE); },
                }
            }
            std::thread::sleep(Duration::from_millis(8));
        }
        if let Some((ring, _)) = window { unsafe { DestroyWindow(ring); } }
    }

    fn screen_height(at: POINT) -> i32 {
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..MONITORINFO::default() };
        if unsafe { GetMonitorInfoW(MonitorFromPoint(at, MONITOR_DEFAULTTONEAREST), &mut info) } == 0 { return 1080; }
        info.rcMonitor.bottom - info.rcMonitor.top
    }

    unsafe fn make(size: usize) -> Option<HWND> {
        let window = unsafe { CreateWindowExW(WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_TRANSPARENT,
            windows_sys::core::w!("STATIC"), std::ptr::null(), WS_POPUP, 0, 0, size as i32, size as i32, std::ptr::null_mut(),
            std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null()) };
        if window.is_null() { crate::log::warn("[core:mouse] the ring's window couldn't be made"); return None; }
        if unsafe { crate::native_cursor::upload_layer(window, size, ring_pixels(size)) } { return Some(window); }
        crate::log::warn("[core:mouse] the ring couldn't be drawn");
        unsafe { DestroyWindow(window) };
        None
    }
}
#[cfg(windows)]
pub(crate) use ring::{on, tick};

#[cfg(test)]
mod tests {
    use super::*;

    fn at(start: Instant, ms: u64) -> Instant { start + Duration::from_millis(ms) }

    #[test]
    fn holding_y_opens_the_keyboard_once_and_a_tap_is_esc() {
        let start = Instant::now();
        let mut hold = HoldY::default();
        assert!(!hold.step(at(start, 0), Some((true, false))), "a press that began before the window came doesn't count");
        assert!(!hold.step(at(start, 900), Some((true, false))));
        assert!(!hold.step(at(start, 1000), Some((false, false))));
        assert!(!hold.step(at(start, 1100), Some((true, false))));
        assert!(!hold.step(at(start, 1600), Some((true, false))));
        assert!(hold.step(at(start, 1710), Some((true, false))));
        assert!(!hold.step(at(start, 2500), Some((true, false))), "once");
        let mut tap = TapY::default();
        assert!(!tap.step(at(start, 0), true));
        assert!(tap.step(at(start, 200), false));
        assert!(!tap.step(at(start, 300), false));
        assert!(!tap.step(at(start, 1000), true));
        assert!(!tap.step(at(start, 1650), false), "the hold was the keyboard");
    }

    #[test]
    fn another_button_with_y_is_no_hold() {
        let start = Instant::now();
        let mut hold = HoldY::default();
        hold.step(start, Some((false, false)));
        assert!(!hold.step(at(start, 10), Some((true, true))));
        assert!(!hold.step(at(start, 900), Some((true, false))));
        hold.step(at(start, 950), None);
        assert!(!hold.step(at(start, 1000), Some((true, false))), "another window: it must be let go first");
    }

    #[test]
    fn core_in_front_for_a_second_turns_it_off() {
        let start = Instant::now();
        let mut back = BackInCore::default();
        assert!(!back.step(start, true));
        assert!(!back.step(at(start, 600), true));
        assert!(!back.step(at(start, 700), false), "the next launcher window came");
        assert!(!back.step(at(start, 900), true));
        assert!(back.step(at(start, 1950), true));
    }

    #[test]
    fn whose_window_it_is_is_asked_until_known_and_again_after_another() {
        let start = Instant::now();
        let mut opened = Opened::default();
        assert!(!opened.look(start, 7, false), "Warp still covers it");
        assert!(opened.look(at(start, 100), 7, true));
        assert!(!opened.look(at(start, 300), 7, true));
        assert!(opened.look(at(start, 520), 7, true));
        opened.known();
        assert!(!opened.look(at(start, 5000), 7, true));
        assert!(!opened.look(at(start, 5100), 1, false), "Core");
        assert!(opened.look(at(start, 9000), 7, true), "he came back to it");
        assert!(!opened.look(at(start, 40_000), 7, true), "never known: it stops asking");
        assert!(!opened.look(start, 0, true));
    }

    #[test]
    fn it_starts_once_per_program() {
        let start = Instant::now();
        let mut opened = Opened::default();
        assert!(opened.look(start, 7, true));
        assert!(opened.first(7, Some(100)));
        assert!(!opened.look(at(start, 100), 1, false), "Core for a moment");
        assert!(opened.look(at(start, 900), 7, true));
        assert!(!opened.first(7, Some(100)), "he turned it off there: it stays off");
        assert!(opened.first(7, Some(200)), "a later program with the same process id");
        assert!(opened.first(8, None) && !opened.first(8, None));
    }

    #[test]
    fn only_the_games_he_chose_open_with_it() {
        let eternal = serde_json::json!({ "mouseOnOpen": ["steam:10", "custom:a"] });
        assert!(wanted_on_open(Some(&eternal), "steam:10"));
        assert!(!wanted_on_open(Some(&eternal), "steam:1"));
        assert!(!wanted_on_open(Some(&serde_json::json!({})), "steam:10") && !wanted_on_open(None, "steam:10"));
    }

    #[test]
    fn the_ring_is_crimson_and_see_through_inside() {
        let size = ring_size(1080);
        assert_eq!(size, 84);
        assert_eq!(ring_size(2160), 168);
        let pixels = ring_pixels(size);
        assert_eq!(pixels.len(), size * size);
        let row = size / 2;
        assert!(pixels[row * size + size / 2] >> 24 < 8, "nothing over what he points at");
        assert_eq!(pixels[row * size + size / 2 + 28], 0xFFE0_314A);
        assert_eq!(pixels[0], 0);
    }
}
