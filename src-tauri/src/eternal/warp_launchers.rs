//! Core 2.0.0, Warp over launchers (Vonn's 1.4.0 tour: "if a launcher is required for the game it still shouldn't
//! take over the screen, warp should stay the focus").
//!
//! Aster's launch watcher (launch_curtain.rs) treats a launcher's drawn window as a page the player has to use and
//! ends the launch scene for it, so the Rockstar Games Launcher (and the others below) took the screen. While Warp
//! is on, a known platform launcher's main window is cover instead: Warp stays in front until the game's own
//! window appears. Core steps aside when the launcher asks for something: at once for a dialog or a window it
//! owns (a sign-in, a licence, an update question), when the player presses A on Warp ("Launcher needs you"),
//! or by itself once the launcher has been up for 20 seconds without the game. One hook in launch_curtain.rs's
//! `configuration_window` asks `covers`.

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

/// Warp steps aside by itself once a launcher has been up this long without the game.
const PATIENCE: Duration = Duration::from_secs(20);
/// A launcher seen again after this long belongs to a new launch.
const FORGET: Duration = Duration::from_secs(180);

/// Platform launchers that carry on to the game by themselves (no Play button to press): their windows are cover.
/// Rockstar's plain Launcher.exe, PlayGTAV and PlayRDR2 come from Aster's own list (launch_curtain::launcher_image).
const NAMES: [(&str, &str); 9] = [
    ("eadesktop.exe", "EA app"), ("ealauncher.exe", "EA app"),
    ("upc.exe", "Ubisoft Connect"), ("ubisoftconnect.exe", "Ubisoft Connect"), ("uplay.exe", "Ubisoft Connect"),
    ("battle.net.exe", "Battle.net"), ("epicgameslauncher.exe", "Epic Games Launcher"),
    ("rockstar-games-launcher.exe", "Rockstar Games Launcher"), ("socialclubhelper.exe", "Rockstar Games Launcher"),
];

struct Seen { first: Instant, last: Instant, name: &'static str, released: bool }

static SEEN: LazyLock<Mutex<HashMap<u32, Seen>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static ASKED: AtomicBool = AtomicBool::new(false);

fn known(exe: &Path) -> Option<&'static str> {
    let file = exe.file_name()?.to_string_lossy().to_ascii_lowercase();
    if let Some((_, name)) = NAMES.iter().find(|(entry, _)| *entry == file) { return Some(name); }
    let path = exe.to_string_lossy();
    if crate::launch_curtain::launcher_image(&path) && !file.starts_with("red") { return Some("Rockstar Games Launcher"); }
    None
}

/// Whether Warp keeps covering this launcher window (true) or lets Aster treat it as a page to use (false).
/// `asking`: the window is a dialog or is owned by another window (the launcher wants an answer).
pub(crate) fn covers(pid: u32, exe: &Path, asking: bool) -> bool {
    if !crate::eternal::warp::warp_on() { return false; }
    let Some(name) = known(exe) else { return false };
    let now = Instant::now();
    let Ok(mut seen) = SEEN.lock() else { return false };
    seen.retain(|_, entry| now.duration_since(entry.last) < FORGET);
    let entry = seen.entry(pid).or_insert_with(|| {
        crate::log::info(&format!("[core] warp: {name} is up; Warp stays in front until the game appears"));
        Seen { first: now, last: now, name, released: false }
    });
    entry.last = now;
    if entry.released { return false; }
    let why = if asking { Some("it asks for an answer") }
        else if ASKED.swap(false, Ordering::Relaxed) { Some("A pressed on Warp") }
        else if now.duration_since(entry.first) >= PATIENCE { Some("20 seconds without the game") }
        else { None };
    if let Some(why) = why {
        entry.released = true;
        crate::log::info(&format!("[core] warp: stepping aside for {} ({why})", entry.name));
        return false;
    }
    true
}

#[derive(serde::Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct State {
    /// The launcher Warp is covering now.
    pub covering: Option<String>,
    /// A launcher Warp stepped aside for, in the last few seconds.
    pub stepped_aside: Option<String>,
}

/// What Warp's launch screen shows: "Ⓐ Launcher needs you" while it covers one, the words after it stepped aside.
pub fn state() -> State {
    let now = Instant::now();
    let Ok(seen) = SEEN.lock() else { return State::default() };
    let recent = |entry: &&Seen| now.duration_since(entry.last) < Duration::from_secs(3);
    State {
        covering: seen.values().filter(recent).find(|entry| !entry.released).map(|entry| entry.name.to_string()),
        stepped_aside: seen.values().filter(recent).find(|entry| entry.released).map(|entry| entry.name.to_string()),
    }
}

/// A on Warp while it covers a launcher: the next look lets the launcher through.
pub fn step_aside() { ASKED.store(true, Ordering::Relaxed); }

#[cfg(test)]
mod tests {
    #[test]
    fn knows_platform_launchers_only() {
        assert_eq!(super::known(std::path::Path::new(r"C:\Program Files\Electronic Arts\EA Desktop\EA Desktop\EADesktop.exe")), Some("EA app"));
        assert_eq!(super::known(std::path::Path::new(r"C:\Games\Foo\FooLauncher.exe")), None);
    }
}
