//! Hiding the real controllers from everything but Core while a Core Control game runs, through HidHide
//! (Nefarius, signed; setup installs it). Core talks to it only through its documented command-line client,
//! HidHideCLI (`--dev-gaming`, `--dev-hide`, `--dev-unhide`, `--app-reg`, `--cloak-on`/`--cloak-off`,
//! `--cloak-state`, `--inv-state`), which needs no administrator rights.
//!
//! Never stuck hidden (spec):
//! - every device Core hides, and whether the cloak was on before, is written to
//!   %LOCALAPPDATA%\Core\Control\hidden.json before the change, so Core can put back exactly that;
//! - Core puts it back when the game ends, and each time it starts (`restore`);
//! - a small watchdog (a hidden PowerShell that waits for Core's process) puts it back if Core dies;
//! - uninstalling Core removes Core's entries (src-tauri/setup/Setup.cs);
//! - Settings › Controllers › "Show my controllers to every program" puts everything back at once.
//! HidHide's inverse mode means another program owns its rules, so Core then leaves HidHide alone.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Record {
    /// Device instance paths Core hid (only these are ever shown again by Core).
    pub devices: Vec<String>,
    /// The cloak was off before Core turned it on, so Core turns it off again.
    pub cloak_was_off: bool,
    pub pid: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Device {
    pub instance: String,
    pub xusb: Option<String>,
    pub vendor: u16,
    pub product: u16,
}

static WATCHDOG: Mutex<Option<std::process::Child>> = Mutex::new(None);
/// Core 2.5.0 (2.4.0 tour log, "HidHide refused ... Access is denied" eight times in the same second as a hide that
/// worked): HidHide's control device takes one client at a time, and Core Control ran two at once (the game's start and
/// the controller loop's late hide). Every HidHideCLI run now waits its turn here, and a hide or a restore runs as one piece,
/// so the record of what Core hid is never read and written by two at once.
static CLI: Mutex<()> = Mutex::new(());
static SEQUENCE: Mutex<()> = Mutex::new(());
/// Tries when HidHide says its device is busy (another program, such as HidHide's own Configuration Client, has it open).
const BUSY_TRIES: u32 = 3;

/// What a hide did: the device entries now hidden, and the USB ids they belong to (a pad HidHide doesn't list isn't here).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Hidden {
    pub paths: Vec<String>,
    pub ids: Vec<(u16, u16)>,
}

/// HidHide's answer when its control device is open elsewhere: Windows' "Access is denied" (0x0005).
pub fn busy(error: &str) -> bool { error.contains("0x0005") || error.to_ascii_lowercase().contains("access is denied") }

fn folder() -> Option<PathBuf> { std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("Control")) }
fn record_path() -> Option<PathBuf> { folder().map(|dir| dir.join("hidden.json")) }

/// HidHideCLI.exe, where HidHide's installer puts it.
pub fn cli() -> Option<PathBuf> {
    let mut roots = Vec::new();
    for var in ["ProgramW6432", "ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(root) = std::env::var_os(var) { roots.push(PathBuf::from(root)); }
    }
    roots.into_iter().flat_map(|root| {
        let base = root.join("Nefarius Software Solutions").join("HidHide");
        [base.join("x64").join("HidHideCLI.exe"), base.join("HidHideCLI.exe")]
    }).find(|path| path.is_file())
}

pub fn installed() -> bool { cli().is_some() }

/// One HidHideCLI run at a time; when HidHide's device is busy, a short wait and up to two more tries.
fn run(args: &[String]) -> Result<String, String> {
    let _turn = CLI.lock().unwrap_or_else(|error| error.into_inner());
    let mut tries = 0;
    loop {
        tries += 1;
        match run_once(args) {
            Err(error) if busy(&error) && tries < BUSY_TRIES => std::thread::sleep(std::time::Duration::from_millis(300 * u64::from(tries))),
            Ok(text) => {
                if tries > 1 { crate::log::info(&format!("[core] control: HidHide was busy; it answered on try {tries}")); }
                return Ok(text);
            }
            Err(error) => return Err(if busy(&error) { format!("{error} (HidHide stayed busy after {tries} tries)") } else { error }),
        }
    }
}

#[cfg(windows)]
fn run_once(args: &[String]) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    let cli = cli().ok_or("HidHide isn't installed")?;
    let output = std::process::Command::new(cli).args(args).creation_flags(0x0800_0000)
        .output().map_err(|error| format!("HidHide didn't start: {error}"))?;
    if !output.status.success() {
        let text = String::from_utf8_lossy(&output.stderr);
        return Err(format!("HidHide refused: {}", text.trim().chars().take(200).collect::<String>()));
    }
    // HidHideCLI writes UTF-16 to a console and UTF-8 to a pipe; take either.
    let bytes = &output.stdout;
    let utf16 = bytes.len() >= 2 && bytes.len() % 2 == 0 && bytes.iter().skip(1).step_by(2).filter(|byte| **byte == 0).count() * 2 >= bytes.len() / 2;
    Ok(if utf16 {
        String::from_utf16_lossy(&bytes.chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]])).collect::<Vec<_>>())
    } else { String::from_utf8_lossy(bytes).into_owned() })
}

#[cfg(not(windows))]
fn run_once(_args: &[String]) -> Result<String, String> { Err("HidHide needs Windows".into()) }

/// A four-digit hex id after `VID_`/`PID_` (USB) or the last four of `VID&0002xxxx` (Bluetooth).
fn hex_after(text: &str, tag: &str) -> Option<u16> {
    let upper = text.to_ascii_uppercase();
    if let Some(at) = upper.find(&format!("{tag}_")) {
        return u16::from_str_radix(upper.get(at + 4..at + 8)?, 16).ok();
    }
    let at = upper.find(&format!("{tag}&"))?;
    let digits: String = upper[at + 4..].chars().take_while(|ch| ch.is_ascii_hexdigit()).collect();
    u16::from_str_radix(digits.get(digits.len().checked_sub(4)?..)?, 16).ok()
}

/// The present gaming devices HidHide knows, from `--dev-gaming`'s JSON.
pub fn parse_devices(json: &str) -> Vec<Device> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(json.trim().trim_start_matches('\u{feff}')) else { return Vec::new() };
    let mut found = Vec::new();
    fn walk(value: &serde_json::Value, found: &mut Vec<Device>) {
        match value {
            serde_json::Value::Array(items) => items.iter().for_each(|item| walk(item, found)),
            serde_json::Value::Object(map) => {
                if let Some(instance) = map.get("deviceInstancePath").and_then(|v| v.as_str()) {
                    let present = map.get("present").and_then(|v| v.as_bool()).unwrap_or(true);
                    let link = map.get("symbolicLink").and_then(|v| v.as_str()).unwrap_or("");
                    let ids = hex_after(instance, "VID").zip(hex_after(instance, "PID"))
                        .or_else(|| hex_after(link, "VID").zip(hex_after(link, "PID")));
                    // Never one of the virtual pads (Vibeshine's, or anything enumerated by a root bus such as ViGEm's).
                    let upper = instance.to_ascii_uppercase();
                    let base = map.get("baseContainerDeviceInstancePath").and_then(|v| v.as_str()).unwrap_or("").to_ascii_uppercase();
                    let virtual_pad = upper.contains("VIBESHINE") || base.contains("VIBESHINE") || upper.starts_with("ROOT\\") || base.starts_with("ROOT\\");
                    if let (true, false, Some((vendor, product))) = (present, virtual_pad, ids) {
                        let xusb = map.get("xusbDeviceInstancePath").and_then(|v| v.as_str()).filter(|path| !path.is_empty()).map(str::to_owned);
                        found.push(Device { instance: instance.to_owned(), xusb, vendor, product });
                    }
                }
                map.values().for_each(|item| walk(item, found));
            }
            _ => {}
        }
    }
    walk(&value, &mut found);
    found
}

fn read_record() -> Record {
    record_path().and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

fn write_record(record: &Record) -> Result<(), String> {
    let path = record_path().ok_or("No place for Core Control's files")?;
    std::fs::create_dir_all(path.parent().unwrap_or(&path)).map_err(|error| error.to_string())?;
    let text = serde_json::to_string_pretty(record).map_err(|error| error.to_string())?;
    let temporary = path.with_extension("json.tmp");
    std::fs::write(&temporary, text).map_err(|error| error.to_string())?;
    std::fs::rename(&temporary, &path).map_err(|error| error.to_string())
}

fn on(text: &str, word: &str) -> bool { text.lines().any(|line| line.trim().eq_ignore_ascii_case(word)) }

/// The USB ids among `asked` that these devices belong to, each once.
pub fn ids_of(devices: &[Device], asked: &[(u16, u16)]) -> Vec<(u16, u16)> {
    let mut out: Vec<(u16, u16)> = Vec::new();
    for device in devices {
        let ids = (device.vendor, device.product);
        if asked.contains(&ids) && !out.contains(&ids) { out.push(ids); }
    }
    out
}

/// Hides the real pads with these USB ids from every program but Core. Returns the entries hidden by this call and the
/// ids that are hidden now (Core 2.5.0: only those; a pad HidHide doesn't list stays visible and gets no virtual pad).
pub fn hide(ids: &[(u16, u16)]) -> Result<Hidden, String> {
    if ids.is_empty() { return Ok(Hidden::default()); }
    let _piece = SEQUENCE.lock().unwrap_or_else(|error| error.into_inner());
    if on(&run(&["--inv-state".into()])?, "--inv-on") {
        return Err("HidHide is set up by another program (inverse mode), so Core left it alone".into());
    }
    let cloak_was_off = !on(&run(&["--cloak-state".into()])?, "--cloak-on");
    let devices: Vec<Device> = parse_devices(&run(&["--dev-gaming".into()])?).into_iter()
        .filter(|device| ids.contains(&(device.vendor, device.product))).collect();
    let mut record = read_record();
    let mut paths: Vec<String> = devices.iter().flat_map(|device| std::iter::once(device.instance.clone()).chain(device.xusb.clone())).collect();
    if paths.is_empty() && record.devices.is_empty() { return Err("HidHide doesn't list this controller".into()); }
    let found = ids_of(&devices, ids);
    paths.retain(|path| !record.devices.contains(path));
    if paths.is_empty() { return Ok(Hidden { paths, ids: found }); }
    // Write down first, so a crash between the two still lets Core (or uninstall) put it back.
    if record.devices.is_empty() { record.cloak_was_off = cloak_was_off; }
    record.devices.extend(paths.iter().cloned());
    record.pid = std::process::id();
    write_record(&record)?;
    let exe = std::env::current_exe().map_err(|error| error.to_string())?;
    let mut args = vec!["--app-reg".to_string(), exe.to_string_lossy().into_owned()];
    for path in &paths { args.push("--dev-hide".into()); args.push(path.clone()); }
    args.push("--cloak-on".into());
    run(&args)?;
    let named: Vec<String> = found.iter().map(|(vendor, product)| format!("{vendor:04x}:{product:04x}")).collect();
    crate::log::info(&format!("[core] control: hid {} device entries from other programs ({})", paths.len(), named.join(", ")));
    Ok(Hidden { paths, ids: found })
}

/// Shows again everything Core hid and puts the cloak back as it was. Safe to call any time.
pub fn restore() {
    let _piece = SEQUENCE.lock().unwrap_or_else(|error| error.into_inner());
    let record = read_record();
    if record.devices.is_empty() && !record.cloak_was_off { stop_watchdog(); return; }
    let mut args = Vec::new();
    for path in &record.devices { args.push("--dev-unhide".to_string()); args.push(path.clone()); }
    if record.cloak_was_off { args.push("--cloak-off".into()); }
    if !args.is_empty() {
        match run(&args) {
            Ok(_) => crate::log::info(&format!("[core] control: showed {} device entries again", record.devices.len())),
            Err(error) => { crate::log::warn(&format!("[core] control: couldn't show the controllers again: {error}")); return; }
        }
    }
    let _ = write_record(&Record::default());
    stop_watchdog();
}

/// Starts the watchdog that shows the controllers again if Core's process ends without doing it.
#[cfg(windows)]
pub fn start_watchdog() {
    use std::os::windows::process::CommandExt;
    let mut slot = WATCHDOG.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(child) = slot.as_mut() { if matches!(child.try_wait(), Ok(None)) { return; } }
    let (Some(cli), Some(record)) = (cli(), record_path()) else { return };
    let quote = |text: &str| format!("'{}'", text.replace('\'', "''"));
    // Waits for Core, then reads Core's own record and undoes exactly that, as Core would.
    let script = format!(
        "try {{ Wait-Process -Id {pid} -ErrorAction SilentlyContinue }} catch {{}}; \
         try {{ $r = Get-Content -Raw -LiteralPath {record} | ConvertFrom-Json }} catch {{ exit }}; \
         $a = @(); foreach ($d in $r.devices) {{ $a += '--dev-unhide'; $a += $d }}; \
         if ($r.cloakWasOff) {{ $a += '--cloak-off' }}; \
         if ($a.Count -gt 0) {{ & {cli} @a; Set-Content -LiteralPath {record} -Value '{{}}' }}",
        pid = std::process::id(), record = quote(&record.to_string_lossy()), cli = quote(&cli.to_string_lossy()));
    let spawn = |flags: u32| std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-Command", &script])
        .creation_flags(flags).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn();
    // CREATE_NO_WINDOW, and out of any job Core runs in so it outlives Core.
    match spawn(0x0800_0000 | 0x0100_0000).or_else(|_| spawn(0x0800_0000)) {
        Ok(child) => *slot = Some(child),
        Err(error) => crate::log::warn(&format!("[core] control: the watchdog didn't start: {error}")),
    }
}

#[cfg(not(windows))]
pub fn start_watchdog() {}

fn stop_watchdog() {
    if let Some(mut child) = WATCHDOG.lock().unwrap_or_else(|error| error.into_inner()).take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_busy_device_is_told_apart() {
        assert!(busy("HidHide refused: Error code 0x0005 at src\\FilterDriverProxy.cpp(33) `anonymous-namespace'::Device: Access is denied."));
        assert!(!busy("HidHide isn't installed"));
        assert!(!busy("HidHide doesn't list this controller"));
    }

    #[test]
    fn reads_hidhide_gaming_devices() {
        let json = r#"[ { "friendlyName" : "DualSense Wireless Controller" , "devices" :[ { "present" : true ,
"gamingDevice" : true ,
"symbolicLink" : "\\\\?\\hid#vid_054c&pid_0ce6&mi_03#8&1a2b#{4d1e55b2-f16f-11cf-88cb-001111000030}" ,
"deviceInstancePath" : "HID\\VID_054C&PID_0CE6&MI_03\\8&1A2B&0&0000" ,
"xusbDeviceInstancePath" : "" ,
"baseContainerDeviceInstancePath" : "USB\\VID_054C&PID_0CE6\\5&2C" ,
"baseContainerDeviceCount" : 4 } ]} ,
{ "friendlyName" : "Wireless", "devices" : [ { "present" : true, "deviceInstancePath" : "HID\\{00001124-0000-1000-8000-00805f9b34fb}_VID&0002054c_PID&0ce6\\9&1" , "baseContainerDeviceInstancePath" : "BTHENUM\\x" } ] },
{ "friendlyName" : "Virtual", "devices" : [ { "present" : true, "deviceInstancePath" : "HID\\VID_045E&PID_02FF\\1" , "baseContainerDeviceInstancePath" : "ROOT\\VIBESHINEVIRTUALGAMEPAD\\0000" } ] } ]"#;
        let devices = parse_devices(json);
        assert_eq!(devices.len(), 2);
        // Only ids asked for and listed count as hidden, once each (2.5.0: an unlisted pad gets no virtual pad).
        assert_eq!(ids_of(&devices, &[(0x054c, 0x0ce6), (0x28de, 0x1304)]), vec![(0x054c, 0x0ce6)]);
        assert_eq!((devices[0].vendor, devices[0].product), (0x054c, 0x0ce6));
        assert_eq!((devices[1].vendor, devices[1].product), (0x054c, 0x0ce6));
        assert!(devices[0].xusb.is_none());
    }
}
