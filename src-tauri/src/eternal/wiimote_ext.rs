//! Core 3.0.0 (his "Yes, add it", 23 Dec: the Nunchuk he ordered): what's plugged into a Wii Remote, and the Nunchuk in
//! Core's menus. Shared by Core's own remote reader (`wiimote.rs`, the menus) and the emulation side (Dolphin and Wii games):
//! `nunchuk_attached()` is the one answer to "is a Nunchuk in a remote right now", from the remotes Core holds.
//!
//! In Core's menus (Mark III plan, "Your Nunchuk"): its stick is the left stick, moving like the D-pad does (a held direction
//! repeats, as every pad's does, in src/eternal/devices/wiimote.ts), C turns pages like L1 and Z like R1. Following the signed-
//! off control rules (22 Dec: L1/R1 are the tabs), C is the upper, smaller button, so it is the "back a page" L1 and Z, the
//! trigger, is R1. When Dolphin takes the remote, every Nunchuk press is let go with the remote's own (`wiimote.rs`).
//!
//! The extension's protocol, from WiiBrew (Wiimote/Extension Controllers): it's switched on unencrypted by writing 0x55 to
//! 0xA400F0 and 0x00 to 0xA400FB, named by six bytes at 0xA400FA (a Nunchuk is 00 00 A4 20 00 00), and its six data bytes
//! (stick X, stick Y, three of motion, then Z and C, each 0 when pressed) ride in the data reports with an extension part:
//! 0x32 (buttons and 8 extension bytes) and 0x37 (buttons, motion, 10 bytes of basic IR, 6 extension bytes).
//!
//! Also here: the small buzz a Wii Remote gives in Core's menus (the plan: "it can give a small buzz in Core's menus"), when
//! the remote was the last thing he pressed, as other pads' menu haptics do.

use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::Mutex;

/// Bits above the remote's own 16 for what the Nunchuk sends in the menus.
pub const UP: u32 = 1 << 16;
pub const DOWN: u32 = 1 << 17;
pub const LEFT: u32 = 1 << 18;
pub const RIGHT: u32 = 1 << 19;
pub const C: u32 = 1 << 20;
pub const Z: u32 = 1 << 21;
/// Each Nunchuk bit and the menu action it is (C like L1, Z like R1).
pub const ACTIONS: [(u32, &str); 6] = [(UP, "up"), (DOWN, "down"), (LEFT, "left"), (RIGHT, "right"), (C, "lb"), (Z, "rb")];
pub const ALL: u32 = UP | DOWN | LEFT | RIGHT | C | Z;

/// The registers that switch an extension on, unencrypted (address, byte).
pub const INIT: [(u32, u8); 2] = [(0xa4_00f0, 0x55), (0xa4_00fb, 0x00)];
/// The read request for the extension's six-byte name (output report 0x17).
pub const READ_ID: [u8; 7] = [0x17, 0x04, 0xa4, 0x00, 0xfa, 0x00, 0x06];
const NUNCHUK_ID: [u8; 6] = [0x00, 0x00, 0xa4, 0x20, 0x00, 0x00];

/// What is in a remote's extension port.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Extension { #[default] None, Nunchuk, Other }

/// The answer to a read request (input 0x21: buttons, size and error, address, 16 data bytes), when it's the extension's name.
pub fn extension_from_read(report: &[u8]) -> Option<Extension> {
    if report.first() != Some(&0x21) || report.len() < 12 { return None; }
    if report[3] & 0x0f != 0 { return Some(Extension::Other); } // the read failed: something is there, not readable as a Nunchuk
    if report[4..6] != [0x00, 0xfa] { return None; }
    Some(if report[6..12] == NUNCHUK_ID { Extension::Nunchuk } else { Extension::Other })
}

/// The six extension bytes of a data report, where it carries them.
pub fn extension_bytes(report: &[u8]) -> Option<&[u8]> {
    match report.first()? {
        0x32 if report.len() >= 9 => Some(&report[3..9]),
        0x35 if report.len() >= 12 => Some(&report[6..12]),
        0x37 if report.len() >= 22 => Some(&report[16..22]),
        _ => None,
    }
}

/// The IR camera's dots in a basic report (0x37, bytes 6..16: two pairs of dots in five bytes each).
pub fn basic_ir_dots(report: &[u8]) -> Vec<(u16, u16)> {
    if report.first() != Some(&0x37) || report.len() < 16 { return Vec::new(); }
    let mut dots = Vec::new();
    for pair in report[6..16].chunks_exact(5) {
        let high = pair[2];
        let first = (u16::from(pair[0]) | (u16::from((high >> 4) & 0x03) << 8), u16::from(pair[1]) | (u16::from((high >> 6) & 0x03) << 8));
        let second = (u16::from(pair[3]) | (u16::from(high & 0x03) << 8), u16::from(pair[4]) | (u16::from((high >> 2) & 0x03) << 8));
        dots.extend([first, second].into_iter().filter(|&(x, y)| x < 1023 && y < 767));
    }
    dots
}

/// One Nunchuk reading: the stick (0..255, about 128 at rest) and C and Z.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Nunchuk { pub x: u8, pub y: u8, pub c: bool, pub z: bool }

pub fn nunchuk(bytes: &[u8]) -> Option<Nunchuk> {
    let [x, y, _, _, _, flags] = <[u8; 6]>::try_from(bytes.get(..6)?).ok()?;
    Some(Nunchuk { x, y, c: flags & 0x02 == 0, z: flags & 0x01 == 0 })
}

/// A stick pushed this far (of its ~95 each way) turns a direction on, and it stays on until it falls back under `OFF`.
const ON: i32 = 45;
const OFF: i32 = 30;

/// The menu bits for a reading: one direction at a time (the stronger axis, so a diagonal never moves twice), held with a
/// little give so it doesn't flicker at the edge. `centre` is the stick at rest; `before` the bits last time.
pub fn menu_bits(reading: Nunchuk, centre: (u8, u8), before: u32) -> u32 {
    let dx = i32::from(reading.x) - i32::from(centre.0);
    let dy = i32::from(reading.y) - i32::from(centre.1);
    let held = before & (UP | DOWN | LEFT | RIGHT);
    let still = |bit: u32, value: i32| held == bit && value >= OFF;
    let direction = if still(RIGHT, dx) { RIGHT } else if still(LEFT, -dx) { LEFT } else if still(UP, dy) { UP } else if still(DOWN, -dy) { DOWN }
        else if dx.abs() >= dy.abs() && dx.abs() >= ON { if dx > 0 { RIGHT } else { LEFT } }
        else if dy.abs() >= ON { if dy > 0 { UP } else { DOWN } }
        else { 0 };
    direction | if reading.c { C } else { 0 } | if reading.z { Z } else { 0 }
}

/// The stick's rest point from its first reading (a stick that's held over at that moment counts as the middle).
pub fn centre_of(reading: Nunchuk) -> (u8, u8) {
    let near = |value: u8| if (100..=156).contains(&value) { value } else { 128 };
    (near(reading.x), near(reading.y))
}

/// The Nunchuk's presses and releases between two states (only the Nunchuk's bits).
pub fn changes(before: u32, after: u32) -> Vec<(&'static str, bool)> {
    ACTIONS.iter().filter(|(bit, _)| before & bit != after & bit).map(|&(bit, action)| (action, after & bit != 0)).collect()
}

// ——— Which remotes have a Nunchuk (shared with the emulation side) ———

static NUNCHUKS: Mutex<Vec<u8>> = Mutex::new(Vec::new());

/// Core's remote reader says what a slot has in its port (None when the remote is gone).
pub fn set_extension(slot: u8, extension: Option<Extension>) {
    let mut slots = NUNCHUKS.lock().unwrap_or_else(|error| error.into_inner());
    let had = slots.contains(&slot);
    slots.retain(|kept| *kept != slot);
    let has = extension == Some(Extension::Nunchuk);
    if has { slots.push(slot); slots.sort_unstable(); }
    if had != has { crate::log::info(&format!("[core] wii remote: slot {slot} Nunchuk {}", if has { "plugged in" } else { "out" })); }
}

/// True while a remote Core holds has a Nunchuk in it. (While Dolphin has the remotes, Core holds none and this is false:
/// Dolphin reads the Nunchuk itself.)
pub fn nunchuk_attached() -> bool { NUNCHUKS.lock().is_ok_and(|slots| !slots.is_empty()) }

/// The slots whose remote has a Nunchuk.
pub fn nunchuk_slots() -> Vec<u8> { NUNCHUKS.lock().map(|slots| slots.clone()).unwrap_or_default() }

// ——— The small buzz in the menus ———

/// Bumped for every menu haptic Core asks for; each remote's reader buzzes once per bump.
static BUZZES: AtomicU32 = AtomicU32::new(0);
/// When a remote last had a button pressed (ms since Core started), so only a remote in hand buzzes.
static LAST_PRESS: AtomicU64 = AtomicU64::new(0);
/// How recently the remote must have been used for the menus' buzz to reach it.
pub const IN_HAND_MS: u64 = 4000;
/// How long a buzz lasts.
pub const BUZZ_MS: u64 = 45;

fn now_ms() -> u64 {
    static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
    START.get_or_init(std::time::Instant::now).elapsed().as_millis() as u64
}

/// Settings › Controllers › Wii Remote › "A small buzz in Core's menus" (on unless he turns it off).
static BUZZ_ON: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);
#[tauri::command]
pub async fn wiimote_buzz_set(on: bool) { BUZZ_ON.store(on, Ordering::Release); }

/// Core's menus asked for a haptic tick (guide.rs's `pad_haptic`).
pub fn menu_tick() { if BUZZ_ON.load(Ordering::Acquire) { BUZZES.fetch_add(1, Ordering::AcqRel); } }
pub fn buzz_count() -> u32 { BUZZES.load(Ordering::Acquire) }
/// A remote's button went down.
pub fn pressed_now() { LAST_PRESS.store(now_ms().max(1), Ordering::Release); }
/// True when a remote was used a moment ago (the buzz goes to the remote in his hand, not one on the table).
pub fn in_hand() -> bool { let last = LAST_PRESS.load(Ordering::Acquire); last != 0 && now_ms().saturating_sub(last) < IN_HAND_MS }

/// Core Control's Check page asks a remote for a short rumble (the remote reader plays it on every remote Core holds).
static CHECK_BUZZ: AtomicU32 = AtomicU32::new(0);
#[tauri::command]
pub async fn wiimote_check_buzz() { CHECK_BUZZ.fetch_add(1, Ordering::AcqRel); }
pub fn check_buzz_count() -> u32 { CHECK_BUZZ.load(Ordering::Acquire) }

#[cfg(test)]
mod tests {
    use super::*;

    fn reading(x: u8, y: u8, c: bool, z: bool) -> Nunchuk { Nunchuk { x, y, c, z } }

    #[test]
    fn reads_a_nunchuk_from_both_reports() {
        // 0x32: buttons, then stick 200/128, motion, flags with C pressed (bit 1 clear) and Z up (bit 0 set).
        let report = [0x32, 0, 0, 200, 128, 0x80, 0x80, 0x80, 0x01, 0, 0];
        let n = nunchuk(extension_bytes(&report).unwrap()).unwrap();
        assert_eq!(n, reading(200, 128, true, false));
        let mut long = [0u8; 22];
        long[0] = 0x37;
        long[16..22].copy_from_slice(&[60, 128, 0, 0, 0, 0x02]);
        assert_eq!(nunchuk(extension_bytes(&long).unwrap()).unwrap(), reading(60, 128, false, true));
        assert!(extension_bytes(&[0x30, 0, 0]).is_none());
    }

    #[test]
    fn the_stick_moves_one_way_at_a_time_with_give() {
        let centre = (128, 128);
        assert_eq!(menu_bits(reading(128, 128, false, false), centre, 0), 0);
        assert_eq!(menu_bits(reading(190, 128, false, false), centre, 0), RIGHT);
        assert_eq!(menu_bits(reading(128, 60, false, false), centre, 0), DOWN);
        assert_eq!(menu_bits(reading(128, 200, false, false), centre, 0), UP);
        // A diagonal is the stronger way only.
        assert_eq!(menu_bits(reading(200, 180, false, false), centre, 0), RIGHT);
        // Held right, it stays right while past OFF, even if up grows a little.
        assert_eq!(menu_bits(reading(165, 170, false, false), centre, RIGHT), RIGHT);
        assert_eq!(menu_bits(reading(150, 128, false, false), centre, RIGHT), 0);
        // C is L1, Z is R1.
        assert_eq!(menu_bits(reading(128, 128, true, true), centre, 0), C | Z);
        assert_eq!(changes(0, RIGHT | C), vec![("right", true), ("lb", true)]);
        assert_eq!(changes(RIGHT | C, C), vec![("right", false)]);
        assert_eq!(centre_of(reading(131, 125, false, false)), (131, 125));
        assert_eq!(centre_of(reading(220, 125, false, false)), (128, 125));
    }

    #[test]
    fn knows_a_nunchuk_by_its_name() {
        let mut read = [0u8; 22];
        read[0] = 0x21;
        read[3] = 0x50;
        read[4] = 0x00;
        read[5] = 0xfa;
        read[6..12].copy_from_slice(&NUNCHUK_ID);
        assert_eq!(extension_from_read(&read), Some(Extension::Nunchuk));
        read[9] = 0x01; // a Classic Controller's name
        assert_eq!(extension_from_read(&read), Some(Extension::Other));
        read[3] = 0x57; // an error
        assert_eq!(extension_from_read(&read), Some(Extension::Other));
        assert_eq!(extension_from_read(&[0x20, 0, 0]), None);
    }

    #[test]
    fn basic_ir_reads_two_dots() {
        // x 300 (0x12c) y 384 (0x180), x 700 (0x2bc) y 384: high byte = y1hi<<6 | x1hi<<4 | y2hi<<2 | x2hi = 1<<6|1<<4|1<<2|2.
        let mut report = [0u8; 22];
        report[0] = 0x37;
        report[6..11].copy_from_slice(&[0x2c, 0x80, 0x56, 0xbc, 0x80]);
        report[11..16].copy_from_slice(&[0xff, 0xff, 0xff, 0xff, 0xff]);
        assert_eq!(basic_ir_dots(&report), vec![(300, 384), (700, 384)]);
    }

    #[test]
    fn the_shared_answer_follows_the_slots() {
        set_extension(3, Some(Extension::Nunchuk));
        assert!(nunchuk_attached());
        assert_eq!(nunchuk_slots(), vec![3]);
        set_extension(3, Some(Extension::Other));
        assert!(!nunchuk_attached());
        set_extension(3, None);
        assert!(nunchuk_slots().is_empty());
    }
}
