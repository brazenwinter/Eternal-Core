//! Core 3.0.0's part of Core Control's mapping, run by engine.rs for one pad each loop: the trackpads (trackpad.rs), the gyro and
//! flick stick (gyro.rs) and the kinds of press (press.rs). Button sets switch and merge before this (sets.rs, in engine.rs).
//! Pure and tested here, like the engine.

use super::engine::{shape_stick, Input};
use super::gyro::{self, Flick, GyroState};
use super::model::{Profile, BUTTONS};
use super::press::PressState;
use super::trackpad::{centred, PadState, PadTune};
use std::collections::BTreeMap;
use std::time::Instant;

/// What this part asks of the game's pad, the keyboard and the mouse this loop.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct AdvancedOut {
    pub mouse: (f32, f32),
    pub wheel: i32,
    /// Stick positions to add ("ls"/"rs", -1..1, y up): the stronger push wins on each axis.
    pub sticks: Vec<(String, (f32, f32))>,
    /// Bindings held now.
    pub held: Vec<String>,
    /// Buttons (SDL bits) whose own binding this part sends or keeps quiet.
    pub quiet: u64,
    /// The right stick is flick stick's: it doesn't reach the game as a stick.
    pub right_stick_taken: bool,
    /// A tick to play on the controller (1 light, 2 strong).
    pub tick: u8,
    /// The radial menu while it shows: its picks (name, icon) and the one under the thumb.
    pub radial: Option<(Vec<(String, String)>, Option<usize>)>,
    /// A radial pick just used (its name shows for a moment).
    pub picked: Option<String>,
}

#[derive(Clone, Debug, Default)]
pub struct AdvancedState {
    last: Option<Instant>,
    pads: BTreeMap<&'static str, PadState>,
    gyro: GyroState,
    flick: Flick,
    presses: BTreeMap<String, PressState>,
}

fn bit(name: &str) -> Option<u64> { BUTTONS.iter().find(|(control, _)| *control == name).map(|(_, index)| 1u64 << index) }

/// The pads this controller has, as a profile names them, with the finger (centred) and the press bit: the Steam Controller's two
/// (presses: SDL's touchpad button and its MISC2, Core Control's rpad), the DualSense's one, or its two halves when split.
pub fn pads_of(input: &Input, profile: &Profile) -> Vec<(&'static str, Option<(f32, f32)>, u64)> {
    let motion = &input.motion;
    let finger = |slot: usize| motion.touch[slot].down.then(|| centred(motion.touch[slot].x, motion.touch[slot].y));
    let touchpad = bit("touchpad").unwrap_or(0);
    match motion.pads {
        0 => Vec::new(),
        1 => {
            let split = profile.pads.get("touchpad").is_some_and(|tune| tune.split);
            if !split { return vec![("touchpad", finger(0).or(finger(1)), touchpad)]; }
            // Two pads in one: each finger belongs to the half it's on, stretched to a whole pad.
            let (mut left, mut right) = (None, None);
            for slot in 0..2 {
                if let Some((x, y)) = finger(slot) {
                    if x < 0.0 { left = left.or(Some((x * 2.0 + 1.0, y))); } else { right = right.or(Some((x * 2.0 - 1.0, y))); }
                }
            }
            vec![("trackpad_l", left, touchpad), ("trackpad_r", right, touchpad)]
        }
        _ => vec![("trackpad_l", finger(0), touchpad), ("trackpad_r", finger(1), bit("rpad").unwrap_or(0))],
    }
}

impl AdvancedState {
    #[cfg(test)]
    pub fn step(&mut self, profile: &Profile, input: &Input, now: Instant) -> AdvancedOut { self.step_layered(profile, input, false, 0, now) }

    /// `shifted`: the shift button is held (read from the raw input). `skip`: buttons this part leaves alone (the shift button and
    /// the buttons that switch sets), so their kinds of press never block the shift layer or reach the game.
    pub fn step_layered(&mut self, profile: &Profile, input: &Input, shifted: bool, skip: u64, now: Instant) -> AdvancedOut {
        let dt = self.last.map(|last| now.saturating_duration_since(last).as_secs_f32()).unwrap_or(0.0).min(0.05);
        self.last = Some(now);
        let mut out = AdvancedOut::default();
        let none = PadTune::default();

        // Trackpads.
        let mut gyro_touch = false;
        for (name, finger, press) in pads_of(input, profile) {
            let tune = profile.pads.get(name).unwrap_or(&none);
            let pressed = input.buttons & press != 0;
            let pad = self.pads.entry(name).or_default().step_turn(tune, finger, pressed, now, dt, profile.gyro.turn);
            if tune.gyro_touch && finger.is_some() { gyro_touch = true; }
            if pad.owns_press { out.quiet |= press; }
            out.mouse.0 += pad.mouse.0;
            out.mouse.1 += pad.mouse.1;
            out.wheel += pad.wheel;
            if let Some(stick) = pad.stick { out.sticks.push(stick); }
            out.held.extend(pad.held);
            out.tick = out.tick.max(pad.tick);
            if let Some((_, under)) = pad.radial {
                out.radial = Some((tune.picks.iter().map(|pick| (pick.name.clone(), pick.icon.clone())).collect(), under));
            }
            if let Some(at) = pad.picked { out.picked = tune.picks.get(at).map(|pick| pick.name.clone()); }
        }

        // The gyro, and flick stick on the right stick.
        let lt = f32::from(input.axes[4].max(0)) / 32767.0;
        let on = gyro::switched_on(&profile.gyro, lt, gyro_touch, input.motion.grip);
        let turned = self.gyro.step(&profile.gyro, input.motion.gyro, on, now);
        out.mouse.0 += turned.mouse.0;
        out.mouse.1 += turned.mouse.1;
        if let Some(stick) = turned.stick { out.sticks.push((profile.gyro.stick_to.clone(), stick)); }
        if profile.gyro.flick() {
            out.right_stick_taken = true;
            let (x, y) = shape_stick(input.axes[2], input.axes[3], &profile.stick("rs"));
            out.mouse.0 += self.flick.step(x, y, profile.gyro.turn, now);
        } else { self.flick.reset(); }

        // Kinds of press: the button's own binding is sent from here, at the right moment.
        for (control, presses) in &profile.presses {
            if !presses.any() { continue; }
            let Some(own) = bit(control) else { continue };
            // The shift button, a set switch, or a button whose shift binding is in use: engine.rs sends it as a plain press.
            if skip & own != 0 || (shifted && profile.shift.bindings.contains_key(control)) {
                self.presses.remove(control);
                continue;
            }
            let with_held = bit(&presses.with).is_some_and(|with| input.buttons & with != 0);
            let plain = profile.binding(control, false);
            let held = self.presses.entry(control.clone()).or_default().step(presses, &plain, input.buttons & own != 0, with_held, now);
            out.quiet |= own;
            out.held.extend(held);
        }
        self.presses.retain(|control, _| profile.presses.get(control).is_some_and(|presses| presses.any()));
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::eternal::control::gyro::GyroTune;
    use crate::eternal::control::motion::{Finger, Motion};
    use crate::eternal::control::press::Presses;
    use crate::eternal::control::trackpad::RadialPick;
    use std::time::Duration;

    fn steam_input(touch: [Finger; 2], buttons: u64) -> Input {
        Input { buttons, axes: [0; 6], motion: Motion { gyro: Some([0.0; 3]), accel: None, pads: 2, touch, grip: Some(false) } }
    }

    #[test]
    fn steam_controller_pads_map_left_and_right_with_their_own_presses() {
        let profile = Profile::default_for("steam2026");
        let touch = [Finger { down: true, x: 0.25, y: 0.5, pressure: 0.2 }, Finger::default()];
        let pads = pads_of(&steam_input(touch, 0), &profile);
        assert_eq!(pads[0].0, "trackpad_l");
        assert_eq!(pads[0].1, Some((-0.5, 0.0)));
        assert_eq!(pads[1], ("trackpad_r", None, 1 << 21));
        assert_eq!(pads[0].2, 1 << 20);
    }

    #[test]
    fn dualsense_split_gives_each_half_its_own_pad() {
        let mut profile = Profile::default_for("dualsense");
        profile.pads.insert("touchpad".into(), PadTune { split: true, ..PadTune::default() });
        let input = Input { buttons: 0, axes: [0; 6], motion: Motion { pads: 1, touch: [Finger { down: true, x: 0.25, y: 0.5, pressure: 0.0 }, Finger::default()], ..Motion::default() } };
        let pads = pads_of(&input, &profile);
        assert_eq!(pads[0], ("trackpad_l", Some((0.0, 0.0)), 1 << 20));
        assert_eq!(pads[1].1, None);
    }

    #[test]
    fn gyro_on_while_a_pad_is_touched() {
        let mut profile = Profile::default_for("steam2026");
        profile.gyro = GyroTune { mode: "mouse".into(), when: "touch".into(), smoothing: "off".into(), ..GyroTune::default() };
        profile.pads.insert("trackpad_r".into(), PadTune { gyro_touch: true, ..PadTune::default() });
        let mut state = AdvancedState::default();
        let start = Instant::now();
        let turning = |touch: bool| {
            let mut input = steam_input([Finger::default(), Finger { down: touch, x: 0.5, y: 0.5, pressure: 0.1 }], 0);
            input.motion.gyro = Some([0.0, 20.0 / gyro::DEG, 0.0]);
            input
        };
        state.step(&profile, &turning(false), start);
        assert_eq!(state.step(&profile, &turning(false), start + Duration::from_millis(10)).mouse, (0.0, 0.0));
        assert!(state.step(&profile, &turning(true), start + Duration::from_millis(20)).mouse.0 < 0.0);
    }

    #[test]
    fn flick_stick_takes_the_right_stick() {
        let mut profile = Profile::default_for("dualsense");
        profile.gyro.mode = "flick".into();
        let mut state = AdvancedState::default();
        let start = Instant::now();
        let mut input = Input::default();
        input.axes[2] = 32767;
        let mut total = 0.0;
        for n in 0..20 { let out = state.step(&profile, &input, start + Duration::from_millis(10 * n)); assert!(out.right_stick_taken); total += out.mouse.0; }
        assert!((total - 460.0).abs() < 1.0, "{total}");
    }

    #[test]
    fn a_radial_pick_shows_its_menu_and_presses_its_key() {
        let mut profile = Profile::default_for("steam2026");
        let picks = vec![RadialPick { name: "Sword".into(), icon: "sword".into(), binding: "key:49".into() }, RadialPick { name: "Bow".into(), icon: "bow".into(), binding: "key:50".into() }];
        profile.pads.insert("trackpad_r".into(), PadTune { mode: "radial".into(), picks, ..PadTune::default() });
        let mut state = AdvancedState::default();
        let start = Instant::now();
        let out = state.step(&profile, &steam_input([Finger::default(), Finger { down: true, x: 0.5, y: 0.1, pressure: 0.1 }], 0), start);
        assert_eq!(out.radial.as_ref().map(|(picks, under)| (picks.len(), *under)), Some((2, Some(0))));
        let out = state.step(&profile, &steam_input([Finger::default(); 2], 0), start + Duration::from_millis(10));
        assert_eq!(out.picked.as_deref(), Some("Sword"));
        assert!(out.held.contains(&"key:49".to_string()));
    }

    #[test]
    fn a_button_with_presses_is_sent_from_here() {
        let mut profile = Profile::default_for("xbox");
        profile.presses.insert("rb".into(), Presses { long: "key:71".into(), ..Presses::default() });
        let mut state = AdvancedState::default();
        let input = Input { buttons: bit("rb").unwrap(), ..Input::default() };
        let out = state.step(&profile, &input, Instant::now());
        assert_eq!(out.quiet, bit("rb").unwrap());
        assert!(out.held.is_empty()); // deciding
    }

    #[test]
    fn shift_layer_wins_over_kinds_of_press() {
        let mut profile = Profile::default_for("xbox");
        profile.presses.insert("a".into(), Presses { long: "key:71".into(), ..Presses::default() });
        profile.shift.bindings.insert("a".into(), "key:72".into());
        let mut state = AdvancedState::default();
        let input = Input { buttons: bit("a").unwrap(), ..Input::default() };
        // Shift held: A is left to the shift layer.
        assert_eq!(state.step_layered(&profile, &input, true, 0, Instant::now()).quiet, 0);
        // A shift button or set switch with its own presses is never taken here.
        profile.presses.insert("lb".into(), Presses { long: "key:73".into(), ..Presses::default() });
        let lb = bit("lb").unwrap();
        let out = state.step_layered(&profile, &Input { buttons: lb, ..Input::default() }, false, lb, Instant::now());
        assert_eq!(out.quiet & lb, 0);
    }
}
