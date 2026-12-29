//! Core 3.3.0: xemu's picture and controllers for each launch, kept for an original Xbox that still plays with xemu. Aster
//! 1.1 removed this file with xemu (xbased plays the original Xbox there); in Core nothing moves to xbased by itself, so a
//! setup made with xemu keeps working as it did (eternal/aster_guards.rs `XBOX_MOVES_BY_ITSELF`). New setups get xbased.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::MutexGuard;

use serde::{Deserialize, Serialize};
use toml_edit::{DocumentMut, Item};

use super::{managed_binary_running, managed_emulator_root, rom_discovery::plain_path, GraphicsPreference, GraphicsPreset, VideoCleanup};
use crate::emulator_bios::{read_firmware_config, store_firmware_config, table_at, write_emulator_config, BIOS_IMPORT};

const CONFIG: &str = "xemu.toml";
const SESSION: &str = ".aster-game-graphics.json";
const CONFIG_ERROR: &str = "Could not apply the Xbox graphics settings";

/// Core 3.3.0: no welcome screen at the first start once the system files xemu names are all there (Aster's firmware reader
/// for xemu checked their contents too; it left with xemu).
fn skip_welcome(root: &Path, document: &mut DocumentMut) -> bool {
    let general = document.get("general").and_then(Item::as_table_like);
    if general.and_then(|table| table.get("show_welcome")).is_some() { return false; }
    let files = document.get("sys").and_then(Item::as_table_like).and_then(|sys| sys.get("files")).and_then(Item::as_table_like);
    let ready = files.is_some_and(|files| ["bootrom_path", "flashrom_path", "hdd_path"].iter().all(|key|
        files.get(key).and_then(Item::as_str).is_some_and(|path| !path.is_empty() && root.join(path).is_file())));
    if !ready { return false; }
    let Some(general) = table_at(document.as_table_mut(), "general") else { return false };
    general.insert("show_welcome", toml_edit::value(false));
    true
}

/// Core 3.4.0 ("emulator update prompts", his 26 Dec "Yes, add both"): Core's own xemu never asks to update itself; Core
/// keeps it up to date. The key is xemu's own (config_spec.yml: general.updates.check, a bool, true by default).
fn quiet_updates(document: &mut DocumentMut) -> bool {
    let now = document.get("general").and_then(Item::as_table_like).and_then(|general| general.get("updates"))
        .and_then(Item::as_table_like).and_then(|updates| updates.get("check")).and_then(Item::as_bool);
    if now == Some(false) { return false; }
    let Some(general) = table_at(document.as_table_mut(), "general") else { return false };
    let Some(updates) = table_at(general, "updates") else { return false };
    updates.insert("check", toml_edit::value(false));
    crate::log::info("[core:emu] xemu: its own update check is off (Core keeps it up to date)");
    true
}

#[derive(Clone, PartialEq, Deserialize, Serialize)]
struct VideoSettings {
    scale: Option<i64>,
    aspect: Option<String>,
    exclusive: Option<bool>,
}

#[derive(Deserialize, Serialize)]
struct VideoSession {
    before: VideoSettings,
    applied: VideoSettings,
}

fn missing(path: &Path) -> bool {
    fs::symlink_metadata(path).is_err_and(|error| error.kind() == ErrorKind::NotFound)
}

pub(super) fn native_configuration<'a>(mut args: impl Iterator<Item = &'a str>) -> bool {
    args.any(|arg| arg == "-config_path")
}

pub(super) fn managed(binary: &Path) -> Option<PathBuf> {
    managed_emulator_root(binary, "xemu", "xemu.exe")?;
    let root = crate::emulator_portable::directory().join("xemu");
    let config = root.join(CONFIG);
    (root.ancestors().all(plain_path) && plain_path(binary) && plain_path(&config) && config.is_file()).then_some(root)
}

pub(crate) fn prepare(
    binary: &Path, args: &[String], preference: Option<GraphicsPreference>, monitor: Option<(u32, u32)>, native: &super::Overrides,
) -> Result<(Option<MutexGuard<'static, ()>>, Option<VideoCleanup>), &'static str> {
    let Some(root) = managed(binary) else { return Ok((None, None)); };
    let guard = lock(binary)?;
    if let Some(position) = args.iter().position(|arg| arg == "-config_path") {
        let managed_config = root.join(CONFIG).canonicalize().map_err(|_| CONFIG_ERROR)?;
        let separate_config = args.get(position + 1).is_some_and(|path| {
            root.join(path).canonicalize().is_ok_and(|config| config != managed_config && config.is_file())
        });
        if !separate_config { restore_profile(&root)?; }
        return Ok((Some(guard), None));
    }
    restore_profile(&root)?;
    if let Err(error) = assign_pads(&root, &crate::guide::connected_pad_guids(), native) {
        crate::log::warn(&format!("xemu pads: {error}"));
    }
    let temporary = match update_profile(&root, preference, monitor, native) {
        Ok(written) => written,
        Err(error) => {
            crate::log::warn(&format!("xemu: {error}"));
            restore_profile(&root)?;
            false
        }
    };
    let cleanup = temporary.then(|| {
        let binary = binary.to_owned();
        Box::new(move || {
            if let Err(error) = prepare_setup(&binary) {
                crate::log::warn(&format!("xemu: {error}"));
            }
        }) as VideoCleanup
    });
    Ok((Some(guard), cleanup))
}

fn lock(binary: &Path) -> Result<MutexGuard<'static, ()>, &'static str> {
    let guard = BIOS_IMPORT.lock().map_err(|_| CONFIG_ERROR)?;
    if managed_binary_running(binary).map_err(|_| CONFIG_ERROR)? {
        return Err("Close the running Xbox game before starting another one");
    }
    Ok(guard)
}

pub(crate) fn prepare_setup(binary: &Path) -> Result<Option<MutexGuard<'static, ()>>, &'static str> {
    let Some(root) = managed(binary) else { return Ok(None); };
    let guard = lock(binary)?;
    restore_profile(&root)?;
    Ok(Some(guard))
}

fn config_item<'a>(document: &'a DocumentMut, group: &str, key: &str) -> Option<&'a Item> {
    document.get("display")?.as_table_like()?.get(group)?.as_table_like()?.get(key)
}

fn read_video(document: &DocumentMut) -> Result<VideoSettings, &'static str> {
    let scale = config_item(document, "quality", "surface_scale")
        .map(|value| value.as_integer().ok_or(CONFIG_ERROR)).transpose()?;
    let aspect = config_item(document, "ui", "aspect_ratio")
        .map(|value| value.as_str().map(str::to_owned).ok_or(CONFIG_ERROR)).transpose()?;
    let exclusive = config_item(document, "window", "fullscreen_exclusive")
        .map(|value| value.as_bool().ok_or(CONFIG_ERROR)).transpose()?;
    Ok(VideoSettings { scale, aspect, exclusive })
}

fn write_video(document: &mut DocumentMut, current: &VideoSettings, next: &VideoSettings) -> Result<(), &'static str> {
    for (group, key, value, changed) in [
        ("quality", "surface_scale", next.scale.map(toml_edit::value), current.scale != next.scale),
        ("ui", "aspect_ratio", next.aspect.as_deref().map(toml_edit::value), current.aspect != next.aspect),
        ("window", "fullscreen_exclusive", next.exclusive.map(toml_edit::value), current.exclusive != next.exclusive),
    ] {
        if !changed { continue; }
        let display = table_at(document.as_table_mut(), "display").ok_or(CONFIG_ERROR)?;
        let settings = table_at(display, group).ok_or(CONFIG_ERROR)?;
        if let Some(value) = value {
            settings.insert(key, value);
        } else {
            settings.remove(key);
        }
    }
    Ok(())
}

fn update_profile(root: &Path, preference: Option<GraphicsPreference>, monitor: Option<(u32, u32)>, native: &super::Overrides) -> Result<bool, &'static str> {
    let config = root.join(CONFIG);
    let backup = root.join("xemu.toml.aster-original");
    if !plain_path(&config) || !missing(&backup) && (!plain_path(&backup) || !backup.is_file()) { return Err(CONFIG_ERROR); }
    let original = read_firmware_config(&config, CONFIG_ERROR)?.ok_or(CONFIG_ERROR)?;
    let mut document = original.parse::<DocumentMut>().map_err(|_| CONFIG_ERROR)?;
    let welcome_changed = skip_welcome(root, &mut document) | quiet_updates(&mut document); // 3.4.0: and no update prompt
    let before = read_video(&document)?;
    let mut applied = before.clone();
    if before.exclusive == Some(true) { applied.exclusive = Some(false); }
    if let Some(preference) = preference {
        let scale = match (preference.graphics, monitor) {
            (GraphicsPreset::Original, _) | (_, None) => 1,
            (_, Some((width, height))) => i64::from((width / 640).min(height / 480).clamp(1, 10)),
        };
        let aspect = if preference.widescreen { "16x9" } else { "auto" };
        if !native.has("display.quality", "surface_scale") && before.scale.unwrap_or(1) != scale { applied.scale = Some(scale); }
        if !native.has("display.ui", "aspect_ratio") && before.aspect.as_deref().unwrap_or("auto") != aspect { applied.aspect = Some(aspect.to_owned()); }
    }
    if before == applied {
        if welcome_changed {
            store_firmware_config(&config, Some(&original), &document.to_string(), CONFIG_ERROR)?;
        }
        return Ok(false);
    }
    write_video(&mut document, &before, &applied)?;
    let text = serde_json::to_string(&VideoSession { before, applied }).map_err(|_| CONFIG_ERROR)?;
    write_emulator_config(&root.join(SESSION), None, &text, CONFIG_ERROR)?;
    store_firmware_config(&config, Some(&original), &document.to_string(), CONFIG_ERROR)?;
    Ok(true)
}

/// Andrea, 17 Dec: every emulator gets the connected pads as players, in connection order: the first pad is
/// player 1, the next player 2; when one goes, the others move up. xemu reads pads through SDL 3 like Aster
/// (Xbox pads through SDL's own XInput support), so a pad's GUID is the same string in both. Ports without a
/// pad are left free: xemu puts a pad connected during play on the first free port. A port bound in the
/// emulator's settings in Aster stays as chosen.
fn pad_ports(document: &mut DocumentMut, pads: &[[u8; 16]], native: &super::Overrides) -> Result<bool, &'static str> {
    let input = table_at(document.as_table_mut(), "input").ok_or(CONFIG_ERROR)?;
    let bindings = table_at(input, "bindings").ok_or(CONFIG_ERROR)?;
    let mut changed = false;
    for port in 1..=4usize {
        let key = format!("port{port}");
        if native.has("input.bindings", &key) { continue; }
        let wanted = pads.get(port - 1).map(|guid| guid.iter().map(|byte| format!("{byte:02x}")).collect::<String>());
        let current = bindings.get(&key).and_then(Item::as_str).map(str::to_owned);
        if current == wanted { continue; }
        changed = true;
        match wanted {
            Some(guid) => {
                bindings.insert(&key, toml_edit::value(guid));
                let driver = format!("{key}_driver");
                if bindings.get(&driver).and_then(Item::as_str).is_none() {
                    bindings.insert(&driver, toml_edit::value("usb-xbox-gamepad"));
                }
            }
            None => { bindings.remove(&key); }
        }
    }
    Ok(changed)
}

fn assign_pads(root: &Path, pads: &[[u8; 16]], native: &super::Overrides) -> Result<(), &'static str> {
    let config = root.join(CONFIG);
    let original = read_firmware_config(&config, CONFIG_ERROR)?.ok_or(CONFIG_ERROR)?;
    let mut document = original.parse::<DocumentMut>().map_err(|_| CONFIG_ERROR)?;
    if pad_ports(&mut document, pads, native)? {
        store_firmware_config(&config, Some(&original), &document.to_string(), CONFIG_ERROR)?;
    }
    Ok(())
}

fn restore_owned<T: PartialEq>(current: Option<T>, applied: &Option<T>, before: Option<T>, default: T) -> Option<T> {
    // xemu's serializer omits native defaults even when Aster wrote them explicitly.
    if &before != applied && current.as_ref().unwrap_or(&default) == applied.as_ref().unwrap_or(&default) {
        before
    } else {
        current
    }
}

fn restore_profile(root: &Path) -> Result<(), &'static str> {
    let journal = root.join(SESSION);
    if missing(&journal) { return Ok(()); }
    let config = root.join(CONFIG);
    if !plain_path(&journal) || !journal.is_file() || !plain_path(&config) || !config.is_file() { return Err(CONFIG_ERROR); }
    let saved = read_firmware_config(&journal, CONFIG_ERROR)?.ok_or(CONFIG_ERROR)?;
    let VideoSession { before, applied } = serde_json::from_str(&saved).map_err(|_| CONFIG_ERROR)?;
    let original = read_firmware_config(&config, CONFIG_ERROR)?.ok_or(CONFIG_ERROR)?;
    let mut document = original.parse::<DocumentMut>().map_err(|_| CONFIG_ERROR)?;
    let current = read_video(&document)?;
    let next = VideoSettings {
        scale: restore_owned(current.scale, &applied.scale, before.scale, 1),
        aspect: restore_owned(current.aspect.clone(), &applied.aspect, before.aspect, "auto".to_owned()),
        exclusive: restore_owned(current.exclusive, &applied.exclusive, before.exclusive, false),
    };
    if current != next {
        write_video(&mut document, &current, &next)?;
        write_emulator_config(&config, Some(&original), &document.to_string(), CONFIG_ERROR)?;
    }
    fs::remove_file(journal).map_err(|_| CONFIG_ERROR)
}

#[cfg(test)]
mod core_update_tests {
    use super::*;

    #[test]
    fn core_s_xemu_never_asks_to_update_itself() {
        let mut document = "[general]\nshow_welcome = false\n".parse::<DocumentMut>().unwrap();
        assert!(quiet_updates(&mut document));
        assert_eq!(document["general"]["updates"]["check"].as_bool(), Some(false));
        assert!(!quiet_updates(&mut document), "already off: nothing changes");
        let mut on = "[general.updates]\ncheck = true\n".parse::<DocumentMut>().unwrap();
        assert!(quiet_updates(&mut on));
        assert_eq!(on["general"]["updates"]["check"].as_bool(), Some(false));
    }
}
