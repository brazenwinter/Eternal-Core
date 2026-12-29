//! The pictures of a gallery nobody has chosen from yet: `aster-thumb://…/preview?source=<address or file>&max=<px>`.
//!
//! Andrea, 27 Dec: some originals are so heavy that the artwork page and the launch window's background scrolled in
//! jerks. Every tile decoded its original, 3840×2160 or more, and a background was also cut and written to disk at
//! full size only to be looked at. Here a picture is fetched, cut to its composition (`hero=1`) and scaled in memory:
//! the page gets the few pixels it shows, and nothing of what was only looked at stays on the disk.

use std::{collections::{HashMap, VecDeque}, path::{Path, PathBuf}, sync::{Arc, Mutex, OnceLock}, time::Duration};

use image::DynamicImage;
use tauri::Manager;

use crate::art_thumbs::{self, response, Thumb};

/// Pictures made and kept for a page that comes back to them.
const KEPT_BYTES: usize = 48 * 1024 * 1024;
/// A heavy animated one is sent as it is, and never kept.
const KEEP_ONE: usize = 4 * 1024 * 1024;
const FORGET: Duration = Duration::from_secs(180);
/// As many as a browser asks to one address at a time.
const PARALLEL_FETCHES: usize = 6;

/// How large the picture really is, for the label under its tile: the page only sees the small copy.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
pub(crate) struct Original { width: u32, height: u32, cropped: bool }

struct Made { bytes: Vec<u8>, mime: &'static str }

#[derive(Default)]
struct Kept { list: VecDeque<(String, Arc<Made>)>, bytes: usize, turn: u64 }
static KEPT: Mutex<Option<Kept>> = Mutex::new(None);
static SIZES: Mutex<Option<HashMap<String, Original>>> = Mutex::new(None);

fn size_key(source: &str, hero: bool) -> String { format!("{}{source}", if hero { "hero " } else { "" }) }

fn kept(key: &str) -> Option<Arc<Made>> {
    KEPT.lock().unwrap_or_else(|e| e.into_inner()).as_ref()?.list.iter().find(|(known, _)| known == key).map(|(_, made)| made.clone())
}

fn keep(key: String, made: Arc<Made>) {
    if made.bytes.len() > KEEP_ONE { return; }
    let turn = {
        let mut guard = KEPT.lock().unwrap_or_else(|e| e.into_inner());
        let kept = guard.get_or_insert_with(Kept::default);
        if kept.list.iter().any(|(known, _)| *known == key) { return; }
        kept.bytes += made.bytes.len();
        kept.list.push_back((key, made));
        while kept.bytes > KEPT_BYTES {
            let Some((_, old)) = kept.list.pop_front() else { break };
            kept.bytes -= old.bytes.len();
        }
        kept.turn += 1;
        kept.turn
    };
    // Nobody has asked for a new one in a while: the gallery is closed.
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FORGET).await;
        let mut guard = KEPT.lock().unwrap_or_else(|e| e.into_inner());
        if guard.as_ref().is_some_and(|kept| kept.turn == turn) { *guard = None; }
    });
}

fn remember_size(key: String, size: Original) {
    let mut guard = SIZES.lock().unwrap_or_else(|e| e.into_inner());
    let sizes = guard.get_or_insert_with(HashMap::new);
    if sizes.len() >= 4096 { sizes.clear(); }
    sizes.insert(key, size);
}

/// What the page wants to know about a preview it has just shown.
#[tauri::command]
pub(crate) fn art_preview_size(source: String, hero: bool) -> Option<Original> {
    SIZES.lock().unwrap_or_else(|e| e.into_inner()).as_ref()?.get(&size_key(&source, hero)).copied()
}

/// `source=…&max=640&hero=1` → (address or file, size, whether to cut it to its composition).
fn parse(query: Option<&str>) -> Option<(String, u32, bool)> {
    let (mut source, mut max, mut hero) = (None, 640, false);
    for pair in query.unwrap_or("").split('&') {
        if let Some(value) = pair.strip_prefix("source=") {
            source = Some(percent_encoding::percent_decode_str(value).decode_utf8().ok()?.into_owned());
        } else if let Some(value) = pair.strip_prefix("max=") {
            max = value.parse().unwrap_or(640);
        } else if pair == "hero=1" { hero = true; }
    }
    source.filter(|source| !source.is_empty() && source.len() <= 4096).map(|source| (source, art_thumbs::clamp_edge(max), hero))
}

fn is_web(source: &str) -> bool {
    let lower = source.get(..8).unwrap_or(source).to_ascii_lowercase();
    lower.starts_with("https://") || lower.starts_with("http://")
}

/// The small copy, and the size of what it shows. A picture that is small, animated or unknown to `image` stays as it is.
fn make(bytes: Vec<u8>, max: u32, hero: bool) -> (Made, Option<Original>) {
    let mime = image::guess_format(&bytes).map_or("image/jpeg", |format| format.to_mime_type());
    let size = art_thumbs::reader(&bytes).ok().and_then(|reader| reader.into_dimensions().ok())
        .map(|(width, height)| Original { width, height, cropped: false });
    match small(&bytes, max, hero) {
        Some((thumb, cut)) => (Made { bytes: thumb.bytes, mime: thumb.mime }, cut.or(size)),
        None => (Made { bytes, mime }, size),
    }
}

fn small(bytes: &[u8], max: u32, hero: bool) -> Option<(Thumb, Option<Original>)> {
    if art_thumbs::is_animated(bytes) { return None; }
    if hero && matches!(image::guess_format(bytes), Ok(image::ImageFormat::Png | image::ImageFormat::WebP)) {
        let image = art_thumbs::reader(bytes).ok()?.decode().ok()?;
        let (width, height) = (image.width(), image.height());
        let cut = crate::hero_art::composition(&image);
        let cropped = cut.as_ref().map(|cut| Original { width: cut.width(), height: cut.height(), cropped: true });
        // Small enough already, and shown whole: the file itself.
        if cut.is_none() && art_thumbs::fit(width, height, max).is_none() && !art_thumbs::heavy(bytes) { return None; }
        let image = cut.unwrap_or(image);
        let (w, h) = art_thumbs::fit(image.width(), image.height(), max).unwrap_or((image.width(), image.height()));
        let resized = (w, h) != (image.width(), image.height());
        let image: DynamicImage = if resized { art_thumbs::scale(image, w, h, false) } else { image };
        return Some((art_thumbs::encode(&image).ok()?, cropped));
    }
    art_thumbs::make_thumbnail(bytes, max).ok().flatten().map(|thumb| (thumb, None))
}

pub(crate) async fn read(source: &str) -> Result<Vec<u8>, String> {
    if !is_web(source) { return crate::curtain_background::read_local(source).await; }
    // Already on this PC because a game uses it.
    if let Some(path) = art_thumbs::remote_cached(&art_thumbs::remote_dir(), source) {
        if let Ok(bytes) = tokio::fs::read(path).await { return Ok(bytes); }
    }
    static SLOTS: OnceLock<tokio::sync::Semaphore> = OnceLock::new();
    let _slot = SLOTS.get_or_init(|| tokio::sync::Semaphore::new(PARALLEL_FETCHES)).acquire().await.map_err(|e| e.to_string())?;
    art_thumbs::download(source).await.map(|(bytes, _)| bytes)
}

/// Answers for `/preview` on the `aster-thumb` protocol. When it cannot, the page asks for the original itself.
pub(crate) fn handle<R: tauri::Runtime>(app: tauri::AppHandle<R>, query: Option<&str>, responder: tauri::UriSchemeResponder) {
    let Some((source, max, hero)) = parse(query) else { return responder.respond(response(400, None)) };
    let scope = app.asset_protocol_scope();
    tauri::async_runtime::spawn(async move {
        // The same files as the asset protocol, no others.
        if !is_web(&source) {
            let path = PathBuf::from(&source);
            if !path.is_absolute() || path.components().any(|part| matches!(part, std::path::Component::ParentDir))
                || art_thumbs::mime_for(Path::new(&source)).is_none() || !art_thumbs::allowed(scope, path).await {
                return responder.respond(response(403, None));
            }
        }
        let key = format!("{max} {}", size_key(&source, hero));
        // A file on this PC can be replaced under the same name: it is read again every time.
        let known = if is_web(&source) { kept(&key) } else { None };
        let made = match known {
            Some(made) => made,
            None => {
                let Ok(bytes) = read(&source).await else { return responder.respond(response(502, None)) };
                let Ok(slot) = art_thumbs::decode_slots().acquire_owned().await else { return responder.respond(response(500, None)) };
                let made = tauri::async_runtime::spawn_blocking(move || make(bytes, max, hero)).await;
                drop(slot);
                let Ok((made, size)) = made else { return responder.respond(response(500, None)) };
                if let Some(size) = size { remember_size(size_key(&source, hero), size); }
                let made = Arc::new(made);
                if is_web(&source) { keep(key, made.clone()); }
                made
            }
        };
        responder.respond(response(200, Some(Thumb { bytes: made.bytes.clone(), mime: made.mime })));
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{codecs::png::PngEncoder, ImageEncoder, Rgba, RgbaImage};

    fn png(image: &RgbaImage) -> Vec<u8> {
        let mut out = Vec::new();
        PngEncoder::new(&mut out).write_image(image.as_raw(), image.width(), image.height(), image::ExtendedColorType::Rgba8).unwrap();
        out
    }

    #[test]
    fn reads_what_the_page_asks() {
        assert_eq!(parse(Some("source=https%3A%2F%2Fa.test%2Fb.png%3Fx%3D1%26y&max=700&hero=1")),
            Some(("https://a.test/b.png?x=1&y".into(), 704, true)));
        assert_eq!(parse(Some("source=D%3A%5Cart%5Cx.jpg")), Some((r"D:\art\x.jpg".into(), 640, false)));
        assert_eq!(parse(Some("max=640")), None);
        assert!(is_web("HTTPS://a.test/b") && !is_web(r"C:\b.png"));
    }

    #[test]
    fn a_background_is_cut_then_scaled_and_says_how_large_it_was() {
        let mut canvas = RgbaImage::new(1920, 620);
        for y in 0..620 { for x in 409..1511 { canvas.put_pixel(x, y, Rgba([40, 50, 60, 255])); } }
        let (made, size) = make(png(&canvas), 640, true);
        assert_eq!(size, Some(Original { width: 1102, height: 620, cropped: true }));
        let shown = image::load_from_memory(&made.bytes).unwrap();
        assert_eq!((shown.width(), made.mime), (640, "image/jpeg"));
        // Elsewhere the same picture is shown whole.
        let (_, size) = make(png(&canvas), 640, false);
        assert_eq!(size, Some(Original { width: 1920, height: 620, cropped: false }));
    }

    #[test]
    fn a_small_picture_stays_as_it_is() {
        let bytes = png(&RgbaImage::from_pixel(320, 180, Rgba([1, 2, 3, 255])));
        for hero in [false, true] {
            let (made, size) = make(bytes.clone(), 640, hero);
            assert_eq!((made.bytes == bytes, made.mime), (true, "image/png"));
            assert_eq!(size, Some(Original { width: 320, height: 180, cropped: false }));
        }
    }
}
