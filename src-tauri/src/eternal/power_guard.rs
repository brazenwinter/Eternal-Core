//! Core 2.2.0: a restart or shutdown while a game is suspended (owner's sign-off, 21 Dec: "Add all three and build").
//!
//! - Core's own Restart and Power off ask first, in Core, naming the game (src/eternal/resume/powerGuard.ts), and call
//!   `allow` once the player chose to go ahead, so Core's own shutdown isn't held back by what follows.
//! - A restart Core doesn't start (Start › Restart, a Windows Update restart the player starts, shutdown.exe without /f):
//!   Windows first asks every window whether it may end the session (WM_QUERYENDSESSION). While a game is suspended
//!   Core answers no and gives a reason, which Windows shows on its own "apps are preventing restart" screen as
//!   "Core: Elden Ring is suspended. Restarting loses anything you haven't saved.", with Windows' own Restart anyway
//!   and Cancel. With no game suspended the reason is taken away and Core never holds anything up.
//! - Not covered, because Windows asks nobody: holding the power button, a forced restart (shutdown /f, Windows
//!   Update's deadline restart, a crash or power cut). Restart Manager asking only Core to close (an installer) isn't a
//!   shutdown and goes through: the games stay suspended and Core picks them up again.

use std::sync::atomic::{AtomicI64, AtomicIsize, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

/// Until when (Unix ms) Core's own restart or shutdown goes through without the reason.
static ALLOWED_UNTIL: AtomicI64 = AtomicI64::new(0);
/// Core's main window, once the watch is on it.
static WINDOW: AtomicIsize = AtomicIsize::new(0);
/// The reason Windows has now ("" when none).
static SHOWN: Mutex<String> = Mutex::new(String::new());

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn allowed() -> bool { now_ms() < ALLOWED_UNTIL.load(Ordering::SeqCst) }

/// What Windows shows beside Core's name. Windows keeps up to 255 characters; this stays well under.
pub fn reason_text(titles: &[String]) -> String {
    let clip = |text: &str| text.chars().filter(|c| !c.is_control()).take(60).collect::<String>().trim().to_owned();
    let names: Vec<String> = titles.iter().map(|title| clip(title)).filter(|title| !title.is_empty()).collect();
    match names.as_slice() {
        [] => String::new(),
        [one] => format!("{one} is suspended. Restarting loses anything you haven't saved."),
        [one, two] => format!("{one} and {two} are suspended. Restarting loses anything you haven't saved in them."),
        [one, rest @ ..] => format!("{one} and {} more games are suspended. Restarting loses anything you haven't saved in them.", rest.len()),
    }
}

fn wanted() -> String { if allowed() { String::new() } else { reason_text(&super::resume::suspended_titles()) } }

/// Keeps Windows' reason in step with Quick Resume (resume.rs calls this on every change).
pub fn sync(app: &AppHandle) {
    let text = wanted();
    {
        let mut shown = SHOWN.lock().unwrap_or_else(|e| e.into_inner());
        if *shown == text { return; }
        shown.clone_from(&text);
    }
    if WINDOW.load(Ordering::SeqCst) == 0 { return; }
    let _ = app.run_on_main_thread(move || platform::set_reason(&text));
}

/// Core's own restart or shutdown, after the player said go ahead: two minutes without the reason.
pub fn allow(app: &AppHandle) {
    ALLOWED_UNTIL.store(now_ms() + 120_000, Ordering::SeqCst);
    crate::log::info("[core] power: Core's own restart or shutdown, suspended games or not");
    sync(app);
}

/// At start (the plugin's setup): waits for Core's main window, then listens on it.
pub fn init(app: &AppHandle) {
    let app = app.clone();
    let _ = std::thread::Builder::new().name("core-power-guard".into()).spawn(move || {
        for _ in 0..240 {
            // The window, not its webview: it holds several once Discord's page is added (the shared main-window bug).
            if let Some(window) = app.get_window("main") {
                #[cfg(windows)]
                {
                if let Ok(hwnd) = window.hwnd() {
                    let raw = hwnd.0 as isize;
                    let _ = app.run_on_main_thread(move || {
                        if !platform::install(raw) { return; }
                        WINDOW.store(raw, Ordering::SeqCst);
                        // The games still suspended from before Core started.
                        let text = wanted();
                        platform::set_reason(&text);
                        if let Ok(mut shown) = SHOWN.lock() { *shown = text; }
                    });
                    return;
                }
                }
                #[cfg(not(windows))]
                { let _ = window; return; }
            }
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
        crate::log::warn("[core] power: no main window to watch for Windows' shutdown");
    });
}

#[cfg(windows)]
mod platform {
    use super::{allowed, wanted, Ordering, SHOWN, WINDOW};
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::{WM_ENDSESSION, WM_NCDESTROY, WM_QUERYENDSESSION};

    const SUBCLASS: usize = 0x434F_5047; // "COPG"
    const ENDSESSION_CLOSEAPP: isize = 0x0000_0001;
    const ENDSESSION_CRITICAL: isize = 0x4000_0000;

    #[link(name = "user32")]
    unsafe extern "system" {
        fn ShutdownBlockReasonCreate(hwnd: HWND, reason: *const u16) -> i32;
        fn ShutdownBlockReasonDestroy(hwnd: HWND) -> i32;
    }

    fn wide(text: &str) -> Vec<u16> { text.encode_utf16().chain(std::iter::once(0)).collect() }

    fn window() -> HWND { WINDOW.load(Ordering::SeqCst) as HWND }

    /// On the window's own thread, as Windows requires.
    pub fn set_reason(text: &str) {
        let hwnd = window();
        if hwnd.is_null() { return; }
        unsafe {
            if text.is_empty() { ShutdownBlockReasonDestroy(hwnd); } else { ShutdownBlockReasonCreate(hwnd, wide(text).as_ptr()); }
        }
    }

    pub fn install(raw: isize) -> bool {
        let ok = unsafe { SetWindowSubclass(raw as HWND, Some(on_message), SUBCLASS, 0) } != 0;
        if !ok { crate::log::warn("[core] power: couldn't listen for Windows' shutdown"); }
        ok
    }

    unsafe extern "system" fn on_message(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM, _: usize, _: usize) -> LRESULT {
        match message {
            WM_QUERYENDSESSION => {
                crate::eternal::resume::windows_ending_session(false); // Core 2.4.0: games that go now are noted as lost
                let forced = lparam & (ENDSESSION_CLOSEAPP | ENDSESSION_CRITICAL) != 0;
                let text = if forced || allowed() { String::new() } else { wanted() };
                if !text.is_empty() {
                    ShutdownBlockReasonCreate(hwnd, wide(&text).as_ptr());
                    if let Ok(mut shown) = SHOWN.lock() { shown.clone_from(&text); }
                    crate::log::info("[core] power: Windows asked to end the session with a game suspended; Windows shows why");
                    return 0;
                }
            }
            WM_ENDSESSION if wparam != 0 => {
                crate::eternal::control::hidhide::restore_before_end(); // Core 3.3.0: no controller stays hidden over a restart
                crate::eternal::resume::windows_ending_session(true); // Core 2.4.0: told at the next start
                if !allowed() && !wanted().is_empty() {
                    crate::log::info("[core] power: the session is ending with a game suspended (the player chose Restart anyway, or it was forced)");
                }
            }
            // Core 3.4.0 (N0030): the restart was cancelled: controllers can be hidden for games again.
            WM_ENDSESSION => crate::eternal::control::hidhide::session_continues(),
            WM_NCDESTROY => {
                RemoveWindowSubclass(hwnd, Some(on_message), SUBCLASS);
                WINDOW.store(0, Ordering::SeqCst);
            }
            _ => {}
        }
        DefSubclassProc(hwnd, message, wparam, lparam)
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn set_reason(_: &str) {}
    #[allow(dead_code)]
    pub fn install(_: isize) -> bool { false }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_reason_names_the_games() {
        assert_eq!(reason_text(&[]), "");
        assert_eq!(reason_text(&["Elden Ring".into()]), "Elden Ring is suspended. Restarting loses anything you haven't saved.");
        assert_eq!(reason_text(&["Elden Ring".into(), "Hades".into()]),
            "Elden Ring and Hades are suspended. Restarting loses anything you haven't saved in them.");
        assert!(reason_text(&["A".into(), "B".into(), "C".into()]).starts_with("A and 2 more games are suspended."));
        let long = reason_text(&["x".repeat(500), "y".repeat(500), "z".into()]);
        assert!(long.chars().count() < 255);
    }
}
