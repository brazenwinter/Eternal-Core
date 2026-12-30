//! Core's own signed-in YouTube Music page as a go-between (Core 2.0.0, review "Music").
//!
//! A hidden window ("ytmusic-core") on music.youtube.com shares the YouTube Music profile Core already signs in
//! with. Core asks that page for what only the signed-in page knows: Up next for a radio, the Speed dial shelf, your
//! podcasts, your library, albums, artists, playlists and search. Core 2.4.0 (the owner's choice, "Yes, I have
//! Premium"): the page's own YouTube Music player is Core's player for every song, upload and episode
//! (ytm_player.rs and ytm_player.js, installed by this window's init script). The page makes every request with its
//! own client (ytm_page.js), so the sign-in stays in the page: Rust never reads, copies, logs or passes on a cookie
//! or token, and nothing is exported to yt-dlp or any other program. Only trimmed answers (titles, artwork, ids,
//! lengths) come back.
//!
//! Core 2.1.0 adds YouTube Music's home (chips and shelves) and, for the Player's extended view, a song's lyrics,
//! thumbs and Save; a page call that fails is logged once and returned as an error, never as an empty list.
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

/// When the page window was made (2.5.0: each press's log line says how long it has been up).
static MADE: Mutex<Option<Instant>> = Mutex::new(None);

/// How long the page has been up, when it is.
pub(crate) fn age() -> Option<Duration> { MADE.lock().ok().and_then(|made| *made).map(|made| made.elapsed()) }

/// Runs `expression` in the page and returns its JSON value (3 s at most). Blocking: never on the main thread
/// (ytm_player.rs reads the page through it from a blocking thread).
pub(crate) fn evaluate(window: &WebviewWindow, expression: &str) -> Option<Value> {
    let (tx, rx) = std::sync::mpsc::channel();
    window.eval_with_callback(expression, move |json| { let _ = tx.send(serde_json::from_str::<Value>(&json).ok()); }).ok()?;
    rx.recv_timeout(Duration::from_secs(3)).ok().flatten()
}

fn on_service(window: &WebviewWindow) -> bool {
    window.url().ok().is_some_and(|url| url.host_str() == Some("music.youtube.com"))
}

/// The page, made when first needed and kept while Core runs. Waits up to 25 s for YouTube Music to start in it.
fn page(app: &AppHandle) -> Option<WebviewWindow> {
    crate::eternal::window_lookup::main_window(app)?;
    let one = BUILDING.lock().ok()?;
    // 3.3.0 (M1): how long a page made now takes to answer (the first open of Music waited on it on his PC).
    let began = Instant::now();
    let mut built = false;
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
            // 2.3.0: never shown, focused or listed, and off-screen should anything ever show it (as hltb_page.rs).
            let window = builder.title("YouTube Music · Core").data_directory(profile).inner_size(1280.0, 800.0)
                .visible(false).focused(false).skip_taskbar(true).decorations(false).shadow(false).position(-32000.0, -32000.0).devtools(false)
                .on_navigation(crate::youtube_music::allowed_page)
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                // 2.4.0: YouTube Music's own player is Core's player; its driver comes back with every load of the page.
                .initialization_script(crate::eternal::ytm_player::PLAYER)
                // 2.5.0: each load is counted, so a load that brings no message from the page is logged.
                .on_page_load(|window, payload| crate::eternal::ytm_player::page_load(window.app_handle(),
                    payload.event() == tauri::webview::PageLoadEvent::Finished))
                .build().map_err(|error| crate::log::warn(&format!("[core:music] YouTube Music page: {error}"))).ok()?;
            if let Ok(mut made) = MADE.lock() { *made = Some(Instant::now()); }
            built = true;
            crate::eternal::ytm_player::hook(app, &window);
            #[cfg(windows)]
            if let Ok(hwnd) = window.hwnd() {
                use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW};
                unsafe {
                    let style = GetWindowLongPtrW(hwnd.0, GWL_EXSTYLE);
                    SetWindowLongPtrW(hwnd.0, GWL_EXSTYLE, (style & !(WS_EX_APPWINDOW as isize)) | (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) as isize);
                }
            }
            window
        }
    };
    // Core 3.4.0: only making the window is one at a time; waiting for it to answer isn't, so a song press
    // doesn't queue behind another request's whole wait.
    drop(one);
    let until = Instant::now() + Duration::from_secs(25);
    while Instant::now() < until {
        if on_service(&window) {
            if evaluate(&window, BRIDGE).as_ref().and_then(Value::as_bool) == Some(true)
                && evaluate(&window, "window.__coreYtm?.call('ready')?.ready === true").as_ref().and_then(Value::as_bool) == Some(true) {
                if built { crate::log::info(&format!("[core:music] YouTube Music page: up in {} ms (made now)", began.elapsed().as_millis())); }
                return Some(window);
            }
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    crate::log::warn("[core:music] YouTube Music page didn't start in 25 s; loading it again");
    // Core 3.4.0: a page that failed to load or crashed is loaded again, so the next call can find it working.
    if let Ok(home) = HOME.parse() { let _ = window.navigate(home); }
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

// ---- Awake while it plays (2.3.0, 2.2.0 tour "uploads don't play"; 2.4.0: while it holds any song) ----

/// Chromium slows a page it thinks nobody sees: timers once a second, then once a minute after five minutes. YouTube
/// Music's player runs on timers, so a hidden page could stall. While the page holds a song (ytm_player.rs), it is
/// told it is on show (WebView2's own visibility switch, the way the hidden Spotify and HowLongToBeat pages already
/// work); its window stays hidden and off-screen, so nothing ever appears. With no song, it goes back to resting.
pub(crate) fn awake(app: &AppHandle, on: bool) {
    #[cfg(windows)]
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.with_webview(move |view| unsafe { let _ = view.controller().SetIsVisible(on); });
    }
    #[cfg(not(windows))]
    let _ = (app, on);
}

/// Aster's catalog window shares the account and can mount YouTube's own (muted) player; YouTube Music allows one
/// stream per account, so it is stopped before the page plays an upload. Nothing is read from it.
pub(crate) fn quiet_catalog(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("ytmusic-catalog") {
        let _ = window.eval("document.querySelectorAll('video').forEach((v) => { try { v.pause(); } catch {} })");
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

/// Core 2.1.0 (2.0.0 tour, "Speed dial shows nothing"): a page call whose failure is written to the log once per
/// kind of failure (the page's own short message, never anything from the account), then handed to the Music tab,
/// which says it couldn't reach YouTube Music instead of showing empty shelves.
async fn logged(app: &AppHandle, name: &'static str, args: Value, limit: Duration) -> Result<Value, String> {
    static SAID: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let result = call(app, name, args, limit).await;
    if let Err(error) = &result {
        let line = format!("{name}: {error}");
        if SAID.lock().is_ok_and(|mut said| if said.contains(&line) { false } else { said.push(line.clone()); said.len() < 64 }) {
            crate::log::warn(&format!("[core] YouTube Music page: {line}"));
        }
    }
    result
}

/// Songs in an answer that YouTube Music marks as your uploads: they play in the page, never through yt-dlp.
fn note_uploads(answer: &Value) {
    let mut ids = Vec::new();
    let mut look = |items: &Value| for item in items.as_array().into_iter().flatten() {
        if item["upload"].as_bool() == Some(true) { if let Some(id) = item["id"].as_str() { ids.push(id.to_owned()); } }
    };
    look(&answer["items"]);
    look(&answer["tracks"]);
    for shelf in answer["shelves"].as_array().into_iter().flatten() { look(&shelf["items"]); }
    if !ids.is_empty() { crate::eternal::ytm_prefetch::remember_uploads(ids); }
}

/// YouTube Music's own Speed dial shelf (or, without one, your listening history), as the page sees it.
#[tauri::command]
pub(crate) async fn ytm_speed_dial(app: AppHandle) -> Result<Value, String> {
    let answer = logged(&app, "speedDial", json!({}), Duration::from_secs(25)).await?;
    note_uploads(&answer);
    Ok(answer)
}

/// Core 3.4.0 (the dated log): YouTube Music's listening history by day ("Today", "Yesterday", …), as the page shows it.
/// Titles and video ids only; read through Core's own signed-in page, never logged.
#[tauri::command]
pub(crate) async fn ytm_history_days(app: AppHandle) -> Result<Value, String> {
    logged(&app, "historyDays", json!({}), Duration::from_secs(25)).await
}

/// Core 2.1.0: YouTube Music's home as it lays it out: its mood chips and its shelves (`params`: a chip's).
#[tauri::command]
pub(crate) async fn ytm_home(app: AppHandle, params: Option<String>) -> Result<Value, String> {
    let params = params.filter(|value| good_params(value));
    let answer = logged(&app, "home", json!({ "params": params }), Duration::from_secs(30)).await?;
    note_uploads(&answer);
    Ok(answer)
}

/// Core 2.3.0 (2.2.0 tour, "Explore buttons search instead of opening"): New releases, Charts, Moods and genres or
/// one mood's page (`params`, from Moods and genres), as YouTube Music lays it out.
#[tauri::command]
pub(crate) async fn ytm_explore(app: AppHandle, browse_id: String, params: Option<String>) -> Result<Value, String> {
    if !explore_page(&browse_id) { return Err("youtube-music-content".into()); }
    let params = params.filter(|value| good_params(value));
    if browse_id == "FEmusic_moods_and_genres_category" && params.is_none() { return Err("youtube-music-content".into()); }
    let answer = logged(&app, "explore", json!({ "browseId": browse_id, "params": params }), Duration::from_secs(30)).await?;
    note_uploads(&answer);
    Ok(answer)
}

fn explore_page(id: &str) -> bool {
    matches!(id, "FEmusic_new_releases" | "FEmusic_charts" | "FEmusic_moods_and_genres" | "FEmusic_moods_and_genres_category")
}

fn good_params(value: &str) -> bool {
    !value.is_empty() && value.len() <= 400
        && value.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'%' | b'=' | b'+' | b'/'))
}

/// Your YouTube Music podcasts: shows in your library, Episodes for later, New episodes.
#[tauri::command]
pub(crate) async fn ytm_podcasts(app: AppHandle) -> Result<Value, String> {
    logged(&app, "podcasts", json!({}), Duration::from_secs(25)).await
}

fn good_video(id: &str) -> bool { id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') }

/// Core 2.1.0, the Player's extended view: whether you liked the song playing, whether it's in your library, and
/// the id of its lyrics.
#[tauri::command]
pub(crate) async fn ytm_song_info(app: AppHandle, id: String) -> Result<Value, String> {
    if !good_video(&id) { return Err("youtube-music-content".into()); }
    logged(&app, "info", json!({ "id": id }), Duration::from_secs(15)).await
}

/// A song's lyrics, as YouTube Music shows them (with its line saying where they come from).
#[tauri::command]
pub(crate) async fn ytm_lyrics(app: AppHandle, browse_id: String) -> Result<Value, String> {
    if !browse_id.starts_with("MPLY") || browse_id.len() > 160 || !browse_id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
        return Err("youtube-music-content".into());
    }
    logged(&app, "lyrics", json!({ "browseId": browse_id }), Duration::from_secs(15)).await
}

/// Thumbs up ("like"), down ("dislike") or neither ("none") for a song, as YouTube Music's own thumbs.
#[tauri::command]
pub(crate) async fn ytm_rate(app: AppHandle, id: String, rating: String) -> Result<Value, String> {
    if !good_video(&id) || !matches!(rating.as_str(), "like" | "dislike" | "none") { return Err("youtube-music-content".into()); }
    logged(&app, "rate", json!({ "id": id, "rating": rating }), Duration::from_secs(15)).await
}

/// Adds a song to your YouTube Music library (`saved` true) or takes it out. Asks `ytm_song_info` first.
#[tauri::command]
pub(crate) async fn ytm_save(app: AppHandle, id: String, saved: bool) -> Result<Value, String> {
    if !good_video(&id) { return Err("youtube-music-content".into()); }
    logged(&app, "save", json!({ "id": id, "saved": saved }), Duration::from_secs(15)).await
}

/// Core 3.1.0 (U2): your playlists the song can be added to (titles, ids, whether it's in each already).
#[tauri::command]
pub(crate) async fn ytm_playlists(app: AppHandle, id: String) -> Result<Value, String> {
    if !good_video(&id) { return Err("youtube-music-content".into()); }
    let answer = logged(&app, "playlists", json!({ "id": id }), Duration::from_secs(15)).await?;
    crate::log::info(&format!("[core:music] options: Add to playlist lists {} playlists", answer["lists"].as_array().map(Vec::len).unwrap_or(0)));
    Ok(answer)
}

/// Core 3.1.0 (U2): adds the song to one of your playlists (an add only; Core never takes songs out).
#[tauri::command]
pub(crate) async fn ytm_add_to_playlist(app: AppHandle, id: String, playlist_id: String) -> Result<Value, String> {
    let good = |value: &str| (2..=150).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if !good_video(&id) || !good(&playlist_id) { return Err("youtube-music-content".into()); }
    let answer = logged(&app, "addToPlaylist", json!({ "id": id, "playlistId": playlist_id }), Duration::from_secs(15)).await?;
    crate::log::info(&format!("[core:music] options: added {id} to a playlist ({})", if answer.as_bool() == Some(true) { "YouTube Music said yes" } else { "no clear answer" }));
    Ok(answer)
}

/// Core 4.0.0 (his 3.5.0 tour 14): saves Up next as a new private playlist in his YouTube Music, named `title` (the
/// day's date), only on his press. `uploads` are the ids among `video_ids` that are his uploads: if YouTube Music won't
/// take the list with them, it is made without them and the answer counts them (`leftOut`). Logs counts only, never the
/// songs.
#[tauri::command]
pub(crate) async fn ytm_save_playlist(app: AppHandle, title: String, video_ids: Vec<String>, uploads: Vec<String>) -> Result<Value, String> {
    let (title, video_ids, uploads) = playlist_args(&title, video_ids, uploads).ok_or_else(|| "youtube-music-content".to_string())?;
    let answer = logged(&app, "savePlaylist", json!({ "title": title, "videoIds": video_ids, "uploads": uploads }), Duration::from_secs(30)).await?;
    let count = answer["count"].as_u64().unwrap_or(0);
    let left = answer["leftOut"].as_u64().unwrap_or(0);
    crate::log::info(&format!("[core:music] Up next: {}", if answer["saved"].as_bool() == Some(true) {
        format!("saved as a playlist in YouTube Music, {count} songs{}", if left > 0 { format!(" ({left} uploads left out: YouTube Music wouldn't take them)") } else { String::new() })
    } else { format!("not saved as a playlist ({})", answer["why"].as_str().unwrap_or("no answer")) }));
    Ok(answer)
}

/// The checked arguments for `ytm_save_playlist`: a short plain name and at most 500 song ids (uploads only among them).
fn playlist_args(title: &str, video_ids: Vec<String>, uploads: Vec<String>) -> Option<(String, Vec<String>, Vec<String>)> {
    let title: String = title.trim().chars().filter(|c| !c.is_control()).take(150).collect();
    let ids: Vec<String> = video_ids.into_iter().filter(|id| good_video(id)).take(500).collect();
    if title.is_empty() || ids.is_empty() { return None; }
    let uploads = uploads.into_iter().filter(|id| ids.contains(id)).collect();
    Some((title, ids, uploads))
}

/// Core 3.1.0 (U2): the song's credits, as YouTube Music lists them.
#[tauri::command]
pub(crate) async fn ytm_credits(app: AppHandle, id: String) -> Result<Value, String> {
    if !good_video(&id) { return Err("youtube-music-content".into()); }
    logged(&app, "credits", json!({ "id": id }), Duration::from_secs(15)).await
}

/// One YouTube Music podcast show and its episodes.
#[tauri::command]
pub(crate) async fn ytm_podcast_show(app: AppHandle, id: String) -> Result<Value, String> {
    if !id.starts_with("MPSP") || id.len() > 160 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
        return Err("youtube-music-content".into());
    }
    logged(&app, "show", json!({ "id": id }), Duration::from_secs(20)).await
}

/// Core 2.5.0 (2.4.0 tour, "watch should just open it in PIP"): a video podcast episode's picture and sound for picture
/// in picture's own player, looked up with no account (as the backup player does). The address is never logged.
#[tauri::command]
pub(crate) async fn ytm_watch_stream(app: AppHandle, id: String) -> Result<Value, String> {
    if !good_video(&id) { return Err("youtube-music-content".into()); }
    match crate::youtube_audio::resolve_youtube_video(&app, &id).await {
        Ok(video) => {
            crate::log::info(&format!("[core] pip: a video for episode {id} found with no account"));
            Ok(json!({ "url": video.url, "duration": video.duration, "title": video.title }))
        }
        Err(error) => {
            crate::log::warn(&format!("[core] pip: no video for episode {id} ({})", error.chars().take(120).collect::<String>()));
            Err(error)
        }
    }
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

/// Core 2.4.0: an album's, artist's or playlist's page (header, every track, an artist's shelves): MPRE…, UC…,
/// VL…/PL…/OLAK5uy…, and your uploads' own album and artist pages.
#[tauri::command]
pub(crate) async fn ytm_collection(app: AppHandle, browse_id: String) -> Result<Value, String> {
    if !good_browse(&browse_id) { return Err("youtube-music-content".into()); }
    let answer = logged(&app, "collection", json!({ "browseId": browse_id }), Duration::from_secs(45)).await?;
    note_uploads(&answer);
    Ok(answer)
}

/// Core 2.4.0: Music › Search through the signed-in page (top result, songs, albums, artists, playlists, podcasts).
#[tauri::command]
pub(crate) async fn ytm_search(app: AppHandle, query: String) -> Result<Value, String> {
    let query: String = query.trim().chars().filter(|c| !c.is_control()).take(160).collect();
    if query.is_empty() { return Ok(json!({ "top": null, "items": [] })); }
    let answer = logged(&app, "search", json!({ "query": query }), Duration::from_secs(25)).await?;
    note_uploads(&answer);
    Ok(answer)
}

fn good_browse(id: &str) -> bool {
    (2..=200).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        && ["MPRE", "UC", "VL", "PL", "OLAK5uy", "RDCLAK", "FEmusic_library_privately_owned_release_detail", "FEmusic_library_privately_owned_artist_detail"]
            .iter().any(|start| id.starts_with(start))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explore_opens_only_youtube_musics_own_pages() {
        assert!(explore_page("FEmusic_new_releases") && explore_page("FEmusic_charts") && explore_page("FEmusic_moods_and_genres"));
        assert!(explore_page("FEmusic_moods_and_genres_category"));
        assert!(!explore_page("FEmusic_history") && !explore_page("FEmusic_library_privately_owned_tracks") && !explore_page(""));
    }
    #[test]
    fn collection_pages_are_albums_artists_and_playlists_only() {
        for id in ["MPREb_abc", "UCabc123", "VLPLabc", "PLabc", "OLAK5uy_abc", "FEmusic_library_privately_owned_release_detailVLabc"] { assert!(good_browse(id), "{id}"); }
        for id in ["FEmusic_history", "FEmusic_liked_videos", "", "MPRE x", "UC\"); alert(1)"] { assert!(!good_browse(id), "{id}"); }
    }
    #[test]
    fn params_are_youtube_musics_own_tokens_only() {
        assert!(good_params("ggMPOg1uX1JOQWZFeDByc2Jm"));
        assert!(good_params("ggMPOg1uX1%3D%3D"));
        assert!(!good_params(""));
        assert!(!good_params("a b"));
        assert!(!good_params("\"); alert(1); //"));
        assert!(!good_params(&"a".repeat(401)));
    }
    #[test]
    fn saving_up_next_takes_a_plain_name_and_song_ids_only() {
        let (title, ids, uploads) = playlist_args("  Saturday, January 9\n", vec!["dQw4w9WgXcQ".into(), "bad id".into(), "abcdefghijk".into()], vec!["abcdefghijk".into(), "zzzzzzzzzzz".into()]).unwrap();
        assert_eq!(title, "Saturday, January 9");
        assert_eq!(ids, vec!["dQw4w9WgXcQ".to_string(), "abcdefghijk".to_string()]);
        assert_eq!(uploads, vec!["abcdefghijk".to_string()]);
        assert!(playlist_args("", vec!["dQw4w9WgXcQ".into()], vec![]).is_none());
        assert!(playlist_args("Saturday", vec!["nope".into()], vec![]).is_none());
        assert_eq!(playlist_args("Saturday", vec!["dQw4w9WgXcQ".into(); 600], vec![]).unwrap().1.len(), 500);
    }
}
