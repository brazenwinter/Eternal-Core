//! Core 2.3.0: shortcuts over a game (the controls map, src/eternal/controls/map.ts and shortcuts.ts). View (Select) +
//! another button is a shortcut; outside a game the page reads them (src/input.ts). Over a game Core's page doesn't have
//! the pad, so guide.rs's controller loop hands every frame to `pad` here, which runs only the shortcuts the player set to
//! work "In games" (off by default; picture in picture stays pip.rs's own): it tells the page which one to run (the
//! "core-shortcut" event), with the map's two holds (0.6 s, and 1 s for anything final such as Sleep).
//! Also the Mute shortcut's command: Windows' own mute key, so Windows' volume and Core's notice follow as for the key.

use serde::Deserialize;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// The map's two hold lengths (HOLD_MS, CONFIRM_MS) and its tap limit.
pub const HOLD: Duration = Duration::from_millis(600);
pub const CONFIRM: Duration = Duration::from_millis(1000);
const TAP_LIMIT: Duration = Duration::from_millis(420);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Gesture { Tap, Hold, Confirm }

/// One shortcut as the page sends it: its combination (map.ts comboKey), what it does, and whether it works over games.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry { pub combo: String, pub action: String, #[serde(default)] pub in_games: bool }

#[derive(Clone, Debug, PartialEq)]
struct Shortcut { view: bool, mask: u32, gesture: Gesture, action: String }

// Bits of a chord, SDL's own button numbers (SDL 3), with the two triggers after them.
const LT: u32 = 1 << 26;
const RT: u32 = 1 << 27;
/// SDL's paddles (back buttons): they can be a shortcut on their own.
const SPARES: u32 = (1 << 16) | (1 << 17) | (1 << 18) | (1 << 19);

fn bit(name: &str) -> Option<u32> {
    Some(match name {
        "a" => 1 << 0, "b" => 1 << 1, "x" => 1 << 2, "y" => 1 << 3, "menu" => 1 << 6, "l3" => 1 << 7, "r3" => 1 << 8,
        "lb" => 1 << 9, "rb" => 1 << 10, "up" => 1 << 11, "down" => 1 << 12, "left" => 1 << 13, "right" => 1 << 14,
        "r4" | "p2" => 1 << 16, "l4" | "p1" => 1 << 17, "r5" => 1 << 18, "l5" => 1 << 19, "lt" => LT, "rt" => RT,
        _ => return None,
    })
}

fn parse(entry: &Entry) -> Option<Shortcut> {
    let (list, gesture) = match entry.combo.split_once('@') {
        None => (entry.combo.as_str(), Gesture::Tap),
        Some((list, "hold")) => (list, Gesture::Hold),
        Some((list, "confirm")) => (list, Gesture::Confirm),
        Some(_) => return None,
    };
    let mut view = false;
    let mut mask = 0u32;
    for name in list.split('+').filter(|name| !name.is_empty()) {
        if name == "view" { view = true; continue; }
        mask |= bit(name)?;
    }
    // A shortcut is View + buttons, or back buttons alone.
    let valid = mask != 0 && (view || mask & !SPARES == 0);
    valid.then(|| Shortcut { view, mask, gesture, action: entry.action.clone() })
}

/// The shortcuts that work over games: only those he set "In games" (the page sends the whole table).
fn in_games(list: &[Entry]) -> Vec<Shortcut> {
    list.iter().filter(|entry| entry.in_games && entry.action != "pip").filter_map(parse).collect()
}

#[derive(Default)]
struct Reader {
    previous: (bool, u32),
    pending: Option<(bool, u32, Instant, bool)>,
}

impl Reader {
    /// One frame: whether View is down and the chord's other buttons. Returns the shortcut to run, if one is due.
    fn sample(&mut self, table: &[Shortcut], now: Instant, view: bool, mask: u32) -> Option<String> {
        let chord = if view { mask } else { mask & SPARES };
        let (was_view, was) = self.previous;
        self.previous = (view, chord);
        let find = |view: bool, mask: u32, gesture: Gesture| table.iter().find(|s| s.view == view && s.mask == mask && s.gesture == gesture);
        // A button joined: a new chord starts (a tap-only shortcut runs at once).
        if chord != 0 && (chord & !was != 0 || view != was_view) {
            let tap = find(view, chord, Gesture::Tap);
            let later = find(view, chord, Gesture::Hold).or_else(|| find(view, chord, Gesture::Confirm));
            self.pending = Some((view, chord, now, false));
            if let (Some(tap), None) = (tap, later) {
                self.pending = Some((view, chord, now, true));
                return Some(tap.action.clone());
            }
            return None;
        }
        let (pview, pmask, started, fired) = self.pending?;
        if chord == pmask && view == pview {
            if fired { return None; }
            let held = now.saturating_duration_since(started);
            if let Some(hold) = find(pview, pmask, Gesture::Hold).filter(|_| held >= HOLD) {
                self.pending = Some((pview, pmask, started, true));
                return Some(hold.action.clone());
            }
            if let Some(confirm) = find(pview, pmask, Gesture::Confirm).filter(|_| held >= CONFIRM) {
                self.pending = Some((pview, pmask, started, true));
                return Some(confirm.action.clone());
            }
            return None;
        }
        // A button was let go: a quick press is the chord's tap.
        self.pending = None;
        if fired || now.saturating_duration_since(started) > TAP_LIMIT { return None; }
        find(pview, pmask, Gesture::Tap).map(|tap| tap.action.clone())
    }
}

static TABLE: Mutex<Vec<Shortcut>> = Mutex::new(Vec::new());
static READER: Mutex<Option<Reader>> = Mutex::new(None);

/// The page's shortcut table (Settings › Controllers › Shortcuts); only the "In games" ones are kept here.
pub fn set_table(list: &[Entry]) {
    let kept = in_games(list);
    crate::log::info(&format!("[core:shortcuts] {} shortcut(s) work over games", kept.len()));
    *TABLE.lock().unwrap_or_else(|e| e.into_inner()) = kept;
}

/// guide.rs, every frame of a game in front: each pad's View and the rest of its buttons (SDL numbers, triggers as LT/RT).
pub(crate) fn pad(app: &AppHandle, pads: impl Iterator<Item = (bool, u32)>) {
    let table = TABLE.lock().unwrap_or_else(|e| e.into_inner());
    if table.is_empty() { return; }
    let (mut view, mut mask, mut spares) = (false, 0u32, 0u32);
    for (pad_view, pad_mask) in pads {
        if pad_view { view = true; mask |= pad_mask; }
        spares |= pad_mask & SPARES;
    }
    let mut reader = READER.lock().unwrap_or_else(|e| e.into_inner());
    let action = reader.get_or_insert_with(Reader::default).sample(&table, Instant::now(), view, if view { mask } else { spares });
    if let Some(action) = action {
        crate::log::info(&format!("[core:shortcuts] over a game: {action}"));
        let _ = app.emit_to("main", "core-shortcut", serde_json::json!({ "action": action }));
    }
}

/// The page's buttons for SDL's (guide.rs): LT and RT from the triggers' axes.
pub(crate) fn trigger_bits(left: i16, right: i16) -> u32 {
    (if left > 12_000 { LT } else { 0 }) | (if right > 12_000 { RT } else { 0 })
}

/// Mute all sound: Windows' own mute key.
#[cfg(windows)]
pub fn mute() -> Result<(), String> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_VOLUME_MUTE};
    let key = |flags: u32| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VK_VOLUME_MUTE, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } };
    let inputs = [key(0), key(KEYEVENTF_KEYUP)];
    let sent = unsafe { SendInput(2, inputs.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
    if sent != 2 { return Err("Windows didn't take the mute key".into()); }
    crate::log::info("[core:shortcuts] mute key sent");
    Ok(())
}

#[cfg(not(windows))]
pub fn mute() -> Result<(), String> { Err("Mute needs Windows".into()) }

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(combo: &str, action: &str, in_games: bool) -> Entry { Entry { combo: combo.into(), action: action.into(), in_games } }

    #[test]
    fn fires_only_shortcuts_set_to_work_in_games() {
        let table = in_games(&[entry("view+x", "lastGame", false), entry("view+y", "jarvis", true), entry("view+menu", "pip", true)]);
        assert_eq!(table.len(), 1);
        let t = Instant::now();
        let mut reader = Reader::default();
        assert_eq!(reader.sample(&table, t, true, 1 << 2), None); // View + X: not in games
        assert_eq!(reader.sample(&table, t + Duration::from_millis(50), false, 0), None);
        assert_eq!(reader.sample(&table, t + Duration::from_millis(100), true, 1 << 3).as_deref(), Some("jarvis"));
    }

    #[test]
    fn a_held_chord_waits_for_its_hold_and_a_quick_one_taps() {
        let table = in_games(&[entry("view+a", "screenshot", true), entry("view+a@hold", "record", true),
            entry("view+down@confirm", "sleep", true)]);
        let t = Instant::now();
        let mut reader = Reader::default();
        assert_eq!(reader.sample(&table, t, true, 1), None);
        assert_eq!(reader.sample(&table, t + Duration::from_millis(100), true, 1), None);
        assert_eq!(reader.sample(&table, t + Duration::from_millis(150), true, 0).as_deref(), Some("screenshot"));
        let mut reader = Reader::default();
        assert_eq!(reader.sample(&table, t, true, 1), None);
        assert_eq!(reader.sample(&table, t + HOLD, true, 1).as_deref(), Some("record"));
        assert_eq!(reader.sample(&table, t + HOLD * 2, true, 0), None);
        let mut reader = Reader::default();
        let down = 1 << 12;
        assert_eq!(reader.sample(&table, t, true, down), None);
        assert_eq!(reader.sample(&table, t + HOLD, true, down), None);
        assert_eq!(reader.sample(&table, t + CONFIRM, true, down).as_deref(), Some("sleep"));
    }

    #[test]
    fn single_buttons_never_and_back_buttons_alone_do() {
        assert!(parse(&entry("x", "jarvis", true)).is_none());
        assert!(parse(&entry("view+home", "jarvis", true)).is_none());
        assert!(parse(&entry("r4", "jarvis", true)).is_some());
        let table = in_games(&[entry("r4", "mute", true)]);
        let mut reader = Reader::default();
        assert_eq!(reader.sample(&table, Instant::now(), false, 1 << 16).as_deref(), Some("mute"));
        assert_eq!(reader.sample(&table, Instant::now(), false, 1 << 2), None); // X alone is the game's
    }

    #[test]
    fn holds_are_the_maps_two_lengths() {
        assert_eq!(HOLD.as_millis(), 600);
        assert_eq!(CONFIRM.as_millis(), 1000);
    }
}
