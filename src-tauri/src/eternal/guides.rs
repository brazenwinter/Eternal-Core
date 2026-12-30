//! Guides for the game being played (Core 1.4.0, the Now playing card's guide): Steam Community guides, read from the
//! public pages with no sign-in and no key, and (Core 4.0.0) the names of the walkthrough videos Core knows, from
//! YouTube's own oEmbed answer. Core 4.0.0 stopped reading YouTube's search and watch pages with a browser's name
//! (YouTube's policy): walkthroughs play in YouTube's own player on the TV. Core 4.0.0 also reads the game's own manual
//! from his RomM server (read only) and draws its pages for the monitor's Guide page with Windows' own PDF reader.
//! Every reading is best effort: a page that changed shape gives an empty answer, never an error to the player beyond
//! "nothing found".

use serde::Serialize;
use serde_json::Value;
use std::sync::LazyLock;
use std::time::Duration;

const LIMIT: usize = 6 * 1024 * 1024;
const BROWSER: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .user_agent(BROWSER)
    .timeout(Duration::from_secs(15))
    .build()
    .unwrap_or_default());

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Video { pub id: String, pub title: String, pub channel: Option<String>, pub seconds: Option<u64> }

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Guide { pub id: String, pub title: String, pub summary: Option<String>, pub rating: Option<u8>, pub author: Option<String> }

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Section { pub title: String, pub text: String }

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GuideText { pub title: String, pub sections: Vec<Section> }

async fn page(url: &str) -> Result<String, String> {
    let response = CLIENT.get(url).header("Accept-Language", "en-US,en;q=0.8").send().await
        .map_err(|_| "The page didn't answer".to_string())?;
    if !response.status().is_success() { return Err(format!("The page answered {}", response.status().as_u16())); }
    let bytes = response.bytes().await.map_err(|_| "The page didn't finish".to_string())?;
    if bytes.len() > LIMIT { return Err("The page is too large".into()); }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn video_id(id: &str) -> bool {
    id.len() == 11 && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

// ——— Walkthrough videos (Core 4.0.0) ———
// YouTube's policy (second-screen-design-4.0.0.md): no changed or hidden player, stored data 30 days at most. Core no
// longer reads YouTube's search or watch pages with a browser's name. A walkthrough is a video he picked before or one a
// guide links; it plays in YouTube's own player on the TV (Core's YouTube page), and its name comes from YouTube's own
// oEmbed answer (title and channel, nothing else), which the front end keeps for at most 30 days.

static OEMBED: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .user_agent(concat!("Core/", env!("CARGO_PKG_VERSION")))
    .timeout(Duration::from_secs(10))
    .build()
    .unwrap_or_default());

/// YouTube's oEmbed address for one video.
pub fn oembed_url(id: &str) -> Option<String> {
    video_id(id).then(|| format!("https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D{id}"))
}

/// Title and channel from an oEmbed answer.
pub fn read_oembed(id: &str, answer: &Value) -> Option<Video> {
    let title = answer.get("title")?.as_str()?.trim();
    if title.is_empty() { return None; }
    Some(Video {
        id: id.to_string(),
        title: title.chars().take(200).collect(),
        channel: answer.get("author_name").and_then(Value::as_str).map(|name| name.trim().chars().take(80).collect()).filter(|name: &String| !name.is_empty()),
        seconds: None,
    })
}

/// The names of the walkthrough videos Core already knows (at most six), from YouTube's oEmbed. A video YouTube doesn't
/// name (removed, private) is left out.
pub async fn videos(ids: &[String]) -> Result<Vec<Video>, String> {
    let mut out = Vec::new();
    for id in ids.iter().filter(|id| video_id(id)).take(6) {
        let Some(url) = oembed_url(id) else { continue };
        let Ok(response) = OEMBED.get(url).send().await else { continue };
        if !response.status().is_success() { continue; }
        let Ok(answer) = response.json::<Value>().await else { continue };
        if let Some(video) = read_oembed(id, &answer) { out.push(video); }
    }
    Ok(out)
}

fn clean(text: &str) -> String { text.split_whitespace().collect::<Vec<_>>().join(" ") }

fn guide_id(href: &str) -> Option<String> {
    let id = href.split("id=").nth(1)?.split(['&', '#']).next()?;
    (!id.is_empty() && id.len() <= 20 && id.bytes().all(|byte| byte.is_ascii_digit())).then(|| id.to_string())
}

fn parse_guides(html: &str) -> Vec<Guide> {
    use dom_query::{Document, Selection};
    let document = Document::from(html);
    let mut guides: Vec<Guide> = Vec::new();
    for item in document.select("a.workshopItemCollection, div.workshopItem a[href*='filedetails']").nodes() {
        let Some(id) = item.attr("href").and_then(|href| guide_id(&href)) else { continue };
        if guides.iter().any(|guide| guide.id == id) { continue; }
        let node = Selection::from(item.clone());
        let title = clean(&node.select(".workshopItemTitle").text());
        if title.is_empty() { continue; }
        let summary = clean(&node.select(".workshopItemShortDesc").text());
        let rating = node.select("img.fileRating").nodes().first()
            .and_then(|image| image.attr("src"))
            .and_then(|src| src.split('/').next_back().and_then(|file| file.chars().next()).and_then(|ch| ch.to_digit(10)))
            .map(|stars| stars as u8).filter(|stars| (1..=5).contains(stars));
        guides.push(Guide {
            id, title: title.chars().take(160).collect(),
            summary: (!summary.is_empty()).then(|| summary.chars().take(200).collect()),
            rating, author: None,
        });
        if guides.len() >= 12 { break; }
    }
    guides
}

pub async fn list(appid: u32) -> Result<Vec<Guide>, String> {
    if appid == 0 { return Ok(Vec::new()); }
    Ok(parse_guides(&page(&format!("https://steamcommunity.com/app/{appid}/guides/?browsefilter=toprated&l=english")).await?))
}

/// A guide's HTML as plain paragraphs: line breaks kept, tags dropped, the usual entities decoded.
fn plain(html: &str) -> String {
    let mut text = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(open) = rest.find('<') {
        text.push_str(&rest[..open]);
        let Some(close) = rest[open..].find('>') else { rest = ""; break };
        let tag = rest[open + 1..open + close].trim_start_matches('/').to_ascii_lowercase();
        let name: String = tag.chars().take_while(|ch| ch.is_ascii_alphanumeric()).collect();
        match name.as_str() {
            "br" => text.push('\n'),
            "p" | "div" | "li" | "h1" | "h2" | "h3" | "h4" | "blockquote" | "ul" | "ol" | "table" | "tr" => text.push_str("\n\n"),
            _ => {}
        }
        rest = &rest[open + close + 1..];
    }
    text.push_str(rest);
    let text = text.replace("&nbsp;", " ").replace("&quot;", "\"").replace("&#39;", "'").replace("&apos;", "'")
        .replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&");
    let mut out = String::new();
    let mut blank = 0;
    for line in text.lines() {
        let line = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if line.is_empty() { blank += 1; continue; }
        if !out.is_empty() { out.push_str(if blank > 0 { "\n\n" } else { "\n" }); }
        out.push_str(&line);
        blank = 0;
    }
    out
}

fn parse_guide(html: &str) -> GuideText {
    use dom_query::{Document, Selection};
    let document = Document::from(html);
    let title = clean(&document.select(".workshopItemTitle").text());
    let mut sections = Vec::new();
    for node in document.select(".subSection").nodes() {
        let node = Selection::from(node.clone());
        let heading = clean(&node.select(".subSectionTitle").text());
        let body = plain(&node.select(".subSectionDesc").inner_html());
        if body.is_empty() && heading.is_empty() { continue; }
        sections.push(Section { title: heading.chars().take(160).collect(), text: body.chars().take(40_000).collect() });
        if sections.len() >= 120 { break; }
    }
    if sections.is_empty() {
        let body = plain(&document.select(".guide, #highlightContent, .workshopItemDescription").inner_html());
        if !body.is_empty() { sections.push(Section { title: String::new(), text: body.chars().take(60_000).collect() }); }
    }
    GuideText { title: title.chars().take(160).collect(), sections }
}

pub async fn read(id: &str) -> Result<GuideText, String> {
    if guide_id(&format!("id={id}")).as_deref() != Some(id) { return Err("Not a guide".into()); }
    Ok(parse_guide(&page(&format!("https://steamcommunity.com/sharedfiles/filedetails/?id={id}&l=english")).await?))
}

// ——— The game's own manual from his RomM server (Core 4.0.0, board M40Map) ———
// Read only: the PDF is copied once into Core's own folder (`<Core>\Guides\Manuals`, never OneDrive) and its pages are
// drawn there as pictures by Windows' own PDF reader (Windows.Data.Pdf), which the monitor's page shows. Nothing on the
// server is changed, and only a file RomM files as a manual (or RomM's own manual) is ever read: never a game file.

/// A manual Core found for a game: the RomM game it belongs to and its page count.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Manual { pub rom: u64, pub pages: u32 }

static MANUALS: std::sync::Mutex<Vec<(String, Option<Manual>)>> = std::sync::Mutex::new(Vec::new());

fn manuals_dir() -> Option<std::path::PathBuf> {
    let dir = super::core_folders::root()?.join("Guides").join("Manuals");
    (!super::core_folders::is_onedrive(&dir)).then_some(dir)
}

/// Where a manual's copy and its drawn pages go.
pub fn manual_pdf_in(dir: &std::path::Path, rom: u64) -> std::path::PathBuf { dir.join(format!("{rom}.pdf")) }
pub fn manual_page_in(dir: &std::path::Path, rom: u64, page: u32, width: u32) -> std::path::PathBuf {
    dir.join(rom.to_string()).join(format!("{page}-{width}.png"))
}
/// Page widths the monitor asks for: a page at 1080p, and the same page made bigger with R2.
pub fn page_width(asked: u32) -> u32 { asked.clamp(400, 2400) / 100 * 100 }

/// The RomM game a library game came from: the marker Core wrote beside a multi-file game, else the server's single
/// file of the same name for the same console.
pub fn rom_for(file_name: &str, console: &str, marker: Option<u64>, server: &[(u64, String, String)]) -> Option<u64> {
    marker.or_else(|| server.iter().find(|(_, name, on)| on == console && name.eq_ignore_ascii_case(file_name)).map(|(id, _, _)| *id))
}

async fn find_manual(app: &tauri::AppHandle, game_id: &str, address: &str) -> Result<Option<Manual>, String> {
    use tauri::Manager;
    let (rom_path, console) = {
        let state = app.state::<crate::store::AppState>();
        let Some(game) = crate::find_game(&state, game_id) else { return Ok(None) };
        if game.source != "custom" { return Ok(None); }
        let user = state.user.lock().map_err(|_| "busy".to_string())?;
        let Some(entry) = user.custom.iter().find(|entry| entry.id == game.source_id) else { return Ok(None) };
        let Some(path) = entry.rom_path.clone() else { return Ok(None) };
        (path, game.emulation_platform.clone().unwrap_or_default())
    };
    let base = super::romm::server(address)?;
    super::romm::authorization()?;
    let path = std::path::Path::new(&rom_path);
    let file_name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    let marker = super::romm_files::marker_near(path).map(|marker| marker.rom);
    let server: Vec<(u64, String, String)> = if marker.is_some() { Vec::new() } else {
        super::romm::games(&base, false).await?.into_iter().map(|game| (game.id, game.file_name, game.console)).collect()
    };
    let Some(rom) = rom_for(&file_name, &console, marker, &server) else { return Ok(None) };
    let detail = super::romm_files::detail(&base, rom).await?;
    let (url, size, hashes) = if let Some(file) = super::romm_files::manual_file(&detail) {
        (super::romm_files::file_url(&base, rom, &file), file.size, file.hashes.clone())
    } else if let Some(resource) = super::romm_files::manual_resource(&detail) {
        (super::romm_files::manual_resource_url(&base, &resource), None, super::romm_files::Hashes::default())
    } else {
        crate::log::info(&format!("[core:guide] manual: RomM game {rom} has none"));
        return Ok(None);
    };
    let dir = manuals_dir().ok_or("Core's folder isn't there")?;
    let pdf = manual_pdf_in(&dir, rom);
    if !tokio::fs::metadata(&pdf).await.is_ok_and(|meta| meta.is_file() && meta.len() > 0) {
        let label = format!("manual for RomM game {rom}");
        super::romm_files::fetch(&url, &pdf, size, &hashes, &label, &mut |_: u64| true).await?;
    }
    let counted = pdf.clone();
    let pages = tauri::async_runtime::spawn_blocking(move || pdf_pages::count(&counted)).await.map_err(|_| "busy".to_string())??;
    crate::log::info(&format!("[core:guide] manual: RomM game {rom}, {pages} pages"));
    Ok((pages > 0).then_some(Manual { rom, pages }))
}

/// The manual of a library game, if his RomM has one (asked once per game per run).
pub async fn manual(app: &tauri::AppHandle, game_id: &str, address: &str) -> Result<Option<Manual>, String> {
    if let Some((_, known)) = MANUALS.lock().ok().and_then(|list| list.iter().find(|(id, _)| id == game_id).cloned()) { return Ok(known); }
    let found = find_manual(app, game_id, address).await?;
    if let Ok(mut list) = MANUALS.lock() {
        list.retain(|(id, _)| id != game_id);
        list.push((game_id.to_string(), found.clone()));
        if list.len() > 64 { list.remove(0); }
    }
    Ok(found)
}

/// One page of a manual Core copied, drawn `width` pixels wide; the picture's path (allowed for the pages' frame).
pub async fn manual_page(app: &tauri::AppHandle, rom: u64, page: u32, width: u32) -> Result<String, String> {
    use tauri::Manager;
    let known = MANUALS.lock().ok().is_some_and(|list| list.iter().any(|(_, manual)| manual.as_ref().is_some_and(|manual| manual.rom == rom && page < manual.pages)));
    if !known { return Err("That page isn't there".into()); }
    let dir = manuals_dir().ok_or("Core's folder isn't there")?;
    let width = page_width(width);
    let (pdf, png) = (manual_pdf_in(&dir, rom), manual_page_in(&dir, rom, page, width));
    if !png.is_file() {
        let target = png.clone();
        tauri::async_runtime::spawn_blocking(move || pdf_pages::draw(&pdf, page, width, &target)).await.map_err(|_| "busy".to_string())??;
    }
    app.asset_protocol_scope().allow_file(&png).map_err(|error| error.to_string())?;
    Ok(png.to_string_lossy().into_owned())
}

#[cfg(windows)]
mod pdf_pages {
    use std::path::Path;
    use windows::core::HSTRING;
    use windows::Data::Pdf::{PdfDocument, PdfPageRenderOptions};
    use windows::Storage::FileAccessMode;
    use windows::Storage::Streams::{DataReader, FileRandomAccessStream, InMemoryRandomAccessStream};

    fn open(pdf: &Path) -> windows::core::Result<PdfDocument> {
        let stream = FileRandomAccessStream::OpenAsync(&HSTRING::from(pdf.as_os_str()), FileAccessMode::Read)?.join()?;
        PdfDocument::LoadFromStreamAsync(&stream)?.join()
    }

    pub fn count(pdf: &Path) -> Result<u32, String> {
        open(pdf).and_then(|document| document.PageCount()).map_err(|error| format!("Windows couldn't read the manual ({})", error.code()))
    }

    pub fn draw(pdf: &Path, page: u32, width: u32, target: &Path) -> Result<(), String> {
        let run = || -> windows::core::Result<Vec<u8>> {
            let document = open(pdf)?;
            let page = document.GetPage(page)?;
            let options = PdfPageRenderOptions::new()?;
            options.SetDestinationWidth(width)?;
            let out = InMemoryRandomAccessStream::new()?;
            page.RenderWithOptionsToStreamAsync(&out, &options)?.join()?;
            let size = out.Size()? as u32;
            let reader = DataReader::CreateDataReader(&out.GetInputStreamAt(0)?)?;
            reader.LoadAsync(size)?.join()?;
            let mut bytes = vec![0u8; size as usize];
            reader.ReadBytes(&mut bytes)?;
            Ok(bytes)
        };
        let bytes = run().map_err(|error| format!("Windows couldn't draw the page ({})", error.code()))?;
        if bytes.is_empty() { return Err("Windows drew an empty page".into()); }
        if let Some(parent) = target.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
        let temp = target.with_extension("png.tmp");
        std::fs::write(&temp, bytes).map_err(|error| error.to_string())?;
        std::fs::rename(&temp, target).map_err(|error| error.to_string())
    }
}

#[cfg(not(windows))]
mod pdf_pages {
    use std::path::Path;
    pub fn count(_pdf: &Path) -> Result<u32, String> { Err("Manuals are read on Windows".into()) }
    pub fn draw(_pdf: &Path, _page: u32, _width: u32, _target: &Path) -> Result<(), String> { Err("Manuals are read on Windows".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn walkthroughs_are_named_by_youtubes_oembed_only() {
        assert_eq!(oembed_url("abcdefghijk").as_deref(),
            Some("https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Dabcdefghijk"));
        assert!(oembed_url("bad").is_none());
        assert!(oembed_url("abc/efghijk").is_none());
        let answer = serde_json::json!({"title": "Lantern Keep full walkthrough", "author_name": "Someone", "html": "<iframe></iframe>"});
        let video = read_oembed("abcdefghijk", &answer).unwrap();
        assert_eq!(video.title, "Lantern Keep full walkthrough");
        assert_eq!(video.channel.as_deref(), Some("Someone"));
        assert!(read_oembed("abcdefghijk", &serde_json::json!({"title": " "})).is_none());
    }

    #[test]
    fn a_manual_is_found_by_its_marker_or_its_file_and_drawn_in_cores_folder() {
        let server = vec![(7, "Game (USA).chd".to_string(), "ps1".to_string()), (8, "Game (USA).chd".to_string(), "saturn".to_string())];
        assert_eq!(rom_for("Game (USA).chd", "saturn", None, &server), Some(8));
        assert_eq!(rom_for("game (usa).CHD", "ps1", None, &server), Some(7));
        assert_eq!(rom_for("Other.chd", "ps1", None, &server), None);
        assert_eq!(rom_for("Game.m3u", "ps1", Some(42), &server), Some(42));
        let dir = std::path::Path::new(r"C:\Users\v\AppData\Local\Core\Guides\Manuals");
        assert_eq!(manual_pdf_in(dir, 42), dir.join("42.pdf"));
        assert_eq!(manual_page_in(dir, 42, 5, 1200), dir.join("42").join("5-1200.png"));
        assert!(!super::super::core_folders::in_onedrive(dir, &[]));
        assert_eq!(page_width(10), 400);
        assert_eq!(page_width(1234), 1200);
        assert_eq!(page_width(9000), 2400);
    }

    #[test]
    fn plain_text_keeps_paragraphs() {
        assert_eq!(plain("One<br>two<div>three &amp; four</div>"), "One\ntwo\n\nthree & four");
        assert_eq!(guide_id("https://steamcommunity.com/sharedfiles/filedetails/?id=123456&searchtext="), Some("123456".into()));
    }
}
