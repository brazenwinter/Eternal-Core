//! Core Control's profiles (Core 2.0.0, Mark II spec › Core Control): what each control of a real pad sends to
//! the game's virtual Xbox pad, the keyboard or the mouse, the shift layer, stick and trigger tuning, rumble and
//! the DualSense's trigger resistance. One file per profile in %LOCALAPPDATA%\Core\Control\profiles\ (store.rs).
//!
//! Bindings are short strings, the same in Rust and in the frontend (src/eternal/control/types.ts):
//! `pad:a` (an Xbox button, `pad:lt`/`pad:rt` a full trigger pull), `stick:ls_up` (a stick pushed all the way),
//! `key:<vk>` (a keyboard key by Windows virtual-key code), `mouse:left|right|middle|x1|x2|wheel_up|wheel_down`,
//! and `none`.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// The controls Core reads from a pad, by SDL3's gamepad button index. `lt`/`rt` and `ls`/`rs` are axes.
pub const BUTTONS: [(&str, u8); 22] = [
    ("a", 0), ("b", 1), ("x", 2), ("y", 3), ("view", 4), ("home", 5), ("menu", 6), ("l3", 7), ("r3", 8),
    ("lb", 9), ("rb", 10), ("up", 11), ("down", 12), ("left", 13), ("right", 14), ("capture", 15),
    ("r4", 16), ("l4", 17), ("r5", 18), ("l5", 19), ("touchpad", 20), ("misc2", 21),
];

/// Controls that stay Core's in games (tour review, 20 Dec: Core reads only Home, the capture button and
/// View + Menu in games): never remapped, and Home and capture never reach the game.
pub const CORE_OWNED: [&str; 4] = ["home", "capture", "view", "menu"];

/// XInput button bits (XINPUT_GAMEPAD_*), the layout both virtual pad drivers take.
pub fn xbox_bit(name: &str) -> Option<u16> {
    Some(match name {
        "up" => 0x0001, "down" => 0x0002, "left" => 0x0004, "right" => 0x0008,
        "menu" => 0x0010, "view" => 0x0020, "l3" => 0x0040, "r3" => 0x0080,
        "lb" => 0x0100, "rb" => 0x0200, "a" => 0x1000, "b" => 0x2000, "x" => 0x4000, "y" => 0x8000,
        _ => return None,
    })
}

/// The kinds of controller a default profile is kept for (spec: "one default per kind of controller").
pub const KINDS: [&str; 10] = ["dualsense", "xbox", "steam", "steam2026", "pro3", "arcade", "n64", "gamecube", "wiimote", "generic"];

/// The kind of a pad, from its USB ids and the name SDL reports.
pub fn kind_of(vendor: u16, product: u16, name: &str) -> &'static str {
    let name = name.to_ascii_lowercase();
    if vendor == 0x054c && matches!(product, 0x0ce6 | 0x0df2 | 0x0e5f) { return "dualsense"; }
    if vendor == 0x28de && matches!(product, 0x1302..=0x1305) { return "steam2026"; }
    if vendor == 0x28de && matches!(product, 0x1102 | 0x1142 | 0x1106) { return "steam"; }
    if vendor == 0x057e && matches!(product, 0x0306 | 0x0330) { return "wiimote"; }
    if vendor == 0x2dc8 || name.contains("8bitdo") {
        if name.contains("n64") || name.contains(" 64") { return "n64"; }
        if name.contains("gamecube") || name.contains("ngc") { return "gamecube"; }
        if name.contains("arcade") || name.contains("leverless") || name.contains("stick") { return "arcade"; }
        if name.contains("pro 3") || name.contains("pro3") { return "pro3"; }
        return "generic";
    }
    if vendor == 0x045e || name.contains("xbox") { return "xbox"; }
    if name.contains("dualsense") { return "dualsense"; }
    "generic"
}

#[allow(dead_code)]
pub fn kind_label(kind: &str) -> &'static str {
    match kind {
        "dualsense" => "DualSense", "xbox" => "Xbox Series", "steam" => "Steam Controller", "steam2026" => "Steam Controller (2026)",
        "pro3" => "8BitDo Pro 3", "arcade" => "Leverless arcade", "n64" => "8BitDo N64", "gamecube" => "8BitDo GameCube",
        "wiimote" => "Wii Remote", _ => "Controller",
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct StickTune {
    /// linear, precise, fast or custom (then `exponent`).
    pub curve: String,
    pub exponent: f32,
    /// Inner and outer deadzone and anti-deadzone, in percent of the stick's travel.
    pub inner: f32,
    pub outer: f32,
    pub anti: f32,
    /// Square output: diagonals reach the corners, as on an old pad's square gate.
    pub square: bool,
    /// stick (as a stick, `to` says which), mouse, dpad or none.
    pub mode: String,
    pub to: String,
    /// Stick as mouse: speed 1 to 100.
    pub speed: f32,
    pub invert_y: bool,
}

impl Default for StickTune {
    fn default() -> Self {
        Self { curve: "linear".into(), exponent: 1.0, inner: 6.0, outer: 98.0, anti: 0.0, square: false,
            mode: "stick".into(), to: String::new(), speed: 40.0, invert_y: false }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct TriggerTune {
    /// Percent of the pull: the deadzone, the soft-pull point (where the output is already full) and the click
    /// point of a dual-stage trigger (where `click` fires; 100 with `click` none means no click).
    pub deadzone: f32,
    pub soft_pull: f32,
    pub click_point: f32,
    /// What the click sends (dual-stage triggers).
    pub click: String,
    /// Full as soon as it moves past the deadzone.
    pub hair: bool,
    /// The analog pull sent as a button: nothing, then full at the soft-pull point.
    pub as_button: bool,
}

impl Default for TriggerTune {
    fn default() -> Self { Self { deadzone: 4.0, soft_pull: 100.0, click_point: 100.0, click: "none".into(), hair: false, as_button: false } }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Rumble {
    /// 0 to 150 percent.
    pub strength: f32,
    pub low: bool,
    pub high: bool,
}

impl Default for Rumble { fn default() -> Self { Self { strength: 100.0, low: true, high: true } } }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Shift {
    /// The control held for the second layer ("" = no shift layer).
    pub button: String,
    pub bindings: BTreeMap<String, String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct DualSenseTriggers {
    /// off, light, firm, or click (a click at the soft-pull point).
    pub lt: String,
    pub rt: String,
}

impl Default for DualSenseTriggers { fn default() -> Self { Self { lt: "off".into(), rt: "off".into() } } }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Profile {
    pub version: u32,
    /// `default.<kind>`, `game.<game key>.<kind>` or `custom.<kind>.<n>`; also the file's name.
    pub id: String,
    pub name: String,
    pub kind: String,
    /// The game a game profile belongs to (Core's game id).
    pub game: Option<String>,
    pub game_name: Option<String>,
    /// Control → binding. A control missing here sends itself.
    pub bindings: BTreeMap<String, String>,
    /// Control → presses per second while held (5 to 30). Missing: no turbo.
    pub turbo: BTreeMap<String, f32>,
    pub shift: Shift,
    pub sticks: BTreeMap<String, StickTune>,
    pub triggers: BTreeMap<String, TriggerTune>,
    /// Left and right together on the D-pad: "" (both pass), neutral, last, left.
    pub socd: String,
    pub rumble: Rumble,
    pub dualsense: DualSenseTriggers,
}

impl Default for Profile {
    fn default() -> Self {
        Self { version: 1, id: String::new(), name: String::new(), kind: "generic".into(), game: None, game_name: None,
            bindings: BTreeMap::new(), turbo: BTreeMap::new(), shift: Shift::default(), sticks: BTreeMap::new(),
            triggers: BTreeMap::new(), socd: String::new(), rumble: Rumble::default(), dualsense: DualSenseTriggers::default() }
    }
}

impl Profile {
    /// The built-in default for a kind: every control sends itself.
    pub fn default_for(kind: &str) -> Self {
        let kind = if KINDS.contains(&kind) { kind } else { "generic" };
        let mut profile = Self { id: format!("default.{kind}"), name: "Default".into(), kind: kind.into(), ..Self::default() };
        match kind {
            // Leverless: left + right is neutral, as at most tournaments.
            "arcade" => profile.socd = "neutral".into(),
            // The GameCube pad's analog shoulders: a light shield, then the click as a full press.
            "gamecube" => for side in ["lt", "rt"] {
                profile.triggers.insert(side.into(), TriggerTune { soft_pull: 90.0, click_point: 96.0, click: format!("pad:{}", if side == "lt" { "lb" } else { "rb" }), ..TriggerTune::default() });
            },
            _ => {}
        }
        profile
    }

    pub fn stick(&self, name: &str) -> StickTune {
        let mut tune = self.sticks.get(name).cloned().unwrap_or_default();
        if tune.to.is_empty() { tune.to = name.into(); }
        tune
    }

    pub fn trigger(&self, name: &str) -> TriggerTune { self.triggers.get(name).cloned().unwrap_or_default() }

    /// The binding a control sends on the given layer. Core's own buttons always send themselves.
    pub fn binding(&self, control: &str, shifted: bool) -> String {
        if CORE_OWNED.contains(&control) { return format!("pad:{control}"); }
        if shifted {
            if let Some(binding) = self.shift.bindings.get(control) { return binding.clone(); }
        }
        self.bindings.get(control).cloned().unwrap_or_else(|| match control {
            "lt" | "rt" | "l3" | "r3" | "a" | "b" | "x" | "y" | "lb" | "rb" | "up" | "down" | "left" | "right" => format!("pad:{control}"),
            // Back buttons, the touchpad press and extra buttons send nothing until given something.
            _ => "none".into(),
        })
    }

    /// Clamps every number to its range and drops what no pad has, so a hand-edited file can't do harm.
    pub fn sanitize(&mut self) {
        self.version = 1;
        if !KINDS.contains(&self.kind.as_str()) { self.kind = "generic".into(); }
        self.name = self.name.chars().filter(|ch| !ch.is_control()).take(48).collect();
        if self.name.trim().is_empty() { self.name = "Profile".into(); }
        let known = |control: &str| BUTTONS.iter().any(|(name, _)| *name == control) || matches!(control, "lt" | "rt" | "ls" | "rs");
        self.bindings.retain(|control, binding| known(control) && !CORE_OWNED.contains(&control.as_str()) && valid_binding(binding));
        self.shift.bindings.retain(|control, binding| known(control) && !CORE_OWNED.contains(&control.as_str()) && valid_binding(binding));
        if !self.shift.button.is_empty() && (!known(&self.shift.button) || CORE_OWNED.contains(&self.shift.button.as_str())) { self.shift.button.clear(); }
        self.turbo.retain(|control, rate| known(control) && !CORE_OWNED.contains(&control.as_str()) && rate.is_finite());
        for rate in self.turbo.values_mut() { *rate = rate.clamp(5.0, 30.0); }
        self.sticks.retain(|name, _| matches!(name.as_str(), "ls" | "rs"));
        for tune in self.sticks.values_mut() {
            if !matches!(tune.curve.as_str(), "linear" | "precise" | "fast" | "custom") { tune.curve = "linear".into(); }
            tune.exponent = finite(tune.exponent, 1.0).clamp(0.3, 3.0);
            tune.inner = finite(tune.inner, 6.0).clamp(0.0, 40.0);
            tune.outer = finite(tune.outer, 98.0).clamp(tune.inner + 10.0, 100.0);
            tune.anti = finite(tune.anti, 0.0).clamp(0.0, 50.0);
            if !matches!(tune.mode.as_str(), "stick" | "mouse" | "dpad" | "none") { tune.mode = "stick".into(); }
            if !matches!(tune.to.as_str(), "ls" | "rs" | "") { tune.to.clear(); }
            tune.speed = finite(tune.speed, 40.0).clamp(1.0, 100.0);
        }
        self.triggers.retain(|name, _| matches!(name.as_str(), "lt" | "rt"));
        for tune in self.triggers.values_mut() {
            tune.deadzone = finite(tune.deadzone, 4.0).clamp(0.0, 40.0);
            tune.soft_pull = finite(tune.soft_pull, 100.0).clamp(tune.deadzone + 5.0, 100.0);
            tune.click_point = finite(tune.click_point, 100.0).clamp(tune.deadzone + 5.0, 100.0);
            if !valid_binding(&tune.click) { tune.click = "none".into(); }
        }
        if !matches!(self.socd.as_str(), "" | "neutral" | "last" | "left") { self.socd.clear(); }
        self.rumble.strength = finite(self.rumble.strength, 100.0).clamp(0.0, 150.0);
        for side in [&mut self.dualsense.lt, &mut self.dualsense.rt] {
            if !matches!(side.as_str(), "off" | "light" | "firm" | "click") { *side = "off".into(); }
        }
    }
}

fn finite(value: f32, fallback: f32) -> f32 { if value.is_finite() { value } else { fallback } }

pub fn valid_binding(binding: &str) -> bool {
    match binding.split_once(':') {
        None => binding == "none",
        Some(("pad", to)) => xbox_bit(to).is_some() || matches!(to, "lt" | "rt"),
        Some(("stick", to)) => matches!(to, "ls_up" | "ls_down" | "ls_left" | "ls_right" | "rs_up" | "rs_down" | "rs_left" | "rs_right"),
        Some(("key", vk)) => vk.parse::<u16>().is_ok_and(|vk| (1..=0xFE).contains(&vk)),
        Some(("mouse", to)) => matches!(to, "left" | "right" | "middle" | "x1" | "x2" | "wheel_up" | "wheel_down"),
        _ => false,
    }
}

/// A safe file name part from a game id.
pub fn game_key(game: &str) -> String {
    let key: String = game.chars().map(|ch| if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' { ch } else { '_' }).take(80).collect();
    if key.is_empty() { "game".into() } else { key }
}

pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 140 && id.chars().all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_'))
        && !id.contains("..") && !id.starts_with('.')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn core_buttons_are_never_remapped() {
        let mut profile = Profile::default_for("dualsense");
        profile.bindings.insert("home".into(), "pad:a".into());
        profile.bindings.insert("view".into(), "key:32".into());
        profile.bindings.insert("a".into(), "key:32".into());
        profile.sanitize();
        assert_eq!(profile.binding("home", false), "pad:home");
        assert_eq!(profile.binding("view", false), "pad:view");
        assert_eq!(profile.binding("a", false), "key:32");
        assert!(!profile.bindings.contains_key("home"));
    }

    #[test]
    fn kinds_from_ids_and_names() {
        assert_eq!(kind_of(0x054c, 0x0ce6, "DualSense Wireless Controller"), "dualsense");
        assert_eq!(kind_of(0x045e, 0x0b13, "Xbox Wireless Controller"), "xbox");
        assert_eq!(kind_of(0x2dc8, 0x0001, "8BitDo N64 Modkit"), "n64");
        assert_eq!(kind_of(0x2dc8, 0x0002, "8BitDo NGC Modkit"), "gamecube");
        assert_eq!(kind_of(0x2dc8, 0x0003, "8BitDo Arcade Controller"), "arcade");
        assert_eq!(kind_of(0x2dc8, 0x0004, "8BitDo Pro 3"), "pro3");
        assert_eq!(kind_of(0x1234, 0x5678, "Some pad"), "generic");
    }

    #[test]
    fn bindings_are_checked() {
        for good in ["none", "pad:a", "pad:lt", "stick:rs_left", "key:32", "mouse:wheel_up"] { assert!(valid_binding(good), "{good}"); }
        for bad in ["", "pad:home", "key:0", "key:999", "mouse:side", "macro:1"] { assert!(!valid_binding(bad), "{bad}"); }
        assert!(valid_id("game.steam_620.dualsense") && !valid_id("../x") && !valid_id(".hidden"));
    }
}
