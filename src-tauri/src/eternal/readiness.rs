//! Core 3.1.0 (Mark III plan, emulation item 4, "ready to play, before you press Play"): each console says "Ready" or the
//! one thing it's missing, DS included: an emulator (one press sets it up with Core's own installer), RetroArch's core
//! for it, or a BIOS file that's absent or isn't the right one (Aster's own BIOS check, which compares hashes where it
//! knows them). BIOS files come from his own RomM (romm_bios.rs), never a public collection.
//!
//! Shown in Settings › Emulation's Consoles rows and in the game page's Play button (`emulation_play_check`, which adds
//! rom_check.rs's reason a file won't start). Logged as `[core:ready] …` once per answer that changed.

use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use tauri::{AppHandle, Manager};

use crate::emulators::core_romm::{game_setup, lack, Lack};

/// One console's state for the Consoles rows.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConsoleReady {
    pub console: String,
    pub name: String,
    /// "ready", "emulator", "core" or "bios".
    pub state: &'static str,
    /// The one line the row shows.
    pub line: String,
    /// The emulator to set up (preset), when that's what's missing.
    pub emulator: Option<String>,
    /// The emulator's saved profile, when one is set up.
    pub profile_id: Option<String>,
}

/// A BIOS requirement Aster's check reported: (its label, whether a file is there at all).
pub(crate) type BiosGap = (String, bool);

/// The required BIOS files that aren't there or aren't the right ones, from Aster's BIOS check (its JSON form).
pub(crate) fn bios_gaps(status: &Value) -> Vec<BiosGap> {
    let good = |requirement: &&Value| matches!(requirement.get("validation").and_then(Value::as_str), Some("verified" | "installed" | "candidate"));
    let listed = || status.get("requirements").and_then(Value::as_array).into_iter().flatten();
    // Core 3.3.0: Sega CD needs one of its three regions' BIOS files, so it's missing only when none is there.
    let sega_cd: Vec<&Value> = listed().filter(|requirement| requirement.get("need").and_then(Value::as_str) == Some("conditional")
        && requirement.get("label").and_then(Value::as_str).is_some_and(|label| label.starts_with("Sega CD BIOS ("))).collect();
    if !sega_cd.is_empty() && !sega_cd.iter().any(good) {
        return vec![("Sega CD BIOS".into(), sega_cd.iter().any(|requirement| requirement.get("found").and_then(Value::as_bool) == Some(true)))];
    }
    listed().filter(|requirement| {
        requirement.get("need").and_then(Value::as_str) == Some("required") && !good(requirement)
    }).map(|requirement| (
        requirement.get("label").and_then(Value::as_str).unwrap_or("Its BIOS").to_string(),
        requirement.get("found").and_then(Value::as_bool).unwrap_or(false),
    )).collect()
}

fn emulator_label(preset: &str) -> &str {
    match preset {
        "retroarch" => "RetroArch", "melonds" => "melonDS", "duckstation" => "DuckStation", "pcsx2" => "PCSX2", "rpcs3" => "RPCS3",
        "dolphin" => "Dolphin", "cemu" => "Cemu", "azahar" => "Azahar", "eden" => "Eden", "ppsspp" => "PPSSPP", "xemu" => "xemu", "xbased" => "xbased",
        "xenia" => "Xenia Canary", "flycast" => "Flycast", "vita3k" => "Vita3K", "mgba" => "mGBA", "mesen" => "Mesen", "mednafen" => "Mednafen",
        "mame" => "MAME", "snes9x" => "Snes9x", "mupen64plus" => "Mupen64Plus", "shadps4" => "shadPS4", _ => preset,
    }
}

/// The state and its line, from what's lacking and the BIOS gaps (pure, tested). `romm`: his RomM is set up, so a BIOS
/// can come from there.
pub(crate) fn verdict(lack: &Lack, gaps: &[BiosGap], romm: bool) -> (&'static str, String) {
    match lack {
        Lack::Emulator(preset) if preset.is_empty() => ("emulator", "No emulator set up yet".into()),
        Lack::Emulator(preset) => ("emulator", format!("Needs an emulator. A sets up {}", emulator_label(preset))),
        // Core 3.2.0 (tour E3, board Tour31Cores): no core names on screen; the log line keeps the file's name.
        Lack::Core(_) => ("core", "Its emulator core is missing. One press installs Core's checked copy".into()),
        Lack::Nothing { .. } => match gaps.first() {
            None => ("ready", "Ready".into()),
            Some((label, found)) => {
                let what = if *found { format!("{label} is there, but it isn't the right file") } else { format!("Needs {label}") };
                ("bios", if romm { format!("{what}. A brings it from your RomM") } else { what })
            }
        },
    }
}

/// Core 3.1.0: PS4 is ready once shadPS4 is set up and its firmware modules are in its sys_modules folder.
fn ps4_verdict(executable: &str) -> (&'static str, String) {
    match super::ps4::module_gap(&super::ps4::modules(std::path::Path::new(executable))) {
        None => ("ready", "Ready".into()),
        Some(line) => ("bios", line),
    }
}

/// Core 3.3.0: what's missing for one emulator and console: xemu's own three files (Aster's check for xemu is gone,
/// xemu_files.rs), else Aster's BIOS check.
async fn gaps_of(preset: &str, executable: &str, folder: Option<String>, platform: &str, core: Option<String>, arguments: &[String]) -> Vec<BiosGap> {
    if preset == "xemu" {
        let (program, arguments) = (std::path::PathBuf::from(executable), arguments.to_vec());
        return tauri::async_runtime::spawn_blocking(move || super::xemu_files::gaps(&program, &arguments)).await.unwrap_or_default();
    }
    bios_status(preset, executable, folder, platform, core, arguments).await.map(|status| bios_gaps(&status)).unwrap_or_default()
}

/// Core 3.3.0: xemu's files are named in xemu's own settings, so RomM can't put them right with a press.
fn from_romm(lacking: &Lack, romm: bool) -> bool { romm && !matches!(lacking, Lack::Nothing { preset, .. } if preset == "xemu") }

/// Aster's BIOS check for one emulator and console, as JSON (its own command, off the main thread).
async fn bios_status(preset: &str, executable: &str, folder: Option<String>, platform: &str, core: Option<String>, arguments: &[String]) -> Option<Value> {
    let context = serde_json::from_value(json!({ "platform": platform, "core": core, "arguments": arguments })).ok()?;
    let status = crate::emulator_bios::check_emulator_bios(preset.to_string(), executable.to_string(), folder, Some(context)).await.ok()?;
    serde_json::to_value(status).ok()
}

static LAST: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn log_changed(key: &str, line: &str) {
    let Ok(mut last) = LAST.lock() else { return };
    if last.get(key).is_some_and(|seen| seen == line) { return; }
    last.insert(key.to_string(), line.to_string());
    crate::log::info(&format!("[core:ready] {key}: {line}"));
}

fn romm_set_up(settings: &crate::store::Settings) -> bool {
    let url = settings.aster.as_ref().and_then(|aster| aster.get("eternal")).and_then(|eternal| eternal.get("rommUrl"))
        .and_then(Value::as_str).is_some_and(|url| !url.trim().is_empty());
    // Core 3.3.0: paired by code counts too (romm.rs `authorization` uses that first).
    url && (super::vault::get_held(super::romm_pair::TOKEN).is_some() || super::vault::get("romm-username").is_some())
}

/// Each console's state (the page names the consoles: those with games here or on his RomM, and DS).
pub async fn consoles(app: &AppHandle, consoles: Vec<String>) -> Vec<ConsoleReady> {
    let settings = app.state::<crate::store::AppState>().user.lock().map(|user| user.settings.clone()).unwrap_or_default();
    let romm = romm_set_up(&settings);
    let mut out = Vec::new();
    for console in consoles.into_iter().take(64) {
        let Some(found) = crate::emulation_catalog::console_by_id(&console) else { continue };
        let Some(lacking) = lack(&settings, found.id) else { continue };
        let gaps = match &lacking {
            // Core 3.1.0: PS4's firmware modules are shadPS4's own folder, not Aster's BIOS check (eternal/ps4.rs).
            Lack::Nothing { .. } if found.id == "ps4" => Vec::new(),
            Lack::Nothing { preset, executable, bios_folder, arguments, core, .. } =>
                gaps_of(preset, executable, bios_folder.clone(), found.id, core.clone(), arguments).await,
            _ => Vec::new(),
        };
        let (state, line) = match (&lacking, found.id) {
            (Lack::Nothing { executable, .. }, "ps4") => ps4_verdict(executable),
            _ => verdict(&lacking, &gaps, from_romm(&lacking, romm)),
        };
        match &lacking {
            Lack::Core(core) => log_changed(found.id, &format!("{line} ({})", core.trim_end_matches(".dll"))),
            _ => log_changed(found.id, &line),
        }
        out.push(ConsoleReady {
            console: found.id.to_string(), name: found.name.to_string(), state, line,
            emulator: match &lacking { Lack::Emulator(preset) if !preset.is_empty() => Some(preset.to_string()), _ => None },
            profile_id: match &lacking { Lack::Nothing { id, .. } => Some(id.clone()), _ => None },
        });
    }
    out
}

/// What the game page's Play button says before a press: `blocking` stops the press with that line (the file can't
/// start), `note` is a short word for the button and `line` the whole sentence.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlayCheck {
    pub blocking: bool,
    pub note: Option<String>,
    pub line: Option<String>,
}

pub async fn play_check(app: &AppHandle, game_id: &str) -> PlayCheck {
    let (setup, settings) = {
        let state = app.state::<crate::store::AppState>();
        let Ok(user) = state.user.lock() else { return PlayCheck::default() };
        (game_setup(&user, game_id), user.settings.clone())
    };
    let Some(setup) = setup else { return PlayCheck::default() };
    let rom = setup.rom.clone();
    let (preset, platform) = (setup.preset.clone(), setup.platform.clone());
    let reason = tauri::async_runtime::spawn_blocking(move || super::rom_check::why_not(&preset, platform.as_deref(), &rom)).await.ok().flatten();
    if let Some(reason) = reason {
        log_changed(&format!("{game_id} file"), &reason);
        return PlayCheck { blocking: true, note: Some("Can't start".into()), line: Some(reason) };
    }
    let Some(platform) = setup.platform.as_deref() else { return PlayCheck::default() };
    if platform == "ps4" {
        // Core 3.1.0: plays without its modules only if the game needs none of them; say so and let it try.
        return match ps4_verdict(&setup.executable) {
            ("ready", _) => PlayCheck::default(),
            (_, line) => { log_changed(&format!("{game_id} modules"), &line); PlayCheck { blocking: false, note: Some("Modules missing".into()), line: Some(line) } }
        };
    }
    let gaps = gaps_of(&setup.preset, &setup.executable, setup.bios_folder.clone(), platform, setup.core.clone(), &setup.arguments).await;
    let lacking = Lack::Nothing { id: setup.profile_id, preset: setup.preset, executable: setup.executable, name: String::new(),
        bios_folder: setup.bios_folder, arguments: setup.arguments, core: setup.core };
    match verdict(&lacking, &gaps, from_romm(&lacking, romm_set_up(&settings))) {
        ("ready", _) => PlayCheck::default(),
        (_, line) => { log_changed(&format!("{game_id} bios"), &line); PlayCheck { blocking: false, note: Some("BIOS missing".into()), line: Some(line) } }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set_up() -> Lack {
        Lack::Nothing { id: "p".into(), preset: "duckstation".into(), executable: "C:/e/duckstation.exe".into(), name: "DuckStation".into(),
            bios_folder: None, arguments: Vec::new(), core: None }
    }

    #[test]
    fn one_thing_missing_at_a_time_emulator_first() {
        assert_eq!(verdict(&Lack::Emulator("retroarch"), &[("SCPH-1001".into(), false)], true).0, "emulator");
        assert_eq!(verdict(&Lack::Emulator("melonds"), &[], false).1, "Needs an emulator. A sets up melonDS");
        assert_eq!(verdict(&Lack::Core("melondsds_libretro.dll".into()), &[], false),
            ("core", "Its emulator core is missing. One press installs Core's checked copy".to_string()));
        assert_eq!(verdict(&Lack::Emulator("xenia"), &[], false).1, "Needs an emulator. A sets up Xenia Canary");
        assert_eq!(verdict(&set_up(), &[], true), ("ready", "Ready".to_string()));
        assert_eq!(verdict(&set_up(), &[("PS1 BIOS".into(), false)], true).1, "Needs PS1 BIOS. A brings it from your RomM");
        assert_eq!(verdict(&set_up(), &[("PS1 BIOS".into(), true)], false).1, "PS1 BIOS is there, but it isn't the right file");
    }

    #[test]
    fn an_xemu_without_its_files_is_not_ready() {
        let xemu = Lack::Nothing { id: "x".into(), preset: "xemu".into(), executable: "C:/e/xemu.exe".into(), name: "xemu".into(),
            bios_folder: None, arguments: Vec::new(), core: None };
        let gaps = [("the Xbox boot ROM (mcpx_1.0.bin)".to_string(), false)];
        assert_eq!(verdict(&xemu, &gaps, from_romm(&xemu, true)), ("bios", "Needs the Xbox boot ROM (mcpx_1.0.bin)".to_string()));
        assert!(from_romm(&set_up(), true) && !from_romm(&set_up(), false));
    }

    #[test]
    fn only_required_bios_that_isnt_verified_counts() {
        let status = json!({"requirements": [
            {"label": "PS2 BIOS", "need": "required", "validation": "missing", "found": false},
            {"label": "Optional", "need": "optional", "validation": "missing", "found": false},
            {"label": "Checked", "need": "required", "validation": "verified", "found": true},
            {"label": "By name", "need": "required", "validation": "candidate", "found": true},
            {"label": "Wrong", "need": "required", "validation": "missing", "found": true},
        ]});
        assert_eq!(bios_gaps(&status), vec![("PS2 BIOS".to_string(), false), ("Wrong".to_string(), true)]);
        assert!(bios_gaps(&json!({})).is_empty());
    }

    #[test]
    fn sega_cd_needs_one_region() {
        let region = |name: &str, validation: &str, found: bool|
            json!({"label": format!("Sega CD BIOS ({name})"), "need": "conditional", "validation": validation, "found": found});
        let none = json!({"requirements": [region("Europe", "missing", false), region("North America", "missing", false)]});
        assert_eq!(bios_gaps(&none), vec![("Sega CD BIOS".to_string(), false)]);
        assert_eq!(verdict(&set_up(), &bios_gaps(&none), true).1, "Needs Sega CD BIOS. A brings it from your RomM");
        let one = json!({"requirements": [region("Europe", "missing", false), region("North America", "candidate", true)]});
        assert!(bios_gaps(&one).is_empty());
        // Other files that only some games need stay out of the row.
        assert!(bios_gaps(&json!({"requirements": [{"label": "Famicom Disk System BIOS", "need": "conditional", "validation": "missing"}]})).is_empty());
    }
}
