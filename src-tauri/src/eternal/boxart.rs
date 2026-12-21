//! Core 1.4.0, box art option 2 (Vonn's pick, board T13BoxArt2): Core draws its own console banner over clean
//! portrait art. Clean art comes from SteamGridDB with the player's own free key (the one Aster's artwork
//! settings already keep), through Aster's own emulation search (art::emulation_art_choices): the first portrait
//! cover without animation. With no key, or nothing found, the tile keeps its North American box scan, cropped
//! (the frontend does the crop and draws the banner: src/eternal/game/boxArt.tsx).
//!
//! The one region every box scan comes from (Settings › Emulation › Box art region) is read here by the
//! emulation scan (emulation_metadata.rs, one `Core:` line): it replaces each file's own region tag.

use std::sync::RwLock;
use tauri::{AppHandle, Manager};

static REGION: RwLock<Option<String>> = RwLock::new(None);

const REGION_FILE: &str = "core-boxart-region.txt";

fn region_file() -> std::path::PathBuf { crate::paths::get().data().join(REGION_FILE) }

/// The ROM region tag that stands for the player's one box art region ("usa", "europe", "japan", "world").
pub fn region() -> String {
    if let Some(value) = REGION.read().ok().and_then(|value| value.clone()) { return value; }
    let value = std::fs::read_to_string(region_file()).ok().map(|text| text.trim().to_owned())
        .filter(|text| ["usa", "europe", "japan", "world"].contains(&text.as_str()))
        .unwrap_or_else(|| "usa".to_owned());
    if let Ok(mut slot) = REGION.write() { *slot = Some(value.clone()); }
    value
}

/// The region the scan prefers for every file (Core: one region for all box art, North America unless changed).
pub fn preferred_region(_own: Option<&str>) -> String { region() }

/// Settings › Emulation › Box art region: "na", "eu", "jp" or "world". Takes effect at the next library scan.
pub fn set_region(choice: &str) -> Result<(), String> {
    let tag = match choice { "na" => "usa", "eu" => "europe", "jp" => "japan", "world" => "world", _ => return Err("Unknown region".into()) };
    std::fs::write(region_file(), tag).map_err(|error| format!("Couldn't save the region: {error}"))?;
    if let Ok(mut slot) = REGION.write() { *slot = Some(tag.to_owned()); }
    BANNER_JOB.store(false, std::sync::atomic::Ordering::SeqCst); // 2.0.0: the new region's banners are cropped next time
    Ok(())
}

/// Clean portrait art for one game on one console: SteamGridDB's first still portrait cover. None without a
/// key or a match.
pub async fn clean(app: &AppHandle, title: &str, console: &str) -> Result<Option<String>, String> {
    let key = app.state::<crate::store::AppState>().user.lock().map_err(|_| "busy")?.settings.steamgriddb_key.trim().to_owned();
    if key.is_empty() { return Ok(None); }
    let choices = crate::art::emulation_art_choices(&key, "cover", title, console).await?;
    Ok(choices.into_iter()
        .filter(|choice| !choice.animated && choice.url.starts_with("https://"))
        .find(|choice| match (choice.width, choice.height) { (Some(w), Some(h)) => h > w, _ => true })
        .map(|choice| choice.url))
}

// ---------------------------------------------------------------------------------------------------------------
// Core 2.0.0 (1.4.0 tour): the real console banner. Vonn: "the box art on top of the artwork was completely botched.
// It should be that same official console indicator at the top not a recreation." For each console, once per box art
// region, Core takes the official front box scan of one well-known title (LaunchBox's "Box - Front", the catalog Aster
// already reads), crops its banner strip off the top and keeps it as a PNG. The frontend lays that strip over the
// clean art (src/eternal/game/boxArt.tsx). A console with no top banner on its boxes (PlayStation's and Dreamcast's
// North American cases carry it down the side) gets none.

/// One console's banner: the title whose box it is cropped from, and how much of the box's height the strip takes.
struct BannerSource { console: &'static str, title: &'static str, strip: f32 }

const BANNER_SOURCES: &[BannerSource] = &[
    BannerSource { console: "snes", title: "Super Mario World", strip: 0.105 },
    BannerSource { console: "n64", title: "Super Mario 64", strip: 0.125 },
    BannerSource { console: "gc", title: "Super Mario Sunshine", strip: 0.095 },
    BannerSource { console: "wii", title: "Wii Sports", strip: 0.10 },
    BannerSource { console: "wiiu", title: "Mario Kart 8", strip: 0.10 },
    BannerSource { console: "switch", title: "Super Mario Odyssey", strip: 0.085 },
    BannerSource { console: "nds", title: "New Super Mario Bros.", strip: 0.095 },
    BannerSource { console: "3ds", title: "Super Mario 3D Land", strip: 0.095 },
    BannerSource { console: "gba", title: "Metroid Fusion", strip: 0.10 },
    BannerSource { console: "ps2", title: "Ratchet & Clank", strip: 0.115 },
    BannerSource { console: "ps3", title: "Uncharted 2: Among Thieves", strip: 0.09 },
    BannerSource { console: "psp", title: "Daxter", strip: 0.10 },
    BannerSource { console: "vita", title: "Uncharted: Golden Abyss", strip: 0.10 },
    BannerSource { console: "xbox", title: "Halo: Combat Evolved", strip: 0.10 },
    BannerSource { console: "xbox360", title: "Halo 3", strip: 0.10 },
    BannerSource { console: "saturn", title: "NiGHTS into Dreams...", strip: 0.10 },
    BannerSource { console: "mega-drive", title: "Sonic the Hedgehog 2", strip: 0.12 },
    BannerSource { console: "master-system", title: "Alex Kidd in Miracle World", strip: 0.12 },
];

const BANNER_VERSION: u32 = 1;

fn banner_dir() -> std::path::PathBuf { crate::paths::get().cache().join("core-banners") }

fn banner_path(console: &str, region: &str) -> std::path::PathBuf {
    banner_dir().join(format!("v{BANNER_VERSION}-{console}-{region}.png"))
}

/// The banner strips already cropped for the current region: console → PNG path (opened to the page's asset protocol).
pub fn banners_ready(app: &AppHandle) -> std::collections::HashMap<String, String> {
    let region = region();
    let scope = app.asset_protocol_scope();
    BANNER_SOURCES.iter().filter_map(|source| {
        let path = banner_path(source.console, &region);
        (path.is_file() && scope.allow_file(&path).is_ok()).then(|| (source.console.to_owned(), path.to_string_lossy().into_owned()))
    }).collect()
}

/// Whether every console that has a banner has it for this region.
pub fn banners_missing() -> bool {
    let region = region();
    BANNER_SOURCES.iter().any(|source| !banner_path(source.console, &region).is_file() && !banner_failed(source.console, &region))
}

fn failed_path(console: &str, region: &str) -> std::path::PathBuf {
    banner_dir().join(format!("v{BANNER_VERSION}-{console}-{region}.none"))
}

/// A console whose box couldn't be found or read is tried again after a week, not on every start.
fn banner_failed(console: &str, region: &str) -> bool {
    std::fs::metadata(failed_path(console, region)).ok().and_then(|file| file.modified().ok())
        .and_then(|time| time.elapsed().ok()).is_some_and(|age| age < std::time::Duration::from_secs(7 * 24 * 3600))
}

static BANNER_JOB: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Crops the banners that are missing, once per session, in the background; says `core-banners` when done.
pub fn ensure_banners(app: &AppHandle) {
    use std::sync::atomic::Ordering;
    if !banners_missing() || BANNER_JOB.swap(true, Ordering::SeqCst) { return; }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let made = make_banners().await;
        crate::log::info(&format!("[core] box art banners: {made} cropped"));
        if made > 0 {
            use tauri::Emitter;
            let _ = app.emit("core-banners", banners_ready(&app));
        }
    });
}

fn plain(text: &str) -> String {
    text.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

async fn make_banners() -> usize {
    use std::collections::{HashMap, HashSet};
    use std::sync::atomic::AtomicBool;
    let region = region();
    let wanted: Vec<&BannerSource> = BANNER_SOURCES.iter()
        .filter(|source| !banner_path(source.console, &region).is_file() && !banner_failed(source.console, &region)).collect();
    if wanted.is_empty() { return 0; }
    // 1. Each title's catalog id, through the catalog's prepared title index (built by Aster on first use: wait for it).
    let mut ids: HashMap<&'static str, (&'static str, u64)> = HashMap::new();
    for source in &wanted {
        let Some(console) = crate::emulation_catalog::console_by_id(source.console).map(|console| console.id) else { continue };
        let mut hits = None;
        for _ in 0..15 {
            hits = crate::emulation_metadata::picker_archive_search(source.title).await;
            if hits.is_some() { break; }
            tokio::time::sleep(std::time::Duration::from_secs(20)).await;
        }
        let Some(hits) = hits else { crate::log::info("[core] box art banners: the catalog isn't ready, trying next time"); return 0; };
        let want = plain(source.title);
        let ours: Vec<_> = hits.into_iter().filter(|hit| crate::emulation_metadata::exact_console(&hit.platform) == Some(console)).collect();
        let hit = ours.iter().find(|hit| plain(&hit.title) == want).or(ours.first());
        if let Some(hit) = hit { ids.insert(source.console, (console, hit.id)); }
        else { crate::log::info(&format!("[core] box art banners: {} not found for {}", source.title, source.console)); }
    }
    // 2. One pass over the catalog for every box's region-tagged scans.
    let dir = crate::paths::get().cache().join("emulation");
    let Some(archive) = crate::emulation_metadata::catalog_archive(&dir, &AtomicBool::new(false), false).await else { return 0 };
    let selected: HashSet<_> = ids.values().copied().collect();
    let found = tauri::async_runtime::spawn_blocking(move || crate::emulation_metadata::exact_ids(&archive, &selected, &AtomicBool::new(false)))
        .await.ok().flatten().unwrap_or_default();
    let _ = std::fs::create_dir_all(banner_dir());
    let mut made = 0;
    for source in wanted {
        let scan = ids.get(source.console).and_then(|id| found.get(id)).and_then(|details| {
            let mut details = details.clone();
            details.prefer_region(&region);
            details.covers.first().cloned()
        });
        let saved = match scan {
            Some(url) => crop_banner(&url, source.strip, &banner_path(source.console, &region)).await,
            None => Err("no box scan in the catalog".to_owned()),
        };
        match saved {
            Ok(()) => made += 1,
            Err(error) => {
                crate::log::info(&format!("[core] box art banner for {}: {error}", source.console));
                let _ = std::fs::write(failed_path(source.console, &region), error);
            }
        }
    }
    made
}

static BANNER_HTTP: std::sync::LazyLock<reqwest::Client> = std::sync::LazyLock::new(|| {
    reqwest::Client::builder().timeout(std::time::Duration::from_secs(30)).build().unwrap_or_default()
});

/// Downloads one box scan and keeps the top `strip` of it as a PNG (temp file, then renamed into place).
async fn crop_banner(url: &str, strip: f32, out: &std::path::Path) -> Result<(), String> {
    if !url.starts_with("https://images.launchbox-app.com/") { return Err("not a catalog image".into()); }
    let response = BANNER_HTTP.get(url).send().await.map_err(|error| error.to_string())?;
    if !response.status().is_success() { return Err(format!("HTTP {}", response.status())); }
    let bytes = response.bytes().await.map_err(|error| error.to_string())?;
    if bytes.len() > 40 * 1024 * 1024 { return Err("scan too large".into()); }
    let out = out.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let image = image::load_from_memory(&bytes).map_err(|error| error.to_string())?;
        let (width, height) = (image.width(), image.height());
        let rows = ((height as f32) * strip.clamp(0.02, 0.3)).round().max(1.0) as u32;
        if width < 64 || rows < 4 { return Err("scan too small".to_owned()); }
        // At most 800 px wide: a tile is never wider than that on a 4K screen's grid.
        let mut banner = image.crop_imm(0, 0, width, rows);
        if width > 800 { banner = banner.resize(800, (rows as f32 * 800.0 / width as f32).round().max(1.0) as u32, image::imageops::FilterType::Lanczos3); }
        let temp = out.with_extension("png.part");
        banner.save_with_format(&temp, image::ImageFormat::Png).map_err(|error| error.to_string())?;
        std::fs::rename(&temp, &out).map_err(|error| error.to_string())
    }).await.map_err(|_| "crop stopped".to_owned())?
}

/// Core 2.0.0 (1.4.0 tour: "All metadata should be pre scraped no matter its install condition"): the catalog's
/// pictures for many games at once (a RomM server's titles at library sync), in one pass over the catalog: box fronts
/// in the box art region's order, backgrounds and logos. Only the catalog's own https addresses come back.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogArt { pub console: String, pub id: u64, pub covers: Vec<String>, pub backgrounds: Vec<String>, pub logos: Vec<String> }

pub async fn catalog_art(items: Vec<(String, u64)>) -> Result<Vec<CatalogArt>, String> {
    use std::collections::HashSet;
    use std::sync::atomic::AtomicBool;
    let selected: HashSet<(&'static str, u64)> = items.iter().take(4000)
        .filter_map(|(console, id)| Some((crate::emulation_catalog::console_by_id(console)?.id, *id)).filter(|(_, id)| *id > 0)).collect();
    if selected.is_empty() { return Ok(Vec::new()); }
    let dir = crate::paths::get().cache().join("emulation");
    let archive = crate::emulation_metadata::catalog_archive(&dir, &AtomicBool::new(false), crate::isolated_data_dir().is_some()).await
        .ok_or("The emulation catalog is unavailable")?;
    let found = tauri::async_runtime::spawn_blocking(move || crate::emulation_metadata::exact_ids(&archive, &selected, &AtomicBool::new(false)))
        .await.ok().flatten().ok_or("The emulation catalog could not be read")?;
    let region = region();
    let https = |list: &[String]| list.iter().filter(|url| url.starts_with("https://")).take(3).cloned().collect::<Vec<_>>();
    Ok(found.into_iter().map(|((console, id), details)| {
        let mut details = details;
        details.prefer_region(&region);
        CatalogArt { console: console.to_owned(), id, covers: https(&details.covers), backgrounds: https(&details.backgrounds), logos: https(&details.logos) }
    }).collect())
}
