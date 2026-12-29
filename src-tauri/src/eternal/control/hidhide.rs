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
    /// Core 3.3.0: the physical controller this entry belongs to (HidHide's base container), so one pad's entries go together.
    pub base: String,
}

static WATCHDOG: Mutex<Option<std::process::Child>> = Mutex::new(None);
/// Core 2.5.0 (2.4.0 tour log, "HidHide refused ... Access is denied" eight times in the same second as a hide that
/// worked): HidHide's control device takes one client at a time, and Core Control ran two at once (the game's start and
/// the controller loop's late hide). Every HidHideCLI run now waits its turn here, and a hide or a restore runs as one piece,
/// so the record of what Core hid is never read and written by two at once.
static CLI: Mutex<()> = Mutex::new(());
static SEQUENCE: Mutex<()> = Mutex::new(());
/// Core 3.3.0 (review): HidHide refused to show something again (its device was busy): the record still names it, and Core
/// Control's 20 second check (control/mod.rs `init`) tries again, so a controller never waits for Core's next start.
static OWED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
fn owe(yes: bool) { OWED.store(yes, std::sync::atomic::Ordering::Release); }
/// Something Core hid should be showing again and isn't yet.
pub fn owes_restore() -> bool { OWED.load(std::sync::atomic::Ordering::Acquire) }
/// Core 3.3.0 (second review): Windows is ending the session: what was just shown stays shown. A Core Control game that Windows
/// closes next would otherwise hide a controller still on the monitor again (screens.rs `after_restore`), over the restart.
static ENDING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
const ENDING_SAID: &str = "Windows is ending the session";
fn ending() -> bool { ENDING.load(std::sync::atomic::Ordering::Acquire) }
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
                        let base = map.get("baseContainerDeviceInstancePath").and_then(|v| v.as_str()).unwrap_or("").to_owned();
                        found.push(Device { instance: instance.to_owned(), xusb, vendor, product, base });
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

/// Pure: which of these entries HidHide is asked to hide. Those on Core's record are hidden already, unless HidHide refused a
/// run since (`owed`): the record is written first, so after a refused hide it names entries that still show, and a retry
/// that skipped them said "hidden" while the game heard the real controller beside its virtual one.
fn to_ask(paths: Vec<String>, recorded: &[String], owed: bool) -> Vec<String> {
    paths.into_iter().filter(|path| owed || !recorded.contains(path)).collect()
}
/// Pure: a hide that worked asked HidHide for every entry on the record, so nothing on it is owed a showing any more.
fn clears_owed(recorded: &[String], asked: &[String]) -> bool { recorded.iter().all(|path| asked.contains(path)) }
/// Core 3.4.0 (N0028, N1151): a refused run set "owed"; a later hide that covers the whole record clears it, so the 20 second
/// check doesn't show a controller that is meant to be hidden (one on the monitor, or a game's just as it starts).
fn settle_owed(recorded: &[String], asked: &[String]) {
    if owes_restore() && clears_owed(recorded, asked) {
        owe(false);
        crate::log::info("[core] control: a hide covered every recorded entry; nothing owed a showing");
    }
}
/// Each entry once on the record.
fn note(record: &mut Record, paths: &[String]) {
    for path in paths { if !record.devices.contains(path) { record.devices.push(path.clone()); } }
}

/// Hides the real pads with these USB ids from every program but Core. Returns the entries hidden by this call and the
/// ids that are hidden now (Core 2.5.0: only those; a pad HidHide doesn't list stays visible and gets no virtual pad).
pub fn hide(ids: &[(u16, u16)]) -> Result<Hidden, String> {
    if ids.is_empty() { return Ok(Hidden::default()); }
    let _piece = SEQUENCE.lock().unwrap_or_else(|error| error.into_inner());
    if ending() { return Err(ENDING_SAID.into()); }
    if on(&run(&["--inv-state".into()])?, "--inv-on") {
        return Err("HidHide is set up by another program (inverse mode), so Core left it alone".into());
    }
    let cloak_was_off = !on(&run(&["--cloak-state".into()])?, "--cloak-on");
    let devices: Vec<Device> = parse_devices(&run(&["--dev-gaming".into()])?).into_iter()
        .filter(|device| ids.contains(&(device.vendor, device.product))).collect();
    let mut record = read_record();
    let paths: Vec<String> = devices.iter().flat_map(|device| std::iter::once(device.instance.clone()).chain(device.xusb.clone())).collect();
    if paths.is_empty() && record.devices.is_empty() { return Err("HidHide doesn't list this controller".into()); }
    let found = ids_of(&devices, ids);
    let paths = to_ask(paths, &record.devices, owes_restore());
    if paths.is_empty() { return Ok(Hidden { paths, ids: found }); }
    // Write down first, so a crash between the two still lets Core (or uninstall) put it back.
    if record.devices.is_empty() { record.cloak_was_off = cloak_was_off; }
    note(&mut record, &paths);
    record.pid = std::process::id();
    write_record(&record)?;
    let exe = std::env::current_exe().map_err(|error| error.to_string())?;
    let mut args = vec!["--app-reg".to_string(), exe.to_string_lossy().into_owned()];
    for path in &paths { args.push("--dev-hide".into()); args.push(path.clone()); }
    args.push("--cloak-on".into());
    run(&args).inspect_err(|_| owe(true))?; // part of it may have been done: the record says what to undo
    settle_owed(&record.devices, &paths);
    let named: Vec<String> = found.iter().map(|(vendor, product)| format!("{vendor:04x}:{product:04x}")).collect();
    crate::log::info(&format!("[core] control: hid {} device entries from other programs ({})", paths.len(), named.join(", ")));
    Ok(Hidden { paths, ids: found })
}

/// Shows again everything Core hid and puts the cloak back as it was. Safe to call any time.
pub fn restore() {
    let _piece = SEQUENCE.lock().unwrap_or_else(|error| error.into_inner());
    let record = read_record();
    if record.devices.is_empty() && !record.cloak_was_off { owe(false); stop_watchdog(); return; }
    let mut args = Vec::new();
    for path in &record.devices { args.push("--dev-unhide".to_string()); args.push(path.clone()); }
    if record.cloak_was_off { args.push("--cloak-off".into()); }
    if !args.is_empty() {
        match run(&args) {
            Ok(_) => crate::log::info(&format!("[core] control: showed {} device entries again", record.devices.len())),
            Err(error) => { crate::log::warn(&format!("[core] control: couldn't show the controllers again: {error}")); owe(true); return; }
        }
    }
    // Core 3.4.0 (N0029): a record that can't be cleared is owed, so the next hide asks for those entries again.
    if let Err(error) = write_record(&Record::default()) {
        crate::log::warn(&format!("[core] control: the hidden-controller record couldn't be cleared ({error}); tried again later"));
        owe(true);
        return;
    }
    owe(false);
    stop_watchdog();
}

/// Core 3.4.0 (N0030): Windows said the session goes on after all (a cancelled restart): hiding works again.
pub fn session_continues() { ENDING.store(false, std::sync::atomic::Ordering::Release); }

/// Core 3.3.0 (review): Windows is ending the session (power_guard.rs). HidHide keeps its list over a restart and the watchdog
/// goes with the session, so without this every game would miss the controller until Core starts again. Never holds Windows
/// for more than 2.5 seconds; what couldn't be shown in time stays on the record for Core's next start.
pub fn restore_before_end() {
    ENDING.store(true, std::sync::atomic::Ordering::Release);
    if read_record().devices.is_empty() { return; }
    let (done, wait) = std::sync::mpsc::channel();
    let _ = std::thread::Builder::new().name("Core Control end".into()).spawn(move || { restore(); let _ = done.send(()); });
    let _ = wait.recv_timeout(std::time::Duration::from_millis(2500));
}

/// Core 3.3.0 (second screen, his "Lock in both"): SDL's path for a pad read through HID is Windows' device interface
/// (`\\?\HID#VID_054C&PID_0CE6&MI_03#8&1a2b&0&0000#{guid}`), which names the same device as HidHide's instance path
/// (`HID\VID_054C&PID_0CE6&MI_03\8&1A2B&0&0000`). None for a path that isn't one (an XInput slot, say).
pub fn instance_of_path(path: &str) -> Option<String> {
    let rest = path.strip_prefix("\\\\?\\").or_else(|| path.strip_prefix("\\\\.\\"))?;
    let parts: Vec<&str> = rest.split('#').collect();
    if parts.len() < 3 || parts[..3].iter().any(|part| part.is_empty()) { return None; }
    Some(format!("{}\\{}\\{}", parts[0], parts[1], parts[2]).to_ascii_uppercase())
}

/// Pure: HidHide's entries for one controller, never another one's. The entry SDL's path names, with every entry of the
/// same physical controller (its base container); without a path that matches, all entries with its USB ids, but only
/// when no other controller of that model is connected (`same_model`: how many are, this one included).
pub fn pad_entries(devices: &[Device], vendor: u16, product: u16, path: Option<&str>, same_model: usize) -> Vec<String> {
    let model: Vec<&Device> = devices.iter().filter(|device| (device.vendor, device.product) == (vendor, product)).collect();
    let named = path.and_then(instance_of_path)
        .and_then(|instance| model.iter().find(|device| device.instance.eq_ignore_ascii_case(&instance)).copied());
    let chosen: Vec<&Device> = match named {
        Some(device) if !device.base.is_empty() => model.iter().copied().filter(|other| other.base.eq_ignore_ascii_case(&device.base)).collect(),
        Some(device) => vec![device],
        None if same_model <= 1 => model,
        None => Vec::new(),
    };
    let mut paths: Vec<String> = Vec::new();
    for device in chosen {
        for path in std::iter::once(device.instance.clone()).chain(device.xusb.clone()) {
            if !paths.contains(&path) { paths.push(path); }
        }
    }
    paths
}

/// Core 3.3.0: hides one controller from every program but Core (a Steam Input or "Game sees your controller" game then sees
/// it unplugged) while it is on the monitor. The same path as `hide`: the record is written first, Core is the one program
/// allowed, the watchdog and `restore` put it back if Core goes. Returns the entries hidden (empty: HidHide doesn't list it).
pub fn hide_pad(vendor: u16, product: u16, path: Option<&str>, same_model: usize) -> Result<Vec<String>, String> {
    let _piece = SEQUENCE.lock().unwrap_or_else(|error| error.into_inner());
    let devices = parse_devices(&run(&["--dev-gaming".into()])?);
    let paths = pad_entries(&devices, vendor, product, path, same_model);
    if paths.is_empty() { return Ok(Vec::new()); }
    hide_entries(paths)
}

/// Core 3.3.0: these exact entries hidden again (a controller still on the monitor once a Core Control game showed
/// everything again). The same path and record as `hide_pad`.
pub fn hide_paths(paths: &[String]) -> Result<Vec<String>, String> {
    let _piece = SEQUENCE.lock().unwrap_or_else(|error| error.into_inner());
    if paths.is_empty() { return Ok(Vec::new()); }
    hide_entries(paths.to_vec())
}

/// Hides these entries (the caller holds SEQUENCE): the record first, then HidHide, Core the one program allowed.
fn hide_entries(all: Vec<String>) -> Result<Vec<String>, String> {
    if ending() { return Err(ENDING_SAID.into()); }
    if on(&run(&["--inv-state".into()])?, "--inv-on") {
        return Err("HidHide is set up by another program (inverse mode), so Core left it alone".into());
    }
    let cloak_was_off = !on(&run(&["--cloak-state".into()])?, "--cloak-on");
    let mut record = read_record();
    let paths = to_ask(all.clone(), &record.devices, owes_restore());
    if paths.is_empty() { return Ok(all); }
    if record.devices.is_empty() { record.cloak_was_off = cloak_was_off; }
    note(&mut record, &paths);
    record.pid = std::process::id();
    write_record(&record)?;
    let exe = std::env::current_exe().map_err(|error| error.to_string())?;
    let mut args = vec!["--app-reg".to_string(), exe.to_string_lossy().into_owned()];
    for path in &paths { args.push("--dev-hide".into()); args.push(path.clone()); }
    args.push("--cloak-on".into());
    run(&args).inspect_err(|_| owe(true))?;
    settle_owed(&record.devices, &paths);
    crate::log::info(&format!("[core:screens] hid {} device entries of one controller while it's on the monitor", paths.len()));
    Ok(all)
}

/// Core 3.3.0: shows again only these entries (a controller back on the TV), and takes them off the record. The cloak goes
/// back as it was once Core has nothing else hidden. Safe to call for entries that are no longer hidden.
pub fn show_pad(paths: &[String]) {
    let _piece = SEQUENCE.lock().unwrap_or_else(|error| error.into_inner());
    let mut record = read_record();
    let mine: Vec<String> = paths.iter().filter(|path| record.devices.contains(path)).cloned().collect();
    if mine.is_empty() { return; }
    let mut args = Vec::new();
    for path in &mine { args.push("--dev-unhide".to_string()); args.push(path.clone()); }
    record.devices.retain(|path| !mine.contains(path));
    let last = record.devices.is_empty();
    if last && record.cloak_was_off { args.push("--cloak-off".into()); }
    match run(&args) {
        Ok(_) => crate::log::info(&format!("[core:screens] showed {} device entries of one controller again", mine.len())),
        // Left on the record: the 20 second check, Core's next start, the watchdog or the session's end shows them.
        Err(error) => { crate::log::warn(&format!("[core:screens] couldn't show a controller again yet: {error}")); owe(true); return; }
    }
    if last { record.cloak_was_off = false; }
    if write_record(&record).is_ok() && last { stop_watchdog(); }
}

/// Pure: the watchdog's script. It waits for Core, then undoes what Core's own record says, as Core would. Core 3.3.0 (review):
/// - HidHide takes one client at a time: refused, it tries again for 10 seconds, and the record is cleared only once HidHide
///   took it. Before, one busy moment cleared the record with the controller still hidden, and nothing could show it again.
/// - only a record this same Core wrote: after an update's restart the new Core may have put its own there meanwhile.
#[cfg_attr(not(windows), allow(dead_code))]
fn watchdog_script(pid: u32, record: &str, cli: &str) -> String {
    let quote = |text: &str| format!("'{}'", text.replace('\'', "''"));
    let (record, cli) = (quote(record), quote(cli));
    format!(
        "try {{ Wait-Process -Id {pid} -ErrorAction SilentlyContinue }} catch {{}}; \
         for ($i = 0; $i -lt 20; $i++) {{ \
         try {{ $r = Get-Content -Raw -LiteralPath {record} -ErrorAction Stop | ConvertFrom-Json }} catch {{ Start-Sleep -Milliseconds 500; continue }}; \
         if ($r.pid -ne {pid}) {{ exit }}; \
         $a = @(); foreach ($d in $r.devices) {{ $a += '--dev-unhide'; $a += $d }}; \
         if ($r.cloakWasOff) {{ $a += '--cloak-off' }}; \
         if ($a.Count -eq 0) {{ exit }}; \
         & {cli} @a; \
         if ($LASTEXITCODE -eq 0) {{ Set-Content -LiteralPath {record} -Value '{{}}'; exit }}; \
         Start-Sleep -Milliseconds 500 }}")
}

/// Starts the watchdog that shows the controllers again if Core's process ends without doing it.
#[cfg(windows)]
pub fn start_watchdog() {
    use std::os::windows::process::CommandExt;
    let mut slot = WATCHDOG.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(child) = slot.as_mut() { if matches!(child.try_wait(), Ok(None)) { return; } }
    let (Some(cli), Some(record)) = (cli(), record_path()) else { return };
    let script = watchdog_script(std::process::id(), &record.to_string_lossy(), &cli.to_string_lossy());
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
    fn a_hide_of_the_whole_record_settles_what_was_owed() {
        let text = |list: &[&str]| list.iter().map(|one| one.to_string()).collect::<Vec<_>>();
        assert!(clears_owed(&text(&["A", "B"]), &text(&["B", "A"])));
        assert!(!clears_owed(&text(&["A", "B"]), &text(&["B"])), "A is still owed a showing");
    }

    #[test]
    fn after_a_refused_hide_the_entries_on_the_record_are_asked_for_again() {
        let text = |list: &[&str]| list.iter().map(|one| one.to_string()).collect::<Vec<_>>();
        let mut record = Record { devices: text(&["A"]), ..Default::default() };
        assert_eq!(to_ask(text(&["A", "B"]), &record.devices, false), text(&["B"]), "A is hidden already");
        assert_eq!(to_ask(text(&["A", "B"]), &record.devices, true), text(&["A", "B"]), "HidHide refused since: A may still show");
        note(&mut record, &text(&["A", "B"]));
        assert_eq!(record.devices, text(&["A", "B"]), "each once, or the restore would name it twice");
    }

    #[test]
    fn the_watchdog_clears_the_record_only_once_hidhide_took_it_and_only_its_own_cores() {
        let script = watchdog_script(4242, "C:\\Users\\O'Neil\\hidden.json", "C:\\HidHideCLI.exe");
        assert!(script.contains("Wait-Process -Id 4242") && script.contains("if ($r.pid -ne 4242) { exit }"));
        assert!(script.contains("'C:\\Users\\O''Neil\\hidden.json'"), "a quote in the path is doubled");
        let (asked, taken, cleared) = (script.find("& 'C:").unwrap(), script.find("if ($LASTEXITCODE -eq 0)").unwrap(), script.find("Set-Content").unwrap());
        assert!(asked < taken && taken < cleared);
        assert_eq!(script.matches('{').count(), script.matches('}').count());
    }

    #[test]
    fn sdls_path_names_hidhides_entry() {
        assert_eq!(instance_of_path("\\\\?\\HID#VID_054C&PID_0CE6&MI_03#8&1a2b&0&0000#{4d1e55b2-f16f-11cf-88cb-001111000030}").as_deref(),
            Some("HID\\VID_054C&PID_0CE6&MI_03\\8&1A2B&0&0000"));
        assert_eq!(instance_of_path("XInput#0"), None);
        assert_eq!(instance_of_path(""), None);
    }

    #[test]
    fn one_controller_is_hidden_never_its_twin() {
        let device = |instance: &str, base: &str| Device { instance: instance.into(), xusb: None, vendor: 0x054c, product: 0x0ce6, base: base.into() };
        let devices = vec![
            device("HID\\VID_054C&PID_0CE6&MI_03\\8&AAA&0&0000", "USB\\VID_054C&PID_0CE6\\5&ONE"),
            device("HID\\VID_054C&PID_0CE6&MI_03\\8&AAA&0&0001", "USB\\VID_054C&PID_0CE6\\5&ONE"),
            device("HID\\VID_054C&PID_0CE6&MI_03\\8&BBB&0&0000", "USB\\VID_054C&PID_0CE6\\5&TWO"),
        ];
        let first = "\\\\?\\hid#vid_054c&pid_0ce6&mi_03#8&aaa&0&0000#{4d1e55b2-f16f-11cf-88cb-001111000030}";
        assert_eq!(pad_entries(&devices, 0x054c, 0x0ce6, Some(first), 2).len(), 2, "both entries of the first pad, none of the second");
        assert!(pad_entries(&devices, 0x054c, 0x0ce6, Some(first), 2).iter().all(|path| path.contains("AAA")));
        assert!(pad_entries(&devices, 0x054c, 0x0ce6, Some("XInput#1"), 2).is_empty(), "two of that model and no path: none");
        assert_eq!(pad_entries(&devices[..2], 0x054c, 0x0ce6, None, 1).len(), 2, "the only one of its model: by its ids");
        assert!(pad_entries(&devices, 0x045e, 0x0b13, None, 1).is_empty(), "another model");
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
