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

use serde::Deserialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use tauri::{AppHandle, Emitter, Manager};

pub(crate) const LABEL: &str = "core-pip";
static OPEN: AtomicBool = AtomicBool::new(false);
static CHORD: AtomicBool = AtomicBool::new(false);
/// Each move gets a number; a newer one stops an older glide.
static MOVE: AtomicU64 = AtomicU64::new(0);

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

/// Every tick of the controller loop: View and Menu held together on any pad. While the window is up and a
/// game is in front, the press asks Core's page to bring the video back.
pub(crate) fn pad(app: &AppHandle, chord: bool) {
    if CHORD.swap(chord, Ordering::AcqRel) == chord || !chord { return; }
    // Over an emulator with Core's shortcut scheme, View + Menu is Select + Start: Core's in-game menu has it.
    if is_open() && !super::procs::core_in_front() && !crate::emulators::core_hotkeys::menu_chord_applies(app) {
        crate::log::info("pip: View + Menu over the game");
        let _ = app.emit_to("main", "core-pip-chord", ());
    }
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
            OPEN.store(true, Ordering::Release);
            Ok(())
        })();
        let _ = sender.send(result);
    }).map_err(|_| "The window didn't open".to_owned())?;
    receiver.recv_timeout(std::time::Duration::from_secs(5)).map_err(|_| "The window didn't open".to_owned())?
}

/// Windows 11 rounds the window's corners itself, the mpv picture under the page included (older Windows: square).
#[cfg(windows)]
fn round_corners(hwnd: isize) {
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
    let preference = DWMWCP_ROUND;
    unsafe {
        let _ = DwmSetWindowAttribute(hwnd as _, DWMWA_WINDOW_CORNER_PREFERENCE as u32, std::ptr::from_ref(&preference).cast(),
            std::mem::size_of_val(&preference) as u32);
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

/// Takes the window away (its page has already stopped the video); with `front`, Core comes back in front for
/// the video to carry on full screen.
pub(crate) fn close(app: &AppHandle, front: bool) {
    OPEN.store(false, Ordering::Release);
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
