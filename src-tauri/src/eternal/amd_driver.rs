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

#[cfg(test)]
mod tests {
    use super::*;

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
