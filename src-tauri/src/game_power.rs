//! The Windows power mode a game asks for, only while it runs. The one Windows had comes back when the game ends,
//! when Aster closes, and at the next start after a crash or a power cut. A mode the person picks meanwhile stays.

use crate::{power_settings::{mode_named, swap_mode, Swapped}, store::AppState};
use std::{path::PathBuf, sync::{atomic::{AtomicBool, Ordering}, Mutex}, time::Duration};
use tauri::{AppHandle, Manager};

static APPLIED: Mutex<Option<Swapped>> = Mutex::new(None);
static FOLLOWING: AtomicBool = AtomicBool::new(false);
/// Aster is closing: nothing is changed any more after the last mode went back.
static CLOSING: AtomicBool = AtomicBool::new(false);

fn file(app: &AppHandle) -> Option<PathBuf> { Some(app.try_state::<AppState>()?.dir().join("power-mode-before.txt")) }

/// The mode of the game started last, among those that are running and have one.
fn chosen(app: &AppHandle) -> Option<&'static str> {
    let state = app.try_state::<AppState>()?;
    let mut running: Vec<(i64, String)> = state.running.lock().ok()?.iter().map(|game| (game.started_at, game.id.clone())).collect();
    if running.is_empty() { return None; }
    running.sort_by_key(|(started, _)| std::cmp::Reverse(*started));
    let user = state.user.lock().ok()?;
    let modes = user.settings.aster.as_ref()?.get("gamePowerMode")?;
    running.iter().find_map(|(_, id)| mode_named(modes.get(id)?.as_str()?))
}

fn put_back(app: &AppHandle, applied: &mut Option<Swapped>, why: &str) {
    let Some(swapped) = applied.take() else { return };
    let kept = swapped.undo();
    // What Windows did not take back stays written down: the next start tries again.
    if swapped.left() { return crate::log::warn(&format!("power mode: the one before the game is not back yet ({why})")); }
    crate::log::info(&format!("power mode: {} ({why})", if kept { "changed meanwhile by the person, left as it is" } else { "back to the one before the game" }));
    if let Some(path) = file(app) { let _ = std::fs::remove_file(path); }
}

/// On the disk before Windows is told, also if the power goes a moment later.
fn write_down(path: &std::path::Path, before: &str) -> std::io::Result<()> {
    use std::io::Write;
    let mut file = std::fs::File::create(path)?;
    file.write_all(before.as_bytes())?;
    file.sync_all()
}

/// True while a game that has a mode of its own is running.
fn sync(app: &AppHandle) -> bool {
    let chosen = chosen(app);
    // While the game is streamed the PC keeps its own mode; the game's comes when the stream ends.
    let wanted = chosen.filter(|_| !crate::gaming_mode::streaming_session());
    let mut applied = APPLIED.lock().unwrap_or_else(|error| error.into_inner());
    if CLOSING.load(Ordering::Acquire) { return false; }
    if applied.as_ref().map(Swapped::mode) == wanted { return chosen.is_some(); }
    put_back(app, &mut applied, "the game ended or its choice changed");
    let Some(mode) = wanted else { return chosen.is_some() };
    let path = file(app);
    // Written before Windows is told: whatever happens next, the mode it had is known.
    let swapped = swap_mode(mode, |before| if let Some(path) = &path { let _ = write_down(path, before); });
    crate::log::info(&format!("power mode: {mode} while the game runs{}", if swapped.changed() { "" } else { ", nothing to change" }));
    *applied = Some(swapped);
    true
}

/// Called when a game starts or is found running, and when the settings are saved. Follows the games until none has a
/// mode of its own.
pub(crate) fn follow(app: &AppHandle) {
    // The tests' copy of Aster never changes this PC's power mode: nothing there would put it back.
    if crate::isolated_data_dir().is_some() || CLOSING.load(Ordering::Acquire) { return; }
    if FOLLOWING.swap(true, Ordering::AcqRel) { return; }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let step = app.clone();
            if tauri::async_runtime::spawn_blocking(move || sync(&step)).await.unwrap_or(false) {
                tokio::time::sleep(Duration::from_secs(1)).await;
                continue;
            }
            FOLLOWING.store(false, Ordering::Release);
            // A game that started in this very moment found somebody still following.
            if CLOSING.load(Ordering::Acquire) || chosen(&app).is_none() || FOLLOWING.swap(true, Ordering::AcqRel) { break; }
        }
    });
}

/// At the start: a mode left behind by an Aster that did not end by itself.
pub(crate) fn start(app: &AppHandle) {
    let Some(path) = file(app) else { return };
    let Some(swapped) = std::fs::read_to_string(&path).ok().and_then(|text| Swapped::read(&text)) else { return };
    // Put back before the note goes, and before a game can start: ended in between, the next start does it.
    swapped.undo();
    if swapped.left() { return crate::log::warn("power mode: the one before the last game is not back yet"); }
    let _ = std::fs::remove_file(&path);
    crate::log::info("power mode: the one before the last game is back, or the person's own choice stays");
}

/// Aster is being uninstalled: the same, without Aster running.
pub(crate) fn leave(data: &std::path::Path) {
    let path = data.join("power-mode-before.txt");
    let Some(swapped) = std::fs::read_to_string(&path).ok().and_then(|text| Swapped::read(&text)) else { return };
    swapped.undo();
    if !swapped.left() { let _ = std::fs::remove_file(&path); }
}

pub(crate) fn stop(app: &AppHandle) {
    let mut applied = APPLIED.lock().unwrap_or_else(|error| error.into_inner());
    CLOSING.store(true, Ordering::Release);
    put_back(app, &mut applied, "Aster is closing");
}
