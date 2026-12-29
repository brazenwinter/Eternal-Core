//! Core 2.3.0: shortcuts (the controls map, src/eternal/controls/map.ts and shortcuts.ts).
//!
//! Core 3.0.0 (his map, signed off 22 Dec 2026: "Home button will be for shortcuts, select will be Jarvis button"): Home +
//! a button is a shortcut, in Core and over games alike. The page never sees Home, so guide.rs's controller loop reads
//! Home (eternal/home_keys.rs) and hands this file the buttons pressed after it, every frame (`home_chord`); this file runs
//! the shortcut due, with the map's two holds (0.6 s, and 1 s for anything final), by telling the page which one (the
//! "core-shortcut" event). Shortcuts set off "In games" run nothing over a game. A back button alone (Steam Controller,
//! 8BitDo) can still be a shortcut. Select is Jarvis's now, so a saved "view+…" combination is never read here (the page
//! moves his table to Home once, map.ts SHORTCUT_DEFAULT_ROUNDS round 3).
//! Also the Mute shortcut's command: Windows' own mute key, so Windows' volume and Core's notice follow as for the key.
//!
//! Core 2.5.0: the DualSense's own mute button mutes the mic, and its orange light follows Core's mute. Create (the
//! emulators' Select on a PlayStation pad) with another button takes no screenshot. 2.5.0's music-off-over-emulators rule
//! was there because emulators read Select + L2/R2/R1; with the songs on Home + L1/R1 it no longer applies (kept for the log
//! words and tests only).

use serde::Deserialize;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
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
struct Shortcut { home: bool, mask: u32, gesture: Gesture, action: String }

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
    let mut home = false;
    let mut mask = 0u32;
    for name in list.split('+').filter(|name| !name.is_empty()) {
        // Core 3.0.0: Home is the shortcut key; Select (View) is Jarvis's, so an old View combination is never read.
        if name == "home" { home = true; continue; }
        mask |= bit(name)?;
    }
    // A shortcut is Home + buttons, or back buttons alone.
    let valid = mask != 0 && (home || mask & !SPARES == 0);
    valid.then(|| Shortcut { home, mask, gesture, action: entry.action.clone() })
}

/// The shortcuts that work over games: only those he set "In games" (the page sends the whole table).
/// Core 2.5.0: a hold that is off in games but shares its buttons with a tap that is on stays as a silent placeholder (no
/// action), so that tap waits for the let-go as it does in Core: holding View + B in a game then mutes nothing, rather than
/// muting the mic at the press.
fn in_games(list: &[Entry]) -> Vec<Shortcut> {
    // Core 3.0.0: picture in picture is in it too: home_chord hands "pip" over a game back to guide.rs for pip.rs (2.5.0
    // read View + Menu itself and left it out; with Home + Start read only here, leaving it out lost the chord over games).
    let mut kept: Vec<Shortcut> = list.iter().filter(|entry| entry.in_games).filter_map(parse).collect();
    let taps: Vec<(bool, u32)> = kept.iter().filter(|s| s.gesture == Gesture::Tap).map(|s| (s.home, s.mask)).collect();
    for entry in list.iter().filter(|entry| !entry.in_games) {
        let Some(mut held) = parse(entry) else { continue };
        if held.gesture == Gesture::Tap || !taps.contains(&(held.home, held.mask)) { continue; }
        held.action = String::new();
        kept.push(held);
    }
    kept
}

/// The log's words for a chord: "Home+B tap", "Home+B hold".
fn chord_words(home: bool, mask: u32, gesture: Gesture) -> String {
    const NAMES: [(&str, &str); 21] = [("a", "A"), ("b", "B"), ("x", "X"), ("y", "Y"), ("menu", "Start"), ("lb", "L1"), ("rb", "R1"),
        ("lt", "L2"), ("rt", "R2"), ("l3", "L3"), ("r3", "R3"), ("up", "↑"), ("down", "↓"), ("left", "←"), ("right", "→"),
        ("l4", "L4"), ("l5", "L5"), ("r4", "R4"), ("r5", "R5"), ("p1", "P1"), ("p2", "P2")];
    let mut words: Vec<&str> = if home { vec!["Home"] } else { Vec::new() };
    let mut seen = 0u32;
    for (name, word) in NAMES {
        let Some(bit) = bit(name) else { continue };
        if mask & bit != 0 && seen & bit == 0 { seen |= bit; words.push(word); }
    }
    format!("{} {}", words.join("+"), if gesture == Gesture::Tap { "tap" } else { "hold" })
}

#[derive(Default)]
struct Reader {
    previous: (bool, u32),
    pending: Option<(bool, u32, Instant, bool)>,
}

impl Reader {
    /// One frame: whether View is down and the chord's other buttons. Returns the shortcut to run, if one is due (a hold
    /// that is off in games is due too, and runs nothing).
    #[cfg(test)]
    fn sample(&mut self, table: &[Shortcut], now: Instant, view: bool, mask: u32) -> Option<String> {
        self.due(table, now, view, mask).map(|(action, _)| action).filter(|action| !action.is_empty())
    }

    /// As `sample`, with the log's words for the gesture ("View+B tap"). The action is empty for a hold that is off in games.
    fn due(&mut self, table: &[Shortcut], now: Instant, view: bool, mask: u32) -> Option<(String, String)> {
        let found = self.step(table, now, view, mask)?;
        Some((found.action.clone(), chord_words(found.home, found.mask, found.gesture)))
    }

    fn step<'a>(&mut self, table: &'a [Shortcut], now: Instant, view: bool, mask: u32) -> Option<&'a Shortcut> {
        let chord = if view { mask } else { mask & SPARES };
        let (was_view, was) = self.previous;
        self.previous = (view, chord);
        let find = move |view: bool, mask: u32, gesture: Gesture| table.iter().find(|s| s.home == view && s.mask == mask && s.gesture == gesture);
        // A button joined: a new chord starts (a tap-only shortcut runs at once).
        if chord != 0 && (chord & !was != 0 || view != was_view) {
            let tap = find(view, chord, Gesture::Tap);
            let later = find(view, chord, Gesture::Hold).or_else(|| find(view, chord, Gesture::Confirm));
            self.pending = Some((view, chord, now, false));
            if let (Some(tap), None) = (tap, later) {
                self.pending = Some((view, chord, now, true));
                return Some(tap);
            }
            return None;
        }
        let (pview, pmask, started, fired) = self.pending?;
        if chord == pmask && view == pview {
            if fired { return None; }
            let held = now.saturating_duration_since(started);
            if let Some(hold) = find(pview, pmask, Gesture::Hold).filter(|_| held >= HOLD) {
                self.pending = Some((pview, pmask, started, true));
                return Some(hold);
            }
            if let Some(confirm) = find(pview, pmask, Gesture::Confirm).filter(|_| held >= CONFIRM) {
                self.pending = Some((pview, pmask, started, true));
                return Some(confirm);
            }
            return None;
        }
        // A button was let go: a quick press is the chord's tap.
        self.pending = None;
        if fired || now.saturating_duration_since(started) > TAP_LIMIT { return None; }
        find(pview, pmask, Gesture::Tap)
    }
}

/// Core 3.0.0: every shortcut (Core's screens) and the ones on "In games" (over a game: the rest run nothing there).
static CORE_TABLE: Mutex<Vec<Shortcut>> = Mutex::new(Vec::new());
static GAME_TABLE: Mutex<Vec<Shortcut>> = Mutex::new(Vec::new());
static READER: Mutex<Option<Reader>> = Mutex::new(None);

/// Core 2.5.0 (his 2.4.0 tour: View + R2 skipped three songs): the same shortcut never runs twice within this (map.ts
/// SHORTCUT_REPEAT_MS; the page keeps the same rule).
pub const REPEAT: Duration = Duration::from_millis(250);
static LAST_RUN: Mutex<Vec<(String, Instant)>> = Mutex::new(Vec::new());

/// True when `action` may run now; false when it ran under REPEAT ago.
fn may_run(last: &mut Vec<(String, Instant)>, action: &str, now: Instant) -> bool {
    last.retain(|(_, at)| now.saturating_duration_since(*at) < REPEAT);
    if last.iter().any(|(ran, _)| ran == action) { return false; }
    last.push((action.to_owned(), now));
    true
}

/// The page's shortcut table (Settings › Controllers › Shortcuts). Picture in picture over a game is pip.rs's own:
/// home_chord returns it to guide.rs, which hands it to pip.rs, rather than telling the page.
pub fn set_table(list: &[Entry]) {
    let core: Vec<Shortcut> = list.iter().filter_map(parse).collect();
    let game = in_games(list);
    crate::log::info(&format!("[core:shortcuts] {} Home shortcut(s), {} of them over games", core.len(),
        game.iter().filter(|s| !s.action.is_empty()).count()));
    *CORE_TABLE.lock().unwrap_or_else(|e| e.into_inner()) = core;
    *GAME_TABLE.lock().unwrap_or_else(|e| e.into_inner()) = game;
}

/// The buttons a Home chord may use for a shortcut: not the triggers (the volume, read in guide.rs), not Select (Home +
/// Select is Jarvis), not R3 (mouse mode, 3.3.0, read in guide.rs), not the D-pad (the house, once his lights are in).
pub const RESERVED: u32 = crate::eternal::home_keys::bits::LT | crate::eternal::home_keys::bits::RT | crate::eternal::home_keys::bits::VIEW
    | crate::eternal::home_keys::bits::R3 | crate::eternal::home_keys::bits::DPAD;

/// Core 3.1.0 (A4, his answer 23 Dec): the shortcut list. Home + L3 on every pad, and Home + Start held on a pad with no
/// stick to click (map.ts SHORTCUT_LIST_TAP / SHORTCUT_LIST_HELD). Fixed: they come before his table, in Core and over games.
pub const LIST_ACTION: &str = "shortcutList";
/// Pad kinds with no stick to click (map.ts NO_STICK_CLICK).
pub const NO_STICK_CLICK: [&str; 3] = ["wiimote", "gamecube", "n64"];
pub fn no_stick_click(kind: Option<&str>) -> bool { kind.is_some_and(|kind| NO_STICK_CLICK.contains(&kind)) }

/// Core 3.4.0 (board M34Keys): hold Home + Y over a game opens Core's keyboard over it (eternal/game_keyboard.rs). Fixed, over
/// games only; a quick Home + Y stays his play or pause (the tap waits for the let-go because this hold shares its buttons).
pub const GAME_KEYBOARD: &str = "gameKeyboard";

/// Pure: the fixed list presses for the pad that holds Home, ahead of his table.
fn with_list(table: &[Shortcut], pad_kind: Option<&str>, over_game: bool) -> Vec<Shortcut> {
    let mut out = vec![Shortcut { home: true, mask: 1 << 7, gesture: Gesture::Tap, action: LIST_ACTION.into() }];
    if no_stick_click(pad_kind) {
        out.push(Shortcut { home: true, mask: 1 << 6, gesture: Gesture::Hold, action: LIST_ACTION.into() });
    }
    if over_game { out.push(Shortcut { home: true, mask: 1 << 3, gesture: Gesture::Hold, action: GAME_KEYBOARD.into() }); }
    out.extend(table.iter().filter(|shortcut| !(shortcut.home && shortcut.mask == 1 << 7)).cloned());
    out
}

/// guide.rs, every frame: whether Home is held, the buttons pressed after it (or, Home not held, every button for the back
/// buttons alone), whether a game is in front, and (3.1.0) the kind of the pad that holds Home. Returns the shortcut run, if
/// any ("pip" over a game is the caller's; so is opening the Control Center for the shortcut list over a game).
pub(crate) fn home_chord(app: &AppHandle, home: bool, buttons: u32, over_game: bool, pad_kind: Option<&str>) -> Option<String> {
    let table = if over_game { GAME_TABLE.lock() } else { CORE_TABLE.lock() }.unwrap_or_else(|e| e.into_inner());
    let mask = if home { buttons & !RESERVED } else { buttons & SPARES };
    let list = if home { with_list(&table, pad_kind, over_game) } else { Vec::new() };
    let table_now: &[Shortcut] = if home { &list } else { &table };
    let mut reader = READER.lock().unwrap_or_else(|e| e.into_inner());
    let due = reader.get_or_insert_with(Reader::default).due(table_now, Instant::now(), home, mask);
    drop(reader);
    drop(table);
    let (action, words) = due?;
    let place = if over_game { "over a game" } else { "in Core" };
    if action.is_empty() {
        crate::log::info(&format!("[core:shortcuts] {place}: {words} is off in games, nothing run"));
        return None;
    }
    if !may_run(&mut LAST_RUN.lock().unwrap_or_else(|e| e.into_inner()), &action, Instant::now()) {
        crate::log::info(&format!("[core:shortcuts] {place}: {action} again within {} ms, not run twice", REPEAT.as_millis()));
        return None;
    }
    crate::log::info(&format!("[core:shortcuts] {place}: {words} -> {action}{}", pad_kind.map(|kind| format!(" ({kind})")).unwrap_or_default()));
    if (action == "pip" || action == GAME_KEYBOARD) && over_game { return Some(action); }
    let _ = app.emit_to("main", "core-shortcut", serde_json::json!({ "action": action, "where": if over_game { "game" } else { "core" }, "pad": pad_kind }));
    Some(action)
}

const EMULATORS: [(&str, &str); 5] = [("retroarch", "RetroArch"), ("duckstation", "DuckStation"), ("pcsx2", "PCSX2"),
    ("ppsspp", "PPSSPP"), ("dolphin", "Dolphin")];
/// The music shortcuts (map.ts MUSIC_SHORTCUTS).
#[allow(dead_code)]
const MUSIC: [&str; 3] = ["previousTrack", "nextTrack", "playPause"];

/// The emulator whose program this is (a path or a file name).
pub(crate) fn emulator_of(exe: &str) -> Option<&'static str> {
    let file = exe.rsplit(['\\', '/']).next().unwrap_or(exe).to_ascii_lowercase();
    EMULATORS.iter().find(|(start, _)| file.starts_with(start)).map(|(_, name)| *name)
}

/// The emulator that keeps this shortcut off while it's in front, if any.
#[allow(dead_code)] // 2.5.0's rule, kept for its test: songs are on Home + L1/R1 now, which no emulator reads
fn music_off_for(action: &str, front_exe: Option<&str>) -> Option<&'static str> {
    if !MUSIC.contains(&action) { return None; }
    emulator_of(front_exe?)
}

/// The game in front (guide.rs, every frame): its process, kept while Core's panel is open over it.
static FRONT_GAME: AtomicU32 = AtomicU32::new(0);
/// The game the "music shortcuts off" line was last written for (once per game).

pub(crate) fn front_game(pid: Option<u32>, panel_open: bool) {
    match pid {
        Some(pid) => FRONT_GAME.store(pid, Ordering::Relaxed),
        None if !panel_open => FRONT_GAME.store(0, Ordering::Relaxed),
        None => {}
    }
}

#[cfg(windows)]
fn exe_of(pid: u32) -> Option<String> { crate::launcher::exe_of(pid) }
#[cfg(not(windows))]
fn exe_of(_pid: u32) -> Option<String> { None }

/// The program of the game in front (or behind Core's panel), if any.
fn front_exe() -> Option<String> {
    let pid = FRONT_GAME.load(Ordering::Relaxed);
    (pid != 0).then(|| exe_of(pid)).flatten()
}

#[tauri::command]
pub fn shortcuts_front_game() -> Option<String> {
    front_exe().map(|exe| exe.rsplit(['\\', '/']).next().unwrap_or(&exe).to_owned())
}

// ---- The DualSense's mute button (2.5.0) -----------------------------------------------------------------------------------

static MIC_BUTTON: AtomicBool = AtomicBool::new(false);

/// guide.rs, every frame, in Core and over games: whether a real DualSense's mute button (SDL's MISC1 on a DualSense or
/// DualSense Edge) is down. One press is one toggle of Core's mic mute, the same as a tap of View + B.
pub(crate) fn mic_button(app: &AppHandle, down: bool) {
    if MIC_BUTTON.swap(down, Ordering::Relaxed) == down || !down { return; }
    if !may_run(&mut LAST_RUN.lock().unwrap_or_else(|e| e.into_inner()), "micMute", Instant::now()) {
        crate::log::info("[core:shortcuts] DualSense mute button again within 250 ms, not run twice");
        return;
    }
    crate::log::info("[core:shortcuts] DualSense mute button -> micMute");
    crate::eternal::mic::toggle_mute(app);
}

/// The DualSense's effect state (47 bytes, as SDL_SendGamepadEffect takes it) that turns its mute button's orange light on
/// or off and changes nothing else: only the "mic light" enable bit is set (byte 1, bit 0), the light's mode is byte 8.
pub(crate) fn mic_light_effect(on: bool) -> [u8; 47] {
    let mut state = [0u8; 47];
    state[1] = 0x01;
    state[8] = u8::from(on);
    state
}

/// Which pads to light or darken: lit while Core's mute is on, darkened once when it goes off (a pad Core never lit is left
/// as it is, so a game's own use of the light stands). `sent` keeps what each pad was last told.
fn mic_light_plan(muted: bool, sent: &mut Vec<(u32, bool)>, pads: &[u32]) -> Vec<(u32, bool)> {
    sent.retain(|(id, _)| pads.contains(id));
    let mut out = Vec::new();
    for &id in pads {
        let before = sent.iter().find(|(pad, _)| *pad == id).map(|(_, on)| *on);
        if muted && before != Some(true) || !muted && before == Some(true) {
            out.push((id, muted));
            sent.retain(|(pad, _)| *pad != id);
            sent.push((id, muted));
        }
    }
    out
}

static MIC_LIGHT: Mutex<(Option<Instant>, bool, Vec<(u32, bool)>)> = Mutex::new((None, false, Vec::new()));

/// guide.rs, every frame: the real DualSenses (SDL ids) whose mute light should change now, and to what. Core's mute is
/// read at most four times a second.
pub(crate) fn mic_lights(now: Instant, pads: &[u32]) -> Vec<(u32, bool)> {
    let mut state = MIC_LIGHT.lock().unwrap_or_else(|e| e.into_inner());
    if state.0.is_none_or(|read| now.saturating_duration_since(read) >= Duration::from_millis(250)) {
        state.0 = Some(now);
        state.1 = crate::eternal::mic::is_muted(); // the atomic copy: never waits on the mic watcher's lock
    }
    let muted = state.1;
    let changes = mic_light_plan(muted, &mut state.2, pads);
    for (id, on) in &changes { crate::log::info(&format!("[core:shortcuts] DualSense mute light {} (pad {id})", if *on { "on" } else { "off" })); }
    changes
}

// ---- Create joined by another button (2.5.0) -------------------------------------------------------------------------------

/// Create is the emulators' Select and Core's capture button on a PlayStation pad: the first other button down with it
/// (SDL's numbers, the triggers as LT/RT), or None when Create is up or alone. The mute button (MISC1), Home and Create
/// itself don't count. map.ts createJoined is its mirror for the page's tests.
pub(crate) fn create_joined(create: bool, others: u32) -> Option<&'static str> {
    if !create { return None; }
    const NAMES: [(u32, &str); 20] = [(0, "A"), (1, "B"), (2, "X"), (3, "Y"), (6, "Start"), (7, "L3"), (8, "R3"), (9, "L1"), (10, "R1"),
        (11, "↑"), (12, "↓"), (13, "←"), (14, "→"), (16, "R4"), (17, "L4"), (18, "R5"), (19, "L5"), (20, "the touchpad"), (26, "L2"), (27, "R2")];
    NAMES.iter().find(|(bit, _)| others & (1 << bit) != 0).map(|(_, name)| *name)
}

static CREATE_JOINED: AtomicBool = AtomicBool::new(false);

/// guide.rs, every frame after the capture button's own report: each PlayStation pad's Create and its other buttons. A
/// press another button joins takes no screenshot and no clip (eternal/capture.rs `skip_press`), in Core and over games.
pub(crate) fn create_combination(pads: impl Iterator<Item = (bool, u32)>) {
    let mut any_create = false;
    let mut joined = None;
    for (create, others) in pads {
        any_create |= create;
        joined = joined.or(create_joined(create, others));
    }
    if !any_create { CREATE_JOINED.store(false, Ordering::Relaxed); return; }
    let Some(button) = joined else { return };
    if CREATE_JOINED.swap(true, Ordering::Relaxed) { return; }
    if crate::eternal::capture::skip_press() {
        crate::log::info(&format!("[core:shortcuts] Create joined by {button}: no screenshot"));
    } else {
        crate::log::info(&format!("[core:shortcuts] Create joined by {button} after its hold began: the clip goes on"));
    }
}

/// Core 2.5.0: a trigger counts once it's half way in (map.ts and input.ts: 0.5) and is let go only below a third, so a
/// finger resting near the middle is one press, not several (his 2.4.0 tour: View + R2 skipped three songs).
const TRIGGER_PRESS: i16 = 16_384;
const TRIGGER_RELEASE: i16 = 10_923;
static TRIGGERS: Mutex<Vec<(u32, u32)>> = Mutex::new(Vec::new());

/// One pad's LT and RT bits now, from last frame's and the axes (0 to 32767).
fn trigger_latch(previous: u32, left: i16, right: i16) -> u32 {
    let one = |bit: u32, value: i16| {
        let down = if previous & bit != 0 { value >= TRIGGER_RELEASE } else { value >= TRIGGER_PRESS };
        if down { bit } else { 0 }
    };
    one(LT, left) | one(RT, right)
}

/// The page's buttons for SDL's (guide.rs): LT and RT from the triggers' axes, per pad (SDL id), with the margin above.
pub(crate) fn trigger_bits(id: u32, left: i16, right: i16) -> u32 {
    let mut all = TRIGGERS.lock().unwrap_or_else(|e| e.into_inner());
    let previous = all.iter().find(|(pad, _)| *pad == id).map_or(0, |(_, bits)| *bits);
    let bits = trigger_latch(previous, left, right);
    all.retain(|(pad, _)| *pad != id);
    if bits != 0 { all.push((id, bits)); }
    bits
}

/// Mute all sound: Windows' own mute key.
#[cfg(windows)]
pub fn mute() -> Result<(), String> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_VOLUME_MUTE};
    let key = |flags: u32| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VK_VOLUME_MUTE, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: crate::eternal::steam_echo::CORE_INPUT_MARK } } };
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
        let table = in_games(&[entry("home+x", "lastGame", false), entry("home+y", "jarvis", true), entry("home+menu", "pip", true)]);
        assert_eq!(table.len(), 2);
        let t = Instant::now();
        let mut reader = Reader::default();
        assert_eq!(reader.sample(&table, t, true, 1 << 2), None); // View + X: not in games
        assert_eq!(reader.sample(&table, t + Duration::from_millis(50), false, 0), None);
        assert_eq!(reader.sample(&table, t + Duration::from_millis(100), true, 1 << 3).as_deref(), Some("jarvis"));
    }

    #[test]
    fn a_held_chord_waits_for_its_hold_and_a_quick_one_taps() {
        let table = in_games(&[entry("home+a", "screenshot", true), entry("home+a@hold", "record", true),
            entry("home+down@confirm", "sleep", true)]);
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
        assert!(parse(&entry("view+x", "jarvis", true)).is_none()); // Select is Jarvis's now: an old View chord is never read
        assert!(parse(&entry("r4", "jarvis", true)).is_some());
        let table = in_games(&[entry("r4", "mute", true)]);
        let mut reader = Reader::default();
        assert_eq!(reader.sample(&table, Instant::now(), false, 1 << 16).as_deref(), Some("mute"));
        assert_eq!(reader.sample(&table, Instant::now(), false, 1 << 2), None); // X alone is the game's
    }

    #[test]
    fn a_trigger_resting_near_half_way_is_one_press() {
        // In at half, held through .45 and .4, out only below a third; then a second real pull.
        let mut bits = 0;
        let mut presses = 0;
        for value in [0.55, 0.45, 0.4, 0.6, 0.45, 0.2, 0.52, 0.0] {
            let next = trigger_latch(bits, 0, (value * 32767.0) as i16);
            if next & RT != 0 && bits & RT == 0 { presses += 1; }
            bits = next;
        }
        assert_eq!(presses, 2);
        assert_eq!(trigger_latch(0, 16_383, 0), 0);
        assert_eq!(trigger_latch(0, 16_384, 0), LT);
        assert_eq!(trigger_latch(LT, 10_923, 0), LT);
        assert_eq!(trigger_latch(LT, 10_922, 0), 0);
    }

    #[test]
    fn the_same_shortcut_runs_once_per_quarter_second() {
        let t = Instant::now();
        let mut last = Vec::new();
        assert!(may_run(&mut last, "nextTrack", t));
        assert!(!may_run(&mut last, "nextTrack", t + Duration::from_millis(120)));
        assert!(may_run(&mut last, "previousTrack", t + Duration::from_millis(130)));
        assert!(may_run(&mut last, "nextTrack", t + REPEAT));
    }

    /// Core 2.5.0's defaults as the page sends them (map.ts SHORTCUT_ACTIONS).
    /// Core 3.0.0's defaults (his map: every Core shortcut works everywhere).
    fn defaults() -> Vec<Entry> {
        vec![entry("home+menu", "pip", true), entry("home+x", "lastGame", true), entry("home+a", "screenshot", true),
            entry("home+a@hold", "record", true), entry("home+b", "micMute", true), entry("home+b@confirm", "mute", true),
            entry("home+lb", "previousTrack", true), entry("home+rb", "nextTrack", true), entry("home+y", "playPause", true)]
    }
    const B: u32 = 1 << 1;
    const LB: u32 = 1 << 9;

    #[test]
    fn home_l3_opens_the_shortcut_list_and_small_pads_hold_home_start() {
        // Core 3.1.0 (A4): Home + L3 on every pad, at once; Home + Start held on the N64, GameCube and Wii pads.
        let table: Vec<Shortcut> = defaults().iter().filter_map(parse).collect();
        let t = Instant::now();
        let xbox = with_list(&table, Some("xbox"), false);
        let mut reader = Reader::default();
        assert_eq!(reader.sample(&xbox, t, true, 1 << 7).as_deref(), Some(LIST_ACTION));
        // On a pad with a stick click Home + Start stays picture in picture, at once as before.
        let mut reader = Reader::default();
        assert_eq!(reader.sample(&xbox, t, true, 1 << 6).as_deref(), Some("pip"));
        // On an N64 pad: Start held is the list, a quick Start is still picture in picture (on the let-go).
        let n64 = with_list(&table, Some("n64"), false);
        let mut reader = Reader::default();
        assert_eq!(reader.sample(&n64, t, true, 1 << 6), None);
        assert_eq!(reader.sample(&n64, t + HOLD, true, 1 << 6).as_deref(), Some(LIST_ACTION));
        let mut reader = Reader::default();
        assert_eq!(reader.sample(&n64, t, true, 1 << 6), None);
        assert_eq!(reader.sample(&n64, t + Duration::from_millis(150), true, 0).as_deref(), Some("pip"));
        // His table can't take L3 from the list.
        let mine: Vec<Shortcut> = [entry("home+l3", "sleep", true)].iter().filter_map(parse).collect();
        let mut reader = Reader::default();
        assert_eq!(reader.sample(&with_list(&mine, None, false), t, true, 1 << 7).as_deref(), Some(LIST_ACTION));
        assert!(no_stick_click(Some("gamecube")) && no_stick_click(Some("wiimote")) && !no_stick_click(Some("dualsense")) && !no_stick_click(None));
    }

    #[test]
    fn hold_home_y_over_a_game_is_the_keyboard_and_a_quick_one_stays_play_or_pause() {
        // Core 3.4.0 (M34Keys).
        let table: Vec<Shortcut> = in_games(&defaults());
        let t = Instant::now();
        let over = with_list(&table, Some("xbox"), true);
        let mut reader = Reader::default();
        assert_eq!(reader.sample(&over, t, true, 1 << 3), None);
        assert_eq!(reader.sample(&over, t + HOLD, true, 1 << 3).as_deref(), Some(GAME_KEYBOARD));
        let mut reader = Reader::default();
        assert_eq!(reader.sample(&over, t, true, 1 << 3), None);
        assert_eq!(reader.sample(&over, t + Duration::from_millis(150), true, 0).as_deref(), Some("playPause"));
        // In Core, no keyboard hold: Home + Y stays play or pause at once.
        let core: Vec<Shortcut> = defaults().iter().filter_map(parse).collect();
        assert!(!with_list(&core, Some("xbox"), false).iter().any(|shortcut| shortcut.action == GAME_KEYBOARD));
    }

    #[test]
    fn home_shortcuts_work_over_games_and_songs_are_on_l1_and_r1() {
        let list = defaults();
        let table = in_games(&list);
        let t = Instant::now();
        let mut reader = Reader::default();
        // Home + B tapped: the tap waits for the let-go, since holding Home + B is Mute all sound.
        assert_eq!(reader.sample(&table, t, true, B), None);
        assert_eq!(reader.sample(&table, t + Duration::from_millis(150), true, 0).as_deref(), Some("micMute"));
        // Home + L1 has no hold: the previous song at once.
        let mut reader = Reader::default();
        assert_eq!(reader.sample(&table, t, true, LB).as_deref(), Some("previousTrack"));
        // Picture in picture over a game: Home + Start is read here and handed to pip.rs (guide.rs's home_pip).
        let mut reader = Reader::default();
        assert_eq!(reader.sample(&table, t, true, 1 << 6).as_deref(), Some("pip"));
        // The triggers, Select, R3 and the D-pad are never a Home shortcut's buttons (the volume, Jarvis, mouse mode, the house).
        for reserved in [1u32 << 26, 1 << 27, 1 << 4, 1 << 8, 1 << 11, 1 << 14] { assert_ne!(reserved & RESERVED, 0); }
        assert_eq!(B & RESERVED, 0);
    }

    #[test]
    fn home_b_tap_mutes_the_mic_and_its_hold_mutes_all_sound() {
        // With both on in games: a tap under the limit is Mute your mic, a 1 s hold is Mute all sound and never also the mic.
        let list = [entry("home+b", "micMute", true), entry("home+b@confirm", "mute", true)];
        let table = in_games(&list);
        let t = Instant::now();
        let mut reader = Reader::default();
        assert_eq!(reader.due(&table, t, true, B), None);
        assert_eq!(reader.due(&table, t + Duration::from_millis(200), true, 0), Some(("micMute".to_string(), "Home+B tap".to_string())));
        let mut reader = Reader::default();
        assert_eq!(reader.due(&table, t, true, B), None);
        assert_eq!(reader.due(&table, t + HOLD, true, B), None);
        assert_eq!(reader.due(&table, t + CONFIRM, true, B), Some(("mute".to_string(), "Home+B hold".to_string())));
        assert_eq!(reader.due(&table, t + CONFIRM + Duration::from_millis(50), true, 0), None);
        // Let go between the tap limit and the hold: nothing (the one hold rule).
        let mut reader = Reader::default();
        assert_eq!(reader.due(&table, t, true, B), None);
        assert_eq!(reader.due(&table, t + Duration::from_millis(700), true, 0), None);
    }

    #[test]
    fn a_hold_off_in_games_runs_nothing_and_keeps_the_tap_waiting() {
        let table = in_games(&[entry("home+b", "micMute", true), entry("home+b@confirm", "mute", false), entry("home+x@confirm", "sleep", false)]);
        let t = Instant::now();
        let mut reader = Reader::default();
        assert_eq!(reader.due(&table, t, true, B), None);
        // At 1 s the hold is due but off in games: an empty action, which home_chord() logs and runs nothing for.
        assert_eq!(reader.due(&table, t + CONFIRM, true, B), Some((String::new(), "Home+B hold".to_string())));
        assert_eq!(reader.due(&table, t + CONFIRM + Duration::from_millis(30), true, 0), None); // and no mic mute at the let-go
        // A hold off in games with no tap in games beside it isn't kept at all.
        assert!(table.iter().all(|s| !(s.action.is_empty() && s.mask == 1 << 2)));
    }

    #[test]
    fn music_shortcuts_stay_off_over_the_five_emulators() {
        for exe in [r"C:\Emu\RetroArch\retroarch.exe", "duckstation-qt-x64-ReleaseLTCG.exe", "pcsx2-qt.exe", "PPSSPPWindows64.exe",
            r"D:\Dolphin-x64\Dolphin.exe"] {
            assert!(emulator_of(exe).is_some(), "{exe}");
            for action in MUSIC { assert!(music_off_for(action, Some(exe)).is_some(), "{action} over {exe}"); }
            assert_eq!(music_off_for("micMute", Some(exe)), None);
        }
        assert_eq!(emulator_of(r"C:\Games\Hades\Hades.exe"), None);
        assert_eq!(music_off_for("nextTrack", Some("eldenring.exe")), None);
        assert_eq!(music_off_for("nextTrack", None), None);
        assert_eq!(emulator_of("retroarch.exe"), Some("RetroArch"));
    }

    #[test]
    fn the_dualsense_mute_light_follows_cores_mute_and_leaves_a_game_alone() {
        let state = mic_light_effect(true);
        assert_eq!(state.len(), 47);
        assert_eq!((state[0], state[1], state[8]), (0, 0x01, 1)); // only the mic light's enable bit, light on
        assert!(state.iter().enumerate().all(|(n, &byte)| byte == 0 || n == 1 || n == 8));
        assert_eq!(mic_light_effect(false)[8], 0);
        let mut sent = Vec::new();
        assert!(mic_light_plan(false, &mut sent, &[3]).is_empty()); // never lit by Core: left as it is
        assert_eq!(mic_light_plan(true, &mut sent, &[3]), vec![(3, true)]);
        assert!(mic_light_plan(true, &mut sent, &[3]).is_empty()); // told once
        assert_eq!(mic_light_plan(true, &mut sent, &[3, 5]), vec![(5, true)]); // a pad plugged in while muted
        assert_eq!(mic_light_plan(false, &mut sent, &[3, 5]), vec![(3, false), (5, false)]);
        assert!(mic_light_plan(false, &mut sent, &[3, 5]).is_empty());
    }

    #[test]
    fn create_alone_is_capture_and_create_with_a_button_is_not() {
        assert_eq!(create_joined(true, 0), None);
        assert_eq!(create_joined(false, 1 << 10), None);
        assert_eq!(create_joined(true, 1 << 10), Some("R1")); // Select + R1: the emulators' save state
        assert_eq!(create_joined(true, 1 << 9), Some("L1"));
        assert_eq!(create_joined(true, LT), Some("L2"));
        assert_eq!(create_joined(true, (1 << 15) | (1 << 5) | (1 << 4)), None); // the mute button, Home and Create itself
    }

    #[test]
    fn chord_words_name_the_gesture() {
        assert_eq!(chord_words(true, B, Gesture::Tap), "Home+B tap");
        assert_eq!(chord_words(true, B, Gesture::Confirm), "Home+B hold");
        assert_eq!(chord_words(true, RT, Gesture::Tap), "Home+R2 tap");
    }

    #[test]
    fn holds_are_the_maps_two_lengths() {
        assert_eq!(HOLD.as_millis(), 600);
        assert_eq!(CONFIRM.as_millis(), 1000);
    }
}
