//! Core 1.4.0, picture in picture (board T13Pip). A video playing in Core shrinks into a small window that
//! stays above the game in a corner and never takes the focus, so the controller stays with the game. The page
//! (src/eternal/media/pip.ts) decides what plays there; this module only places the window and listens for
//! View + Menu (touchpad + Options on a PlayStation pad) while a game is in front, when Core's page can't hear
//! the pad, to bring the video back to full screen.
//!
//! 2.0.0 (the 1.4.0 tour, boards T15Pip and T15WarpPip): the window takes the video's own shape (its picture
//! after black bars are cut away), with rounded corners and nothing else; it glides (one window that moves, so
//! the video never restarts) onto the Control Center's Player card and into the middle of Warp, and back to its
//! corner. While it plays, the game's own sound is lowered through its Windows audio session and put back after.
//!
//! 2.1.0 (the 2.0.0 tour, board T20Pip): Windows' own thin window border is switched off along with the rounded
//! corners asking for it; the window docks onto the Player card inside the Control Center's own window during games
//! (`dock`, placed from that window's client area, so its zoom and DPI count); it stays on top of everything,
//! re-asserting itself when a newer always-on-top window (a launcher's banner, Warp's curtain) covers it (`keep_on_top`,
//! `reassert`); and View + Menu again grows it to about 85% of the screen's height with its controls (`set_big`), where
//! the controller drives it over a game (`pad`) and Core Control holds the game's input meanwhile.
//!
//! 2.2.0 (the 2.1.0 tour): Core's main window is found as a window, never as a webview window (window_lookup.rs), so the
//! glides onto the Player card and into Warp's middle work while Discord's page sits in it; the keep-on-top watch answers
//! Windows' own reports of the window in front and the order of windows (SetWinEventHook), and never gives in during a
//! launch (`launching`).

use serde::Deserialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use tauri::{AppHandle, Emitter, Manager};

pub(crate) const LABEL: &str = "core-pip";
static OPEN: AtomicBool = AtomicBool::new(false);
static CHORD: AtomicBool = AtomicBool::new(false);
/// Each move gets a number; a newer one stops an older glide.
static MOVE: AtomicU64 = AtomicU64::new(0);
/// 2.1.0: the big view is up (about 85% of the screen, with its controls); over a game it takes the controller.
static BIG: AtomicBool = AtomicBool::new(false);
/// 2.1.0: each opening of the window gets a number; its keep-on-top watch ends when a newer one starts.
static KEEPER: AtomicU64 = AtomicU64::new(0);

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "kebab-case")]
pub enum Corner { TopLeft, TopRight, BottomLeft, BottomRight }

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Size { Small, Medium, Large }

impl Size {
    /// The window's share of the screen's width.
    fn share(self) -> f64 { match self { Size::Small => 0.24, Size::Medium => 0.33, Size::Large => 0.45 } }
}

/// A place on the screen, in physical pixels.
#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect { pub x: i32, pub y: i32, pub width: i32, pub height: i32 }

pub(crate) fn is_open() -> bool { OPEN.load(Ordering::Acquire) }

/// 2.1.0: the big view is up. Core Control keeps the game's input to itself meanwhile (control/mod.rs).
pub(crate) fn big() -> bool { BIG.load(Ordering::Acquire) && is_open() }

/// SDL's gamepad buttons (SDL3 numbering) the big view reads over a game.
const SOUTH: u32 = 0;
const EAST: u32 = 1;
const WEST: u32 = 2;
const LEFT_SHOULDER: u32 = 9;
const RIGHT_SHOULDER: u32 = 10;
const UP: u32 = 11;
const DOWN: u32 = 12;
const LEFT: u32 = 13;
const RIGHT: u32 = 14;
/// Holding B this long closes the video instead of shrinking it (2.3.0: the control rules' one-second hold with a ring,
/// src/eternal/controls/map.ts CONFIRM_MS).
const HOLD_B: std::time::Duration = std::time::Duration::from_millis(1000);
/// Let go of B before this and it's a press (back to the corner); between this and HOLD_B nothing happens (map.ts TAP_LIMIT_MS).
const TAP_B: std::time::Duration = std::time::Duration::from_millis(420);
/// A held D-pad repeats after this, then every `REPEAT_EVERY`.
const REPEAT_AFTER: std::time::Duration = std::time::Duration::from_millis(450);
const REPEAT_EVERY: std::time::Duration = std::time::Duration::from_millis(160);

#[derive(Default)]
struct BigPad { previous: u32, b_since: Option<std::time::Instant>, b_held: bool, repeat_at: Option<std::time::Instant> }
static BIG_PAD: std::sync::LazyLock<std::sync::Mutex<BigPad>> = std::sync::LazyLock::new(Default::default);

/// Every tick of the controller loop: View and Menu held together on any pad, and (read only while the big view is up)
/// every pad's buttons as SDL bits. While the window is up and a game is in front, the chord asks Core's page to grow
/// or shrink the video; while the big view is up over a game, A, B, X, the D-pad and LB/RB drive it (Core's page hears the
/// pad itself when Core is in front).
pub(crate) fn pad(app: &AppHandle, chord: bool, buttons: impl FnOnce() -> u32) {
    if CHORD.swap(chord, Ordering::AcqRel) != chord && chord {
        // Core 3.0.0: Home + Start (guide.rs's home_pip). 2.5.0's View + Menu was an emulator's Select + Start, kept for Core's
        // in-game menu there; Home + Start is never that, so it works over emulators too.
        if is_open() && !super::procs::core_in_front() {
            crate::log::info("pip: Home + Start over the game");
            let _ = app.emit_to("main", "core-pip-chord", ());
        }
    }
    let mut state = BIG_PAD.lock().unwrap_or_else(|e| e.into_inner());
    if !big() || chord || super::procs::core_in_front() || control_center_up() {
        *state = BigPad::default();
        return;
    }
    let now_down = buttons();
    let was = state.previous;
    state.previous = now_down;
    let pressed = |bit: u32| now_down & (1 << bit) != 0;
    let edge = |bit: u32| pressed(bit) && was & (1 << bit) == 0;
    let send = |button: &str| { let _ = app.emit_to("main", "core-pip-pad", button); };
    let now = std::time::Instant::now();
    if edge(SOUTH) { send("a"); }
    if edge(WEST) { send("x"); }
    // B: a press shrinks the video back to its corner, a hold of a second closes it; Core's page draws the ring from
    // "b-down" (2.3.0) and takes it away on "b", "b-cancel" or "hold-b".
    if pressed(EAST) {
        if state.b_since.is_none() { send("b-down"); }
        let since = *state.b_since.get_or_insert(now);
        if !state.b_held && now.duration_since(since) >= HOLD_B { state.b_held = true; send("hold-b"); }
    } else if let Some(since) = state.b_since.take() {
        if !std::mem::take(&mut state.b_held) { send(if now.duration_since(since) <= TAP_B { "b" } else { "b-cancel" }); }
    }
    // The D-pad moves along the row (left, right) and sets the volume (up, down); LB and RB skip 10 s (2.3.0). All repeat
    // while held.
    let pad_bits = [(UP, "up"), (DOWN, "down"), (LEFT, "left"), (RIGHT, "right"), (LEFT_SHOULDER, "lb"), (RIGHT_SHOULDER, "rb")];
    let mut any = false;
    for (bit, name) in pad_bits {
        if edge(bit) { send(name); state.repeat_at = Some(now + REPEAT_AFTER); }
        any |= pressed(bit);
    }
    if !any { state.repeat_at = None; }
    else if let Some(at) = state.repeat_at.filter(|at| now >= *at) {
        for (bit, name) in pad_bits { if pressed(bit) { send(name); } }
        state.repeat_at = Some(at.max(now) + REPEAT_EVERY);
    }
}

/// The Control Center is on screen (its own panel window takes the controller then).
fn control_center_up() -> bool {
    #[cfg(windows)]
    { crate::guide::presented() }
    #[cfg(not(windows))]
    { false }
}

/// The corner's rectangle for a video of `aspect` (width over height; None: 16:9) on the screen in front.
#[cfg(windows)]
fn corner_rect(corner: Corner, size: Size, aspect: Option<f64>) -> Result<Rect, String> {
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
    // The screen the game (or Core) is on; the work area keeps it clear of a taskbar on a desktop.
    let work = unsafe {
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..MONITORINFO::default() };
        if GetMonitorInfoW(MonitorFromWindow(GetForegroundWindow(), MONITOR_DEFAULTTONEAREST), &mut info) == 0 {
            return Err("No screen to show it on".to_owned());
        }
        info.rcWork
    };
    let screen_w = f64::from(work.right - work.left);
    let aspect = aspect.filter(|value| value.is_finite() && (0.3..=4.0).contains(value)).unwrap_or(16.0 / 9.0);
    let mut width = screen_w * size.share();
    let mut height = width / aspect;
    // A tall video keeps to a little more than the height a 16:9 one of the same size would have.
    let tallest = screen_w * size.share() * 9.0 / 16.0 * 1.25;
    if height > tallest { height = tallest; width = height * aspect; }
    let (width, height) = (width.round() as i32, height.round() as i32);
    let margin = (screen_w * 0.0125).round() as i32;
    let x = match corner { Corner::TopLeft | Corner::BottomLeft => work.left + margin, _ => work.right - margin - width };
    let y = match corner { Corner::TopLeft | Corner::TopRight => work.top + margin, _ => work.bottom - margin - height };
    Ok(Rect { x, y, width, height })
}

/// Opens (or moves) the window to its corner. `glide_ms` moves an open window there smoothly from where it is.
pub(crate) fn place(app: &AppHandle, corner: Corner, size: Size, aspect: Option<f64>, glide_ms: u32) -> Result<(), String> {
    #[cfg(windows)]
    {
        let target = corner_rect(corner, size, aspect)?;
        if is_open() && app.get_webview_window(LABEL).is_some() && glide_ms > 0 { return glide(app, target, glide_ms); }
        open_at(app, target)
    }
    #[cfg(not(windows))]
    { let _ = (app, corner, size, aspect, glide_ms); Err("Picture in picture needs Windows".into()) }
}

#[cfg(windows)]
fn open_at(app: &AppHandle, target: Rect) -> Result<(), String> {
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos,
        GWL_EXSTYLE, HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW};
    // Core 3.0.1: the window is made on the main thread and this waits for it, so it must never run there itself (it
    // would wait on itself: the 3.0.0 freeze). Every caller is a blocking worker; one that isn't gets an error, not a freeze.
    if std::thread::current().name() == Some("main") {
        crate::log::warn("[core:pip] asked to make the window from the main thread; refused so Core can't freeze");
        return Err("The window didn't open".to_owned());
    }
    MOVE.fetch_add(1, Ordering::AcqRel);
    let handle = app.clone();
    let (sender, receiver) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let result = (|| {
            let window = match handle.get_webview_window(LABEL) {
                Some(window) => window,
                None => {
                    let mut builder = WebviewWindowBuilder::new(&handle, LABEL, WebviewUrl::App("index.html?overlay=core-pip".into()))
                        .title("Core").visible(false).focused(false).focusable(false).decorations(false)
                        .transparent(true).resizable(false).skip_taskbar(true).shadow(false).always_on_top(true)
                        .data_directory(crate::paths::get().main_webview().to_path_buf());
                    if let Some(args) = handle.config().app.windows.iter().find(|window| window.label == "main")
                        .and_then(|window| window.additional_browser_args.as_deref()) {
                        builder = builder.additional_browser_args(args);
                    }
                    let window = builder.build().map_err(|error| format!("The window didn't open ({error})"))?;
                    if let Ok(hwnd) = window.hwnd() { round_corners(hwnd.0 as isize); }
                    window
                }
            };
            let hwnd = window.hwnd().map_err(|_| "The window didn't open".to_owned())?;
            unsafe {
                let style = GetWindowLongPtrW(hwnd.0 as _, GWL_EXSTYLE);
                SetWindowLongPtrW(hwnd.0 as _, GWL_EXSTYLE, style | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW) as isize);
                if SetWindowPos(hwnd.0 as _, HWND_TOPMOST, target.x, target.y, target.width, target.height, SWP_NOACTIVATE | SWP_SHOWWINDOW) == 0 {
                    return Err("The window couldn't be placed".to_owned());
                }
            }
            // 2.1.0: the border can come back when Windows re-creates the frame; asking again costs nothing.
            round_corners(hwnd.0 as isize);
            PIP_HWND.store(hwnd.0 as usize, Ordering::Release);
            let opening = !OPEN.swap(true, Ordering::AcqRel);
            if opening { keep_on_top(&handle, hwnd.0 as isize); }
            Ok(())
        })();
        let _ = sender.send(result);
    }).map_err(|_| "The window didn't open".to_owned())?;
    receiver.recv_timeout(std::time::Duration::from_secs(5)).map_err(|_| "The window didn't open".to_owned())?
}

/// Windows 11 rounds the window's corners itself, the mpv picture under the page included (older Windows: square).
/// 2.1.0 (the 2.0.0 tour's "white box"): a rounded window also gets Windows 11's own 1 px light border, so the
/// border's colour is set to none (older Windows refuses the attribute and draws no border anyway).
#[cfg(windows)]
fn round_corners(hwnd: isize) {
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
    /// DWMWA_COLOR_NONE: no border at all.
    const COLOR_NONE: u32 = 0xFFFF_FFFE;
    let preference = DWMWCP_ROUND;
    unsafe {
        let _ = DwmSetWindowAttribute(hwnd as _, DWMWA_WINDOW_CORNER_PREFERENCE as u32, std::ptr::from_ref(&preference).cast(),
            std::mem::size_of_val(&preference) as u32);
        let none = COLOR_NONE;
        let result = DwmSetWindowAttribute(hwnd as _, DWMWA_BORDER_COLOR as u32, std::ptr::from_ref(&none).cast(), std::mem::size_of_val(&none) as u32);
        if result != 0 { crate::log::info(&format!("pip: Windows kept its window border ({result:#x})")); }
    }
}

/// Moves the open window to `target` over `ms` milliseconds on Core's ease-out (no window: nothing to move).
/// The video keeps playing: it is the same window, only moved and resized.
pub(crate) fn glide(app: &AppHandle, target: Rect, ms: u32) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::RECT;
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowRect, SetWindowPos, HWND_TOPMOST, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE};
        if target.width < 32 || target.height < 18 { return Err("That's too small to show a video".into()); }
        let Some(window) = app.get_webview_window(LABEL) else { return Ok(()) };
        let hwnd = window.hwnd().map_err(|_| "The window isn't there".to_owned())?.0 as isize;
        let serial = MOVE.fetch_add(1, Ordering::AcqRel) + 1;
        let mut from = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        let start = if unsafe { GetWindowRect(hwnd as _, &mut from) } != 0 {
            Rect { x: from.left, y: from.top, width: from.right - from.left, height: from.bottom - from.top }
        } else { target };
        let set = move |rect: Rect| unsafe {
            SetWindowPos(hwnd as _, HWND_TOPMOST, rect.x, rect.y, rect.width, rect.height, SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
        };
        if ms == 0 || start == target { set(target); return Ok(()); }
        std::thread::Builder::new().name("core-pip-glide".into()).spawn(move || {
            let began = std::time::Instant::now();
            let total = f64::from(ms.min(3000));
            loop {
                if MOVE.load(Ordering::Acquire) != serial || !is_open() { return; }
                let t = (began.elapsed().as_secs_f64() * 1000.0 / total).min(1.0);
                // Close to Core's cubic-bezier(.16, 1, .3, 1): quick to leave, long to settle.
                let k = 1.0 - (1.0 - t).powi(5);
                let mix = |a: i32, b: i32| (f64::from(a) + (f64::from(b) - f64::from(a)) * k).round() as i32;
                set(Rect { x: mix(start.x, target.x), y: mix(start.y, target.y), width: mix(start.width, target.width), height: mix(start.height, target.height) });
                if t >= 1.0 { return; }
                std::thread::sleep(std::time::Duration::from_millis(8));
            }
        }).map_err(|_| "The window couldn't move".to_owned())?;
        Ok(())
    }
    #[cfg(not(windows))]
    { let _ = (app, target, ms); Ok(()) }
}

/// 2.1.0: onto a slot of a Core page (the Player card's), given in that page's CSS pixels with the page's own size,
/// so the window lands on it whatever the page's zoom and the screen's DPI. `label` is the window the page is in: Core's
/// main window, or the Control Center's own window over a game ("control-center").
/// 3.0.0 (B7, Q1): with `open`, a window that isn't open yet is made right at that place (the Player card's slot, or the
/// whole screen where a full-screen video was) instead of in its corner first.
pub(crate) fn dock(app: &AppHandle, label: &str, rect: CssRect, view: CssSize, ms: u32, open: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::{POINT, RECT};
        use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
        use windows_sys::Win32::UI::WindowsAndMessaging::GetClientRect;
        if !(view.width > 1.0 && view.height > 1.0) { return Err("The page has no size".into()); }
        // 2.2.0: the window itself, never asked as a webview window: once Discord's page sits in Core's main window too,
        // Tauri no longer finds "main" that way (window_lookup.rs), and every glide onto the Player card or Warp failed.
        let window = if label == "main" { super::window_lookup::main_window(app) } else { app.get_window(label) }
            .ok_or("That window isn't open")?;
        let hwnd = window.hwnd().map_err(|_| "That window isn't open".to_owned())?.0;
        let mut client = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        let mut origin = POINT { x: 0, y: 0 };
        if unsafe { GetClientRect(hwnd as _, &mut client) } == 0 || unsafe { ClientToScreen(hwnd as _, &mut origin) } == 0 {
            return Err("That window isn't on screen".into());
        }
        let sx = f64::from(client.right - client.left) / view.width;
        let sy = f64::from(client.bottom - client.top) / view.height;
        let target = Rect {
            x: origin.x + (rect.x * sx).round() as i32, y: origin.y + (rect.y * sy).round() as i32,
            width: (rect.width * sx).round() as i32, height: (rect.height * sy).round() as i32,
        };
        if open && !(is_open() && app.get_webview_window(LABEL).is_some()) {
            if target.width < 32 || target.height < 18 { return Err("That's too small to show a video".into()); }
            crate::log::info(&format!("[core:pip] window made at its place ({label}), {}x{}", target.width, target.height));
            return open_at(app, target);
        }
        glide(app, target, ms)
    }
    #[cfg(not(windows))]
    { let _ = (app, label, rect, view, ms, open); Ok(()) }
}

/// A box on a page, in its CSS pixels.
#[derive(Deserialize, Clone, Copy, Debug)]
pub struct CssRect { pub x: f64, pub y: f64, pub width: f64, pub height: f64 }
/// A page's own size, in its CSS pixels.
#[derive(Deserialize, Clone, Copy, Debug)]
pub struct CssSize { pub width: f64, pub height: f64 }

/// 2.1.0 (T20Pip): the big view, about 85% of the screen's height in the video's own shape, centred on the screen the
/// video is on; `on: false` only ends it (the page then glides the window back where it belongs).
pub(crate) fn set_big(app: &AppHandle, on: bool, aspect: Option<f64>, ms: u32) -> Result<(), String> {
    if !on { BIG.store(false, Ordering::Release); return Ok(()); }
    if !is_open() { return Err("Nothing is playing in picture in picture".into()); }
    #[cfg(windows)]
    {
        let target = big_rect(app, aspect)?;
        BIG.store(true, Ordering::Release);
        crate::log::info("pip: big view");
        glide(app, target, ms)
    }
    #[cfg(not(windows))]
    { let _ = (app, aspect, ms); Err("Picture in picture needs Windows".into()) }
}

#[cfg(windows)]
fn big_rect(app: &AppHandle, aspect: Option<f64>) -> Result<Rect, String> {
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    let hwnd = app.get_webview_window(LABEL).and_then(|window| window.hwnd().ok()).map(|hwnd| hwnd.0 as isize).ok_or("The window isn't there")?;
    let screen = unsafe {
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..MONITORINFO::default() };
        if GetMonitorInfoW(MonitorFromWindow(hwnd as _, MONITOR_DEFAULTTONEAREST), &mut info) == 0 { return Err("No screen to show it on".into()); }
        info.rcMonitor
    };
    let (screen_w, screen_h) = (f64::from(screen.right - screen.left), f64::from(screen.bottom - screen.top));
    let aspect = aspect.filter(|value| value.is_finite() && (0.3..=4.0).contains(value)).unwrap_or(16.0 / 9.0);
    let mut height = screen_h * 0.85;
    let mut width = height * aspect;
    if width > screen_w * 0.92 { width = screen_w * 0.92; height = width / aspect; }
    let (width, height) = (width.round() as i32, height.round() as i32);
    Ok(Rect { x: screen.left + (screen.right - screen.left - width) / 2, y: screen.top + (screen.bottom - screen.top - height) / 2, width, height })
}

// ---- On top of everything (2.1.0; 2.2.0 follows Windows' own reports) -----------------------------------------------

/// Another program that keeps raising itself over the video is let be after this many raises in `FIGHT_WINDOW`, except
/// during a game's launch (2.2.0): then the video never gives in, so a launcher's banner can't take it under Warp.
const FIGHT_LIMIT: u32 = 24;
const FIGHT_WINDOW: std::time::Duration = std::time::Duration::from_secs(10);
/// 2.2.0: the quickest the video goes back on top again; a report sooner than this is answered on the next tick.
const RAISE_GAP: std::time::Duration = std::time::Duration::from_millis(40);
/// 2.2.0: the keeper's tick (answers a report held back by `RAISE_GAP`), and its slow look in case one went unreported.
const TICK_MS: u32 = 50;
const LOOK_EVERY_TICKS: u32 = 10;

/// 2.2.0: Core's main window (Warp's click-through curtain is that window), for `covering`.
static MAIN_HWND: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);
/// 2.2.0: Warp's middle holds the video (the page says so with each move): a launch is on.
static WARP_STAGE: AtomicBool = AtomicBool::new(false);
/// 2.2.0: the keeper's thread, so a close (or a newer opening) ends its message loop at once.
static KEEPER_THREAD: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// 2.2.0: the page tells Rust with each move whether the video is on Warp's middle.
pub(crate) fn set_warp_stage(on: bool) { WARP_STAGE.store(on, Ordering::Release); }

/// A game is launching: Warp holds the video, Warp's curtain covers Core, or a launcher Warp covers is up.
#[cfg_attr(not(windows), allow(dead_code))]
fn launching() -> bool {
    WARP_STAGE.load(Ordering::Acquire) || crate::launch_curtain::covering_main() || super::warp_launchers::busy()
}

#[cfg(windows)]
struct Fight {
    raised: std::collections::HashMap<isize, (u32, std::time::Instant)>,
    last_raise: Option<std::time::Instant>,
    pending: bool,
    said_launch: bool,
}

#[cfg(windows)]
thread_local! {
    static FIGHT: std::cell::RefCell<Fight> = std::cell::RefCell::new(Fight {
        raised: std::collections::HashMap::new(), last_raise: None, pending: false, said_launch: false });
}

/// Looks once: if a window that should be under the video is over it, the video goes back on top (not more often than
/// `RAISE_GAP`; a look held back is done on the next tick).
#[cfg(windows)]
fn look_once() {
    let hwnd = PIP_HWND.load(Ordering::Acquire) as isize;
    if hwnd == 0 || !is_open() { return; }
    let Some(above) = covering(hwnd, MAIN_HWND.load(Ordering::Acquire)) else {
        FIGHT.with(|fight| fight.borrow_mut().pending = false);
        return;
    };
    FIGHT.with(|fight| {
        let mut fight = fight.borrow_mut();
        let now = std::time::Instant::now();
        if fight.last_raise.is_some_and(|at| now.duration_since(at) < RAISE_GAP) { fight.pending = true; return; }
        fight.pending = false;
        let launch = launching();
        let entry = fight.raised.entry(above).or_insert((0, now));
        // A window it gave in to is let be for a minute before the video tries again (never during a launch).
        let window = if entry.0 >= FIGHT_LIMIT && !launch { std::time::Duration::from_secs(60) } else { FIGHT_WINDOW };
        if now.duration_since(entry.1) > window { *entry = (0, now); }
        entry.0 = entry.0.saturating_add(1);
        let count = entry.0;
        if launch {
            if count == FIGHT_LIMIT && !fight.said_launch {
                fight.said_launch = true;
                crate::log::info(&format!("pip: a window keeps raising itself over the video during a launch ({above:#x}); the video stays on top"));
            }
        } else if count == FIGHT_LIMIT {
            crate::log::info(&format!("pip: a window keeps raising itself over the video ({above:#x}); letting it be"));
        }
        if launch || count < FIGHT_LIMIT {
            raise(hwnd);
            fight.last_raise = Some(now);
        }
        if !launch { fight.said_launch = false; }
    });
}

/// Windows' report that the window in front changed, a window showed, or the order of windows changed.
#[cfg(windows)]
unsafe extern "system" fn order_changed(_hook: windows_sys::Win32::UI::Accessibility::HWINEVENTHOOK, event: u32,
    window: windows_sys::Win32::Foundation::HWND, object: i32, child: i32, _thread: u32, _time: u32) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{EVENT_OBJECT_SHOW, OBJID_WINDOW};
    // A shown window counts only for a whole window (not a caret or a menu item inside one).
    if event == EVENT_OBJECT_SHOW && (object != OBJID_WINDOW || child != 0) { return; }
    if window as isize == PIP_HWND.load(Ordering::Acquire) as isize && event != EVENT_OBJECT_SHOW { return; }
    look_once();
}

/// While the window is open: whenever another always-on-top window that can be seen (a launcher's banner, Warp's
/// curtain, the Control Center's window) comes in front of it where they overlap, it goes back on top, without taking
/// the focus. Windows that only draw over everything and take no clicks (Core's capture pill, FPS overlays) are left above.
/// 2.2.0 (the 2.1.0 tour: the video went under a launcher during a launch): it answers Windows' own reports of the window
/// in front and of the order of windows changing (SetWinEventHook), at once, instead of looking every 150 ms, and it
/// never gives in while a game launches.
#[cfg(windows)]
fn keep_on_top(app: &AppHandle, _hwnd: isize) {
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetMessageW, KillTimer, PostThreadMessageW, SetTimer, EVENT_OBJECT_REORDER,
        EVENT_OBJECT_SHOW, EVENT_SYSTEM_FOREGROUND, MSG, WINEVENT_OUTOFCONTEXT, WM_QUIT, WM_TIMER};
    let serial = KEEPER.fetch_add(1, Ordering::AcqRel) + 1;
    let previous = KEEPER_THREAD.swap(0, Ordering::AcqRel);
    if previous != 0 { unsafe { PostThreadMessageW(previous, WM_QUIT, 0, 0) }; }
    let main = super::window_lookup::main_window(app).and_then(|window| window.hwnd().ok()).map_or(0, |hwnd| hwnd.0 as isize);
    if main == 0 { crate::log::warn("pip: Core's own window wasn't found; Warp's curtain may cover the video"); }
    MAIN_HWND.store(main, Ordering::Release);
    let _ = std::thread::Builder::new().name("core-pip-top".into()).spawn(move || unsafe {
        KEEPER_THREAD.store(GetCurrentThreadId(), Ordering::Release);
        let hooks = [(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND), (EVENT_OBJECT_SHOW, EVENT_OBJECT_SHOW),
            (EVENT_OBJECT_REORDER, EVENT_OBJECT_REORDER)]
            .map(|(first, last)| SetWinEventHook(first, last, std::ptr::null_mut(), Some(order_changed), 0, 0, WINEVENT_OUTOFCONTEXT));
        if hooks.iter().all(|hook| hook.is_null()) { crate::log::warn("pip: Windows' window reports unavailable; looking every half second"); }
        let timer = SetTimer(std::ptr::null_mut(), 0, TICK_MS, None);
        look_once();
        let mut ticks = 0u32;
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            if !is_open() || KEEPER.load(Ordering::Acquire) != serial { break; }
            if msg.message == WM_TIMER {
                ticks = ticks.wrapping_add(1);
                let pending = FIGHT.with(|fight| fight.borrow().pending);
                if pending || ticks % LOOK_EVERY_TICKS == 0 { look_once(); }
            }
        }
        if timer != 0 { KillTimer(std::ptr::null_mut(), timer); }
        for hook in hooks { if !hook.is_null() { UnhookWinEvent(hook); } }
        let _ = KEEPER_THREAD.compare_exchange(GetCurrentThreadId(), 0, Ordering::AcqRel, Ordering::Acquire);
    });
}
#[cfg(not(windows))]
fn keep_on_top(_: &AppHandle, _: isize) {}

/// 2.2.0: ends the keeper's message loop now (the window closed).
fn stop_keeper() {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{PostThreadMessageW, WM_QUIT};
        let thread = KEEPER_THREAD.swap(0, Ordering::AcqRel);
        if thread != 0 { unsafe { PostThreadMessageW(thread, WM_QUIT, 0, 0) }; }
    }
}

/// Puts the window back on top now (Warp's curtain calls this right after raising itself).
pub(crate) fn reassert() {
    #[cfg(windows)]
    {
        if !is_open() { return; }
        let hwnd = PIP_HWND.load(Ordering::Acquire);
        if hwnd != 0 { raise(hwnd as isize); }
    }
}
static PIP_HWND: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

#[cfg(windows)]
fn raise(hwnd: isize) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos, HWND_TOPMOST, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOOWNERZORDER, SWP_NOSIZE};
    unsafe { SetWindowPos(hwnd as _, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS) };
}

/// The first window above ours that should be under it, if any.
#[cfg(windows)]
fn covering(hwnd: isize, main: isize) -> Option<isize> {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindow, GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId, IsIconic,
        IsWindowVisible, GWL_EXSTYLE, GW_HWNDPREV, WS_EX_TOPMOST, WS_EX_TRANSPARENT};
    let mut ours = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    if unsafe { GetWindowRect(hwnd as _, &mut ours) } == 0 { return None; }
    let me = std::process::id();
    let mut above = unsafe { GetWindow(hwnd as _, GW_HWNDPREV) };
    let mut steps = 0;
    while !above.is_null() && steps < 256 {
        steps += 1;
        let current = above;
        above = unsafe { GetWindow(current, GW_HWNDPREV) };
        let style = unsafe { GetWindowLongPtrW(current, GWL_EXSTYLE) };
        if style & WS_EX_TOPMOST as isize == 0 { continue; }
        if unsafe { IsWindowVisible(current) } == 0 || unsafe { IsIconic(current) } != 0 { continue; }
        let mut cloaked = 0u32;
        let read = unsafe { DwmGetWindowAttribute(current, DWMWA_CLOAKED as u32, std::ptr::from_mut(&mut cloaked).cast(), 4) };
        if read == 0 && cloaked != 0 { continue; }
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(current, &mut pid) };
        let click_through = style & WS_EX_TRANSPARENT as isize != 0;
        // Core's main window (Warp's curtain is the main window made click-through) goes under; Core's other
        // click-through windows (the REC pill, the FPS overlay) stay above, as do other programs' overlays.
        if click_through && !(pid == me && current as isize == main) { continue; }
        let mut theirs = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        if unsafe { GetWindowRect(current, &mut theirs) } == 0 { continue; }
        let overlap = theirs.left < ours.right && ours.left < theirs.right && theirs.top < ours.bottom && ours.top < theirs.bottom;
        if overlap && theirs.right - theirs.left > 8 && theirs.bottom - theirs.top > 8 { return Some(current as isize); }
    }
    None
}

/// Takes the window away (its page has already stopped the video); with `front`, Core comes back in front for
/// the video to carry on full screen.
pub(crate) fn close(app: &AppHandle, front: bool) {
    OPEN.store(false, Ordering::Release);
    BIG.store(false, Ordering::Release);
    KEEPER.fetch_add(1, Ordering::AcqRel);
    stop_keeper();
    WARP_STAGE.store(false, Ordering::Release);
    MOVE.fetch_add(1, Ordering::AcqRel);
    duck(false, Vec::new());
    if let Some(window) = app.get_webview_window(LABEL) { let _ = window.destroy(); }
    if front { crate::launcher::to_front(app); }
}

// ---- The game's sound, lower while the video plays ------------------------------------------------------------------

/// The game keeps this share of its own level while picture in picture plays.
const DUCKED: f32 = 0.3;

#[derive(Default)]
struct Duck {
    on: bool,
    serial: u64,
    /// Folders of the games running (lower case), from the page's library.
    dirs: Vec<String>,
    /// Per process: its level before, and the level Core set.
    lowered: std::collections::HashMap<u32, (f32, f32)>,
}
static DUCK: std::sync::LazyLock<std::sync::Mutex<Duck>> = std::sync::LazyLock::new(Default::default);

fn duck_state<T>(read: impl FnOnce(&mut Duck) -> T) -> T { read(&mut DUCK.lock().unwrap_or_else(|e| e.into_inner())) }

/// On: the game's sound (any process from the folders of the games running, and the program in front unless it's
/// Core) goes down to under a third, and a game that starts making sound later (one launching behind Warp) follows.
/// Off: each goes back to the level it had, unless it was changed in the meantime (the mixer's level wins).
pub(crate) fn duck(on: bool, dirs: Vec<String>) {
    let serial = duck_state(|duck| {
        let was = duck.on;
        duck.on = on;
        if on {
            duck.dirs = dirs.into_iter().map(|dir| dir.trim_end_matches(['\\', '/']).to_lowercase()).filter(|dir| dir.len() > 3).collect();
        }
        // Turning it on again only refreshes the folders: the running watch carries on.
        if !(on && was) { duck.serial += 1; }
        if on && was { None } else { Some(duck.serial) }
    });
    if !on {
        let lowered: Vec<(u32, (f32, f32))> = duck_state(|duck| duck.lowered.drain().collect());
        if lowered.is_empty() { return; }
        std::thread::spawn(move || {
            let now = super::mixer::app_sessions();
            for (pid, (before, set)) in lowered {
                let current = now.iter().find(|session| session.pid == pid).map(|session| session.level);
                if current.is_some_and(|level| (level - set).abs() < 0.02) { super::mixer::set_pid_volume(pid, before); }
            }
            crate::log::info("pip: the game's sound is back");
        });
        return;
    }
    let Some(serial) = serial else { return };
    let _ = std::thread::Builder::new().name("core-pip-duck".into()).spawn(move || {
        while duck_state(|duck| duck.on && duck.serial == serial) {
            lower_new_sessions();
            std::thread::sleep(std::time::Duration::from_millis(1500));
        }
    });
}

fn lower_new_sessions() {
    let front = super::procs::foreground_pid().filter(|&pid| pid != std::process::id());
    let dirs = duck_state(|duck| duck.dirs.clone());
    for session in super::mixer::app_sessions() {
        if session.core { continue; }
        let path = session.path.as_ref().map(|path| path.to_string_lossy().to_lowercase());
        let game = Some(session.pid) == front
            || path.as_deref().is_some_and(|path| dirs.iter().any(|dir| path.starts_with(dir.as_str()) && path[dir.len()..].starts_with(['\\', '/'])));
        if !game { continue; }
        let fresh = duck_state(|duck| duck.on && !duck.lowered.contains_key(&session.pid));
        if !fresh { continue; }
        let set = session.level * DUCKED;
        super::mixer::set_pid_volume(session.pid, set);
        duck_state(|duck| { duck.lowered.insert(session.pid, (session.level, set)); });
        crate::log::info(&format!("pip: lowered process {} to {:.0}%", session.pid, set * 100.0));
    }
}
