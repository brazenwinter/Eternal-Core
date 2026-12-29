//! Core 3.3.0 (S2, boards Tour32Second, Tour32TwoScreens): a game, or a Stremio film, opened on the monitor under the TV while
//! Core stays on the TV. Asked BESIDE his screen choice: the chosen screen (screen_choice.rs) never changes; one launch, or
//! one film, goes to the monitor, and "Move to the TV" brings it back.
//!
//! - A game: armed from its Options before the launch; Warp's placing (launch_curtain.rs) asks `launch_output` for the
//!   screen and puts the game's window on the monitor instead of the TV.
//! - A film: picture in picture's window glides to fill the monitor (pip.rs's glide), and back to its corner on the TV.
//! - The monitor off when he asks: it opens on the TV, with one notice. The monitor going away: everything comes back.
//!
//! Log prefix `[core:second]`.

use serde::Serialize;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// The game armed for its next launch, and since when (an arm older than two minutes is forgotten).
static ARMED: Mutex<Option<(String, Instant)>> = Mutex::new(None);
/// The game whose window is on the monitor now, and the launch that put it there: its next launch goes to the TV again.
static GAME: Mutex<Option<(String, Instant)>> = Mutex::new(None);
/// Picture in picture fills the monitor now.
static FILM: Mutex<Option<String>> = Mutex::new(None);
const ARM_FOR: Duration = Duration::from_secs(120);

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> { mutex.lock().unwrap_or_else(|error| error.into_inner()) }

/// Pure: whether an arm still stands for this game.
pub fn armed_for(armed: Option<&(String, Instant)>, game_id: &str, now: Instant) -> bool {
    armed.is_some_and(|(id, at)| id == game_id && now.duration_since(*at) < ARM_FOR)
}

/// Core 3.4.0 (tour 10, launcher_tv.rs): whether this game is going to the monitor (armed for its launch, or its window
/// is there now), so its launcher windows stay where they opened. Reads only; never takes the arm.
pub fn headed_for_monitor(game_id: &str) -> bool {
    armed_for(lock(&ARMED).as_ref(), game_id, Instant::now()) || lock(&GAME).as_ref().is_some_and(|(id, _)| id == game_id)
}

/// Pure: whether this launch of the game is the one that is on the monitor.
fn on_monitor_for(game: Option<&(String, Instant)>, game_id: &str, launch: Instant) -> bool {
    game.is_some_and(|(id, at)| id == game_id && *at == launch)
}

fn running(app: &AppHandle, game_id: &str) -> bool {
    app.try_state::<crate::store::AppState>().is_some_and(|state| state.running.lock().is_ok_and(|rows| rows.iter().any(|row| row.id == game_id)))
}

/// Warp's placing asks where this game's window goes. Some(the monitor) for a game opened on the second screen; None leaves
/// it to his screen choice, as always. `launch`: when this launch was asked for (it can place more than one window).
pub fn launch_output(app: &AppHandle, game_id: &str, launch: Instant) -> Option<String> {
    if on_monitor_for(lock(&GAME).as_ref(), game_id, launch) {
        return super::two_screens::layout(app).lower.map(|screen| screen.id);
    }
    {
        let mut game = lock(&GAME);
        if game.as_ref().is_some_and(|(id, _)| id == game_id) { *game = None; } // an earlier launch, over now
    }
    let now = Instant::now();
    let mut armed = lock(&ARMED);
    if !armed_for(armed.as_ref(), game_id, now) { return None; }
    armed.take();
    drop(armed);
    match super::two_screens::layout(app).lower {
        Some(screen) => {
            super::screen_controls::wake_if_asleep(app);
            crate::log::info(&format!("[core:second] {game_id} opens on {}; Core stays on the TV", screen.name));
            *lock(&GAME) = Some((game_id.to_owned(), launch));
            let _ = app.emit_to("main", "core-second-open", serde_json::json!({ "kind": "game", "id": game_id, "on": "monitor" }));
            Some(screen.id)
        }
        None => {
            crate::log::info(&format!("[core:second] {game_id}: the monitor is off, so it opens on the TV"));
            let _ = app.emit_to("main", "core-second-open", serde_json::json!({ "kind": "game", "id": game_id, "on": "tv", "monitorOff": true }));
            None
        }
    }
}

/// The TV: his chosen screen, else the screen Core found as the TV.
#[cfg(windows)]
fn tv_output(app: &AppHandle) -> Option<String> {
    crate::display_modes::destination(app).or_else(|| super::two_screens::layout(app).tv.map(|screen| screen.id))
}

fn game_to_tv(app: &AppHandle, why: &str) -> bool {
    let Some((id, _)) = lock(&GAME).take() else { return false };
    #[cfg(windows)]
    if let Some(output) = tv_output(app) { crate::launch_curtain::move_game_to_display(&output); }
    crate::log::info(&format!("[core:second] {id} back on the TV ({why})"));
    let _ = app.emit_to("main", "core-second-open", serde_json::json!({ "kind": "game", "id": id, "on": "tv" }));
    true
}

#[cfg(windows)]
fn monitor_rect(app: &AppHandle) -> Option<super::pip::Rect> {
    let screen = super::two_screens::layout(app).lower?;
    Some(super::pip::Rect { x: screen.x, y: screen.y, width: screen.width as i32, height: screen.height as i32 })
}

fn film_to_monitor(app: &AppHandle, title: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        if !super::pip::is_open() { return Err("Nothing is playing in picture in picture".into()); }
        let target = monitor_rect(app).ok_or("The monitor isn't on")?;
        super::screen_controls::wake_if_asleep(app);
        super::pip::glide(app, target, 320)?;
        *lock(&FILM) = Some(title.to_owned());
        crate::log::info("[core:second] the film fills the monitor; Core stays on the TV");
        let _ = app.emit_to("main", "core-second-open", serde_json::json!({ "kind": "film", "on": "monitor" }));
        Ok(())
    }
    #[cfg(not(windows))]
    { let _ = (app, title); Err("Needs Windows".into()) }
}

fn film_to_tv(app: &AppHandle, why: &str) -> bool {
    if lock(&FILM).take().is_none() { return false; }
    #[cfg(windows)]
    if super::pip::is_open() {
        // Back to its corner on the TV, where picture in picture lives. (3.3.0 join: pip::place took a sixth argument in the
        // shell slice, Home + stick's kept spot; none here, as the screens slice placed it.)
        let _ = super::pip::place(app, super::pip::Corner::BottomRight, super::pip::Size::Medium, None, 320, None);
    }
    crate::log::info(&format!("[core:second] the film is back in picture in picture on the TV ({why})"));
    let _ = app.emit_to("main", "core-second-open", serde_json::json!({ "kind": "film", "on": "tv" }));
    true
}

/// The monitor went away: the game and the film come back to the TV (two_screens.rs's watch).
pub fn monitor_changed(app: &AppHandle, here: bool) {
    if here {
        // Core 3.3.0 (review): the monitor is somewhere else on the desktop now (the TV's resolution changed, Windows
        // renumbered its screens): the film goes on filling it.
        #[cfg(windows)]
        if lock(&FILM).is_some() && super::pip::is_open() { if let Some(target) = monitor_rect(app) { let _ = super::pip::glide(app, target, 0); } }
        return;
    }
    let game = game_to_tv(app, "the monitor went away");
    let film = film_to_tv(app, "the monitor went away");
    if game || film {
        let _ = app.emit_to("main", "core-second-open", serde_json::json!({ "kind": "gone", "game": game, "film": film }));
    }
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SecondOpen { pub game: Option<String>, pub armed: Option<String>, pub film: Option<String> }

pub fn state(app: &AppHandle) -> SecondOpen {
    // A game that ended took its place on the monitor with it.
    let ended = lock(&GAME).clone().filter(|(id, _)| !running(app, id));
    if ended.is_some() { lock(&GAME).take(); }
    if lock(&FILM).is_some() && !super::pip::is_open() { lock(&FILM).take(); }
    SecondOpen {
        game: lock(&GAME).as_ref().map(|(id, _)| id.clone()),
        armed: lock(&ARMED).as_ref().filter(|(_, at)| at.elapsed() < ARM_FOR).map(|(id, _)| id.clone()),
        film: lock(&FILM).clone(),
    }
}

pub fn report(app: &AppHandle) -> serde_json::Value {
    let now = state(app);
    serde_json::json!({ "onMonitorGame": now.game, "onMonitorFilm": now.film.is_some() })
}

/// What's on the monitor now (the game's Options and the Screens card).
#[tauri::command]
pub async fn core_second_open_state(app: AppHandle) -> SecondOpen { state(&app) }

/// "Open on the second screen" for a game: its next launch goes to the monitor.
#[tauri::command]
pub async fn core_second_arm(game_id: String) -> Result<(), String> {
    if game_id.is_empty() || game_id.len() > 300 { return Err("No game".into()); }
    *lock(&ARMED) = Some((game_id.clone(), Instant::now()));
    crate::log::info(&format!("[core:second] {game_id}: its next launch goes to the monitor"));
    Ok(())
}

/// "Move to the TV" (a game or the film), or the film to the monitor (`to`: "tv" | "monitor"; `what`: "game" | "film").
#[tauri::command]
pub async fn core_second_move(app: AppHandle, what: String, to: String, title: Option<String>) -> Result<SecondOpen, String> {
    tauri::async_runtime::spawn_blocking(move || {
        match (what.as_str(), to.as_str()) {
            ("game", "tv") => { game_to_tv(&app, "he asked"); }
            ("film", "tv") => { film_to_tv(&app, "he asked"); }
            ("film", "monitor") => film_to_monitor(&app, title.as_deref().unwrap_or(""))?,
            _ => return Err("Core can't move that".to_owned()),
        }
        Ok(state(&app))
    }).await.map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_arm_stands_for_its_game_for_two_minutes() {
        let now = Instant::now();
        let armed = Some(("steam-1".to_owned(), now));
        assert!(armed_for(armed.as_ref(), "steam-1", now + Duration::from_secs(30)));
        assert!(!armed_for(armed.as_ref(), "steam-2", now));
        assert!(!armed_for(armed.as_ref(), "steam-1", now + Duration::from_secs(121)));
        assert!(!armed_for(None, "steam-1", now));
    }

    #[test]
    fn the_monitor_is_for_that_launch_alone() {
        let first = Instant::now();
        let game = Some(("steam-1".to_owned(), first));
        assert!(on_monitor_for(game.as_ref(), "steam-1", first), "its second window goes there too");
        assert!(!on_monitor_for(game.as_ref(), "steam-1", first + Duration::from_secs(900)), "played again: on the TV");
        assert!(!on_monitor_for(game.as_ref(), "steam-2", first));
        assert!(!on_monitor_for(None, "steam-1", first));
    }
}
