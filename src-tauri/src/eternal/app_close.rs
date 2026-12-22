//! Core 2.3.0 (2.2.0 tour, board T22Apps: "close like games"): an app on the Apps page closes as a game does. A press on
//! Close asks it to close (Aster's own close, with its grace); holding A until the ring fills forces it: the same close,
//! with no grace, so whatever is still running is ended at once. `forcing` shortens Warp's close grace
//! (warp.rs, `close_grace`) while a forced close runs.

use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;
use tauri::AppHandle;

static FORCING: AtomicU32 = AtomicU32::new(0);

/// The grace a forced close gives: a moment for the window to go, then its processes are ended.
pub(crate) const FORCE_GRACE: Duration = Duration::from_millis(300);

/// True while a forced close is running.
pub(crate) fn forcing() -> bool { FORCING.load(Ordering::Relaxed) > 0 }

/// The grace for this close: Aster's own, or the short one while forcing.
pub(crate) fn grace(aster: Duration) -> Duration { if forcing() { aster.min(FORCE_GRACE) } else { aster } }

#[tauri::command]
pub async fn app_force_close(app: AppHandle, id: String) -> Result<(), String> {
    crate::log::info(&format!("[core:apps] force close {id}"));
    tauri::async_runtime::spawn_blocking(move || {
        FORCING.fetch_add(1, Ordering::Relaxed);
        let result = crate::launcher::close(&app, &id);
        FORCING.fetch_sub(1, Ordering::Relaxed);
        if let Err(error) = &result { crate::log::warn(&format!("[core:apps] force close {id}: {error}")); }
        result
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forced_close_has_the_short_grace_only_while_forcing() {
        assert_eq!(grace(Duration::from_secs(5)), Duration::from_secs(5));
        FORCING.fetch_add(1, Ordering::Relaxed);
        assert_eq!(grace(Duration::from_secs(5)), FORCE_GRACE);
        assert_eq!(grace(Duration::from_millis(100)), Duration::from_millis(100));
        FORCING.fetch_sub(1, Ordering::Relaxed);
        assert!(!forcing());
    }
}
