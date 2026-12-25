//! Core 3.1.0 (L2): a Steam game uninstalls without Steam's pop-up.
//!
//! On the 3.0.0 tour Uninstall opened Steam's own confirm dialog (`steam://uninstall/<id>`), which the controller couldn't
//! reach: 62 s with no input at all in his log. Now Core asks first itself (hold A 1 s with the ring, the controls map's
//! hold to confirm, in the page's own sheet), then Steam removes the game in the background through the same Remote
//! Downloads route Core uses to cancel a download (UninstallClientApp, steam_remote.rs). No Steam window comes up, which
//! keeps his silent-Steam rule. Only when Steam refuses that route does Core fall back to Steam's own dialog, and then it
//! follows the dialog like a store's window (framed, the pad as mouse and keyboard; launcher::follow_client_window). Core
//! 3.3.0: that fallback is Aster 1.2's removal (uninstall.rs `steam`), which asks Steam's page first, and Steam's window
//! comes to the front only from his press on "Hold A to open Steam's window" (`in_steams_window`).
//!
//! Nothing says "uninstalled" until Steam's install record (appmanifest_<id>.acf) is gone. Every step is logged as
//! `[core:uninstall]`.

use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

use crate::model::Game;

/// How long Core waits for Steam's record to go after Steam took the request.
const RECORD_WAIT: Duration = Duration::from_secs(10 * 60);
/// After this long with the record still there, the page hears that Steam is slow (still waiting).
const SLOW_AFTER: Duration = Duration::from_secs(90);

/// What the page hears while an uninstall goes (`core-uninstall` event): the game's id and one of these words. "steam-dialog"
/// (3.3.0): only Steam's own window can remove it, so the page asks before that window opens.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Step { Asked, Slow, SteamDialog, Failed }

impl Step {
    pub fn word(self) -> &'static str {
        match self { Step::Asked => "asked", Step::Slow => "slow", Step::SteamDialog => "steam-dialog", Step::Failed => "failed" }
    }
}

/// Whether the game is gone by Steam's own record: no record, or a record that no longer says installed.
pub fn record_gone(exists: bool, still_installed: bool) -> bool {
    !exists || !still_installed
}

#[derive(serde::Serialize, Clone)]
struct Said { id: String, step: &'static str }

fn say(app: &AppHandle, id: &str, step: Step) {
    let _ = app.emit("core-uninstall", Said { id: id.to_string(), step: step.word() });
}

fn record(appid: u32, game: &Game) -> Option<PathBuf> {
    crate::library::steam::manifest_path(appid).or_else(|| {
        let dir = game.install_dir.as_deref()?;
        let apps = std::path::Path::new(dir).parent()?.parent()?;
        Some(apps.join(format!("appmanifest_{appid}.acf")))
    })
}

fn installed_by_record(path: &std::path::Path) -> (bool, bool) {
    if !path.exists() { return (false, false); }
    let installed = crate::library::steam::read_manifest(path).is_none_or(|manifest| manifest.installed());
    (true, installed)
}

/// Starts a Steam game's uninstall after Core's own confirm (the page already asked). Returns at once; the page hears
/// `game-uninstalled` once Steam's record is gone, and `core-uninstall` for the steps between.
pub fn start(app: &AppHandle, game: &Game) -> Result<(), String> {
    let appid: u32 = game.source_id.parse().map_err(|_| "Not a Steam game")?;
    let path = record(appid, game).ok_or("Steam didn't say where this game is")?;
    let (app, game) = (app.clone(), game.clone());
    crate::log::info(&format!("[core:uninstall] {}: confirmed in Core; asking Steam to remove it in the background", game.id));
    tauri::async_runtime::spawn(async move {
        #[cfg(windows)]
        let quiet = crate::eternal::steam_remote::uninstall_quiet(&app, &game.id, appid).await;
        #[cfg(not(windows))]
        let quiet: Result<(), String> = Err("only on Windows".into());
        match quiet {
            Ok(()) => {
                say(&app, &game.id, Step::Asked);
                wait_for_record(app, game.id.clone(), path).await;
            }
            Err(why) => {
                crate::log::info(&format!("[core:uninstall] {}: the background route didn't work ({why}); asking Steam's own page", game.id));
                follow(app, game, false).await;
            }
        }
    });
    Ok(())
}

/// Core 3.3.0: he pressed "Open Steam's window" after the background couldn't do it: Steam asks there, in front, with the
/// controller on it. Returns at once, like `start`.
pub fn in_steams_window(app: &AppHandle, game: &Game) {
    crate::log::info(&format!("[core:uninstall] {}: his press: Steam's own window, followed for the controller", game.id));
    tauri::async_runtime::spawn(follow(app.clone(), game.clone(), true));
}

/// Aster 1.2's own removal (uninstall.rs), which follows Steam to the end and says "game-uninstalled". Without `window`
/// Steam never comes to the front: where only its window can do it, the page asks him first.
async fn follow(app: AppHandle, game: Game, window: bool) {
    #[cfg(windows)]
    let fallback = tauri::async_runtime::spawn_blocking({
        let (app, game) = (app.clone(), game.clone());
        move || crate::uninstall::steam_fallback(&app, &game, window)
    }).await.map_err(|error| error.to_string()).and_then(|result| result);
    #[cfg(windows)]
    let asks = fallback.as_ref().is_err_and(|error| error == crate::uninstall::STEAM_ASKS);
    #[cfg(not(windows))]
    let _ = window;
    #[cfg(not(windows))]
    let (fallback, asks): (Result<(), String>, bool) = (Err("only on Windows".into()), false);
    match fallback {
        Ok(()) => {}
        Err(_) if asks => {
            crate::log::info(&format!("[core:uninstall] {}: only Steam's own window can remove it; asking him before it opens", game.id));
            say(&app, &game.id, Step::SteamDialog);
        }
        Err(error) => {
            crate::log::warn(&format!("[core:uninstall] {}: that didn't remove it either ({error})", game.id));
            say(&app, &game.id, Step::Failed);
        }
    }
}

async fn wait_for_record(app: AppHandle, id: String, path: PathBuf) {
    let started = Instant::now();
    let mut slow = false;
    while started.elapsed() < RECORD_WAIT {
        tokio::time::sleep(Duration::from_secs(1)).await;
        let (exists, installed) = installed_by_record(&path);
        if record_gone(exists, installed) {
            crate::log::info(&format!("[core:uninstall] {id}: Steam's install record is gone after {} s; uninstalled", started.elapsed().as_secs()));
            let _ = app.emit("game-uninstalled", id);
            return;
        }
        if !slow && started.elapsed() >= SLOW_AFTER {
            slow = true;
            crate::log::info(&format!("[core:uninstall] {id}: Steam's record is still there after {} s; still waiting", started.elapsed().as_secs()));
            say(&app, &id, Step::Slow);
        }
    }
    crate::log::warn(&format!("[core:uninstall] {id}: Steam's record was still there after {} min; Core says nothing was removed", RECORD_WAIT.as_secs() / 60));
    say(&app, &id, Step::Failed);
}

/// Core 3.1.0 (L3): a program in a game's folder that removes or cleans it up rather than plays it: Windows' and Inno's
/// uninstallers (unins000.exe, uninstall.exe) and cleaners like Bloons' Cleaner-BTD6.exe. Such a process never starts
/// a game session (launcher.rs matches a game by its folder; a name the game itself lists still counts).
pub fn is_cleaner(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    let stem = name.strip_suffix(".exe").unwrap_or(&name);
    stem.starts_with("unins") || stem.contains("uninstall") || stem.starts_with("cleaner")
        || ["-cleaner", "_cleaner", " cleaner", "cleaner-", "cleaner_"].iter().any(|part| stem.contains(part))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gone_only_by_steams_record() {
        assert!(record_gone(false, false));
        assert!(record_gone(true, false));
        assert!(!record_gone(true, true));
        assert_eq!(Step::SteamDialog.word(), "steam-dialog");
    }

    #[test]
    fn cleaners_and_uninstallers_are_not_the_game() {
        for name in ["Cleaner-BTD6.exe", "unins000.exe", "Uninstall.exe", "uninst.exe", "game_cleaner.exe", "UnityCrashHandler_Uninstall.exe"] {
            assert!(is_cleaner(name), "{name}");
        }
        for name in ["BloonsTD6.exe", "CrimeSceneCleaner.exe", "PowerWashSimulator.exe", "eldenring.exe"] {
            assert!(!is_cleaner(name), "{name}");
        }
    }
}
