//! Core's own signed-in YouTube Music page as a go-between (Core 2.0.0, review "Music").
//!
//! A hidden window ("ytmusic-core") on music.youtube.com shares the YouTube Music profile Core already signs in
//! with. Core asks that page for what only the signed-in page knows: the player answer for a song (the fast path
//! of the playback engine), Up next for radio continuation, the Speed dial shelf, your podcasts, and it lets the
//! page play your uploads itself. The page makes every request with its own client (ytm_page.js), so the sign-in
//! stays in the page: Rust never reads, copies, logs or passes on a cookie or token, and nothing is exported to
//! yt-dlp or any other program. Only trimmed answers (titles, artwork, ids, lengths) come back.
//!
//! Calls are asynchronous in the page: `start` leaves a job in `window.__coreYtm.jobs`, and Rust polls `take`.

use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub(crate) const LABEL: &str = "ytmusic-core";
const HOME: &str = "https://music.youtube.com/";
const BRIDGE: &str = include_str!("ytm_page.js");
static JOBS: AtomicU64 = AtomicU64::new(1);
/// One window build at a time.
static BUILDING: Mutex<()> = Mutex::new(());

/// Runs `expression` in the page and returns its JSON value (3 s at most).
fn evaluate(window: &WebviewWindow, expression: &str) -> Option<Value> {
    let (tx, rx) = std::sync::mpsc::channel();
    window.eval_with_callback(expression, move |json| { let _ = tx.send(serde_json::from_str::<Value>(&json).ok()); }).ok()?;
    rx.recv_timeout(Duration::from_secs(3)).ok().flatten()
}

fn on_service(window: &WebviewWindow) -> bool {
    window.url().ok().is_some_and(|url| url.host_str() == Some("music.youtube.com"))
}

/// The page, made when first needed and kept while Core runs. Waits up to 25 s for YouTube Music to start in it.
fn page(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")?;
    let _one = BUILDING.lock().ok()?;
    let window = match app.get_webview_window(LABEL) {
        Some(window) => {
            if !on_service(&window) { window.navigate(HOME.parse().ok()?).ok()?; }
            window
        }
        None => {
            let profile = crate::paths::get().webview("youtube-music-webview");
            std::fs::create_dir_all(&profile).ok()?;
            let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(HOME.parse().ok()?));
            // Same process options as the other YouTube Music windows, or WebView2 refuses a second environment.
            let builder = match crate::login_window::browser_args(app) { Some(args) => builder.additional_browser_args(args), None => builder };
            builder.title("YouTube Music · Core").data_directory(profile).inner_size(1280.0, 800.0)
                .visible(false).focused(false).skip_taskbar(true).devtools(false)
                .on_navigation(crate::youtube_music::allowed_page)
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .build().map_err(|error| crate::log::warn(&format!("[core] YouTube Music page: {error}"))).ok()?
        }
    };
    let until = Instant::now() + Duration::from_secs(25);
    while Instant::now() < until {
        if on_service(&window) {
            if evaluate(&window, BRIDGE).as_ref().and_then(Value::as_bool) == Some(true)
                && evaluate(&window, "window.__coreYtm?.call('ready')?.ready === true").as_ref().and_then(Value::as_bool) == Some(true) {
                return Some(window);
            }
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    crate::log::warn("[core] YouTube Music page didn't start in 25 s");
    None
}

/// Calls `name` in the page with `args` and waits up to `limit` for its answer. Blocking: call from a blocking
/// thread (see [`call`]).
pub(crate) fn call_blocking(app: &AppHandle, name: &str, args: Value, limit: Duration) -> Result<Value, String> {
    let window = page(app).ok_or("youtube-music-page")?;
    let job = JOBS.fetch_add(1, Ordering::Relaxed);
    let start = format!("(() => {{ {BRIDGE}; return window.__coreYtm.start({job}, {}, {}); }})()",
        serde_json::to_string(name).map_err(|_| "youtube-music-page")?, args);
    if evaluate(&window, &start).as_ref().and_then(Value::as_bool) != Some(true) { return Err("youtube-music-page".into()); }
    let take = format!("window.__coreYtm?.take({job}) ?? null");
    let until = Instant::now() + limit;
    while Instant::now() < until {
        std::thread::sleep(Duration::from_millis(120));
        if let Some(answer) = evaluate(&window, &take).filter(|value| !value.is_null()) {
            if let Some(error) = answer.get("error").and_then(Value::as_str) { return Err(error.chars().take(200).collect()); }
            return Ok(answer.get("value").cloned().unwrap_or(Value::Null));
        }
    }
    Err("youtube-music-page-timeout".into())
}

pub(crate) async fn call(app: &AppHandle, name: &'static str, args: Value, limit: Duration) -> Result<Value, String> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || call_blocking(&app, name, args, limit)).await.map_err(|_| "youtube-music-page".to_string())?
}

/// A quick synchronous call (page state, controls): no job, 3 s at most. Only when the page is already up.
pub(crate) fn quick(app: &AppHandle, name: &str, args: Value) -> Option<Value> {
    let window = app.get_webview_window(LABEL)?;
    evaluate(&window, &format!("(() => {{ {BRIDGE}; return window.__coreYtm.call({}, {}); }})()", serde_json::to_string(name).ok()?, args))
}

/// Fire and forget (page controls from inside the player's lock).
pub(crate) fn send(app: &AppHandle, name: &str, args: Value) {
    if let (Some(window), Ok(name)) = (app.get_webview_window(LABEL), serde_json::to_string(name)) {
        let _ = window.eval(format!("(() => {{ {BRIDGE}; window.__coreYtm.call({name}, {args}); }})()"));
    }
}

// ---- Up next ----

#[derive(Clone, Debug)]
pub(crate) struct NextTrack { pub id: String, pub title: String, pub artist: Option<String>, pub art: Option<String>, pub episode: bool }

/// YouTube Music's Up next after `video_id`: the watch list `playlist_id` (a radio, RDAMVM + id when none), and
/// the list YouTube Music answered, to continue from next time.
pub(crate) async fn up_next(app: &AppHandle, video_id: &str, playlist_id: &str) -> Result<(Vec<NextTrack>, String), String> {
    let answer = call(app, "next", json!({ "videoId": video_id, "playlistId": playlist_id }), Duration::from_secs(15)).await?;
    let tracks = answer["tracks"].as_array().map(|rows| rows.iter().filter_map(|row| Some(NextTrack {
        id: row["id"].as_str().filter(|id| id.len() == 11)?.to_owned(),
        title: row["title"].as_str()?.to_owned(),
        artist: row["artist"].as_str().map(str::to_owned),
        art: row["art"].as_str().filter(|url| url.starts_with("https://")).map(str::to_owned),
        episode: row["episode"].as_bool().unwrap_or(false),
    })).collect()).unwrap_or_default();
    Ok((tracks, answer["playlistId"].as_str().unwrap_or_default().to_owned()))
}

// ---- Commands for the Music tab ----

/// YouTube Music's own Speed dial shelf (or, without one, your listening history), as the page sees it.
#[tauri::command]
pub(crate) async fn ytm_speed_dial(app: AppHandle) -> Result<Value, String> {
    call(&app, "speedDial", json!({}), Duration::from_secs(25)).await
}

/// Your YouTube Music podcasts: shows in your library, Episodes for later, New episodes.
#[tauri::command]
pub(crate) async fn ytm_podcasts(app: AppHandle) -> Result<Value, String> {
    call(&app, "podcasts", json!({}), Duration::from_secs(25)).await
}

/// One YouTube Music podcast show and its episodes.
#[tauri::command]
pub(crate) async fn ytm_podcast_show(app: AppHandle, id: String) -> Result<Value, String> {
    if !id.starts_with("MPSP") || id.len() > 160 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
        return Err("youtube-music-content".into());
    }
    call(&app, "show", json!({ "id": id }), Duration::from_secs(20)).await
}

/// A station's songs (a Speed dial mix or radio), to start playing from its first.
#[tauri::command]
pub(crate) async fn ytm_station(app: AppHandle, video_id: Option<String>, playlist_id: String) -> Result<Value, String> {
    let good = |value: &str| !value.is_empty() && value.len() <= 150 && value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if !good(&playlist_id) || video_id.as_deref().is_some_and(|id| id.len() != 11 || !good(id)) { return Err("youtube-music-content".into()); }
    let (tracks, list) = up_next(&app, video_id.as_deref().unwrap_or_default(), &playlist_id).await?;
    Ok(json!({ "playlistId": list, "tracks": tracks.into_iter().filter(|track| !track.episode).map(|track| json!({
        "id": track.id, "title": track.title, "subtitle": track.artist, "art": track.art, "kind": "track", "path": format!("/watch?v={}", track.id),
    })).collect::<Vec<_>>() }))
}
