//! One button, more jobs (Core 3.0.0, board M3Press): a long press, a double press, a press with another button held, the moment
//! it goes down and the moment you let go can each do something different, and rumble can feel as the game sent it, crisp or soft.
//! Pure and tested here; the engine (advanced.rs) runs it for a game in front.
//!
//! The first row, Press, is the binding the button has today. The rest say Nothing until used. Adding a long or a double press makes
//! a quick press act a moment later (when it's let go, or when the double press can no longer come), so Core can tell them apart.

use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Presses {
    /// Held past `LONG`: held for as long as the button is.
    pub long: String,
    /// Pressed twice within `DOUBLE`.
    pub double: String,
    /// With another button held first (`with`): held for as long as both are.
    pub with: String,
    pub with_binding: String,
    /// The moment it goes down, no waiting, and the moment it's let go: a short press each.
    pub down: String,
    pub up: String,
}

impl Default for Presses {
    fn default() -> Self {
        Self { long: "none".into(), double: "none".into(), with: String::new(), with_binding: "none".into(), down: "none".into(), up: "none".into() }
    }
}

impl Presses {
    fn set(binding: &str) -> bool { !binding.is_empty() && binding != "none" }
    /// Whether anything beyond the plain press is used.
    pub fn any(&self) -> bool { self.waits() || self.chord() || Self::set(&self.down) || Self::set(&self.up) }
    /// A long or double press makes the plain press wait.
    pub fn waits(&self) -> bool { Self::set(&self.long) || Self::set(&self.double) }
    pub fn chord(&self) -> bool { !self.with.is_empty() && Self::set(&self.with_binding) }

    pub fn sanitize(&mut self, valid: impl Fn(&str) -> bool, known_button: impl Fn(&str) -> bool) {
        for binding in [&mut self.long, &mut self.double, &mut self.with_binding, &mut self.down, &mut self.up] {
            if !valid(binding) { *binding = "none".into(); }
        }
        if !self.with.is_empty() && !known_button(&self.with) { self.with.clear(); }
    }
}

pub const LONG: Duration = Duration::from_millis(400);
pub const DOUBLE: Duration = Duration::from_millis(250);
/// How long a press-once binding is held, so a game polling the keyboard sees it.
pub const PULSE: Duration = Duration::from_millis(60);

#[derive(Clone, Debug, Default, PartialEq)]
enum Phase {
    #[default]
    Idle,
    /// Down, not yet known as a quick, long or double press.
    Deciding { since: Instant },
    /// Let go once; a second press within the window is a double press.
    Waiting { released: Instant },
    /// Down for the second time: the double press.
    Second,
    Long,
    Plain,
    Chord,
}

#[derive(Clone, Debug, Default)]
pub struct PressState {
    phase: Phase,
    was: bool,
    pulses: Vec<(String, Instant)>,
}

impl PressState {
    /// One loop for one button: whether it's down, whether its `with` button is held, and its plain binding. Returns the bindings to
    /// hold now; the button's own binding is never sent by the engine when it has presses (this sends it, at the right moment).
    pub fn step(&mut self, presses: &Presses, plain: &str, down: bool, with_held: bool, now: Instant) -> Vec<String> {
        let pressed = down && !self.was;
        let released = !down && self.was;
        self.was = down;
        if pressed && Presses::set(&presses.down) { self.pulses.push((presses.down.clone(), now)); }
        if released && Presses::set(&presses.up) { self.pulses.push((presses.up.clone(), now)); }
        let mut held: Vec<String> = Vec::new();
        self.phase = match std::mem::take(&mut self.phase) {
            Phase::Idle if pressed => {
                if presses.chord() && with_held { Phase::Chord }
                else if presses.waits() { Phase::Deciding { since: now } }
                else { Phase::Plain }
            }
            Phase::Idle => Phase::Idle,
            Phase::Deciding { since } if down => {
                let elapsed = now.saturating_duration_since(since);
                if Presses::set(&presses.long) && elapsed >= LONG { Phase::Long }
                // Only a double press is set and it's still down past the window: it's the plain press after all.
                else if !Presses::set(&presses.long) && elapsed >= DOUBLE { Phase::Plain }
                else { Phase::Deciding { since } }
            }
            Phase::Deciding { .. } => {
                if Presses::set(&presses.double) { Phase::Waiting { released: now } }
                else { self.pulses.push((plain.to_owned(), now)); Phase::Idle }
            }
            Phase::Waiting { released: at } => {
                if pressed {
                    self.pulses.push((presses.double.clone(), now));
                    Phase::Second
                } else if now.saturating_duration_since(at) >= DOUBLE {
                    self.pulses.push((plain.to_owned(), now));
                    Phase::Idle
                } else { Phase::Waiting { released: at } }
            }
            phase @ (Phase::Second | Phase::Long | Phase::Plain | Phase::Chord) if down => phase,
            _ => Phase::Idle,
        };
        match self.phase {
            Phase::Long => held.push(presses.long.clone()),
            Phase::Plain => held.push(plain.to_owned()),
            Phase::Chord => held.push(presses.with_binding.clone()),
            _ => {}
        }
        self.pulses.retain(|(_, at)| now.saturating_duration_since(*at) < PULSE);
        held.extend(self.pulses.iter().map(|(binding, _)| binding.clone()));
        held.retain(|binding| Presses::set(binding));
        held
    }

    /// How long it's been held, for the page's bar (None when up).
    pub fn held_for(&self, now: Instant) -> Option<Duration> {
        match self.phase { Phase::Deciding { since } => Some(now.saturating_duration_since(since)), _ => None }
    }
}

// ——— Rumble feel ———

/// How the game's rumble feels on the controller (M3Press "Rumble feels"): as sent, crisp (short, sharp taps) or soft and low
/// (gentler, for late nights).
#[derive(Clone, Debug, Default)]
pub struct Feel {
    last: (u16, u16),
    rose: [Option<Instant>; 2],
}

/// Crisp: a rise plays full for this long, then settles to `CRISP_REST` of it.
pub const CRISP: Duration = Duration::from_millis(90);
const CRISP_REST: f32 = 0.3;

impl Feel {
    /// The rumble to play now for the game's (low, high), already scaled by the profile's strength.
    pub fn apply(&mut self, feel: &str, game: (u16, u16), now: Instant) -> (u16, u16) {
        let input = [game.0, game.1];
        let last = [self.last.0, self.last.1];
        for motor in 0..2 {
            if input[motor] > last[motor].saturating_add(2000) { self.rose[motor] = Some(now); }
            if input[motor] == 0 { self.rose[motor] = None; }
        }
        self.last = game;
        match feel {
            "crisp" => {
                let shape = |motor: usize| -> u16 {
                    let fresh = self.rose[motor].is_some_and(|at| now.saturating_duration_since(at) < CRISP);
                    if fresh { input[motor] } else { (f32::from(input[motor]) * CRISP_REST) as u16 }
                };
                (shape(0), shape(1))
            }
            "soft" => ((f32::from(game.0) * 0.5) as u16, (f32::from(game.1) * 0.2) as u16),
            _ => game,
        }
    }

    /// Whether a crisp tap is still settling (the loop must play again when it ends).
    pub fn settling(&self, now: Instant) -> bool {
        self.rose.iter().flatten().any(|at| now.saturating_duration_since(*at) < CRISP + Duration::from_millis(20))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn presses(long: &str, double: &str) -> Presses { Presses { long: long.into(), double: double.into(), ..Presses::default() } }

    /// Runs a button through (millisecond, down) steps every 10 ms; returns what was held at each step.
    fn run(p: &Presses, plain: &str, downs: &[(u64, u64)], until: u64) -> Vec<(u64, Vec<String>)> {
        let start = Instant::now();
        let mut state = PressState::default();
        (0..=until / 10).map(|n| {
            let t = n * 10;
            let down = downs.iter().any(|(from, to)| t >= *from && t < *to);
            (t, state.step(p, plain, down, false, start + Duration::from_millis(t)))
        }).collect()
    }

    fn sent(trace: &[(u64, Vec<String>)], binding: &str) -> Vec<u64> {
        trace.iter().filter(|(_, held)| held.iter().any(|b| b == binding)).map(|(t, _)| *t).collect()
    }

    #[test]
    fn a_long_press_fires_after_the_wait_and_holds() {
        let p = presses("key:71", "none");
        let trace = run(&p, "pad:rb", &[(0, 800)], 1000);
        let long = sent(&trace, "key:71");
        assert_eq!(long.first(), Some(&400));
        assert_eq!(long.last(), Some(&790));
        assert!(sent(&trace, "pad:rb").is_empty());
    }

    #[test]
    fn a_quick_press_with_a_long_set_acts_when_let_go() {
        let p = presses("key:71", "none");
        let trace = run(&p, "pad:rb", &[(0, 150)], 400);
        assert_eq!(sent(&trace, "pad:rb"), vec![150, 160, 170, 180, 190, 200]);
        assert!(sent(&trace, "key:71").is_empty());
    }

    #[test]
    fn a_double_press_within_the_window() {
        let p = presses("none", "key:83");
        let trace = run(&p, "pad:x", &[(0, 80), (180, 260)], 600);
        assert_eq!(sent(&trace, "key:83").first(), Some(&180));
        assert!(sent(&trace, "pad:x").is_empty());
        // One quick press: the plain press once the window has passed.
        let trace = run(&p, "pad:x", &[(0, 80)], 600);
        assert_eq!(sent(&trace, "pad:x").first(), Some(&330));
        assert!(sent(&trace, "key:83").is_empty());
        // Held past the window with only a double press set: the plain press, held.
        let trace = run(&p, "pad:x", &[(0, 500)], 600);
        let plain = sent(&trace, "pad:x");
        assert_eq!((plain.first(), plain.last()), (Some(&250), Some(&490)));
    }

    #[test]
    fn with_another_button_held_first() {
        let p = Presses { with: "lb".into(), with_binding: "key:81".into(), ..Presses::default() };
        let start = Instant::now();
        let mut state = PressState::default();
        assert_eq!(state.step(&p, "pad:rb", true, true, start), vec!["key:81".to_string()]);
        assert_eq!(state.step(&p, "pad:rb", true, false, start + Duration::from_millis(10)), vec!["key:81".to_string()]);
        assert!(state.step(&p, "pad:rb", false, false, start + Duration::from_millis(20)).is_empty());
        // Without the other button: the plain press at once (no long or double set, so no waiting).
        assert_eq!(state.step(&p, "pad:rb", true, false, start + Duration::from_millis(30)), vec!["pad:rb".to_string()]);
    }

    #[test]
    fn going_down_and_letting_go_each_press_once() {
        let p = Presses { down: "key:32".into(), up: "key:84".into(), ..Presses::default() };
        let trace = run(&p, "pad:rb", &[(0, 200)], 400);
        assert_eq!(sent(&trace, "key:32"), vec![0, 10, 20, 30, 40, 50]);
        assert_eq!(sent(&trace, "key:84"), vec![200, 210, 220, 230, 240, 250]);
        assert_eq!(sent(&trace, "pad:rb").len(), 20);
    }

    #[test]
    fn nothing_set_is_nothing_extra() {
        assert!(!Presses::default().any());
        assert!(presses("key:1", "none").waits() && !Presses { with: "lb".into(), ..Presses::default() }.chord());
    }

    #[test]
    fn crisp_rumble_taps_then_settles_and_soft_is_gentler() {
        let start = Instant::now();
        let mut feel = Feel::default();
        assert_eq!(feel.apply("crisp", (40000, 20000), start), (40000, 20000));
        assert!(feel.settling(start + Duration::from_millis(50)));
        assert_eq!(feel.apply("crisp", (40000, 20000), start + Duration::from_millis(120)), (12000, 6000));
        assert!(!feel.settling(start + Duration::from_millis(200)));
        assert_eq!(Feel::default().apply("soft", (40000, 20000), start), (20000, 4000));
        assert_eq!(Feel::default().apply("sent", (40000, 20000), start), (40000, 20000));
    }
}
