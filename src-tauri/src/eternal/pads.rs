//! Core 2.4.0: which controller is this? The one list (code-cleanup H3) lives in src/eternal/pads/kinds.json, read here
//! and by the front end (src/eternal/pads/identify.ts), so Settings › Controllers, Core Control, the controller list and
//! the Steam Controller's own code all name a pad the same way. Also here: Steam's stand-in pad next to a real Steam
//! Controller (counted once), the Steam Controller's "…" button as a gamepad button of its own, and the `[core:pads]`
//! line written whenever a controller connects or disconnects.
//!
//! Core 3.0.0 (Mark III plan, "The right picture every time"): Core learns each controller's real USB ids. Some 8BitDo
//! pads come in as a plain Xbox 360 pad (045e:028e, X mode or a 2.4G receiver) or a Switch Pro Controller (057e:2009,
//! S mode), where no id or name says which one it is. Core Control asks him once ("Which controller is this?") and keeps
//! the answer in Core's settings (`eternal.padIdentities`, `learned_key` → kind), and an 8BitDo found by its name is
//! remembered by its ids too (the page writes it), so it's still known when another driver names it differently. `identify` reads those
//! answers first. `needs_asking` says when to ask.

use serde::Deserialize;
use std::collections::HashMap;
use std::sync::{LazyLock, RwLock};

const TABLE_JSON: &str = include_str!("../../../src/eternal/pads/kinds.json");

#[derive(Deserialize)]
struct KindInfo { label: String, family: String }

#[derive(Deserialize)]
struct Rule {
    kind: String,
    #[serde(default)]
    family: Option<String>,
    #[serde(default)]
    vendor: Option<String>,
    #[serde(default)]
    products: Option<Vec<String>>,
    #[serde(default)]
    words: Vec<String>,
    #[serde(default)]
    within: Vec<Rule>,
}

#[derive(Deserialize)]
struct Table { kinds: HashMap<String, KindInfo>, rules: Vec<Rule> }

static TABLE: LazyLock<Table> = LazyLock::new(|| serde_json::from_str(TABLE_JSON).unwrap_or_else(|error| {
    crate::log::warn(&format!("[core:pads] the controller list couldn't be read: {error}"));
    Table { kinds: HashMap::new(), rules: Vec::new() }
}));

/// What Core knows about a pad: its kind (Core Control keeps profiles per kind), its button family and a plain name.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Identity { pub kind: &'static str, pub family: &'static str, pub label: &'static str }

/// Every kind and family the table can name, so `Identity` can hand out `&'static str`s.
const KINDS: [&str; 12] = ["dualsense", "xbox", "steam", "steam2026", "pro3", "arcade", "n64", "gamecube", "wiimote", "steam-virtual", "guitar", "generic"];
const FAMILIES: [&str; 4] = ["playstation", "xbox", "nintendo", "steam"];

fn rule_matches(rule: &Rule, vendor: &str, product: &str, name: &str) -> bool {
    let by_id = rule.vendor.as_deref() == Some(vendor)
        && rule.products.as_ref().is_none_or(|products| products.iter().any(|p| p == product));
    by_id || rule.words.iter().any(|word| name.contains(word.as_str()))
}

fn described(kind: &str, family: Option<&str>) -> Identity {
    let table = &*TABLE;
    let kind = KINDS.iter().copied().find(|k| *k == kind).unwrap_or("generic");
    let info = table.kinds.get(kind);
    let family = family.or(info.map(|i| i.family.as_str())).unwrap_or("xbox");
    let family = FAMILIES.iter().copied().find(|f| *f == family).unwrap_or("xbox");
    let label = match info.map(|i| i.label.as_str()) {
        Some("DualSense") => "DualSense", Some("Xbox Series") => "Xbox Series", Some("Steam Controller") => "Steam Controller",
        Some("8BitDo Pro 3") => "8BitDo Pro 3", Some("Leverless arcade") => "Leverless arcade", Some("8BitDo N64") => "8BitDo N64",
        Some("8BitDo GameCube") => "8BitDo GameCube", Some("Wii Remote") => "Wii Remote", Some("Steam's stand-in pad") => "Steam's stand-in pad",
        Some("CRKD Gibson guitar") => "CRKD Gibson guitar",
        _ => "Controller",
    };
    Identity { kind, family, label }
}

/// Core 3.0.0: what he told Core a pad is (and 8BitDo pads Core found by name), by `learned_key`.
static LEARNED: RwLock<Option<HashMap<String, String>>> = RwLock::new(None);

/// Ids a pad can share with another kind of pad: Microsoft's Xbox 360 pad (what 8BitDo pads in X mode and their 2.4G
/// receivers call themselves), Nintendo's Switch Pro Controller (8BitDo's S mode) and 8BitDo's own vendor id.
pub const SHARED_IDS: [(u16, u16); 2] = [(0x045e, 0x028e), (0x057e, 0x2009)];
pub const EIGHTBITDO: u16 = 0x2dc8;

/// The key an answer is kept under: the ids, plus the name for ids many pads share (two 8BitDo pads on X mode both say
/// 045e:028e, but usually with different names), lower case.
pub fn learned_key(vendor: u16, product: u16, name: &str) -> String {
    if SHARED_IDS.contains(&(vendor, product)) { format!("{vendor:04x}:{product:04x}|{}", name.trim().to_ascii_lowercase()) }
    else { format!("{vendor:04x}:{product:04x}") }
}

/// Replaces the answers Core knows (Core Control reads them from Core's settings every few seconds).
pub fn set_learned(value: Option<&serde_json::Value>) {
    let map: HashMap<String, String> = value.and_then(|value| serde_json::from_value(value.clone()).ok()).unwrap_or_default();
    let map: HashMap<String, String> = map.into_iter().filter(|(_, kind)| KINDS.contains(&kind.as_str()) && kind != "steam-virtual").collect();
    if let Ok(mut slot) = LEARNED.write() {
        if slot.as_ref() != Some(&map) {
            if !map.is_empty() { crate::log::info(&format!("[core:pads] {} controller(s) known by his answer or by their ids", map.len())); }
            *slot = Some(map);
        }
    }
}

fn learned(vendor: u16, product: u16, name: &str) -> Option<&'static str> {
    let key = learned_key(vendor, product, name);
    let slot = LEARNED.read().ok()?;
    let kind = slot.as_ref()?.get(&key)?;
    KINDS.iter().copied().find(|k| *k == kind)
}

/// True when Core can't tell which of his controllers this is and nobody has said: shared ids with no word in the name
/// that names a kind, or an 8BitDo whose name names no model.
pub fn needs_asking(vendor: u16, product: u16, name: &str) -> bool {
    if learned(vendor, product, name).is_some() { return false; }
    let found = by_table(vendor, product, name).kind;
    (SHARED_IDS.contains(&(vendor, product)) && matches!(found, "xbox" | "generic"))
        || (vendor == EIGHTBITDO && found == "generic")
}

/// The kind, family and plain name of a pad, from its USB ids and the name it reports (his answer first).
/// Core 3.4.0 (his "8bitdo arcade controller just seen as an Xbox pad in core"): a pad SDL names only as an Xbox pad under
/// Microsoft's ids (045e:02ff, as Xbox-licensed pads come in) takes the kind of the one controller Windows lists under those
/// ids by its own name ("8BitDo Arcade Controller for Xbox (wired)"). With two of them there (his real Xbox pad on a cable
/// too) Core can't tell which is which and leaves both as they were, so his Xbox pad is never relabelled.
pub fn identify(vendor: u16, product: u16, name: &str) -> Identity {
    if let Some(kind) = learned(vendor, product, name) { return described(kind, None); }
    let found = by_table(vendor, product, name);
    if vendor == 0x045e && matches!(found.kind, "xbox" | "generic") {
        if let Some(kind) = BEHIND.read().ok().and_then(|list| behind_in(&list, vendor, product)) { return described(kind, None); }
    }
    found
}

/// Core 3.4.0: Windows' own names for the controllers it lists (vendor, product, name), from the controller list
/// (devices.rs), kept for `identify`.
static BEHIND: RwLock<Vec<(u16, u16, String)>> = RwLock::new(Vec::new());

/// Core 3.4.0: the controller list (devices.rs) hands over Windows' names each time it is read.
pub fn note_windows_names(list: Vec<(u16, u16, String)>) {
    let Ok(mut slot) = BEHIND.write() else { return };
    if *slot == list { return; }
    for (vendor, product, name) in &list {
        if *vendor == 0x045e && slot.iter().all(|(v, p, n)| (v, p, n) != (vendor, product, name))
            && !matches!(by_table(*vendor, *product, name).kind, "xbox" | "generic") {
            crate::log::info(&format!("[core:pads] {vendor:04x}:{product:04x} is \"{name}\" by Windows' name"));
        }
    }
    *slot = list;
}

/// Pure: the kind Windows' name gives the one controller listed under these ids; None with none, two or more, or a name that
/// says only Xbox.
fn behind_in(list: &[(u16, u16, String)], vendor: u16, product: u16) -> Option<&'static str> {
    let mut same = list.iter().filter(|(v, p, _)| (*v, *p) == (vendor, product));
    let (_, _, name) = same.next()?;
    if same.next().is_some() { return None; }
    let kind = by_table(vendor, product, name).kind;
    (!matches!(kind, "xbox" | "generic")).then_some(kind)
}

/// The shared list alone (kinds.json), without his answers.
fn by_table(vendor: u16, product: u16, name: &str) -> Identity {
    let (vendor, product, name) = (format!("{vendor:04x}"), format!("{product:04x}"), name.to_ascii_lowercase());
    for rule in &TABLE.rules {
        if !rule_matches(rule, &vendor, &product, &name) { continue; }
        let inner = rule.within.iter().find(|sub| rule_matches(sub, &vendor, &product, &name));
        let chosen = inner.unwrap_or(rule);
        return described(&chosen.kind, inner.and_then(|i| i.family.as_deref()).or(rule.family.as_deref()));
    }
    described("generic", None)
}

/// A Steam Controller of either generation (not Steam's stand-in pad).
/// Core 3.0.0 (Vonn, 23 Dec, "Lock them in"): a guitar such as the CRKD Gibson Les Paul (Xbox) shows up as an Xbox-style
/// pad with its whammy bar on the right stick's X (resting full left) and its tilt on the right stick's Y. Core's menus
/// and the choice of player 1 leave those two axes alone. Known by CRKD's ids, or "guitar" in its name.
/// Core 3.1.0: the guitar is a kind of its own in kinds.json ("guitar", by the same ids and word), so Core Control keeps it
/// apart (its own page, never a player outside guitar games); this stays the quick check guide.rs makes every frame.
pub fn is_guitar(vendor: u16, product: u16, name: &str) -> bool {
    matches!((vendor, product), (0x0351, 0x2000) | (0x0351, 0x1000) | (0x3651, 0x1000)) || name.to_ascii_lowercase().contains("guitar")
}

/// Core 3.0.0: a guitar's whammy and tilt (SDL's right stick, axes 2 and 3) read as resting.
pub fn rest_guitar_axes(axes: &mut [i16; 6]) { axes[2] = 0; axes[3] = 0; }

pub fn is_steam_controller(vendor: u16, product: u16) -> bool { matches!(identify(vendor, product, "").kind, "steam" | "steam2026") }

/// Steam Input's stand-in pad (28de:11ff, or its name over XInput).
pub fn is_steam_stand_in(vendor: u16, product: u16, name: &str) -> bool { identify(vendor, product, name).kind == "steam-virtual" }

/// Steam makes a stand-in Xbox pad for a Steam Controller while a Steam game or Big Picture runs. When Core already
/// reads the real controller, the stand-in is the same hands a second time: these are the ones to leave closed.
/// `pads` is (id, vendor, product, name) for every pad SDL lists.
pub fn stand_ins_to_skip(pads: &[(u32, u16, u16, &str)]) -> Vec<u32> {
    if !pads.iter().any(|&(_, vendor, product, _)| is_steam_controller(vendor, product)) { return Vec::new(); }
    pads.iter().filter(|&&(_, vendor, product, name)| is_steam_stand_in(vendor, product, name)).map(|&(id, ..)| id).collect()
}

/// Core 2.4.x: every pad to leave closed because it is a Steam Controller a second time: Steam's stand-in pad (above), and a
/// Steam Controller listed through another of SDL's drivers (XInput, Windows.Gaming.Input, Raw Input) beside the same ids
/// read through SDL's own Steam Controller driver (hidapi). `pads` is (id, vendor, product, name, SDL driver byte).
pub fn second_paths_to_skip(pads: &[(u32, u16, u16, &str, u8)]) -> Vec<u32> {
    let mut skip = stand_ins_to_skip(&pads.iter().map(|&(id, vendor, product, name, _)| (id, vendor, product, name)).collect::<Vec<_>>());
    for &(id, vendor, product, _, driver) in pads {
        if driver == b'h' || !is_steam_controller(vendor, product) { continue; }
        if pads.iter().any(|&(other, v, p, _, d)| other != id && d == b'h' && (v, p) == (vendor, product)) { skip.push(id); }
    }
    skip
}

/// The bit Core reports the Steam Controller's "…" (quick access) button on, beside SDL's 26 gamepad buttons (0..25).
/// SDL calls it MISC1, the button the capture code reads on other pads; on a Steam Controller it is moved here so it
/// never takes a screenshot, and the front end can bind it like any other button.
pub const QUICK_ACCESS_BIT: u32 = 26;
const MISC1: u32 = 15;

/// A pad's SDL buttons as Core reports them: on a Steam Controller, MISC1 moves to `QUICK_ACCESS_BIT`.
pub fn report_buttons(steam_controller: bool, buttons: u32) -> u32 {
    if !steam_controller { return buttons; }
    let quick = buttons & (1 << MISC1) != 0;
    (buttons & !(1 << MISC1)) | (u32::from(quick) << QUICK_ACCESS_BIT)
}

/// The same for Core Control's 64-bit samples (Core 3.0.0, review B8: Core Control read the "…" button as the capture
/// button and never passed it on).
pub fn report_buttons_wide(steam_controller: bool, buttons: u64) -> u64 {
    if !steam_controller { return buttons; }
    let quick = buttons & (1 << MISC1) != 0;
    (buttons & !(1 << MISC1)) | (u64::from(quick) << QUICK_ACCESS_BIT)
}

/// SDL's driver from a pad's GUID (byte 14): what the `[core:pads]` line says it came through.
pub fn driver_name(signature: u8) -> &'static str {
    match signature {
        b'h' => "hidapi", b'x' => "xinput", b'w' => "wgi", b'g' => "gameinput", b'r' => "rawinput", b'v' => "virtual", 0 => "dinput",
        _ => "other",
    }
}

/// The `[core:pads]` line for a pad that connected or disconnected: its name, ids, kind, family and SDL's driver.
pub fn change_line(connected: bool, name: &str, vendor: u16, product: u16, driver: &str) -> String {
    let who = identify(vendor, product, name);
    let name = if name.trim().is_empty() { who.label } else { name.trim() };
    format!("[core:pads] {} {name} {vendor:04x}:{product:04x} kind={} family={} via={driver}",
        if connected { "connected" } else { "disconnected" }, who.kind, who.family)
}

#[cfg(test)]
mod behind_tests {
    use super::*;

    #[test]
    fn an_xbox_named_pad_takes_the_kind_windows_names_only_when_it_is_alone() {
        let arcade = (0x045e, 0x02ff, "8BitDo Arcade Controller for Xbox (wired)".to_string());
        let xbox = (0x045e, 0x02ff, "Xbox Wireless Controller".to_string());
        assert_eq!(behind_in(&[arcade.clone()], 0x045e, 0x02ff), Some("arcade"));
        assert_eq!(behind_in(&[arcade.clone(), xbox.clone()], 0x045e, 0x02ff), None, "two at once: never relabel his Xbox pad");
        assert_eq!(behind_in(&[xbox], 0x045e, 0x02ff), None);
        assert_eq!(behind_in(&[arcade], 0x045e, 0x0b13), None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Case { vendor: String, product: String, name: String, kind: String, family: String }

    #[test]
    fn every_case_in_the_shared_list() {
        #[derive(Deserialize)]
        struct Cases { cases: Vec<Case> }
        let cases: Cases = serde_json::from_str(TABLE_JSON).expect("kinds.json reads");
        assert!(cases.cases.len() >= 10);
        for case in cases.cases {
            let (v, p) = (u16::from_str_radix(&case.vendor, 16).unwrap(), u16::from_str_radix(&case.product, 16).unwrap());
            let who = identify(v, p, &case.name);
            assert_eq!((who.kind, who.family), (case.kind.as_str(), case.family.as_str()), "{} {}:{}", case.name, case.vendor, case.product);
        }
    }

    #[test]
    fn steam_controller_2026_ids() {
        for product in [0x1302, 0x1303, 0x1304, 0x1305] {
            assert_eq!(identify(0x28de, product, "").kind, "steam2026");
            assert!(is_steam_controller(0x28de, product));
        }
        assert!(!is_steam_controller(0x28de, 0x11ff));
        assert!(!is_steam_controller(0x045e, 0x1304));
        assert_eq!(identify(0x28de, 0x1304, "Steam Controller").label, "Steam Controller");
    }

    #[test]
    fn steam_stand_in_is_counted_once() {
        // The real 2026 controller (on its puck) and Steam's stand-in, named as XInput names it.
        let pads = [(3, 0x28de, 0x1304, "Steam Controller"), (4, 0x28de, 0x11ff, "Steam Virtual Gamepad"), (5, 0x054c, 0x0ce6, "DualSense")];
        assert_eq!(stand_ins_to_skip(&pads), vec![4]);
        // Without a real Steam Controller the stand-in is left alone (it may be the only pad a game has).
        assert!(stand_ins_to_skip(&[(4, 0x28de, 0x11ff, ""), (5, 0x054c, 0x0ce6, "")]).is_empty());
        assert!(stand_ins_to_skip(&[(1, 0x28de, 0x1302, ""), (2, 0, 0, "Steam Virtual Gamepad")]) == vec![2]);
    }

    #[test]
    fn a_steam_controller_is_read_through_one_path() {
        // The 2026 controller through SDL's own driver, the same ids again through Raw Input, and Steam's stand-in.
        let pads = [(3, 0x28de, 0x1304, "Steam Controller", b'h'), (4, 0x28de, 0x1304, "Steam Controller", b'r'),
            (5, 0x28de, 0x11ff, "Steam Virtual Gamepad", b'x'), (6, 0x054c, 0x0ce6, "DualSense", b'h')];
        let mut skip = second_paths_to_skip(&pads);
        skip.sort_unstable();
        assert_eq!(skip, vec![4, 5]);
        // Through another driver alone it is the only way Core can read it: kept.
        assert!(second_paths_to_skip(&[(4, 0x28de, 0x1304, "Steam Controller", b'r')]).is_empty());
        // Two controllers on SDL's own driver are two controllers.
        assert!(second_paths_to_skip(&[(3, 0x28de, 0x1304, "", b'h'), (7, 0x28de, 0x1304, "", b'h')]).is_empty());
    }

    #[test]
    fn quick_access_leaves_misc1() {
        let misc1 = 1 << 15;
        assert_eq!(report_buttons(true, misc1 | 1), (1 << QUICK_ACCESS_BIT) | 1);
        assert_eq!(report_buttons(false, misc1 | 1), misc1 | 1);
        assert_eq!(report_buttons(true, 1), 1);
        assert!(QUICK_ACCESS_BIT >= 26 && QUICK_ACCESS_BIT < 32);
        assert_eq!(report_buttons_wide(true, (1 << 15) | 2), (1 << QUICK_ACCESS_BIT) | 2);
        assert_eq!(report_buttons_wide(false, 1 << 15), 1 << 15);
    }

    #[test]
    fn shared_ids_are_asked_once_then_known() {
        // Only this test touches the answers (tests run in threads; the others never read a shared id).
        assert!(needs_asking(0x045e, 0x028e, "Xbox 360 Controller"));
        assert!(needs_asking(0x057e, 0x2009, "Pro Controller"));
        assert!(needs_asking(0x2dc8, 0x3106, "8BitDo Receiver"));
        assert!(!needs_asking(0x045e, 0x0b13, "Xbox Wireless Controller"));
        assert!(!needs_asking(0x045e, 0x028e, "8BitDo Pro 3"));
        assert_eq!(learned_key(0x045e, 0x028e, " Xbox 360 Controller "), "045e:028e|xbox 360 controller");
        assert_eq!(learned_key(0x2dc8, 0x6009, "8BitDo Pro 3"), "2dc8:6009");
        let answers = serde_json::json!({ "045e:028e|xbox 360 controller": "gamecube", "2dc8:3106": "arcade", "2dc8:9999": "nonsense" });
        set_learned(Some(&answers));
        assert_eq!(identify(0x045e, 0x028e, "Xbox 360 Controller").kind, "gamecube");
        assert_eq!(identify(0x045e, 0x028e, "Xbox 360 Controller").label, "8BitDo GameCube");
        assert!(!needs_asking(0x045e, 0x028e, "Xbox 360 Controller"));
        assert_eq!(identify(0x2dc8, 0x3106, "").kind, "arcade");
        assert_eq!(identify(0x2dc8, 0x9999, "").kind, "generic");
        set_learned(None);
        assert_eq!(identify(0x045e, 0x028e, "Xbox 360 Controller").kind, "xbox");
    }

    #[test]
    fn the_line_names_the_pad() {
        let line = change_line(true, "Steam Controller", 0x28de, 0x1304, "hidapi");
        assert_eq!(line, "[core:pads] connected Steam Controller 28de:1304 kind=steam2026 family=steam via=hidapi");
        assert!(change_line(false, "", 0x045e, 0x0b13, "gameinput").starts_with("[core:pads] disconnected Xbox Series 045e:0b13 kind=xbox"));
        assert_eq!(driver_name(b'g'), "gameinput");
    }

    #[test]
    fn guitars_known_by_id_or_name() {
        assert!(is_guitar(0x0351, 0x2000, "Controller (Xbox One For Windows)"));
        assert!(is_guitar(0x3651, 0x1000, ""));
        assert!(is_guitar(0x1430, 0x0001, "Guitar Hero Xplorer"));
        assert!(!is_guitar(0x045e, 0x0b13, "Xbox Wireless Controller"));
        assert!(!is_guitar(0x0351, 0x9999, "Nitro Deck"));
        // Core 3.1.0: the shared list names it the same way, so every screen and Core Control agree.
        for (vendor, product, name) in [(0x0351, 0x2000, "Controller (Xbox One For Windows)"), (0x0351, 0x1000, ""), (0x3651, 0x1000, ""), (0x1430, 0x0001, "Guitar Hero Xplorer")] {
            assert_eq!(identify(vendor, product, name).kind, "guitar", "{vendor:04x}:{product:04x}");
            assert_eq!(is_guitar(vendor, product, name), identify(vendor, product, name).kind == "guitar");
        }
        assert_eq!(identify(0x0351, 0x2000, "").label, "CRKD Gibson guitar");
        let mut axes = [100, 200, -32768, 9000, 0, 0];
        rest_guitar_axes(&mut axes);
        assert_eq!(axes, [100, 200, 0, 0, 0, 0]);
    }
}
