//! A new game showing up after you buy it (Core 1.4.0, signed off 20 Dec).
//!
//! Core reads the owned Steam games only on a full rescan (at start, at sign-in, after an install Core started),
//! so a game bought through Buy used to show up only after a restart. Two small reads fix that:
//!
//! - `owns`: whether Steam lists the game as owned now, from the same account list the rescan reads (Core's own
//!   Steam sign-in). After a Buy the frontend asks when Core gets the screen back and every 15 seconds for two
//!   minutes, and rescans the moment the answer is yes (src/eternal/storefront/afterBuy.ts).
//! - `follow_new_downloads`: a download started somewhere else (Big Picture's Install button, Steam's own
//!   window) gets Aster's own follower, so it shows in Activities with its progress. Reads only Steam's records
//!   on disk that changed in the last half hour; asks Steam nothing. It runs every 15 seconds from the first call
//!   (`watch_downloads`), in Rust, so it keeps time while Core is behind Big Picture, and tells the frontend about
//!   each new one with "core-download-found" (the frontend rescans when the game isn't in the library yet).

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

/// Whether the signed-in Steam account owns the app now. None when Core can't tell (Steam not signed in to
/// Core, Steam games turned off, no answer).
pub async fn owns(app: &AppHandle, appid: u32) -> Option<bool> {
    let ready = {
        let state = app.state::<crate::store::AppState>();
        let user = state.user.lock().ok()?;
        user.settings.sources.steam && user.accounts.steam_signed_in
    };
    if !ready { return None; }
    // On a blocking thread, as the rescan reads it (lib.rs).
    let handle = app.clone();
    let read = tauri::async_runtime::spawn_blocking(move || tauri::async_runtime::block_on(crate::accounts::steam_owned(&handle, &[])));
    match tokio::time::timeout(Duration::from_secs(20), read).await {
        Ok(Ok(Ok((_, games)))) => Some(games.iter().any(|game| game.appid == appid
            && game.family_copies == 0 && !game.license_revoked)), // Core 3.3.0: a game lent by his Steam family isn't bought
        Ok(Ok(Err(error))) => { crate::log::info(&format!("[core] after buy: Steam's owned list didn't come ({error})")); None }
        _ => { crate::log::info("[core] after buy: Steam's owned list took too long"); None }
    }
}

/// Steam downloads of games not installed yet that Core isn't following: each gets Aster's follower (its row in
/// Activities). Answers every such game's Core id, followed already or not.
pub fn follow_new_downloads(app: &AppHandle) -> Vec<String> {
    const RECENT: Duration = Duration::from_secs(30 * 60);
    let mut ids = Vec::new();
    for (appid, path) in crate::library::steam::app_manifest_locations() {
        // A download in progress rewrites its record; one untouched for half an hour isn't new.
        let recent = std::fs::metadata(&path).and_then(|meta| meta.modified()).ok()
            .and_then(|at| at.elapsed().ok()).is_some_and(|age| age < RECENT);
        if !recent { continue; }
        let Some(manifest) = crate::library::steam::read_manifest(&path) else { continue };
        if manifest.installed() || manifest.transfer_phase().is_none() { continue; }
        let id = format!("steam:{appid}");
        // Aster's follower: no Steam window (the record shows a transfer), and a second call for the same game
        // does nothing.
        match crate::steam_install::start(app, &id, false, None, None) {
            Ok(()) => ids.push(id),
            Err(error) => crate::log::warn(&format!("[core] downloads: couldn't follow {id}: {error}")),
        }
    }
    ids
}

static WATCHING: AtomicBool = AtomicBool::new(false);
static REPORTED: Mutex<Option<HashSet<String>>> = Mutex::new(None);

/// Follows new Steam downloads every 15 seconds from now on (once per run of Core), and answers the ones under
/// way now.
pub fn watch_downloads(app: &AppHandle) -> Vec<String> {
    let now = follow_new_downloads(app);
    report(app, &now);
    if !WATCHING.swap(true, Ordering::SeqCst) {
        let app = app.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(15));
            let found = follow_new_downloads(&app);
            report(&app, &found);
        });
    }
    now
}

/// "core-download-found" once per download (a download that ends and starts again is told again).
fn report(app: &AppHandle, found: &[String]) {
    let Ok(mut reported) = REPORTED.lock() else { return };
    let reported = reported.get_or_insert_with(HashSet::new);
    reported.retain(|id| found.contains(id));
    for id in found {
        if reported.insert(id.clone()) { let _ = app.emit("core-download-found", id); }
    }
}
