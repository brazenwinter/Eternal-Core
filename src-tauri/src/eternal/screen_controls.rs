//! Core 3.3.0 (R3, board Tour32Screens): the TV and the monitor without a remote. One Control Center card, and Jarvis, run
//! both screens: the TV over the network with the pairing Core already has (eternal/lgtv.rs; the key stays in Credential
//! Manager and is never read here), the monitor over the display cable (DDC/CI, Windows' dxva2).
//!
//! - The TV: power (Turn on, Turn off, Screen off with the sound on), volume, mute, input, and picture mode and brightness
//!   where the TV allows them. Picture rows show only when the TV answers a read of its picture settings ("Core checks
//!   first"); a TV that refuses keeps them hidden, never a broken row.
//! - The monitor: the lower screen (two_screens.rs). Its rows show only after Core has checked that it answers over the cable
//!   (a read of its brightness, which changes nothing). Sleep by cable is offered only when the monitor lists the power
//!   states in its own capabilities, and if it then stops answering, Core wakes it at once and never offers it again: Core
//!   never powers it off by cable unless it can bring it back.
//!
//! Log prefix `[core:screens]`. Nothing here logs an address, a key or a certificate.

use serde::Serialize;
use serde_json::{json, Value};
use tauri::AppHandle;

use super::lgtv;

// ——— The TV ———

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TvInput { pub id: String, pub label: String, pub connected: bool }

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct TvState {
    /// A TV is set up in Settings and paired.
    pub paired: bool,
    /// It answered just now.
    pub reachable: bool,
    /// The TV's own word: "Active", "Screen Off", "Active Standby"…
    pub power: Option<String>,
    pub volume: Option<u32>,
    pub muted: Option<bool>,
    /// "HDMI_1" while an input shows.
    pub input: Option<String>,
    /// Core's input ("HDMI_1"), from Settings.
    pub core_input: Option<String>,
    pub inputs: Vec<TvInput>,
    pub picture_mode: Option<String>,
    pub brightness: Option<u32>,
    /// The TV answered a read of its picture settings: the picture rows can show.
    pub picture: bool,
    /// lgtv.rs's word when it didn't answer (unreachable, notPaired, certificateChanged…).
    pub outcome: Option<String>,
}

/// The TV as Core's settings keep it (no secrets).
fn tv(app: &AppHandle) -> Option<lgtv::Tv> {
    let value = super::two_screens::eternal_value(app, "lgtv")?;
    let tv: lgtv::Tv = serde_json::from_value(value).ok()?;
    (!tv.address.trim().is_empty()).then_some(tv)
}

/// Pure: "com.webos.app.hdmi2" (the app showing an input) as "HDMI_2".
pub fn input_of(app: &str) -> Option<String> {
    let digits = app.to_ascii_lowercase().strip_prefix("com.webos.app.hdmi")?.to_owned();
    digits.parse::<u8>().ok().filter(|n| (1..=4).contains(n)).map(|n| format!("HDMI_{n}"))
}

/// Pure: the volume answer, in either shape webOS gives it ({volume, muted} or {volumeStatus: {volume, muteStatus}}).
pub fn volume_of(payload: &Value) -> (Option<u32>, Option<bool>) {
    let status = payload.get("volumeStatus").unwrap_or(payload);
    let volume = status.get("volume").and_then(Value::as_u64).map(|v| v.min(100) as u32);
    let muted = status.get("muteStatus").or_else(|| status.get("muted")).or_else(|| status.get("mute")).and_then(Value::as_bool);
    (volume, muted)
}

/// Pure: the picture settings answer: mode and brightness (OLED Light on his C9: the `backlight` key).
pub fn picture_of(payload: &Value) -> (Option<String>, Option<u32>) {
    let settings = payload.get("settings").unwrap_or(payload);
    let mode = settings.get("pictureMode").and_then(Value::as_str).map(str::to_owned);
    let level = settings.get("backlight").and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok())))
        .map(|v| v.min(100) as u32);
    (mode, level)
}

/// Pure: the external inputs, in the TV's order.
pub fn inputs_of(payload: &Value) -> Vec<TvInput> {
    payload.get("devices").and_then(Value::as_array).map(|devices| devices.iter().filter_map(|device| {
        let id = device.get("id").and_then(Value::as_str)?.to_owned();
        let label = device.get("label").and_then(Value::as_str).filter(|label| !label.trim().is_empty()).unwrap_or(&id).to_owned();
        Some(TvInput { id, label, connected: device.get("connected").and_then(Value::as_bool).unwrap_or(true) })
    }).collect()).unwrap_or_default()
}

const POWER: &str = "ssap://com.webos.service.tvpower/power/getPowerState";
const VOLUME: &str = "ssap://audio/getVolume";
const INPUTS: &str = "ssap://tv/getExternalInputList";
const FRONT: &str = "ssap://com.webos.applicationManager/getForegroundAppInfo";
const PICTURE_READ: &str = "ssap://settings/getSystemSettings";

pub fn tv_state(app: &AppHandle) -> TvState {
    let Some(tv) = tv(app) else { return TvState::default() };
    let core_input = tv.input.as_deref().and_then(lgtv::normalize_input);
    if !lgtv::paired() { return TvState { core_input, outcome: Some("notPaired".into()), ..Default::default() }; }
    let picture_keys = json!({ "category": "picture", "keys": ["pictureMode", "backlight"] });
    match lgtv::ask(&tv, &[(POWER, None), (VOLUME, None), (INPUTS, None), (FRONT, None), (PICTURE_READ, Some(picture_keys))]) {
        Ok(answers) => {
            let power = answers[0].as_ref().and_then(|p| p.get("state")).and_then(Value::as_str).map(str::to_owned);
            let (volume, muted) = answers[1].as_ref().map(volume_of).unwrap_or((None, None));
            let inputs = answers[2].as_ref().map(inputs_of).unwrap_or_default();
            let input = answers[3].as_ref().and_then(|p| p.get("appId")).and_then(Value::as_str).and_then(input_of);
            let (picture_mode, brightness) = answers[4].as_ref().map(picture_of).unwrap_or((None, None));
            let picture = picture_mode.is_some() || brightness.is_some();
            TvState { paired: true, reachable: true, power, volume, muted, input, core_input, inputs, picture_mode, brightness, picture, outcome: None }
        }
        Err(stop) => TvState { paired: stop.outcome != "notPaired", core_input, outcome: Some(stop.outcome), ..Default::default() },
    }
}

/// One TV action from the card or Jarvis. `value`: the level (volume, brightness), the input id or the picture mode.
pub fn tv_do(app: &AppHandle, action: &str, value: Option<Value>) -> Result<TvState, String> {
    let tv = tv(app).ok_or("Set up the TV in Settings › Video first")?;
    let number = || value.as_ref().and_then(Value::as_i64);
    let text = || value.as_ref().and_then(Value::as_str).map(str::to_owned);
    let request: Option<(&str, Option<Value>, String)> = match action {
        "on" => {
            // The same wake Core uses when it starts (lgtv.rs): on, and on Core's input.
            let outcome = lgtv::wake(&tv);
            crate::log::info(&format!("[core:screens] TV: turn on asked ({})", outcome.outcome));
            // Core 3.3.0 (review): his own ask, on whatever the TV shows: Core's input, as the row says. The wake alone leaves a TV
            // on another input as it is, and without a remote nothing could bring Core back.
            let outcome = if outcome.outcome == "inUse" { lgtv::switch_now(&tv) } else { outcome };
            if outcome.outcome != "done" { return Err(outcome.outcome); }
            None
        }
        // Core 3.3.0 (review): never off when Core couldn't turn it on again.
        "off" if !lgtv::can_wake(&tv) => {
            crate::log::warn("[core:screens] TV: turn off refused: its network address isn't known, so Core couldn't turn it on again");
            return Err("noWake".into());
        }
        "off" => Some(("ssap://system/turnOff", None, "turned off".into())),
        "screenOff" => Some(("ssap://com.webos.service.tvpower/power/turnOffScreen", None, "screen off, sound on".into())),
        "screenOn" => Some(("ssap://com.webos.service.tvpower/power/turnOnScreen", None, "screen on".into())),
        "volume" => {
            let level = number().ok_or("No level")?.clamp(0, 100);
            Some(("ssap://audio/setVolume", Some(json!({ "volume": level })), format!("volume {level}")))
        }
        "mute" => {
            let mute = value.as_ref().and_then(Value::as_bool).ok_or("No choice")?;
            Some(("ssap://audio/setMute", Some(json!({ "mute": mute })), if mute { "muted".into() } else { "unmuted".into() }))
        }
        "input" => {
            let input = text().ok_or("No input")?;
            let input = lgtv::normalize_input(&input).unwrap_or(input);
            Some(("ssap://tv/switchInput", Some(json!({ "inputId": input })), format!("input {input}")))
        }
        "pictureMode" => {
            let mode = text().ok_or("No picture mode")?;
            Some(("ssap://settings/setSystemSettings", Some(json!({ "category": "picture", "settings": { "pictureMode": mode } })), format!("picture mode {mode}")))
        }
        "brightness" => {
            let level = number().ok_or("No level")?.clamp(0, 100);
            Some(("ssap://settings/setSystemSettings", Some(json!({ "category": "picture", "settings": { "backlight": level.to_string() } })), format!("brightness {level}")))
        }
        _ => return Err(format!("Unknown TV action {action}")),
    };
    if let Some((uri, payload, said)) = request {
        let answers = lgtv::ask(&tv, &[(uri, payload.clone())]).map_err(|stop| stop.outcome)?;
        let mut done = answers.first().and_then(|answer| answer.as_ref()).is_some_and(|answer| answer.get("returnValue").and_then(Value::as_bool) != Some(false));
        // webOS 4.5 and later want the screen-off request as active standby. Core 3.4.0: the screen-on request too,
        // so a screen turned off through the retry can always be turned back on.
        if !done && matches!(action, "screenOff" | "screenOn") {
            done = lgtv::ask(&tv, &[(uri, Some(json!({ "standbyMode": "active" })))]).ok()
                .and_then(|answers| answers.into_iter().next().flatten()).is_some();
        }
        crate::log::info(&format!("[core:screens] TV: {said} {}", if done { "done" } else { "refused by the TV" }));
        if !done { return Err("refused".into()); }
    }
    // The power off answer comes before the TV goes; reading it again would only wait.
    if action == "off" { return Ok(TvState { paired: true, power: Some("Off".into()), ..Default::default() }); }
    Ok(tv_state(app))
}

// ——— The monitor, over the display cable ———

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct MonitorState {
    /// A lower screen is on.
    pub present: bool,
    pub name: Option<String>,
    /// It answered a read over the cable: None until Core has looked.
    pub answers: Option<bool>,
    pub brightness: Option<u32>,
    pub brightness_max: Option<u32>,
    /// The input code it shows (VCP 0x60: 0x11 HDMI 1, 0x12 HDMI 2, 0x0F DisplayPort…).
    pub input: Option<u32>,
    pub inputs: Vec<(u32, String)>,
    /// Sleep by cable is safe to offer (its own capabilities list on and standby, and it came back when asked).
    pub can_sleep: bool,
    /// Core put it to sleep and will wake it when the dock or a game needs it.
    pub asleep: bool,
}

/// Pure: the input codes a monitor lists in its capabilities ("vcp(... 60(11 12 0F) ...)"), with their names.
pub fn inputs_from_caps(caps: &str) -> Vec<(u32, String)> {
    let lower = caps.to_ascii_lowercase();
    let Some(at) = find_code(&lower, "60") else { return Vec::new() };
    let rest = &lower[at + 2..];
    let Some(open) = rest.strip_prefix('(') else { return Vec::new() };
    let Some(close) = open.find(')') else { return Vec::new() };
    open[..close].split_whitespace().filter_map(|code| u32::from_str_radix(code, 16).ok()).map(|code| (code, input_name(code))).collect()
}

/// Pure: whether the capabilities list the power states on (01) and standby (04).
pub fn sleep_listed(caps: &str) -> bool {
    let lower = caps.to_ascii_lowercase();
    let Some(at) = find_code(&lower, "d6") else { return false };
    let rest = &lower[at + 2..];
    let Some(open) = rest.strip_prefix('(') else { return false };
    let Some(close) = open.find(')') else { return false };
    let codes: Vec<&str> = open[..close].split_whitespace().collect();
    codes.contains(&"01") && codes.contains(&"04")
}

/// The VCP code's place in the "vcp(...)" list: two hex digits on their own, followed by its value list.
fn find_code(caps: &str, code: &str) -> Option<usize> {
    let vcp = caps.find("vcp(")?;
    let bytes = caps.as_bytes();
    let mut from = vcp + 4;
    while let Some(found) = caps[from..].find(code) {
        let at = from + found;
        let before = at.checked_sub(1).map(|i| bytes[i]).unwrap_or(b' ');
        let after = bytes.get(at + 2).copied().unwrap_or(b' ');
        if (before == b' ' || before == b'(') && after == b'(' { return Some(at); }
        from = at + 2;
    }
    None
}

/// Pure: an input code's name, as monitors' menus say it.
pub fn input_name(code: u32) -> String {
    match code {
        0x01 => "VGA".into(), 0x02 => "VGA 2".into(), 0x03 => "DVI".into(), 0x04 => "DVI 2".into(),
        0x0F => "DisplayPort".into(), 0x10 => "DisplayPort 2".into(),
        0x11 => "HDMI 1".into(), 0x12 => "HDMI 2".into(), 0x13 => "HDMI 3".into(), 0x1B => "USB-C".into(),
        other => format!("Input {other:02X}"),
    }
}

#[cfg(windows)]
mod ddc {
    //! Windows' monitor configuration calls (dxva2.dll), declared here with plain types.
    use std::ffi::c_void;

    #[repr(C)]
    pub struct PhysicalMonitor { pub handle: *mut c_void, pub description: [u16; 128] }

    #[link(name = "dxva2", kind = "raw-dylib")]
    unsafe extern "system" {
        fn GetNumberOfPhysicalMonitorsFromHMONITOR(monitor: *mut c_void, count: *mut u32) -> i32;
        fn GetPhysicalMonitorsFromHMONITOR(monitor: *mut c_void, size: u32, array: *mut PhysicalMonitor) -> i32;
        fn DestroyPhysicalMonitors(size: u32, array: *const PhysicalMonitor) -> i32;
        fn GetVCPFeatureAndVCPFeatureReply(monitor: *mut c_void, code: u8, kind: *mut i32, current: *mut u32, maximum: *mut u32) -> i32;
        fn SetVCPFeature(monitor: *mut c_void, code: u8, value: u32) -> i32;
        fn GetCapabilitiesStringLength(monitor: *mut c_void, length: *mut u32) -> i32;
        fn CapabilitiesRequestAndCapabilitiesReply(monitor: *mut c_void, text: *mut u8, length: u32) -> i32;
    }

    /// The physical monitors behind one Windows screen; closed again when dropped.
    pub struct Handles(Vec<PhysicalMonitor>);
    impl Handles {
        pub fn of(monitor: *mut c_void) -> Option<Handles> {
            let mut count = 0u32;
            if unsafe { GetNumberOfPhysicalMonitorsFromHMONITOR(monitor, &mut count) } == 0 || count == 0 { return None; }
            let mut list: Vec<PhysicalMonitor> = (0..count).map(|_| PhysicalMonitor { handle: std::ptr::null_mut(), description: [0; 128] }).collect();
            if unsafe { GetPhysicalMonitorsFromHMONITOR(monitor, count, list.as_mut_ptr()) } == 0 { return None; }
            Some(Handles(list))
        }
        fn first(&self) -> *mut c_void { self.0.first().map(|m| m.handle).unwrap_or(std::ptr::null_mut()) }
        pub fn read(&self, code: u8) -> Option<(u32, u32)> {
            let (mut kind, mut current, mut maximum) = (0i32, 0u32, 0u32);
            (unsafe { GetVCPFeatureAndVCPFeatureReply(self.first(), code, &mut kind, &mut current, &mut maximum) } != 0).then_some((current, maximum))
        }
        pub fn write(&self, code: u8, value: u32) -> bool { unsafe { SetVCPFeature(self.first(), code, value) != 0 } }
        pub fn capabilities(&self) -> Option<String> {
            let mut length = 0u32;
            if unsafe { GetCapabilitiesStringLength(self.first(), &mut length) } == 0 || length == 0 || length > 64 * 1024 { return None; }
            let mut text = vec![0u8; length as usize];
            if unsafe { CapabilitiesRequestAndCapabilitiesReply(self.first(), text.as_mut_ptr(), length) } == 0 { return None; }
            let end = text.iter().position(|b| *b == 0).unwrap_or(text.len());
            Some(String::from_utf8_lossy(&text[..end]).into_owned())
        }
    }
    impl Drop for Handles {
        fn drop(&mut self) { unsafe { DestroyPhysicalMonitors(self.0.len() as u32, self.0.as_ptr()); } }
    }
}

/// What Core learnt about the monitor this run (the capabilities string is slow to read: once per monitor).
#[derive(Default)]
struct Known { device: String, caps: Option<String>, answers: Option<bool>, sleep_refused: bool, asleep: bool }
static KNOWN: std::sync::Mutex<Option<Known>> = std::sync::Mutex::new(None);
/// One talk over the cable at a time (DDC/CI is a slow, shared line).
static CABLE: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn known<T>(device: &str, work: impl FnOnce(&mut Known) -> T) -> T {
    let mut slot = KNOWN.lock().unwrap_or_else(|error| error.into_inner());
    if slot.as_ref().is_none_or(|known| known.device != device) { *slot = Some(Known { device: device.to_owned(), ..Default::default() }); }
    work(slot.as_mut().expect("just set"))
}

#[cfg(windows)]
fn hmonitor_of(device: &str) -> Option<*mut std::ffi::c_void> {
    use windows_sys::Win32::{Foundation::{LPARAM, RECT}, Graphics::Gdi::{EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO, MONITORINFOEXW}};
    unsafe extern "system" fn each(monitor: HMONITOR, _: HDC, _: *mut RECT, list: LPARAM) -> i32 {
        let list = unsafe { &mut *(list as *mut Vec<(HMONITOR, String)>) };
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        if unsafe { GetMonitorInfoW(monitor, (&mut info as *mut MONITORINFOEXW).cast::<MONITORINFO>()) } != 0 {
            let end = info.szDevice.iter().position(|unit| *unit == 0).unwrap_or(info.szDevice.len());
            list.push((monitor, String::from_utf16_lossy(&info.szDevice[..end])));
        }
        1
    }
    let mut list: Vec<(HMONITOR, String)> = Vec::new();
    unsafe { EnumDisplayMonitors(std::ptr::null_mut(), std::ptr::null(), Some(each), &mut list as *mut _ as LPARAM) };
    list.into_iter().find(|(_, name)| name.eq_ignore_ascii_case(device)).map(|(monitor, _)| monitor as *mut std::ffi::c_void)
}

pub fn monitor_state(app: &AppHandle) -> MonitorState {
    let Some(lower) = super::two_screens::layout(app).lower else { return MonitorState::default() };
    #[cfg(windows)]
    {
        let _cable = CABLE.lock().unwrap_or_else(|error| error.into_inner());
        let handles = hmonitor_of(&lower.device).and_then(ddc::Handles::of);
        let Some(handles) = handles else {
            known(&lower.device, |known| known.answers = Some(false));
            return MonitorState { present: true, name: Some(lower.name), answers: Some(false), ..Default::default() };
        };
        // The check: a read that changes nothing.
        let brightness = handles.read(0x10);
        let answers = brightness.is_some();
        let first = known(&lower.device, |known| { let first = known.answers != Some(answers); known.answers = Some(answers); first });
        if first {
            crate::log::info(&format!("[core:screens] monitor {}: {}", lower.name,
                if answers { "answers over the cable (DDC/CI): its rows show" } else { "doesn't answer over the cable: its own buttons only" }));
        }
        if !answers {
            return MonitorState { present: true, name: Some(lower.name), answers: Some(false), asleep: known(&lower.device, |k| k.asleep), ..Default::default() };
        }
        let caps = known(&lower.device, |known| known.caps.clone()).or_else(|| {
            let caps = handles.capabilities();
            known(&lower.device, |known| known.caps = caps.clone().or(Some(String::new())));
            caps
        }).unwrap_or_default();
        let mut inputs = inputs_from_caps(&caps);
        if inputs.is_empty() { inputs = [0x11, 0x12, 0x0F].into_iter().map(|code| (code, input_name(code))).collect(); }
        let input = handles.read(0x60).map(|(current, _)| current & 0xFF);
        let (sleep_refused, asleep) = known(&lower.device, |known| (known.sleep_refused, known.asleep));
        MonitorState {
            present: true, name: Some(lower.name), answers: Some(true),
            brightness: brightness.map(|(current, _)| current), brightness_max: brightness.map(|(_, max)| max.max(1)),
            input, inputs, can_sleep: sleep_listed(&caps) && !sleep_refused, asleep,
        }
    }
    #[cfg(not(windows))]
    { MonitorState { present: true, name: Some(lower.name), ..Default::default() } }
}

/// One monitor action: brightness (0 to its maximum), input (a VCP 0x60 code), sleep, wake.
pub fn monitor_do(app: &AppHandle, action: &str, value: Option<Value>) -> Result<MonitorState, String> {
    let lower = super::two_screens::layout(app).lower.ok_or("The monitor isn't on")?;
    #[cfg(windows)]
    {
        {
            let _cable = CABLE.lock().unwrap_or_else(|error| error.into_inner());
            let handles = hmonitor_of(&lower.device).and_then(ddc::Handles::of).ok_or("The monitor doesn't answer over the cable")?;
            let number = value.as_ref().and_then(Value::as_u64).map(|v| v as u32);
            match action {
                "brightness" => {
                    let level = number.ok_or("No level")?;
                    let ok = handles.write(0x10, level);
                    crate::log::info(&format!("[core:screens] monitor: brightness {level} {}", if ok { "done" } else { "refused" }));
                    if !ok { return Err("refused".into()); }
                }
                "input" => {
                    let code = number.ok_or("No input")?;
                    let ok = handles.write(0x60, code);
                    crate::log::info(&format!("[core:screens] monitor: input {} {}", input_name(code), if ok { "done" } else { "refused" }));
                    if !ok { return Err("refused".into()); }
                }
                "sleep" => {
                    let caps = known(&lower.device, |known| known.caps.clone()).unwrap_or_default();
                    if !sleep_listed(&caps) || known(&lower.device, |known| known.sleep_refused) { return Err("This monitor sleeps from its own button".into()); }
                    if !handles.write(0xD6, 0x04) { return Err("refused".into()); }
                    std::thread::sleep(std::time::Duration::from_millis(1500));
                    // Still answering in standby: it can be brought back. Silent: wake it now and never offer it again.
                    if handles.read(0xD6).is_none() {
                        let woke = handles.write(0xD6, 0x01);
                        known(&lower.device, |known| known.sleep_refused = true);
                        crate::log::warn(&format!("[core:screens] monitor stopped answering in standby: woken again ({}), Sleep isn't offered for it any more",
                            if woke { "it answered" } else { "no answer; its own button wakes it" }));
                        return Err("This monitor sleeps from its own button".into());
                    }
                    known(&lower.device, |known| known.asleep = true);
                    crate::log::info("[core:screens] monitor: asleep by cable (Core wakes it when it's needed)");
                }
                "wake" => {
                    let ok = handles.write(0xD6, 0x01);
                    // Core 4.0.0 (N0212): only a wake that worked forgets that the monitor sleeps; a failed one is tried again.
                    if ok { known(&lower.device, |known| known.asleep = false); }
                    crate::log::info(&format!("[core:screens] monitor: wake {}", if ok { "done" } else { "refused" }));
                    if !ok { return Err("refused".into()); }
                }
                _ => return Err(format!("Unknown monitor action {action}")),
            }
        }
        Ok(monitor_state(app))
    }
    #[cfg(not(windows))]
    { let _ = (lower, action, value); Err("Windows only".into()) }
}

/// Core 4.0.0 (room slice, drawing 80): one brightness value over the cable, nothing read back (monitor_room.rs keeps the
/// pace: at most every 300 ms, never the same value twice). Ok(false): the monitor doesn't answer over the cable.
pub fn write_brightness(app: &AppHandle, level: u32) -> Result<bool, String> {
    let lower = super::two_screens::layout(app).lower.ok_or("The monitor isn't on")?;
    #[cfg(windows)]
    {
        let _cable = CABLE.lock().unwrap_or_else(|error| error.into_inner());
        let Some(handles) = hmonitor_of(&lower.device).and_then(ddc::Handles::of) else { return Ok(false) };
        let max = handles.read(0x10).map(|(_, max)| max.max(1));
        let Some(max) = max else { return Ok(false) };
        Ok(handles.write(0x10, level.min(max)))
    }
    #[cfg(not(windows))]
    { let _ = (lower, level); Ok(false) }
}

/// Core 3.3.0 (review): the lower screen went away (two_screens.rs's watch). Put to sleep by cable and gone from Windows with it,
/// Core can't wake it over that cable: its own button does, and Sleep isn't offered for it again.
pub fn monitor_gone() {
    let mut slot = KNOWN.lock().unwrap_or_else(|error| error.into_inner());
    let Some(known) = slot.as_mut().filter(|known| known.asleep) else { return };
    known.asleep = false;
    known.sleep_refused = true;
    crate::log::warn("[core:screens] monitor: asleep by cable, then Windows lost it; its own button wakes it, and Sleep isn't offered for it any more");
}

/// The dock, a two-screen game or a film opened there needs the monitor: a monitor Core put to sleep wakes first.
pub fn wake_if_asleep(app: &AppHandle) {
    let asleep = KNOWN.lock().ok().and_then(|known| known.as_ref().map(|k| k.asleep)).unwrap_or(false);
    if asleep { let _ = monitor_do(app, "wake", None); }
}

/// Core 3.5.0 (tour 3, T34Dock "The monitor is off"): wakes the monitor if Core put it to sleep; false only when it was asleep
/// and didn't wake (a controller then stays on the TV and Core says why).
pub fn woke_if_asleep(app: &AppHandle) -> bool {
    let asleep = KNOWN.lock().ok().and_then(|known| known.as_ref().map(|k| k.asleep)).unwrap_or(false);
    !asleep || monitor_do(app, "wake", None).is_ok()
}

/// What the tour report says about the screens: the monitor's answer over the cable (no names of anything private).
pub fn report() -> Value {
    let known = KNOWN.lock().ok();
    let known = known.as_ref().and_then(|known| known.as_ref());
    json!({
        "monitorAnswersOverCable": known.and_then(|k| k.answers),
        "monitorCanSleepByCable": known.map(|k| k.caps.as_deref().is_some_and(sleep_listed) && !k.sleep_refused),
    })
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|error| error.to_string())
}

/// The TV's state for the Screens card (a few quick requests on one session).
#[tauri::command]
pub async fn core_tv_state(app: AppHandle) -> Result<TvState, String> { blocking(move || tv_state(&app)).await }

/// A TV action: on, off, screenOff, screenOn, volume, mute, input, pictureMode, brightness.
#[tauri::command]
pub async fn core_tv_do(app: AppHandle, action: String, value: Option<Value>) -> Result<TvState, String> {
    blocking(move || tv_do(&app, &action, value)).await?
}

/// The monitor's state; the first call checks whether it answers over the cable.
#[tauri::command]
pub async fn core_monitor_state(app: AppHandle) -> Result<MonitorState, String> { blocking(move || monitor_state(&app)).await }

/// A monitor action: brightness, input, sleep, wake.
#[tauri::command]
pub async fn core_monitor_do(app: AppHandle, action: String, value: Option<Value>) -> Result<MonitorState, String> {
    blocking(move || monitor_do(&app, &action, value)).await?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_input_showing_is_read_from_the_app() {
        assert_eq!(input_of("com.webos.app.hdmi1").as_deref(), Some("HDMI_1"));
        assert_eq!(input_of("com.webos.app.HDMI3").as_deref(), Some("HDMI_3"));
        assert_eq!(input_of("netflix"), None);
        assert_eq!(input_of("com.webos.app.hdmi9"), None);
    }

    #[test]
    fn volume_in_both_shapes() {
        assert_eq!(volume_of(&json!({ "volume": 24, "muted": false })), (Some(24), Some(false)));
        assert_eq!(volume_of(&json!({ "volumeStatus": { "volume": 12, "muteStatus": true } })), (Some(12), Some(true)));
        assert_eq!(volume_of(&json!({})), (None, None));
    }

    #[test]
    fn picture_settings_and_inputs() {
        assert_eq!(picture_of(&json!({ "settings": { "pictureMode": "game", "backlight": "80" } })), (Some("game".into()), Some(80)));
        assert_eq!(picture_of(&json!({})), (None, None));
        let inputs = inputs_of(&json!({ "devices": [{ "id": "HDMI_1", "label": "HDMI 1", "connected": true }, { "id": "HDMI_2", "label": "" }] }));
        assert_eq!(inputs.len(), 2);
        assert_eq!(inputs[1].label, "HDMI_2");
    }

    #[test]
    fn the_monitors_own_list_of_inputs_and_power_states() {
        let caps = "(prot(monitor)type(lcd)model(E275W)cmds(01 02 03 07 0C E3 F3)vcp(02 04 05 08 10 12 14(05 08 0B) 16 18 1A 52 60(11 12 0F) AC AE B2 B6 C6 C8 C9 D6(01 04 05) DF)mswhql(1)mccs_ver(2.2))";
        assert_eq!(inputs_from_caps(caps).iter().map(|(code, _)| *code).collect::<Vec<_>>(), vec![0x11, 0x12, 0x0F]);
        assert_eq!(inputs_from_caps(caps)[0].1, "HDMI 1");
        assert!(sleep_listed(caps));
        assert!(!sleep_listed("vcp(10 12 D6(01 05))"), "no standby listed: never offered");
        assert!(inputs_from_caps("vcp(10 12)").is_empty());
        // "60" inside another code's values is not the input list.
        assert!(inputs_from_caps("vcp(14(05 60 0B))").is_empty());
    }
}
