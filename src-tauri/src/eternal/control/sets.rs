//! Button sets (Core 3.0.0, board M3Sets): one set of buttons for walking, one for menus, one for driving, and one of your own, up
//! to four for each profile with Gameplay always first. The controls you change belong to the set you're on; anything you leave
//! alone stays the same as Gameplay. You switch, not Core: a game doesn't say when its menu opens, so guessing would get it wrong.
//! Home and Select never change, so shortcuts and Jarvis work the same in every set.
//!
//! Gameplay is the profile itself; `Profile::sets` holds the others. Pure and tested here; the engine switches and merges.

use super::gyro::GyroTune;
use super::model::{Profile, StickTune, TriggerTune, BUTTONS, CORE_OWNED};
use super::press::Presses;
use super::trackpad::PadTune;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ButtonSet {
    pub name: String,
    /// A picture from Core's set: menu, car, star.
    pub icon: String,
    /// The button that switches to it, and back.
    pub switch: String,
    /// Press and press again (false), or only while held (true).
    pub hold: bool,
    pub bindings: BTreeMap<String, String>,
    pub sticks: BTreeMap<String, StickTune>,
    pub triggers: BTreeMap<String, TriggerTune>,
    /// The gyro in this set, when it differs from Gameplay's (aim with it on foot, off while driving, or steering).
    pub gyro: Option<GyroTune>,
    pub pads: BTreeMap<String, PadTune>,
    pub presses: BTreeMap<String, Presses>,
}

impl Default for ButtonSet {
    fn default() -> Self {
        Self { name: String::new(), icon: "star".into(), switch: String::new(), hold: false, bindings: BTreeMap::new(), sticks: BTreeMap::new(),
            triggers: BTreeMap::new(), gyro: None, pads: BTreeMap::new(), presses: BTreeMap::new() }
    }
}

/// Gameplay and up to three more.
pub const MAX_SETS: usize = 3;

impl ButtonSet {
    /// How many controls this set changes from Gameplay ("4 controls").
    pub fn changes(&self) -> usize {
        self.bindings.len() + self.sticks.len() + self.triggers.len() + usize::from(self.gyro.is_some()) + self.pads.len() + self.presses.len()
    }
}

/// A switch button must be a real button that isn't Core's own.
pub fn valid_switch(control: &str) -> bool {
    BUTTONS.iter().any(|(name, _)| *name == control) && !CORE_OWNED.contains(&control)
}

/// The profile as it is in set `active` (0 is Gameplay, the profile itself).
pub fn effective(profile: &Profile, active: usize) -> Profile {
    let mut out = profile.clone();
    let Some(set) = active.checked_sub(1).and_then(|at| profile.sets.get(at)) else { return out };
    for (control, binding) in &set.bindings { out.bindings.insert(control.clone(), binding.clone()); }
    for (stick, tune) in &set.sticks { out.sticks.insert(stick.clone(), tune.clone()); }
    for (trigger, tune) in &set.triggers { out.triggers.insert(trigger.clone(), tune.clone()); }
    if let Some(gyro) = &set.gyro { out.gyro = gyro.clone(); }
    for (pad, tune) in &set.pads { out.pads.insert(pad.clone(), tune.clone()); }
    for (control, presses) in &set.presses { out.presses.insert(control.clone(), presses.clone()); }
    out
}

/// The buttons that switch sets: they never reach the game.
pub fn switch_mask(profile: &Profile) -> u64 {
    profile.sets.iter().filter_map(|set| BUTTONS.iter().find(|(name, _)| *name == set.switch)).fold(0, |mask, (_, index)| mask | 1 << index)
}

#[derive(Clone, Debug, Default)]
pub struct SetState {
    /// 0 Gameplay, 1.. the profile's sets.
    pub active: usize,
    /// A while-held set came from this one, and goes back when let go.
    held_from: Option<usize>,
    was: u64,
}

impl SetState {
    /// One loop with the pad's buttons; returns the new set's name when it changed (it shows for two seconds).
    pub fn step(&mut self, profile: &Profile, buttons: u64) -> Option<String> {
        if self.active > profile.sets.len() { self.active = 0; self.held_from = None; }
        let pressed = buttons & !self.was;
        let released = self.was & !buttons;
        self.was = buttons;
        let before = self.active;
        for (n, set) in profile.sets.iter().enumerate() {
            let Some((_, index)) = BUTTONS.iter().find(|(name, _)| *name == set.switch) else { continue };
            let bit = 1u64 << index;
            let number = n + 1;
            if set.hold {
                if pressed & bit != 0 && self.active != number { self.held_from = Some(self.active); self.active = number; }
                if released & bit != 0 && self.active == number { self.active = self.held_from.take().unwrap_or(0); }
            } else if pressed & bit != 0 {
                self.held_from = None;
                self.active = if self.active == number { 0 } else { number };
            }
        }
        (self.active != before).then(|| name_of(profile, self.active))
    }
}

/// A set's name as it shows (Gameplay for the profile itself).
pub fn name_of(profile: &Profile, active: usize) -> String {
    active.checked_sub(1).and_then(|at| profile.sets.get(at)).map(|set| set.name.clone()).filter(|name| !name.trim().is_empty())
        .unwrap_or_else(|| "Gameplay".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn driving() -> Profile {
        let mut profile = Profile::default_for("steam2026");
        let mut set = ButtonSet { name: "Driving".into(), icon: "car".into(), switch: "l5".into(), ..ButtonSet::default() };
        set.bindings.insert("a".into(), "key:32".into());
        set.gyro = Some(GyroTune { mode: "stick".into(), stick_to: "ls".into(), ..GyroTune::default() });
        profile.sets.push(set);
        profile.bindings.insert("b".into(), "key:27".into());
        profile
    }

    fn bit(name: &str) -> u64 { 1 << BUTTONS.iter().find(|(n, _)| *n == name).unwrap().1 }

    #[test]
    fn a_set_changes_only_what_it_holds() {
        let profile = driving();
        let in_set = effective(&profile, 1);
        assert_eq!(in_set.binding("a", false), "key:32");
        assert_eq!(in_set.binding("b", false), "key:27"); // left alone: as in Gameplay
        assert_eq!(in_set.gyro.mode, "stick");
        assert_eq!(effective(&profile, 0), profile);
        assert_eq!(profile.sets[0].changes(), 2);
    }

    #[test]
    fn press_and_press_again() {
        let profile = driving();
        let mut state = SetState::default();
        assert_eq!(state.step(&profile, bit("l5")), Some("Driving".into()));
        assert_eq!(state.step(&profile, 0), None);
        assert_eq!(state.active, 1);
        assert_eq!(state.step(&profile, bit("l5")), Some("Gameplay".into()));
        assert_eq!(state.active, 0);
    }

    #[test]
    fn while_held_lets_go_when_you_do() {
        let mut profile = driving();
        profile.sets[0].hold = true;
        let mut state = SetState::default();
        assert_eq!(state.step(&profile, bit("l5")), Some("Driving".into()));
        assert_eq!(state.step(&profile, bit("l5")), None);
        assert_eq!(state.step(&profile, 0), Some("Gameplay".into()));
    }

    #[test]
    fn switch_buttons_stay_away_from_the_game_and_core_buttons_cant_switch() {
        assert_eq!(switch_mask(&driving()), bit("l5"));
        assert!(valid_switch("l5") && !valid_switch("home") && !valid_switch("view") && !valid_switch("ls"));
    }

    #[test]
    fn a_removed_set_falls_back_to_gameplay() {
        let profile = driving();
        let mut state = SetState::default();
        state.step(&profile, bit("l5"));
        let mut fewer = profile.clone();
        fewer.sets.clear();
        state.step(&fewer, 0);
        assert_eq!(state.active, 0);
    }
}
