//! Core Control's trackpads (Core 3.0.0, boards M3Trackpads and M3Radial): the Steam Controller's two pads and the DualSense's
//! touchpad as a trackball mouse, flick stick, a joystick, a radial menu, a D-pad or a scroll wheel. Off means off: a pad you
//! haven't set does nothing, so a resting thumb can't press anything. On Core's own screens the pads stay out of it (the engine
//! only runs them for a game in front).
//!
//! Positions here are centred: -1..1 each way across the pad, y up. SDL gives 0..1 from the top left (`centred`). The scale, the
//! ring that tells a D-pad direction from its middle, the eight-degree hold on a direction and the tick every fifth of the pad
//! follow SteamlessController (github.com/ddeverill/SteamlessController, MIT, his yes on 21 Dec), measured on this controller.

use super::gyro::{bearing, wrap, Flick};
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct RadialPick {
    /// Your name for it ("Bow").
    pub name: String,
    /// A picture from Core's own set, by name.
    pub icon: String,
    /// What it presses: anything Core can press (a key, a button, a mouse click or a Core action).
    pub binding: String,
}

impl Default for RadialPick { fn default() -> Self { Self { name: String::new(), icon: "dot".into(), binding: "none".into() } } }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PadTune {
    /// none, trackball, flick, joystick, radial, dpad, scroll.
    pub mode: String,
    /// Mouse speed (trackball, scroll): 0.2 to 5.
    pub speed: f32,
    /// Rolls on after a flick (trackball): off, short, medium, long.
    pub roll: String,
    /// Small ticks as you move: off, light, strong.
    pub ticks: String,
    /// What a touch sends while the thumb rests on the pad.
    pub touch: String,
    /// Turns the gyro on while touched (gyro "while a pad is touched").
    pub gyro_touch: bool,
    /// Joystick: which stick it moves (ls or rs).
    pub stick_to: String,
    /// D-pad: four or eight ways, and whether a touch alone presses (the DualSense, whose press is Jarvis).
    pub ways: u8,
    pub by_touch: bool,
    /// Radial menu: up to eight picks, chosen by letting go (release) or by pressing the pad (press).
    pub picks: Vec<RadialPick>,
    pub pick_with: String,
    /// The DualSense only: the left and right halves as two pads (trackpad_l and trackpad_r), or one big one.
    pub split: bool,
}

impl Default for PadTune {
    fn default() -> Self {
        Self { mode: "none".into(), speed: 1.0, roll: "medium".into(), ticks: "light".into(), touch: "none".into(), gyro_touch: false,
            stick_to: "ls".into(), ways: 4, by_touch: false, picks: Vec::new(), pick_with: "release".into(), split: false }
    }
}

pub const MODES: [&str; 7] = ["none", "trackball", "flick", "joystick", "radial", "dpad", "scroll"];
/// The pads a profile can set: the Steam Controller's two, and the DualSense's one (or its two halves).
pub const PADS: [&str; 3] = ["trackpad_l", "trackpad_r", "touchpad"];
pub const MAX_PICKS: usize = 8;

impl PadTune {
    pub fn sanitize(&mut self, valid: impl Fn(&str) -> bool) {
        if !MODES.contains(&self.mode.as_str()) { self.mode = "none".into(); }
        self.speed = if self.speed.is_finite() { self.speed.clamp(0.2, 5.0) } else { 1.0 };
        if !matches!(self.roll.as_str(), "off" | "short" | "medium" | "long") { self.roll = "medium".into(); }
        if !matches!(self.ticks.as_str(), "off" | "light" | "strong") { self.ticks = "light".into(); }
        if !valid(&self.touch) { self.touch = "none".into(); }
        if !matches!(self.stick_to.as_str(), "ls" | "rs") { self.stick_to = "ls".into(); }
        if self.ways != 8 { self.ways = 4; }
        if !matches!(self.pick_with.as_str(), "release" | "press") { self.pick_with = "release".into(); }
        self.picks.truncate(MAX_PICKS);
        for pick in &mut self.picks {
            pick.name = pick.name.chars().filter(|ch| !ch.is_control()).take(24).collect();
            pick.icon = pick.icon.chars().filter(|ch| ch.is_ascii_alphanumeric() || *ch == '-').take(24).collect();
            if !valid(&pick.binding) { pick.binding = "none".into(); }
        }
    }
}

/// SDL's 0..1 from the top left, centred: -1..1 each way, y up.
pub fn centred(x: f32, y: f32) -> (f32, f32) { ((x - 0.5) * 2.0, (0.5 - y) * 2.0) }

/// Mouse counts for a move across the whole pad's half-width at 1×, about SteamlessController's own feel.
pub const COUNTS: f32 = 370.0;
/// Inside this the pad's middle (a D-pad's own press, a radial menu's cancel).
pub const RING: f32 = 0.37;
const HYSTERESIS: f32 = 8.0;
/// A tick every this much of the pad (trackball, scroll travel).
const TICK_TRAVEL: f32 = 0.2;
/// A jump bigger than this in one loop is a thumb lifted and put down, not a swipe.
const JUMP: f32 = 0.6;

/// What one pad asks for this loop.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PadOut {
    pub mouse: (f32, f32),
    pub wheel: i32,
    pub stick: Option<(String, (f32, f32))>,
    /// Bindings held this loop (D-pad directions, the touch binding, a radial pick's short press).
    pub held: Vec<String>,
    /// A small tick to play on the controller (1 light, 2 strong).
    pub tick: u8,
    /// The radial menu, while it shows: how many picks, which one is under the thumb (None in the middle).
    pub radial: Option<(usize, Option<usize>)>,
    /// A radial pick was just used: its index (its name shows for a moment).
    pub picked: Option<usize>,
    /// The pad's press is this mode's own (D-pad, a radial menu chosen by pressing): the button's binding stays quiet.
    pub owns_press: bool,
}

#[derive(Clone, Debug, Default)]
pub struct PadState {
    last: Option<(f32, f32)>,
    /// Trackball: speed in counts a second, and the rolling after a flick.
    velocity: (f32, f32),
    rolling: bool,
    travel: f32,
    sector: Option<usize>,
    /// D-pad: the zone decided at the press (true: the middle).
    middle: Option<bool>,
    radial: Option<Option<usize>>,
    /// A radial pick being pressed for a moment.
    pulse: Option<(String, Instant)>,
    scroll_angle: Option<f32>,
    scroll_carry: f32,
    flick: Flick,
    was_pressed: bool,
}

/// How long a radial pick's press is held, so a game polling the keyboard sees it.
pub const PULSE: Duration = Duration::from_millis(60);

fn friction(roll: &str) -> Option<f32> {
    match roll { "short" => Some(9.0), "medium" => Some(4.5), "long" => Some(2.2), _ => None }
}

fn tick_of(ticks: &str) -> u8 { match ticks { "light" => 1, "strong" => 2, _ => 0 } }

/// Which of `count` sectors an angle (degrees, 0 up, clockwise) falls in, sector 0 centred on up, holding the last one until the
/// thumb is clear of its edge by the hysteresis.
pub fn sector(angle: f32, count: usize, held: Option<usize>) -> usize {
    let count = count.max(1);
    let step = 360.0 / count as f32;
    if let Some(held) = held.filter(|held| *held < count) {
        if wrap(angle - held as f32 * step).abs() <= step / 2.0 + HYSTERESIS { return held; }
    }
    let at = ((angle.rem_euclid(360.0) + step / 2.0) / step).floor() as usize;
    at % count
}

/// The D-pad bindings a sector presses: four ways, or eight with the diagonals pressing two.
fn directions(sector: usize, ways: u8) -> &'static [&'static str] {
    if ways == 8 {
        match sector {
            0 => &["pad:up"], 1 => &["pad:up", "pad:right"], 2 => &["pad:right"], 3 => &["pad:down", "pad:right"],
            4 => &["pad:down"], 5 => &["pad:down", "pad:left"], 6 => &["pad:left"], _ => &["pad:up", "pad:left"],
        }
    } else {
        match sector { 0 => &["pad:up"], 1 => &["pad:right"], 2 => &["pad:down"], _ => &["pad:left"] }
    }
}

impl PadState {
    /// One loop at the default full turn (tests).
    #[cfg(test)]
    pub fn step(&mut self, tune: &PadTune, finger: Option<(f32, f32)>, pressed: bool, now: Instant, dt: f32) -> PadOut {
        self.step_turn(tune, finger, pressed, now, dt, 1840.0)
    }

    /// One loop: the finger (centred position, None when not touching), whether the pad is pressed in, and the game's one full
    /// turn in mouse counts (the gyro's, for flick stick on a pad).
    pub fn step_turn(&mut self, tune: &PadTune, finger: Option<(f32, f32)>, pressed: bool, now: Instant, dt: f32, turn: f32) -> PadOut {
        let mut out = PadOut::default();
        let press_edge = pressed && !self.was_pressed;
        self.was_pressed = pressed;
        if finger.is_some() && tune.touch != "none" { out.held.push(tune.touch.clone()); }
        let tick = tick_of(&tune.ticks);
        let moved = match (finger, self.last) {
            (Some(now_at), Some(was)) => {
                let d = (now_at.0 - was.0, now_at.1 - was.1);
                if (d.0 * d.0 + d.1 * d.1).sqrt() > JUMP { (0.0, 0.0) } else { d }
            }
            _ => (0.0, 0.0),
        };
        match tune.mode.as_str() {
            "trackball" => {
                if finger.is_some() {
                    self.rolling = false;
                    let counts = (moved.0 * COUNTS * tune.speed, -moved.1 * COUNTS * tune.speed);
                    out.mouse = counts;
                    if dt > 0.0 {
                        let k = (dt / 0.04).clamp(0.0, 1.0);
                        self.velocity.0 += (counts.0 / dt - self.velocity.0) * k;
                        self.velocity.1 += (counts.1 / dt - self.velocity.1) * k;
                    }
                    self.travel += (moved.0 * moved.0 + moved.1 * moved.1).sqrt();
                    if self.travel >= TICK_TRAVEL { self.travel = 0.0; out.tick = tick; }
                } else {
                    if self.last.is_some() {
                        // Let go: a quick flick rolls on, a slow lift stops dead.
                        let speed = (self.velocity.0 * self.velocity.0 + self.velocity.1 * self.velocity.1).sqrt();
                        self.rolling = friction(&tune.roll).is_some() && speed > 600.0 * tune.speed;
                        self.travel = 0.0;
                    }
                    if self.rolling {
                        if let Some(k) = friction(&tune.roll) {
                            let decay = (-k * dt).exp();
                            self.velocity = (self.velocity.0 * decay, self.velocity.1 * decay);
                            out.mouse = (self.velocity.0 * dt, self.velocity.1 * dt);
                            if (self.velocity.0 * self.velocity.0 + self.velocity.1 * self.velocity.1).sqrt() < 40.0 { self.rolling = false; }
                        }
                    }
                    if !self.rolling { self.velocity = (0.0, 0.0); }
                }
            }
            "flick" => {
                let (x, y) = finger.map(|(x, y)| (x / 0.55, y / 0.55)).unwrap_or((0.0, 0.0));
                out.mouse.0 = self.flick.step(x, y, turn, now);
            }
            "joystick" => {
                let (x, y) = finger.unwrap_or((0.0, 0.0));
                let length = (x * x + y * y).sqrt();
                let value = if length < 0.1 { (0.0, 0.0) } else {
                    let m = ((length - 0.1) / 0.75).clamp(0.0, 1.0);
                    (x / length * m, y / length * m)
                };
                out.stick = Some((tune.stick_to.clone(), value));
            }
            "dpad" => {
                out.owns_press = !tune.by_touch;
                let count = if tune.ways == 8 { 8 } else { 4 };
                let active = if tune.by_touch { finger.is_some() } else { pressed };
                match (active, finger) {
                    (true, Some((x, y))) => {
                        let r = (x * x + y * y).sqrt();
                        if self.middle.is_none() { self.middle = Some(r < RING); }
                        if self.middle == Some(false) && r >= RING {
                            let next = sector(bearing(x, y), count, self.sector);
                            if self.sector.is_some_and(|held| held != next) { out.tick = tick; }
                            self.sector = Some(next);
                        }
                        if let Some(at) = self.sector { out.held.extend(directions(at, tune.ways).iter().map(|s| s.to_string())); }
                    }
                    _ => { self.middle = None; self.sector = None; }
                }
            }
            "scroll" => {
                match finger {
                    Some((x, y)) if (x * x + y * y).sqrt() >= RING => {
                        let angle = bearing(x, y);
                        if let Some(before) = self.scroll_angle {
                            // Clockwise scrolls down: a notch for every 30 degrees, faster with speed.
                            self.scroll_carry += wrap(angle - before) / 30.0 * tune.speed;
                            let notches = self.scroll_carry.trunc();
                            if notches != 0.0 {
                                self.scroll_carry -= notches;
                                out.wheel = -(notches as i32);
                                out.tick = tick;
                            }
                        }
                        self.scroll_angle = Some(angle);
                    }
                    _ => { self.scroll_angle = None; self.scroll_carry = 0.0; }
                }
            }
            "radial" => {
                let count = tune.picks.len().clamp(1, MAX_PICKS);
                out.owns_press = tune.pick_with == "press";
                match finger {
                    Some((x, y)) => {
                        let r = (x * x + y * y).sqrt();
                        let held = self.radial.flatten();
                        let under = if r < RING { None } else { Some(sector(bearing(x, y), count, held)) };
                        if under.is_some() && under != held { out.tick = tick; }
                        self.radial = Some(under);
                        out.radial = Some((tune.picks.len(), under));
                        if tune.pick_with == "press" && press_edge {
                            if let Some(at) = under { self.fire(tune, at, now, &mut out); }
                        }
                    }
                    None => {
                        if let Some(under) = self.radial.take() {
                            if tune.pick_with == "release" { if let Some(at) = under { self.fire(tune, at, now, &mut out); } }
                        }
                    }
                }
            }
            _ => {}
        }
        if let Some((binding, since)) = self.pulse.clone() {
            if now.saturating_duration_since(since) < PULSE { out.held.push(binding); } else { self.pulse = None; }
        }
        self.last = finger;
        out
    }

    fn fire(&mut self, tune: &PadTune, at: usize, now: Instant, out: &mut PadOut) {
        let Some(pick) = tune.picks.get(at) else { return };
        out.picked = Some(at);
        if pick.binding != "none" { self.pulse = Some((pick.binding.clone(), now)); }
    }

    /// Whether the thumb is on the pad.
    pub fn touched(&self) -> bool { self.last.is_some() }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tune(mode: &str) -> PadTune { PadTune { mode: mode.into(), ticks: "light".into(), ..PadTune::default() } }

    fn run(state: &mut PadState, tune: &PadTune, path: &[(Option<(f32, f32)>, bool)], start: Instant) -> Vec<PadOut> {
        path.iter().enumerate().map(|(n, (finger, pressed))| state.step(tune, *finger, *pressed, start + Duration::from_millis(10 * n as u64), if n == 0 { 0.0 } else { 0.01 })).collect()
    }

    #[test]
    fn centring_puts_the_middle_at_zero_and_up_positive() {
        assert_eq!(centred(0.5, 0.5), (0.0, 0.0));
        assert_eq!(centred(1.0, 0.0), (1.0, 1.0));
    }

    #[test]
    fn a_pad_set_to_nothing_does_nothing() {
        let mut state = PadState::default();
        let outs = run(&mut state, &PadTune::default(), &[(Some((0.0, 0.0)), true), (Some((0.5, 0.5)), true)], Instant::now());
        assert!(outs.iter().all(|out| *out == PadOut::default()));
    }

    #[test]
    fn trackball_follows_the_thumb_and_rolls_on_after_a_flick() {
        let t = tune("trackball");
        let mut state = PadState::default();
        let start = Instant::now();
        let outs = run(&mut state, &t, &[(Some((-0.5, 0.0)), false), (Some((-0.3, 0.0)), false), (Some((-0.1, 0.0)), false), (Some((0.1, 0.0)), false), (None, false), (None, false)], start);
        let followed: f32 = outs[..4].iter().map(|out| out.mouse.0).sum();
        assert!((followed - 0.6 * COUNTS).abs() < 0.5, "{followed}");
        assert!(outs[4].mouse.0 > 0.0 && outs[5].mouse.0 > 0.0 && outs[5].mouse.0 < outs[4].mouse.0 * 1.01, "{outs:?}");
        assert!(outs.iter().any(|out| out.tick == 1));
        // A slow lift stops dead.
        let mut state = PadState::default();
        let outs = run(&mut state, &t, &[(Some((0.0, 0.0)), false), (Some((0.005, 0.0)), false), (None, false), (None, false)], start);
        assert_eq!(outs[3].mouse, (0.0, 0.0));
    }

    #[test]
    fn a_lifted_thumb_put_down_elsewhere_is_not_a_swipe() {
        let t = tune("trackball");
        let mut state = PadState::default();
        let outs = run(&mut state, &t, &[(Some((-0.9, 0.0)), false), (Some((0.9, 0.0)), false)], Instant::now());
        assert_eq!(outs[1].mouse, (0.0, 0.0));
    }

    #[test]
    fn joystick_is_the_thumb_from_the_middle() {
        let t = PadTune { stick_to: "rs".into(), ..tune("joystick") };
        let mut state = PadState::default();
        let out = state.step(&t, Some((0.85, 0.0)), false, Instant::now(), 0.0);
        let (to, (x, y)) = out.stick.unwrap();
        assert_eq!(to, "rs");
        assert!((x - 1.0).abs() < 1e-3 && y.abs() < 1e-3);
        let out = state.step(&t, None, false, Instant::now(), 0.01);
        assert_eq!(out.stick.unwrap().1, (0.0, 0.0));
    }

    #[test]
    fn dpad_presses_by_the_click_with_a_middle_and_holds_a_direction_on_its_edge() {
        let t = tune("dpad");
        let mut state = PadState::default();
        // Resting a thumb presses nothing.
        assert!(state.step(&t, Some((0.0, 0.8)), false, Instant::now(), 0.0).held.is_empty());
        let out = state.step(&t, Some((0.0, 0.8)), true, Instant::now(), 0.01);
        assert_eq!(out.held, vec!["pad:up".to_string()]);
        assert!(out.owns_press);
        // 47 degrees round is past the 45 degree edge, but within the hold: still up.
        let a = 47.0f32.to_radians();
        assert_eq!(state.step(&t, Some((a.sin() * 0.8, a.cos() * 0.8)), true, Instant::now(), 0.01).held, vec!["pad:up".to_string()]);
        let a = 60.0f32.to_radians();
        let out = state.step(&t, Some((a.sin() * 0.8, a.cos() * 0.8)), true, Instant::now(), 0.01);
        assert_eq!(out.held, vec!["pad:right".to_string()]);
        assert_eq!(out.tick, 1);
        // A press in the middle is no direction.
        let mut state = PadState::default();
        assert!(state.step(&t, Some((0.1, 0.1)), true, Instant::now(), 0.0).held.is_empty());
        // Eight ways: a diagonal presses two.
        let t8 = PadTune { ways: 8, ..tune("dpad") };
        let mut state = PadState::default();
        let out = state.step(&t8, Some((0.6, -0.6)), true, Instant::now(), 0.0);
        assert_eq!(out.held, vec!["pad:down".to_string(), "pad:right".to_string()]);
    }

    #[test]
    fn sectors_start_at_the_top_and_go_clockwise() {
        assert_eq!(sector(0.0, 6, None), 0);
        assert_eq!(sector(61.0, 6, None), 1);
        assert_eq!(sector(-61.0, 6, None), 5);
        assert_eq!(sector(179.0, 4, None), 2);
        assert_eq!(sector(34.0, 6, Some(0)), 0); // held past the 30 degree edge
        assert_eq!(sector(40.0, 6, Some(0)), 1);
    }

    fn radial() -> PadTune {
        let picks = ["Sword", "Bow", "Potion", "Map", "Torch", "Bag"].iter().enumerate()
            .map(|(n, name)| RadialPick { name: (*name).into(), icon: "dot".into(), binding: format!("key:{}", 49 + n) }).collect();
        PadTune { picks, ..tune("radial") }
    }

    #[test]
    fn radial_opens_on_touch_picks_on_letting_go_and_cancels_in_the_middle() {
        let t = radial();
        let start = Instant::now();
        let mut state = PadState::default();
        let out = state.step(&t, Some((0.0, 0.0)), false, start, 0.0);
        assert_eq!(out.radial, Some((6, None)));
        let out = state.step(&t, Some((0.8, 0.45)), false, start + Duration::from_millis(10), 0.01); // about 60 degrees: Bow
        assert_eq!(out.radial, Some((6, Some(1))));
        assert_eq!(out.tick, 1);
        let out = state.step(&t, None, false, start + Duration::from_millis(20), 0.01);
        assert_eq!(out.picked, Some(1));
        assert_eq!(out.held, vec!["key:50".to_string()]);
        // The key stays down for the pulse, then lets go.
        assert_eq!(state.step(&t, None, false, start + Duration::from_millis(50), 0.01).held, vec!["key:50".to_string()]);
        assert!(state.step(&t, None, false, start + Duration::from_millis(100), 0.01).held.is_empty());
        // Back to the middle, then let go: nothing.
        let mut state = PadState::default();
        state.step(&t, Some((0.8, 0.45)), false, start, 0.0);
        state.step(&t, Some((0.05, 0.0)), false, start + Duration::from_millis(10), 0.01);
        let out = state.step(&t, None, false, start + Duration::from_millis(20), 0.01);
        assert_eq!(out.picked, None);
        assert!(out.held.is_empty());
    }

    #[test]
    fn radial_by_press_picks_on_the_press() {
        let t = PadTune { pick_with: "press".into(), ..radial() };
        let start = Instant::now();
        let mut state = PadState::default();
        state.step(&t, Some((0.0, 0.8)), false, start, 0.0);
        let out = state.step(&t, Some((0.0, 0.8)), true, start + Duration::from_millis(10), 0.01);
        assert_eq!(out.picked, Some(0));
        assert!(out.owns_press);
        assert_eq!(state.step(&t, None, false, start + Duration::from_millis(20), 0.01).picked, None);
    }

    #[test]
    fn scroll_wheel_turns_a_notch_every_thirty_degrees_clockwise_down() {
        let t = tune("scroll");
        let start = Instant::now();
        let mut state = PadState::default();
        let mut wheel = 0;
        for step in 0..=10 {
            let a = (step as f32 * 10.0).to_radians();
            wheel += state.step(&t, Some((a.sin() * 0.8, a.cos() * 0.8)), false, start + Duration::from_millis(10 * step), 0.01).wheel;
        }
        assert_eq!(wheel, -3);
    }

    #[test]
    fn the_touch_binding_holds_while_touched() {
        let t = PadTune { touch: "key:16".into(), ..tune("trackball") };
        let mut state = PadState::default();
        assert_eq!(state.step(&t, Some((0.0, 0.0)), false, Instant::now(), 0.0).held, vec!["key:16".to_string()]);
        assert!(state.step(&t, None, false, Instant::now(), 0.01).held.is_empty());
    }

    #[test]
    fn sanitize_keeps_eight_picks_and_drops_bad_bindings() {
        let mut t = PadTune { mode: "laser".into(), picks: vec![RadialPick { binding: "run:calc".into(), ..RadialPick::default() }; 12], ..PadTune::default() };
        t.sanitize(|binding| binding == "none" || binding.starts_with("key:"));
        assert_eq!(t.mode, "none");
        assert_eq!(t.picks.len(), 8);
        assert!(t.picks.iter().all(|pick| pick.binding == "none"));
    }
}
