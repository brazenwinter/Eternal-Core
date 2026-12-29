// Aster Vision, © 2026 LoZazaMastro. GPL-3.0-or-later with the terms in in-game/NOTICE.md: keep this line.
//! A game can be kept out of exclusive fullscreen (in_game.rs) only after it has lost the screen once. Left to the
//! first Control Center, every notice before that would be placed behind the game and never seen, and the first panel
//! would wait for the TV.
//!
//! So it happens once, as the game starts: Aster comes in front of it for a moment, black, as when a game changes the
//! resolution by itself, and gives it the front back. From then on the TV does not change mode any more.
//! While the launch window is still up it happens under it: the player sees the launch window, then the game.
use std::{sync::atomic::{AtomicBool, Ordering}, time::{Duration, Instant}};

use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    Graphics::Gdi::{GetStockObject, BLACK_BRUSH},
    System::LibraryLoader::GetModuleHandleW,
    UI::{HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2}, WindowsAndMessaging::*},
};

unsafe extern "system" fn blank(window: HWND, message: u32, wide: WPARAM, low: LPARAM) -> LRESULT {
    unsafe {
        if message == WM_SETCURSOR { SetCursor(std::ptr::null_mut()); return 1; }
        DefWindowProcW(window, message, wide, low)
    }
}

/// With the size of the desktop's own mode, where there is one screen: the TV goes back to it before this window can follow.
/// And the launch window it stays under.
struct Blank(HWND, (i32, i32), Option<isize>);
impl Blank {
    fn new(game: HWND, under: Option<isize>) -> Option<Self> {
        const CLASS: *const u16 = windows_sys::core::w!("Aster.Game.Turn");
        static REGISTERED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
        unsafe {
            let instance = GetModuleHandleW(std::ptr::null());
            if !*REGISTERED.get_or_init(|| RegisterClassW(&WNDCLASSW { hInstance: instance, lpszClassName: CLASS, lpfnWndProc: Some(blank),
                hbrBackground: GetStockObject(BLACK_BRUSH) as _, ..Default::default() }) != 0) { return None; }
            let window = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_TOPMOST, CLASS, std::ptr::null(), WS_POPUP, 0, 0, 0, 0, std::ptr::null_mut(), std::ptr::null_mut(), instance, std::ptr::null());
            let own = if GetSystemMetrics(SM_CMONITORS) == 1 { crate::screen_truth::modes(game).map_or((0, 0), |(_, desktop)| (desktop.width as i32, desktop.height as i32)) } else { (0, 0) };
            (!window.is_null()).then_some(Self(window, own, under))
        }
    }
    /// As large as the game's screen, which changes size while the TV changes mode.
    fn cover(&self, game: HWND) {
        let Some(screen) = crate::launch_curtain::monitor(game) else { return };
        let (width, height) = ((screen.right - screen.left).max(self.1.0), (screen.bottom - screen.top).max(self.1.1));
        // Above everything once the launch window is gone.
        let after = self.2.map(|cover| cover as HWND).filter(|cover| unsafe { IsWindowVisible(*cover) != 0 && GetWindowLongPtrW(*cover, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST != 0 }).unwrap_or(HWND_TOPMOST);
        unsafe { SetWindowPos(self.0, after, screen.left, screen.top, width, height, SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOOWNERZORDER) };
    }
    /// Until `done` or the time is up, with this window alive.
    fn until(&self, game: HWND, limit: u64, mut done: impl FnMut() -> bool) -> bool {
        let began = Instant::now();
        loop {
            if done() { return true; }
            if began.elapsed() > Duration::from_millis(limit) { return false; }
            unsafe {
                if IsWindowVisible(self.0) != 0 { self.cover(game); }
                MsgWaitForMultipleObjectsEx(0, std::ptr::null(), 15, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
                let mut message: MSG = std::mem::zeroed();
                while PeekMessageW(&mut message, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 { DispatchMessageW(&message); }
            }
        }
    }
}
impl Drop for Blank { fn drop(&mut self) { unsafe { DestroyWindow(self.0) }; } }

/// The black window is Aster's, and the player is not back in Aster: notices and Home wait for the end of it.
static BUSY: AtomicBool = AtomicBool::new(false);
pub(crate) fn busy() -> bool { BUSY.load(Ordering::Acquire) }

/// From the moment it is decided until its answer.
static UNDER_WAY: AtomicBool = AtomicBool::new(false);
pub(crate) fn under_way() -> bool { UNDER_WAY.load(Ordering::Acquire) }

struct Busy;
impl Busy { fn new() -> Self { BUSY.store(true, Ordering::Release); Self } }
impl Drop for Busy { fn drop(&mut self) { BUSY.store(false, Ordering::Release); } }

/// On a thread of its own. The answer goes back to in_game.rs, which does not ask again in this session.
pub(crate) fn take(serial: u64, game: isize, under: Option<isize>, done: impl FnOnce(Result<Duration, &'static str>) + Send + 'static) {
    UNDER_WAY.store(true, Ordering::Release);
    let started = std::thread::Builder::new().name("Aster game turn".into()).spawn(move || {
        unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        let began = Instant::now();
        done(run(serial, game as HWND, under).map(|()| began.elapsed()));
        UNDER_WAY.store(false, Ordering::Release);
    });
    if started.is_err() { UNDER_WAY.store(false, Ordering::Release); }
}

fn run(serial: u64, game: HWND, under: Option<isize>) -> Result<(), &'static str> {
    let front = || unsafe { GetForegroundWindow() };
    let state = || crate::in_game::turn(serial);
    let gone = || unsafe { IsWindow(game) } == 0;
    let blank = Blank::new(game, under).ok_or("no window")?;
    if !crate::in_game::ask_turn(serial) || !blank.until(game, 1000, || state().is_some_and(|state| state.asked == 2)) { return Err("the game did not answer"); }
    // The player may have opened something meanwhile.
    if front() != game || crate::guide::presented() { return Err("something else is in front"); }
    let _busy = Busy::new();
    blank.cover(game);
    unsafe { SetForegroundWindow(blank.0) };
    let taken = blank.until(game, 500, || front() == blank.0);
    let left = taken && blank.until(game, 4000, || gone() || state().is_none_or(|state| !state.full && state.ready != 0));
    // Closed meanwhile: nothing to wait for behind a black screen.
    if gone() { return Err("the game has closed"); }
    if left {
        // Its window takes its own size in this time, and the TV its own mode.
        blank.until(game, 200, || false);
    }
    // Given back in any case, and only if nobody else has taken it.
    if front() == blank.0 || front().is_null() {
        unsafe {
            if IsIconic(game) != 0 { ShowWindowAsync(game, SW_RESTORE); }
            SetForegroundWindow(game);
        }
    }
    if !taken { return Err("Windows did not give the front"); }
    if !left { return Err("the game did not let the screen go"); }
    if state().is_some_and(|state| state.ready < 0) { return Err("its picture has more than eight bits"); }
    let kept = blank.until(game, 3000, || state().is_none_or(|state| state.kept) || gone());
    // A moment more, for the picture that is about to show behind this window.
    if kept { blank.until(game, 250, || false); }
    if state().is_some_and(|state| state.kept) { Ok(()) } else { Err("the game did not ask for the screen again") }
}
