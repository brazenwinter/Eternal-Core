//! Core 2.1.0: Warp hands over only once the game has drawn (Vonn's 2.0.0 tour video, s13-s17: Red Dead
//! Redemption's own window, still blank, filled the TV in light grey with its - □ × buttons for five seconds).
//!
//! Aster's launch watcher (launch_curtain.rs) reveals the game once its window has filled the screen and held still
//! for a moment. A game can get there before it has drawn anything, and Windows then shows the window's empty
//! background. While Warp is on, the reveal also waits for the first picture: PresentMon's frames for the game's
//! process when its capture is already running (it's never started for this). Without them, Core 2.1.1 waits a short
//! grace and reads nothing from the game. The wait never runs past six seconds.

use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

/// The longest the reveal waits for a picture, from the first time it asks about a window.
const PATIENCE: Duration = Duration::from_secs(6);
/// Without PresentMon's frames: how long after the window is ready the reveal waits, reading nothing from the game.
const GRACE: Duration = Duration::from_millis(1500);

#[derive(Default)]
struct Look {
    first: Option<Instant>,
    drawn: bool,
    logged: bool,
}

static LOOKS: LazyLock<Mutex<HashMap<isize, Arc<Mutex<Look>>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// Whether the game's window has drawn its first picture (or the wait is over). Never blocks.
pub(crate) fn painted(hwnd: isize, pid: u32) -> bool {
    if !crate::eternal::warp::warp_on() { return true; }
    let look = {
        let Ok(mut looks) = LOOKS.lock() else { return true };
        if looks.len() > 32 { looks.clear(); }
        looks.entry(hwnd).or_default().clone()
    };
    let Ok(mut state) = look.lock() else { return true };
    if state.drawn { return true; }
    let now = Instant::now();
    let first = *state.first.get_or_insert(now);
    if crate::eternal::presentmon::presenting(pid) {
        state.drawn = true;
        crate::log::info(&format!("[core] warp: the game (pid {pid}) is drawing; handing over after {} ms", now.duration_since(first).as_millis()));
        return true;
    }
    if now.duration_since(first) >= PATIENCE {
        state.drawn = true;
        crate::log::info(&format!("[core] warp: no picture read from the game's window (pid {pid}) in {} s; handing over anyway", PATIENCE.as_secs()));
        return true;
    }
    // Core 2.1.1: without PresentMon's frames, Core no longer reads the game's window (2.1.0 asked the game to paint
    // a copy of itself with PrintWindow every 200 ms while it started, which runs inside the game: suspected in an
    // anti-cheat game's crash after a restart, when PresentMon wasn't running yet). It waits a short grace instead.
    if !crate::eternal::presentmon::status().running && now.duration_since(first) >= GRACE {
        state.drawn = true;
        if !state.logged {
            state.logged = true;
            crate::log::info(&format!("[core] warp: no frame count for the game (pid {pid}); handing over after {} ms", GRACE.as_millis()));
        }
        return true;
    }
    false
}

