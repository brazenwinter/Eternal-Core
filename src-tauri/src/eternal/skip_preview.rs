// Core 3.4.0 (drawing 24, board M34Skip): preview pictures while he holds left or right in a Stremio film. One small
// picture at a time, read by Core's own ffmpeg from the film's link at a given second, scaled down and sent back as a
// JPEG. Only one runs at once (the film comes first), each has a short deadline, and the front end asks only while the
// film waits, nearest pictures first (src/eternal/streams/skipStrip.ts). The link is never logged. 3.5.0 (tour 27): below.
use tauri::AppHandle;

/// The ffmpeg arguments for one picture at `at` seconds, `width` pixels wide (even height kept to shape).
pub(crate) fn frame_args(at: f64, width: u32) -> Vec<String> {
    let width = width.clamp(160, 480);
    vec![
        "-nostdin".into(), "-hide_banner".into(), "-loglevel".into(), "error".into(),
        "-probesize".into(), "2097152".into(), "-analyzeduration".into(), "1500000".into(),
        "-ss".into(), format!("{:.3}", at.max(0.0)),
        "-i".into(), String::new(), // the link goes here (index 11)
        "-frames:v".into(), "1".into(), "-an".into(), "-sn".into(),
        "-vf".into(), format!("scale={width}:-2"),
        "-f".into(), "image2pipe".into(), "-vcodec".into(), "mjpeg".into(), "-q:v".into(), "7".into(), "pipe:1".into(),
    ]
}

/// Only http(s) links (the add-on's own, or Core's torrent server on this PC); never files or other schemes.
pub(crate) fn allowed_link(link: &str) -> bool {
    link.len() <= 8192 && (link.starts_with("https://") || link.starts_with("http://")) && !link.contains(char::is_whitespace)
}

#[cfg(windows)]
static ONE_AT_A_TIME: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

// ---- Core 3.5.0 (his 3.4.0 tour 27, "cards that show image where rewinding is slow to load") ----
// Cause: a new connection for each picture, one at a time, and old ones kept going after he had moved on. Now the front
// end says which times it still wants (`stremio_skip_want`), and a picture he has passed is dropped, waiting or running;
// the film's link is followed to its final address once and that address is reused; the rough set made quietly after the
// start (`rough`) gives way at once to a picture the strip wants; and when the source answers "too many requests" Core
// waits before asking again (15 s, doubling to 2 minutes). Neither the link nor ffmpeg's own words are ever logged.

/// The strip's times still wanted (None: the strip hasn't said, so every picture asked for is wanted).
static WANTED: std::sync::Mutex<Option<Vec<f64>>> = std::sync::Mutex::new(None);
/// Pictures for the strip waiting or running: a rough one gives way while any is.
static STRIP_WAITING: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
/// Until when the source asked Core to wait, and how long the next wait is.
static BACKOFF: std::sync::Mutex<Option<(std::time::Instant, u64)>> = std::sync::Mutex::new(None);
/// The film's link (by its hash, never kept as text) and the address it leads to, followed once.
static RESOLVED: std::sync::Mutex<Option<(u64, String)>> = std::sync::Mutex::new(None);

/// Pure: whether a picture at `at` is still wanted by the strip.
pub(crate) fn still_wanted(wanted: Option<&[f64]>, at: f64) -> bool {
    wanted.is_none_or(|times| times.iter().any(|time| (time - at).abs() < 0.5))
}

/// Pure: whether ffmpeg's error words say the source is limiting requests.
pub(crate) fn source_limits(stderr: &str) -> bool {
    let text = stderr.to_ascii_lowercase();
    text.contains("429") || text.contains("too many requests") || text.contains("503") || text.contains("service unavailable")
}

/// Pure: the next wait after the source limited Core (seconds), from the last one.
pub(crate) fn next_backoff(last: Option<u64>) -> u64 { last.map_or(15, |seconds| (seconds * 2).min(120)) }

/// Pure: links to Core's own torrent server on this PC are used as they are; others are followed to their final address.
pub(crate) fn follows_redirects(link: &str) -> bool {
    let rest = link.split_once("://").map_or(link, |(_, rest)| rest);
    let host = rest.split(['/', ':', '?']).next().unwrap_or_default();
    !matches!(host, "127.0.0.1" | "localhost" | "[::1]")
}

/// The strip's times still wanted (all pictures it shows, nearest first). An empty list: the strip is closed.
#[tauri::command]
pub fn stremio_skip_want(times: Vec<f64>) {
    if let Ok(mut wanted) = WANTED.lock() { *wanted = Some(times.into_iter().filter(|time| time.is_finite()).take(64).collect()); }
}

fn wanted_now(at: f64) -> bool { WANTED.lock().map(|wanted| still_wanted(wanted.as_deref(), at)).unwrap_or(true) }

/// One preview picture as a data: URL, or an error the front end shows as "not ready yet". `rough`: one of the quiet set
/// made after the start (it gives way to the strip and isn't held to the strip's times).
#[tauri::command]
pub async fn stremio_skip_frame(app: AppHandle, link: String, at: f64, width: u32, rough: Option<bool>) -> Result<String, String> {
    if !allowed_link(&link) || !at.is_finite() { return Err("No picture for this link".into()); }
    frame(app, link, at, width, rough.unwrap_or(false)).await
}

#[cfg(windows)]
struct Waiting(bool);
#[cfg(windows)]
impl Drop for Waiting {
    fn drop(&mut self) { if self.0 { STRIP_WAITING.fetch_sub(1, std::sync::atomic::Ordering::AcqRel); } }
}

#[cfg(windows)]
async fn resolved(link: &str) -> String {
    use std::hash::{Hash, Hasher};
    if !follows_redirects(link) { return link.to_owned(); }
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    link.hash(&mut hasher);
    let key = hasher.finish();
    if let Some((held, address)) = RESOLVED.lock().ok().and_then(|held| held.clone()) {
        if held == key { return address; }
    }
    let followed = async {
        let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(6)).build().ok()?;
        let response = client.get(link).header(reqwest::header::RANGE, "bytes=0-0").send().await.ok()?;
        if response.status().as_u16() == 429 { return None; }
        let address = response.url().to_string();
        allowed_link(&address).then_some(address)
    }.await;
    let address = followed.unwrap_or_else(|| link.to_owned());
    if let Ok(mut held) = RESOLVED.lock() { *held = Some((key, address.clone())); }
    address
}

#[cfg(windows)]
async fn frame(app: AppHandle, link: String, at: f64, width: u32, rough: bool) -> Result<String, String> {
    use base64::Engine;
    use std::sync::atomic::Ordering;
    use tokio::io::AsyncReadExt;
    let ffmpeg = crate::cinema_transcode::ffmpeg(&app).ok_or("Core's ffmpeg isn't there")?;
    if BACKOFF.lock().ok().and_then(|held| *held).is_some_and(|(until, _)| std::time::Instant::now() < until) { return Err("busy".into()); }
    let _waiting = Waiting(!rough);
    if !rough { STRIP_WAITING.fetch_add(1, Ordering::AcqRel); }
    if rough && STRIP_WAITING.load(Ordering::Acquire) > 0 { return Err("yielded".into()); }
    let _turn = ONE_AT_A_TIME.acquire().await.map_err(|_| "busy")?;
    // Passed while it waited: dropped before it starts.
    if !rough && !wanted_now(at) { return Err("dropped".into()); }
    if rough && STRIP_WAITING.load(Ordering::Acquire) > 0 { return Err("yielded".into()); }
    let mut args = frame_args(at, width);
    args[11] = resolved(&link).await;
    let mut child = tokio::process::Command::new(ffmpeg).args(&args)
        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .kill_on_drop(true).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped())
        .spawn().map_err(|_| "Couldn't start ffmpeg")?;
    let mut stdout = child.stdout.take().ok_or("No picture")?;
    let mut stderr = child.stderr.take().ok_or("No picture")?;
    let reading = tauri::async_runtime::spawn(async move {
        let mut bytes = Vec::with_capacity(32 * 1024);
        let _ = stdout.read_to_end(&mut bytes).await;
        bytes
    });
    let errors = tauri::async_runtime::spawn(async move {
        let mut text = Vec::with_capacity(1024);
        let _ = (&mut stderr).take(4096).read_to_end(&mut text).await;
        String::from_utf8_lossy(&text).into_owned()
    });
    let began = std::time::Instant::now();
    let mut stopped: Option<&'static str> = None;
    loop {
        if reading.inner().is_finished() { break; }
        if began.elapsed() > std::time::Duration::from_secs(8) { stopped = Some("The picture took too long"); break; }
        if !rough && !wanted_now(at) { stopped = Some("dropped"); break; }
        if rough && STRIP_WAITING.load(Ordering::Acquire) > 0 { stopped = Some("yielded"); break; }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    if let Some(reason) = stopped {
        let _ = child.kill().await;
        reading.abort();
        errors.abort();
        return Err(reason.into());
    }
    let bytes = reading.await.unwrap_or_default();
    let _ = child.kill().await;
    let said = tokio::time::timeout(std::time::Duration::from_millis(300), errors).await.ok().and_then(Result::ok).unwrap_or_default();
    if bytes.len() < 256 || bytes.len() > 2 * 1024 * 1024 {
        if source_limits(&said) {
            let wait = {
                let mut held = BACKOFF.lock().map_err(|_| "busy")?;
                let wait = next_backoff(held.map(|(_, seconds)| seconds));
                *held = Some((std::time::Instant::now() + std::time::Duration::from_secs(wait), wait));
                wait
            };
            crate::log::info(&format!("[core:stremio] preview pictures: the source is limiting requests; Core waits {wait} s before asking again"));
            return Err("busy".into());
        }
        return Err("No picture".into());
    }
    if let Ok(mut held) = BACKOFF.lock() { *held = None; }
    Ok(format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes)))
}

#[cfg(not(windows))]
async fn frame(_app: AppHandle, _link: String, _at: f64, _width: u32, _rough: bool) -> Result<String, String> {
    Err("Preview pictures need Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_small_picture_at_the_asked_second() {
        let args = frame_args(4090.25, 1000);
        assert_eq!(args[9], "4090.250");
        assert_eq!(args[11], "");
        assert!(args.contains(&"scale=480:-2".to_string()));
        assert_eq!(frame_args(-3.0, 10)[9], "0.000");
        assert!(frame_args(1.0, 10).contains(&"scale=160:-2".to_string()));
    }

    #[test]
    fn passed_pictures_drop_and_a_limiting_source_is_waited_for() {
        assert!(still_wanted(None, 120.0));
        assert!(still_wanted(Some(&[110.0, 120.0, 130.0]), 120.2));
        assert!(!still_wanted(Some(&[110.0, 120.0, 130.0]), 300.0));
        assert!(!still_wanted(Some(&[]), 10.0), "a closed strip wants nothing");
        assert!(source_limits("Server returned 429 Too Many Requests"));
        assert!(source_limits("HTTP error 503 Service Unavailable"));
        assert!(!source_limits("Invalid data found when processing input"));
        assert_eq!(next_backoff(None), 15);
        assert_eq!(next_backoff(Some(15)), 30);
        assert_eq!(next_backoff(Some(90)), 120);
        assert!(!follows_redirects("http://127.0.0.1:11470/x/0"));
        assert!(!follows_redirects("http://localhost:11470/x"));
        assert!(follows_redirects("https://cdn.example.com/a.mkv?token=1"));
    }

    #[test]
    fn only_web_links_are_read() {
        assert!(allowed_link("https://example.com/a.mkv"));
        assert!(allowed_link("http://127.0.0.1:11470/x/0"));
        assert!(!allowed_link("file:///C:/a.mkv"));
        assert!(!allowed_link("magnet:?xt=urn:btih:abc"));
        assert!(!allowed_link("https://a b"));
    }
}
