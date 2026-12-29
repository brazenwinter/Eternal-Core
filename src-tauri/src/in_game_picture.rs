// Aster Vision, © 2026 LoZazaMastro. GPL-3.0-or-later with the terms in in-game/NOTICE.md: keep this line.
//! A game kept out of exclusive fullscreen (in-game/screen.c) stays in a window of its own size, on a desktop that
//! keeps its own resolution. This shows that window as large as the screen.
//!
//! Windows' own compositor does it, from the picture it already has of the window: nothing is captured or copied, and
//! the game's proportions are kept. Aster's notices and its Control Center stay above it as the ordinary, sharp windows
//! they are; keyboard and pad go to the game, which is the window in front.
use std::{sync::Mutex, time::{Duration, Instant}};

use windows_sys::Win32::{
    Foundation::{HWND, POINT, RECT},
    Graphics::Dwm::DwmFlush,
    UI::{Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK},
        HiDpi::{GetDpiForWindow, SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2},
        WindowsAndMessaging::*},
};

use crate::{launch_curtain::{client, monitor, Host, Layout, Thumbnail}, native_cursor::ProjectedCursor};

/// The sessions that have a picture, and since when it has been in view without a change.
static SHOWING: Mutex<Vec<(u64, Option<Instant>)>> = Mutex::new(Vec::new());

/// Windows may hold the picture of the old size for some frames after a change: this long, and it is the right one.
const STEADY: Duration = Duration::from_millis(300);

/// Whether the player would see the game as it will stay. One that fills the screen by itself needs no picture.
pub(crate) fn steady(serial: u64, window: HWND, kept: Option<Instant>) -> bool {
    let long = |since: Option<Instant>| since.is_some_and(|since| since.elapsed() >= STEADY);
    if client(window).zip(monitor(window)).is_some_and(|(area, screen)| fills(edges(area), edges(screen))) { return long(kept); }
    long(SHOWING.lock().unwrap_or_else(|error| error.into_inner()).iter().find(|showing| showing.0 == serial).and_then(|showing| showing.1))
}

/// Who is in front of the player.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Front { Game, Panel, Above, Nobody, Other }

/// Where the picture goes. Under a window of somebody else that is there on purpose, never in its way.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Place { OverGame, UnderFront, AsItIs, Away }

fn place(front: Front, needed: bool) -> Place {
    if !needed { return Place::Away; }
    match front { Front::Game => Place::OverGame, Front::Panel | Front::Above => Place::UnderFront, Front::Nobody => Place::AsItIs, Front::Other => Place::Away }
}

/// The game's window fills the screen by itself, give or take a pixel.
fn fills(area: [i32; 4], screen: [i32; 4]) -> bool { area.iter().zip(screen).all(|(one, other)| (one - other).abs() <= 1) }

fn edges(rect: RECT) -> [i32; 4] { [rect.left, rect.top, rect.right, rect.bottom] }

fn owner(window: HWND) -> u32 {
    let mut pid = 0;
    if !window.is_null() { unsafe { GetWindowThreadProcessId(window, &mut pid) }; }
    pid
}

fn topmost(window: HWND) -> bool { unsafe { GetWindowLongPtrW(window, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST != 0 } }

fn front(game: u32, own: HWND) -> (HWND, Front) {
    let window = unsafe { GetForegroundWindow() };
    let pid = owner(window);
    (window, if window.is_null() { Front::Nobody } else if window == own { Front::Game }
        // A question of the game itself: the picture goes right under it.
        else if pid == game { Front::Above }
        // The panel is above everything from its first moment, before Aster has written down that it is there.
        else if pid == std::process::id() { if crate::guide::presented() || topmost(window) { Front::Panel } else { Front::Other } }
        else if topmost(window) { Front::Above } else if elsewhere(window, own) { Front::Nobody } else { Front::Other })
}

/// On another screen than the game: the player looks something up there, and the game stays to be seen on its own.
fn elsewhere(window: HWND, game: HWND) -> bool {
    use windows_sys::Win32::Graphics::Gdi::{MonitorFromWindow, MONITOR_DEFAULTTONEAREST};
    unsafe { MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST) != MonitorFromWindow(game, MONITOR_DEFAULTTONEAREST) }
}

/// Aster's own, and the picture Lossless Scaling makes of the game: this one stays under that, there the moment it goes.
fn of_aster(window: HWND) -> bool {
    let pid = owner(window);
    pid == std::process::id() || crate::lossless_scaling::owns(pid)
}

/// Whether the game's window is one shown larger than it is.
pub(crate) fn enlarges(window: isize) -> bool {
    let window = window as HWND;
    crate::in_game::kept_window(window)
        && client(window).zip(monitor(window)).is_some_and(|(area, screen)| !fills(edges(area), edges(screen)))
}

/// Lossless Scaling puts its picture above everything, also above a notice that was there before: back under the notices.
pub(crate) fn under_notices(picture: HWND) {
    let (mut window, mut seen, mut lowest) = (unsafe { GetTopWindow(std::ptr::null_mut()) }, false, None);
    while !window.is_null() && topmost(window) {
        if window == picture { seen = true; }
        else if seen && owner(window) == std::process::id() && unsafe { IsWindowVisible(window) } != 0 {
            let mut name = [0u16; 64];
            let long = unsafe { GetClassNameW(window, name.as_mut_ptr(), name.len() as i32) }.max(0) as usize;
            // The class of Aster's own pictures as large as the screen (launch_curtain/presentation.rs).
            if String::from_utf16_lossy(&name[..long]) != "Aster.Configuration.Screen" { lowest = Some(window); }
        }
        window = unsafe { GetWindow(window, GW_HWNDNEXT) };
    }
    if let Some(after) = lowest { unsafe { SetWindowPos(picture, after, 0, 0, 0, 0, STILL | SWP_ASYNCWINDOWPOS) }; }
}

/// Aster's own windows above everything: the notices, the pointer, the panel. The lowest of them.
fn lowest_of_aster(host: HWND) -> Option<HWND> {
    let (mut window, mut found) = (unsafe { GetTopWindow(std::ptr::null_mut()) }, None);
    while !window.is_null() && topmost(window) {
        if window != host && of_aster(window) && unsafe { IsWindowVisible(window) } != 0 { found = Some(window); }
        window = unsafe { GetWindow(window, GW_HWNDNEXT) };
    }
    found
}

/// Above the game, the taskbar and nothing of Aster's. Windows that came later than the picture stay above it.
fn stacked(host: HWND, game: HWND) -> bool {
    let (mut window, mut seen) = (unsafe { GetTopWindow(std::ptr::null_mut()) }, false);
    let taskbar = unsafe { FindWindowW(windows_sys::core::w!("Shell_TrayWnd"), std::ptr::null()) };
    while !window.is_null() {
        if window == host { seen = true; }
        else if window == game { return seen; }
        else if !seen && window == taskbar && unsafe { IsWindowVisible(window) } != 0 { return false; }
        else if seen && topmost(window) && of_aster(window) && unsafe { IsWindowVisible(window) } != 0 { return false; }
        window = unsafe { GetWindow(window, GW_HWNDNEXT) };
    }
    seen
}

const STILL: u32 = SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER;

fn raise(host: HWND, game: HWND) {
    // A game that puts itself above everything would lie over its own picture, and over the notices.
    if topmost(game) { unsafe { SetWindowPos(game, HWND_NOTOPMOST, 0, 0, 0, 0, STILL | SWP_ASYNCWINDOWPOS) }; }
    // First above everything, then under what is Aster's: a window put after one that is above everything stays so.
    let after = lowest_of_aster(host).unwrap_or(HWND_TOPMOST);
    unsafe { SetWindowPos(host, after, 0, 0, 0, 0, STILL) };
    if !topmost(host) { unsafe { SetWindowPos(host, HWND_TOPMOST, 0, 0, 0, 0, STILL) }; }
}

/// The pointers of Windows, which Aster draws or hides itself. Any other one belongs to the game.
fn windows_pointer(cursor: HCURSOR) -> bool {
    [IDC_ARROW, IDC_IBEAM, IDC_WAIT, IDC_CROSS, IDC_UPARROW, IDC_SIZENWSE, IDC_SIZENESW, IDC_SIZEWE, IDC_SIZENS, IDC_SIZEALL, IDC_NO, IDC_HAND, IDC_APPSTARTING]
        .into_iter().any(|name| unsafe { LoadCursorW(std::ptr::null_mut(), name) } == cursor)
}

unsafe extern "system" fn woken(_: HWINEVENTHOOK, _: u32, _: HWND, _: i32, _: i32, _: u32, _: u32) {}

/// Where the picture of a kept game is on its screen: the bars beside one of another shape are not part of it.
pub(crate) fn picture_area(screen: RECT, game: HWND) -> Option<RECT> { on_screen(screen, client(game)?) }

fn on_screen(screen: RECT, area: RECT) -> Option<RECT> {
    let at = Layout::fit(screen, area, None)?.destination(area);
    Some(RECT { left: screen.left + at.left, top: screen.top + at.top, right: screen.left + at.right, bottom: screen.top + at.bottom })
}

/// One picture for each session of a game, for as long as the session is kept.
pub(crate) fn show(serial: u64) {
    {
        let mut showing = SHOWING.lock().unwrap_or_else(|error| error.into_inner());
        if showing.iter().any(|other| other.0 == serial) { return; }
        showing.push((serial, None));
    }
    let done = move || SHOWING.lock().unwrap_or_else(|error| error.into_inner()).retain(|other| other.0 != serial);
    let started = std::thread::Builder::new().name("Aster game picture".into()).spawn(move || {
        unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        // A screen that has just come back after a sleep may refuse pictures for a while: some more tries, with a rest.
        let mut tries = 0;
        while let Err(why) = run(serial) {
            tries += 1;
            if tries > 8 || !crate::system::woke_lately() { crate::in_game::give_up(serial, why); break; }
            std::thread::sleep(Duration::from_secs(1));
        }
        done();
    });
    if started.is_err() { done(); crate::in_game::give_up(serial, "its picture could not start"); }
}

struct Hook(HWINEVENTHOOK);
impl Drop for Hook { fn drop(&mut self) { if !self.0.is_null() { unsafe { UnhookWinEvent(self.0) }; } } }

struct Clip(Option<[i32; 4]>);
impl Clip {
    /// The pointer of the game's small window would otherwise leave it for the desktop behind the picture.
    fn hold(&mut self, area: RECT) {
        let mut now = RECT::default();
        unsafe {
            if GetClipCursor(&mut now) == 0 { return; }
            let beyond = now.left < area.left || now.top < area.top || now.right > area.right || now.bottom > area.bottom;
            // Set here before the game changed its size.
            let old = self.0 == Some(edges(now)) && edges(now) != edges(area);
            if (beyond || old) && ClipCursor(&area) != 0 { self.0 = Some(edges(area)); }
        }
    }
    fn free(&mut self) { if self.0.take().is_some() { unsafe { ClipCursor(std::ptr::null()) }; } }
}
impl Drop for Clip { fn drop(&mut self) { self.free(); } }

fn run(serial: u64) -> Result<(), &'static str> {
    let Some(mut kept) = crate::in_game::kept(serial) else { return Ok(()) };
    // Wakes this thread the moment somebody else comes in front.
    let _hook = Hook(unsafe { SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, std::ptr::null_mut(), Some(woken), 0, 0, WINEVENT_OUTOFCONTEXT) });
    // And the moment the game's window changes size: behind it there is the desktop.
    let _size = Hook(unsafe { SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE, std::ptr::null_mut(), Some(woken), kept.pid, 0, WINEVENT_OUTOFCONTEXT) });
    let mut view: Option<(Host, Thumbnail, [i32; 4], isize)> = None;
    let (mut geometry, mut visible, mut checked, mut settled) = (None, false, Instant::now(), Instant::now());
    let mut pointer: Option<ProjectedCursor> = None;
    // Where the pointer already is: finding it there is not a movement.
    let mut now = POINT { x: 0, y: 0 };
    unsafe { GetCursorPos(&mut now) };
    let (mut clip, mut last, mut moved) = (Clip(None), (now.x, now.y), None::<Instant>);
    let (mut foreign, mut failing, mut let_go) = (None::<Instant>, None::<Instant>, false);
    let mut placed = Place::Away;
    loop {
        let window = kept.window as HWND;
        let alive = unsafe { IsWindow(window) } != 0 && owner(window) == kept.pid;
        let seen = alive && unsafe { IsWindowVisible(window) != 0 && IsIconic(window) == 0 };
        let area = if seen { client(window) } else { None };
        let screen = if seen { monitor(window) } else { None };
        // Under the launch window as well: when that goes, this is there.
        let needed = area.zip(screen).filter(|(area, screen)| !fills(edges(*area), edges(*screen)));
        // A game Aster holds still does not answer Windows, which may hide its window meanwhile: its picture stays.
        let held = visible && alive && !seen && crate::panel_hold::holds(kept.pid);
        let (in_front, who) = front(kept.pid, window);
        match (place(who, needed.is_some()), needed) {
            _ if held => {}
            (Place::Away, _) | (_, None) => {
                // A look that failed before it went away says nothing about the one when it comes back.
                failing = None;
                if visible {
                    if let Some((host, ..)) = &view { unsafe { ShowWindow(host.window(), SW_HIDE) }; }
                    if let Some(pointer) = pointer.as_mut() { pointer.hide(); }
                    clip.free();
                    visible = false;
                    crate::log::info(&format!("game picture: {} hidden reason={}", kept.id, if !alive { "the window is gone" } else if needed.is_none() { "the window fills the screen or is not shown" } else { "another program is in front" }));
                }
            }
            (to, Some((area, screen))) => {
                // Another screen, or another window of the same game: a new picture.
                if view.as_ref().is_some_and(|(_, _, edge, source)| *edge != edges(screen) || *source != kept.window) { view = None; geometry = None; visible = false; }
                if view.is_none() {
                    view = Host::new(screen).and_then(|host| Thumbnail::new(host.window(), window).map(|picture| (host, picture, edges(screen), kept.window)));
                }
                let layout = Layout::fit(screen, area, None);
                let shown = match (&view, layout) {
                    // Shown again for a moment after a change: Windows may still hold the picture of the old size.
                    (Some((_, picture, ..)), Some(layout)) => geometry == Some(edges(area)) && settled.elapsed() > Duration::from_secs(1) || picture.show(layout.destination(area)),
                    _ => false,
                };
                if !shown {
                    // Its size can change between two questions: one more look before giving up.
                    if failing.get_or_insert_with(Instant::now).elapsed() > Duration::from_millis(1500) { return Err("Windows does not show its picture"); }
                } else if let Some((host, ..)) = &view {
                    failing = None;
                    if geometry != Some(edges(area)) {
                        geometry = Some(edges(area));
                        settled = Instant::now();
                        crate::log::info(&format!("game picture: {} source={}x{} screen={}x{}", kept.id, area.right - area.left, area.bottom - area.top,
                            screen.right - screen.left, screen.bottom - screen.top));
                    }
                    if !visible {
                        let began = Instant::now();
                        unsafe { DwmFlush() };
                        // In its place before it is seen: it would come for a frame over the notices and the black window.
                        let after = if to == Place::UnderFront { in_front } else { lowest_of_aster(host.window()).unwrap_or(HWND_TOPMOST) };
                        unsafe { SetWindowPos(host.window(), after, 0, 0, 0, 0, STILL | SWP_SHOWWINDOW) };
                        if !host.show(255) { return Err("its picture could not be shown"); }
                        visible = true;
                        settled = Instant::now();
                        checked = began - Duration::from_secs(1);
                        crate::log::info(&format!("game picture: {} shown ms={}", kept.id, began.elapsed().as_millis()));
                    }
                    // At once when somebody else has come in front, or the game has come back.
                    if checked.elapsed() >= Duration::from_millis(250) || to == Place::UnderFront || to != placed {
                        checked = Instant::now();
                        placed = to;
                        match to {
                            Place::OverGame => if !stacked(host.window(), window) { raise(host.window(), window); },
                            Place::UnderFront => if unsafe { GetWindow(in_front, GW_HWNDNEXT) } != host.window() { unsafe { SetWindowPos(host.window(), in_front, 0, 0, 0, 0, STILL) }; },
                            _ => {}
                        }
                    }
                    if to == Place::OverGame {
                        let mut info: CURSORINFO = unsafe { std::mem::zeroed() };
                        info.cbSize = std::mem::size_of::<CURSORINFO>() as u32;
                        let pointing = unsafe { GetCursorInfo(&mut info) } != 0 && info.flags & CURSOR_SHOWING != 0 && !info.hCursor.is_null();
                        let POINT { x, y } = info.ptScreenPos;
                        if (x, y) != last { last = (x, y); moved = Some(Instant::now()); }
                        // Lossless Scaling draws the pointer into its own picture, where it belongs.
                        let used = pointing && !crate::lossless_scaling::shows() && moved.is_some_and(|at| at.elapsed() < Duration::from_secs(3));
                        if used && !windows_pointer(info.hCursor) {
                            if foreign.get_or_insert_with(Instant::now).elapsed() > Duration::from_secs(1) && !let_go {
                                // The picture stays until the game's window has taken its place.
                                let_go = true;
                                crate::in_game::give_up(serial, "it shows a pointer of its own");
                            }
                        } else { foreign = None; }
                        let point = layout.filter(|_| used).and_then(|layout| layout.point(info.ptScreenPos));
                        if used { clip.hold(area); }
                        match point {
                            Some((x, y)) => {
                                if pointer.is_none() { pointer = ProjectedCursor::new(unsafe { GetDpiForWindow(host.window()) }); }
                                if let Some(pointer) = pointer.as_mut() { pointer.place(x, y); }
                            }
                            None => if let Some(pointer) = pointer.as_mut() { pointer.hide(); },
                        }
                    } else {
                        if let Some(pointer) = pointer.as_mut() { pointer.hide(); }
                        clip.free();
                    }
                }
            }
        }
        if let Some(showing) = SHOWING.lock().unwrap_or_else(|error| error.into_inner()).iter_mut().find(|showing| showing.0 == serial) { showing.1 = visible.then_some(settled); }
        let quick = moved.is_some_and(|at| at.elapsed() < Duration::from_secs(1)) && visible || failing.is_some();
        unsafe {
            MsgWaitForMultipleObjectsEx(0, std::ptr::null(), if quick { 8 } else { 40 }, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
            let mut message: MSG = std::mem::zeroed();
            while PeekMessageW(&mut message, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 { DispatchMessageW(&message); }
        }
        match crate::in_game::kept(serial) { Some(now) => kept = now, None => return Ok(()) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_picture_is_over_the_game_and_never_in_the_way() {
        assert_eq!(place(Front::Game, true), Place::OverGame);
        assert_eq!((place(Front::Panel, true), place(Front::Above, true)), (Place::UnderFront, Place::UnderFront));
        assert_eq!(place(Front::Nobody, true), Place::AsItIs);
        assert_eq!(place(Front::Other, true), Place::Away);
        for front in [Front::Game, Front::Panel, Front::Above, Front::Nobody, Front::Other] { assert_eq!(place(front, false), Place::Away); }
    }

    #[test]
    fn the_picture_is_between_its_bars() {
        let screen = RECT { left: 1920, top: 0, right: 5760, bottom: 2160 };
        let at = |width, height| on_screen(screen, RECT { left: 7, top: 9, right: 7 + width, bottom: 9 + height }).map(edges);
        assert_eq!(at(640, 480), Some([2400, 0, 5280, 2160]));
        assert_eq!(at(1920, 1080), Some([1920, 0, 5760, 2160]));
        assert_eq!(at(2560, 1080), Some([1920, 270, 5760, 1890]));
    }

    #[test]
    fn a_window_larger_than_the_screen_does_not_fill_it() {
        let screen = [0, 0, 3840, 2160];
        assert!(fills([0, 0, 3840, 2160], screen) && fills([0, 1, 3839, 2160], screen));
        // Mafia III, 27 Dec: its window measures 9600x5400 on this screen.
        assert!(!fills([0, 0, 9600, 5400], screen) && !fills([0, 0, 1920, 1080], screen));
    }
}
