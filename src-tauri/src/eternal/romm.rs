//! RomM: Vonn's self-hosted ROM manager. Core signs in with the address he enters in Settings and
//! the username and password kept in Windows' Credential Manager (src/eternal/vault.rs), lists the
//! consoles on the server, and downloads a console's games into Core's RomM folder
//! (%LOCALAPPDATA%\Core\RomM\<console>), which is one of Aster's emulation folders. Aster's own scan
//! then shows them as usual in the Emulation tab. Games made of several files are skipped for now.
//!
//! Core 1.2.0 adds one game at a time: `games()` lists every single-file game on the server (for the
//! Emulation tab's tiles), and `install()` downloads one of them into the same folder, with its progress
//! in `installs()` and a `cancel()`. Downloads run one after another.

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .connect_timeout(Duration::from_secs(10)).user_agent("Core (Eternal)").build().unwrap_or_default());

const NO_SERVER: &str = "Enter your RomM address in Settings first";
const NO_LOGIN: &str = "Enter your RomM username and password in Settings first";
const UNREACHABLE: &str = "Couldn't reach your RomM server";
const REFUSED: &str = "RomM didn't accept the username or password";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Platform {
    pub id: u64,
    pub name: String,
    pub rom_count: u64,
    /// Aster's console id for it, when Aster supports the console.
    pub console: Option<String>,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub running: bool,
    pub console: Option<String>,
    pub done: u64,
    pub total: u64,
    pub downloaded: u64,
    pub skipped: u64,
    pub current: Option<String>,
    pub error: Option<String>,
    pub folder: Option<String>,
    /// Core 1.3.0: games that weren't downloaded because the console's emulator isn't ready for them.
    pub missing: Option<Missing>,
    /// Core 3.4.0 (N0187): games that failed; the download goes on with the rest.
    pub failed: u64,
}

static PROGRESS: LazyLock<Mutex<Progress>> = LazyLock::new(|| Mutex::new(Progress::default()));

/// The server address as entered, checked: http(s) only, no credentials in it, no trailing slash.
pub fn server(address: &str) -> Result<String, String> {
    let address = address.trim().trim_end_matches('/');
    if address.is_empty() { return Err(NO_SERVER.into()); }
    let url = reqwest::Url::parse(address).map_err(|_| "That RomM address doesn't look right")?;
    if !matches!(url.scheme(), "http" | "https") || !url.username().is_empty() || url.password().is_some() {
        return Err("That RomM address doesn't look right".into());
    }
    Ok(address.to_string())
}

/// Core 3.1.0: the one RomM client, for romm_files.rs and romm_bios.rs.
pub(crate) fn client() -> &'static reqwest::Client { &CLIENT }

/// Core 3.1.0 (item 15): the client token from pairing by code (romm_pair.rs, kept in Credential Manager) when there is one,
/// else the username and password, as before.
pub(crate) fn authorization() -> Result<String, String> {
    if let Some(token) = super::vault::get_held(super::romm_pair::TOKEN) { return Ok(format!("Bearer {token}")); }
    let user = super::vault::get("romm-username").ok_or(NO_LOGIN)?;
    let password = super::vault::get("romm-password").ok_or(NO_LOGIN)?;
    Ok(format!("Basic {}", STANDARD.encode(format!("{user}:{password}"))))
}

async fn get(base: &str, path: &str, query: &[(&str, String)]) -> Result<reqwest::Response, String> {
    let response = CLIENT.get(format!("{base}{path}")).query(query).header("Authorization", authorization()?)
        .timeout(Duration::from_secs(30)).send().await.map_err(|_| UNREACHABLE)?;
    match response.status().as_u16() {
        200..=299 => Ok(response),
        401 | 403 => Err(REFUSED.into()),
        _ => Err(UNREACHABLE.into()),
    }
}

/// Aster's console for a RomM platform: its slug, then its names. Core 3.3.0: RomM's Windows platform ("win", often a
/// folder called "pc") is never MS-DOS, and a Neo Geo or FinalBurn Neo platform is FinalBurn Neo's (RomM files both under
/// "arcade", so the folder's own name is read first for those).
fn console_for(platform: &Value) -> Option<String> {
    let text = |key: &str| platform.get(key).and_then(Value::as_str);
    let plain = |key: &str| text(key).map(crate::emulation_catalog::normalize_console_name).unwrap_or_default();
    if ["fs_slug", "slug"].iter().any(|key| FBNEO_SLUGS.contains(&plain(key).as_str())) { return Some("fbneo".into()); }
    let windows = matches!(plain("slug").as_str(), "pc" | "win" | "windows");
    ["slug", "fs_slug", "name", "display_name", "custom_name"].iter()
        .filter_map(|key| text(key))
        .find_map(|name| crate::emulation_catalog::console_by_alias(name))
        .filter(|console| !(windows && console.id == "dos"))
        .map(|console| console.id.to_string())
}

/// RomM's names (letters and digits only) for what FinalBurn Neo plays: Neo Geo's two platforms and FBNeo's own folder.
const FBNEO_SLUGS: [&str; 7] = ["fbneo", "finalburnneo", "fba", "neogeo", "neogeoaes", "neogeomvs", "neogeomvsaes"];

/// Core 3.3.0: every platform of his RomM that is this console, games or not (two folders can be one console, and a BIOS
/// can be there before the first game).
pub(crate) async fn platform_ids(base: &str, console: &str) -> Result<Vec<u64>, String> {
    let list: Value = get(base, "/api/platforms", &[]).await?.json().await.map_err(|_| UNREACHABLE)?;
    Ok(platforms_of(&list, console))
}

/// Pure: the ids of the platforms that are this console.
fn platforms_of(list: &Value, console: &str) -> Vec<u64> {
    list.as_array().into_iter().flatten().filter(|platform| console_for(platform).as_deref() == Some(console))
        .filter_map(|platform| platform.get("id").and_then(Value::as_u64)).collect()
}

pub async fn platforms(address: &str) -> Result<Vec<Platform>, String> {
    let base = server(address)?;
    let list: Value = get(&base, "/api/platforms", &[]).await?.json().await.map_err(|_| UNREACHABLE)?;
    Ok(list.as_array().into_iter().flatten().filter_map(|platform| Some(Platform {
        id: platform.get("id")?.as_u64()?,
        name: platform.get("display_name").or_else(|| platform.get("name")).and_then(Value::as_str)?.to_string(),
        rom_count: platform.get("rom_count").and_then(Value::as_u64).unwrap_or(0),
        console: console_for(platform),
    })).filter(|platform| platform.rom_count > 0).collect())
}

/// One downloadable ROM: (id, file name, size). Core 3.1.0: a game of several files too (its folder's name), which
/// romm_files.rs downloads file by file.
fn rom_of(rom: &Value) -> Option<(u64, String, Option<u64>)> {
    let name = rom.get("fs_name")?.as_str()?;
    safe_name(name)?;
    Some((rom.get("id")?.as_u64()?, name.to_string(), rom.get("fs_size_bytes").and_then(Value::as_u64)))
}

/// A file name RomM gave, usable as-is inside Core's folder: no folders, no tricks.
pub(crate) fn safe_name(name: &str) -> Option<()> {
    let bad = name.is_empty() || name.len() > 240 || name.starts_with('.') || name.ends_with(['.', ' '])
        || name.chars().any(|ch| ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'));
    (!bad).then_some(())
}

/// Core 1.3.0: a game's title as people say it: no file type, region, version or dump tags.
/// "Devil's Third (USA) (v16).wua" is "Devil's Third".
pub fn clean_title(name: &str) -> String {
    let mut text = name.trim();
    if let Some((stem, ext)) = text.rsplit_once('.') {
        let file_type = (1..=5).contains(&ext.len()) && ext.chars().all(|ch| ch.is_ascii_alphanumeric())
            && !ext.chars().all(|ch| ch.is_ascii_digit());
        if file_type && !stem.trim().is_empty() { text = stem; }
    }
    let mut out = String::with_capacity(text.len());
    let mut depth = 0usize;
    for ch in text.chars() {
        match ch {
            '(' | '[' => depth += 1,
            ')' | ']' => depth = depth.saturating_sub(1),
            _ if depth == 0 => out.push(ch),
            _ => {}
        }
    }
    let joined = out.replace('_', " ").split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = joined.trim_end_matches([' ', '-', ',', ';']).trim();
    if trimmed.is_empty() { name.trim().to_string() } else { trimmed.to_string() }
}

/// Core's RomM log lines, "[core] romm …". Never the server's key, username or password.
fn log(message: &str) { crate::log::info(&format!("[core] romm {message}")); }

/// The platform's games, RomM's paged answer or its older plain list.
async fn roms(base: &str, platform: u64) -> Result<Vec<Value>, String> {
    let mut all = Vec::new();
    let mut offset = 0u64;
    loop {
        // Older RomM reads `platform_id`, newer `platform_ids`; each ignores the other.
        let page: Value = get(base, "/api/roms", &[("platform_id", platform.to_string()), ("platform_ids", platform.to_string()),
            ("limit", "200".into()), ("offset", offset.to_string())])
            .await?.json().await.map_err(|_| UNREACHABLE)?;
        if let Some(list) = page.as_array() { all.extend(list.iter().cloned()); break; }
        let items = page.get("items").and_then(Value::as_array).cloned().unwrap_or_default();
        let total = page.get("total").and_then(Value::as_u64).unwrap_or(0);
        offset += items.len() as u64;
        let empty = items.is_empty();
        all.extend(items);
        if empty || offset >= total || offset > 20_000 { break; }
    }
    // Core 1.2.0: a server that ignored the filter would list every console's games here; keep this one's.
    all.retain(|rom| rom.get("platform_id").and_then(Value::as_u64).map_or(true, |id| id == platform));
    Ok(all)
}

pub fn folder() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("RomM"))
}

pub fn progress() -> Progress { PROGRESS.lock().map(|p| p.clone()).unwrap_or_default() }

fn update(change: impl FnOnce(&mut Progress)) { if let Ok(mut progress) = PROGRESS.lock() { change(&mut progress); } }

async fn download(base: &str, id: u64, name: &str, target: &Path, size: Option<u64>, hashes: &super::romm_files::Hashes) -> Result<(), String> {
    download_with(base, id, name, target, size, hashes, |_, _| true).await
}

const CANCELED: &str = super::romm_files::CANCELED;

/// Downloads one ROM file to `target` through a `.part` file. `progress(received, total)` is called for
/// every chunk; returning false stops the download, removes the part file and answers `CANCELED`.
/// Core 3.1.0 (item 3): a break picks up where it stopped (HTTP Range) and the file is checked against RomM's hash
/// (romm_files.rs `fetch`); a miss downloads it once more, a second miss says so.
async fn download_with(base: &str, id: u64, name: &str, target: &Path, size: Option<u64>, hashes: &super::romm_files::Hashes,
    mut progress: impl FnMut(u64, Option<u64>) -> bool + Send) -> Result<(), String> {
    let url = format!("{base}/api/roms/{id}/content/{}", percent_encoding::utf8_percent_encode(name, percent_encoding::NON_ALPHANUMERIC));
    let mut received = 0u64;
    let mut each = |bytes: u64| { received += bytes; progress(received, size) };
    super::romm_files::fetch(&url, target, size, hashes, &format!("install {id}"), &mut each).await.map(|_| ())
}

/// The folder Aster's library refresh reads for this console's `file_name`, or what the console's emulator lacks.
pub(crate) fn place(settings: &crate::store::Settings, console: &str, file_name: &str) -> Result<PathBuf, Missing> {
    use crate::emulators::core_romm::{target, Target};
    let extension = Path::new(file_name).extension().map(|ext| ext.to_string_lossy().to_lowercase()).unwrap_or_default();
    let (kind, emulator, name) = match target(settings, console, file_name) {
        Target::Ready(folder) => return Ok(folder),
        Target::NeedsEmulator(preset) => ("emulator", preset.to_string(), None),
        Target::CantOpen(preset, name) => ("format", preset, Some(name)),
        Target::NoFolder(preset, name) => ("folder", preset, Some(name)),
    };
    let console = crate::emulation_catalog::console_by_id(console).map_or_else(|| console.to_string(), |found| found.name.to_string());
    Err(Missing { kind, emulator, name, extension, console })
}

pub(crate) fn settings_of(app: &tauri::AppHandle) -> Result<crate::store::Settings, String> {
    use tauri::Manager;
    let state = app.state::<crate::store::AppState>();
    let settings = state.user.lock().map_err(|_| "busy")?.settings.clone();
    Ok(settings)
}

/// Downloads every single-file game of a RomM platform into the game folder Aster's refresh reads for that
/// console (Core 1.3.0; it was Core's own folder), skipping files already there at the same size, and games
/// the console's emulator isn't ready for (`missing`). Runs in the background; `progress()` follows it.
pub async fn download_platform(app: tauri::AppHandle, address: String, platform: u64, console: String) -> Result<(), String> {
    let base = server(&address)?;
    authorization()?;
    if crate::emulation_catalog::console_by_id(&console).is_none() { return Err("Aster doesn't support that console yet".into()); }
    let settings = settings_of(&app)?;
    {
        let mut progress = PROGRESS.lock().map_err(|_| "busy")?;
        if progress.running { return Err("A RomM download is already running".into()); }
        *progress = Progress { running: true, console: Some(console.clone()), ..Default::default() };
    }
    log(&format!("console {console}: downloading every game"));
    tauri::async_runtime::spawn(async move {
        let result: Result<(), String> = async {
            let all = roms(&base, platform).await?;
            let list: Vec<_> = all.iter().filter_map(|rom| rom_of(rom).map(|found| (found, rom))).collect();
            update(|p| p.total = list.len() as u64);
            // Core 3.4.0 (N0187): one game that fails is logged and counted, and the rest still come; only three
            // failures in a row (the server gone, the disk full, the sign-in refused) stop the download.
            let mut in_a_row = 0;
            for ((id, name, size), rom) in list {
                // N0188: one game at a time with the single installs from a tile, so the two never write the same file.
                let Ok(_turn) = QUEUE.acquire().await else { return Err("RomM downloads stopped".into()) };
                let title = clean_title(&name);
                let one: Result<(), String> = async {
                    // Core 3.1.0: a game of several files goes file by file into its own folder (romm_files.rs).
                    if super::romm_files::is_multi(rom) {
                        update(|p| p.current = Some(title.clone()));
                        let detail = super::romm_files::detail(&base, id).await?;
                        match super::romm_files::install_game(&base, &settings, &console, &detail, &mut |_: u64| true).await? {
                            Ok(_) => update(|p| { p.done += 1; p.downloaded += 1; }),
                            Err(missing) => update(|p| { p.done += 1; p.skipped += 1; if p.missing.is_none() { p.missing = Some(missing); } }),
                        }
                        return Ok(());
                    }
                    let target = match place(&settings, &console, &name) {
                        Ok(target) => target,
                        Err(missing) => {
                            update(|p| { p.done += 1; p.skipped += 1; if p.missing.is_none() { p.missing = Some(missing); } });
                            return Ok(());
                        }
                    };
                    update(|p| p.folder = Some(target.to_string_lossy().into_owned()));
                    tokio::fs::create_dir_all(&target).await.map_err(|error| error.to_string())?;
                    let file = target.join(&name);
                    let present = tokio::fs::metadata(&file).await.ok().map(|meta| meta.len());
                    if present.is_some() && (size.is_none() || present == size) {
                        update(|p| { p.done += 1; p.skipped += 1; });
                        return Ok(());
                    }
                    update(|p| p.current = Some(title.clone()));
                    download(&base, id, &name, &file, size, &super::romm_files::Hashes::of(rom)).await?;
                    update(|p| { p.done += 1; p.downloaded += 1; });
                    Ok(())
                }.await;
                match one {
                    Ok(()) => in_a_row = 0,
                    Err(error) => {
                        log(&format!("console {console}: {title} failed ({error}); going on with the rest"));
                        update(|p| { p.done += 1; p.failed += 1; if p.error.is_none() { p.error = Some(format!("{title}: {error}")); } });
                        in_a_row += 1;
                        if in_a_row >= 3 { return Err(error); }
                    }
                }
            }
            Ok(())
        }.await;
        let summary = progress();
        log(&format!("console {console}: {} downloaded, {} skipped, {} failed{}", summary.downloaded, summary.skipped, summary.failed,
            result.as_ref().err().map(|error| format!(", stopped: {error}")).unwrap_or_default()));
        update(|p| { p.running = false; p.current = None; if let Err(error) = result { p.error = Some(error); } });
    });
    Ok(())
}

// ---- Core 1.2.0: every server game in the Emulation tab, installed one at a time ----

/// A single-file game on the server, for a tile in the Emulation tab.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ServerGame {
    pub id: u64,
    pub platform_id: u64,
    /// Aster's console id.
    pub console: String,
    pub name: String,
    pub file_name: String,
    pub size: Option<u64>,
    /// Cover pictures, best first: IGDB's, then the server's own.
    pub covers: Vec<String>,
    /// Core 2.0.0: IGDB's public screenshots RomM lists for the game, for the game page's background while Aster's
    /// catalog has none (the server's own copies need its sign-in, so they aren't used).
    pub backgrounds: Vec<String>,
    pub year: Option<String>,
    pub summary: Option<String>,
    /// The file is already in Core's RomM folder (Aster's scan lists it as a game of its own).
    pub downloaded: bool,
    /// Core 2.4.0: the game's number in the database RomM matched it with ("igdb:1234", "moby:…", "ss:…"), so the
    /// regions and revisions RomM keeps as separate files show as one tile (src/eternal/romm/versions.ts).
    pub match_id: Option<String>,
    /// Core 2.4.0: the file's regions ("USA", "Europe", "Japan"…), from RomM or the file name's tags.
    pub regions: Vec<String>,
    /// Core 2.4.0: the file's revision ("Rev 1", "v1.1"), from RomM or the file name's tags.
    pub revision: Option<String>,
    /// Core 3.1.0 (item 3): RomM keeps the game as several files (a folder): discs, tracks, a PS3 folder, updates, DLC.
    pub multi: bool,
    /// Core 3.1.0: how many files RomM lists for it, when the list says.
    pub files: Option<u32>,
    /// Core 3.1.0: RomM's hash of a single-file game, to check the download (not sent to the page).
    #[serde(skip)]
    pub(crate) hashes: super::romm_files::Hashes,
    /// Core 3.5.0 (adult games, drawing 61): RomM's answer says adult (IGDB's theme "Erotic", or an ESRB "AO"), eternal/adult.rs.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub adult: bool,
}

/// Core 2.4.0: the database number RomM matched the game with, first of IGDB, MobyGames, ScreenScraper, LaunchBox.
fn match_id(rom: &Value) -> Option<String> {
    ["igdb_id", "moby_id", "ss_id", "launchbox_id"].iter().find_map(|key| {
        let value = rom.get(*key)?;
        let number = value.as_u64().or_else(|| value.as_str().and_then(|text| text.trim().parse().ok()))?;
        (number > 0).then(|| format!("{}:{number}", key.trim_end_matches("_id")))
    })
}

/// The bracketed tags of a file name: "Pokemon - Black (USA, Europe) (Rev 1).nds" → ["USA, Europe", "Rev 1"].
fn name_tags(name: &str) -> Vec<String> {
    let mut tags = Vec::new();
    let mut current = String::new();
    let mut depth = 0usize;
    for ch in name.chars() {
        match ch {
            '(' | '[' => { if depth == 0 { current.clear(); } else { current.push(ch); } depth += 1; }
            ')' | ']' if depth > 0 => {
                depth -= 1;
                if depth == 0 { if !current.trim().is_empty() { tags.push(current.trim().to_string()); } } else { current.push(ch); }
            }
            _ if depth > 0 => current.push(ch),
            _ => {}
        }
    }
    tags
}

const REGION_WORDS: [&str; 24] = ["USA", "US", "America", "Canada", "World", "Europe", "EU", "UK", "Germany", "France", "Spain", "Italy",
    "Netherlands", "Sweden", "Australia", "Japan", "JP", "Korea", "China", "Taiwan", "Asia", "Brazil", "Scandinavia", "Hong Kong"];

/// Regions from RomM's `regions`, else from the file name's tags (No-Intro's "(USA, Europe)", "(U)", "(J)", "(E)").
fn regions_of(rom: &Value, file_name: &str) -> Vec<String> {
    let listed: Vec<String> = rom.get("regions").and_then(Value::as_array).into_iter().flatten()
        .filter_map(Value::as_str).map(str::trim).filter(|text| !text.is_empty() && text.len() < 40).map(str::to_string).collect();
    if !listed.is_empty() { return listed; }
    let short = |tag: &str| match tag { "U" | "UE" => Some("USA"), "E" => Some("Europe"), "J" | "JP" => Some("Japan"), "W" => Some("World"), _ => None };
    for tag in name_tags(file_name) {
        let parts: Vec<&str> = tag.split(',').map(str::trim).collect();
        if parts.iter().all(|part| REGION_WORDS.iter().any(|word| word.eq_ignore_ascii_case(part))) {
            return parts.iter().map(|part| part.to_string()).collect();
        }
        if let Some(region) = short(&tag) { return vec![region.to_string()]; }
    }
    Vec::new()
}

/// The revision from RomM's `revision`, else "(Rev 1)", "(Rev A)" or "(v1.1)" in the file name.
fn revision_of(rom: &Value, file_name: &str) -> Option<String> {
    if let Some(revision) = rom.get("revision").and_then(Value::as_str).map(str::trim).filter(|text| !text.is_empty() && text.len() < 24) {
        return Some(revision.to_string());
    }
    name_tags(file_name).into_iter().find(|tag| {
        let lower = tag.to_ascii_lowercase();
        (lower.starts_with("rev ") && tag.len() <= 10)
            || (lower.starts_with('v') && tag.len() <= 8 && tag[1..].chars().all(|ch| ch.is_ascii_digit() || ch == '.') && tag.len() > 1)
    })
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Install {
    pub id: u64,
    pub console: String,
    /// "queued", "downloading", "done", "error" or "canceled".
    pub state: &'static str,
    pub received: u64,
    pub total: Option<u64>,
    pub error: Option<String>,
    /// Where the game was saved, once done.
    pub file: Option<String>,
    /// Core 3.1.0: a line about its updates and DLC (placed, or waiting and why), once done.
    pub note: Option<String>,
}

struct Listing { address: String, at: std::time::Instant, games: Vec<ServerGame> }
static LISTING: LazyLock<Mutex<Option<Listing>>> = LazyLock::new(|| Mutex::new(None));
static INSTALLS: LazyLock<Mutex<Vec<Install>>> = LazyLock::new(|| Mutex::new(Vec::new()));
static CANCELS: LazyLock<Mutex<std::collections::HashSet<u64>>> = LazyLock::new(|| Mutex::new(Default::default()));
/// One download at a time, in the order they were asked for.
static QUEUE: LazyLock<tokio::sync::Semaphore> = LazyLock::new(|| tokio::sync::Semaphore::new(1));
const LISTING_FRESH: Duration = Duration::from_secs(10 * 60);

/// The year of RomM's `first_release_date` (milliseconds, or seconds on some versions).
fn release_year(value: &Value) -> Option<String> {
    let raw = value.as_i64().or_else(|| value.as_f64().map(|number| number as i64)).filter(|raw| *raw != 0)?;
    let seconds = if raw.abs() > 100_000_000_000 { raw / 1000 } else { raw };
    // Days since 1970 to a civil year (Howard Hinnant's algorithm).
    let days = seconds.div_euclid(86_400);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    (1950..=2100).contains(&year).then(|| year.to_string())
}

/// Core 1.3.0: only IGDB's public cover, as a fallback. The server's own cover pictures need the server's
/// sign-in, so they never show on a TV tile; Core asks Aster's own artwork catalog by title and console
/// instead (src/eternal/romm/rommArt.ts), as for any game in the library.
fn cover_urls(rom: &Value) -> Vec<String> {
    rom.get("url_cover").and_then(Value::as_str).filter(|url| url.starts_with("https://"))
        .map(|url| vec![url.replace("t_thumb", "t_cover_big")]).unwrap_or_default()
}

/// Core 2.0.0: RomM's `url_screenshots` (IGDB's public pictures), at full size; https only, at most three.
fn background_urls(rom: &Value) -> Vec<String> {
    rom.get("url_screenshots").and_then(Value::as_array).map(|list| list.iter().filter_map(Value::as_str)
        .filter(|url| url.starts_with("https://") && url.len() < 400)
        .map(|url| url.replace("t_thumb", "t_1080p").replace("t_screenshot_med", "t_1080p")).take(3).collect())
        .unwrap_or_default()
}

fn server_game(root: &Path, platform: u64, console: &str, rom: &Value) -> Option<ServerGame> {
    let (id, file_name, size) = rom_of(rom)?;
    let present = std::fs::metadata(root.join(console).join(&file_name)).ok().filter(|meta| meta.is_file()).map(|meta| meta.len());
    // Core 1.3.0: the clean title (RomM's matched name, else the file's name without its tags).
    let name = ["name", "fs_name_no_tags"].iter().filter_map(|key| rom.get(*key).and_then(Value::as_str))
        .map(str::trim).find(|name| !name.is_empty()).map(str::to_string).unwrap_or_else(|| file_name.clone());
    let name = clean_title(&name);
    let (regions, revision) = (regions_of(rom, &file_name), revision_of(rom, &file_name));
    Some(ServerGame {
        id, platform_id: platform, console: console.to_string(), name, file_name, size,
        covers: cover_urls(rom),
        backgrounds: background_urls(rom),
        year: rom.get("first_release_date").and_then(release_year),
        summary: rom.get("summary").and_then(Value::as_str).map(|text| text.chars().take(1200).collect()),
        downloaded: present.is_some() && (size.is_none() || present == size),
        match_id: match_id(rom),
        regions,
        revision,
        multi: super::romm_files::is_multi(rom),
        files: rom.get("files").and_then(Value::as_array).map(|files| files.len() as u32),
        hashes: super::romm_files::Hashes::of(rom),
        adult: super::adult::romm_adult(rom),
    })
}

/// Every single-file game of every console Aster plays, kept ten minutes unless `refresh`.
pub async fn games(address: &str, refresh: bool) -> Result<Vec<ServerGame>, String> {
    let base = server(address)?;
    authorization()?;
    if !refresh {
        let cached = LISTING.lock().ok().and_then(|listing| listing.as_ref()
            .filter(|listing| listing.address == base && listing.at.elapsed() < LISTING_FRESH).map(|listing| listing.games.clone()));
        if let Some(mut games) = cached {
            // Downloads that finished since are marked from the folder, without asking the server again.
            if let Some(root) = folder() {
                for game in &mut games {
                    let present = std::fs::metadata(root.join(&game.console).join(&game.file_name)).ok().map(|meta| meta.len());
                    game.downloaded = present.is_some() && (game.size.is_none() || present == game.size);
                }
            }
            return Ok(games);
        }
    }
    let root = folder().ok_or("Couldn't find Core's data folder")?;
    let mut all = Vec::new();
    for platform in platforms(&base).await? {
        let Some(console) = platform.console.as_deref() else { continue };
        let list = roms(&base, platform.id).await?;
        all.extend(list.iter().filter_map(|rom| server_game(&root, platform.id, console, rom)));
    }
    if let Ok(mut listing) = LISTING.lock() {
        *listing = Some(Listing { address: base, at: std::time::Instant::now(), games: all.clone() });
    }
    Ok(all)
}

/// Why a game can't install yet, in the log's words (Core 2.4.0).
pub(crate) fn missing_reason(missing: &Missing) -> String {
    let named = missing.name.clone().unwrap_or_else(|| missing.emulator.clone());
    match missing.kind {
        "format" => format!("{named} doesn't open this kind of file"),
        "folder" => format!("{named} has no game folder Core reads"),
        _ => format!("no {} emulator set up yet", short_console(&missing.console)),
    }
}

/// "Nintendo DS" → "DS", "Sony PlayStation 2" → "PlayStation 2": the console as people say it.
pub(crate) fn short_console(name: &str) -> &str {
    ["Nintendo ", "Sony ", "Sega ", "Microsoft ", "SNK ", "NEC ", "Atari "].iter()
        .find_map(|maker| name.strip_prefix(maker)).filter(|rest| !rest.is_empty()).unwrap_or(name)
}

pub fn installs() -> Vec<Install> { INSTALLS.lock().map(|list| list.clone()).unwrap_or_default() }

fn set_install(id: u64, change: impl FnOnce(&mut Install)) {
    if let Ok(mut list) = INSTALLS.lock() {
        if let Some(install) = list.iter_mut().find(|install| install.id == id) { change(install); }
    }
}

fn canceled(id: u64) -> bool { CANCELS.lock().map(|set| set.contains(&id)).unwrap_or(false) }

/// Core 1.3.0: why a game can't be installed yet. `kind` is "emulator" (none set up for the console),
/// "format" (the console's emulator doesn't open this file) or "folder" (it has no game folder Aster reads).
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Missing {
    pub kind: &'static str,
    /// The emulator's preset id (Aster's), e.g. "cemu".
    pub emulator: String,
    /// The emulator's name as the player set it up, when it is set up.
    pub name: Option<String>,
    pub extension: String,
    /// The console's name, e.g. "Wii U".
    pub console: String,
}

/// Queues one server game (listed by `games()`) for download into the game folder Aster's library refresh
/// reads for its console (Core 1.3.0; 1.2.0 used Core's own folder, which the refresh never read). Answers
/// what's missing instead, without downloading, when the console's emulator isn't ready for the game.
pub async fn install(app: tauri::AppHandle, address: String, id: u64) -> Result<Option<Missing>, String> {
    let base = server(&address)?;
    authorization()?;
    let game = LISTING.lock().ok().and_then(|listing| listing.as_ref().and_then(|listing| listing.games.iter().find(|game| game.id == id).cloned()))
        .ok_or("Couldn't find that game on your RomM server")?;
    if crate::emulation_catalog::console_by_id(&game.console).is_none() { return Err("Aster doesn't support that console yet".into()); }
    safe_name(&game.file_name).ok_or("That game's file name doesn't look right")?;
    log(&format!("install {id}: \"{}\" for {}, {} bytes", game.name, game.console, game.size.unwrap_or(0)));
    if game.multi { return install_multi(app, base, game).await; }
    let target = match place(&settings_of(&app)?, &game.console, &game.file_name) {
        Ok(folder) => folder,
        Err(missing) => {
            // Core 2.4.0: "retroarch isn't ready" read as if RetroArch were broken; it only meant no emulator is set up.
            log(&format!("install {id}: not started, {} (.{})", missing_reason(&missing), missing.extension));
            return Ok(Some(missing));
        }
    };
    log(&format!("install {id}: goes to {}", target.display()));
    let old = folder().map(|root| root.join(&game.console).join(&game.file_name));
    {
        let mut list = INSTALLS.lock().map_err(|_| "busy")?;
        if list.iter().any(|install| install.id == id && matches!(install.state, "queued" | "downloading")) { return Ok(None); }
        list.retain(|install| install.id != id);
        list.push(Install { id, console: game.console.clone(), state: "queued", received: 0, total: game.size, error: None, file: None, note: None });
    }
    if let Ok(mut set) = CANCELS.lock() { set.remove(&id); }
    tauri::async_runtime::spawn(async move {
        let Ok(_turn) = QUEUE.acquire().await else { return };
        if canceled(id) { set_install(id, |install| install.state = "canceled"); log(&format!("install {id}: canceled while waiting")); return; }
        set_install(id, |install| install.state = "downloading");
        let file = target.join(&game.file_name);
        let same_size = |path: &Path| std::fs::metadata(path).ok().filter(|meta| meta.is_file())
            .is_some_and(|meta| game.size.is_none_or(|size| meta.len() == size));
        let result = async {
            tokio::fs::create_dir_all(&target).await.map_err(|error| error.to_string())?;
            if same_size(&file) {
                log(&format!("install {id}: already in place, no download needed"));
                return Ok(());
            }
            // A game Core 1.2.0 saved in its own folder moves to where Aster reads it instead of downloading again.
            if let Some(old) = old.as_ref().filter(|old| same_size(old)) {
                if tokio::fs::rename(old, &file).await.is_ok() { log(&format!("install {id}: moved from Core's RomM folder")); return Ok(()); }
                if tokio::fs::copy(old, &file).await.is_ok() && same_size(&file) { log(&format!("install {id}: copied from Core's RomM folder")); return Ok(()); }
                let _ = tokio::fs::remove_file(&file).await;
            }
            log(&format!("install {id}: downloading"));
            download_with(&base, id, &game.file_name, &file, game.size, &game.hashes, |received, total| {
                set_install(id, |install| { install.received = received; if total.is_some() { install.total = total; } });
                !canceled(id)
            }).await
        }.await;
        // Core 4.0.0 (his 29 Dec note): an Xbox 360 package with no extension is checked as the library's scan checks it.
        let result = match result {
            Ok(()) if game.console == "xbox360" => {
                let path = file.clone();
                tauri::async_runtime::spawn_blocking(move || super::romm_files::xbox360_check(&path)).await.unwrap_or_else(|error| Err(error.to_string()))
            }
            other => other,
        };
        match &result {
            Ok(()) => log(&format!("install {id}: file ready at {}", file.display())),
            Err(error) if error == CANCELED => log(&format!("install {id}: canceled")),
            Err(error) => log(&format!("install {id}: failed: {error}")),
        }
        set_install(id, |install| match &result {
            Ok(()) => { install.state = "done"; install.file = Some(file.to_string_lossy().into_owned()); }
            Err(error) if error == CANCELED => install.state = "canceled",
            Err(error) => { install.state = "error"; install.error = Some(error.clone()); }
        });
    });
    Ok(None)
}

/// Core 3.1.0 (item 3): a game RomM keeps as several files. Its full record (files, hashes) is read first, so a console
/// whose emulator isn't ready answers before anything downloads; then it queues like any other install.
async fn install_multi(app: tauri::AppHandle, base: String, game: ServerGame) -> Result<Option<Missing>, String> {
    let id = game.id;
    let settings = settings_of(&app)?;
    let detail = super::romm_files::detail(&base, id).await?;
    if let Err(missing) = super::romm_files::layout(&settings, &game.console, &detail)? {
        log(&format!("install {id}: not started, {} (.{})", missing_reason(&missing), missing.extension));
        return Ok(Some(missing));
    }
    let total = super::romm_files::download_size(&detail).or(game.size);
    {
        let mut list = INSTALLS.lock().map_err(|_| "busy")?;
        if list.iter().any(|install| install.id == id && matches!(install.state, "queued" | "downloading")) { return Ok(None); }
        list.retain(|install| install.id != id);
        list.push(Install { id, console: game.console.clone(), state: "queued", received: 0, total, error: None, file: None, note: None });
    }
    if let Ok(mut set) = CANCELS.lock() { set.remove(&id); }
    tauri::async_runtime::spawn(async move {
        let Ok(_turn) = QUEUE.acquire().await else { return };
        if canceled(id) { set_install(id, |install| install.state = "canceled"); log(&format!("install {id}: canceled while waiting")); return; }
        set_install(id, |install| install.state = "downloading");
        let mut received = 0u64;
        let mut progress = |bytes: u64| { received += bytes; set_install(id, |install| install.received = received); !canceled(id) };
        let result = super::romm_files::install_game(&base, &settings, &game.console, &detail, &mut progress).await;
        set_install(id, |install| match &result {
            Ok(Ok(done)) => { install.state = "done"; install.file = Some(done.file.to_string_lossy().into_owned()); install.note = done.note.clone(); }
            Ok(Err(missing)) => { install.state = "error"; install.error = Some(missing_reason(missing)); }
            Err(error) if error == CANCELED => install.state = "canceled",
            Err(error) => { install.state = "error"; install.error = Some(error.clone()); }
        });
        match result {
            Ok(Ok(done)) => log(&format!("install {id}: game ready at {}", done.file.display())),
            Ok(Err(missing)) => log(&format!("install {id}: stopped, {}", missing_reason(&missing))),
            Err(error) if error == CANCELED => log(&format!("install {id}: canceled")),
            Err(error) => log(&format!("install {id}: failed: {error}")),
        }
    });
    Ok(None)
}

/// Core 1.4.0, My sources › "Also send to RomM": uploads a placed file to the server's platform for its console
/// (RomM's upload: POST /api/roms with the platform and file name in headers and the file as a form part). RomM
/// lists it after its next scan. Never logs the address or the sign-in.
pub async fn upload(address: &str, console: &str, path: &Path) -> Result<(), String> {
    use futures::StreamExt;
    use tokio::io::AsyncReadExt;
    let base = server(address)?;
    let list: Value = get(&base, "/api/platforms", &[]).await?.json().await.map_err(|_| UNREACHABLE)?;
    // Core 3.3.0: a FinalBurn Neo game goes to RomM's Arcade platform when the server has no platform of its own for it.
    let platform = platforms_of(&list, console).first().copied()
        .or_else(|| (console == "fbneo").then(|| platforms_of(&list, "arcade").first().copied()).flatten())
        .ok_or("Your RomM server has no platform for that console yet")?;
    let name = path.file_name().and_then(|name| name.to_str()).ok_or("That file name doesn't look right")?.to_owned();
    safe_name(&name).ok_or("That file name doesn't look right")?;
    let size = tokio::fs::metadata(path).await.map_err(|error| error.to_string())?.len();
    let file = tokio::fs::File::open(path).await.map_err(|error| error.to_string())?;
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |elapsed| elapsed.as_nanos());
    let boundary = format!("core-{nanos:x}");
    let head = format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"; filename=\"{name}\"\r\nContent-Type: application/octet-stream\r\n\r\n");
    let tail = format!("\r\n--{boundary}--\r\n");
    let length = head.len() as u64 + size + tail.len() as u64;
    let body = futures::stream::iter([Ok::<Vec<u8>, std::io::Error>(head.into_bytes())])
        .chain(futures::stream::unfold(Some(file), |file| async move {
            let mut file = file?;
            let mut buffer = vec![0u8; 1 << 20];
            match file.read(&mut buffer).await {
                Ok(0) => None,
                Ok(read) => { buffer.truncate(read); Some((Ok(buffer), Some(file))) }
                Err(error) => Some((Err(error), None)),
            }
        }))
        .chain(futures::stream::iter([Ok(tail.into_bytes())]));
    log(&format!("upload: {} bytes for {console}", size));
    let response = CLIENT.post(format!("{base}/api/roms")).header("Authorization", authorization()?)
        .header("x-upload-platform", platform.to_string()).header("x-upload-filename", name.as_str())
        .header(reqwest::header::CONTENT_TYPE, format!("multipart/form-data; boundary={boundary}"))
        .header(reqwest::header::CONTENT_LENGTH, length)
        .body(reqwest::Body::wrap_stream(body)).timeout(Duration::from_secs(6 * 3600)).send().await.map_err(|_| UNREACHABLE)?;
    match response.status().as_u16() {
        200..=299 => { log("upload: taken"); Ok(()) }
        401 | 403 => Err(REFUSED.into()),
        code => { log(&format!("upload: HTTP {code}")); Err("RomM didn't take the file".into()) }
    }
}

pub fn cancel(id: u64) {
    if let Ok(mut set) = CANCELS.lock() { set.insert(id); }
    set_install(id, |install| if install.state == "queued" { install.state = "canceled"; });
}

/// Forgets finished, failed and canceled entries once the frontend has seen them.
/// Core 3.4.0 (N0506): only the ones it names, when it names them, so one that ended a moment later is still seen.
pub fn clear_finished(ids: Option<&[u64]>) {
    if let Ok(mut list) = INSTALLS.lock() {
        list.retain(|install| matches!(install.state, "queued" | "downloading") || ids.is_some_and(|ids| !ids.contains(&install.id)));
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn versions_carry_their_database_number_region_and_revision() {
        use serde_json::json;
        let rom = json!({"igdb_id": 1234, "moby_id": 9});
        assert_eq!(super::match_id(&rom).as_deref(), Some("igdb:1234"));
        assert_eq!(super::match_id(&json!({"igdb_id": null, "ss_id": "77"})).as_deref(), Some("ss:77"));
        assert_eq!(super::match_id(&json!({})), None);
        assert_eq!(super::regions_of(&json!({}), "Pokemon - Black Version (USA, Europe) (Rev 1).nds"), vec!["USA", "Europe"]);
        assert_eq!(super::regions_of(&json!({}), "Super Mario 64 (J).z64"), vec!["Japan"]);
        assert_eq!(super::regions_of(&json!({"regions": ["Japan"]}), "Game (USA).iso"), vec!["Japan"]);
        assert!(super::regions_of(&json!({}), "Game (Disc 1).iso").is_empty());
        assert_eq!(super::revision_of(&json!({}), "Game (USA) (Rev 2).iso").as_deref(), Some("Rev 2"));
        assert_eq!(super::revision_of(&json!({}), "Game (Europe) (v1.1).zip").as_deref(), Some("v1.1"));
        assert_eq!(super::revision_of(&json!({}), "Game (USA).zip"), None);
    }

    #[test]
    fn a_console_with_no_emulator_says_so_not_that_retroarch_isnt_ready() {
        let missing = super::Missing { kind: "emulator", emulator: "retroarch".into(), name: None, extension: "zip".into(), console: "Nintendo DS".into() };
        assert_eq!(super::missing_reason(&missing), "no DS emulator set up yet");
        assert_eq!(super::short_console("Sony PlayStation 2"), "PlayStation 2");
        assert_eq!(super::short_console("Arcade"), "Arcade");
        let format = super::Missing { kind: "format", emulator: "cemu".into(), name: Some("Cemu".into()), extension: "zip".into(), console: "Nintendo Wii U".into() };
        assert_eq!(super::missing_reason(&format), "Cemu doesn't open this kind of file");
    }

    #[test]
    fn romms_platforms_are_the_right_consoles() {
        use serde_json::json;
        let console = |slug: &str, fs_slug: &str, name: &str| super::console_for(&json!({"slug": slug, "fs_slug": fs_slug, "name": name}));
        assert_eq!(console("segacd", "segacd", "Sega CD").as_deref(), Some("sega-cd"));
        assert_eq!(console("segacd", "megacd", "Sega Mega-CD").as_deref(), Some("sega-cd"));
        assert_eq!(console("dos", "dos", "DOS").as_deref(), Some("dos"));
        assert_eq!(console("scummvm", "scummvm", "ScummVM").as_deref(), Some("scummvm"));
        assert_eq!(console("arcade", "arcade", "Arcade").as_deref(), Some("arcade"));
        assert_eq!(console("arcade", "fbneo", "Arcade").as_deref(), Some("fbneo"));
        assert_eq!(console("neogeoaes", "neogeo", "Neo Geo AES").as_deref(), Some("fbneo"));
        assert_eq!(console("neogeomvs", "neogeomvs", "Neo Geo MVS").as_deref(), Some("fbneo"));
        // RomM's "pc" is Windows games, never MS-DOS, whatever its folder is called.
        for (slug, folder) in [("win", "pc"), ("pc", "pc"), ("win", "windows"), ("win", "dos")] {
            assert_eq!(console(slug, folder, "PC (Microsoft Windows)"), None, "{slug} {folder}");
        }
        let list = json!([{"id": 3, "slug": "arcade", "fs_slug": "arcade"}, {"id": 7, "slug": "neogeoaes", "fs_slug": "neogeo"},
            {"id": 9, "slug": "neogeomvs", "fs_slug": "neogeomvs"}]);
        assert_eq!(super::platforms_of(&list, "fbneo"), [7, 9]);
        assert_eq!(super::platforms_of(&list, "arcade"), [3]);
        assert!(super::platforms_of(&list, "dos").is_empty());
    }

    #[test]
    fn rom_names_stay_in_their_folder() {
        assert!(super::safe_name("Super Metroid (USA).sfc").is_some());
        assert!(super::safe_name("..\\evil.exe").is_none());
        assert!(super::safe_name("a/b.nes").is_none());
        // Core 3.1.0: a game of several files is listed too (its folder's name), downloaded file by file.
        let multi = serde_json::json!({"id": 1, "fs_name": "Game", "multi": true});
        assert_eq!(super::rom_of(&multi).map(|(id, name, _)| (id, name)), Some((1, "Game".to_string())));
        assert!(super::rom_of(&serde_json::json!({"id": 2, "fs_name": "..\\evil"})).is_none());
    }

    #[test]
    fn release_years_read_both_units() {
        assert_eq!(super::release_year(&serde_json::json!(880329600000i64)).as_deref(), Some("1997"));
        assert_eq!(super::release_year(&serde_json::json!(880329600i64)).as_deref(), Some("1997"));
        assert_eq!(super::release_year(&serde_json::json!(0)), None);
    }

    #[test]
    fn server_address_is_checked() {
        assert_eq!(super::server("http://serverv3:8080/").unwrap(), "http://serverv3:8080");
        assert!(super::server("ftp://x").is_err());
        assert!(super::server("http://user:pw@x").is_err());
    }
}

// ---- Core 3.1.0 (board M31Console): his own RomM collections, for a console's page ----

/// One of his collections on RomM: its name and the ROMs in it (the page counts those of one console).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Collection { pub id: u64, pub name: String, pub rom_ids: Vec<u64> }

/// RomM's `/api/collections` answer, read leniently: a list, or a page with `items`; `rom_ids` as numbers.
pub(crate) fn collections_from(value: &Value) -> Vec<Collection> {
    let list = value.as_array().cloned().or_else(|| value.get("items").and_then(Value::as_array).cloned()).unwrap_or_default();
    list.iter().filter_map(|entry| {
        let id = entry.get("id").and_then(Value::as_u64)?;
        let name = entry.get("name").and_then(Value::as_str)?.trim().chars().take(60).collect::<String>();
        let rom_ids: Vec<u64> = entry.get("rom_ids").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_u64).take(20_000).collect();
        (!name.is_empty() && !rom_ids.is_empty()).then_some(Collection { id, name, rom_ids })
    }).take(64).collect()
}

/// His collections, read only (Core never makes, changes or deletes one).
pub async fn collections(address: &str) -> Result<Vec<Collection>, String> {
    let base = server(address)?;
    let value: Value = get(&base, "/api/collections", &[]).await?.json().await.map_err(|_| UNREACHABLE)?;
    let found = collections_from(&value);
    log(&format!("collections: {} with games", found.len()));
    Ok(found)
}

#[cfg(test)]
mod collection_tests {
    use super::*;

    #[test]
    fn collections_are_read_from_a_list_or_a_page() {
        let list = serde_json::json!([
            {"id": 1, "name": "Couch night", "rom_ids": [4, 5, 6]},
            {"id": 2, "name": "Empty", "rom_ids": []},
            {"id": 3, "name": "  ", "rom_ids": [1]},
        ]);
        assert_eq!(collections_from(&list), vec![Collection { id: 1, name: "Couch night".into(), rom_ids: vec![4, 5, 6] }]);
        let page = serde_json::json!({"items": [{"id": 9, "name": "Beat this year", "rom_ids": [7]}], "total": 1});
        assert_eq!(collections_from(&page)[0].name, "Beat this year");
        assert!(collections_from(&serde_json::json!({"detail": "nope"})).is_empty());
    }
}
