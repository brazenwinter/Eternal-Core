//! Layouts (Core 3.0.0, board M3Layouts): every layout you've built in Steam, brought into Core Control, and profiles saved as
//! files you can carry to another PC.
//!
//! - From Steam: your own layouts only (there's no community browser, as you decided), read from this PC's Steam folders
//!   (`Steam Controller Configs\<account>\config\<game>` and Steam Cloud's `userdata\<account>\241100\remote\controller_config`).
//!   Each is checked against the controller in your hands; what it can't do is left out and listed. Layouts built around Steam's
//!   own in-game actions stay with Steam. A copy, never a move: Steam's file is only read. The account folder's number is never
//!   logged or shown.
//! - Files: a profile saved as `<name>.core-profile.json` in Documents\Core\Profiles or on a USB stick (`Core Profiles` at its
//!   top). A file holds buttons and settings, nothing about you or your accounts, and can't run anything: a pick that would open
//!   a program never comes across, and everything is checked like a hand-edited profile (Profile::sanitize).

use super::gyro::GyroTune;
use super::model::{valid_binding, Profile, KINDS};
use super::press::Presses;
use super::trackpad::{PadTune, RadialPick};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

// ——— Valve's KeyValues text ———

#[derive(Clone, Debug, PartialEq)]
pub enum Node { Text(String), Block(Vec<(String, Node)>) }

impl Node {
    pub fn get(&self, key: &str) -> Option<&Node> {
        match self { Node::Block(items) => items.iter().find(|(name, _)| name.eq_ignore_ascii_case(key)).map(|(_, node)| node), _ => None }
    }
    pub fn all<'a>(&'a self, key: &'a str) -> impl Iterator<Item = &'a Node> + 'a {
        let items: &[(String, Node)] = match self { Node::Block(items) => items, _ => &[] };
        items.iter().filter(move |(name, _)| name.eq_ignore_ascii_case(key)).map(|(_, node)| node)
    }
    pub fn text(&self) -> Option<&str> { match self { Node::Text(text) => Some(text), _ => None } }
    pub fn str(&self, key: &str) -> Option<&str> { self.get(key).and_then(Node::text) }
    pub fn entries(&self) -> &[(String, Node)] { match self { Node::Block(items) => items, _ => &[] } }
}

/// Parses KeyValues text (quoted or bare words, braces, // comments). Returns the top block.
pub fn parse(text: &str) -> Option<Node> {
    let mut tokens = Vec::new();
    let mut chars = text.chars().peekable();
    while let Some(&ch) = chars.peek() {
        if ch.is_whitespace() { chars.next(); continue; }
        if ch == '/' { chars.next(); if chars.peek() == Some(&'/') { for c in chars.by_ref() { if c == '\n' { break; } } } continue; }
        if ch == '{' || ch == '}' { tokens.push(ch.to_string()); chars.next(); continue; }
        let mut word = String::new();
        if ch == '"' {
            chars.next();
            while let Some(c) = chars.next() {
                if c == '\\' { if let Some(next) = chars.next() { word.push(match next { 'n' => '\n', 't' => '\t', other => other }); } continue; }
                if c == '"' { break; }
                word.push(c);
            }
            tokens.push(format!("\u{1}{word}"));
        } else {
            while let Some(&c) = chars.peek() { if c.is_whitespace() || c == '{' || c == '}' || c == '"' { break; } word.push(c); chars.next(); }
            tokens.push(format!("\u{1}{word}"));
        }
        if tokens.len() > 400_000 { return None; }
    }
    let mut at = 0;
    fn block(tokens: &[String], at: &mut usize, depth: usize) -> Option<Vec<(String, Node)>> {
        if depth > 64 { return None; }
        let mut items = Vec::new();
        while *at < tokens.len() {
            let token = &tokens[*at];
            if token == "}" { *at += 1; return Some(items); }
            let key = token.strip_prefix('\u{1}')?.to_owned();
            *at += 1;
            let value = tokens.get(*at)?;
            *at += 1;
            if value == "{" { items.push((key, Node::Block(block(tokens, at, depth + 1)?))); }
            else { items.push((key, Node::Text(value.strip_prefix('\u{1}')?.to_owned()))); }
        }
        Some(items)
    }
    Some(Node::Block(block(&tokens, &mut at, 0)?))
}

// ——— Steam's bindings in Core's words ———

/// A Steam key name as a Windows virtual key.
pub fn key_vk(name: &str) -> Option<u16> {
    let name = name.to_ascii_uppercase();
    if name.len() == 1 {
        let ch = name.as_bytes()[0];
        if ch.is_ascii_uppercase() || ch.is_ascii_digit() { return Some(u16::from(ch)); }
    }
    if let Some(n) = name.strip_prefix('F').and_then(|n| n.parse::<u16>().ok()).filter(|n| (1..=24).contains(n)) { return Some(0x6F + n); }
    if let Some(n) = name.strip_prefix("KEYPAD_").and_then(|n| n.parse::<u16>().ok()).filter(|n| *n <= 9) { return Some(0x60 + n); }
    Some(match name.as_str() {
        "SPACE" => 0x20, "RETURN" | "ENTER" => 0x0D, "ESCAPE" => 0x1B, "TAB" => 0x09, "BACKSPACE" => 0x08, "CAPSLOCK" => 0x14,
        "LEFT_SHIFT" | "SHIFT" => 0xA0, "RIGHT_SHIFT" => 0xA1, "LEFT_CONTROL" | "CONTROL" => 0xA2, "RIGHT_CONTROL" => 0xA3,
        "LEFT_ALT" | "ALT" => 0xA4, "RIGHT_ALT" => 0xA5,
        "UP_ARROW" => 0x26, "DOWN_ARROW" => 0x28, "LEFT_ARROW" => 0x25, "RIGHT_ARROW" => 0x27,
        "INSERT" => 0x2D, "DELETE" => 0x2E, "HOME" => 0x24, "END" => 0x23, "PAGE_UP" | "PAGEUP" => 0x21, "PAGE_DOWN" | "PAGEDOWN" => 0x22,
        "PERIOD" => 0xBE, "COMMA" => 0xBC, "DASH" | "MINUS" => 0xBD, "EQUALS" => 0xBB, "SEMICOLON" => 0xBA, "SINGLE_QUOTE" => 0xDE,
        "FORWARD_SLASH" => 0xBF, "BACKSLASH" => 0xDC, "LEFT_BRACKET" => 0xDB, "RIGHT_BRACKET" => 0xDD, "BACK_TICK" => 0xC0,
        "KEYPAD_PLUS" => 0x6B, "KEYPAD_DASH" => 0x6D, "KEYPAD_ENTER" => 0x0D, "KEYPAD_PERIOD" => 0x6E, "KEYPAD_FORWARD_SLASH" => 0x6F, "KEYPAD_ASTERISK" => 0x6A,
        _ => return None,
    })
}

/// What one Steam binding becomes: Core's binding, or why it stays behind.
#[derive(Clone, Debug, PartialEq)]
pub enum Became { Binding(String), SteamAction, Program, Unknown }

/// One Steam binding line ("xinput_button A", "key_press SPACE, Jump", "mouse_button LEFT") in Core's words.
pub fn binding_of(line: &str) -> Became {
    let main = line.split(',').next().unwrap_or("").trim();
    let mut words = main.split_whitespace();
    let kind = words.next().unwrap_or("").to_ascii_lowercase();
    let what = words.next().unwrap_or("").to_ascii_uppercase();
    let core = match kind.as_str() {
        "xinput_button" => match what.as_str() {
            "A" | "B" | "X" | "Y" => Some(format!("pad:{}", what.to_ascii_lowercase())),
            "SHOULDER_LEFT" => Some("pad:lb".into()), "SHOULDER_RIGHT" => Some("pad:rb".into()),
            "TRIGGER_LEFT" => Some("pad:lt".into()), "TRIGGER_RIGHT" => Some("pad:rt".into()),
            "JOYSTICK_LEFT" => Some("pad:l3".into()), "JOYSTICK_RIGHT" => Some("pad:r3".into()),
            "DPAD_UP" => Some("pad:up".into()), "DPAD_DOWN" => Some("pad:down".into()), "DPAD_LEFT" => Some("pad:left".into()), "DPAD_RIGHT" => Some("pad:right".into()),
            "START" => Some("pad:menu".into()), "SELECT" | "BACK" => Some("pad:view".into()),
            _ => None,
        },
        "key_press" => key_vk(&what).map(|vk| format!("key:{vk}")),
        "mouse_button" => match what.as_str() {
            "LEFT" => Some("mouse:left".into()), "RIGHT" => Some("mouse:right".into()), "MIDDLE" => Some("mouse:middle".into()),
            "BACK" | "X1" => Some("mouse:x1".into()), "FORWARD" | "X2" => Some("mouse:x2".into()), _ => None,
        },
        "mouse_wheel" => match what.as_str() { "SCROLL_UP" => Some("mouse:wheel_up".into()), "SCROLL_DOWN" => Some("mouse:wheel_down".into()), _ => None },
        "game_action" => return Became::SteamAction,
        // Steam can start a program or open a page from a binding: never brought across.
        _ if line.to_ascii_lowercase().contains("exec") || line.to_ascii_lowercase().contains("launch") || line.to_ascii_lowercase().contains("url") => return Became::Program,
        _ => None,
    };
    match core { Some(binding) if valid_binding(&binding) => Became::Binding(binding), _ => Became::Unknown }
}

/// The controls each kind of controller has beyond the Xbox set (for "Not on this controller").
fn has_control(kind: &str, control: &str) -> bool {
    match control {
        "l4" | "r4" => matches!(kind, "steam2026" | "steam" | "pro3"),
        "l5" | "r5" => matches!(kind, "steam2026" | "pro3"),
        "trackpad_l" | "trackpad_r" => kind == "steam2026",
        "touchpad" => kind == "dualsense",
        "gyro" => matches!(kind, "dualsense" | "steam2026" | "steam" | "pro3"),
        _ => true,
    }
}

/// A Steam layout checked against a controller: what came across, and what was left out (in plain words, for the amber list).
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Conversion {
    pub total: usize,
    pub came: usize,
    /// (what, how it comes across) for the summary's rows: "Right trackpad", "Trackball mouse".
    pub rows: Vec<(String, String)>,
    pub left_out: Vec<(String, String)>,
    /// Built around Steam's own in-game actions: it stays with Steam.
    pub steam_actions: bool,
    #[serde(skip)]
    pub profile: Profile,
}

fn activator_bindings(input: &Node) -> Vec<(String, Vec<String>)> {
    let Some(activators) = input.get("activators") else { return Vec::new() };
    activators.entries().iter().map(|(name, node)| {
        let lines = node.get("bindings").map(|b| b.all("binding").filter_map(Node::text).map(str::to_owned).collect()).unwrap_or_default();
        (name.to_ascii_lowercase(), lines)
    }).collect()
}

const SOURCES: [(&str, &str); 10] = [
    ("button_diamond", "Face buttons"), ("switch", "Shoulders and back buttons"), ("dpad", "D-pad"), ("left_trigger", "Left trigger"),
    ("right_trigger", "Right trigger"), ("joystick", "Left stick"), ("right_joystick", "Right stick"), ("left_trackpad", "Left trackpad"),
    ("right_trackpad", "Right trackpad"), ("gyro", "Gyro"),
];

/// Converts a parsed Steam layout for a kind of controller.
pub fn convert(root: &Node, kind: &str) -> Conversion {
    let mappings = root.get("controller_mappings").unwrap_or(root);
    let mut out = Conversion { profile: Profile::default_for(kind), ..Conversion::default() };
    // Core 3.4.0 (N0027): Steam writes an "actions" block for ordinary layouts too, each set marked "legacy_set" "1"; only a set
    // without that mark is built on Steam's own in-game actions.
    out.steam_actions = mappings.get("actions").is_some_and(|actions| actions.entries().iter().any(|(_, set)| set.str("legacy_set") != Some("1")));
    let groups: Vec<&Node> = mappings.all("group").collect();
    let group = |id: &str| groups.iter().copied().find(|group| group.str("id") == Some(id));
    let Some(preset) = mappings.all("preset").next() else { return out };
    let Some(sources) = preset.get("group_source_bindings") else { return out };
    for (id, bound) in sources.entries() {
        let Some(bound) = bound.text() else { continue };
        let mut words = bound.split_whitespace();
        let (source, state) = (words.next().unwrap_or(""), words.next().unwrap_or(""));
        if state != "active" || words.next().is_some() { continue; } // mode shifts and inactive groups stay in Steam
        let Some(group) = group(id) else { continue };
        let mode = group.str("mode").unwrap_or("");
        let label = SOURCES.iter().find(|(name, _)| *name == source).map_or(source, |(_, label)| *label).to_owned();
        let inputs = group.get("inputs");
        let each = |input: &str, control: &str, name: &str, out: &mut Conversion| {
            let Some(node) = inputs.and_then(|inputs| inputs.get(input)) else { return };
            for (activator, lines) in activator_bindings(node) {
                for line in lines {
                    out.total += 1;
                    let became = binding_of(&line);
                    if !has_control(kind, control) { out.left_out.push((name.to_owned(), "Not on this controller".into())); continue; }
                    // Core 3.4.0 (N1155): a trigger is read as a pull, so only its plain press comes across.
                    if matches!(control, "lt" | "rt") && activator != "full_press" && matches!(became, Became::Binding(_)) {
                        out.left_out.push((name.to_owned(), "A kind of press Core doesn't have on a trigger".into()));
                        continue;
                    }
                    match became {
                        Became::Binding(binding) => {
                            let presses = out.profile.presses.entry(control.to_owned()).or_insert_with(Presses::default);
                            let slot = match activator.as_str() {
                                "full_press" => None,
                                "long_press" => Some(&mut presses.long),
                                "double_press" => Some(&mut presses.double),
                                "start_press" => Some(&mut presses.down),
                                "release_press" => Some(&mut presses.up),
                                _ => { out.left_out.push((name.to_owned(), "A kind of press Core doesn't have".into())); continue; }
                            };
                            match slot { Some(slot) => *slot = binding, None => { out.profile.bindings.insert(control.to_owned(), binding); } }
                            out.came += 1;
                        }
                        Became::SteamAction => { out.steam_actions = true; out.left_out.push((name.to_owned(), "Steam's own in-game action".into())); }
                        Became::Program => out.left_out.push((name.to_owned(), "Would open a program".into())),
                        Became::Unknown => out.left_out.push((name.to_owned(), "Not something Core can press".into())),
                    }
                }
            }
        };
        match source {
            "button_diamond" => for (input, control, name) in [("button_a", "a", "A"), ("button_b", "b", "B"), ("button_x", "x", "X"), ("button_y", "y", "Y")] { each(input, control, name, &mut out); },
            "switch" => for (input, control, name) in [("left_bumper", "lb", "Left bumper"), ("right_bumper", "rb", "Right bumper"),
                ("button_back_left", "l4", "L4"), ("button_back_right", "r4", "R4"), ("button_back_left_upper", "l5", "L5"), ("button_back_right_upper", "r5", "R5")] { each(input, control, name, &mut out); },
            "dpad" => for (input, control, name) in [("dpad_north", "up", "D-pad up"), ("dpad_south", "down", "D-pad down"), ("dpad_west", "left", "D-pad left"), ("dpad_east", "right", "D-pad right")] { each(input, control, name, &mut out); },
            "left_trigger" | "right_trigger" => {
                let side = if source == "left_trigger" { "lt" } else { "rt" };
                each("edge", side, &label, &mut out);
                if let Some(node) = inputs.and_then(|inputs| inputs.get("click")) {
                    for (_, lines) in activator_bindings(node) {
                        for line in lines {
                            out.total += 1;
                            if let Became::Binding(binding) = binding_of(&line) {
                                let mut tune = out.profile.trigger(side);
                                tune.click = binding;
                                tune.click_point = 96.0;
                                out.profile.triggers.insert(side.into(), tune);
                                out.came += 1;
                            } else { out.left_out.push((format!("{label} click"), "Not something Core can press".into())); }
                        }
                    }
                }
            }
            "joystick" | "right_joystick" => {
                let stick = if source == "joystick" { "ls" } else { "rs" };
                let mut tune = out.profile.stick(stick);
                let how = match mode {
                    "joystick_move" | "joystick_camera" | "" => { tune.mode = "stick".into(); "Stick" }
                    "joystick_mouse" | "mouse_joystick" | "absolute_mouse" => { tune.mode = "mouse".into(); "Mouse" }
                    "dpad" => { tune.mode = "dpad".into(); "D-pad" }
                    "flick_stick" if stick == "rs" => { out.profile.gyro.mode = "flick".into(); "Flick stick" }
                    _ => { out.left_out.push((label.clone(), "A way of working Core doesn't have".into())); "" }
                };
                if !how.is_empty() { out.rows.push((label.clone(), how.into())); out.profile.sticks.insert(stick.into(), tune); }
                each("click", if stick == "ls" { "l3" } else { "r3" }, &format!("{label} press"), &mut out);
            }
            "left_trackpad" | "right_trackpad" => {
                // Core 3.4.0 (N1156): on a DualSense each side is kept as its half (trackpad_l/_r); after the loop one side alone
                // becomes the whole touchpad, and both sides split it.
                let pad = if source == "left_trackpad" { "trackpad_l" } else { "trackpad_r" };
                let has = if kind == "dualsense" { has_control(kind, "touchpad") } else { has_control(kind, pad) };
                if !has { out.total += 1; out.left_out.push((label.clone(), "Not on this controller".into())); continue; }
                let mut tune = PadTune::default();
                let how: String = match mode {
                    "absolute_mouse" | "mouse_region" => { tune.mode = "trackball".into(); "Trackball mouse".into() }
                    "joystick_move" | "joystick_camera" | "mouse_joystick" => { tune.mode = "joystick".into(); tune.stick_to = if source == "left_trackpad" { "ls" } else { "rs" }.into(); "Joystick".into() }
                    "scrollwheel" => { tune.mode = "scroll".into(); "Scroll wheel".into() }
                    "dpad" => { tune.mode = "dpad".into(); "D-pad".into() }
                    "flick_stick" => { tune.mode = "flick".into(); "Flick stick".into() }
                    "radial_menu" | "touch_menu" => {
                        tune.mode = "radial".into();
                        let mut n = 0;
                        while let Some(node) = inputs.and_then(|inputs| inputs.get(&format!("touch_menu_button_{n}"))) {
                            n += 1;
                            for (_, lines) in activator_bindings(node) {
                                for line in lines {
                                    out.total += 1;
                                    let name = line.split(',').nth(1).map(str::trim).filter(|name| !name.is_empty()).unwrap_or("Pick").to_owned();
                                    match binding_of(&line) {
                                        Became::Binding(binding) if tune.picks.len() < super::trackpad::MAX_PICKS => { tune.picks.push(RadialPick { name, icon: "dot".into(), binding }); out.came += 1; }
                                        Became::Binding(_) => out.left_out.push((format!("{label}: {name}"), "More than eight picks".into())),
                                        _ => out.left_out.push((format!("{label}: {name}"), "Not something Core can press".into())),
                                    }
                                }
                            }
                        }
                        format!("Radial menu, {} picks", tune.picks.len())
                    }
                    _ => { out.total += 1; out.left_out.push((label.clone(), "A way of working Core doesn't have".into())); continue; }
                };
                out.rows.push((label.clone(), how));
                out.profile.pads.insert(pad.into(), tune);
                let press = if pad == "trackpad_r" && kind != "dualsense" { "rpad" } else { "touchpad" }; // the right pad's click (SDL MISC2, model.rs)
                let before = out.profile.bindings.get(press).cloned();
                each("click", press, &format!("{label} press"), &mut out);
                // The DualSense has one click for both sides: a second, different one is left out.
                if let Some(before) = before {
                    if out.profile.bindings.get(press) != Some(&before) {
                        out.profile.bindings.insert(press.into(), before);
                        out.came = out.came.saturating_sub(1);
                        out.left_out.push((format!("{label} press"), "The touchpad has one click".into()));
                    }
                }
            }
            "gyro" => {
                if !has_control(kind, "gyro") { out.total += 1; out.left_out.push(("Gyro".into(), "Not on this controller".into())); continue; }
                let mut tune = GyroTune { mode: match mode { "joystick_camera" | "joystick_move" => "stick", _ => "mouse" }.into(), ..GyroTune::default() };
                if out.profile.gyro.mode == "flick" && tune.mode == "mouse" { tune.mode = "flick".into(); }
                let settings = group.get("settings");
                // Core 3.4.0 (N1153): a condition this controller can meet: gripping (Steam Controller 2026), a touch on the
                // DualSense's touchpad (marked below), else L2 half pulled.
                tune.when = if settings.and_then(|s| s.str("gyro_button")).is_some() {
                    if kind == "steam2026" { "grip" } else if has_control(kind, "touchpad") { "touch" } else { "lt_half" }
                } else { "always" }.into();
                let when = match tune.when.as_str() { "grip" => ", while gripping", "touch" => ", while touched", "lt_half" => ", while L2 is half pulled", _ => "" };
                out.rows.push(("Gyro".into(), format!("{}{when}", if tune.mode == "stick" { "Stick" } else { "Mouse" })));
                out.profile.gyro = tune;
            }
            _ => { out.total += 1; out.left_out.push((label.clone(), "Not on this controller".into())); }
        }
    }
    if kind == "dualsense" {
        let (left, right) = (out.profile.pads.remove("trackpad_l"), out.profile.pads.remove("trackpad_r"));
        match (left, right) {
            (Some(left), Some(right)) => {
                out.profile.pads.insert("touchpad".into(), PadTune { split: true, ..PadTune::default() });
                out.profile.pads.insert("trackpad_l".into(), left);
                out.profile.pads.insert("trackpad_r".into(), right);
            }
            (Some(one), None) | (None, Some(one)) => { out.profile.pads.insert("touchpad".into(), one); }
            (None, None) => {}
        }
        // A gyro that runs while touched: the touchpad (or both halves) counts as the touch.
        if out.profile.gyro.when == "touch" {
            let split = out.profile.pads.get("touchpad").is_some_and(|tune| tune.split);
            let names: &[&str] = if split { &["trackpad_l", "trackpad_r"] } else { &["touchpad"] };
            for name in names { out.profile.pads.entry((*name).into()).or_default().gyro_touch = true; }
        }
    }
    // Rows for back buttons that came across ("L4: Two-hand").
    for control in ["l4", "r4", "l5", "r5"] {
        if let Some(binding) = out.profile.bindings.get(control) { out.rows.push((control.to_ascii_uppercase(), binding.clone())); }
    }
    out.profile.presses.retain(|_, presses| presses.any());
    out.profile.sanitize();
    out
}

// ——— Where Steam keeps your layouts ———

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SteamLayout {
    /// A token for this file (its place in the list Core read), never the path with the account number.
    pub id: String,
    /// The game's Steam app id, when the folder is one.
    pub appid: Option<u32>,
    pub folder: String,
    pub title: String,
    /// Seconds since 1970 when the file last changed.
    pub changed: Option<u64>,
    pub status: String,
    pub came: usize,
    pub total: usize,
    pub rows: Vec<(String, String)>,
    pub left_out: Vec<(String, String)>,
}

fn layout_files() -> Vec<PathBuf> {
    let Some(steam) = crate::library::steam::steam_root() else { return Vec::new() };
    let mut out = Vec::new();
    let mut walk = |base: PathBuf, inner: &[&str]| {
        let Ok(accounts) = std::fs::read_dir(&base) else { return };
        for account in accounts.flatten() {
            let mut games = account.path();
            for part in inner { games.push(part); }
            let Ok(games) = std::fs::read_dir(&games) else { continue };
            for game in games.flatten() {
                let Ok(files) = std::fs::read_dir(game.path()) else { continue };
                for file in files.flatten() {
                    let path = file.path();
                    if path.extension().and_then(|ext| ext.to_str()).is_some_and(|ext| ext.eq_ignore_ascii_case("vdf")) && out.len() < 500 { out.push(path); }
                }
            }
        }
    };
    walk(steam.join("steamapps").join("common").join("Steam Controller Configs"), &["config"]);
    walk(steam.join("userdata"), &["241100", "remote", "controller_config"]);
    out
}

/// Every layout of yours on this PC, checked against a kind of controller.
#[tauri::command]
pub async fn control_steam_layouts(kind: String) -> Vec<SteamLayout> {
    tauri::async_runtime::spawn_blocking(move || {
        let kind = if KINDS.contains(&kind.as_str()) { kind } else { "generic".into() };
        let files = layout_files();
        let mut out = Vec::new();
        for (n, path) in files.iter().enumerate() {
            let Ok(text) = std::fs::read_to_string(path) else { continue };
            if text.len() > 4_000_000 { continue; }
            let Some(root) = parse(&text) else { continue };
            let mappings = root.get("controller_mappings").unwrap_or(&root);
            let folder = path.parent().and_then(|dir| dir.file_name()).and_then(|name| name.to_str()).unwrap_or_default().to_owned();
            let converted = convert(&root, &kind);
            let status = if converted.steam_actions { "steam".to_owned() } else if converted.left_out.is_empty() { "fits".into() } else { format!("{} left out", converted.left_out.len()) };
            out.push(SteamLayout {
                id: format!("{n}:{}", path.file_name().and_then(|name| name.to_str()).unwrap_or_default()),
                appid: folder.parse().ok(), folder,
                title: mappings.str("title").unwrap_or_default().trim_start_matches('#').chars().take(80).collect(),
                changed: std::fs::metadata(path).and_then(|meta| meta.modified()).ok()
                    .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok()).map(|age| age.as_secs()),
                status, came: converted.came, total: converted.total, rows: converted.rows, left_out: converted.left_out,
            });
        }
        crate::log::info(&format!("[core:control] Steam layouts: {} found for {kind}", out.len()));
        out
    }).await.unwrap_or_default()
}

/// Brings one of your Steam layouts in: as this game's profile (`game` given) or as a new profile of your own. Steam's file is only
/// read.
#[tauri::command]
pub async fn control_steam_layout_use(id: String, kind: String, game: Option<String>, game_name: Option<String>) -> Result<Profile, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !KINDS.contains(&kind.as_str()) { return Err("Unknown kind of controller".into()); }
        let files = layout_files();
        let (index, name) = id.split_once(':').ok_or("That layout isn't there any more")?;
        let path = files.get(index.parse::<usize>().map_err(|_| "That layout isn't there any more")?).filter(|path| path.file_name().and_then(|f| f.to_str()) == Some(name))
            .ok_or("That layout isn't there any more")?;
        let text = std::fs::read_to_string(path).map_err(|_| "Core couldn't read that layout")?;
        let root = parse(&text).ok_or("That layout couldn't be read")?;
        let converted = convert(&root, &kind);
        if converted.steam_actions { return Err("This layout uses Steam's own in-game actions, so it stays with Steam".into()); }
        let mut profile = converted.profile;
        let saved = match game.filter(|game| !game.is_empty()) {
            Some(game) => {
                profile.id = super::store::game_profile_id(&game, &kind);
                profile.name = game_name.clone().unwrap_or_else(|| "Steam layout".into()).chars().take(48).collect();
                profile.game = Some(game.clone());
                profile.game_name = game_name;
                let saved = super::store::save(profile)?;
                super::store::choose(&game, &kind, Some(&saved.id))?;
                saved
            }
            None => {
                let title = root.get("controller_mappings").unwrap_or(&root).str("title").unwrap_or("Steam layout").trim_start_matches('#').to_owned();
                super::store::create(&kind, &title.chars().take(40).collect::<String>(), Some(&profile))?
            }
        };
        crate::log::info(&format!("[core:control] Steam layout {name} brought in as {} ({} of {} came across)", saved.id, converted.came, converted.total));
        Ok(saved)
    }).await.map_err(|error| error.to_string())?
}

// ——— Profiles as files ———

#[derive(Serialize, Deserialize)]
struct ProfileFile { core: String, version: u32, profile: Profile }

pub const SUFFIX: &str = ".core-profile.json";

/// Places a profile can be saved to or brought in from.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Place { pub id: String, pub label: String, pub sub: String, pub usb: bool }

/// Core 3.2.0, his rule "Nothing should ever be saved to OneDrive": profiles saved on this PC go to Core's own folder
/// (%LOCALAPPDATA%\Core\Profiles), never Documents. The old Documents\Core\Profiles (either Documents) is still read
/// as "old:N" places, and copied over once (core_folders::start).
fn this_pc() -> Option<PathBuf> { crate::eternal::core_folders::profiles() }

/// The old places, under either Documents folder, that still hold profiles.
fn old_places() -> Vec<PathBuf> { crate::eternal::core_folders::old_places(crate::eternal::core_folders::OLD_PROFILES) }

/// Removable drives: (root like "D:\", free bytes).
#[cfg(windows)]
fn usb_drives() -> Vec<(PathBuf, u64)> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives};
    let mask = unsafe { GetLogicalDrives() };
    (0..26u32).filter(|n| mask & (1 << n) != 0).filter_map(|n| {
        let root = PathBuf::from(format!("{}:\\", (b'A' + n as u8) as char));
        let wide: Vec<u16> = root.as_os_str().encode_wide().chain(Some(0)).collect();
        if unsafe { GetDriveTypeW(wide.as_ptr()) } != 2 { return None; } // DRIVE_REMOVABLE
        let mut free = 0u64;
        let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut free, std::ptr::null_mut(), std::ptr::null_mut()) } != 0;
        ok.then_some((root, free))
    }).collect()
}
#[cfg(not(windows))]
fn usb_drives() -> Vec<(PathBuf, u64)> { Vec::new() }

fn place_dir(id: &str) -> Option<PathBuf> {
    if id == "documents" { return this_pc(); }
    if let Some(n) = id.strip_prefix("old:").and_then(|n| n.parse::<usize>().ok()) { return old_places().into_iter().nth(n); }
    let letter = id.strip_prefix("usb:")?.chars().next().filter(char::is_ascii_uppercase)?;
    usb_drives().into_iter().find(|(root, _)| root.to_string_lossy().starts_with(letter)).map(|(root, _)| root.join("Core Profiles"))
}

#[tauri::command]
pub async fn control_profile_places() -> Vec<Place> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut places = vec![Place { id: "documents".into(), label: "This PC".into(), sub: "Core › Profiles".into(), usb: false }];
        for (root, free) in usb_drives() {
            let letter = root.to_string_lossy().chars().next().unwrap_or('?');
            places.push(Place { id: format!("usb:{letter}"), label: "USB stick".into(), sub: format!("{letter}: · {} GB free", free / 1_000_000_000), usb: true });
        }
        places
    }).await.unwrap_or_default()
}

/// A safe file name from a profile's name and its controller.
pub fn file_name(profile: &Profile) -> String {
    let label = super::model::kind_label(&profile.kind);
    let base = profile.game_name.clone().filter(|name| !name.is_empty()).unwrap_or_else(|| profile.name.clone());
    let clean: String = format!("{base}, {label}").chars().map(|ch| if ch.is_alphanumeric() || " ,-_()".contains(ch) { ch } else { '_' }).take(90).collect();
    format!("{}{SUFFIX}", clean.trim())
}

/// Saves a profile as a file in a place (Documents or a USB stick); answers the file's name.
#[tauri::command]
pub async fn control_profile_export(id: String, place: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let profile = super::store::get(&id).ok_or("That profile isn't saved yet")?;
        // 3.2.0: the old Documents places are read only (Documents may be in OneDrive); new files go to This PC or a stick.
        if place.starts_with("old:") { return Err("Save it to This PC or a USB stick".into()); }
        let dir = place_dir(&place).ok_or("That place isn't there any more")?;
        std::fs::create_dir_all(&dir).map_err(|_| "Core couldn't make the Profiles folder there")?;
        let name = file_name(&profile);
        let text = serde_json::to_string_pretty(&ProfileFile { core: "control-profile".into(), version: 1, profile }).map_err(|error| error.to_string())?;
        let path = dir.join(&name);
        let temporary = dir.join(format!("{name}.tmp"));
        std::fs::write(&temporary, text).map_err(|_| "Core couldn't write there")?;
        std::fs::rename(&temporary, &path).map_err(|_| "Core couldn't write there")?;
        crate::log::info(&format!("[core:control] profile saved as a file: {name} ({place})"));
        Ok(name)
    }).await.map_err(|error| error.to_string())?
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProfileFileEntry {
    pub place: String,
    pub file: String,
    /// A Core profile it can use, or why not.
    pub usable: bool,
    pub name: String,
    pub made_for: String,
    pub note: String,
}

/// Reads a file as a Core profile, or says why it isn't one.
pub fn read_profile_file(text: &str) -> Result<Profile, &'static str> {
    let file: ProfileFile = serde_json::from_str(text).map_err(|_| "Not a Core profile, so it can't be used")?;
    if file.core != "control-profile" || file.version != 1 { return Err("Not a Core profile, so it can't be used"); }
    let mut profile = file.profile;
    profile.sanitize();
    Ok(profile)
}

/// Controls a profile sets that a kind of controller doesn't have.
fn missing_on(profile: &Profile, kind: &str) -> usize {
    profile.bindings.keys().chain(profile.presses.keys()).filter(|control| !has_control(kind, control)).count()
        + profile.pads.keys().filter(|pad| !has_control(kind, pad)).count()
        + usize::from(profile.gyro.on() && !has_control(kind, "gyro"))
}

/// The files in every place, read and checked against a kind of controller.
#[tauri::command]
pub async fn control_profile_files(kind: String) -> Vec<ProfileFileEntry> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut places = vec!["documents".to_owned()];
        places.extend((0..old_places().len()).map(|n| format!("old:{n}"))); // 3.2.0: the old Documents place, still read
        places.extend(usb_drives().into_iter().map(|(root, _)| format!("usb:{}", root.to_string_lossy().chars().next().unwrap_or('?'))));
        let mut out = Vec::new();
        let mut here = std::collections::HashSet::new(); // 3.2.0: a file copied over from the old place shows once
        for place in places {
            let Some(dir) = place_dir(&place) else { continue };
            let Ok(entries) = std::fs::read_dir(&dir) else { continue };
            for entry in entries.flatten().take(200) {
                let path = entry.path();
                let file = path.file_name().and_then(|name| name.to_str()).unwrap_or_default().to_owned();
                if !file.to_ascii_lowercase().ends_with(".json") { continue; }
                let key = file.to_lowercase();
                if place == "documents" { here.insert(key); } else if place.starts_with("old:") && !here.insert(key) { continue; }
                let read = std::fs::metadata(&path).ok().filter(|meta| meta.len() < 1_000_000).and_then(|_| std::fs::read_to_string(&path).ok());
                match read.as_deref().map(read_profile_file) {
                    Some(Ok(profile)) => {
                        let missing = missing_on(&profile, &kind);
                        let made_for = super::model::kind_label(&profile.kind).to_owned();
                        let note = if missing == 0 { format!("Made for a {made_for}") } else { format!("Made for a {made_for}. {missing} {} isn't on yours", if missing == 1 { "button" } else { "buttons" }) };
                        out.push(ProfileFileEntry { place: place.clone(), file, usable: true, name: profile.game_name.clone().filter(|n| !n.is_empty()).unwrap_or(profile.name.clone()), made_for, note });
                    }
                    _ => out.push(ProfileFileEntry { place: place.clone(), file: file.clone(), usable: false, name: file, made_for: String::new(), note: "Not a Core profile, so it can't be used".into() }),
                }
            }
        }
        out
    }).await.unwrap_or_default()
}

/// Brings a profile file in as a new profile of your own for this controller.
#[tauri::command]
pub async fn control_profile_import(place: String, file: String, kind: String) -> Result<Profile, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !KINDS.contains(&kind.as_str()) { return Err("Unknown kind of controller".into()); }
        if file.contains(['/', '\\']) || file.contains("..") { return Err("That file isn't there any more".into()); }
        let dir = place_dir(&place).ok_or("That place isn't there any more")?;
        let path: &Path = &dir.join(&file);
        let text = std::fs::read_to_string(path).map_err(|_| "That file isn't there any more")?;
        let mut profile = read_profile_file(&text).map_err(str::to_owned)?;
        profile.kind = kind.clone();
        profile.game = None;
        let name = profile.game_name.take().filter(|n| !n.is_empty()).unwrap_or(profile.name.clone());
        let saved = super::store::create(&kind, &name, Some(&profile))?;
        crate::log::info(&format!("[core:control] profile file {file} brought in as {}", saved.id));
        Ok(saved)
    }).await.map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    const ELDEN: &str = r#"
"controller_mappings"
{
	"version"		"3"
	"title"		"Elden Ring"
	"controller_type"		"controller_triton"
	// a comment
	"group"
	{
		"id"		"0"
		"mode"		"four_buttons"
		"inputs"
		{
			"button_a" { "activators" { "Full_Press" { "bindings" { "binding"		"xinput_button A" } } } }
			"button_b" { "activators" { "Full_Press" { "bindings" { "binding"		"key_press SPACE, Dodge" } } "Long_Press" { "bindings" { "binding" "key_press G, Grenade" } } } }
			"button_x" { "activators" { "Full_Press" { "bindings" { "binding"		"controller_action SCREENSHOT" } } } }
		}
	}
	"group"
	{
		"id"		"1"
		"mode"		"absolute_mouse"
		"inputs" { "click" { "activators" { "Full_Press" { "bindings" { "binding" "mouse_button LEFT" } } } } }
	}
	"group"
	{
		"id"		"2"
		"mode"		"radial_menu"
		"inputs"
		{
			"touch_menu_button_0" { "activators" { "Full_Press" { "bindings" { "binding" "key_press 1, Sword" } } } }
			"touch_menu_button_1" { "activators" { "Full_Press" { "bindings" { "binding" "key_press 2, Bow" } } } }
		}
	}
	"group" { "id" "3" "mode" "absolute_mouse" "settings" { "gyro_button" "16" } }
	"group" { "id" "4" "mode" "four_buttons" "inputs" { "button_back_left" { "activators" { "Full_Press" { "bindings" { "binding" "game_action ingame Jump" } } } } } }
	"preset"
	{
		"id"		"0"
		"name"		"Default"
		"group_source_bindings"
		{
			"0"		"button_diamond active"
			"1"		"right_trackpad active"
			"2"		"left_trackpad active"
			"3"		"gyro active"
			"4"		"switch inactive"
		}
	}
}
"#;

    #[test]
    fn keyvalues_parse_quoted_bare_nested_and_repeated_keys() {
        let root = parse(ELDEN).unwrap();
        let mappings = root.get("controller_mappings").unwrap();
        assert_eq!(mappings.str("title"), Some("Elden Ring"));
        assert_eq!(mappings.all("group").count(), 5);
        assert!(parse("\"a\" { \"b\" ").is_none());
    }

    #[test]
    fn steam_bindings_in_cores_words() {
        assert_eq!(binding_of("xinput_button SHOULDER_LEFT"), Became::Binding("pad:lb".into()));
        assert_eq!(binding_of("key_press SPACE, Jump, , "), Became::Binding("key:32".into()));
        assert_eq!(binding_of("key_press F5"), Became::Binding("key:116".into()));
        assert_eq!(binding_of("mouse_wheel SCROLL_DOWN"), Became::Binding("mouse:wheel_down".into()));
        assert_eq!(binding_of("game_action ingame Jump"), Became::SteamAction);
        assert_eq!(binding_of("controller_action exec notepad"), Became::Program);
        assert_eq!(binding_of("controller_action SCREENSHOT"), Became::Unknown);
    }

    #[test]
    fn a_steam_layout_comes_across_for_the_steam_controller() {
        let converted = convert(&parse(ELDEN).unwrap(), "steam2026");
        let profile = &converted.profile;
        assert_eq!(profile.binding("b", false), "key:32");
        assert_eq!(profile.presses.get("b").map(|p| p.long.as_str()), Some("key:71"));
        assert_eq!(profile.pads.get("trackpad_r").map(|pad| pad.mode.as_str()), Some("trackball"));
        assert_eq!(profile.binding("rpad", false), "mouse:left");
        let radial = profile.pads.get("trackpad_l").unwrap();
        assert_eq!(radial.picks.iter().map(|pick| pick.name.as_str()).collect::<Vec<_>>(), vec!["Sword", "Bow"]);
        assert_eq!((profile.gyro.mode.as_str(), profile.gyro.when.as_str()), ("mouse", "grip"));
        assert!(converted.left_out.iter().any(|(what, why)| what == "X" && why == "Not something Core can press"));
        assert!(!converted.steam_actions); // the in-game action sits in an inactive group
        assert_eq!(converted.total, 7);
        assert_eq!(converted.came, 6);
    }

    #[test]
    fn on_a_dualsense_two_pad_sides_split_the_touchpad_and_the_gyro_can_turn_on() {
        let converted = convert(&parse(ELDEN).unwrap(), "dualsense");
        let pads = &converted.profile.pads;
        assert!(pads.get("touchpad").is_some_and(|tune| tune.split));
        assert_eq!(pads.get("trackpad_l").map(|pad| pad.mode.as_str()), Some("radial"));
        assert_eq!(pads.get("trackpad_r").map(|pad| pad.mode.as_str()), Some("trackball"));
        assert_eq!(converted.profile.gyro.when, "touch");
        assert!(pads.get("trackpad_l").is_some_and(|pad| pad.gyro_touch) && pads.get("trackpad_r").is_some_and(|pad| pad.gyro_touch));
        assert_eq!(converted.profile.binding("touchpad", false), "mouse:left");
        // No pad at all: the gyro runs while L2 is half pulled.
        assert_eq!(convert(&parse(ELDEN).unwrap(), "pro3").profile.gyro.when, "lt_half");
    }

    #[test]
    fn ordinary_action_sets_are_not_steams_in_game_actions_and_trigger_presses_are_left_out() {
        let legacy = r##""controller_mappings" { "actions" { "Default" { "title" "#Set_Default" "legacy_set" "1" } }
            "group" { "id" "0" "mode" "trigger" "inputs" { "edge" { "activators" { "Full_Press" { "bindings" { "binding" "xinput_button TRIGGER_LEFT" } } "Long_Press" { "bindings" { "binding" "key_press G" } } } } } }
            "preset" { "id" "0" "group_source_bindings" { "0" "left_trigger active" } } }"##;
        let converted = convert(&parse(legacy).unwrap(), "xbox");
        assert!(!converted.steam_actions);
        assert!(converted.profile.presses.get("lt").is_none());
        assert!(converted.left_out.iter().any(|(_, why)| why == "A kind of press Core doesn't have on a trigger"));
        let native = r##""controller_mappings" { "actions" { "InGame" { "title" "#Set_InGame" "StickPadGyro" { } } } }"##;
        assert!(convert(&parse(native).unwrap(), "xbox").steam_actions);
    }

    #[test]
    fn what_a_controller_lacks_is_left_out() {
        let converted = convert(&parse(ELDEN).unwrap(), "xbox");
        assert!(converted.profile.pads.is_empty());
        assert_eq!(converted.profile.gyro.mode, "off");
        assert!(converted.left_out.iter().filter(|(_, why)| why == "Not on this controller").count() >= 3);
    }

    #[test]
    fn profile_files_round_trip_and_strangers_are_refused() {
        let mut profile = Profile::default_for("dualsense");
        profile.name = "Doom Eternal".into();
        profile.gyro.mode = "flick".into();
        let text = serde_json::to_string(&ProfileFile { core: "control-profile".into(), version: 1, profile: profile.clone() }).unwrap();
        let back = read_profile_file(&text).unwrap();
        assert_eq!(back.gyro.mode, "flick");
        assert!(read_profile_file("{\"notes\": 1}").is_err());
        assert!(read_profile_file("{\"core\":\"other\",\"version\":1,\"profile\":{}}").is_err());
        assert_eq!(file_name(&profile), "Doom Eternal, DualSense.core-profile.json");
        assert_eq!(missing_on(&back, "xbox"), 1);
    }
}
