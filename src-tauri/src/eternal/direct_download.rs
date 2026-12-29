//! Stremio downloads for direct and debrid links (an https file, not a torrent). Aster downloads
//! torrents only; Core downloads these into the same Stremio download folder and lists them with
//! Aster's downloads (the frontend merges the lists), so they play offline the same way: Aster's
//! media handler asks `completed_media` here for ids it doesn't know (one hook in cinema_torrent.rs).
//! Links can carry an account token, so they are never logged or shown.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::AsyncWriteExt;

pub const PREFIX: &str = "core-";
static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .connect_timeout(Duration::from_secs(15)).read_timeout(Duration::from_secs(60)).user_agent("Core (Eternal)").build().unwrap_or_default());

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String,
    pub title: String,
    pub folder: PathBuf,
    /// queued | downloading | paused | complete | error
    pub status: String,
    pub received: u64,
    pub total: Option<u64>,
    pub path: Option<PathBuf>,
    pub speed: Option<u64>,
    pub error: Option<String>,
    pub media_id: Option<String>,
    pub video_id: Option<String>,
    pub media: Option<Value>,
    #[serde(default)]
    pub streamable: bool,
    /// Core 2.3.0: a subtitle file saved beside a video download (Stremio's Options: "Subtitles with the download").
    /// Lists leave these out; they follow their video.
    #[serde(default)]
    pub subtitle: bool,
    /// A fixed file name (a subtitle's), kept only in Core's own data file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    file: Option<String>,
    /// The link itself, kept only in Core's own data file to resume; never sent to the frontend.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    url: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub url: String,
    pub title: String,
    pub folder: String,
    pub media_id: Option<String>,
    pub video_id: Option<String>,
    pub media: Option<Value>,
    /// Core 2.3.0: this link is a subtitle file for the download with this id; it's saved in that download's folder.
    #[serde(default)]
    pub subtitle_for: Option<String>,
    /// The subtitle's language code ("en"), for its file name.
    #[serde(default)]
    pub subtitle_lang: Option<String>,
}

struct Running { stop: Arc<AtomicBool> }
static JOBS: LazyLock<Mutex<Vec<Job>>> = LazyLock::new(|| Mutex::new(load()));
static RUNNING: LazyLock<Mutex<HashMap<String, Running>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static SERIAL: AtomicU64 = AtomicU64::new(0);

fn data_file() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("direct-downloads.json"))
}

fn load() -> Vec<Job> {
    let mut jobs: Vec<Job> = data_file().and_then(|file| std::fs::read(file).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
    // Nothing runs across a restart: an unfinished download waits to be resumed.
    for job in &mut jobs { if matches!(job.status.as_str(), "queued" | "downloading") { job.status = "paused".into(); job.speed = None; } }
    jobs
}

fn save(jobs: &[Job]) {
    let Some(file) = data_file() else { return };
    if let Some(parent) = file.parent() { let _ = std::fs::create_dir_all(parent); }
    // Core 3.4.0 (code check 60, note N0049): through a temporary file, so a full disk or a crash never empties the list.
    if let Ok(bytes) = serde_json::to_vec(jobs) {
        if let Err(error) = crate::eternal::safe_files::write_replace(&file, &bytes) { crate::log::warn(&format!("[core:downloads] the download list wasn't saved ({error})")); }
    }
}

fn with_job(id: &str, change: impl FnOnce(&mut Job)) {
    if let Ok(mut jobs) = JOBS.lock() {
        if let Some(job) = jobs.iter_mut().find(|job| job.id == id) { change(job); }
        save(&jobs);
    }
}

/// The jobs for the frontend, shaped like Aster's downloads (no links).
pub fn jobs() -> Vec<Job> {
    JOBS.lock().map(|jobs| jobs.iter().map(|job| Job { url: String::new(), ..job.clone() }).collect()).unwrap_or_default()
}

fn safe_label(text: &str) -> String {
    let cleaned: String = text.chars().map(|ch| if ch.is_control() || "/\\:*?\"<>|".contains(ch) { ' ' } else { ch }).collect();
    let cleaned = cleaned.trim().trim_end_matches(['.', ' ']).chars().take(120).collect::<String>();
    if cleaned.is_empty() { "Download".into() } else { cleaned }
}

pub fn mime(path: &Path) -> Option<&'static str> {
    Some(match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "mov" => "video/quicktime",
        "avi" => "video/x-msvideo",
        "mpeg" | "mpg" => "video/mpeg",
        "ts" | "m2ts" => "video/mp2t",
        "ogv" => "video/ogg",
        _ => return None,
    })
}

/// The file name for a download: the server's, then the link's last part, then the title; video
/// extensions only (anything else gets .mkv, which the players open).
fn file_name(response: &reqwest::Response, title: &str) -> String {
    let from_header = response.headers().get(reqwest::header::CONTENT_DISPOSITION).and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').find_map(|part| part.trim().strip_prefix("filename=").map(|name| name.trim_matches('"').to_string())));
    let from_url = response.url().path_segments().and_then(|mut parts| parts.next_back().map(str::to_string))
        .and_then(|name| percent_encoding::percent_decode_str(&name).decode_utf8().ok().map(|name| name.into_owned()));
    let name = [from_header, from_url].into_iter().flatten().map(|name| safe_label(&name))
        .find(|name| mime(Path::new(name)).is_some());
    name.unwrap_or_else(|| format!("{}.mkv", safe_label(title)))
}

/// Core 2.3.0: a subtitle's file name beside its video: the video's title, the language and the subtitle's own extension
/// (srt, vtt, ass, ssa or sub; srt when the link doesn't say), so players pick it up with the video.
pub fn subtitle_file_name(title: &str, lang: Option<&str>, link_path: &str) -> String {
    let extension = link_path.rsplit('/').next().and_then(|last| last.rsplit_once('.')).map(|(_, ext)| ext.to_ascii_lowercase())
        .filter(|ext| matches!(ext.as_str(), "srt" | "vtt" | "ass" | "ssa" | "sub")).unwrap_or_else(|| "srt".into());
    let lang: String = lang.unwrap_or("").chars().filter(|ch| ch.is_ascii_alphanumeric() || *ch == '-').take(12).collect();
    if lang.is_empty() { format!("{}.{extension}", safe_label(title)) } else { format!("{}.{lang}.{extension}", safe_label(title)) }
}

pub fn enqueue(request: Request) -> Result<Job, String> {
    let url = reqwest::Url::parse(request.url.trim()).map_err(|_| "This stream can't be downloaded")?;
    if !matches!(url.scheme(), "http" | "https") { return Err("This stream can't be downloaded".into()); }
    if let Some(video_id) = request.subtitle_for.as_deref() { return enqueue_subtitle(&url, video_id, request.subtitle_lang.as_deref()); }
    let folder = Path::new(request.folder.trim());
    if !folder.is_absolute() || !folder.is_dir() { return Err("Invalid download folder".into()); }
    let title = safe_label(&request.title);
    let time = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
    let id = format!("{PREFIX}{time:x}-{:x}", SERIAL.fetch_add(1, Ordering::Relaxed));
    let job = Job {
        id: id.clone(), title: request.title.trim().chars().take(240).collect(), folder: folder.join(format!("{title} - {id}")),
        status: "queued".into(), media_id: request.media_id, video_id: request.video_id, media: request.media,
        url: url.to_string(), ..Default::default()
    };
    {
        let mut jobs = JOBS.lock().map_err(|_| "busy")?;
        if jobs.iter().any(|existing| existing.url == job.url && existing.status != "error") { return Err("This download is already in the list".into()); }
        jobs.push(job.clone());
        save(&jobs);
    }
    start(&id);
    Ok(Job { url: String::new(), ..job })
}

/// A subtitle file into its video download's own folder (never anywhere else).
fn enqueue_subtitle(url: &reqwest::Url, video_id: &str, lang: Option<&str>) -> Result<Job, String> {
    let video = JOBS.lock().map_err(|_| "busy")?.iter().find(|job| job.id == video_id).cloned().ok_or("The download for these subtitles isn't in the list")?;
    let time = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
    let id = format!("{PREFIX}{time:x}-{:x}", SERIAL.fetch_add(1, Ordering::Relaxed));
    let name = subtitle_file_name(&video.title, lang, url.path());
    let job = Job {
        id: id.clone(), title: format!("{} · {}", video.title, lang.unwrap_or("subtitles")), folder: video.folder.clone(), status: "queued".into(),
        media_id: video.media_id.clone(), video_id: video.video_id.clone(), subtitle: true, file: Some(name), url: url.to_string(), ..Default::default()
    };
    {
        let mut jobs = JOBS.lock().map_err(|_| "busy")?;
        if jobs.iter().any(|existing| existing.url == job.url && existing.folder == job.folder && existing.status != "error") { return Ok(Job { url: String::new(), ..job }); }
        jobs.push(job.clone());
        save(&jobs);
    }
    crate::log::info(&format!("[core:stremio] subtitles ({}) queued beside download {video_id}", lang.unwrap_or("?")));
    start(&id);
    Ok(Job { url: String::new(), ..job })
}

fn start(id: &str) {
    let stop = Arc::new(AtomicBool::new(false));
    if let Ok(mut running) = RUNNING.lock() {
        if running.contains_key(id) { return; }
        running.insert(id.to_string(), Running { stop: stop.clone() });
    }
    let id = id.to_string();
    tauri::async_runtime::spawn(async move {
        let result = run(&id, &stop).await;
        if let Ok(mut running) = RUNNING.lock() {
            // Only take out our own entry: a stop followed by a quick restart puts a new one under the same id.
            if running.get(&id).is_some_and(|entry| Arc::ptr_eq(&entry.stop, &stop)) { running.remove(&id); }
        }
        match result {
            Ok(()) => {}
            Err(_) if stop.load(Ordering::Relaxed) => {}
            Err(error) => with_job(&id, |job| { job.status = "error".into(); job.error = Some(error); job.speed = None; }),
        }
    });
}

async fn run(id: &str, stop: &AtomicBool) -> Result<(), String> {
    const FAILED: &str = "The download stopped. Try again from the stream list.";
    let Some(job) = JOBS.lock().ok().and_then(|jobs| jobs.iter().find(|job| job.id == id).cloned()) else { return Ok(()) };
    tokio::fs::create_dir_all(&job.folder).await.map_err(|error| error.to_string())?;
    let part = job.folder.join(part_name(&job));
    let have = if job.path.is_some() { tokio::fs::metadata(&part).await.map(|meta| meta.len()).unwrap_or(0) } else { 0 };
    let mut request = CLIENT.get(&job.url);
    if have > 0 { request = request.header(reqwest::header::RANGE, format!("bytes={have}-")); }
    let mut response = request.send().await.map_err(|_| FAILED)?;
    if !response.status().is_success() { return Err(FAILED.into()); }
    let resumed = have > 0 && response.status().as_u16() == 206;
    let name = job.path.as_ref().and_then(|path| path.file_name()).map(|name| name.to_string_lossy().into_owned())
        .or_else(|| job.file.clone())
        .unwrap_or_else(|| file_name(&response, &job.title));
    let target = job.folder.join(&name);
    let total = response.content_length().map(|length| if resumed { length + have } else { length });
    let mut received = if resumed { have } else { 0 };
    with_job(id, |entry| { entry.status = "downloading".into(); entry.total = total; entry.path = Some(target.clone()); entry.received = received; entry.error = None; });
    let mut file = if resumed {
        tokio::fs::OpenOptions::new().append(true).open(&part).await.map_err(|error| error.to_string())?
    } else {
        tokio::fs::File::create(&part).await.map_err(|error| error.to_string())?
    };
    let mut window = (std::time::Instant::now(), received);
    while let Some(chunk) = response.chunk().await.map_err(|_| FAILED)? {
        if stop.load(Ordering::Relaxed) { file.flush().await.ok(); return Err("stopped".into()); }
        file.write_all(&chunk).await.map_err(|error| error.to_string())?;
        received += chunk.len() as u64;
        if window.0.elapsed() >= Duration::from_secs(1) {
            let speed = (received - window.1) as f64 / window.0.elapsed().as_secs_f64();
            window = (std::time::Instant::now(), received);
            with_job(id, |entry| { entry.received = received; entry.speed = Some(speed as u64); });
        }
    }
    file.flush().await.map_err(|error| error.to_string())?;
    drop(file);
    if total.is_some_and(|total| received < total) { return Err(FAILED.into()); }
    tokio::fs::rename(&part, &target).await.map_err(|error| error.to_string())?;
    with_job(id, |entry| { entry.status = "complete".into(); entry.received = received; entry.total = Some(received); entry.speed = None; entry.path = Some(target.clone()); });
    Ok(())
}

/// The unfinished file's name in the job's folder. 3.4.0 (code check 16): a subtitle shares its video's folder, so it
/// gets its own name; with the shared `download.part` it wrote into the video's file, and the video ended as a `.srt`.
fn part_name(job: &Job) -> String {
    if job.subtitle { format!("{}.part", job.id) } else { "download.part".into() }
}

/// pause | resume | cancel | remove | delete (delete also removes the file).
pub fn act(id: &str, action: &str) -> Result<(), String> {
    let stop = |id: &str| if let Some(running) = RUNNING.lock().ok().and_then(|mut running| running.remove(id)) { running.stop.store(true, Ordering::Relaxed); };
    match action {
        "pause" => { stop(id); with_job(id, |job| if job.status != "complete" { job.status = "paused".into(); job.speed = None; }); }
        "resume" => { with_job(id, |job| { job.status = "queued".into(); job.error = None; }); start(id); }
        "cancel" | "remove" | "delete" => {
            stop(id);
            let removed = JOBS.lock().ok().and_then(|mut jobs| {
                let index = jobs.iter().position(|job| job.id == id)?;
                if action == "cancel" && jobs[index].status == "complete" { return None; }
                let job = jobs.remove(index);
                save(&jobs);
                Some(job)
            });
            if let Some(job) = removed {
                if action != "remove" || job.status != "complete" {
                    // Only Core's own folder for this download, never anything outside it.
                    if job.folder.file_name().is_some_and(|name| name.to_string_lossy().ends_with(&job.id)) {
                        // Core 3.5.0 (N0683, Vonn 27 Dec: "Add all four"): the half film (or a deleted film) goes to the
                        // Recycle Bin, never deleted for good. Where it can't go there, it stays where it is.
                        recycle_folder(&job.folder, action);
                    }
                }
            }
        }
        _ => return Err("Unknown action".into()),
    }
    Ok(())
}

/// How long a stopped download may keep its unfinished file open before Core gives up moving it (the loop stops at its
/// next piece of the file; a stalled link can take a while).
const RELEASE_WAIT: Duration = Duration::from_secs(12);

/// Core 3.5.0 (N0683): moves a download's own folder to the Recycle Bin, trying again while the stopped download still
/// holds its file. Never deletes: on a drive without a bin, a bin that's too small or turned off, or a file that stays
/// open, the folder is left where it is and the log says so. Runs off the main thread (direct_download_action is async).
fn recycle_folder(folder: &Path, action: &str) {
    if !folder.exists() { return; }
    let started = std::time::Instant::now();
    loop {
        match super::rom_files::to_recycle_bin(&[folder.to_path_buf()]) {
            Ok(()) => {
                crate::log::info(&format!("[core:downloads] {action}: the download's files went to the Recycle Bin after {} ms",
                    started.elapsed().as_millis()));
                return;
            }
            Err(error) if started.elapsed() < RELEASE_WAIT && !recycle_refused_for_good(&error) => std::thread::sleep(Duration::from_millis(400)),
            Err(error) => {
                crate::log::warn(&format!("[core:downloads] {action}: the download's files stay in its folder ({error})"));
                return;
            }
        }
    }
}

/// Core 3.5.0 (N0683): a cancelled torrent download (Aster's cinema_torrent.rs, one hook): its own folder ("Title - id",
/// already checked by the caller to sit right inside the download folder) goes to the Recycle Bin once its task stopped.
pub(crate) fn recycle_cancelled(output: &Path, id: &str) {
    if id.is_empty() || !output.file_name().is_some_and(|name| name.to_string_lossy().ends_with(id)) { return; }
    recycle_folder(output, "cancel");
}

/// The Recycle Bin answers that won't change by waiting (no bin on that drive, turned off, too small, not Windows).
fn recycle_refused_for_good(error: &str) -> bool {
    error.contains("no Recycle Bin") || error.contains("turned off") || error.contains("bigger than") || error.contains("Only on Windows")
}

/// A finished download's file and type, for Aster's media handler.
pub fn completed_media(id: &str) -> Option<(PathBuf, &'static str)> {
    if !id.starts_with(PREFIX) { return None; }
    let job = JOBS.lock().ok()?.iter().find(|job| job.id == id && job.status == "complete")?.clone();
    let path = job.path?;
    if path.parent() != Some(job.folder.as_path()) || !path.is_file() { return None; }
    let kind = mime(&path)?;
    Some((path, kind))
}

#[cfg(test)]
mod tests {
    #[test]
    fn answers_that_waiting_wont_change_stop_the_retries() {
        assert!(super::recycle_refused_for_good("That drive has no Recycle Bin, so Core leaves the files where they are"));
        assert!(super::recycle_refused_for_good("The Recycle Bin is turned off for that drive, so Core leaves the files where they are"));
        assert!(super::recycle_refused_for_good("It's bigger than the Recycle Bin holds, so Core leaves it where it is"));
        assert!(!super::recycle_refused_for_good("Windows couldn't move it to the Recycle Bin (code 32)"));
    }

    /// N0683: a cancelled download is never deleted for good. Where the Recycle Bin can't take it, the files stay.
    #[cfg(not(windows))]
    #[test]
    fn a_cancelled_download_stays_where_no_recycle_bin_takes_it() {
        let folder = std::env::temp_dir().join(format!("core-dl-test-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("download.part"), b"half a film").unwrap();
        super::recycle_folder(&folder, "cancel");
        assert!(folder.join("download.part").exists());
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn the_code_never_deletes_a_download_folder_for_good() {
        let source = include_str!("direct_download.rs").replace("\r\n", "\n");
        let act = &source[source.find("pub fn act(").unwrap()..source.find("const RELEASE_WAIT").unwrap()];
        assert!(!act.contains("remove_dir_all"), "cancel and delete use the Recycle Bin");
        assert!(act.contains("recycle_folder(&job.folder"));
    }

    #[test]
    fn labels_are_safe_file_names() {
        assert_eq!(super::safe_label("Movie: Part 2/3?"), "Movie  Part 2 3");
        assert_eq!(super::safe_label("..."), "Download");
    }

    #[test]
    fn a_subtitle_never_writes_into_its_videos_unfinished_file() {
        let video = super::Job { id: "core-dl-a".into(), ..Default::default() };
        let subtitle = super::Job { id: "core-dl-b".into(), subtitle: true, ..Default::default() };
        assert_eq!(super::part_name(&video), "download.part");
        assert_ne!(super::part_name(&subtitle), super::part_name(&video));
    }

    #[test]
    fn subtitles_are_named_after_their_video() {
        assert_eq!(super::subtitle_file_name("The Simpsons · Roasting", Some("en"), "/subs/abc.srt"), "The Simpsons · Roasting.en.srt");
        assert_eq!(super::subtitle_file_name("Film", Some("pt-BR"), "/get?id=1"), "Film.pt-BR.srt");
        assert_eq!(super::subtitle_file_name("Film", None, "/x/file.VTT"), "Film.vtt");
        assert_eq!(super::subtitle_file_name("Film", Some("../x"), "/a.exe"), "Film.x.srt");
    }
}
