//! Core 4.0.0 (his 3.5.0 tour, item 18: Lossless Scaling in Quick Resume). The small hooks Aster's lossless_scaling.rs calls where
//! 3.5.0 refused while Lossless Scaling's own program was open (his starts with Windows, so every press was refused, and the
//! notice said Core had no reason):
//! - `make_room`: closes the program quietly so the direct way can run (eternal/lossless.rs), or, where it can't (it runs as
//!   administrator and Core doesn't), scales with its shortcut key beside it, the way that worked in 3.4.0, and tells the page
//!   why on `core-lossless-way` (one plain line, no path, nothing about the game but its id).
//! - `turned_off`: off pressed while the shortcut way scales: the key is pressed again, which turns it off.
//! The program comes back, minimised, when the scaling ends (lossless::give_back, called from lossless_scaling.rs `end`).

use serde::Serialize;
use tauri::{AppHandle, Emitter};

pub const WAY_EVENT: &str = "core-lossless-way";

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Way {
    pub game: String,
    /// "direct" (Core closed the program first) or "shortcut" (it stayed open; Core pressed its key).
    pub way: &'static str,
    pub reason: Option<String>,
}

/// Pure: the page's line for what `make_room` found.
pub fn way_for(game: &str, room: &super::lossless::Room) -> Option<Way> {
    use super::lossless::Room;
    match room {
        Room::Free => None,
        Room::Closed => Some(Way { game: game.to_owned(), way: "direct", reason: None }),
        Room::Kept(reason) => Some(Way { game: game.to_owned(), way: "shortcut", reason: Some(reason.clone()) }),
    }
}

/// Whether the direct way may go on for `game` now. False: the shortcut way took over (its press waits for the game to be in
/// front, `delay_ms` after it is, as 3.4.0's did). Blocking for up to a few seconds: call from a worker thread.
pub fn make_room(app: &AppHandle, game: &str, delay_ms: u64) -> bool {
    let room = super::lossless::make_room();
    let way = way_for(game, &room);
    if let Some(way) = &way { let _ = app.emit(WAY_EVENT, way); }
    if !matches!(room, super::lossless::Room::Kept(_)) { return true; }
    let (app, game) = (app.clone(), game.to_owned());
    std::thread::spawn(move || match super::lossless::toggle(&app, Some(game.clone()), delay_ms, 30, true) {
        Ok(on) => crate::log::info(&format!("[core:lossless] {game}: the shortcut way, scaling={on}")),
        Err(error) => crate::log::warn(&format!("[core:lossless] {game}: the shortcut way didn't press: {error}")),
    });
    false
}

/// Off pressed: when the shortcut way scales this game, its key is pressed once more (Lossless Scaling toggles).
pub fn turned_off(app: &AppHandle, game: Option<String>) {
    let Some(scaling) = super::lossless::scaling_game() else { return };
    if game.as_deref().is_some_and(|game| !scaling.is_empty() && scaling != game) { return; }
    let app = app.clone();
    std::thread::spawn(move || match super::lossless::toggle(&app, game, 1500, 30, false) {
        Ok(on) => crate::log::info(&format!("[core:lossless] turned off the shortcut way, scaling={on}")),
        Err(error) => crate::log::warn(&format!("[core:lossless] the shortcut way didn't turn off: {error}")),
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::eternal::lossless::Room;

    #[test]
    fn the_page_hears_which_way_and_why() {
        assert_eq!(way_for("steam:2668510", &Room::Free), None);
        assert_eq!(way_for("steam:2668510", &Room::Closed), Some(Way { game: "steam:2668510".into(), way: "direct", reason: None }));
        let kept = way_for("steam:2668510", &Room::Kept("Lossless Scaling runs as administrator".into())).unwrap();
        assert_eq!(kept.way, "shortcut");
        assert!(kept.reason.unwrap().contains("administrator"));
    }
}
