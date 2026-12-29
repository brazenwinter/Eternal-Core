//! Core 3.4.0 (his 26 Dec "Duckstation prompted update behind warp and got stuck since I couldn't see it", "Yes, add both"):
//! the emulators Core manages never ask to update themselves; Core keeps them up to date. Before each launch of Core's own
//! copy, its update check is switched off in its own settings file, which also covers copies installed before 3.4.0. Cemu was
//! already done (emulator_audio.rs CEMU_DEFAULT); Dolphin is told on its command line (emulators.rs); xemu in xemu.toml
//! (xemu_video.rs quiet_updates). Xenia Canary has no update check of its own. Eden's source couldn't be read from here, so
//! Eden isn't covered yet. A file that isn't there yet is left for the emulator to make.

use std::path::{Path, PathBuf};

/// The settings file and the keys that switch the update check off, by emulator, under its folder in Core's Emulators.
fn quiet_keys(preset: &str) -> Option<(&'static str, &'static [(&'static str, &'static str, &'static str)])> {
    Some(match preset {
        "duckstation" => ("settings.ini", &[("AutoUpdater", "CheckAtStartup", "false")]),
        "pcsx2" => ("inis/PCSX2.ini", &[("AutoUpdater", "CheckAtStartup", "false")]),
        "ppsspp" => ("memstick/PSP/SYSTEM/ppsspp.ini", &[("General", "CheckForNewVersion", "False")]),
        // Checked against their source (27 Dec, second round): Azahar reads it in [Miscellaneous] (citra_qt config.cpp
        // ReadMiscellaneousValues, UISettings check_for_update_on_start); RPCS3's is [Meta] checkUpdateStart (gui_settings.h
        // m_check_upd_start, "true" / "false" / "auto" / "background").
        "azahar" => ("user/config/qt-config.ini", &[("Miscellaneous", "check_for_update_on_start\\default", "false"), ("Miscellaneous", "check_for_update_on_start", "false")]),
        "rpcs3" => ("GuiConfigs/CurrentSettings.ini", &[("Meta", "checkUpdateStart", "false")]),
        _ => return None,
    })
}

/// Pure: the file's text with the update check off, or None when it already is (or the text can't be changed safely).
pub fn quieted(text: &str, keys: &[(&str, &str, &str)]) -> Option<String> {
    let mut next = text.to_owned();
    for (group, key, value) in keys {
        if crate::emulators::emulator_ini::optional_windows_value(&next, group, key).flatten()
            .is_some_and(|now| now.trim().eq_ignore_ascii_case(value)) { continue; }
        crate::emulators::emulator_ini::set_or_add_windows(&mut next, group, key, value)?;
    }
    (next != text).then_some(next)
}

fn file_for(preset: &str) -> Option<(PathBuf, &'static [(&'static str, &'static str, &'static str)])> {
    let (relative, keys) = quiet_keys(preset)?;
    Some((crate::emulator_portable::directory().join(preset).join(relative), keys))
}

/// Before a launch of Core's own copy of `preset`: its update check off. Never fails the launch.
pub fn quiet(preset: &str) {
    let Some((file, keys)) = file_for(preset) else { return };
    if !file.is_file() { return; }
    let original = match std::fs::read_to_string(&file) { Ok(text) => text, Err(_) => return };
    if original.trim().is_empty() { return; } // never write over a file the emulator is still making
    let Some(next) = quieted(&original, keys) else { return };
    match crate::emulator_bios::write_emulator_config(&file, Some(&original), &next, "Couldn't switch the emulator's update check off") {
        Ok(_) => crate::log::info(&format!("[core:emu] {preset}: its own update check is off (Core keeps it up to date)")),
        Err(error) => crate::log::warn(&format!("[core:emu] {preset}: {error} ({})", display(&file))),
    }
}

fn display(path: &Path) -> String { path.display().to_string() }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_update_check_is_switched_off_once() {
        let keys = quiet_keys("duckstation").unwrap().1;
        let next = quieted("[Main]\r\nSetupWizardIncomplete = false\r\n", keys).unwrap();
        assert!(next.contains("[AutoUpdater]") && next.contains("CheckAtStartup = false"));
        assert_eq!(quieted(&next, keys), None, "already off: nothing written");
        let on = "[AutoUpdater]\nCheckAtStartup = true\n";
        let off = quieted(on, keys).unwrap();
        assert!(off.contains("CheckAtStartup = false") && !off.contains("true"));
        assert!(quiet_keys("cemu").is_none(), "Cemu's own setting was already written");
        // The keys their own source reads (Azahar: [Miscellaneous]; RPCS3: [Meta] checkUpdateStart).
        assert_eq!(quiet_keys("azahar").unwrap().1[1], ("Miscellaneous", "check_for_update_on_start", "false"));
        assert_eq!(quiet_keys("rpcs3").unwrap().1, &[("Meta", "checkUpdateStart", "false")]);
    }
}
