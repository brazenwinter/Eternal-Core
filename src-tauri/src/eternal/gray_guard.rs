//! Core 3.0.0 (review R2): nothing may leave a gray screen. The decisions behind the four hardening steps live here
//! as small pure functions with tests; Aster's files call them through one line each (crash_watch.rs,
//! gaming_mode.rs). The launcher's own rules are in shell_mode/guard.rs and the update safety net in rollback.rs.
//!
//! 1. Core's page crashes: the page is reloaded, at most twice a minute; past that, or when WebView2's browser
//!    itself ended, Core exits with `PAGE_LOST_EXIT` (76) so the sign-in launcher starts it again (or, in a session
//!    Core took over live, its recovery helper brings the desktop back). Before 3.0.0 a page crash was only logged
//!    and the transparent window showed the bare session behind it: gray.
//! 4. A Core started some other way in Gaming Mode, in a session with no desktop, takes the session over with the
//!    recovery helper armed (`needs_live_takeover`), so its end brings Explorer back.
//!
//! Every step writes a `[core:shell]` line, so aster.log tells the paths apart.

use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The exit code that says "my page was lost": unclean, so the sign-in launcher counts it and starts Core again.
pub const PAGE_LOST_EXIT: i32 = 76;
/// The update restart's exit code (aster_update.rs's RESTART_EXIT); the launcher reads it as its own case.
pub const RESTART_EXIT: i32 = 75;

/// Reloads allowed in one minute before Core gives up on the page and restarts.
const RELOADS_PER_MINUTE: usize = 2;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PageAction {
    /// Reload the page in place.
    Reload,
    /// Exit with `PAGE_LOST_EXIT`.
    Restart,
    /// Only the log line (another process, a frame, the GPU: WebView2 recovers those itself).
    Log,
}

/// What a failed WebView2 process of the main page calls for. `kind` is COREWEBVIEW2_PROCESS_FAILED_KIND:
/// 0 the browser (the whole WebView2 is gone), 1 the page's process ended, 2 the page stopped answering,
/// 3 a frame inside the page, 4 and up helpers (GPU, utility, sandbox). `recent` counts reloads in the last minute.
pub fn after_failure(kind: i32, recent: usize) -> PageAction {
    match kind {
        0 => PageAction::Restart,
        1 | 2 if recent < RELOADS_PER_MINUTE => PageAction::Reload,
        1 | 2 => PageAction::Restart,
        _ => PageAction::Log,
    }
}

fn kind_name(kind: i32) -> &'static str {
    match kind {
        0 => "browser",
        1 => "page",
        2 => "page not answering",
        3 => "frame",
        4 => "utility",
        5 => "sandbox helper",
        6 => "GPU",
        _ => "other",
    }
}

static RELOADS: Mutex<VecDeque<Instant>> = Mutex::new(VecDeque::new());

/// Reloads within the last minute, after dropping older ones.
fn recent_reloads(now: Instant) -> usize {
    let mut reloads = RELOADS.lock().unwrap_or_else(|error| error.into_inner());
    while reloads.front().is_some_and(|at| now.duration_since(*at) > Duration::from_secs(60)) { reloads.pop_front(); }
    reloads.len()
}

/// Called by crash_watch.rs for every failed WebView2 process of the main page. Returns true when the caller should
/// reload the page now; a restart is started here.
pub fn page_failed(app: &tauri::AppHandle, kind: i32) -> bool {
    let now = Instant::now();
    let recent = recent_reloads(now);
    match after_failure(kind, recent) {
        PageAction::Log => false,
        PageAction::Reload => {
            RELOADS.lock().unwrap_or_else(|error| error.into_inner()).push_back(now);
            crate::log::warn(&format!("[core:shell] page lost ({}): reloading it ({} of {RELOADS_PER_MINUTE} this minute)",
                kind_name(kind), recent + 1));
            true
        }
        PageAction::Restart => {
            restart(app, if kind == 0 { "WebView2's browser ended" } else { "the page kept crashing" });
            false
        }
    }
}

/// Core 3.0.1: how long the watcher keeps seeing Core's main thread unresponsive, after its first 5 s, before Core gives up
/// and restarts (about 30 s in all). 3.0.0 only logged a stuck main thread, so a freeze stayed frozen (his tour, 23 Dec:
/// Home + Start over a video). Nothing Core does on the main thread takes this long.
pub const STUCK_RESTART_MS: u64 = 25_000;

/// Whether the main thread, seen stuck by the watcher for this long, is frozen for good and Core should restart.
pub fn stuck_for_good(silent_ms: u64) -> bool { silent_ms >= STUCK_RESTART_MS }

/// Core 3.0.1 (crash_watch.rs's watcher thread): the main thread is frozen. It can't run a normal exit, so the process
/// ends here with `PAGE_LOST_EXIT` and the sign-in launcher starts Core again (or the desktop comes back).
pub fn main_thread_frozen(silent_ms: u64) {
    let who = if crate::shell_mode::launched_as_shell() {
        "the sign-in launcher starts Core again"
    } else if crate::shell_mode::is_shell() {
        "the desktop comes back"
    } else {
        "Core closes; open it again"
    };
    crate::log::warn(&format!("[core:shell] main thread frozen for {} s: exiting with {PAGE_LOST_EXIT}, {who}", silent_ms / 1000));
    std::process::exit(PAGE_LOST_EXIT);
}

/// Exits with `PAGE_LOST_EXIT`, saying in the log who will bring the screen back.
fn restart(app: &tauri::AppHandle, why: &str) {
    static STARTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if STARTED.swap(true, std::sync::atomic::Ordering::AcqRel) { return; }
    let who = if crate::shell_mode::launched_as_shell() {
        "the sign-in launcher starts Core again"
    } else if crate::shell_mode::is_shell() {
        "the desktop comes back"
    } else {
        "Core closes; open it again"
    };
    crate::log::warn(&format!("[core:shell] page lost for good ({why}): exiting with {PAGE_LOST_EXIT}, {who}"));
    app.exit(PAGE_LOST_EXIT);
    // A browser that died can leave the normal exit waiting on it: the process ends anyway.
    let _ = std::thread::Builder::new().name("page-lost-exit".into()).spawn(|| {
        std::thread::sleep(Duration::from_secs(10));
        crate::log::warn(&format!("[core:shell] exit didn't finish in 10 s; ending with {PAGE_LOST_EXIT}"));
        std::process::exit(PAGE_LOST_EXIT);
    });
}

/// Step 4: a Core putting itself in Gaming Mode must take the session over (recovery helper armed) when there is
/// no desktop, nobody started it as the shell and it doesn't own the session already.
pub fn needs_live_takeover(gaming: bool, desktop_open: bool, from_launcher: bool, live_shell: bool) -> bool {
    gaming && !desktop_open && !from_launcher && !live_shell
}

/// gaming_mode.rs's `start()` hook: takes the empty session over, so this Core's end brings the desktop back.
#[cfg(windows)]
pub fn take_over_empty_session(gaming: bool) {
    let desktop = crate::shell_mode::desktop_open();
    let from_launcher = crate::shell_mode::launched_as_shell();
    let live = crate::shell_mode::uses_live_shell();
    if !needs_live_takeover(gaming, desktop, from_launcher, live) {
        if gaming && !desktop {
            crate::log::info(&format!("[core:shell] gaming mode start with no desktop: {}",
                if from_launcher { "the sign-in launcher watches this Core" } else { "this Core already owns the session" }));
        }
        return;
    }
    match crate::shell_mode::take_over_empty_session() {
        Ok(true) => crate::log::info("[core:shell] gaming mode start with no desktop and no launcher: took the session over, the desktop comes back if Core stops"),
        Ok(false) => crate::log::info("[core:shell] gaming mode start: the desktop came back meanwhile, nothing taken over"),
        Err(error) => crate::log::warn(&format!("[core:shell] gaming mode start with no desktop: couldn't arm the desktop's return ({error})")),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_long_stuck_main_thread_restarts() {
        assert!(!stuck_for_good(5_000));
        assert!(!stuck_for_good(24_999));
        assert!(stuck_for_good(25_000));
    }

    use super::*;

    #[test]
    fn a_page_crash_reloads_twice_a_minute_then_restarts() {
        assert_eq!(after_failure(1, 0), PageAction::Reload);
        assert_eq!(after_failure(1, 1), PageAction::Reload);
        assert_eq!(after_failure(1, 2), PageAction::Restart);
        assert_eq!(after_failure(2, 0), PageAction::Reload);
        assert_eq!(after_failure(2, 5), PageAction::Restart);
    }

    #[test]
    fn a_lost_browser_restarts_at_once() {
        assert_eq!(after_failure(0, 0), PageAction::Restart);
    }

    #[test]
    fn frames_and_helpers_are_only_logged() {
        for kind in [3, 4, 5, 6, 7, 8, 9, 42] { assert_eq!(after_failure(kind, 0), PageAction::Log, "kind {kind}"); }
    }

    #[test]
    fn reloads_older_than_a_minute_stop_counting() {
        let now = Instant::now();
        {
            let mut reloads = RELOADS.lock().unwrap();
            reloads.clear();
            if let Some(old) = now.checked_sub(Duration::from_secs(90)) { reloads.push_back(old); }
            reloads.push_back(now);
        }
        assert_eq!(recent_reloads(now), 1);
        RELOADS.lock().unwrap().clear();
    }

    #[test]
    fn exit_codes_stay_apart() {
        assert_ne!(PAGE_LOST_EXIT, RESTART_EXIT);
        assert_ne!(PAGE_LOST_EXIT, 0);
    }

    #[test]
    fn only_an_unwatched_gaming_start_on_an_empty_session_takes_it_over() {
        assert!(needs_live_takeover(true, false, false, false));
        assert!(!needs_live_takeover(false, false, false, false), "desktop mode");
        assert!(!needs_live_takeover(true, true, false, false), "a desktop is there: the handoff path takes it");
        assert!(!needs_live_takeover(true, false, true, false), "the sign-in launcher watches it");
        assert!(!needs_live_takeover(true, false, false, true), "already owns it");
    }
}
