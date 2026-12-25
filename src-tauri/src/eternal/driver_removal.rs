//! Core 3.3.0: the drivers behind virtual controllers can be taken out again, from Settings › Controllers.
//!
//! - The two Aster offers there (controller_drivers.rs: Xbox One and Xbox 360 controllers). Out goes exactly the package
//!   that was put in: Windows' own copy of its INF is recognised by the pinned SHA-256, so another program's version of the
//!   same driver is never touched. Windows' pnputil does the work, as it did for the install.
//! - Core Control's own two (HidHide and ViGEmBus, installed by Core's setup from their maker's installers): the maker's own
//!   uninstall, through Windows Installer. A driver taken out here isn't brought back by an update of Core: the elevated
//!   step leaves a note in HKLM\SOFTWARE\Eternal\Core that Setup.cs `Drivers` reads; running Core's setup clears it.
//!
//! Always asked first (src/eternal/devices/drivers.tsx), then by Windows' own prompt. Never while a game runs or is
//! suspended, and never a virtual pad driver while a stream host (Vibepollo, Sunshine…) that uses it is on this PC.

use serde::Serialize;
use tauri::AppHandle;
#[cfg(windows)]
use tauri::Manager;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Driver { XboxOne, Xbox360, HidHide, Vigem }

impl Driver {
    const ALL: [Driver; 4] = [Driver::XboxOne, Driver::Xbox360, Driver::HidHide, Driver::Vigem];
    fn id(self) -> &'static str {
        match self { Self::XboxOne => "xbox-one", Self::Xbox360 => "xbox-360", Self::HidHide => "hidhide", Self::Vigem => "vigem" }
    }
    fn parse(id: &str) -> Option<Self> { Self::ALL.into_iter().find(|driver| driver.id() == id) }
    /// Its Windows service, for the two that have one of a fixed name.
    fn service(self) -> Option<&'static str> {
        match self { Self::HidHide => Some("HidHide"), Self::Vigem => Some("ViGEmBus"), _ => None }
    }
    /// The names its installer goes by in Windows' list of programs, in lower case.
    fn product(self) -> &'static [&'static str] {
        match self {
            Self::HidHide => &["hidhide"],
            Self::Vigem => &["vigem bus driver", "vigembus", "nefarius virtual gamepad emulation bus"],
            _ => &[],
        }
    }
    /// A stream host makes its players' controllers with this driver too.
    fn shared_with_streaming(self) -> bool { matches!(self, Self::XboxOne | Self::Vigem) }
}

/// Pure: whether an entry in Windows' list of programs is this driver's own installer, and one Windows Installer can remove.
fn is_installer(driver: Driver, key: &str, name: &str, publisher: &str) -> bool {
    let guid = key.len() == 38 && key.starts_with('{') && key.ends_with('}')
        && key[1..37].bytes().all(|byte| byte == b'-' || byte.is_ascii_hexdigit());
    let name = name.trim().to_ascii_lowercase();
    guid && publisher.to_ascii_lowercase().contains("nefarius") && driver.product().iter().any(|known| name.starts_with(known))
}

/// Pure: why this driver has to stay for now, in words for him.
fn must_stay(driver: Driver, game: bool, streaming_host: bool) -> Option<&'static str> {
    if game { return Some("Close your games and apps first, the suspended ones too"); }
    (streaming_host && driver.shared_with_streaming()).then_some("Your stream host uses this driver too, so it stays")
}

/// Pure: whether a file in Windows' INF folder is a third party's package ("oem12.inf").
fn is_oem_inf(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name.strip_prefix("oem").and_then(|rest| rest.strip_suffix(".inf"))
        .is_some_and(|number| !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit()))
}

#[derive(Serialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Drivers {
    /// Core Control's own, when its installer is on this PC.
    hidhide: bool,
    vigem: bool,
    /// A stream host is installed: the virtual pad drivers stay with it.
    streaming_host: bool,
}

#[tauri::command]
pub async fn core_drivers() -> Drivers {
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(windows)]
        return Drivers { hidhide: native::there(Driver::HidHide), vigem: native::there(Driver::Vigem),
            streaming_host: super::vibepollo::state().service.is_some() };
        #[cfg(not(windows))]
        Drivers::default()
    }).await.unwrap_or_default()
}

/// Takes one driver out. Ok(true): Windows finishes it at the next restart.
#[tauri::command]
pub async fn core_driver_remove(app: AppHandle, id: String) -> Result<bool, String> {
    let driver = Driver::parse(&id).ok_or("Core doesn't know that driver")?;
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || native::ask(&app, driver)).await
        .map_err(|_| "The driver couldn't be removed".to_owned())?;
    #[cfg(not(windows))]
    { let _ = (app, driver.service()); Err("This needs Windows".into()) }
}

/// `aster.exe --core-remove-driver <id>`, started elevated by `native::ask`. The exit code is the answer.
pub fn remove_from_command_line() {
    #[cfg(windows)]
    {
        let arguments: Vec<String> = std::env::args().skip(2).collect();
        let code = match arguments.as_slice() {
            [id] => Driver::parse(id).map_or(native::EXIT_USAGE, native::remove),
            _ => native::EXIT_USAGE,
        };
        std::process::exit(code as i32);
    }
}

#[cfg(windows)]
mod native {
    use super::*;
    use crate::controller_drivers::{digest, inf_digests, root_devices, run_elevated, Kind};
    use std::os::windows::process::CommandExt;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, Ordering};
    use winreg::{enums::{HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY}, RegKey};

    pub(super) const EXIT_USAGE: u32 = 64;
    /// What is installed isn't the package Core put in: nothing was changed.
    const EXIT_NOT_OURS: u32 = 72;
    const EXIT_FAILED: u32 = 73;
    const EXIT_RESTART: u32 = 3010;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    /// Setup.cs `Drivers` reads the same key and value names.
    const NOTES: &str = r"SOFTWARE\Eternal\Core";

    static BUSY: AtomicBool = AtomicBool::new(false);

    fn windows_folder() -> PathBuf {
        std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
    }

    fn kind(driver: Driver) -> Option<Kind> {
        match driver { Driver::XboxOne => Some(Kind::XboxOne), Driver::Xbox360 => Some(Kind::Xbox360), _ => None }
    }

    /// The driver's own entries in Windows' list of programs (product codes).
    fn products(driver: Driver) -> Vec<String> {
        let mut found = Vec::new();
        for view in [KEY_WOW64_64KEY, KEY_WOW64_32KEY] {
            let Ok(list) = RegKey::predef(HKEY_LOCAL_MACHINE)
                .open_subkey_with_flags(r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall", KEY_READ | view) else { continue };
            for key in list.enum_keys().flatten() {
                let Ok(entry) = list.open_subkey_with_flags(&key, KEY_READ | view) else { continue };
                let text = |name: &str| entry.get_value::<String, _>(name).unwrap_or_default();
                if is_installer(driver, &key, &text("DisplayName"), &text("Publisher")) && !found.contains(&key) { found.push(key); }
            }
        }
        found
    }

    /// Installed, by an installer that can take it out again.
    pub(super) fn there(driver: Driver) -> bool {
        driver.service().is_some_and(|name| RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey(format!(r"SYSTEM\CurrentControlSet\Services\{name}")).is_ok()) && !products(driver).is_empty()
    }

    fn game_about(app: &AppHandle) -> bool {
        !app.state::<crate::store::AppState>().running.lock().unwrap_or_else(|error| error.into_inner()).is_empty()
            || crate::eternal::resume::any_parked() || !crate::eternal::control::own_pads().is_empty()
    }

    pub(super) fn ask(app: &AppHandle, driver: Driver) -> Result<bool, String> {
        if let Some(reason) = must_stay(driver, game_about(app), crate::eternal::vibepollo::state().service.is_some()) { return Err(reason.into()); }
        if BUSY.swap(true, Ordering::AcqRel) { return Err("A driver is already being removed".into()); }
        struct Done;
        impl Drop for Done { fn drop(&mut self) { BUSY.store(false, Ordering::Release); } }
        let _done = Done;
        // Nothing stays hidden behind a driver that goes.
        if driver == Driver::HidHide { crate::eternal::control::hidhide::restore(); }
        crate::log::info(&format!("[core:drivers] {}: removal asked for", driver.id()));
        let code = run_elevated(&format!("--core-remove-driver {}", driver.id()), || {}).map_err(|declined| {
            crate::log::info(&format!("[core:drivers] {}: {}, nothing was changed", driver.id(),
                if declined { "Windows' prompt was refused" } else { "the elevated step couldn't start" }));
            if declined { "Windows didn't get permission, so the driver stays" } else { "The driver couldn't be removed" }.to_owned()
        })?;
        crate::log::info(&format!("[core:drivers] {}: removal ended with {code}", driver.id()));
        match code {
            0 => Ok(false),
            EXIT_RESTART => Ok(true),
            EXIT_NOT_OURS => Err("Another program put this driver here, so Core leaves it".into()),
            _ => Err("Windows couldn't remove the driver".into()),
        }
    }

    fn run(program: &str, arguments: &[&str]) -> Option<u32> {
        std::process::Command::new(windows_folder().join("System32").join(program)).args(arguments)
            .creation_flags(CREATE_NO_WINDOW).status().ok()?.code().map(|code| code as u32)
    }

    /// The elevated half.
    pub(super) fn remove(driver: Driver) -> u32 {
        match kind(driver) { Some(kind) => remove_package(kind), None => remove_product(driver) }
    }

    fn remove_package(kind: Kind) -> u32 {
        let wanted = inf_digests(kind);
        let mut infs: Vec<(usize, String)> = Vec::new();
        let Ok(folder) = std::fs::read_dir(windows_folder().join("INF")) else { return EXIT_FAILED };
        for entry in folder.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if !is_oem_inf(&name) || entry.metadata().map_or(true, |data| data.len() > 1 << 20) { continue; }
            let Ok(bytes) = std::fs::read(entry.path()) else { continue };
            let found = digest(&bytes);
            if let Some(index) = wanted.iter().position(|known| *known == found) { infs.push((index, name)); }
        }
        // The driver itself is the last of its INF files: without it, what answers there is somebody else's.
        if !infs.iter().any(|(index, _)| index + 1 == wanted.len()) { return EXIT_NOT_OURS; }
        let mut restart = false;
        for device in root_devices(kind) {
            match run("pnputil.exe", &["/remove-device", &device]) { Some(0) => {}, Some(EXIT_RESTART) => restart = true, _ => return EXIT_FAILED }
        }
        // The other way round from the install.
        infs.sort_by(|a, b| b.0.cmp(&a.0));
        for (_, name) in &infs {
            match run("pnputil.exe", &["/delete-driver", name, "/uninstall"]) { Some(0) => {}, Some(EXIT_RESTART) => restart = true, _ => return EXIT_FAILED }
        }
        if restart { EXIT_RESTART } else { 0 }
    }

    fn remove_product(driver: Driver) -> u32 {
        let products = products(driver);
        if products.is_empty() { return EXIT_NOT_OURS; }
        let mut restart = false;
        for product in &products {
            match run("msiexec.exe", &["/x", product, "/qn", "/norestart"]) {
                // 1605: already gone.
                Some(0 | 1605) => {}
                Some(EXIT_RESTART | 1641) => restart = true,
                _ => return EXIT_FAILED,
            }
        }
        // An update of Core doesn't bring it back.
        if let (Some(service), Ok((key, _))) = (driver.service(), RegKey::predef(HKEY_LOCAL_MACHINE).create_subkey(NOTES)) {
            let _ = key.set_value(format!("Without{service}"), &1u32);
        }
        if restart { EXIT_RESTART } else { 0 }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_drivers_own_installer_is_ever_removed() {
        let key = "{8A3C2E10-1B2C-4D3E-9F00-0123456789AB}";
        assert!(is_installer(Driver::HidHide, key, "HidHide", "Nefarius Software Solutions e.U."));
        assert!(is_installer(Driver::Vigem, key, "ViGEm Bus Driver", "Nefarius Software Solutions e.U."));
        assert!(!is_installer(Driver::HidHide, key, "ViGEm Bus Driver", "Nefarius Software Solutions e.U."));
        assert!(!is_installer(Driver::HidHide, key, "HidHide", "Somebody Else"));
        assert!(!is_installer(Driver::HidHide, "HidHide 1.5.230", "HidHide", "Nefarius Software Solutions e.U."), "not a product code");
        assert!(!is_installer(Driver::XboxOne, key, "", "Nefarius"));
    }

    #[test]
    fn a_driver_in_use_stays() {
        for driver in Driver::ALL {
            assert_eq!(Driver::parse(driver.id()), Some(driver));
            assert!(must_stay(driver, true, false).is_some());
            assert!(must_stay(driver, false, false).is_none());
        }
        assert!(must_stay(Driver::XboxOne, false, true).is_some());
        assert!(must_stay(Driver::Vigem, false, true).is_some());
        assert!(must_stay(Driver::HidHide, false, true).is_none());
        assert_eq!(Driver::parse("gameinput"), None);
    }

    #[test]
    fn windows_copies_of_third_party_packages_are_named_oem() {
        assert!(is_oem_inf("oem12.inf") && is_oem_inf("OEM3.INF"));
        assert!(!is_oem_inf("oem.inf") && !is_oem_inf("oem12.pnf") && !is_oem_inf("usb.inf") && !is_oem_inf("oemx1.inf"));
    }

    #[test]
    fn a_package_is_known_by_its_pinned_infs() {
        use crate::controller_drivers::{inf_digests, Kind};
        assert_eq!(inf_digests(Kind::XboxOne).len(), 1);
        assert_eq!(inf_digests(Kind::Xbox360).len(), 2);
    }
}
