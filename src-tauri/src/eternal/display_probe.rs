//! Core 3.1.0 (review A5, "Instant Game Response and the flicker at launch"): Core changes nothing on the display when a
//! game starts, so the flicker and the TV's banner are most likely the LG C9 reacting to the game going full screen. To
//! prove it on his next tour, the log gets one `[core:display]` line at launch, one at the hand-over to the game and one
//! 5 s after it: the screen the game is on, its resolution, refresh, colour depth, HDR on or off, and Windows' own
//! variable refresh switch. It only reads; it never changes the display.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

/// One reading of the display.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Reading {
    /// Windows' name for the screen (\\.\DISPLAY1).
    pub device: String,
    /// The TV's or monitor's own name, when Windows knows it.
    pub name: String,
    pub primary: bool,
    pub width: u32,
    pub height: u32,
    pub hz: u32,
    pub bits: u32,
    pub hdr: Option<bool>,
    /// Windows' "Variable refresh rate" switch (Graphics settings); None when it can't be read. The TV's own
    /// FreeSync/VRR state isn't something Windows reports.
    pub vrr: Option<bool>,
    /// How many screens are on.
    pub screens: usize,
}

/// Pure: the log line for one reading.
pub fn line(stage: &str, game: &str, reading: Option<&Reading>) -> String {
    let Some(r) = reading else { return format!("[core:display] {stage} ({game}): the display couldn't be read"); };
    let onoff = |value: Option<bool>| match value { Some(true) => "on", Some(false) => "off", None => "unknown" };
    let name = if r.name.is_empty() { String::new() } else { format!(" \"{}\"", r.name) };
    format!("[core:display] {stage} ({game}): {}{name}{} {}x{} at {} Hz, {}-bit, HDR {}, Windows VRR {}, {} screen(s) on",
        r.device, if r.primary { " (main)" } else { "" }, r.width, r.height, r.hz, r.bits, onoff(r.hdr), onoff(r.vrr), r.screens)
}

/// Pure: what changed between two readings, for the line 5 s after the hand-over ("no change" when nothing did).
pub fn changes(before: Option<&Reading>, after: Option<&Reading>) -> String {
    let (Some(a), Some(b)) = (before, after) else { return "can't compare".into() };
    let mut out = Vec::new();
    if a.device != b.device { out.push(format!("screen {} -> {}", a.device, b.device)); }
    if (a.width, a.height) != (b.width, b.height) { out.push(format!("resolution {}x{} -> {}x{}", a.width, a.height, b.width, b.height)); }
    if a.hz != b.hz { out.push(format!("refresh {} -> {} Hz", a.hz, b.hz)); }
    if a.bits != b.bits { out.push(format!("depth {} -> {}-bit", a.bits, b.bits)); }
    if a.hdr != b.hdr { out.push(format!("HDR {:?} -> {:?}", a.hdr, b.hdr)); }
    if a.vrr != b.vrr { out.push(format!("Windows VRR {:?} -> {:?}", a.vrr, b.vrr)); }
    if out.is_empty() { "no change".into() } else { out.join(", ") }
}

/// The reading at launch, to compare with the hand-over's.
static LAUNCH: std::sync::Mutex<Option<(String, Reading)>> = std::sync::Mutex::new(None);
static HANDOVER_SERIAL: AtomicU64 = AtomicU64::new(0);
static LAST_HANDOVER: std::sync::Mutex<Option<(String, std::time::Instant)>> = std::sync::Mutex::new(None);

/// launcher.rs's `launch` (one line): the display as the game starts. Reads on a thread of its own.
pub fn launching(game: &str) {
    let game = game.to_owned();
    let _ = std::thread::Builder::new().name("Core display probe".into()).spawn(move || {
        let reading = read(None);
        crate::log::info(&line("at launch", &game, reading.as_ref()));
        if let Some(reading) = reading { *LAUNCH.lock().unwrap_or_else(|e| e.into_inner()) = Some((game, reading)); }
    });
}

/// launch_curtain.rs's reveal (one line): the game is on screen. Reads the screen the game's window is on, now and 5 s later.
pub fn handed_over(game: &str, window: isize) {
    // The reveal can pass this point more than once for one launch (a game that loses focus and is revealed again).
    {
        let mut last = LAST_HANDOVER.lock().unwrap_or_else(|e| e.into_inner());
        let now = std::time::Instant::now();
        if last.as_ref().is_some_and(|(id, at)| id == game && now.saturating_duration_since(*at) < Duration::from_secs(10)) { return; }
        *last = Some((game.to_owned(), now));
    }
    let game = game.to_owned();
    let serial = HANDOVER_SERIAL.fetch_add(1, Ordering::AcqRel) + 1;
    let _ = std::thread::Builder::new().name("Core display probe".into()).spawn(move || {
        let at = read(Some(window));
        let launch = LAUNCH.lock().unwrap_or_else(|e| e.into_inner()).take().filter(|(id, _)| *id == game).map(|(_, r)| r);
        let since = if launch.is_some() { format!(" · since launch: {}", changes(launch.as_ref(), at.as_ref())) } else { String::new() };
        crate::log::info(&format!("{}{since}", line("at hand-over", &game, at.as_ref())));
        std::thread::sleep(Duration::from_secs(5));
        if HANDOVER_SERIAL.load(Ordering::Acquire) != serial { return; } // another game took over meanwhile
        let later = read(Some(window));
        crate::log::info(&format!("{} · since hand-over: {}", line("5 s after hand-over", &game, later.as_ref()), changes(at.as_ref(), later.as_ref())));
    });
}

/// The screen a window is on (or the main screen), as Windows has it now.
#[cfg(windows)]
fn read(window: Option<isize>) -> Option<Reading> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::Graphics::Gdi::{EnumDisplaySettingsW, GetMonitorInfoW, MonitorFromPoint, MonitorFromWindow, DEVMODEW,
        ENUM_CURRENT_SETTINGS, MONITORINFOEXW, MONITOR_DEFAULTTONEAREST, MONITOR_DEFAULTTOPRIMARY};
    const MONITORINFOF_PRIMARY: u32 = 1;
    unsafe {
        let monitor = match window {
            Some(hwnd) if hwnd != 0 => MonitorFromWindow(hwnd as _, MONITOR_DEFAULTTONEAREST),
            _ => crate::eternal::screen_choice::chosen_monitor().unwrap_or_else(|| MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY)), // 3.3.0
        };
        if monitor.is_null() { return None; }
        let mut info: MONITORINFOEXW = std::mem::zeroed();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        if GetMonitorInfoW(monitor, (&mut info as *mut MONITORINFOEXW).cast()) == 0 { return None; }
        let end = info.szDevice.iter().position(|&c| c == 0).unwrap_or(info.szDevice.len());
        let device = String::from_utf16_lossy(&info.szDevice[..end]);
        let mut mode: DEVMODEW = std::mem::zeroed();
        mode.dmSize = std::mem::size_of::<DEVMODEW>() as u16;
        if EnumDisplaySettingsW(info.szDevice.as_ptr(), ENUM_CURRENT_SETTINGS, &mut mode) == 0 { return None; }
        let (name, hdr, screens) = names_and_hdr(&device);
        Some(Reading {
            device, name, primary: info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0,
            width: mode.dmPelsWidth, height: mode.dmPelsHeight, hz: mode.dmDisplayFrequency, bits: mode.dmBitsPerPel,
            hdr, vrr: windows_vrr(), screens,
        })
    }
}
#[cfg(not(windows))]
fn read(_window: Option<isize>) -> Option<Reading> { None }

/// The screen's own name and HDR state from Aster's display reader (display_modes.rs), matched by Windows' screen name.
fn names_and_hdr(device: &str) -> (String, Option<bool>, usize) {
    let Ok(modes) = crate::display_modes::read_modes(None) else { return (String::new(), None, 0) };
    let Ok(value) = serde_json::to_value(&modes) else { return (String::new(), None, 0) };
    let displays = value.get("displays").and_then(|list| list.as_array()).cloned().unwrap_or_default();
    let found = displays.iter().find(|entry| entry.get("id").and_then(|id| id.as_str())
        .is_some_and(|id| id.split('|').next().is_some_and(|gdi| gdi.eq_ignore_ascii_case(device))));
    let name = found.and_then(|entry| entry.get("name")).and_then(|name| name.as_str()).unwrap_or_default().to_owned();
    let hdr = found.and_then(|entry| entry.get("hdr")).and_then(|hdr| hdr.as_bool());
    (name, hdr, displays.len())
}

/// Windows' "Variable refresh rate" switch (Settings › Display › Graphics), as quick_tiles.rs reads it.
#[cfg(windows)]
fn windows_vrr() -> Option<bool> {
    use winreg::{enums::{HKEY_CURRENT_USER, KEY_READ}, RegKey};
    let list = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags("Software\\Microsoft\\DirectX\\UserGpuPreferences", KEY_READ)
        .and_then(|key| key.get_value::<String, _>("DirectXUserGlobalSettings")).ok()?;
    Some(crate::eternal::quick_tiles::dx_value(&list, "VRROptimizeEnable").unwrap_or(false))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tv() -> Reading {
        Reading { device: "\\\\.\\DISPLAY1".into(), name: "LG TV".into(), primary: true, width: 3840, height: 2160, hz: 120, bits: 32,
            hdr: Some(true), vrr: Some(false), screens: 1 }
    }

    #[test]
    fn a_line_names_the_screen_and_its_mode() {
        let text = line("at launch", "steam:1", Some(&tv()));
        assert!(text.starts_with("[core:display] at launch (steam:1): "));
        assert!(text.contains("3840x2160 at 120 Hz"));
        assert!(text.contains("HDR on") && text.contains("Windows VRR off") && text.contains("(main)"));
        assert!(line("at launch", "x", None).contains("couldn't be read"));
    }

    #[test]
    fn changes_say_what_moved_or_no_change() {
        let a = tv();
        assert_eq!(changes(Some(&a), Some(&a)), "no change");
        let b = Reading { hz: 60, hdr: Some(false), ..tv() };
        let said = changes(Some(&a), Some(&b));
        assert!(said.contains("refresh 120 -> 60 Hz") && said.contains("HDR"));
        assert_eq!(changes(None, Some(&a)), "can't compare");
    }
}
