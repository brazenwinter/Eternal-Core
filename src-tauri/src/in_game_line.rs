// Aster Vision, © 2026 LoZazaMastro. GPL-3.0-or-later with the terms in in-game/NOTICE.md: keep this line.
//! The performance overlay (performance_overlay.rs) in a small window of Aster's own, over any game Aster does not draw
//! in: that is nearly all of them. Same place and same look as the one inside a game.
//!
//! Only over the game it belongs to, and only while that is the window in front. It takes no click and no focus.
//!
//! The graph moves at every refresh of the screen (Andrea, 28 Dec). Windows is handed its rectangle alone, and the game
//! does nothing for it.
use std::{sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex}, time::{Duration, Instant}};

use windows_sys::Win32::{
    Foundation::{HWND, POINT, RECT, SIZE},
    Graphics::{Dwm::{DwmFlush, DwmGetWindowAttribute, DWMWA_CLOAKED}, Gdi::{ClientToScreen, AC_SRC_ALPHA, AC_SRC_OVER, BLENDFUNCTION}},
    System::LibraryLoader::GetModuleHandleW,
    UI::{Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK},
        HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2}, WindowsAndMessaging::*},
};

use crate::{in_game::{ticks, Canvas}, performance_overlay::picture::{Face, Strip}};

pub(crate) struct Line { pub(crate) window: isize, pub(crate) margin: i32, pub(crate) face: Face }

/// The times of the last frames, and whether they were only counted (performance_overlay.rs, Frames).
type Frames = Arc<(Vec<i64>, bool)>;

#[derive(Default)]
struct State { wanted: Option<(u64, Arc<Line>)>, frames: Option<Frames>, version: u64, running: bool }
static STATE: Mutex<State> = Mutex::new(State { wanted: None, frames: None, version: 0, running: false });

/// How often the game's window is looked at while nothing says that it changed.
const LOOK: Duration = Duration::from_millis(100);
/// Never sooner than this after the last picture: a screen of 240 Hz is followed, a faster one at half its pace.
const SHORTEST: Duration = Duration::from_millis(3);
const REPORT: Duration = Duration::from_secs(600);
/// Another window has come in front.
static WOKEN: AtomicBool = AtomicBool::new(false);

fn state() -> std::sync::MutexGuard<'static, State> { STATE.lock().unwrap_or_else(|error| error.into_inner()) }

pub(crate) fn set(line: Line) {
    let mut state = state();
    state.version += 1;
    state.wanted = Some((state.version, Arc::new(line)));
    if state.running { return; }
    state.running = std::thread::Builder::new().name("Aster frame rate".into()).spawn(run).is_ok();
}

/// The frames of the graph, as they come.
pub(crate) fn frames(stamps: Vec<i64>, counted: bool) { state().frames = Some(Arc::new((stamps, counted))); }

pub(crate) fn clear() {
    let mut state = state();
    (state.wanted, state.frames) = (None, None);
}

/// The part of the screen the game's picture is on, also for one Aster shows larger than it is. Asked by a thread that
/// sees real pixels.
pub(crate) fn area(game: HWND) -> Option<RECT> {
    let screen = crate::launch_curtain::monitor(game)?;
    if crate::in_game::kept_window(game) { return crate::in_game_picture::picture_area(screen, game).or(Some(screen)); }
    let (mut inner, mut corner) = (RECT::default(), POINT { x: 0, y: 0 });
    if unsafe { GetClientRect(game, &mut inner) == 0 || ClientToScreen(game, &mut corner) == 0 } { return None; }
    within(screen, corner, (inner.right, inner.bottom))
}

fn within(screen: RECT, corner: POINT, size: (i32, i32)) -> Option<RECT> {
    let found = RECT { left: corner.x.max(screen.left), top: corner.y.max(screen.top),
        right: (corner.x + size.0).min(screen.right), bottom: (corner.y + size.1).min(screen.bottom) };
    // Smaller than this there is no game to be seen: a window on its way in or out.
    (found.right - found.left >= 320 && found.bottom - found.top >= 200).then_some(found)
}

/// Something over the overlay, looked at from the top of the screen down.
#[derive(Clone, Copy, PartialEq)]
enum Over { Own, Covers, Nothing }

/// After which window the overlay goes: right under what is Aster's, above the first thing that covers it. That is a game
/// that puts itself above everything, a program that shows the game's picture again on top of it, or Aster's own picture
/// of the game (in_game_picture.rs). None: it is there already. With no window to go after, above everything. The second
/// is what covers it.
fn stand<T: Copy + PartialEq>(windows: impl Iterator<Item = (T, Over)>, small: T, shown: bool) -> Option<(Option<T>, Option<T>)> {
    let mut after = None;
    for (window, over) in windows {
        if window == small { if shown { return None; } continue; }
        match over { Over::Own => after = Some(window), Over::Covers => return Some((after, Some(window))), Over::Nothing => {} }
    }
    Some((after, None))
}

fn over(window: HWND, at: RECT) -> Over {
    unsafe {
        if IsWindowVisible(window) == 0 { return Over::Nothing; }
        let (mut pid, mut place, mut cloaked) = (0, RECT::default(), 0u32);
        GetWindowThreadProcessId(window, &mut pid);
        if pid == std::process::id() {
            let mut name = [0u16; 64];
            let long = GetClassNameW(window, name.as_mut_ptr(), name.len() as i32).max(0) as usize;
            // The class of the pictures as large as the screen (launch_curtain/presentation.rs).
            if String::from_utf16_lossy(&name[..long]) != "Aster.Configuration.Screen" {
                return if GetWindowLongPtrW(window, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST != 0 { Over::Own } else { Over::Nothing };
            }
        }
        if DwmGetWindowAttribute(window, DWMWA_CLOAKED as u32, (&mut cloaked as *mut u32).cast(), 4) >= 0 && cloaked != 0 { return Over::Nothing; }
        let covers = GetWindowRect(window, &mut place) != 0 && place.left < at.right && place.top < at.bottom && place.right > at.left && place.bottom > at.top;
        if covers { Over::Covers } else { Over::Nothing }
    }
}

/// The windows from the top down. They can move while they are being looked through: never for ever.
fn from_the_top() -> impl Iterator<Item = HWND> {
    std::iter::successors(Some(unsafe { GetTopWindow(std::ptr::null_mut()) }), |window| Some(unsafe { GetWindow(*window, GW_HWNDNEXT) }))
        .take_while(|window| !window.is_null()).take(1024)
}

/// How much of a pixel is inside the rounded corners, out of 255.
fn cover(x: u32, y: u32, width: u32, height: u32, radius: u32) -> u32 {
    let inner = |at: u32, size: u32| {
        let (at, edge) = (at as f32 + 0.5, radius as f32);
        (edge - at).max(at - (size as f32 - edge)).max(0.0)
    };
    let distance = inner(x, width).hypot(inner(y, height));
    ((radius as f32 + 0.5 - distance).clamp(0.0, 1.0) * 255.0).round() as u32
}

unsafe extern "system" fn woken(_: HWINEVENTHOOK, _: u32, _: HWND, _: i32, _: i32, _: u32, _: u32) { WOKEN.store(true, Ordering::Release); }

struct Small { window: HWND, hook: HWINEVENTHOOK }
impl Drop for Small {
    fn drop(&mut self) { unsafe { if !self.hook.is_null() { UnhookWinEvent(self.hook); } DestroyWindow(self.window); } }
}
impl Small {
    fn new() -> Option<Self> {
        const CLASS: *const u16 = windows_sys::core::w!("Aster.Game.Line");
        static REGISTERED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
        unsafe {
            let instance = GetModuleHandleW(std::ptr::null());
            if !*REGISTERED.get_or_init(|| RegisterClassW(&WNDCLASSW { hInstance: instance, lpszClassName: CLASS, lpfnWndProc: Some(DefWindowProcW), ..Default::default() }) != 0) { return None; }
            let window = CreateWindowExW(WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST, CLASS, std::ptr::null(), WS_POPUP,
                0, 0, 0, 0, std::ptr::null_mut(), std::ptr::null_mut(), instance, std::ptr::null());
            if window.is_null() { return None; }
            // Gone the moment the panel or another program comes in front.
            let hook = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, std::ptr::null_mut(), Some(woken), 0, 0, WINEVENT_OUTOFCONTEXT);
            Some(Self { window, hook })
        }
    }
    /// Puts the picture on the window: all of it at a place, or only the part that moved.
    fn show(&self, canvas: &Canvas, whole: Option<(POINT, SIZE)>, part: Option<RECT>) -> bool {
        let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8 };
        let corner = POINT { x: 0, y: 0 };
        let (at, extent) = whole.as_ref().map_or((std::ptr::null(), std::ptr::null()), |(at, extent)| (&raw const *at, &raw const *extent));
        let how = UPDATELAYEREDWINDOWINFO { cbSize: size_of::<UPDATELAYEREDWINDOWINFO>() as u32, hdcDst: std::ptr::null_mut(), pptDst: at, psize: extent, hdcSrc: canvas.dc(), pptSrc: &corner,
            crKey: 0, pblend: &blend, dwFlags: ULW_ALPHA, prcDirty: part.as_ref().map_or(std::ptr::null(), |part| &raw const *part) };
        unsafe { UpdateLayeredWindowIndirect(self.window, &how) != 0 }
    }
}

/// What is on the window: kept, because between two readings only the line changes.
struct Painted { version: u64, at: (i32, i32), canvas: Canvas, strip: Option<Strip>, frames: Option<Frames> }

impl Painted {
    fn new(version: u64, face: &Face, at: (i32, i32), before: Option<Self>, frames: Option<Frames>) -> Option<Self> {
        let (width, height) = (face.width as i32, face.height as i32);
        let (canvas, strip) = before.map_or((None, None), |before| (Some(before.canvas), before.strip));
        let canvas = canvas.filter(|canvas| canvas.width() == width && canvas.pixels().len() == (width * height) as usize).or_else(|| Canvas::new(width, height))?;
        face.paint(canvas.pixels());
        round(canvas.pixels(), face.width, face.height, face.radius);
        // The same line goes on under the new words.
        let strip = strip.filter(|strip| strip.fits(face)).or_else(|| face.graph.map(|place| Strip::new(place, face.look)));
        let mut painted = Self { version, at, canvas, strip, frames: None };
        painted.draw(face, frames);
        Some(painted)
    }

    /// The line where it is now. The part of the picture that changed.
    fn draw(&mut self, face: &Face, frames: Option<Frames>) -> Option<RECT> {
        let strip = self.strip.as_mut()?;
        if let Some(frames) = frames.filter(|new| !self.frames.as_ref().is_some_and(|old| Arc::ptr_eq(old, new))) {
            strip.frames(&frames.0, frames.1);
            self.frames = Some(frames);
        }
        strip.draw(face, ticks(), self.canvas.pixels());
        let (left, top, right, bottom) = strip.place.whole();
        Some(RECT { left: left as i32, top: top as i32, right: right as i32, bottom: bottom as i32 })
    }
}

fn round(pixels: &mut [u32], width: u32, height: u32, radius: u32) {
    for y in (0..radius.min(height)).chain(height.saturating_sub(radius)..height) {
        for x in (0..radius.min(width)).chain(width.saturating_sub(radius)..width) {
            let alpha = cover(x, y, width, height, radius);
            let pixel = &mut pixels[(y * width + x) as usize];
            let channel = |shift: u32| (((*pixel >> shift & 255) * alpha + 127) / 255) << shift;
            *pixel = channel(24) | channel(16) | channel(8) | channel(0);
        }
    }
}

/// What the graph costs, for the log: the time from one refresh of the screen in which this thread works.
#[derive(Default)]
struct Cost { size: (u32, u32), pictures: u32, spent: Duration, worst: Duration, moving: Duration, last: Option<Instant> }

impl Cost {
    fn add(&mut self, size: (u32, u32), spent: Duration) {
        let now = Instant::now();
        // Standing still, behind another window, is not a slow picture.
        if let Some(gap) = self.last.replace(now).map(|last| now - last).filter(|gap| *gap < Duration::from_millis(500)) { self.moving += gap; }
        (self.size, self.pictures, self.spent, self.worst) = (size, self.pictures + 1, self.spent + spent, self.worst.max(spent));
    }
    fn report(&mut self) {
        let all = std::mem::take(self);
        if all.pictures < 60 || all.moving.is_zero() { return; }
        let (count, seconds) = (f64::from(all.pictures), all.moving.as_secs_f64());
        crate::log::info(&format!("performance overlay window: size={}x{} seconds={seconds:.0} pictures={} per_second={:.1} cost_us_mean={:.0} cost_us_worst={} core={:.2}%", all.size.0, all.size.1,
            all.pictures, count / seconds, all.spent.as_micros() as f64 / count, all.worst.as_micros(), all.spent.as_secs_f64() / seconds * 100.0));
    }
}

/// The screen's own pace. Windows answers at once when it is composing nothing: never a loop without rest.
fn next_refresh(last: &mut Instant) {
    // First the rest, then the screen: the other way round the pictures would come out of step with it.
    std::thread::sleep(SHORTEST.saturating_sub(last.elapsed()));
    if unsafe { DwmFlush() } < 0 { std::thread::sleep(Duration::from_millis(8)); }
    *last = Instant::now();
}

fn run() {
    unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    let small = Small::new();
    let (mut painted, mut visible, mut raised) = (None::<Painted>, false, Instant::now());
    let (mut screen, mut looked, mut refreshed, mut began, mut cost) = (None, None::<Instant>, Instant::now(), Instant::now(), Cost::default());
    // A window of Windows itself that nothing can be put above: tried again now and then, it may have been a game that
    // was quicker that once.
    let mut unbeaten: Option<(HWND, Instant)> = None;
    loop {
        let (wanted, frames) = {
            let mut state = state();
            if state.wanted.is_none() || small.is_none() { state.running = false; }
            (state.wanted.clone(), state.frames.clone())
        };
        let (Some((version, line)), Some(small)) = (wanted, &small) else { return cost.report() };
        if began.elapsed() > REPORT { cost.report(); began = Instant::now(); }
        let (game, face, started) = (line.window as HWND, &line.face, Instant::now());
        // The line moves many times between two looks at the game.
        let look = WOKEN.swap(false, Ordering::AcqRel) || looked.is_none_or(|at| at.elapsed() >= LOOK) || painted.as_ref().is_none_or(|painted| painted.version != version);
        if look {
            looked = Some(Instant::now());
            screen = if unsafe { GetForegroundWindow() } == game && !crate::guide::presented() && !crate::in_game_turn::busy() { area(game) } else { None };
        }
        match screen {
            Some(screen) => {
                let at = POINT { x: screen.left + line.margin, y: screen.top + line.margin };
                let extent = SIZE { cx: face.width as i32, cy: face.height as i32 };
                if painted.as_ref().is_none_or(|painted| painted.version != version || painted.at != (at.x, at.y)) {
                    painted = Painted::new(version, face, (at.x, at.y), painted.take(), frames).filter(|painted| small.show(&painted.canvas, Some((at, extent)), None));
                } else if let Some(now) = painted.as_mut().filter(|_| visible) {
                    if let Some(part) = now.draw(face, frames) {
                        if !small.show(&now.canvas, None, Some(part)) { painted = None; }
                        cost.add((face.width, face.height), started.elapsed());
                    }
                }
                let over = RECT { left: at.x, top: at.y, right: at.x + extent.cx, bottom: at.y + extent.cy };
                // Not more often: another program that does the same would be answered for ever.
                let look = look && (!visible || raised.elapsed() > Duration::from_millis(500));
                if look { raised = Instant::now(); }
                let stand = |shown: bool| stand(from_the_top().map(|window| (window, self::over(window, over))), small.window, shown);
                let next = if look && painted.is_some() { stand(visible) } else { None };
                if let Some((after, cover)) = next.filter(|(_, cover)| !visible || cover.is_none() || !unbeaten.is_some_and(|(window, at)| *cover == Some(window) && at.elapsed() < Duration::from_secs(5))) {
                    let after = after.unwrap_or(HWND_TOPMOST);
                    unsafe { SetWindowPos(small.window, after, 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW) };
                    // As it is shown again the game may be on its way up too: only a second time says it cannot be beaten.
                    let anew = !std::mem::replace(&mut visible, true);
                    unbeaten = stand(true).and_then(|(_, still)| still).filter(|still| !anew && Some(*still) == cover).map(|still| (still, Instant::now()));
                }
            }
            None => if visible { unsafe { ShowWindow(small.window, SW_HIDE) }; visible = false; },
        }
        let moving = visible && painted.as_ref().is_some_and(|painted| painted.strip.is_some());
        if moving { next_refresh(&mut refreshed); }
        unsafe {
            MsgWaitForMultipleObjectsEx(0, std::ptr::null(), if moving { 0 } else { 100 }, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
            let mut message: MSG = std::mem::zeroed();
            while PeekMessageW(&mut message, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 { DispatchMessageW(&message); }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_overlay_goes_under_aster_and_over_the_rest() {
        use Over::{Covers, Nothing, Own};
        let at = |windows: &[(u8, Over)], shown| stand(windows.iter().copied(), 9, shown);
        // 1 and 2 are Aster's notices, 5 the game, 7 another program, 9 the overlay.
        assert_eq!(at(&[(1, Own), (9, Own), (5, Covers)], true), None);
        assert_eq!(at(&[(5, Covers), (9, Own)], true), Some((None, Some(5))), "the game put itself above everything");
        assert_eq!(at(&[(1, Own), (2, Own), (7, Covers), (9, Own), (5, Covers)], true), Some((Some(2), Some(7))));
        assert_eq!(at(&[(9, Own), (1, Own), (7, Nothing), (5, Covers)], false), Some((Some(1), Some(5))), "shown again, it does not stay over a notice");
        assert_eq!(at(&[(7, Nothing)], false), Some((None, None)));
    }

    #[test]
    fn the_overlay_is_on_the_game_wherever_its_window_is() {
        let screen = RECT { left: 0, top: 0, right: 3840, bottom: 2160 };
        let place = |x, y, size| within(screen, POINT { x, y }, size).map(|area| (area.left, area.top, area.right, area.bottom));
        assert_eq!(place(0, 0, (3840, 2160)), Some((0, 0, 3840, 2160)));
        assert_eq!(place(100, 131, (1280, 720)), Some((100, 131, 1380, 851)));
        assert_eq!(place(-128, 0, (4096, 2160)), Some((0, 0, 3840, 2160)));
        assert_eq!((place(-32000, -32000, (1280, 720)), place(0, 0, (100, 40))), (None, None));
    }

    #[test]
    fn only_the_corners_are_rounded() {
        assert_eq!((cover(0, 0, 200, 60, 16), cover(199, 0, 200, 60, 16), cover(0, 59, 200, 60, 16), cover(199, 59, 200, 60, 16)), (0, 0, 0, 0));
        for (x, y) in [(100, 0), (0, 30), (199, 30), (100, 59), (16, 16), (100, 30)] { assert_eq!(cover(x, y, 200, 60, 16), 255, "{x},{y}"); }
    }
}
