//! Core 3.4.0 (his 3.3.0 tour 12, "Controller switch does not work"; board M34Dock, signed off 27 Dec): Home twice moves a
//! controller to the monitor (control/screens.rs), and now the dock there answers it. guide.rs's controller loop hands this
//! file every pad that is on the monitor, every time round; it turns their buttons and left stick into the dock's few
//! presses (A, B, X, the D-pad, L1/R1) and sends them to the dock's own window, which moves its ring and asks the main
//! window to act (music, friends, notices, open windows). While the dock shows, Core's main page hears nothing from those
//! pads, so the controls stay locked to their screen. Home is never one of these: it stays with home_frame, so Home twice
//! still brings the controller back.
//!
//! Without the monitor, or with the dock hidden, nothing here sends anything and the main page hears every pad as before.
//! Log prefix `[core:dock]`.

use std::collections::BTreeMap;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// A held direction repeats after this long, then this often.
const REPEAT_AFTER: Duration = Duration::from_millis(420);
const REPEAT_EVERY: Duration = Duration::from_millis(150);
/// The left stick counts as a direction past this.
const STICK: i32 = 16_000;

/// SDL's button numbers (SDL_GamepadButton) for what the dock answers, and the word the dock's window hears.
const PRESSES: [(u32, &str); 10] = [(0, "a"), (1, "b"), (2, "x"), (3, "y"), (9, "lb"), (10, "rb"), (11, "up"), (12, "down"), (13, "left"), (14, "right")];
const DIRECTIONS: [&str; 4] = ["up", "down", "left", "right"];

#[derive(Default)]
struct PadState { held: u32, since: BTreeMap<&'static str, Instant>, last_repeat: BTreeMap<&'static str, Instant> }

#[derive(Default)]
pub struct DockPads { pads: BTreeMap<u32, PadState>, hands: bool }

/// Pure: the presses for one pad this time round. `buttons`: SDL's bits; `stick`: the left stick (x, y), y down positive.
pub fn presses(state: &mut DockPads, id: u32, buttons: u32, stick: (i16, i16), now: Instant) -> Vec<&'static str> {
    let mut bits = buttons;
    let (x, y) = (i32::from(stick.0), i32::from(stick.1));
    if y < -STICK { bits |= 1 << 11; }
    if y > STICK { bits |= 1 << 12; }
    if x < -STICK { bits |= 1 << 13; }
    if x > STICK { bits |= 1 << 14; }
    let pad = state.pads.entry(id).or_default();
    let mut out = Vec::new();
    for (bit, word) in PRESSES {
        let down = bits & (1 << bit) != 0;
        let was = pad.held & (1 << bit) != 0;
        if down && !was {
            out.push(word);
            pad.since.insert(word, now);
            pad.last_repeat.remove(word);
        } else if down && DIRECTIONS.contains(&word) {
            let since = pad.since.get(word).copied().unwrap_or(now);
            let last = pad.last_repeat.get(word).copied();
            if now.duration_since(since) >= REPEAT_AFTER && last.is_none_or(|last| now.duration_since(last) >= REPEAT_EVERY) {
                out.push(word);
                pad.last_repeat.insert(word, now);
            }
        } else if !down {
            pad.since.remove(word);
            pad.last_repeat.remove(word);
        }
    }
    pad.held = bits;
    out
}

/// Whether the main page should hear nothing from this pad: it's on the monitor and the dock is up to answer it, or (3.5.0,
/// T34Dock) a film opened on the monitor takes it.
pub fn steals(id: u32) -> bool { super::control::screens::on_monitor(id) && (super::dock::visible() || super::dock::film_takes()) }

/// Pure (3.5.0): where a pad on the monitor's presses go: the dock's window while it shows, else the main window while a film
/// opened on the monitor takes them (its pause and time line), else nowhere.
pub fn target(visible: bool, film: bool) -> Option<&'static str> {
    if visible { Some(super::dock::LABEL) } else if film { Some("main") } else { None }
}

/// guide.rs's hook: every pad on the monitor (id, SDL's buttons, the left stick), every time round.
pub fn frame(app: &AppHandle, state: &mut DockPads, now: Instant, pads: impl Iterator<Item = (u32, u32, (i16, i16))>) {
    let visible = super::dock::visible();
    let to = target(visible, super::dock::film_takes());
    let mut seen = Vec::new();
    for (id, buttons, stick) in pads {
        seen.push(id);
        let words = presses(state, id, buttons, stick, now);
        let Some(to) = to else { continue };
        let event = if visible { "core-dock-pad" } else { "core-dock-film-pad" };
        for word in words { let _ = app.emit_to(to, event, serde_json::json!({ "press": word, "pad": id })); }
    }
    state.pads.retain(|id, _| seen.contains(id));
    let hands = visible && !seen.is_empty();
    if hands != state.hands {
        state.hands = hands;
        crate::log::info(&format!("[core:dock] {}", if hands { "a controller is on the dock" } else { "no controller on the dock" }));
        let _ = app.emit_to(super::dock::LABEL, "core-dock-hands", serde_json::json!({ "on": hands }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_press_is_sent_once_and_a_held_direction_repeats() {
        let mut state = DockPads::default();
        let start = Instant::now();
        assert_eq!(presses(&mut state, 1, 1, (0, 0), start), vec!["a"]);
        assert!(presses(&mut state, 1, 1, (0, 0), start + Duration::from_millis(500)).is_empty(), "A held is one press");
        assert_eq!(presses(&mut state, 1, 1 << 12, (0, 0), start + Duration::from_millis(600)), vec!["down"]);
        assert!(presses(&mut state, 1, 1 << 12, (0, 0), start + Duration::from_millis(900)).is_empty());
        assert_eq!(presses(&mut state, 1, 1 << 12, (0, 0), start + Duration::from_millis(1100)), vec!["down"], "repeats after 420 ms");
        assert!(presses(&mut state, 1, 1 << 12, (0, 0), start + Duration::from_millis(1200)).is_empty());
        assert_eq!(presses(&mut state, 1, 1 << 12, (0, 0), start + Duration::from_millis(1260)), vec!["down"], "then every 150 ms");
    }

    #[test]
    fn a_film_on_the_monitor_takes_the_presses_when_the_dock_is_hidden() {
        assert_eq!(target(true, true), Some(super::super::dock::LABEL), "the dock first");
        assert_eq!(target(false, true), Some("main"));
        assert_eq!(target(false, false), None);
    }

    #[test]
    fn the_left_stick_moves_the_ring_and_home_is_never_a_dock_press() {
        let mut state = DockPads::default();
        let now = Instant::now();
        assert_eq!(presses(&mut state, 2, 0, (30_000, 0), now), vec!["right"]);
        assert!(presses(&mut state, 3, 1 << 5, (0, 0), now).is_empty(), "Home stays with home_frame");
    }
}
