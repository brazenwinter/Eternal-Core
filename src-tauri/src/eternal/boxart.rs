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
///
/// Core 2.1.0 (2.0.0 tour: "Core box art still horrible"): without a key, or when SteamGridDB has nothing, the free
/// libretro box-art library's front box for the box art region (`thumbnails.libretro.com`), a whole, squarely cut scan
/// with the console's own banner on it. The frontend tells the two apart by the address (src/eternal/game/boxArt.tsx).
///
/// Core 2.5.0 (2.4.0 tour, his yes to Question 2): the key is his own, typed into Core and kept in Windows' Credential
/// Manager ("steamgriddb-key", vault.rs); Artwork's own key (Aster's settings) still counts when that one isn't set. The
/// key is never logged.
pub async fn clean(app: &AppHandle, title: &str, console: &str) -> Result<Option<String>, String> {
    let key = steamgriddb_key(app)?;
    if !key.is_empty() {
        let choices = crate::art::emulation_art_choices(&key, "cover", title, console).await;
        let found = choices.ok().and_then(|choices| choices.into_iter()
            .filter(|choice| !choice.animated && choice.url.starts_with("https://"))
            .find(|choice| match (choice.width, choice.height) { (Some(w), Some(h)) => h > w, _ => true })
            .map(|choice| choice.url));
        if found.is_some() { return Ok(found); }
    }
    Ok(libretro::front_box(title, console, &region()).await)
}

/// Core 2.5.0: Core's own SteamGridDB key (Credential Manager), else Artwork's. Empty when neither is set.
fn steamgriddb_key(app: &AppHandle) -> Result<String, String> {
    if let Some(key) = super::vault::get("steamgriddb-key").map(|key| key.trim().to_owned()).filter(|key| !key.is_empty()) { return Ok(key); }
    Ok(app.state::<crate::store::AppState>().user.lock().map_err(|_| "busy")?.settings.steamgriddb_key.trim().to_owned())
}

mod libretro {
    //! Core 2.1.0: the libretro thumbnails library (the box art RetroArch shows), read with no key. Each console's list of
    //! front boxes is read once and kept for a month; a game is matched by its plain title, preferring the box art region.

    const HOST: &str = "https://thumbnails.libretro.com/";
    const KEEP: std::time::Duration = std::time::Duration::from_secs(30 * 24 * 3600);

    /// Core's console id → the library's system folder.
    fn system(console: &str) -> Option<&'static str> {
        Some(match console {
            "nes" => "Nintendo - Nintendo Entertainment System",
            "fds" => "Nintendo - Family Computer Disk System",
            "snes" => "Nintendo - Super Nintendo Entertainment System",
            "n64" => "Nintendo - Nintendo 64",
            "gc" => "Nintendo - GameCube",
            "wii" => "Nintendo - Wii",
            "wiiu" => "Nintendo - Wii U",
            "gb" => "Nintendo - Game Boy",
            "gbc" => "Nintendo - Game Boy Color",
            "gba" => "Nintendo - Game Boy Advance",
            "nds" => "Nintendo - Nintendo DS",
            "3ds" => "Nintendo - Nintendo 3DS",
            "ps1" => "Sony - PlayStation",
            "ps2" => "Sony - PlayStation 2",
            "ps3" => "Sony - PlayStation 3",
            "psp" => "Sony - PlayStation Portable",
            "vita" => "Sony - PlayStation Vita",
            "master-system" => "Sega - Master System - Mark III",
            "mega-drive" => "Sega - Mega Drive - Genesis",
            "saturn" => "Sega - Saturn",
            "dreamcast" => "Sega - Dreamcast",
            "xbox" => "Microsoft - Xbox",
            "xbox360" => "Microsoft - Xbox 360",
            // Core 3.3.0: the four systems Aster 1.2 brought.
            "sega-cd" => "Sega - Mega-CD - Sega CD",
            "fbneo" => "FBNeo - Arcade Games",
            "dos" => "DOS",
            "scummvm" => "ScummVM",
            _ => return None,
        })
    }

    fn encode(text: &str) -> String {
        let mut out = String::new();
        for byte in text.bytes() {
            if byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte) { out.push(byte as char); }
            else { out.push_str(&format!("%{byte:02X}")); }
        }
        out
    }

    fn decode(text: &str) -> Option<String> {
        let bytes = text.as_bytes();
        let mut out = Vec::with_capacity(bytes.len());
        let mut i = 0;
        while i < bytes.len() {
            if bytes[i] == b'%' {
                let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
                out.push(u8::from_str_radix(hex, 16).ok()?);
                i += 3;
            } else { out.push(bytes[i]); i += 1; }
        }
        String::from_utf8(out).ok()
    }

    /// A title as letters and digits only, "The" moved off the end ("Legend of Zelda, The") and the start.
    pub(super) fn plain(title: &str) -> String {
        let lower = title.to_lowercase();
        let lower = lower.trim();
        let lower = lower.strip_suffix(", the").unwrap_or(lower);
        let lower = lower.replace(", the ", " ").replace(" - ", " ");
        let lower = lower.strip_prefix("the ").unwrap_or(&lower).to_owned();
        lower.chars().filter(|c| c.is_alphanumeric()).collect()
    }

    /// The file names of a console's front boxes, from the library's own folder list (kept on disk for a month).
    async fn names(console: &str, folder: &str) -> Option<Vec<String>> {
        let dir = crate::paths::get().cache().join("core-libretro");
        let file = dir.join(format!("{console}.txt"));
        let fresh = std::fs::metadata(&file).ok().and_then(|meta| meta.modified().ok()).and_then(|at| at.elapsed().ok())
            .is_some_and(|age| age < KEEP);
        if fresh {
            if let Ok(text) = std::fs::read_to_string(&file) { return Some(text.lines().map(str::to_owned).collect()); }
        }
        let url = format!("{HOST}{}/Named_Boxarts/", encode(folder));
        let response = super::BANNER_HTTP.get(&url).send().await.ok()?;
        if !response.status().is_success() { return None; }
        let body = response.text().await.ok()?;
        if body.len() > 32 * 1024 * 1024 { return None; }
        let list: Vec<String> = body.split("href=\"").skip(1)
            .filter_map(|rest| rest.split('"').next())
            .filter(|href| href.ends_with(".png") && !href.contains('/'))
            .filter_map(decode)
            .map(|name| name.trim_end_matches(".png").to_owned())
            .collect();
        if list.is_empty() { return None; }
        let _ = std::fs::create_dir_all(&dir);
        let temp = file.with_extension("txt.part");
        if std::fs::write(&temp, list.join("\n")).is_ok() { let _ = std::fs::rename(&temp, &file); }
        Some(list)
    }

    /// How well a file name fits: its title must match; then the region, then a plain release before a revision.
    pub(super) fn score(name: &str, want: &str, region: &str) -> Option<u32> {
        let (base, tags) = name.split_once(" (").map(|(base, rest)| (base, format!("({rest}").to_lowercase())).unwrap_or((name, String::new()));
        if plain(base) != want { return None; }
        if ["(beta", "(proto", "(demo", "(sample", "(kiosk", "(pirate", "(unl"].iter().any(|bad| tags.contains(bad)) { return None; }
        let region_tag = match region { "europe" => "europe", "japan" => "japan", "world" => "world", _ => "usa" };
        let mut score = 0;
        if tags.contains(region_tag) { score += 100; } else if tags.contains("world") { score += 60; }
        else if region_tag == "usa" && tags.contains("canada") { score += 40; }
        // Core 2.4.0 (his yes to Q5): next, a Japanese box (CERO's small corner mark) before Europe's big rating square.
        else if matches!(region_tag, "usa" | "world") && tags.contains("japan") { score += 30; }
        if !tags.contains("(rev") && !tags.contains("(v1.") { score += 10; }
        if !tags.contains("disc 2") && !tags.contains("disc 3") { score += 5; }
        Some(score)
    }

    /// The front box for a game, or None (an unknown console, no list, no match).
    pub async fn front_box(title: &str, console: &str, region: &str) -> Option<String> {
        let folder = system(console)?;
        let want = plain(title.split(" (").next().unwrap_or(title));
        if want.len() < 2 { return None; }
        let names = names(console, folder).await?;
        let best = names.iter().filter_map(|name| score(name, &want, region).map(|score| (score, name))).max_by_key(|(score, _)| *score)?;
        Some(format!("{HOST}{}/Named_Boxarts/{}.png", encode(folder), encode(best.1)))
    }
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

/// 2.1.0: version 2, banners found in the scan (`banner_rows`) instead of cut at a fixed share.
const BANNER_VERSION: u32 = 2;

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

/// Core 2.1.0: where a box scan's banner ends, in rows of the scan, or None when it isn't certain. A console's banner is a
/// band of one colour across the top of the box (its logo on it); the art starts where that colour stops running the
/// width. The band's colour is read from its right end (logos sit left or centre), the edge is looked for between half
/// and one and a half times the usual height (`guess`, a share of the height), and the band above it must be mostly
/// that colour. Dark art under a dark band, a banner down the side, or a border around the scan: no edge, no banner.
pub(crate) fn banner_rows(image: &image::RgbImage, guess: f32) -> Option<u32> {
    let (width, height) = image.dimensions();
    if width < 64 || height < 64 { return None; }
    let guess = guess.clamp(0.03, 0.25);
    let row_of = |share: f32| ((height as f32) * share).round() as u32;
    let (left, right) = (width * 3 / 100, width - width * 3 / 100);
    // The band's colour: the median of its right end, inside the band.
    let mut samples: [Vec<u8>; 3] = [Vec::new(), Vec::new(), Vec::new()];
    for y in row_of(guess * 0.2).max(1)..row_of(guess * 0.45).max(2) {
        for x in (width * 75 / 100)..(width * 96 / 100) {
            let pixel = image.get_pixel(x, y);
            for channel in 0..3 { samples[channel].push(pixel[channel]); }
        }
    }
    if samples[0].is_empty() { return None; }
    let colour: Vec<i32> = samples.iter_mut().map(|list| { list.sort_unstable(); list[list.len() / 2] as i32 }).collect();
    let coverage = |y: u32| {
        let step = ((right - left) / 160).max(1);
        let (mut near, mut all) = (0u32, 0u32);
        let mut x = left;
        while x < right {
            let pixel = image.get_pixel(x, y);
            let distance: i32 = (0..3).map(|c| (pixel[c] as i32 - colour[c]).abs()).sum();
            if distance < 75 { near += 1; }
            all += 1;
            x += step;
        }
        near as f32 / all.max(1) as f32
    };
    let rows: Vec<f32> = (0..height.min(row_of(0.32))).map(coverage).collect();
    let mean = |from: u32, to: u32| {
        let (from, to) = (from as usize, (to as usize).min(rows.len()));
        if to <= from { return 0.0; }
        rows[from..to].iter().sum::<f32>() / (to - from) as f32
    };
    let (low, high) = (row_of(guess * 0.5).max(4), row_of((guess * 1.6).min(0.3)));
    let window = (height / 200).max(2);
    let edge = (low..high).find(|&y| rows[y as usize] < 0.3 && mean(y.saturating_sub(window * 2), y) >= 0.55 && mean(y, y + window * 2) < 0.25)?;
    // The whole band above the edge is the banner's colour, more than half of every stretch of it.
    let top = row_of(0.01).max(1);
    let stretch = ((edge - top) / 4).max(1);
    let even = (0..4).all(|part| mean(top + part * stretch, top + (part + 1) * stretch) >= 0.5);
    even.then_some(edge)
}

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
        if width < 64 || height < 64 { return Err("scan too small".to_owned()); }
        // 2.1.0 (2.0.0 tour: "still horrible"): a fixed share cut into the art or left banner behind. The strip ends where
        // the scan itself says; a scan where Core can't be sure gets no banner, and the clean art shows alone.
        let rows = banner_rows(&image.to_rgb8(), strip).ok_or_else(|| "banner edge not certain".to_owned())?;
        if rows < 4 { return Err("banner too thin".to_owned()); }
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


/// Core 2.1.0 (2.0.0 tour: "All metadata should be pre scraped no matter its install condition"): a catalog game's page
/// facts, read from the catalog Core already keeps on this PC (Aster's prepared index of LaunchBox's catalog): the
/// description, genres, who made it, when it came out, and its screenshots, backgrounds and logos. A RomM server game's
/// page shows them before it's ever installed; nothing is fetched from the internet to read them.
#[derive(serde::Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CatalogDetails {
    pub description: Option<String>,
    pub genres: Vec<String>,
    pub developers: Vec<String>,
    pub publishers: Vec<String>,
    pub release_date: Option<String>,
    pub screenshots: Vec<String>,
    pub backgrounds: Vec<String>,
    pub logos: Vec<String>,
}

fn names_of(text: &str) -> Vec<String> {
    let mut list: Vec<String> = text.split([';', '|']).map(str::trim).filter(|part| !part.is_empty() && part.chars().count() <= 80)
        .map(str::to_owned).collect();
    list.dedup();
    list.truncate(6);
    list
}

pub async fn catalog_details(console: &str, id: u64) -> Option<CatalogDetails> {
    let want = crate::emulation_catalog::console_by_id(console)?.id;
    let game = crate::emulation_metadata::picker_archive_game(id).await?;
    if crate::emulation_metadata::exact_console(&game.platform) != Some(want) { return None; }
    let https = |kind: &str, limit: usize| game.media.get(kind).map(|list| list.iter().filter(|url| url.starts_with("https://"))
        .take(limit).cloned().collect::<Vec<_>>()).unwrap_or_default();
    let description = Some(game.overview.trim()).filter(|text| !text.is_empty()).map(|text| text.chars().take(6000).collect());
    let release = game.release.trim();
    let release_date = release.get(..10).filter(|date| date.len() == 10 && date.as_bytes()[4] == b'-').map(str::to_owned)
        .or_else(|| game.year.map(|year| year.to_string()));
    Some(CatalogDetails {
        description,
        genres: names_of(&game.genres),
        developers: names_of(&game.developer),
        publishers: names_of(&game.publisher),
        release_date,
        screenshots: https("screenshots", 12),
        backgrounds: https("background", 3),
        logos: https("logo", 3),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn boxed(band: [u8; 3], art: [u8; 3], edge: u32) -> image::RgbImage {
        image::RgbImage::from_fn(400, 600, |_, y| image::Rgb(if y < edge { band } else { art }))
    }

    #[test]
    fn the_banner_ends_where_the_scan_says() {
        // A black band 66 rows deep over red art, with the usual guess at 11.5 % (69 rows).
        assert_eq!(banner_rows(&boxed([0, 0, 0], [200, 30, 30], 66), 0.115), Some(66));
        // Dark art under a dark band: no edge, no banner.
        assert_eq!(banner_rows(&boxed([0, 0, 0], [10, 10, 10], 66), 0.115), None);
        // An edge far from where this console's banner ends isn't trusted.
        assert_eq!(banner_rows(&boxed([0, 0, 0], [200, 30, 30], 200), 0.115), None);
    }

    #[test]
    fn catalog_scans_put_small_rating_marks_before_big_ones() {
        let usa = crate::emulation_metadata::region_order("usa").unwrap();
        let at = |name: &str| usa.iter().position(|region| *region == name).unwrap_or(usa.len());
        assert!(at("North America") < at("World") && at("World") < at("Japan") && at("Japan") < at("Germany"));
        let world = crate::emulation_metadata::region_order("world").unwrap();
        assert!(world.iter().position(|r| *r == "Japan") < world.iter().position(|r| *r == "Europe"));
    }

    #[test]
    fn libretro_names_match_by_title_and_region() {
        let want = libretro::plain("The Legend of Zelda: A Link to the Past");
        assert_eq!(want, libretro::plain("Legend of Zelda, The - A Link to the Past"));
        // Core 2.4.0: without a US or World box, the Japanese one before Europe's (rating marks small before big).
        let japan = libretro::score("Legend of Zelda, The - A Link to the Past (Japan)", &want, "usa");
        let europe = libretro::score("Legend of Zelda, The - A Link to the Past (Germany)", &want, "usa");
        assert!(japan > europe);
        let usa = libretro::score("Legend of Zelda, The - A Link to the Past (USA)", &want, "usa");
        let eur = libretro::score("Legend of Zelda, The - A Link to the Past (Europe)", &want, "usa");
        assert!(usa > eur);
        assert_eq!(libretro::score("Legend of Zelda, The - A Link to the Past (USA) (Beta)", &want, "usa"), None);
        assert_eq!(libretro::score("Super Mario World (USA)", &want, "usa"), None);
    }
}
