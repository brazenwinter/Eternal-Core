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
/// 3.3.0 (W1, his 3.2.0 tour: "the podcast PIP showed an empty window for 1.2 s"): a new window waits hidden at its place
/// until its page has the video's first frame (`reveal`), or `REVEAL_WAIT_MS` at most.
static SHOWN: AtomicBool = AtomicBool::new(true);
/// When the hidden window was placed (ms since Core started), for the log line.
static PLACED_MS: AtomicU64 = AtomicU64::new(0);
/// 3.3.0 (W1): a glide asked for while the window was still hidden; it runs once the window shows.
static PENDING: std::sync::Mutex<Option<(Rect, u32)>> = std::sync::Mutex::new(None);
/// 3.3.0 (W1): the longest a new window stays hidden waiting for its first frame.
const REVEAL_WAIT_MS: u64 = 2500;

fn since_start_ms() -> u64 {
    static START: std::sync::LazyLock<std::time::Instant> = std::sync::LazyLock::new(std::time::Instant::now);
    START.elapsed().as_millis() as u64
}

// ---- 3.4.0 (his 3.3.0 tour 1, 3 and 7; the 12:22 AM freeze): every window step on one worker, in the order asked ------
//
// 3.3.0 ran pip_big, pip_glide, pip_close and pip_duck as plain commands, so they ran ON the main thread inside the page's
// call: a resize or a close of the window sent its messages straight back into the main thread while it was still in the
// page's call (his 3.3.0 log: the main thread waiting on a lock inside a window message, two big-view freezes and the
// 12:22 AM one). pip_place and pip_dock were async but ran side by side, so a close could pass an open still on its way
// and leave a hidden window behind it. Now every step goes through this one thread, one after another, and the main
// thread only ever handles the window's messages at its own pace.

type Job = Box<dyn FnOnce() + Send + 'static>;
static QUEUE: std::sync::OnceLock<std::sync::Mutex<std::sync::mpsc::Sender<Job>>> = std::sync::OnceLock::new();

fn queue() -> &'static std::sync::Mutex<std::sync::mpsc::Sender<Job>> {
    QUEUE.get_or_init(|| {
        let (sender, receiver) = std::sync::mpsc::channel::<Job>();
        let _ = std::thread::Builder::new().name("core-pip-steps".into()).spawn(move || { for job in receiver { job(); } });
        std::sync::Mutex::new(sender)
    })
}

/// Runs one window step on picture in picture's own worker, after the steps asked before it, and waits for it without
/// holding any thread (the page's commands are async and call this).
pub(crate) async fn serial<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    let job: Job = Box::new(move || { let _ = send.send(work()); });
    queue().lock().unwrap_or_else(|e| e.into_inner()).send(job).map_err(|_| "The window couldn't move".to_owned())?;
    receive.await.map_err(|_| "The window couldn't move".to_owned())
}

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

/// 3.3.0 (W2): a place he chose with Home + the left stick, as shares of the free room across and down the screen's work
/// area (0: against the left or top margin, 1: against the right or bottom one), so it holds at any size.
#[derive(Deserialize, serde::Serialize, Clone, Copy, Debug, PartialEq)]
pub struct Spot { pub x: f64, pub y: f64 }

/// 3.3.0 (W2): a screen's work area, in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Area { pub left: i32, pub top: i32, pub right: i32, pub bottom: i32 }

impl Area {
    fn margin(self) -> i32 { (f64::from(self.right - self.left) * 0.0125).round() as i32 }
    /// The window's top-left corner for `spot` at this size.
    pub fn at(self, spot: Spot, width: i32, height: i32) -> (i32, i32) {
        let margin = self.margin();
        let room_x = f64::from((self.right - self.left - 2 * margin - width).max(0));
        let room_y = f64::from((self.bottom - self.top - 2 * margin - height).max(0));
        (self.left + margin + (room_x * spot.x.clamp(0.0, 1.0)).round() as i32, self.top + margin + (room_y * spot.y.clamp(0.0, 1.0)).round() as i32)
    }
    /// Where a window that was moved freely settles when Home is let go: against each edge it is near (within 8 % of the
    /// screen's width of it), else where it was; and the spot that place is.
    pub fn snap(self, rect: Rect) -> (Rect, Spot) {
        let margin = self.margin();
        let near = (f64::from(self.right - self.left) * 0.08).round() as i32;
        let (left, top) = (self.left + margin, self.top + margin);
        let (right, bottom) = (self.right - margin - rect.width, self.bottom - margin - rect.height);
        let mut x = rect.x.clamp(left, right.max(left));
        let mut y = rect.y.clamp(top, bottom.max(top));
        if x - left < near { x = left } else if right - x < near { x = right }
        if y - top < near { y = top } else if bottom - y < near { y = bottom }
        let share = |at: i32, low: i32, high: i32| if high > low { f64::from(at - low) / f64::from(high - low) } else { 0.0 };
        (Rect { x, y, ..rect }, Spot { x: share(x, left, right), y: share(y, top, bottom) })
    }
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
fn corner_rect(corner: Corner, size: Size, aspect: Option<f64>, spot: Option<Spot>) -> Result<Rect, String> {
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFO};
    use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
    // 3.3.0: the screen chosen for Core and games, else the one the game (or Core) is on; the work area keeps it clear of a taskbar on a desktop.
    let work = unsafe {
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..MONITORINFO::default() };
        if GetMonitorInfoW(crate::eternal::screen_choice::monitor_for(GetForegroundWindow()), &mut info) == 0 {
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
    // 3.3.0 (W2): a place he chose with Home + the left stick, at this size.
    if let Some(spot) = spot {
        let (x, y) = Area { left: work.left, top: work.top, right: work.right, bottom: work.bottom }.at(spot, width, height);
        return Ok(Rect { x, y, width, height });
    }
    let x = match corner { Corner::TopLeft | Corner::BottomLeft => work.left + margin, _ => work.right - margin - width };
    let y = match corner { Corner::TopLeft | Corner::TopRight => work.top + margin, _ => work.bottom - margin - height };
    Ok(Rect { x, y, width, height })
}

/// 3.3.0 (W2): the work area of the screen picture in picture is on.
#[cfg(windows)]
fn area_of(hwnd: isize) -> Option<Area> {
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    unsafe {
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..MONITORINFO::default() };
        if GetMonitorInfoW(MonitorFromWindow(hwnd as _, MONITOR_DEFAULTTONEAREST), &mut info) == 0 { return None; }
        let work = info.rcWork;
        Some(Area { left: work.left, top: work.top, right: work.right, bottom: work.bottom })
    }
}

/// Opens (or moves) the window to its corner. `glide_ms` moves an open window there smoothly from where it is.
pub(crate) fn place(app: &AppHandle, corner: Corner, size: Size, aspect: Option<f64>, glide_ms: u32, spot: Option<Spot>) -> Result<(), String> {
    #[cfg(windows)]
    {
        let target = corner_rect(corner, size, aspect, spot)?;
        if is_open() && app.get_webview_window(LABEL).is_some() && glide_ms > 0 { return glide(app, target, glide_ms); }
        open_at(app, target)
    }
    #[cfg(not(windows))]
    { let _ = (app, corner, size, aspect, glide_ms, spot); Err("Picture in picture needs Windows".into()) }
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
    // 3.4.0 (tour 7): a player left from a window that went before its video started would be reused by the plugin for a
    // new window (it skips a window name it already has), and the next video opened empty.
    if app.get_webview_window(LABEL).is_none() { end_player(app, "a new window"); }
    let handle = app.clone();
    let (sender, receiver) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let result = (|| {
            let mut made = false;
            let window = match handle.get_webview_window(LABEL) {
                Some(window) => window,
                None => {
                    made = true;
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
            // 3.3.0 (W1): a new window is placed at its final size and waits there hidden for its first frame.
            if made {
                SHOWN.store(false, Ordering::Release);
                PLACED_MS.store(since_start_ms(), Ordering::Release);
                *PENDING.lock().unwrap_or_else(|e| e.into_inner()) = None;
            }
            let show = if SHOWN.load(Ordering::Acquire) { SWP_SHOWWINDOW } else { 0 };
            unsafe {
                let style = GetWindowLongPtrW(hwnd.0 as _, GWL_EXSTYLE);
                SetWindowLongPtrW(hwnd.0 as _, GWL_EXSTYLE, style | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW) as isize);
                if SetWindowPos(hwnd.0 as _, HWND_TOPMOST, target.x, target.y, target.width, target.height, SWP_NOACTIVATE | show) == 0 {
                    return Err("The window couldn't be placed".to_owned());
                }
            }
            // 2.1.0: the border can come back when Windows re-creates the frame; asking again costs nothing.
            round_corners(hwnd.0 as isize);
            PIP_HWND.store(hwnd.0 as usize, Ordering::Release);
            let opening = !OPEN.swap(true, Ordering::AcqRel);
            if opening { keep_on_top(&handle, hwnd.0 as isize); }
            if made { reveal_later(&handle); }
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
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowRect, SetWindowPos, HWND_TOPMOST, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOSIZE};
        if target.width < 32 || target.height < 18 { return Err("That's too small to show a video".into()); }
        let Some(window) = app.get_webview_window(LABEL) else { return Ok(()) };
        let hwnd = window.hwnd().map_err(|_| "The window isn't there".to_owned())?.0 as isize;
        // 3.3.0 (W1): a window still waiting for its first frame keeps its place; the glide runs once it shows.
        if !SHOWN.load(Ordering::Acquire) && ms > 0 {
            MOVE.fetch_add(1, Ordering::AcqRel);
            *PENDING.lock().unwrap_or_else(|e| e.into_inner()) = Some((target, ms));
            return Ok(());
        }
        let serial = MOVE.fetch_add(1, Ordering::AcqRel) + 1;
        let mut from = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        let start = if unsafe { GetWindowRect(hwnd as _, &mut from) } != 0 {
            Rect { x: from.left, y: from.top, width: from.right - from.left, height: from.bottom - from.top }
        } else { target };
        let set = move |rect: Rect| unsafe {
            SetWindowPos(hwnd as _, HWND_TOPMOST, rect.x, rect.y, rect.width, rect.height, SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
        };
        if ms == 0 || start == target { set(target); return Ok(()); }
        // 3.3.0 (W1, "the glide resizes the native window every 8 ms, which stutters"): the size is set once, where the
        // window is (see `glide_start`), and only the place glides after that, which Windows moves without a redraw.
        let from = glide_start(start, target);
        if from.width != start.width || from.height != start.height { set(from); }
        let slide = move |x: i32, y: i32| unsafe {
            SetWindowPos(hwnd as _, HWND_TOPMOST, x, y, 0, 0, SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS | SWP_NOSIZE);
        };
        std::thread::Builder::new().name("core-pip-glide".into()).spawn(move || {
            let began = std::time::Instant::now();
            let total = f64::from(ms.min(3000));
            loop {
                if MOVE.load(Ordering::Acquire) != serial || !is_open() { return; }
                let t = (began.elapsed().as_secs_f64() * 1000.0 / total).min(1.0);
                let (x, y) = glide_point(from, target, t);
                slide(x, y);
                if t >= 1.0 { set(target); return; }
                std::thread::sleep(std::time::Duration::from_millis(8));
            }
        }).map_err(|_| "The window couldn't move".to_owned())?;
        Ok(())
    }
    #[cfg(not(windows))]
    { let _ = (app, target, ms); Ok(()) }
}

/// 3.3.0 (W1): where a glide starts once the window has its final size: centred where the window was, kept inside the
/// box both places cover (so a window growing from a corner doesn't start half off the screen).
pub(crate) fn glide_start(start: Rect, target: Rect) -> Rect {
    let (width, height) = (target.width, target.height);
    let left = start.x.min(target.x);
    let top = start.y.min(target.y);
    let right = (start.x + start.width).max(target.x + target.width);
    let bottom = (start.y + start.height).max(target.y + target.height);
    let x = (start.x + start.width / 2 - width / 2).clamp(left, (right - width).max(left));
    let y = (start.y + start.height / 2 - height / 2).clamp(top, (bottom - height).max(top));
    Rect { x, y, width, height }
}

/// 3.3.0 (W1): the place at `t` (0 to 1) of a glide, on a curve close to Core's cubic-bezier(.16, 1, .3, 1): quick to
/// leave, long to settle.
pub(crate) fn glide_point(from: Rect, to: Rect, t: f64) -> (i32, i32) {
    let k = 1.0 - (1.0 - t.clamp(0.0, 1.0)).powi(5);
    let mix = |a: i32, b: i32| (f64::from(a) + (f64::from(b) - f64::from(a)) * k).round() as i32;
    (mix(from.x, to.x), mix(from.y, to.y))
}

/// 3.3.0 (W1): shows the window that waited hidden for its first frame (`why` goes in the log), then runs a glide asked
/// for meanwhile. The page plays its own entrance when it hears "core-pip-revealed".
pub(crate) fn reveal(app: &AppHandle, why: &str) {
    if SHOWN.swap(true, Ordering::AcqRel) || !is_open() { return; }
    let Some(window) = app.get_webview_window(LABEL) else { return };
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos, ShowWindowAsync, HWND_TOPMOST, SWP_ASYNCWINDOWPOS,
            SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_SHOWNOACTIVATE};
        unsafe {
            ShowWindowAsync(hwnd.0 as _, SW_SHOWNOACTIVATE);
            SetWindowPos(hwnd.0 as _, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS);
        }
    }
    let waited = since_start_ms().saturating_sub(PLACED_MS.load(Ordering::Acquire));
    crate::log::info(&format!("[core:pip] window shown {waited} ms after it was placed ({why})"));
    let _ = window.emit_to(LABEL, "core-pip-revealed", ());
    let pending = PENDING.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some((target, ms)) = pending { let _ = glide(app, target, ms); }
}

/// 3.3.0 (W1): a window whose first frame never comes still shows after `REVEAL_WAIT_MS`.
fn reveal_later(app: &AppHandle) {
    let app = app.clone();
    let opening = KEEPER.load(Ordering::Acquire);
    let _ = std::thread::Builder::new().name("core-pip-reveal".into()).spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(REVEAL_WAIT_MS));
        if KEEPER.load(Ordering::Acquire) == opening { reveal(&app, "no first frame after 2.5 s; shown anyway"); }
    });
}

/// 3.3.0 (W2, his 3.2.0 tour: "Home + stick moves and resizes PIP outside games"; board Tour32Pip): outside a game, while
/// Home is held, the left stick moves the window freely (faster the further it's pushed) and the right stick, pushed up or
/// down, makes it a size larger or smaller. A thin outline shows while it moves; when Home is let go it settles against
/// the edges it's near, and the page keeps that place for Home (eternal.pipSpot). guide.rs calls `step` every frame.
#[derive(Default)]
pub(crate) struct StickMove {
    /// Home + a stick is moving the window now.
    on: bool,
    /// The window's place as it moves (fractions of pixels kept between frames).
    at: Option<(f64, f64)>,
    last: Option<std::time::Instant>,
    /// The right stick sized the window and must come back to rest before it sizes it again.
    sized: bool,
}

/// The stick's dead zone and the speed at full push (a share of the screen's width per second).
const STICK_DEAD: f64 = 0.24;
const STICK_SPEED: f64 = 0.9;

/// 3.3.0 (W2): how far the window goes this frame for a stick at (x, y) (each -1 to 1), over `dt` seconds on a screen
/// `screen_w` pixels wide: nothing inside the dead zone, then faster the further it's pushed.
pub(crate) fn stick_step(x: f64, y: f64, dt: f64, screen_w: f64) -> (f64, f64) {
    let push = x.hypot(y);
    if push <= STICK_DEAD { return (0.0, 0.0); }
    let strength = ((push.min(1.0) - STICK_DEAD) / (1.0 - STICK_DEAD)).powf(1.6);
    let speed = screen_w * STICK_SPEED * strength * dt.clamp(0.0, 0.05);
    (x / push * speed, y / push * speed)
}

impl StickMove {
    /// One frame. `held`: Home is held outside a game; `armed`: each stick has been at rest since Home went down. Returns
    /// whether a stick did something (the Home press then counts as a chord, not a tap).
    pub(crate) fn step(&mut self, app: &AppHandle, held: bool, armed: (bool, bool), left: (i16, i16), right: (i16, i16)) -> bool {
        let now = std::time::Instant::now();
        let ready = held && is_open() && !big() && SHOWN.load(Ordering::Acquire);
        if !ready {
            if self.on { self.finish(app); }
            self.sized = false;
            self.last = None;
            return false;
        }
        let dt = self.last.map_or(0.0, |last| now.saturating_duration_since(last).as_secs_f64());
        self.last = Some(now);
        let unit = |value: i16| (f64::from(value) / 32767.0).clamp(-1.0, 1.0);
        let mut used = false;
        // The right stick: up a size, down a size (once per push).
        let (_, ry) = (unit(right.0), unit(right.1));
        if armed.1 && !self.sized && ry.abs() > 0.6 {
            self.sized = true;
            used = true;
            let spot = self.spot_now(app);
            let _ = app.emit_to("main", "core-pip-stick", serde_json::json!({ "phase": "size", "by": if ry < 0.0 { 1 } else { -1 }, "spot": spot }));
        } else if ry.abs() < 0.3 { self.sized = false; }
        // The left stick: a free move.
        let (lx, ly) = (unit(left.0), unit(left.1));
        if armed.0 && lx.hypot(ly) > STICK_DEAD {
            used = true;
            self.slide(app, lx, ly, dt);
        }
        used || self.on
    }

    #[cfg(windows)]
    fn slide(&mut self, app: &AppHandle, x: f64, y: f64, dt: f64) {
        use windows_sys::Win32::Foundation::RECT;
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowRect, SetWindowPos, HWND_TOPMOST, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOSIZE};
        let Some(hwnd) = app.get_webview_window(LABEL).and_then(|window| window.hwnd().ok()).map(|hwnd| hwnd.0 as isize) else { return };
        let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        if unsafe { GetWindowRect(hwnd as _, &mut rect) } == 0 { return; }
        let Some(area) = area_of(hwnd) else { return };
        if !self.on {
            self.on = true;
            MOVE.fetch_add(1, Ordering::AcqRel); // any glide under way stops
            let _ = app.emit_to(LABEL, "core-pip-moving", true);
            crate::log::info("[core:pip] Home + left stick: moving");
        }
        let (width, height) = (rect.right - rect.left, rect.bottom - rect.top);
        let (dx, dy) = stick_step(x, y, dt, f64::from(area.right - area.left));
        let (mut fx, mut fy) = self.at.unwrap_or((f64::from(rect.left), f64::from(rect.top)));
        // 3.4.0 (tour 7): a window larger than its screen's free room has no room to move in; f64::clamp panics when its
        // low end is above its high end, and a panic ends Core at once (panic = "abort"). The high end never goes below.
        let (low_x, low_y) = (f64::from(area.left), f64::from(area.top));
        fx = (fx + dx).clamp(low_x, f64::from(area.right - width).max(low_x));
        fy = (fy + dy).clamp(low_y, f64::from(area.bottom - height).max(low_y));
        self.at = Some((fx, fy));
        unsafe { SetWindowPos(hwnd as _, HWND_TOPMOST, fx.round() as i32, fy.round() as i32, 0, 0, SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS | SWP_NOSIZE); }
    }
    #[cfg(not(windows))]
    fn slide(&mut self, _: &AppHandle, _: f64, _: f64, _: f64) {}

    /// The window's place now, as a spot (no settling against the edges).
    #[cfg(windows)]
    fn spot_now(&self, app: &AppHandle) -> Option<Spot> {
        let (rect, area) = Self::window_now(app)?;
        let margin = area.margin();
        let share = |at: i32, low: i32, high: i32| if high > low { (f64::from(at - low) / f64::from(high - low)).clamp(0.0, 1.0) } else { 0.0 };
        Some(Spot { x: share(rect.x, area.left + margin, area.right - margin - rect.width), y: share(rect.y, area.top + margin, area.bottom - margin - rect.height) })
    }
    #[cfg(not(windows))]
    fn spot_now(&self, _: &AppHandle) -> Option<Spot> { None }

    #[cfg(windows)]
    fn window_now(app: &AppHandle) -> Option<(Rect, Area)> {
        use windows_sys::Win32::Foundation::RECT;
        use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowRect;
        let hwnd = app.get_webview_window(LABEL)?.hwnd().ok()?.0 as isize;
        let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        if unsafe { GetWindowRect(hwnd as _, &mut rect) } == 0 { return None; }
        Some((Rect { x: rect.left, y: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top }, area_of(hwnd)?))
    }

    /// Home was let go after a move: the window settles against the edges it's near and the page keeps the place.
    fn finish(&mut self, app: &AppHandle) {
        self.on = false;
        self.at = None;
        let _ = app.emit_to(LABEL, "core-pip-moving", false);
        #[cfg(windows)]
        if let Some((rect, area)) = Self::window_now(app) {
            let (settled, spot) = area.snap(rect);
            let _ = glide(app, settled, 200);
            crate::log::info(&format!("[core:pip] Home let go: settled at {:.0}% across, {:.0}% down", spot.x * 100.0, spot.y * 100.0));
            let _ = app.emit_to("main", "core-pip-stick", serde_json::json!({ "phase": "end", "spot": spot }));
        }
    }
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
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFO};
    let hwnd = app.get_webview_window(LABEL).and_then(|window| window.hwnd().ok()).map(|hwnd| hwnd.0 as isize).ok_or("The window isn't there")?;
    let screen = unsafe {
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..MONITORINFO::default() };
        if GetMonitorInfoW(crate::eternal::screen_choice::monitor_for(hwnd as _), &mut info) == 0 { return Err("No screen to show it on".into()); }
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
    SHOWN.store(true, Ordering::Release); // 3.3.0 (W1)
    *PENDING.lock().unwrap_or_else(|e| e.into_inner()) = None;
    BIG.store(false, Ordering::Release);
    KEEPER.fetch_add(1, Ordering::AcqRel);
    stop_keeper();
    WARP_STAGE.store(false, Ordering::Release);
    MOVE.fetch_add(1, Ordering::AcqRel);
    duck(false, Vec::new());
    // 3.4.0 (tour 7): the player always ends with its window (the page stops it first when it can; a close that came before
    // the video started left it behind, and the next video opened empty).
    end_player(app, "the window closed");
    super::pip_youtube::close(app);
    if let Some(window) = app.get_webview_window(LABEL) { let _ = window.destroy(); }
    if front { crate::launcher::to_front(app); }
}

/// 3.4.0 (tour 7): ends the window's mpv player, if the plugin still has one for it.
fn end_player(app: &AppHandle, why: &str) {
    use tauri_plugin_libmpv::MpvExt;
    if std::thread::current().name() == Some("main") { return; } // mpv's end waits; never on the main thread
    match app.mpv().destroy(LABEL) {
        Ok(()) => crate::log::info(&format!("[core:pip] player ended ({why})")),
        Err(error) => crate::log::warn(&format!("[core:pip] the player couldn't be ended ({why}): {error}")),
    }
}

// ---- The game's sound, lower while the video plays ------------------------------------------------------------------

/// The game keeps this share of its own level while picture in picture plays, until the card's "Which is louder" says
/// otherwise (Core 4.0.0, tour 19: [`pip_game_share`]; before 4.0.0 this was the only level).
const DUCKED: f32 = 0.3;

/// Core 4.0.0 (his 3.5.0 tour 19, drawing 72, "Film or game: one line decides which is louder"): the game's share of its
/// own level, from 0.02 to 1 (1: as it is). Pure.
pub(crate) fn game_share(share: f32) -> f32 { if share.is_finite() { share.clamp(0.02, 1.0) } else { DUCKED } }

/// One lowering: the level before, the level Core set, and the program (3.4.0: kept by its path too, duck_pending.rs).
#[derive(Clone)]
struct Lowered { before: f32, set: f32, exe: Option<String> }

#[derive(Default)]
struct Duck {
    on: bool,
    serial: u64,
    /// Core 4.0.0 (tour 19): the game's share now (None: DUCKED).
    share: Option<f32>,
    /// Folders of the games running (lower case), from the page's library.
    dirs: Vec<String>,
    /// Per process.
    lowered: std::collections::HashMap<u32, Lowered>,
}
static DUCK: std::sync::LazyLock<std::sync::Mutex<Duck>> = std::sync::LazyLock::new(Default::default);
/// 3.4.0 (N0177): one whole lowering pass, or one whole bringing back, at a time (taken on worker threads only, so the
/// caller never waits on Windows' audio calls). 3.3.0 checked, set and recorded in separate steps, so a close in between
/// left a game lowered, and a quick reopen read the still-lowered level as the game's own.
static PASS: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn duck_state<T>(read: impl FnOnce(&mut Duck) -> T) -> T { read(&mut DUCK.lock().unwrap_or_else(|e| e.into_inner())) }

/// 3.4.0: picture in picture is lowering a game now (duck_pending.rs leaves those to it).
pub(crate) fn ducking() -> bool { duck_state(|duck| duck.on || !duck.lowered.is_empty()) }

/// On: the game's sound (any process from the folders of the games running, and the program in front unless it's
/// Core) goes down to under a third, and a game that starts making sound later (one launching behind Warp) follows.
/// Off: each goes back to the level it had, unless it was changed in the meantime (the mixer's level wins). 3.4.0 (code
/// check 54): a game that closed while lowered gets its level back the next time it makes sound (duck_pending.rs).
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
        if duck_state(|duck| duck.lowered.is_empty()) { return; }
        let _ = std::thread::Builder::new().name("core-pip-unduck".into()).spawn(bring_back);
        return;
    }
    let Some(serial) = serial else { return };
    let _ = std::thread::Builder::new().name("core-pip-duck".into()).spawn(move || {
        loop {
            {
                let _pass = PASS.lock().unwrap_or_else(|e| e.into_inner());
                if !duck_state(|duck| duck.on && duck.serial == serial) { break; }
                lower_new_sessions(serial);
            }
            std::thread::sleep(std::time::Duration::from_millis(1500));
        }
    });
}

/// Core 4.0.0 (tour 19): the card's "Which is louder" moved: games lowered now go to `share` of their own level at
/// once (each keeps the level it had before, for the put-back and for duck_pending.rs if it closes meanwhile), and games
/// lowered later follow. Off a worker thread, under the pass lock.
#[tauri::command]
pub(crate) async fn pip_game_share(share: f32) {
    let share = game_share(share);
    let changed = duck_state(|duck| { let was = duck.share; duck.share = Some(share); was.is_none_or(|was| (was - share).abs() > 0.005) });
    if !changed { return; }
    let _ = serial(move || {
        let _pass = PASS.lock().unwrap_or_else(|e| e.into_inner());
        let lowered: Vec<(u32, Lowered)> = duck_state(|duck| duck.lowered.iter().map(|(pid, entry)| (*pid, entry.clone())).collect());
        for (pid, entry) in lowered {
            let set = entry.before * share;
            super::mixer::set_pid_volume(pid, set);
            duck_state(|duck| { if let Some(kept) = duck.lowered.get_mut(&pid) { kept.set = set; } });
            if let Some(exe) = &entry.exe { super::duck_pending::remember(exe, super::duck_pending::Kept { before: entry.before, set }); }
        }
        crate::log::info(&format!("[core:pip] which is louder: the game at {:.0}% of its own level", share * 100.0));
    }).await;
}

/// Off: each lowered game goes back, under the pass lock; a quick reopen meanwhile keeps them (the new watch counts them
/// as lowered already). A game that has closed stays kept by its path until it comes back.
fn bring_back() {
    let _pass = PASS.lock().unwrap_or_else(|e| e.into_inner());
    if duck_state(|duck| duck.on) { return; }
    let lowered: Vec<(u32, Lowered)> = duck_state(|duck| duck.lowered.drain().collect());
    if lowered.is_empty() { return; }
    let now = super::mixer::app_sessions();
    let (mut back, mut waiting) = (0, 0);
    for (pid, entry) in lowered {
        match now.iter().find(|session| session.pid == pid).map(|session| session.level) {
            Some(level) => {
                if (level - entry.set).abs() < 0.02 { super::mixer::set_pid_volume(pid, entry.before); back += 1; }
                if let Some(exe) = &entry.exe { super::duck_pending::forget(exe); }
            }
            None => waiting += 1,
        }
    }
    if waiting > 0 {
        crate::log::info(&format!("pip: the game's sound is back ({back}); {waiting} closed while lowered, kept for when it starts again"));
        super::duck_pending::watch();
    } else {
        crate::log::info("pip: the game's sound is back");
    }
}

fn lower_new_sessions(serial: u64) {
    let front = super::procs::foreground_pid().filter(|&pid| pid != std::process::id());
    let dirs = duck_state(|duck| duck.dirs.clone());
    for session in super::mixer::app_sessions() {
        if session.core { continue; }
        let path = session.path.as_ref().map(|path| path.to_string_lossy().to_lowercase());
        let game = Some(session.pid) == front
            || path.as_deref().is_some_and(|path| dirs.iter().any(|dir| path.starts_with(dir.as_str()) && path[dir.len()..].starts_with(['\\', '/'])));
        if !game { continue; }
        let fresh = duck_state(|duck| duck.on && duck.serial == serial && !duck.lowered.contains_key(&session.pid));
        if !fresh { continue; }
        // 3.4.0 (code check 54): a game that closed while lowered comes back at the level Core set: its own level is the one
        // kept from then, not the lowered one (3.3.0 lowered it again, to about 9%).
        let kept = path.as_deref().and_then(super::duck_pending::kept).filter(|kept| (session.level - kept.set).abs() < 0.02);
        let before = kept.map_or(session.level, |kept| kept.before);
        let set = before * duck_state(|duck| duck.share.unwrap_or(DUCKED));
        super::mixer::set_pid_volume(session.pid, set);
        duck_state(|duck| { duck.lowered.insert(session.pid, Lowered { before, set, exe: path.clone() }); });
        if let Some(exe) = &path { super::duck_pending::remember(exe, super::duck_pending::Kept { before, set }); }
        crate::log::info(&format!("pip: lowered process {} to {:.0}%{}", session.pid, set * 100.0,
            if kept.is_some() { " (its own level kept from a time it closed while lowered)" } else { "" }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn which_is_louder_sets_the_games_share_within_bounds() {
        // Core 4.0.0 (tour 19): 1 is the game as it is; never fully silent; nonsense falls back to the old level.
        assert_eq!(game_share(1.0), 1.0);
        assert_eq!(game_share(1.4), 1.0);
        assert_eq!(game_share(0.0), 0.02);
        assert_eq!(game_share(0.6), 0.6);
        assert_eq!(game_share(f32::NAN), DUCKED);
    }

    #[test]
    fn a_glide_sets_the_size_once_and_then_only_moves() {
        // 3.3.0 (W1): full screen into a corner: the small window starts in the middle of where the big one was.
        let full = Rect { x: 0, y: 0, width: 1920, height: 1080 };
        let corner = Rect { x: 1400, y: 760, width: 480, height: 270 };
        assert_eq!(glide_start(full, corner), Rect { x: 720, y: 405, width: 480, height: 270 });
        // Growing from a corner: kept inside the box both places cover, never half off the screen.
        let big = Rect { x: 144, y: 81, width: 1632, height: 918 };
        let from = glide_start(corner, big);
        assert_eq!((from.width, from.height), (1632, 918));
        assert!(from.x >= 144 && from.x + from.width <= 1880 && from.y >= 81 && from.y + from.height <= 1030, "{from:?}");
        // The place runs from the start to the end, quick to leave and long to settle.
        let start = glide_start(full, corner);
        assert_eq!(glide_point(start, corner, 0.0), (720, 405));
        assert_eq!(glide_point(start, corner, 1.0), (1400, 760));
        let (half, _) = glide_point(start, corner, 0.5);
        assert!(half > 1300, "past most of the way by half time: {half}");
    }

    #[test]
    fn home_and_the_left_stick_move_it_and_letting_go_settles_it_against_near_edges() {
        // 3.3.0 (W2): nothing inside the dead zone, then faster the further the stick is pushed.
        assert_eq!(stick_step(0.2, 0.0, 0.016, 1920.0), (0.0, 0.0));
        let (slow, _) = stick_step(0.5, 0.0, 0.016, 1920.0);
        let (fast, _) = stick_step(1.0, 0.0, 0.016, 1920.0);
        assert!(slow > 0.0 && fast > slow * 2.0, "{slow} {fast}");
        assert!((fast - 1920.0 * 0.9 * 0.016).abs() < 0.01);
        let area = Area { left: 0, top: 0, right: 1920, bottom: 1040 };
        let margin = 24;
        // Near the right and bottom edges: against both, the bottom-right corner's spot.
        let (settled, spot) = area.snap(Rect { x: 1300, y: 690, width: 480, height: 270 });
        assert_eq!((settled.x, settled.y), (1920 - margin - 480, 1040 - margin - 270));
        assert_eq!(spot, Spot { x: 1.0, y: 1.0 });
        // In the middle of the top: against the top only, left where it was across.
        let (settled, spot) = area.snap(Rect { x: 700, y: 60, width: 480, height: 270 });
        assert_eq!((settled.x, settled.y), (700, margin));
        assert!((spot.x - f64::from(700 - margin) / f64::from(1920 - 2 * margin - 480)).abs() < 1e-9 && spot.y == 0.0);
        // A spot comes back to the same place at that size.
        assert_eq!(area.at(spot, 480, 270), (700, margin));
    }

    #[test]
    fn a_new_window_waits_hidden_for_at_most_two_and_a_half_seconds() {
        assert_eq!(REVEAL_WAIT_MS, 2500);
    }
}
