//! Core 3.3.0 (his 3.2.0 tour, I2/N3: "random presses" on the Steam button in a game). Two things the controller loop
//! (guide.rs) now asks of this module while Home is held over a game:
//!
//! - The Home + stick dial reads the largest stick of all pads. A Steam Controller's right "stick" can be its trackpad (the
//!   2015 model's is; Steam's own virtual pad maps a trackpad there too), so a thumb resting or moving on it while the Steam
//!   button was held walked the dial through seven shortcuts in one second (5:59:25 PM), and each fire used up the Home press.
//!   Such a stick now counts only when the pad is pressed or the thumb goes far (`dial_reading`); home_keys.rs's StickReader
//!   also fires once per push until the stick rests near the centre again.
//! - Core Control's engine already kept a Home chord's buttons and sticks from the game, but the trackpads and the gyro still
//!   reached it while Home was held (guide.rs's motion read). `hushed` keeps them still until Home is let go.

use super::control::motion::{Finger, Motion};

/// How far a trackpad-like stick must go, unpressed, before the dial counts it (the dial's own full push is 0.85).
pub const TRACKPAD_FAR: f32 = 0.8;

/// Pure: whether a pad's right stick may be a trackpad: the Steam Controller family (by its controller kind,
/// eternal/pads.rs) and Steam's own virtual pad.
pub fn right_stick_may_be_trackpad(kind: &str) -> bool { matches!(kind, "steam" | "steam2026" | "steam-virtual") }

/// A pad's right stick may be a trackpad: a Valve pad (28de) that eternal/pads.rs names a Steam Controller or Steam's stand-in.
/// Other vendors never are, and cost no lookup.
pub fn trackpad_like(vendor: u16, product: u16, name: &str) -> bool {
    vendor == 0x28de && right_stick_may_be_trackpad(super::pads::identify(vendor, product, name).kind)
}

/// Pure: the stick reading the dial gets from such a pad: as it is when the pad is clicked (R3) or the thumb goes far,
/// otherwise at rest.
pub fn dial_reading(value: (i16, i16), may_be_trackpad: bool, pressed: bool) -> (i16, i16) {
    if !may_be_trackpad || pressed { return value; }
    let size = (f32::from(value.0) / 32767.0).hypot(f32::from(value.1) / 32767.0);
    if size >= TRACKPAD_FAR { value } else { (0, 0) }
}

/// Pure: what the game gets of the trackpads and the gyro while Home is held: no finger down, the gyro still (it stays
/// "present", so nothing reads as a pad that lost its gyro), the accelerometer as it is (it says where down is, not motion).
pub fn hushed(motion: Motion) -> Motion {
    Motion { gyro: motion.gyro.map(|_| [0.0; 3]), touch: [Finger::default(); 2], ..motion }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_resting_thumb_on_the_trackpad_never_moves_the_dial() {
        assert_eq!(dial_reading((12000, -9000), true, false), (0, 0));
        assert_eq!(dial_reading((30000, 0), true, false), (30000, 0));
        assert_eq!(dial_reading((12000, -9000), true, true), (12000, -9000));
        // A real stick (an Xbox pad's) counts as it always did.
        assert_eq!(dial_reading((12000, -9000), false, false), (12000, -9000));
        assert!(right_stick_may_be_trackpad("steam2026") && right_stick_may_be_trackpad("steam-virtual"));
        assert!(!right_stick_may_be_trackpad("xbox") && !right_stick_may_be_trackpad("dualsense"));
        assert!(trackpad_like(0x28de, 0x1304, "Steam Controller"));
        assert!(!trackpad_like(0x045e, 0x0b13, "Xbox Series"));
    }

    #[test]
    fn home_held_keeps_the_trackpads_and_gyro_from_the_game() {
        let moving = Motion { gyro: Some([1.0, -2.0, 0.5]), accel: Some([0.0, 9.8, 0.0]), pads: 2,
            touch: [Finger { down: true, x: 0.4, y: 0.6, pressure: 0.3 }, Finger::default()], grip: Some(true) };
        let still = hushed(moving);
        assert_eq!(still.gyro, Some([0.0; 3]));
        assert!(!still.touch[0].down);
        assert_eq!((still.accel, still.pads, still.grip), (moving.accel, 2, Some(true)));
        assert_eq!(hushed(Motion { gyro: None, ..moving }).gyro, None);
    }
}
