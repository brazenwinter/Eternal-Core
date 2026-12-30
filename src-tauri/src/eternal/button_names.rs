//! Core 4.0.0 (play slice, board M40Map, left side): what each button does in a game, for the controller page on the monitor.
//!
//! Names come only from Steam: the game's layout on this PC (your own, or the one Steam keeps for the game in Steam Cloud's
//! `userdata\<account>\241100\remote\controller_config\<appid>` and `Steam Controller Configs\<account>\config\<appid>`),
//! where a binding carries its label after the first comma ("key_press SPACE, Jump"), or, for a game built on Steam's own
//! in-game actions, the action's title in the game's action file (`controller_config\game_actions_<appid>.vdf`). A button
//! whose name isn't written anywhere is left out, never guessed. Files are only read; the account folder's number is never
//! logged or shown. The parser is Core Control's (control/layouts.rs), used as it is.

use super::control::layouts::{parse, Node};
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Names {
    /// Core's control id (a, b, x, y, lb, rb, lt, rt, ls, rs, l3, r3, up, down, left, right, menu, view, l4, r4, l5, r5) → the
    /// game's name for it.
    pub names: BTreeMap<String, String>,
    /// Where they came from: "steam" or "" (none found).
    pub source: String,
}

/// Steam's inputs in each source group, and Core's control for each.
const INPUTS: &[(&str, &[(&str, &str)])] = &[
    ("button_diamond", &[("button_a", "a"), ("button_b", "b"), ("button_x", "x"), ("button_y", "y")]),
    ("switch", &[("left_bumper", "lb"), ("right_bumper", "rb"), ("button_escape", "menu"), ("button_menu", "view"),
        ("button_back_left", "l4"), ("button_back_right", "r4"), ("button_back_left_upper", "l5"), ("button_back_right_upper", "r5")]),
    ("dpad", &[("dpad_north", "up"), ("dpad_south", "down"), ("dpad_west", "left"), ("dpad_east", "right")]),
    ("left_trigger", &[("click", "lt"), ("edge", "lt")]),
    ("right_trigger", &[("click", "rt"), ("edge", "rt")]),
    ("joystick", &[("click", "l3")]),
    ("right_joystick", &[("click", "r3")]),
];

/// The analog controls a group bound to one of Steam's in-game actions names as a whole.
fn whole(source: &str) -> Option<&'static str> {
    match source { "joystick" => Some("ls"), "right_joystick" => Some("rs"), "left_trigger" => Some("lt"), "right_trigger" => Some("rt"), "dpad" => Some("dpad"), _ => None }
}

/// Pure: a name fit to show: plain text, short, no Valve "#" token left unresolved.
fn clean(text: &str) -> Option<String> {
    let text: String = text.trim().chars().filter(|c| !c.is_control()).take(28).collect();
    (!text.is_empty() && !text.starts_with('#') && text.chars().any(char::is_alphabetic)).then_some(text)
}

/// Pure: an in-game action's title from the game's action file (its "localization" block, English first).
fn action_title(action: &str, actions: Option<&Node>) -> Option<String> {
    let actions = actions?;
    let manifest = actions.get("In Game Actions").unwrap_or(actions);
    let token = manifest.get("actions").and_then(|sets| sets.entries().iter().find_map(|(_, set)| {
        ["Button", "AnalogTrigger", "StickPadGyro"].iter().find_map(|kind| {
            let node = set.get(kind)?.get(action)?;
            node.text().map(str::to_owned).or_else(|| node.str("title").map(str::to_owned))
        })
    }))?;
    let key = token.trim_start_matches('#');
    let local = manifest.get("localization");
    let english = local.and_then(|local| local.get("english")).and_then(|english| english.str(key));
    english.and_then(clean).or_else(|| clean(&token))
}

/// Pure: the name one binding line gives, if any. "key_press SPACE, Jump" → Jump; "game_action Set Jump" → the action's title.
pub fn name_of(line: &str, actions: Option<&Node>) -> Option<String> {
    let mut parts = line.split(',');
    let main = parts.next().unwrap_or("").trim();
    if let Some(label) = parts.next().and_then(clean) { return Some(label); }
    let mut words = main.split_whitespace();
    if words.next()?.eq_ignore_ascii_case("game_action") {
        let action = words.nth(1)?;
        return action_title(action, actions);
    }
    None
}

fn activator_lines(input: &Node) -> Vec<String> {
    let Some(activators) = input.get("activators") else { return Vec::new() };
    activators.entries().iter().filter(|(name, _)| name.eq_ignore_ascii_case("full_press"))
        .flat_map(|(_, node)| node.get("bindings").map(|b| b.all("binding").filter_map(Node::text).map(str::to_owned).collect::<Vec<_>>()).unwrap_or_default())
        .collect()
}

/// Pure: every name a parsed layout gives, by Core's control.
pub fn names_in(root: &Node, actions: Option<&Node>) -> BTreeMap<String, String> {
    let mappings = root.get("controller_mappings").unwrap_or(root);
    let mut out = BTreeMap::new();
    let groups: Vec<&Node> = mappings.all("group").collect();
    let Some(preset) = mappings.all("preset").next() else { return out };
    let Some(sources) = preset.get("group_source_bindings") else { return out };
    for (id, bound) in sources.entries() {
        let Some(bound) = bound.text() else { continue };
        let mut words = bound.split_whitespace();
        let (source, state) = (words.next().unwrap_or(""), words.next().unwrap_or(""));
        if state != "active" || words.next().is_some() { continue; }
        let Some(group) = groups.iter().copied().find(|group| group.str("id") == Some(id.as_str())) else { continue };
        // A stick, trigger or D-pad bound whole to one in-game action ("gameactions" { "<set>" "Move" }).
        if let (Some(control), Some(bound)) = (whole(source), group.get("gameactions")) {
            if let Some(name) = bound.entries().iter().find_map(|(_, action)| action.text().and_then(|action| action_title(action, actions))) {
                match control {
                    "dpad" => for each in ["up", "down", "left", "right"] { out.entry(each.to_owned()).or_insert_with(|| name.clone()); },
                    other => { out.entry(other.to_owned()).or_insert(name); }
                }
            }
        }
        let Some(list) = INPUTS.iter().find(|(name, _)| *name == source).map(|(_, list)| *list) else { continue };
        let Some(inputs) = group.get("inputs") else { continue };
        for (input, control) in list {
            let Some(node) = inputs.get(input) else { continue };
            if let Some(name) = activator_lines(node).iter().find_map(|line| name_of(line, actions)) {
                out.entry((*control).to_owned()).or_insert(name);
            }
        }
    }
    out
}

fn layout_files(steam: &Path, appid: u32) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let want = appid.to_string();
    let mut walk = |base: PathBuf, inner: &[&str]| {
        let Ok(accounts) = std::fs::read_dir(&base) else { return };
        for account in accounts.flatten() {
            let mut folder = account.path();
            for part in inner { folder.push(part); }
            folder.push(&want);
            let Ok(files) = std::fs::read_dir(&folder) else { continue };
            for file in files.flatten() {
                let path = file.path();
                if path.extension().and_then(|ext| ext.to_str()).is_some_and(|ext| ext.eq_ignore_ascii_case("vdf")) && out.len() < 50 { out.push(path); }
            }
        }
    };
    walk(steam.join("userdata"), &["241100", "remote", "controller_config"]);
    walk(steam.join("steamapps").join("common").join("Steam Controller Configs"), &["config"]);
    // The newest first: the layout Steam used last.
    out.sort_by_key(|path| std::cmp::Reverse(std::fs::metadata(path).and_then(|meta| meta.modified()).ok()));
    out
}

fn read_small(path: &Path) -> Option<String> {
    if std::fs::metadata(path).ok()?.len() > 4_000_000 { return None; }
    std::fs::read_to_string(path).ok()
}

/// The game's names for its buttons, from Steam's files on this PC (newest layout first). Empty when nothing names them.
#[tauri::command]
pub async fn core_button_names(appid: u32) -> Names {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(steam) = crate::library::steam::steam_root() else { return Names::default() };
        let actions = read_small(&steam.join("controller_config").join(format!("game_actions_{appid}.vdf"))).and_then(|text| parse(&text));
        for path in layout_files(&steam, appid) {
            let Some(root) = read_small(&path).and_then(|text| parse(&text)) else { continue };
            let names = names_in(&root, actions.as_ref());
            if !names.is_empty() {
                crate::log::info(&format!("[core:controlmap] Steam names {} buttons for game steam:{appid}", names.len()));
                return Names { names, source: "steam".into() };
            }
        }
        crate::log::info(&format!("[core:controlmap] no button names written for game steam:{appid}; the page leaves them out"));
        Names::default()
    }).await.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    const LAYOUT: &str = r##""controller_mappings"
{
    "title" "Mine"
    "group" { "id" "0" "mode" "four_buttons" "inputs" {
        "button_a" { "activators" { "Full_Press" { "bindings" { "binding" "xinput_button A, Jump, ," } } } }
        "button_b" { "activators" { "Full_Press" { "bindings" { "binding" "xinput_button B" } } } }
        "button_y" { "activators" { "Full_Press" { "bindings" { "binding" "game_action InGame Climb" } } } }
    } }
    "group" { "id" "1" "mode" "joystick_move" "gameactions" { "InGame" "Move" } "inputs" {
        "click" { "activators" { "Full_Press" { "bindings" { "binding" "key_press LSHIFT, Run" } } } }
    } }
    "group" { "id" "2" "mode" "switches" "inputs" {
        "left_bumper" { "activators" { "Full_Press" { "bindings" { "binding" "key_press Q, #Action_Lantern" } } } }
        "button_escape" { "activators" { "Full_Press" { "bindings" { "binding" "xinput_button START, Pause" } } } }
    } }
    "preset" { "id" "0" "name" "Default" "group_source_bindings" {
        "0" "button_diamond active"
        "1" "joystick active"
        "2" "switch active"
    } }
}"##;

    const ACTIONS: &str = r##""In Game Actions"
{
    "actions" { "InGame" { "title" "#Set_InGame"
        "StickPadGyro" { "Move" { "title" "#Action_Move" "input_mode" "joystick_move" } }
        "Button" { "Climb" "#Action_Climb" }
    } }
    "localization" { "english" { "Action_Move" "Move" "Action_Climb" "Climb" } }
}"##;

    #[test]
    fn names_come_from_labels_and_in_game_actions() {
        let root = parse(LAYOUT).unwrap();
        let actions = parse(ACTIONS).unwrap();
        let names = names_in(&root, Some(&actions));
        assert_eq!(names.get("a").map(String::as_str), Some("Jump"));
        assert_eq!(names.get("y").map(String::as_str), Some("Climb"));
        assert_eq!(names.get("ls").map(String::as_str), Some("Move"));
        assert_eq!(names.get("l3").map(String::as_str), Some("Run"));
        assert_eq!(names.get("menu").map(String::as_str), Some("Pause"));
        assert!(!names.contains_key("b"), "a button with no name written is left out, never guessed");
        assert!(!names.contains_key("lb"), "an unresolved # token is left out");
    }

    #[test]
    fn without_the_action_file_in_game_actions_stay_unnamed() {
        let names = names_in(&parse(LAYOUT).unwrap(), None);
        assert!(!names.contains_key("y") && !names.contains_key("ls"));
        assert_eq!(names.get("a").map(String::as_str), Some("Jump"));
        assert_eq!(name_of("key_press SPACE", None), None);
        assert_eq!(name_of("mouse_button LEFT, Strike", None).as_deref(), Some("Strike"));
    }
}
