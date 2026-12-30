//! The installed Radeon driver, and AMD Software to update it. Core never downloads or installs
//! drivers. AMD publishes no API for its latest driver, so Core doesn't guess one: it shows the
//! installed version and opens AMD Software, which checks for updates itself.
//!
//! Core 3.5.0 (his 3.4.0 tour, item 31): the card shown is the graphics card (the RX 9070 XT), never the small graphics
//! chip in the processor, with its driver version and date; and Core looks for the newest driver inside Core: first on
//! AMD's own driver page for that card, and only when that page can't be read, what Windows Update offers (said so). It
//! says "up to date" only when AMD's own page names the version installed or an older one.

use serde::Serialize;

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Driver {
    /// The card, as the driver names it (e.g. "AMD Radeon RX 7900 XTX").
    pub name: String,
    /// AMD Software's own version (e.g. "24.12.1"), when the driver records it.
    pub version: Option<String>,
    /// Windows' driver version (e.g. "32.0.12033.1030").
    pub driver_version: Option<String>,
    /// AMD Software is installed, so it can be opened.
    pub software: bool,
    /// Core 3.5.0: the driver's date as Windows records it (e.g. "11-20-2025").
    pub date: Option<String>,
}

/// Core 3.5.0 (item 31): the newest driver Core could find, and where it found it.
#[derive(Serialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Newest {
    /// "amd" (AMD's own page), "windows-update" (AMD's page couldn't be read) or "none".
    pub source: String,
    /// The Adrenalin version AMD's page names (e.g. "25.12.1"), or Windows Update's title for the driver.
    pub version: Option<String>,
    /// AMD's page names this version or an older one as the newest: the only case Core says up to date.
    pub up_to_date: bool,
    /// Why AMD's page wasn't read, for the row's line and the log.
    pub note: Option<String>,
}

/// Pure: an adapter that is the processor's graphics chip, not a graphics card. AMD names those "AMD Radeon(TM) Graphics"
/// or "Radeon Vega", with no model; a card has "RX", "PRO" or "Instinct" in its name.
pub fn integrated(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let card = lower.contains("rx ") || lower.contains("radeon pro") || lower.contains("instinct");
    !card && (lower.contains("graphics") || lower.contains("vega"))
}

/// Pure: the newest Adrenalin version written on AMD's driver page ("Adrenalin Edition 25.12.1", "Adrenalin 25.12.1").
pub fn newest_on_page(html: &str) -> Option<String> {
    let mut best: Option<(u32, u32, u32)> = None;
    let mut rest = html;
    while let Some(at) = rest.find("Adrenalin") {
        let after = &rest[at + "Adrenalin".len()..];
        let tail = after.trim_start_matches(|c: char| c == ' ' || c == '\u{a0}').trim_start_matches("Edition").trim_start_matches(|c: char| c == ' ' || c == '\u{a0}');
        let digits: String = tail.chars().take_while(|c| c.is_ascii_digit() || *c == '.').collect();
        let parts: Vec<u32> = digits.split('.').filter_map(|part| part.parse().ok()).collect();
        if parts.len() == 3 && (20..=40).contains(&parts[0]) && (1..=12).contains(&parts[1]) {
            let found = (parts[0], parts[1], parts[2]);
            if best.map_or(true, |known| found > known) { best = Some(found); }
        }
        rest = after;
    }
    best.map(|(a, b, c)| format!("{a}.{b}.{c}"))
}

/// Pure: the installed version is the newest AMD names, or newer (a preview driver). Unknown either side: not up to date.
pub fn is_up_to_date(installed: Option<&str>, newest: &str) -> bool {
    let parse = |text: &str| -> Option<Vec<u32>> { text.split('.').map(|part| part.trim().parse().ok()).collect() };
    match (installed.and_then(parse), parse(newest)) { (Some(mine), Some(theirs)) => mine >= theirs, _ => false }
}

/// Pure: AMD's driver page for a Radeon card, from its name ("AMD Radeon RX 9070 XT" → .../radeon-rx-9000-series/amd-radeon-rx-9070-xt.html).
pub fn page_for(name: &str) -> Option<String> {
    let lower = name.to_ascii_lowercase().replace("(tm)", "").replace('™', "");
    let model = lower.split("rx").nth(1)?.trim();
    let number: String = model.chars().take_while(|c| c.is_ascii_digit()).collect();
    if number.len() != 4 { return None; }
    let series = format!("radeon-rx-{}000-series", &number[..1]);
    let slug = format!("amd-radeon-rx-{}", model.split_whitespace().collect::<Vec<_>>().join("-"));
    Some(format!("https://www.amd.com/en/support/downloads/drivers.html/graphics/radeon-rx/{series}/{slug}.html"))
}

/// AMD Software: Adrenalin Edition's program, in its usual places.
fn software_path() -> Option<std::path::PathBuf> {
    let program_files = std::env::var_os("ProgramFiles").map(std::path::PathBuf::from)
        .unwrap_or_else(|| std::path::PathBuf::from(r"C:\Program Files"));
    Some(program_files.join(r"AMD\CNext\CNext\RadeonSoftware.exe")).filter(|path| path.is_file())
}

#[cfg(windows)]
pub fn installed() -> Option<Driver> {
    use winreg::{enums::{HKEY_LOCAL_MACHINE, KEY_READ}, RegKey};
    // The display adapter class: one numbered subkey per installed adapter driver.
    let class = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey_with_flags(r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}", KEY_READ).ok()?;
    let software = software_path().is_some();
    // Core 3.5.0 (item 31): every AMD adapter, then the graphics card first (the processor's chip only when it's the only one),
    // the one with the most memory of its own among cards.
    let mut found: Vec<(bool, u64, Driver)> = class.enum_keys().flatten().filter(|name| name.len() == 4 && name.bytes().all(|b| b.is_ascii_digit())).filter_map(|name| {
        let key = class.open_subkey_with_flags(&name, KEY_READ).ok()?;
        let provider: String = key.get_value("ProviderName").ok()?;
        if !provider.to_ascii_lowercase().contains("advanced micro devices") { return None; }
        let read = |value: &str| key.get_value::<String, _>(value).ok().map(|text| text.trim().to_string()).filter(|text| !text.is_empty());
        let memory = key.get_value::<u64, _>("HardwareInformation.qwMemorySize").ok()
            .or_else(|| key.get_raw_value("HardwareInformation.MemorySize").ok().and_then(|raw| raw.bytes.get(..4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as u64)))
            .unwrap_or(0);
        let name = read("DriverDesc").unwrap_or_else(|| "AMD Radeon".into());
        Some((integrated(&name), memory, Driver {
            name, version: read("RadeonSoftwareVersion"), driver_version: read("DriverVersion"), software, date: read("DriverDate"),
        }))
    }).collect();
    found.sort_by_key(|(chip, memory, _)| (*chip, std::cmp::Reverse(*memory)));
    if found.len() > 1 { crate::log::info(&format!("[core:driver] {} AMD adapters; showing {}", found.len(), found[0].2.name)); }
    found.into_iter().next().map(|(_, _, driver)| driver)
}
#[cfg(not(windows))]
pub fn installed() -> Option<Driver> { None }

/// Core 3.5.0 (item 31): the newest driver for this card. AMD's own page first; AMD has no official way for this, so when
/// the page can't be read (refused, changed, no network) Core asks Windows Update instead and says so.
pub async fn newest(driver: &Driver) -> Newest {
    let note = match page_for(&driver.name) {
        None => "Core doesn't know AMD's page for this card".to_owned(),
        Some(url) => match read_page(&url).await {
            Ok(html) => match newest_on_page(&html) {
                Some(version) => {
                    let up_to_date = is_up_to_date(driver.version.as_deref(), &version);
                    crate::log::info(&format!("[core:driver] AMD's page names {version}; installed {:?}", driver.version));
                    return Newest { source: "amd".into(), version: Some(version), up_to_date, note: None };
                }
                None => "AMD's page didn't name a version".to_owned(),
            },
            Err(error) => error,
        },
    };
    crate::log::warn(&format!("[core:driver] AMD's page wasn't read ({note}); asking Windows Update"));
    let offered = tauri::async_runtime::spawn_blocking(windows_update_offer).await.ok().flatten();
    Newest { source: if offered.is_some() { "windows-update".into() } else { "none".into() }, version: offered, up_to_date: false, note: Some(note) }
}

async fn read_page(url: &str) -> Result<String, String> {
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(12))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")
        .build().map_err(|error| error.to_string())?;
    let response = client.get(url).send().await.map_err(|_| "AMD's page didn't answer".to_owned())?;
    if !response.status().is_success() { return Err(format!("AMD's page answered {}", response.status().as_u16())); }
    response.text().await.map_err(|_| "AMD's page didn't come through".to_owned())
}

/// What Windows Update offers for an AMD display driver, not installed yet: its title. Asks Windows' own update agent.
#[cfg(windows)]
fn windows_update_offer() -> Option<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let script = "$s=(New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher();\
        $r=$s.Search(\"IsInstalled=0 and Type='Driver'\");\
        $r.Updates | Where-Object { $_.DriverManufacturer -match 'AMD|Advanced Micro' -and $_.DriverClass -match 'Display' } | Select-Object -First 1 -ExpandProperty Title";
    let output = std::process::Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW).output().ok()?;
    let title = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    (!title.is_empty()).then_some(title)
}
#[cfg(not(windows))]
fn windows_update_offer() -> Option<String> { None }

/// Opens AMD Software (it offers the update itself, on its Home page).
pub fn open_software() -> Result<(), String> {
    let exe = software_path().ok_or("AMD Software isn't installed")?;
    std::process::Command::new(exe).spawn().map(|_| ()).map_err(|error| format!("Couldn't open AMD Software: {error}"))
}

// ——— Core 4.0.0 (his 3.5.0 tour, item 22: "no way to tell if amd drivers are updating") ———
// Core opened AMD Software and looked away. Now, once he opens it from Core, the row follows along: installing, then
// "Updated to 26.12.1" or "Restart to finish". AMD gives other programs no signal and no percentage, so Core reads three signs
// together (from Gemini's pages, unproven on his PC): AMD's installer running (InstallManagerApp.exe, signed by Advanced Micro
// Devices), its log being written (C:\Program Files\AMD\CIM\Log\Install.log), then the installed version changing. The watch
// is kept on disk, so a restart in the middle (AMD's factory reset restarts the PC) is picked up after it. Core installs
// nothing; it only follows.

use serde::Deserialize;

/// The watch as kept on disk and shown by the row.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Watch {
    /// "waiting" (AMD Software opened), "installing", "restart" (installer done, version unchanged), "updated", "idle".
    pub phase: String,
    /// The version installed when the watch began, and the newest AMD's page named then.
    pub from: Option<String>,
    pub target: Option<String>,
    /// The version installed now (set when it changed).
    pub version: Option<String>,
    /// Unix seconds: when it began, when a sign was last seen, the PC's boot time when last looked at.
    pub started: u64,
    pub last_sign: u64,
    pub boot: u64,
    /// A restart happened during the watch.
    pub restarted: bool,
}

/// What the three signs say now.
#[derive(Clone, Debug, Default)]
pub struct Signs { pub installer: bool, pub log_written: bool, pub version: Option<String>, pub now: u64, pub boot: u64 }

/// After the installer and its log go quiet this long with the version unchanged, it's waiting for a restart.
pub const QUIET_S: u64 = 90;
/// AMD Software opened but nothing installs this long: the watch ends quietly.
pub const WAITING_S: u64 = 30 * 60;
/// After a restart, the installer may go on (a factory reset): this long without a sign and the version unchanged, it ends.
pub const AFTER_RESTART_S: u64 = 15 * 60;
/// "Restart to finish" is said for at most a day.
pub const RESTART_S: u64 = 24 * 3600;

pub fn live(watch: &Watch) -> bool { matches!(watch.phase.as_str(), "waiting" | "installing" | "restart") }

/// Pure: the next state of the watch from the signs.
pub fn step(watch: &Watch, signs: &Signs) -> Watch {
    let mut next = watch.clone();
    if !live(watch) { return next; }
    if signs.boot != 0 && watch.boot != 0 && signs.boot.abs_diff(watch.boot) > 120 {
        next.restarted = true;
        next.last_sign = signs.now; // the grace after a restart starts now
    }
    if signs.boot != 0 { next.boot = signs.boot; }
    if let Some(version) = signs.version.as_ref().filter(|version| Some(*version) != watch.from.as_ref()) {
        next.phase = "updated".into();
        next.version = Some(version.clone());
        return next;
    }
    if signs.installer || signs.log_written {
        next.phase = "installing".into();
        next.last_sign = signs.now;
        return next;
    }
    let quiet = signs.now.saturating_sub(next.last_sign.max(watch.started));
    match watch.phase.as_str() {
        _ if next.restarted && quiet >= AFTER_RESTART_S => next.phase = "idle".into(),
        "installing" if !next.restarted && quiet >= QUIET_S => next.phase = "restart".into(),
        "waiting" if quiet >= WAITING_S => next.phase = "idle".into(),
        "restart" if signs.now.saturating_sub(watch.started) >= RESTART_S => next.phase = "idle".into(),
        _ => {}
    }
    next
}

/// Pure: AMD's installer is one of AMD's own files: its path under an AMD folder and Windows' signer naming AMD.
pub fn amd_installer(path: &str, signer: Option<&str>) -> bool {
    let lower = path.replace('/', "\\").to_ascii_lowercase();
    lower.ends_with("\\installmanagerapp.exe") && lower.contains("\\amd\\")
        && signer.is_some_and(|name| name.to_ascii_lowercase().contains("advanced micro devices"))
}

fn watch_file() -> std::path::PathBuf { crate::paths::get().data().join("core-amd-watch.json") }

fn now_s() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

fn boot_s() -> u64 { sysinfo::System::boot_time() }

/// The kept watch: an unreadable file reads as none (it holds nothing but this watch).
pub fn kept() -> Watch {
    std::fs::read(watch_file()).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}

/// Written through a temporary file and a rename, the previous copy kept beside it.
fn keep(watch: &Watch) {
    let path = watch_file();
    let Ok(bytes) = serde_json::to_vec(watch) else { return };
    if path.is_file() { let _ = std::fs::copy(&path, path.with_extension("json.prev")); }
    let temporary = path.with_extension("json.tmp");
    if std::fs::write(&temporary, bytes).and_then(|()| std::fs::rename(&temporary, &path)).is_err() {
        let _ = std::fs::remove_file(&temporary);
        crate::log::warn("[core:driver] the driver watch couldn't be kept on disk");
    }
}

static WATCHING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
pub const WATCH_EVENT: &str = "core-amd-watch";

/// The installer's sign: running, its file AMD's (the signer is asked of Windows once per path).
#[cfg(windows)]
fn installer_running(signers: &mut std::collections::HashMap<String, Option<String>>) -> bool {
    crate::eternal::procs::pids_named("InstallManagerApp.exe").into_iter().filter_map(crate::launcher::exe_of).any(|path| {
        let signer = signers.entry(path.clone()).or_insert_with(|| signer_of(&path)).clone();
        amd_installer(&path, signer.as_deref())
    })
}
#[cfg(not(windows))]
fn installer_running(_signers: &mut std::collections::HashMap<String, Option<String>>) -> bool { false }

/// Windows' Authenticode signer of a file, when the signature is valid (asked of PowerShell, with no window).
#[cfg(windows)]
fn signer_of(path: &str) -> Option<String> {
    use std::os::windows::process::CommandExt;
    if path.contains('\'') { return None; }
    let script = format!("$s=Get-AuthenticodeSignature -LiteralPath '{path}'; if ($s.Status -eq 'Valid') {{ $s.SignerCertificate.Subject }}");
    let output = std::process::Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .creation_flags(0x0800_0000).output().ok()?;
    let subject = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    crate::log::info(&format!("[core:driver] AMD's installer seen; signature {}", if subject.is_empty() { "not valid or not read" } else { "valid" }));
    (!subject.is_empty()).then_some(subject)
}

/// The log's sign: written in the last 20 seconds, or grown since the last look.
fn log_written(last: &mut Option<u64>) -> bool {
    let path = std::path::Path::new(r"C:\Program Files\AMD\CIM\Log\Install.log");
    let Ok(meta) = std::fs::metadata(path) else { return false };
    let grown = last.is_some_and(|size| meta.len() != size);
    *last = Some(meta.len());
    let fresh = meta.modified().ok().and_then(|at| at.elapsed().ok()).is_some_and(|age| age.as_secs() <= 20);
    grown || fresh
}

/// Begins a watch (he opened AMD Software from Core), or carries on the one kept on disk (Core started again, maybe after a
/// restart). Returns at once; changes go to the page on `core-amd-watch`.
pub fn watch(app: tauri::AppHandle, fresh: Option<(Option<String>, Option<String>)>) {
    use tauri::Emitter;
    // A watch already under way goes on as it is (AMD Software opened again meanwhile).
    if WATCHING.load(std::sync::atomic::Ordering::Acquire) { return; }
    let mut current = match fresh {
        Some((from, target)) => Watch { phase: "waiting".into(), from, target, started: now_s(), last_sign: 0, boot: boot_s(), ..Watch::default() },
        None => kept(),
    };
    if !live(&current) { return; }
    keep(&current);
    let _ = app.emit(WATCH_EVENT, &current);
    if WATCHING.swap(true, std::sync::atomic::Ordering::AcqRel) { return; }
    crate::log::info(&format!("[core:driver] following AMD Software: {} (installed {:?}, newest {:?})", current.phase, current.from, current.target));
    std::thread::spawn(move || {
        let mut signers = std::collections::HashMap::new();
        let mut log_size = None;
        loop {
            std::thread::sleep(std::time::Duration::from_secs(3));
            let signs = Signs { installer: installer_running(&mut signers), log_written: log_written(&mut log_size),
                version: installed().and_then(|driver| driver.version), now: now_s(), boot: boot_s() };
            let next = step(&current, &signs);
            if next != current {
                if next.phase != current.phase { crate::log::info(&format!("[core:driver] AMD Software: {} -> {}", current.phase, next.phase)); }
                keep(&next);
                let _ = app.emit(WATCH_EVENT, &next);
                current = next;
            }
            if !live(&current) { break; }
        }
        WATCHING.store(false, std::sync::atomic::Ordering::Release);
    });
}

/// He opened AMD Software from Core: the row follows along from now (`from`: the version installed, `target`: AMD's newest).
#[tauri::command]
pub async fn amd_watch_start(app: tauri::AppHandle, target: Option<String>) {
    let from = tauri::async_runtime::spawn_blocking(installed).await.ok().flatten().and_then(|driver| driver.version);
    watch(app, Some((from, target)));
}

/// The watch as it stands (kept on disk), for the row when Settings opens.
#[tauri::command]
pub async fn amd_watch_state() -> Watch { tauri::async_runtime::spawn_blocking(kept).await.unwrap_or_default() }

#[cfg(test)]
mod tests {
    use super::*;

    fn at(phase: &str) -> Watch {
        Watch { phase: phase.into(), from: Some("26.11.2".into()), target: Some("26.12.1".into()), started: 1_000, last_sign: 0, boot: 500, ..Watch::default() }
    }
    fn signs(now: u64) -> Signs { Signs { version: Some("26.11.2".into()), now, boot: 500, ..Signs::default() } }

    #[test]
    fn the_three_signs_carry_the_row_along() {
        // His tour: AMD's page named 26.12.1 while he had 26.11.2.
        let waiting = at("waiting");
        let installing = step(&waiting, &Signs { installer: true, ..signs(1_010) });
        assert_eq!(installing.phase, "installing");
        assert_eq!(step(&installing, &Signs { log_written: true, ..signs(1_050) }).phase, "installing");
        let quiet = step(&installing, &signs(1_010 + QUIET_S - 1));
        assert_eq!(quiet.phase, "installing", "a short quiet moment is still installing");
        let restart = step(&installing, &signs(1_010 + QUIET_S));
        assert_eq!(restart.phase, "restart", "installer gone, version unchanged: restart to finish");
        let updated = step(&installing, &Signs { version: Some("26.12.1".into()), ..signs(1_100) });
        assert_eq!((updated.phase.as_str(), updated.version.as_deref()), ("updated", Some("26.12.1")));
        assert_eq!(step(&updated, &Signs { installer: true, ..signs(1_200) }), updated, "an ended watch stays ended");
    }

    #[test]
    fn opening_amd_software_and_doing_nothing_ends_quietly() {
        assert_eq!(step(&at("waiting"), &signs(1_000 + WAITING_S - 1)).phase, "waiting");
        assert_eq!(step(&at("waiting"), &signs(1_000 + WAITING_S)).phase, "idle");
    }

    #[test]
    fn a_restart_in_the_middle_is_survived() {
        // AMD's factory reset restarts the PC; the watch comes back from disk with a new boot time.
        let mut installing = at("installing");
        installing.last_sign = 1_100;
        let after = step(&installing, &Signs { boot: 5_000, ..signs(5_100) });
        assert!(after.restarted);
        assert_eq!(after.phase, "installing", "not told to restart again right after the restart");
        let going_on = step(&after, &Signs { installer: true, boot: 5_000, ..signs(5_200) });
        assert_eq!(going_on.phase, "installing");
        let done = step(&going_on, &Signs { version: Some("26.12.1".into()), boot: 5_000, ..signs(5_400) });
        assert_eq!(done.phase, "updated");
        let gave_up = step(&after, &Signs { boot: 5_000, ..signs(5_100 + AFTER_RESTART_S) });
        assert_eq!(gave_up.phase, "idle", "after a restart and a quiet quarter hour, the watch ends");
        let restart = at("restart");
        assert_eq!(step(&restart, &Signs { version: Some("26.12.1".into()), boot: 9_000, ..signs(9_100) }).phase, "updated");
        let saved: Watch = serde_json::from_str(&serde_json::to_string(&after).unwrap()).unwrap();
        assert_eq!(saved, after, "kept on disk as it is");
    }

    #[test]
    fn only_amds_own_installer_counts() {
        let path = r"C:\Program Files\AMD\CIM\Bin64\InstallManagerApp.exe";
        assert!(amd_installer(path, Some("CN=Advanced Micro Devices, Inc., O=Advanced Micro Devices, Inc.")));
        assert!(!amd_installer(path, None), "an unsigned file isn't AMD's");
        assert!(!amd_installer(r"C:\Users\him\Downloads\InstallManagerApp.exe", Some("CN=Advanced Micro Devices, Inc.")));
        assert!(!amd_installer(path, Some("CN=Someone Else")));
    }

    #[test]
    fn the_card_not_the_processors_chip() {
        assert!(integrated("AMD Radeon(TM) Graphics"));
        assert!(integrated("AMD Radeon Vega 8 Graphics"));
        assert!(!integrated("AMD Radeon RX 9070 XT"));
        assert!(!integrated("AMD Radeon PRO W7900"));
    }

    #[test]
    fn the_newest_version_on_amds_page() {
        let html = "<p>AMD Software: Adrenalin Edition 25.11.1</p><a>Adrenalin Edition&nbsp;</a><b>Adrenalin Edition 25.12.1 Release Notes</b> Adrenalin 24.1.1";
        assert_eq!(newest_on_page(html).as_deref(), Some("25.12.1"));
        assert_eq!(newest_on_page("<p>Adrenalin Edition</p>"), None);
    }

    #[test]
    fn up_to_date_only_when_amd_says_so() {
        assert!(is_up_to_date(Some("25.12.1"), "25.12.1"));
        assert!(is_up_to_date(Some("26.1.1"), "25.12.1"));
        assert!(!is_up_to_date(Some("25.11.1"), "25.12.1"));
        assert!(!is_up_to_date(None, "25.12.1"));
    }

    #[test]
    fn the_page_for_his_card() {
        assert_eq!(page_for("AMD Radeon RX 9070 XT").as_deref(),
            Some("https://www.amd.com/en/support/downloads/drivers.html/graphics/radeon-rx/radeon-rx-9000-series/amd-radeon-rx-9070-xt.html"));
        assert_eq!(page_for("AMD Radeon(TM) Graphics"), None);
    }
}
