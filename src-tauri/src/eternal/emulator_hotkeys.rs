//! Core 1.4.0: one shortcut scheme for every emulator (board T13Emu, signed off 20 Dec) and the actions of
//! Core's in-game menu for emulated games.
//!
//! The scheme, written into each emulator's own settings: hold Select (View on an Xbox pad) and press
//! R1 save state, L1 load state, R2 fast-forward (held), L2 rewind (held), right and left on the D-pad change the
//! slot. No quit combo: a game closes from Core's menu. Beside the pad chords Core writes keyboard keys it alone
//! presses for the menu's rows (F2 save, F4 load, F6 and F7 the slot, F8 screenshot, F9 fast-forward, F3 rewind);
//! RetroArch gets its local command port instead, since a pad hotkey-enable button also gates its keyboard keys.
//!
//! Declared inside emulators.rs (one `#[path]` line, a Core hotspot) to read the saved emulator profiles and the
//! settings folder Aster already knows for each emulator. Only files that exist are changed (an emulator writes
//! its settings the first time it runs), never while the emulator runs, and the first change keeps a copy of
//! the file beside it (`<file>.core-backup`).

use super::*;

/// How the scheme stands in one emulator, for Settings › Emulation › Shortcuts.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    pub id: String,
    pub preset: String,
    pub name: String,
    /// applied | partly | unsupported | waiting | running
    pub state: &'static str,
    pub detail: String,
}

const KEYS: [(&str, &str); 7] = [("save", "F2"), ("load", "F4"), ("previous", "F6"), ("next", "F7"),
    ("screenshot", "F8"), ("fastForward", "F9"), ("rewind", "F3")];

fn key(action: &str) -> &'static str { KEYS.iter().find(|(name, _)| *name == action).map_or("F2", |(_, key)| key) }

/// Replaces every line of `key` in `[section]` with one line per value (repeated keys are how DuckStation and
/// PCSX2 keep a second binding), adding the section at the end when it's missing.
fn set_ini(text: &mut String, section: &str, key: &str, values: &[&str]) {
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let lines: Vec<String> = text.lines().map(str::to_owned).collect();
    let mut out: Vec<String> = Vec::with_capacity(lines.len() + values.len() + 2);
    let mut inside = false;
    let mut seen = false;
    let mut written = false;
    let write = |out: &mut Vec<String>| for value in values { out.push(format!("{key} = {value}")); };
    for line in lines {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            if inside && !written { write(&mut out); written = true; }
            inside = trimmed[1..trimmed.len() - 1].trim().eq_ignore_ascii_case(section);
            seen |= inside;
            out.push(line);
            continue;
        }
        if inside && trimmed.split_once('=').is_some_and(|(name, _)| name.trim().eq_ignore_ascii_case(key)) {
            if !written { write(&mut out); written = true; }
            continue;
        }
        out.push(line);
    }
    if inside && !written { write(&mut out); written = true; }
    if !seen {
        if out.last().is_some_and(|line| !line.trim().is_empty()) { out.push(String::new()); }
        out.push(format!("[{section}]"));
        write(&mut out);
    }
    let _ = written;
    *text = out.join(newline);
    text.push_str(newline);
}

/// RetroArch's `key = "value"` lines.
fn set_cfg(text: &mut String, key: &str, value: &str) {
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let line = format!("{key} = \"{value}\"");
    let mut found = false;
    let mut out: Vec<String> = text.lines().map(|existing| {
        if existing.split_once('=').is_some_and(|(name, _)| name.trim() == key) { found = true; line.clone() } else { existing.to_owned() }
    }).collect();
    if !found { out.push(line); }
    *text = out.join(newline);
    text.push_str(newline);
}

fn first_existing(paths: Vec<PathBuf>) -> Option<PathBuf> { paths.into_iter().find(|path| path.is_file()) }

/// The settings file the scheme goes into, when the emulator has made it.
fn config_file(app: &AppHandle, profile: &Profile) -> Option<PathBuf> {
    let binary = Path::new(&profile.executable);
    let folder = binary.parent()?.to_path_buf();
    let root = native_settings::configuration_root(profile, binary);
    // 3.2.0: both Documents folders (Windows' known one, which OneDrive may have moved, then %USERPROFILE%\Documents);
    // the first settings file that exists is the one the emulator uses.
    let documents = crate::eternal::core_folders::documents_candidates();
    let _ = app;
    let roaming = std::env::var_os("APPDATA").map(PathBuf::from);
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let args = || profile.arguments.iter().map(String::as_str);
    match profile.preset.as_str() {
        "retroarch" if !retroarch_uses_explicit_profile(args()) => first_existing(vec![folder.join("retroarch.cfg")]),
        "duckstation" => first_existing(match root {
            Some(root) => vec![root.join("settings.ini")],
            None => local.map(|dir| dir.join("DuckStation")).into_iter().chain(documents.iter().map(|dir| dir.join("DuckStation")))
                .map(|dir| dir.join("settings.ini")).collect(),
        }),
        "pcsx2" => first_existing(match root {
            Some(root) => vec![root.join("inis").join("PCSX2.ini")],
            None => documents.into_iter().map(|dir| dir.join("PCSX2").join("inis").join("PCSX2.ini")).collect(),
        }),
        "ppsspp" => first_existing(match root {
            Some(root) => vec![root.join("memstick").join("PSP").join("SYSTEM").join("controls.ini"), root.join("PSP").join("SYSTEM").join("controls.ini")],
            None => documents.into_iter().map(|dir| dir.join("PPSSPP").join("PSP").join("SYSTEM").join("controls.ini")).collect(),
        }),
        "dolphin" if !dolphin_uses_explicit_profile(args()) => first_existing(match root {
            Some(root) => vec![root.join("User").join("Config").join("Hotkeys.ini")],
            None => roaming.map(|dir| dir.join("Dolphin Emulator")).into_iter().chain(documents.iter().map(|dir| dir.join("Dolphin Emulator")))
                .map(|dir| dir.join("Config").join("Hotkeys.ini")).collect(),
        }),
        _ => None,
    }
}

/// What the scheme covers in each emulator Core writes it for: (supported, what's missing).
fn coverage(preset: &str) -> Option<(bool, &'static str)> {
    match preset {
        "retroarch" | "duckstation" => Some((true, "")),
        "ppsspp" => Some((true, "Rewind works once PPSSPP's rewind snapshots are on")),
        "pcsx2" => Some((false, "PCSX2 has no rewind")),
        "dolphin" => Some((false, "Dolphin has no rewind")),
        _ => None,
    }
}

fn scheme(preset: &str, text: &mut String) {
    let sdl = |button: &str| format!("SDL-0/Back & SDL-0/{button}");
    let keyboard = |action: &str| format!("Keyboard/{}", key(action));
    match preset {
        "retroarch" => {
            // The XInput driver's numbers: Back 6, LB 4, RB 5; triggers are axes 4 and 5.
            for (name, value) in [("input_enable_hotkey_btn", "6"), ("input_save_state_btn", "5"), ("input_load_state_btn", "4"),
                ("input_state_slot_increase_btn", "h0right"), ("input_state_slot_decrease_btn", "h0left"),
                ("input_hold_fast_forward_axis", "+5"), ("input_rewind_axis", "+4"), ("input_exit_emulator_btn", "nul"),
                ("input_menu_toggle_gamepad_combo", "0"), ("rewind_enable", "true"),
                ("network_cmd_enable", "true"), ("network_cmd_port", "55355")] {
                set_cfg(text, name, value);
            }
        }
        "duckstation" | "pcsx2" => {
            let ds = preset == "duckstation";
            let rows: [(&str, Vec<String>); 7] = [
                (if ds { "SaveSelectedSaveState" } else { "SaveStateToSlot" }, vec![sdl("RightShoulder"), keyboard("save")]),
                (if ds { "LoadSelectedSaveState" } else { "LoadStateFromSlot" }, vec![sdl("LeftShoulder"), keyboard("load")]),
                (if ds { "SelectNextSaveStateSlot" } else { "NextSaveStateSlot" }, vec![sdl("DPadRight"), keyboard("next")]),
                (if ds { "SelectPreviousSaveStateSlot" } else { "PreviousSaveStateSlot" }, vec![sdl("DPadLeft"), keyboard("previous")]),
                (if ds { "FastForward" } else { "HoldTurbo" }, vec![sdl("+RightTrigger")]),
                (if ds { "ToggleFastForward" } else { "ToggleTurbo" }, vec![keyboard("fastForward")]),
                ("Screenshot", vec![keyboard("screenshot")]),
            ];
            for (name, values) in &rows {
                set_ini(text, "Hotkeys", name, &values.iter().map(String::as_str).collect::<Vec<_>>());
            }
            if ds { set_ini(text, "Hotkeys", "Rewind", &[&sdl("+LeftTrigger"), &keyboard("rewind")]); }
            // Core 3.1.0 (emulation item 10): Change disc presses these for a game started from its disc list (disc_change.rs).
            if ds {
                set_ini(text, "Hotkeys", "SwitchToNextDisc", &["Keyboard/PageDown"]);
                set_ini(text, "Hotkeys", "SwitchToPreviousDisc", &["Keyboard/PageUp"]);
            }
        }
        "ppsspp" => {
            // Device 1 is the keyboard, 10 the first pad (Android key codes): Select 109, L1 102, R1 103, L2 104,
            // R2 105, D-pad left 21 and right 22; F2 is 132. A colon joins a combination.
            let pad = |code: u32| format!("10-109:10-{code}");
            let f = |action: &str| format!("1-{}", 130 + key(action)[1..].parse::<u32>().unwrap_or(2));
            for (name, value) in [("Save State", format!("{},{}", f("save"), pad(103))), ("Load State", format!("{},{}", f("load"), pad(102))),
                ("Next Slot", format!("{},{}", f("next"), pad(22))), ("Fast-forward", format!("{},{}", f("fastForward"), pad(105))),
                ("Rewind", format!("{},{}", f("rewind"), pad(104))), ("Screenshot", f("screenshot"))] {
                set_ini(text, "ControlMapping", name, &[&value]);
            }
        }
        "dolphin" => {
            let both = |button: &str, action: &str| format!("@(Back+`{button}`) | `DInput/0/Keyboard Mouse:{}`", key(action));
            set_ini(text, "Hotkeys", "Device", &["XInput/0/Gamepad"]);
            for (name, value) in [("Save State/Save to Selected Slot", both("Shoulder R", "save")),
                ("Load State/Load from Selected Slot", both("Shoulder L", "load")),
                ("Other State Hotkeys/Increase Selected State Slot", both("Pad E", "next")),
                ("Other State Hotkeys/Decrease Selected State Slot", both("Pad W", "previous")),
                ("Emulation Speed/Disable Emulation Speed Limit", both("Trigger R", "fastForward")),
                ("General/Take Screenshot", format!("`DInput/0/Keyboard Mouse:{}`", key("screenshot")))] {
                set_ini(text, "Hotkeys", name, &[&value]);
            }
        }
        _ => {}
    }
}

fn running(executable: &str) -> bool {
    Path::new(executable).file_name().and_then(|name| name.to_str()).is_some_and(crate::eternal::procs::running)
}

/// Writes (or only checks, with `apply` false) the scheme in every emulator set up in Aster.
pub(crate) fn apply(app: &AppHandle, apply: bool) -> Vec<Status> {
    let settings = app.state::<AppState>().user.lock().unwrap().settings.clone();
    let mut seen = HashSet::new();
    saved_profiles(&settings).into_iter().filter(|profile| !profile.executable.is_empty() && seen.insert(profile.executable.to_lowercase()))
        .map(|profile| {
            let status = |state: &'static str, detail: &str| Status { id: profile.id.clone(), preset: profile.preset.clone(),
                name: if profile.name.trim().is_empty() { profile.preset.clone() } else { profile.name.clone() }, state, detail: detail.to_owned() };
            let Some((full, missing)) = coverage(&profile.preset) else {
                return status("unsupported", "No shortcuts Core can set here");
            };
            let Some(path) = config_file(app, &profile) else {
                return status("waiting", "Open it once so it makes its settings, then Core sets the shortcuts");
            };
            let Ok(before) = fs::read_to_string(&path) else { return status("waiting", "Core couldn't read its settings") };
            let mut text = before.clone();
            scheme(&profile.preset, &mut text);
            let state = if full { "applied" } else { "partly" };
            if text == before { return status(state, missing); }
            if !apply { return status("waiting", "Not set yet"); }
            if running(&profile.executable) { return status("running", "Close it and Core sets the shortcuts"); }
            let backup = path.with_extension(format!("{}.core-backup", path.extension().and_then(|ext| ext.to_str()).unwrap_or("ini")));
            if !backup.exists() { let _ = fs::copy(&path, &backup); }
            let temporary = path.with_extension("core-tmp");
            if fs::write(&temporary, &text).and_then(|_| fs::rename(&temporary, &path)).is_err() {
                let _ = fs::remove_file(&temporary);
                return status("waiting", "Core couldn't save its settings");
            }
            crate::log::info(&format!("[core] emulator shortcuts: set for {}", profile.preset));
            status(state, missing)
        }).collect()
}

/// The executable of a process, for matching the window in front to an emulator.
#[cfg(windows)]
fn executable_of(pid: u32) -> Option<String> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION};
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() { return None; }
        let mut buffer = [0u16; 1024];
        let mut size = buffer.len() as u32;
        let ok = QueryFullProcessImageNameW(process, 0, buffer.as_mut_ptr(), &mut size) != 0;
        CloseHandle(process);
        ok.then(|| String::from_utf16_lossy(&buffer[..size as usize]))
    }
}
#[cfg(not(windows))]
fn executable_of(_pid: u32) -> Option<String> { None }

/// The set-up emulator whose process `pid` is, by its program.
fn emulator_of(settings: &Settings, pid: u32) -> Option<Profile> {
    let exe = executable_of(pid)?.to_lowercase();
    let exe = exe.trim_start_matches(r"\\?\");
    saved_profiles(settings).into_iter().find(|profile| {
        let saved = crate::library::real_path(&profile.executable).to_lowercase();
        !saved.is_empty() && saved.trim_start_matches(r"\\?\") == exe
    })
}

/// Save before close (eternal/emu_save.rs): the key that saves a state in the emulator running as `pid`, when
/// Core's scheme is on and already written into that emulator's settings (it moves saving to F2 there, so the
/// emulator's own default key may no longer save). None: the emulator's default key still applies.
pub(crate) fn scheme_save_key(app: &AppHandle, pid: u32) -> Option<u16> {
    let state = app.try_state::<AppState>()?;
    let settings = state.user.lock().unwrap().settings.clone();
    let on = settings.aster.as_ref().and_then(|aster| aster.get("eternal")).and_then(|eternal| eternal.get("emulatorHotkeys"))
        .and_then(serde_json::Value::as_bool).unwrap_or(true);
    if !on { return None; }
    let profile = emulator_of(&settings, pid)?;
    // RetroArch saves through its command port (which the scheme turns on), and its F2 is the same as before.
    if profile.preset == "retroarch" || coverage(&profile.preset).is_none() { return None; }
    let path = config_file(app, &profile)?;
    let before = fs::read_to_string(&path).ok()?;
    let mut after = before.clone();
    scheme(&profile.preset, &mut after);
    if after != before { return None; } // not written yet: the emulator's own keys still stand
    let number: u16 = key("save").trim_start_matches('F').parse().ok()?;
    Some(0x6F + number) // VK_F1 is 0x70
}

/// Select + Start in a game (guide.rs asks): true while the window in front is an emulator set up in Aster
/// and the scheme is on, so Core's menu opens over it.
pub(crate) fn menu_chord_applies(app: &AppHandle) -> bool {
    let Some(pid) = crate::eternal::procs::foreground_pid() else { return false };
    if pid == std::process::id() { return false; }
    let Some(state) = app.try_state::<AppState>() else { return false };
    let settings = state.user.lock().unwrap().settings.clone();
    let on = settings.aster.as_ref().and_then(|aster| aster.get("eternal")).and_then(|eternal| eternal.get("emulatorHotkeys"))
        .and_then(serde_json::Value::as_bool).unwrap_or(true);
    on && emulator_of(&settings, pid).is_some()
}

#[cfg(windows)]
fn press(key: &str, hold: std::time::Duration) {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
        KEYEVENTF_SCANCODE, MAPVK_VK_TO_VSC};
    let number: u16 = key.trim_start_matches('F').parse().unwrap_or(2);
    let vk = 0x6F + number; // VK_F1 is 0x70
    // N0076 (Core 3.4.0): the scan code too, so emulators that read the keyboard through DirectInput (Dolphin) hear it.
    let scan = unsafe { MapVirtualKeyW(u32::from(vk), MAPVK_VK_TO_VSC) } as u16;
    let flags = |up: bool| (if up { KEYEVENTF_KEYUP } else { 0 }) | if scan != 0 { KEYEVENTF_SCANCODE } else { 0 };
    let event = |up: bool| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT {
        wVk: vk, wScan: scan, dwFlags: flags(up), time: 0, dwExtraInfo: 0 } } };
    unsafe {
        SendInput(1, &event(false), std::mem::size_of::<INPUT>() as i32);
        std::thread::sleep(hold);
        SendInput(1, &event(true), std::mem::size_of::<INPUT>() as i32);
    }
}
#[cfg(not(windows))]
fn press(_key: &str, _hold: std::time::Duration) {}

/// RetroArch's local command port (network_cmd_enable, written by the scheme).
fn retroarch_command(command: &str) -> Result<(), String> {
    let socket = std::net::UdpSocket::bind("127.0.0.1:0").map_err(|_| "RetroArch didn't answer")?;
    socket.send_to(command.as_bytes(), "127.0.0.1:55355").map(|_| ()).map_err(|_| "RetroArch didn't answer".into())
}

/// One row of Core's in-game menu, sent to the emulator in front once Core has given it the screen back:
/// save, load, next, previous, fastForward, rewind, screenshot.
/// Answers the notice Core shows for it, where the emulator's own stays off (RetroArch's, since 3.4.0).
pub(crate) fn action(app: &AppHandle, action: &str) -> Result<Option<&'static str>, String> {
    if !KEYS.iter().any(|(name, _)| *name == action) { return Err("Unknown action".into()); }
    let settings = app.state::<AppState>().user.lock().unwrap().settings.clone();
    // Core's panel has just given the window back; wait a moment for it to be in front.
    let mut profile = None;
    for _ in 0..20 {
        if let Some(pid) = crate::eternal::procs::foreground_pid().filter(|pid| *pid != std::process::id()) {
            profile = emulator_of(&settings, pid);
            if profile.is_some() { break; }
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    let profile = profile.ok_or("The emulator isn't in front")?;
    crate::log::info(&format!("[core] emulator menu: {action} in {}", profile.preset));
    if profile.preset == "retroarch" {
        let command = match action {
            "save" => "SAVE_STATE", "load" => "LOAD_STATE", "next" => "STATE_SLOT_PLUS", "previous" => "STATE_SLOT_MINUS",
            "fastForward" => "FAST_FORWARD", "screenshot" => "SCREENSHOT", _ => "REWIND",
        };
        if action == "rewind" {
            for _ in 0..30 { retroarch_command(command)?; std::thread::sleep(std::time::Duration::from_millis(50)); }
            return Ok(None);
        }
        retroarch_command(command)?;
        return Ok(retroarch_notice(action));
    }
    if coverage(&profile.preset).is_none() { return Err("This emulator has no shortcuts Core can press".into()); }
    if action == "rewind" && matches!(profile.preset.as_str(), "pcsx2" | "dolphin") { return Err("This emulator can't rewind".into()); }
    // N0075 (Core 3.4.0): PPSSPP and Dolphin fast-forward only while the key is held, so a menu press gave 80 ms of speed.
    if action == "fastForward" && matches!(profile.preset.as_str(), "ppsspp" | "dolphin") {
        return Err("This emulator fast-forwards only while its button is held in the game".into());
    }
    let hold = if action == "rewind" { 1500 } else { 80 };
    press(key(action), std::time::Duration::from_millis(hold));
    Ok(None)
}

/// Core 3.4.0: RetroArch's own notices are off for Core's launches, so Core says what a menu row did.
fn retroarch_notice(action: &str) -> Option<&'static str> {
    match action {
        "save" => Some("State saved"),
        "load" => Some("State loaded"),
        "next" => Some("Next save slot"),
        "previous" => Some("Previous save slot"),
        "screenshot" => Some("Screenshot taken"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ini_lines_are_replaced_in_their_section_only() {
        let mut text = "[Main]\nRewind = old\n[Hotkeys]\nRewind = Keyboard/X\nRewind = Keyboard/Y\nOther = 1\n".to_owned();
        set_ini(&mut text, "Hotkeys", "Rewind", &["SDL-0/Back & SDL-0/+LeftTrigger", "Keyboard/F3"]);
        assert_eq!(text, "[Main]\nRewind = old\n[Hotkeys]\nRewind = SDL-0/Back & SDL-0/+LeftTrigger\nRewind = Keyboard/F3\nOther = 1\n");
        let mut empty = "[Main]\nA = 1\n".to_owned();
        set_ini(&mut empty, "Hotkeys", "Screenshot", &["Keyboard/F8"]);
        assert_eq!(empty, "[Main]\nA = 1\n\n[Hotkeys]\nScreenshot = Keyboard/F8\n");
    }

    #[test]
    fn retroarch_lines_are_replaced_or_added() {
        let mut text = "video_fullscreen = \"true\"\r\ninput_save_state_btn = \"nul\"\r\n".to_owned();
        set_cfg(&mut text, "input_save_state_btn", "5");
        set_cfg(&mut text, "rewind_enable", "true");
        assert_eq!(text, "video_fullscreen = \"true\"\r\ninput_save_state_btn = \"5\"\r\nrewind_enable = \"true\"\r\n");
    }

    #[test]
    fn the_scheme_is_written_once() {
        let mut text = "[Hotkeys]\n".to_owned();
        scheme("duckstation", &mut text);
        let once = text.clone();
        scheme("duckstation", &mut text);
        assert_eq!(once, text);
        assert!(text.contains("SaveSelectedSaveState = SDL-0/Back & SDL-0/RightShoulder\nSaveSelectedSaveState = Keyboard/F2"));
        assert!(text.contains("SwitchToNextDisc = Keyboard/PageDown"));
    }
}
