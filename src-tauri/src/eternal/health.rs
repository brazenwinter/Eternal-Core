//! Core 1.4.0, Settings › System › Health: the PC-side checks behind each row (the frontend adds Steam's
//! library, emulators, RomM, the display and sound outputs, which it already reads). Every probe is read-only,
//! needs no administrator rights and fails soft (None = couldn't tell). Nothing here reads a password, a
//! recovery key, a sign-in token or the contents of a credential: only whether things exist and are switched on.
//!
//! The fixes are few and reversible: Windows' setup screens off (per user, the previous values kept beside
//! Core's data), and three that Windows asks permission for (drivers out of Windows Update, controller wake,
//! a clock sync). Each runs only on the player's press.

use serde::{Deserialize, Serialize};

#[derive(Serialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SystemHealth {
    pub steam_installed: bool,
    pub steam_running: bool,
    /// Steam's own "active user" while it runs (an account number, never shown or kept).
    pub steam_signed_in: Option<bool>,
    pub lossless_installed: bool,
    pub lossless_admin_mismatch: bool,
    pub auto_sign_in: Option<bool>,
    /// Windows' own BitLocker state for the system drive, as Explorer shows it: "on", "off", "suspended",
    /// "encrypting", "decrypting", or "waiting" (device encryption not yet backed up to an account).
    pub bitlocker: Option<String>,
    pub setup_screens_off: Option<bool>,
    pub drivers_held: Option<bool>,
    /// Controllers and receivers Windows lets wake the PC (names), or None when Windows couldn't say.
    pub wake_armed: Option<Vec<String>>,
    /// Ones that could be allowed to.
    pub wake_possible: Vec<String>,
    /// PC clock minus network time, in seconds.
    pub clock_offset: Option<i64>,
}

/// Core 4.0.0 (N0113): the devices asked for that Windows still doesn't let wake the PC.
fn still_unarmed(asked: &[String], armed: &[String]) -> Vec<String> {
    asked.iter().filter(|name| !name.contains('"') && !armed.contains(name)).cloned().collect()
}

/// Names that point at a controller, its receiver or the Bluetooth radio, never a hub, keyboard or mouse.
fn controllerish(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    if ["hub", "keyboard", "mouse", "root", "ethernet", "gbe", "network", "wi-fi", "wifi", "lan "].iter().any(|word| lower.contains(word)) { return false; }
    ["xbox", "controller", "gamepad", "8bitdo", "dualsense", "wireless adapter", "receiver", "steam", "bluetooth", "puck", "dongle"]
        .iter().any(|word| lower.contains(word))
}

#[cfg(windows)]
mod native {
    use std::os::windows::process::CommandExt;
    use winreg::{enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ}, RegKey};

    const NO_WINDOW: u32 = 0x0800_0000;
    pub const DELIVERY: &str = r"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager";
    pub const ENGAGEMENT: &str = r"Software\Microsoft\Windows\CurrentVersion\UserProfileEngagement";
    /// Windows' "Let's finish setting up", the welcome after updates, and its tips and suggestions.
    pub const SETUP_SCREENS: [(&str, &str); 7] = [
        (ENGAGEMENT, "ScoobeSystemSettingEnabled"),
        (DELIVERY, "SubscribedContent-310093Enabled"),
        (DELIVERY, "SubscribedContent-338389Enabled"),
        (DELIVERY, "SubscribedContent-338388Enabled"),
        (DELIVERY, "SubscribedContent-338393Enabled"),
        (DELIVERY, "SubscribedContent-353694Enabled"),
        (DELIVERY, "SubscribedContent-353696Enabled"),
    ];

    pub fn user_u32(key: &str, name: &str) -> Option<u32> {
        RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(key, KEY_READ).ok()?.get_value::<u32, _>(name).ok()
    }
    pub fn machine_u32(key: &str, name: &str) -> Option<u32> {
        RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey_with_flags(key, KEY_READ).ok()?.get_value::<u32, _>(name).ok()
    }
    pub fn machine_text(key: &str, name: &str) -> Option<String> {
        RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey_with_flags(key, KEY_READ).ok()?.get_value::<String, _>(name).ok()
    }
    pub fn set_user_u32(key: &str, name: &str, value: u32) -> bool {
        let Ok((sub, _)) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(key) else { return false };
        sub.set_value(name, &value).is_ok()
    }

    /// A short console command with no window, its output as text (at most 10 seconds).
    /// Core 4.0.0 (code check N0112): the reading happens on a helper thread, but the process stays here, so one that hangs is
    /// ended at the time limit instead of staying behind with its waiting thread.
    pub fn output(program: &str, args: &[&str]) -> Option<String> {
        use std::io::Read;
        let mut child = std::process::Command::new(program).args(args).creation_flags(NO_WINDOW)
            .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null())
            .spawn().ok()?;
        let mut stdout = child.stdout.take()?;
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = stdout.by_ref().take(256 * 1024).read_to_end(&mut bytes);
            let _ = tx.send(bytes);
        });
        match rx.recv_timeout(std::time::Duration::from_secs(10)) {
            Ok(bytes) => { let _ = child.wait(); Some(String::from_utf8_lossy(&bytes).into_owned()) }
            Err(_) => { let _ = child.kill(); let _ = child.wait(); None }
        }
    }

    /// Runs `program` with `args` as administrator (Windows asks first) and waits up to two minutes.
    pub fn elevated(program: &str, args: &str) -> Result<(), String> {
        use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
        use windows_sys::Win32::{
            Foundation::{GetLastError, ERROR_CANCELLED},
            System::Threading::{GetExitCodeProcess, WaitForSingleObject},
            UI::Shell::{ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW},
        };
        let wide = |text: &str| text.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let (file, verb, params) = (wide(program), wide("runas"), wide(args));
        let process = unsafe {
            let mut info: SHELLEXECUTEINFOW = std::mem::zeroed();
            info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
            info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
            info.lpVerb = verb.as_ptr();
            info.lpFile = file.as_ptr();
            info.lpParameters = params.as_ptr();
            info.nShow = 0;
            if ShellExecuteExW(&mut info) == 0 {
                return Err(if GetLastError() == ERROR_CANCELLED { "Windows didn't get permission".into() } else { "Couldn't start the fix".into() });
            }
            if info.hProcess.is_null() { return Ok(()); }
            OwnedHandle::from_raw_handle(info.hProcess)
        };
        unsafe { WaitForSingleObject(process.as_raw_handle(), 120_000) };
        let mut code = 1u32;
        unsafe { GetExitCodeProcess(process.as_raw_handle(), &mut code) };
        if code == 0 { Ok(()) } else { Err(format!("The fix ended with {code}")) }
    }
}

#[cfg(windows)]
fn bitlocker() -> Option<String> {
    // Explorer's own padlock state for the system drive, read through the Shell (no administrator rights).
    let drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into());
    if drive.len() != 2 || !drive.ends_with(':') { return None; }
    let script = format!("(New-Object -ComObject Shell.Application).NameSpace('{drive}\\').Self.ExtendedProperty('System.Volume.BitLockerProtection')");
    let text = native::output("powershell.exe", &["-NoProfile", "-NonInteractive", "-Command", &script])?;
    Some(match text.trim().parse::<i32>().ok()? {
        1 | 6 => "on", 2 => "off", 3 => "encrypting", 4 => "decrypting", 5 => "suspended", 8 => "waiting", _ => return None,
    }.to_owned())
}

#[cfg(windows)]
fn wake_lists() -> (Option<Vec<String>>, Vec<String>) {
    let list = |query: &str| native::output("powercfg.exe", &["/devicequery", query]).map(|text| text.lines()
        .map(str::trim).filter(|line| !line.is_empty() && *line != "NONE" && controllerish(line))
        .map(str::to_owned).take(32).collect::<Vec<_>>());
    let armed = list("wake_armed");
    let possible = list("wake_programmable").unwrap_or_default().into_iter()
        .filter(|name| !armed.as_ref().is_some_and(|armed| armed.contains(name))).collect();
    (armed, possible)
}

async fn clock_offset() -> Option<i64> {
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(8)).user_agent("Core-clock-check").build().ok()?;
    let sent = std::time::SystemTime::now();
    let response = client.head("https://api.github.com/").send().await.ok()?;
    let received = std::time::SystemTime::now();
    let date = httpdate::parse_http_date(response.headers().get("date")?.to_str().ok()?).ok()?;
    let to_secs = |time: std::time::SystemTime| time.duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_secs_f64());
    let middle = (to_secs(sent)? + to_secs(received)?) / 2.0;
    // The header has whole seconds: anything under two seconds is noise.
    let offset = (middle - to_secs(date)? - 0.5).round() as i64;
    Some(if offset.abs() < 2 { 0 } else { offset })
}

#[cfg(windows)]
fn read() -> SystemHealth {
    let lossless = super::lossless::state();
    let steam_running = super::procs::running("steam.exe");
    let active = native::user_u32(r"Software\Valve\Steam\ActiveProcess", "ActiveUser");
    let winlogon = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon";
    // Only whether Windows signs in by itself: AutoAdminLogon and a user name, never the password value.
    let auto_sign_in = native::machine_text(winlogon, "AutoAdminLogon").map(|value| {
        value.trim() == "1" && native::machine_text(winlogon, "DefaultUserName").is_some_and(|name| !name.trim().is_empty())
    });
    let setup_screens_off = {
        let values: Vec<Option<u32>> = native::SETUP_SCREENS.iter().map(|(key, name)| native::user_u32(key, name)).collect();
        // A value Windows never wrote is on.
        Some(values.iter().all(|value| *value == Some(0)))
    };
    let policy = r"SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate";
    let drivers_held = Some(native::machine_u32(policy, "ExcludeWUDriversInQualityUpdate") == Some(1)
        || native::machine_u32(r"SOFTWARE\Microsoft\Windows\CurrentVersion\DriverSearching", "SearchOrderConfig") == Some(0));
    let (wake_armed, wake_possible) = wake_lists();
    SystemHealth {
        steam_installed: crate::library::steam::steam_client().is_some(),
        steam_running,
        steam_signed_in: steam_running.then(|| active.is_some_and(|id| id != 0)),
        lossless_installed: lossless.installed,
        lossless_admin_mismatch: lossless.admin_mismatch,
        auto_sign_in,
        bitlocker: bitlocker(),
        setup_screens_off,
        drivers_held,
        wake_armed,
        wake_possible,
        clock_offset: None,
    }
}

#[cfg(not(windows))]
fn read() -> SystemHealth { SystemHealth::default() }

pub async fn check() -> SystemHealth {
    let mut health = tauri::async_runtime::spawn_blocking(read).await.unwrap_or_default();
    health.clock_offset = clock_offset().await;
    health
}

/// What Core changed for "Windows setup screens off": the values as they were, so they can go back.
#[derive(Serialize, Deserialize, Default)]
struct Undo { values: Vec<(String, String, Option<u32>)> }

fn undo_file() -> std::path::PathBuf { crate::paths::get().data().join("core-health-undo.json") }

/// One fix, by id: "setup-screens", "drivers" (asks Windows), "wake" (asks Windows), "clock" (asks Windows),
/// "steam" (starts Steam). Anything else is refused.
pub async fn fix(id: &str) -> Result<(), String> {
    crate::log::info(&format!("[core] health: fix {id}"));
    let id = id.to_owned();
    tauri::async_runtime::spawn_blocking(move || fix_now(&id)).await.map_err(|_| "Couldn't fix it".to_owned())?
}

#[cfg(windows)]
fn fix_now(id: &str) -> Result<(), String> {
    match id {
        "steam" => super::steam_controller::start_steam(),
        "setup-screens" => {
            // Core 3.4.0: Windows' own values are saved first (temp file + rename) and only then changed, so a
            // failed write or a half-done change never leaves the originals unrecorded. A record that can't be
            // read stops the fix rather than being replaced by one holding Core's own zeros.
            let path = undo_file();
            let mut undo: Undo = match std::fs::read(&path) {
                Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| {
                    crate::log::warn("[core:health] setup screens: the saved originals can't be read; nothing changed");
                    "Core's note of your original settings can't be read, so it changed nothing".to_owned()
                })?,
                Err(_) => Undo::default(),
            };
            for (key, name) in native::SETUP_SCREENS {
                if !undo.values.iter().any(|(k, n, _)| k == key && n == name) {
                    undo.values.push((key.to_owned(), name.to_owned(), native::user_u32(key, name)));
                }
            }
            let bytes = serde_json::to_vec(&undo).map_err(|_| "Couldn't save your original settings".to_owned())?;
            let temporary = path.with_extension("json.tmp");
            if let Err(error) = std::fs::write(&temporary, bytes).and_then(|()| std::fs::rename(&temporary, &path)) {
                let _ = std::fs::remove_file(&temporary);
                crate::log::warn(&format!("[core:health] setup screens: originals not saved ({error}); nothing changed"));
                return Err("Couldn't save your original settings, so Core changed nothing".into());
            }
            for (key, name) in native::SETUP_SCREENS {
                if !native::set_user_u32(key, name, 0) { return Err("Windows didn't take the change".into()); }
            }
            Ok(())
        }
        "drivers" => native::elevated("reg.exe",
            r#"add "HKLM\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate" /v ExcludeWUDriversInQualityUpdate /t REG_DWORD /d 1 /f"#),
        "clock" => native::elevated("cmd.exe", "/c net start w32time & w32tm /resync /force"),
        "wake" => {
            let (_, possible) = wake_lists();
            if possible.is_empty() { return Err("Windows offers no controller to wake the PC".into()); }
            // Names come from Windows' own list; a quote would end the argument, so such a name is left out.
            let commands: Vec<String> = possible.iter().filter(|name| !name.contains('"'))
                .map(|name| format!("powercfg /deviceenablewake \"{name}\"")).collect();
            if commands.is_empty() { return Err("Windows offers no controller to wake the PC".into()); }
            native::elevated("cmd.exe", &format!("/c {}", commands.join(" & ")))?;
            // Core 4.0.0 (code check N0113): cmd answers with the last command's code only, so Core looks again.
            let (armed, _) = wake_lists();
            let refused = still_unarmed(&possible, armed.as_deref().unwrap_or(&[]));
            if refused.is_empty() { Ok(()) } else { Err(format!("Windows didn't let {} wake the PC", refused.join(", "))) }
        }
        // Core 4.0.0 (tour 5): Lossless Scaling runs as administrator; Core opens it so he can switch that off in its settings.
        "lossless-open" => super::lossless::open_window(),
        _ => Err("Unknown fix".into()),
    }
}

#[cfg(not(windows))]
fn fix_now(_id: &str) -> Result<(), String> { Err("Only on Windows".into()) }

#[cfg(test)]
mod tests {
    #[test]
    fn only_controllers_and_receivers_wake_the_pc() {
        assert!(super::controllerish("Xbox Wireless Adapter for Windows"));
        assert!(super::controllerish("Intel(R) Wireless Bluetooth(R)"));
        assert!(super::controllerish("HID-compliant game controller"));
        assert!(!super::controllerish("USB Root Hub (USB 3.0)"));
        assert!(!super::controllerish("HID Keyboard Device"));
        assert!(!super::controllerish("Realtek PCIe GbE Family Controller"));
    }

    #[test]
    fn the_wake_fix_names_every_device_still_refused() {
        // Core 4.0.0 (code check N0113): cmd's code is only the last command's.
        let asked = vec!["Xbox Wireless Adapter".to_owned(), "8BitDo Receiver".to_owned()];
        assert_eq!(super::still_unarmed(&asked, &["8BitDo Receiver".to_owned()]), vec!["Xbox Wireless Adapter".to_owned()]);
        assert!(super::still_unarmed(&asked, &asked).is_empty());
    }
}
