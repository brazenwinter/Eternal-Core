//! Core Control's mapping: one real pad's state, through its profile, into what the game gets. Pure and
//! tested here; the session (mod.rs) feeds it SDL's state each loop and sends the result to the virtual pad,
//! the keyboard and the mouse (inject.rs).

use super::model::{xbox_bit, Profile, StickTune, TriggerTune, BUTTONS};
use std::collections::BTreeSet;
use std::time::{Duration, Instant};

/// One real pad as SDL reads it: SDL3 gamepad buttons as bits, and its six axes (left X/Y, right X/Y, left and
/// right trigger), Y down as SDL has it.
#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct Input {
    pub buttons: u64,
    pub axes: [i16; 6],
    /// Core 3.0.0: the gyro and the trackpads (motion.rs), calibrated.
    pub motion: super::motion::Motion,
}

impl Input {
    pub fn pressed(&self, index: u8) -> bool { self.buttons & (1 << index) != 0 }
}

/// An XInput report, the layout both virtual pad drivers take: Y up, triggers 0 to 255.
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct Report {
    pub buttons: u16,
    pub lt: u8,
    pub rt: u8,
    pub lx: i16,
    pub ly: i16,
    pub rx: i16,
    pub ry: i16,
}

impl Report {
    #[allow(dead_code)]
    pub fn at_rest(&self) -> bool {
        self.buttons == 0 && self.lt <= 6 && self.rt <= 6
            && [self.lx, self.ly, self.rx, self.ry].iter().all(|axis| axis.unsigned_abs() <= 4096)
    }
}

/// What one pad asks of the keyboard and mouse this loop.
#[derive(Clone, Default, Debug, PartialEq)]
pub struct Extra {
    /// Keys held (virtual-key codes).
    pub keys: BTreeSet<u16>,
    /// Mouse buttons held: 1 left, 2 right, 4 middle, 8 X1, 16 X2.
    pub mouse_buttons: u8,
    /// Pointer movement this loop, in pixels.
    pub mouse: (f32, f32),
    /// Wheel notches to turn now (positive up).
    pub wheel: i32,
    /// Core's own actions held (2.5.0, bindings `core:<action>`): mod.rs fires each once per press.
    pub core: BTreeSet<String>,
    /// Core 3.0.0: a small tick to play on the controller (trackpads; 1 light, 2 strong).
    pub tick: u8,
    /// Core 3.0.0: the radial menu while it shows (its picks, the one under the thumb), and a pick just used.
    pub radial: Option<(Vec<(String, String)>, Option<usize>)>,
    pub picked: Option<String>,
    /// Core 3.0.0: the button set just switched to (its name shows for two seconds).
    pub set_changed: Option<String>,
}

#[derive(Default)]
pub struct State {
    /// When each control was pressed (turbo's phase), by its index in `CONTROL_NAMES`.
    pressed_at: [Option<Instant>; 27],
    /// The last of left/right (and up/down) pressed, for "last pressed wins".
    last_horizontal: u16,
    last_vertical: u16,
    was: u64,
    /// Wheel bindings repeat while held.
    wheel_next: [Option<Instant>; 2],
    /// Core 3.0.0: the button set in use, and the gyro, trackpads and kinds of press (advanced.rs).
    pub sets: super::sets::SetState,
    advanced: super::advanced::AdvancedState,
}

const CONTROL_NAMES: [&str; 27] = [
    "a", "b", "x", "y", "view", "home", "menu", "l3", "r3", "lb", "rb", "up", "down", "left", "right", "capture",
    "r4", "l4", "r5", "l5", "touchpad", "misc2", "lt", "rt", "ls", "rs", "rpad",
];

fn control_index(name: &str) -> Option<usize> { CONTROL_NAMES.iter().position(|control| *control == name) }

const STICK_MAX: f32 = 32767.0;

/// A stick's position after its tuning: -1 to 1 each way, Y up.
pub fn shape_stick(x: i16, y: i16, tune: &StickTune) -> (f32, f32) {
    let x = f32::from(x) / STICK_MAX;
    let y = -f32::from(y) / STICK_MAX;
    let length = (x * x + y * y).sqrt();
    let inner = tune.inner / 100.0;
    let outer = (tune.outer / 100.0).max(inner + 0.05);
    if length <= inner || length == 0.0 { return (0.0, 0.0); }
    let mut magnitude = ((length - inner) / (outer - inner)).clamp(0.0, 1.0);
    let exponent = match tune.curve.as_str() { "precise" => 2.0, "fast" => 0.6, "custom" => tune.exponent, _ => 1.0 };
    magnitude = magnitude.powf(exponent);
    let anti = tune.anti / 100.0;
    if anti > 0.0 { magnitude = anti + (1.0 - anti) * magnitude; }
    let (nx, ny) = (x / length, y / length);
    let mut out = (nx * magnitude, ny * magnitude);
    if tune.square {
        // A circle's edge stretched to a square's: the diagonals reach the corners.
        let scale = 1.0 / nx.abs().max(ny.abs()).max(1e-3);
        out = ((out.0 * scale).clamp(-1.0, 1.0), (out.1 * scale).clamp(-1.0, 1.0));
    }
    if tune.invert_y { out.1 = -out.1; }
    out
}

/// A trigger's analog output after its tuning, 0 to 1, from SDL's 0..32767.
pub fn shape_trigger(raw: i16, tune: &TriggerTune) -> f32 {
    let value = f32::from(raw.max(0)) / STICK_MAX;
    let dead = tune.deadzone / 100.0;
    let full = (tune.soft_pull / 100.0).max(dead + 0.01);
    if value <= dead { return 0.0; }
    if tune.hair { return 1.0; }
    if tune.as_button { return if value >= full { 1.0 } else { 0.0 }; }
    ((value - dead) / (full - dead)).clamp(0.0, 1.0)
}

fn to_axis(value: f32) -> i16 { (value.clamp(-1.0, 1.0) * STICK_MAX).round() as i16 }
fn to_trigger(value: f32) -> u8 { (value.clamp(0.0, 1.0) * 255.0).round() as u8 }

/// Sends one binding at a strength (0..1; buttons count from one half).
fn send(binding: &str, strength: f32, report: &mut Report, extra: &mut Extra, wheel_held: &mut [bool; 2]) {
    if strength <= 0.0 { return; }
    let on = strength >= 0.5;
    match binding.split_once(':') {
        Some(("pad", "lt")) => report.lt = report.lt.max(to_trigger(strength)),
        Some(("pad", "rt")) => report.rt = report.rt.max(to_trigger(strength)),
        Some(("pad", to)) => if on { if let Some(bit) = xbox_bit(to) { report.buttons |= bit; } },
        Some(("stick", to)) => if on {
            let full = i16::MAX;
            match to {
                "ls_up" => report.ly = full, "ls_down" => report.ly = -full, "ls_left" => report.lx = -full, "ls_right" => report.lx = full,
                "rs_up" => report.ry = full, "rs_down" => report.ry = -full, "rs_left" => report.rx = -full, "rs_right" => report.rx = full,
                _ => {}
            }
        },
        Some(("key", vk)) => if on { if let Ok(vk) = vk.parse() { extra.keys.insert(vk); } },
        Some(("core", action)) => if on { extra.core.insert(action.to_owned()); },
        Some(("mouse", to)) => if on {
            match to {
                "left" => extra.mouse_buttons |= 1, "right" => extra.mouse_buttons |= 2, "middle" => extra.mouse_buttons |= 4,
                "x1" => extra.mouse_buttons |= 8, "x2" => extra.mouse_buttons |= 16,
                "wheel_up" => wheel_held[0] = true, "wheel_down" => wheel_held[1] = true,
                _ => {}
            }
        },
        _ => {}
    }
}

/// Turbo: on for the first half of each period while held.
fn turbo_on(pressed_at: Option<Instant>, rate: f32, now: Instant) -> bool {
    let Some(at) = pressed_at else { return true };
    let period = Duration::from_secs_f32(1.0 / rate.clamp(5.0, 30.0));
    let elapsed = now.saturating_duration_since(at).as_secs_f32();
    (elapsed % period.as_secs_f32()) < period.as_secs_f32() / 2.0
}

/// The game's view of one pad: its Xbox report and what it asks of the keyboard and mouse.
pub fn map(profile: &Profile, input: &Input, state: &mut State, now: Instant) -> (Report, Extra) {
    let mut report = Report::default();
    let mut extra = Extra::default();
    let mut wheel_held = [false; 2];
    // Core 3.0.0 (M3Sets): the set in use changes the profile, and the buttons that switch sets never reach the game.
    extra.set_changed = state.sets.step(profile, input.buttons);
    let switches = super::sets::switch_mask(profile);
    let in_set;
    let profile = if state.sets.active > 0 { in_set = super::sets::effective(profile, state.sets.active); &in_set } else { profile };
    // Core 3.0.0: trackpads, gyro, flick stick and kinds of press; the buttons they answer for are left to them.
    // The shift layer is read from the raw input, so a shift button with kinds of press still shifts (code check N0026).
    let shift_index = BUTTONS.iter().find(|(name, _)| *name == profile.shift.button).map(|(_, index)| *index);
    let shifted = shift_index.is_some_and(|index| input.pressed(index) && switches & (1 << index) == 0);
    let shift_bit = shift_index.map_or(0, |index| 1u64 << index);
    let advanced = state.advanced.step_layered(profile, input, shifted, switches | shift_bit, now);
    let mut quiet_input = *input;
    quiet_input.buttons &= !(switches | advanced.quiet);
    let input = &quiet_input;

    // Each button: its binding (or its shift binding), with turbo.
    for (name, index) in BUTTONS {
        let down = input.pressed(index);
        let at = control_index(name).unwrap_or(0);
        let was = state.was & (1 << index) != 0;
        if down && !was { state.pressed_at[at] = Some(now); }
        if !down { state.pressed_at[at] = None; continue; }
        if Some(index) == shift_index || name == "home" || name == "capture" { continue; }
        if let Some(rate) = profile.turbo.get(name) {
            if !turbo_on(state.pressed_at[at], *rate, now) { continue; }
        }
        let binding = profile.binding(name, shifted);
        send(&binding, 1.0, &mut report, &mut extra, &mut wheel_held);
    }
    state.was = input.buttons;

    // Triggers: the pull, and the click of a dual-stage trigger.
    for (name, axis) in [("lt", 4usize), ("rt", 5usize)] {
        let tune = profile.trigger(name);
        let raw = input.axes[axis];
        let at = control_index(name).unwrap_or(0);
        let value = shape_trigger(raw, &tune);
        if value > 0.0 { state.pressed_at[at].get_or_insert(now); } else { state.pressed_at[at] = None; }
        let clicked = tune.click != "none" && f32::from(raw.max(0)) / STICK_MAX >= tune.click_point / 100.0;
        if let Some(rate) = profile.turbo.get(name) {
            if value > 0.0 && !turbo_on(state.pressed_at[at], *rate, now) { continue; }
        }
        let binding = profile.binding(name, shifted);
        send(&binding, value, &mut report, &mut extra, &mut wheel_held);
        if clicked { send(&tune.click, 1.0, &mut report, &mut extra, &mut wheel_held); }
    }

    // Sticks: as a stick (either one), as the mouse, as a D-pad, or nothing.
    for (name, axes) in [("ls", (0usize, 1usize)), ("rs", (2usize, 3usize))] {
        if name == "rs" && advanced.right_stick_taken { continue; } // flick stick turns you with it instead
        let tune = profile.stick(name);
        let (x, y) = shape_stick(input.axes[axes.0], input.axes[axes.1], &tune);
        match tune.mode.as_str() {
            "stick" => {
                let (ax, ay) = if tune.to == "rs" { (&mut report.rx, &mut report.ry) } else { (&mut report.lx, &mut report.ly) };
                // Two sources on one stick: the stronger push wins on each axis.
                if to_axis(x).unsigned_abs() > ax.unsigned_abs() { *ax = to_axis(x); }
                if to_axis(y).unsigned_abs() > ay.unsigned_abs() { *ay = to_axis(y); }
            }
            "mouse" => {
                // Speed 1..100 → up to about 1.6 k pixels a second at full tilt, curved for fine aim.
                let speed = tune.speed / 100.0 * 26.0;
                extra.mouse.0 += x * x.abs() * speed;
                extra.mouse.1 -= y * y.abs() * speed;
            }
            "dpad" => {
                if y > 0.5 { report.buttons |= 0x0001; }
                if y < -0.5 { report.buttons |= 0x0002; }
                if x < -0.5 { report.buttons |= 0x0004; }
                if x > 0.5 { report.buttons |= 0x0008; }
            }
            _ => {}
        }
    }

    // Core 3.0.0: what the trackpads, the gyro and the kinds of press send.
    for (to, (x, y)) in &advanced.sticks {
        let (ax, ay) = if to == "rs" { (&mut report.rx, &mut report.ry) } else { (&mut report.lx, &mut report.ly) };
        if to_axis(*x).unsigned_abs() > ax.unsigned_abs() { *ax = to_axis(*x); }
        if to_axis(*y).unsigned_abs() > ay.unsigned_abs() { *ay = to_axis(*y); }
    }
    for binding in &advanced.held { send(binding, 1.0, &mut report, &mut extra, &mut wheel_held); }
    extra.mouse.0 += advanced.mouse.0;
    extra.mouse.1 += advanced.mouse.1;
    extra.wheel += advanced.wheel;
    extra.tick = advanced.tick;
    extra.radial = advanced.radial;
    extra.picked = advanced.picked;

    // Left and right together (and up and down) on a leverless stick.
    report.buttons = socd(&profile.socd, report.buttons, state);

    // The wheel: a notch on press, then about eight a second while held.
    for (slot, held) in wheel_held.into_iter().enumerate() {
        if !held { state.wheel_next[slot] = None; continue; }
        let due = state.wheel_next[slot].is_none_or(|next| now >= next);
        if due {
            extra.wheel += if slot == 0 { 1 } else { -1 };
            let first = state.wheel_next[slot].is_none();
            state.wheel_next[slot] = Some(now + Duration::from_millis(if first { 300 } else { 120 }));
        }
    }
    (report, extra)
}

fn socd(mode: &str, buttons: u16, state: &mut State) -> u16 {
    const UP: u16 = 0x0001; const DOWN: u16 = 0x0002; const LEFT: u16 = 0x0004; const RIGHT: u16 = 0x0008;
    let mut out = buttons;
    // Remember the newest of each pair, for "last pressed".
    let horizontal = buttons & (LEFT | RIGHT);
    if horizontal == LEFT || horizontal == RIGHT { state.last_horizontal = horizontal; }
    let vertical = buttons & (UP | DOWN);
    if vertical == UP || vertical == DOWN { state.last_vertical = vertical; }
    if mode.is_empty() { return out; }
    if horizontal == LEFT | RIGHT {
        out &= !(LEFT | RIGHT);
        match mode {
            "last" => out |= if state.last_horizontal == LEFT { RIGHT } else { LEFT },
            "left" => out |= LEFT,
            _ => {}
        }
    }
    if vertical == UP | DOWN {
        out &= !(UP | DOWN);
        match mode {
            "last" => out |= if state.last_vertical == UP { DOWN } else { UP },
            // Hitbox convention with "left wins": up wins over down.
            "left" => out |= UP,
            _ => {}
        }
    }
    out
}

/// The game's rumble on the real pad: per motor on or off, then the strength (0..150 %).
pub fn rumble(profile: &Profile, low: u16, high: u16) -> (u16, u16) {
    let scale = |value: u16, on: bool| if on { (f32::from(value) * profile.rumble.strength / 100.0).min(65535.0) as u16 } else { 0 };
    (scale(low, profile.rumble.low), scale(high, profile.rumble.high))
}

/// The DualSense's trigger resistance for a profile, as the 47-byte effect state SDL sends (right trigger at
/// 10..21, left at 21..32, the same layout as Aster's own trigger vibration in dualsense_xbox.rs).
pub fn dualsense_effect(profile: &Profile) -> [u8; 47] {
    fn effect(mode: &str, tune: &TriggerTune) -> [u8; 11] {
        let point = ((tune.soft_pull / 100.0) * 255.0).clamp(30.0, 225.0) as u8;
        match mode {
            // Continuous resistance from the start of the pull.
            "light" => [0x01, 0x10, 0x50, 0, 0, 0, 0, 0, 0, 0, 0],
            "firm" => [0x01, 0x10, 0xd0, 0, 0, 0, 0, 0, 0, 0, 0],
            // A section of resistance just before the soft-pull point, felt as a click.
            "click" => [0x02, point.saturating_sub(28), point, 0xff, 0, 0, 0, 0, 0, 0, 0],
            _ => [0x05, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        }
    }
    let mut state = [0u8; 47];
    state[0] = 0x04 | 0x08;
    state[10..21].copy_from_slice(&effect(&profile.dualsense.rt, &profile.trigger("rt")));
    state[21..32].copy_from_slice(&effect(&profile.dualsense.lt, &profile.trigger("lt")));
    state
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(buttons: &[u8]) -> Input {
        Input { buttons: buttons.iter().fold(0, |all, index| all | 1 << index), axes: [0; 6], ..Input::default() }
    }

    #[test]
    fn default_profile_passes_the_pad_through_and_keeps_home() {
        let profile = Profile::default_for("dualsense");
        let mut state = State::default();
        let (report, _) = map(&profile, &input(&[0, 5, 6, 11]), &mut state, Instant::now());
        assert_eq!(report.buttons, 0x1000 | 0x0010 | 0x0001);
    }

    #[test]
    fn remap_to_key_mouse_and_nothing() {
        let mut profile = Profile::default_for("xbox");
        profile.bindings.insert("a".into(), "key:32".into());
        profile.bindings.insert("b".into(), "mouse:right".into());
        profile.bindings.insert("x".into(), "none".into());
        let mut state = State::default();
        let (report, extra) = map(&profile, &input(&[0, 1, 2]), &mut state, Instant::now());
        assert_eq!(report.buttons, 0);
        assert!(extra.keys.contains(&32));
        assert_eq!(extra.mouse_buttons, 2);
    }

    #[test]
    fn remap_to_a_core_action_and_a_media_key() {
        let mut profile = Profile::default_for("steam2026");
        profile.bindings.insert("l4".into(), "core:screenshot".into());
        profile.bindings.insert("r4".into(), "key:179".into());
        let mut state = State::default();
        let (_, extra) = map(&profile, &input(&[17, 16]), &mut state, Instant::now());
        assert!(extra.core.contains("screenshot"));
        assert!(extra.keys.contains(&179));
        let (_, idle) = map(&profile, &input(&[]), &mut state, Instant::now());
        assert!(idle.core.is_empty());
    }

    #[test]
    fn shift_layer_and_turbo() {
        let mut profile = Profile::default_for("pro3");
        profile.shift.button = "l4".into();
        profile.shift.bindings.insert("a".into(), "pad:y".into());
        profile.turbo.insert("b".into(), 10.0);
        let start = Instant::now();
        let mut state = State::default();
        let (report, _) = map(&profile, &input(&[0, 17]), &mut state, start);
        assert_eq!(report.buttons, 0x8000, "shifted A sends Y and the shift button sends nothing");
        let mut state = State::default();
        let (first, _) = map(&profile, &input(&[1]), &mut state, start);
        let (second, _) = map(&profile, &input(&[1]), &mut state, start + Duration::from_millis(60));
        let (third, _) = map(&profile, &input(&[1]), &mut state, start + Duration::from_millis(110));
        assert_eq!((first.buttons, second.buttons, third.buttons), (0x2000, 0, 0x2000));
    }

    #[test]
    fn stick_deadzones_curves_and_square() {
        let tune = StickTune { inner: 10.0, outer: 90.0, ..StickTune::default() };
        assert_eq!(shape_stick(2000, 0, &tune), (0.0, 0.0));
        let (x, _) = shape_stick(32767, 0, &tune);
        assert!((x - 1.0).abs() < 1e-4);
        let precise = StickTune { curve: "precise".into(), inner: 0.0, outer: 100.0, ..StickTune::default() };
        let (x, _) = shape_stick(16384, 0, &precise);
        assert!((x - 0.25).abs() < 0.01);
        let square = StickTune { square: true, inner: 0.0, outer: 100.0, ..StickTune::default() };
        let (x, y) = shape_stick(23170, -23170, &square);
        assert!(x > 0.99 && y > 0.99, "a full diagonal reaches the corner: {x} {y}");
        let anti = StickTune { anti: 20.0, inner: 0.0, outer: 100.0, ..StickTune::default() };
        let (x, _) = shape_stick(330, 0, &anti);
        assert!(x >= 0.2);
    }

    #[test]
    fn triggers_deadzone_hair_button_and_click() {
        let tune = TriggerTune { deadzone: 10.0, soft_pull: 60.0, ..TriggerTune::default() };
        assert_eq!(shape_trigger(2000, &tune), 0.0);
        assert!((shape_trigger(19660, &tune) - 1.0).abs() < 1e-3);
        assert_eq!(shape_trigger(5000, &TriggerTune { hair: true, ..tune.clone() }), 1.0);
        assert_eq!(shape_trigger(10000, &TriggerTune { as_button: true, ..tune.clone() }), 0.0);
        let profile = Profile::default_for("gamecube");
        let mut state = State::default();
        let pad = Input { buttons: 0, axes: [0, 0, 0, 0, 32767, 0], ..Input::default() };
        let (report, _) = map(&profile, &pad, &mut state, Instant::now());
        assert_eq!(report.lt, 255);
        // Core 3.0.0 (B8): a full GameCube pull stays a full pull and presses nothing else (it used to send LB/RB).
        assert_eq!(report.buttons & 0x0300, 0, "the GameCube's full pull presses no shoulder");
    }

    #[test]
    fn leverless_socd() {
        let mut state = State::default();
        assert_eq!(socd("neutral", 0x0004 | 0x0008, &mut state), 0);
        assert_eq!(socd("left", 0x0004 | 0x0008, &mut state), 0x0004);
        socd("last", 0x0004, &mut state);
        assert_eq!(socd("last", 0x0004 | 0x0008, &mut state), 0x0008);
        assert_eq!(socd("", 0x0004 | 0x0008, &mut state), 0x000c);
    }

    #[test]
    fn rumble_strength_and_motors() {
        let mut profile = Profile::default_for("dualsense");
        profile.rumble.strength = 150.0;
        profile.rumble.high = false;
        assert_eq!(rumble(&profile, 40000, 40000), (60000, 0));
        profile.rumble.strength = 0.0;
        assert_eq!(rumble(&profile, 40000, 1), (0, 0));
    }

    #[test]
    fn dualsense_resistance() {
        let mut profile = Profile::default_for("dualsense");
        assert_eq!(dualsense_effect(&profile)[10], 0x05);
        profile.dualsense.rt = "click".into();
        profile.dualsense.lt = "firm".into();
        let state = dualsense_effect(&profile);
        assert_eq!((state[10], state[21]), (0x02, 0x01));
    }
}
