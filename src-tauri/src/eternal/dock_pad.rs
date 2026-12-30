//! Core 3.4.0 (his 3.3.0 tour 12, "Controller switch does not work"; board M34Dock, signed off 27 Dec): Home twice moves a
//! controller to the monitor (control/screens.rs), and now the dock there answers it. guide.rs's controller loop hands this
//! file every pad that is on the monitor, every time round; it turns their buttons and left stick into the dock's few
//! presses (A, B, X, the D-pad, L1/R1) and sends them to the dock's own window, which moves its ring and asks the main
//! window to act (music, friends, notices, open windows). While the dock shows, Core's main page hears nothing from those
//! pads, so the controls stay locked to their screen. Home is never one of these: it stays with home_frame, so Home twice
//! still brings the controller back.
//!
//! Core 4.0.0 (the monitor's pages, pages/contract.ts): also L2 and R2 and the right stick (a flick left or right clears a notice,
//! up and down scroll a guide and repeat while held), so a page gets every press the contract names.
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
/// Core 4.0.0: the right stick counts as a flick past this, and the triggers as pressed past this.
const RIGHT_STICK: i32 = 20_000;
const TRIGGER: i32 = 16_000;
/// Bits past SDL's buttons for the presses read from axes (SDL has 26 buttons; Core's own Steam bit is 26).
const L2_BIT: u32 = 27;
const R2_BIT: u32 = 28;
const RS_UP_BIT: u32 = 29;
const RS_DOWN_BIT: u32 = 30;
const RS_LEFT_BIT: u32 = 31;

/// SDL's button numbers (SDL_GamepadButton) for what the dock answers, and the word the dock's window hears.
const PRESSES: [(u32, &str); 15] = [(0, "a"), (1, "b"), (2, "x"), (3, "y"), (9, "lb"), (10, "rb"), (11, "up"), (12, "down"), (13, "left"), (14, "right"),
    (L2_BIT, "l2"), (R2_BIT, "r2"), (RS_UP_BIT, "rs-up"), (RS_DOWN_BIT, "rs-down"), (RS_LEFT_BIT, "rs-left")];
/// Held, these repeat (the right stick's up and down scroll; a flick left or right is one press).
const DIRECTIONS: [&str; 6] = ["up", "down", "left", "right", "rs-up", "rs-down"];

#[derive(Default)]
struct PadState { held: u32, rs_right: bool, since: BTreeMap<&'static str, Instant>, last_repeat: BTreeMap<&'static str, Instant> }

#[derive(Default)]
pub struct DockPads { pads: BTreeMap<u32, PadState>, hands: bool }

/// Pure: the presses for one pad this time round. `buttons`: SDL's bits; `axes`: SDL's six (left x, left y, right x, right y,
/// left trigger, right trigger), y down positive.
pub fn presses(state: &mut DockPads, id: u32, buttons: u32, axes: [i16; 6], now: Instant) -> Vec<&'static str> {
    let mut bits = buttons & ((1 << L2_BIT) - 1);
    let [x, y, rx, ry, lt, rt] = axes.map(i32::from);
    if y < -STICK { bits |= 1 << 11; }
    if y > STICK { bits |= 1 << 12; }
    if x < -STICK { bits |= 1 << 13; }
    if x > STICK { bits |= 1 << 14; }
    if lt > TRIGGER { bits |= 1 << L2_BIT; }
    if rt > TRIGGER { bits |= 1 << R2_BIT; }
    if ry < -RIGHT_STICK { bits |= 1 << RS_UP_BIT; }
    if ry > RIGHT_STICK { bits |= 1 << RS_DOWN_BIT; }
    if rx < -RIGHT_STICK { bits |= 1 << RS_LEFT_BIT; }
    let pad = state.pads.entry(id).or_default();
    let mut out = Vec::new();
    // Bit 31 is the last one a u32 has, so a flick right is kept apart.
    let rs_right = rx > RIGHT_STICK;
    if rs_right && !pad.rs_right { out.push("rs-right"); }
    pad.rs_right = rs_right;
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
pub fn frame(app: &AppHandle, state: &mut DockPads, now: Instant, pads: impl Iterator<Item = (u32, u32, [i16; 6])>) {
    let visible = super::dock::visible();
    let to = target(visible, super::dock::film_takes());
    let mut seen = Vec::new();
    for (id, buttons, axes) in pads {
        seen.push(id);
        let words = presses(state, id, buttons, axes, now);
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
        assert_eq!(presses(&mut state, 1, 1, [0; 6], start), vec!["a"]);
        assert!(presses(&mut state, 1, 1, [0; 6], start + Duration::from_millis(500)).is_empty(), "A held is one press");
        assert_eq!(presses(&mut state, 1, 1 << 12, [0; 6], start + Duration::from_millis(600)), vec!["down"]);
        assert!(presses(&mut state, 1, 1 << 12, [0; 6], start + Duration::from_millis(900)).is_empty());
        assert_eq!(presses(&mut state, 1, 1 << 12, [0; 6], start + Duration::from_millis(1100)), vec!["down"], "repeats after 420 ms");
        assert!(presses(&mut state, 1, 1 << 12, [0; 6], start + Duration::from_millis(1200)).is_empty());
        assert_eq!(presses(&mut state, 1, 1 << 12, [0; 6], start + Duration::from_millis(1260)), vec!["down"], "then every 150 ms");
    }

    #[test]
    fn the_triggers_and_the_right_stick_reach_the_pages() {
        let mut state = DockPads::default();
        let now = Instant::now();
        assert_eq!(presses(&mut state, 4, 0, [0, 0, 0, 0, 30_000, 0], now), vec!["l2"]);
        assert!(presses(&mut state, 4, 0, [0, 0, 0, 0, 30_000, 0], now + Duration::from_millis(600)).is_empty(), "a held trigger is one press");
        assert_eq!(presses(&mut state, 5, 0, [0, 0, 30_000, 0, 0, 0], now), vec!["rs-right"], "a flick right clears a notice");
        assert!(presses(&mut state, 5, 0, [0, 0, 30_000, 0, 0, 0], now + Duration::from_millis(900)).is_empty(), "a flick never repeats");
        assert_eq!(presses(&mut state, 5, 0, [0, 0, -30_000, 0, 0, 0], now + Duration::from_millis(950)), vec!["rs-left"]);
        assert_eq!(presses(&mut state, 6, 0, [0, 0, 0, 30_000, 0, 0], now), vec!["rs-down"]);
        assert_eq!(presses(&mut state, 6, 0, [0, 0, 0, 30_000, 0, 0], now + Duration::from_millis(500)), vec!["rs-down"], "the right stick scrolls while held");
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
        assert_eq!(presses(&mut state, 2, 0, [30_000, 0, 0, 0, 0, 0], now), vec!["right"]);
        assert!(presses(&mut state, 3, 1 << 5, [0; 6], now).is_empty(), "Home stays with home_frame");
    }
}
