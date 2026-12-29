use std::{path::{Path, PathBuf}, sync::{Arc, Mutex}, time::{Duration, Instant}};
use serde::Serialize;

#[path = "youtube_music_order.rs"]
mod youtube_music_order;
// Core 2.0.0: Awesome Mix's engine in place of Aster's youtube_music_native.rs (eternal/ytm_native.rs).
#[cfg(windows)]
use crate::eternal::ytm_native as native;

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Phase {
    #[default]
    Idle,
    Waiting,
    Verifying,
    Connected,
    Closed,
    Consent,
    TimedOut,
    Failed,
}

#[derive(Clone, Copy, Default, Serialize)]
pub struct YouTubeMusicStatus { phase: Phase }

#[derive(Clone, serde::Deserialize, Serialize)]
pub struct YouTubeMusicItem {
    id: String,
    section: Option<String>,
    description: Option<String>,
    background: Option<String>,
    portrait: Option<String>,
    title: String,
    subtitle: Option<String>,
    art: Option<String>,
    kind: String,
    path: String,
    /// Core 2.4.0: the song's length and whether it's one of your uploads, when the list knows (the queue shows
    /// them before the song opens).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    seconds: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    upload: Option<bool>,
    /// What the catalogue knows besides the row's text: shelf, artist, album, length.
    #[serde(default)]
    more: Option<serde_json::Value>,
}

#[cfg(windows)]
impl YouTubeMusicItem {
    /// Core 3.3.0: the length Aster's catalogue now knows is the queue's own (`seconds`); the rest of `more` stays
    /// behind, so a long queue is handed to the player light.
    fn length_from_more(&mut self) {
        let more = self.more.take();
        if self.seconds.is_none() { self.seconds = more.as_ref().and_then(|more| more["duration"].as_f64()); }
    }
}

#[derive(Clone)]
pub struct YouTubeMusic(Arc<Mutex<MusicSession>>, #[cfg(windows)] Arc<Mutex<Player>>, #[cfg(windows)] tauri::AppHandle);

#[cfg(windows)]
impl YouTubeMusic {
    pub(crate) fn set_preview_gain(&self, gain: f32) -> Result<(), &'static str> {
        let mut player = self.1.lock().map_err(|_| "youtube-music-content")?;
        player.preview_gain = f64::from(gain);
        if let Some(audio) = &player.audio { audio.volume(player.volume * player.preview_gain); }
        Ok(())
    }
}

struct MusicSession {
    app: tauri::AppHandle,
    profile: PathBuf,
    phase: Phase,
    #[cfg(windows)]
    browser: Option<Browser>,
    deadline: Option<Instant>,
    #[cfg(windows)]
    next_account_probe: Option<Instant>,
    catalogue_tracks: Vec<YouTubeMusicItem>,
    #[cfg(windows)]
    details: std::collections::VecDeque<(String, Instant, Vec<YouTubeMusicItem>)>,
}

impl YouTubeMusic {
    pub fn new(app: tauri::AppHandle, data_root: &Path) -> Self {
        let profile = crate::paths::get().webview("youtube-music-webview");
        #[cfg(windows)]
        let player = Player::new(data_root, app.clone());
        Self(Arc::new(Mutex::new(MusicSession {
            app: app.clone(),
            phase: if profile.join("aster-linked").is_file() { Phase::Connected } else { Phase::Idle },
            profile,
            #[cfg(windows)]
            browser: None,
            deadline: None,
            #[cfg(windows)]
            next_account_probe: None,
            catalogue_tracks: Vec::new(),
            #[cfg(windows)]
            details: Default::default(),
        })), #[cfg(windows)] player, #[cfg(windows)] app)
    }
}

const ORIGIN: &str = "https://music.youtube.com";
const SIGN_IN: &str = "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F";
const WAIT_LIMIT: Duration = Duration::from_secs(300);
const SIGN_IN_STATE: &str = include_str!("youtube_music_sign_in.js");
const READ_CATALOG: &str = include_str!("youtube_music_catalog.js");
const ARTWORK: &str = include_str!("youtube_music_artwork.js");
const ASK_CATALOG: &str = include_str!("youtube_music_innertube.js");
const ASK_PLAYER: &str = include_str!("youtube_music_player.js");
/// Lists given before their end (a playlist of thousands of tracks): the page goes on reading the rest,
/// and the next read of the same list gets it whole.
static PARTIAL: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Whether the last read of this list stopped before its end.
#[tauri::command]
pub fn youtube_music_partial(path: String) -> bool {
    content_url(&path).is_some_and(|url| PARTIAL.lock().unwrap().iter().any(|kept| kept == url.as_str()))
}

fn catalog_expression(saved_artists: bool) -> String {
    format!("(() => {{ const chooseArtwork = {ARTWORK}; const collectSavedArtists = {saved_artists}; return {READ_CATALOG}; }})()")
}

/// Accept only first-party catalogue and playback paths. Renderer callers cannot use the
/// browser as a general navigation or script-evaluation service.
fn content_url(path: &str) -> Option<reqwest::Url> {
    if !path.starts_with('/') || path.starts_with("//") || path.contains(['\\', '\r', '\n', '#']) {
        return None;
    }
    let url = reqwest::Url::parse(&format!("{ORIGIN}{path}")).ok()?;
    let good_id = |value: &str| {
        !value.is_empty() && value.len() <= 150 && value.bytes().all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
    };
    let valid = match url.path() {
        "/" | "/explore" | "/library" | "/library/playlists" | "/library/songs" | "/library/albums" | "/library/artists" | "/search" => true,
        // Core 1.4.0: your YouTube Music uploads, merged into the Music tab's Library.
        "/library/uploaded_songs" | "/library/uploaded_albums" | "/library/uploaded_artists" => true,
        // Core 2.0.0: your YouTube Music podcasts (shows and episodes are /browse/ pages: MPSP…, MPED…).
        "/library/podcasts" | "/library/episodes" | "/podcasts" => true,
        "/watch" => url.query_pairs().any(|(k, v)| k == "v" && v.len() == 11 && good_id(&v)),
        "/playlist" => url.query_pairs().any(|(k, v)| k == "list" && good_id(&v)),
        path => path.strip_prefix("/browse/").or_else(|| path.strip_prefix("/channel/")).is_some_and(good_id),
    };
    (valid && url.origin().ascii_serialization() == ORIGIN).then_some(url)
}

#[cfg(windows)]
use serde_json::Value;
#[cfg(windows)]
use tauri::{Manager, WebviewWindow, WebviewWindowBuilder, WebviewUrl};
#[cfg(windows)]
const ACCOUNT_WINDOW: &str = "ytmusic-account";
#[cfg(windows)]
const VERIFY_WINDOW: &str = "ytmusic-verify";
#[cfg(windows)]
const CONSENT_WINDOW: &str = "ytmusic-consent";
#[cfg(windows)]
pub(crate) const CATALOG_WINDOW: &str = "ytmusic-catalog";


#[cfg(windows)]
pub(crate) fn allowed_page(url: &tauri::Url) -> bool {
    url.scheme() == "https" && url.username().is_empty() && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && (matches!(url.host_str(), Some("music.youtube.com" | "www.youtube.com" | "youtube.com" |
            "accounts.google.com" | "consent.youtube.com" | "consent.google.com" | "accounts.youtube.com"))
            || (url.path() == "/accounts/SetSID" && matches!(url.host_str(), Some(
                "www.google.com" | "www.google.it" | "www.google.co.uk" | "www.google.com.pk" |
                "www.google.de" | "www.google.fr" | "www.google.es" | "www.google.at" |
                "www.google.ch" | "www.google.be" | "www.google.nl" | "www.google.ie"))))
}

#[cfg(windows)]
struct Browser {
    app: tauri::AppHandle,
    profile: PathBuf,
}

#[cfg(windows)]
impl Browser {
    fn window(&self, label: &str, url: &tauri::Url) -> Option<WebviewWindow> {
        self.app.get_window("main")?;
        if let Some(window) = self.app.get_webview_window(label) {
            if label != CATALOG_WINDOW || window.url().ok().as_ref() != Some(url) {
                window.navigate(url.clone()).ok()?;
            }
            return Some(window);
        }
        let account = matches!(label, ACCOUNT_WINDOW | CONSENT_WINDOW);
        let builder = WebviewWindowBuilder::new(&self.app, label, WebviewUrl::External(url.clone()));
        // The sign-in is Aster's own sign-in page, as Spotify's: full screen, no frame, over Aster's
        // window, with the pad, Aster's keyboard and Back to leave. Never a window of the PC.
        let builder = if account { crate::login_window::configure(&self.app, builder) } else { builder.inner_size(1280.0, 800.0) };
        // WebView2 rejects a second environment with different process options when a
        // Windows policy or runtime override places the profiles in the same data folder.
        let builder = if let Some(args) = crate::login_window::browser_args(&self.app) {
            builder.additional_browser_args(args)
        } else { builder };
        let window = builder
            .title(if label == ACCOUNT_WINDOW { "Google · YouTube Music" } else if account { "Google · Aster" } else { "YouTube Music · Aster" })
            .data_directory(self.profile.clone())
            .visible(account).focused(account).skip_taskbar(!account).devtools(false)
            .on_navigation(allowed_page)
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            .build().map_err(|error| crate::log::warn(&format!("YouTube Music WebView2 initialization: {error}"))).ok()?;
        if account { crate::login_window::track(&window); }
        {
            // The catalog and account pages can mount YouTube's own autoplay player.
            // All audio is produced by the native player.
            use windows::core::Interface;
            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_8;
            let _ = window.with_webview(|view| unsafe {
                if let Ok(audio) = view.controller().CoreWebView2().and_then(|core| core.cast::<ICoreWebView2_8>()) {
                    let _ = audio.SetIsMuted(true);
                }
            });
        }
        Some(window)
    }

    fn evaluate(&self, session: &str, expression: &str, _gesture: bool) -> Option<Value> {
        let window = self.app.get_webview_window(session)?;
        let (tx, rx) = std::sync::mpsc::channel();
        window.eval_with_callback(expression, move |json| {
            let _ = tx.send(serde_json::from_str::<Value>(&json).ok());
        }).ok()?;
        rx.recv_timeout(Duration::from_secs(3)).ok().flatten()
    }

    fn wait_on(&mut self, session: &str, url: &reqwest::Url, expression: &str, play: bool) -> Option<Value> {
        let route = serde_json::to_string(url.as_str()).ok()?;
        let same_query = if play {
            "actual.getAll('v').length === 1 && expected.searchParams.getAll('v').length === 1 && actual.get('v') === expected.searchParams.get('v')"
        } else {
            "actual.toString() === expected.searchParams.toString()"
        };
        let script = format!("(() => {{ const expected = new URL({route}); const actual = new URLSearchParams(location.search); return location.origin === '{ORIGIN}' && location.pathname === expected.pathname && ({same_query}) ? ({expression}) : null; }})()");
        // First navigation can still be hydrating after eight seconds on a cold profile.
        let until = Instant::now() + Duration::from_secs(if play { 18 } else { 20 });
        while Instant::now() < until {
            if let Some(value) = self.evaluate(session, &script, play).filter(|value| !value.is_null()) {
                return Some(value);
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        None
    }

    fn requires_consent(&self, session: &str) -> bool {
        self.app.get_webview_window(session).and_then(|w| w.url().ok())
            .is_some_and(|url| matches!(url.host_str(), Some("consent.youtube.com" | "consent.google.com")))
    }
}

#[cfg(windows)]
pub fn pause_if_open(app: &tauri::AppHandle) {
    pause_backup(app);
    crate::eternal::ytm_player::pause(app); // Core 2.4.0: YouTube Music's own player in Core's page
}

/// Core 2.4.0: pauses this player only (the backup to YouTube Music's own player in Core's page, ytm_player.rs).
#[cfg(windows)]
pub(crate) fn pause_backup(app: &tauri::AppHandle) {
    if let Some(service) = app.try_state::<YouTubeMusic>() {
        if let Ok(mut player) = service.1.lock() {
            let _ = player.change(YouTubePlayerChange { action: Some("pause".into()), ..Default::default() });
        }
    }
}

#[cfg(windows)]
pub(crate) fn playback_levels(_app: &tauri::AppHandle) -> crate::spotify_pcm::PlaybackLevels {
    native::levels()
}
#[cfg(windows)]
pub fn close_windows(app: &tauri::AppHandle) {
    pause_if_open(app);
    for label in [ACCOUNT_WINDOW, VERIFY_WINDOW, CONSENT_WINDOW, CATALOG_WINDOW, crate::eternal::ytm_page::LABEL] {
        if let Some(window) = app.get_webview_window(label) { let _ = window.destroy(); }
    }
}

#[cfg(windows)]
impl MusicSession {
    fn close_sign_in(&mut self) {
        for label in [ACCOUNT_WINDOW, VERIFY_WINDOW] {
            if let Some(window) = self.app.get_webview_window(label) { let _ = window.destroy(); }
        }
        self.next_account_probe = None;
        self.deadline = None;
    }

    fn start(&mut self) -> Phase {
        self.details.clear();
        if let Some(window) = self.app.get_webview_window(ACCOUNT_WINDOW) {
            let _ = window.show();
            let _ = window.set_focus();
        } else {
            let Ok(browser) = self.content_browser() else { return Phase::Failed; };
            if browser.window(ACCOUNT_WINDOW, &SIGN_IN.parse().unwrap()).is_none() { return Phase::Failed; }
        }
        self.deadline = Some(Instant::now() + WAIT_LIMIT);
        self.next_account_probe = None;
        Phase::Waiting
    }

    fn record_link(&self, signed_in: bool) {
        let marker = self.profile.join("aster-linked");
        if signed_in { let _ = std::fs::write(marker, []); }
        else if marker.is_file() { let _ = std::fs::remove_file(marker); }
    }

    fn verify(&mut self) -> Phase { self.poll() }

    fn poll(&mut self) -> Phase {
        if !matches!(self.phase, Phase::Waiting | Phase::Verifying) { return self.phase; }
        let account = self.app.get_webview_window(ACCOUNT_WINDOW);
        let connected = |label: &str| {
            self.app.get_webview_window(label).and_then(|w| w.url().ok())
                .is_some_and(|url| url.origin().ascii_serialization() == ORIGIN)
                && self.browser.as_ref().and_then(|b| b.evaluate(label, SIGN_IN_STATE, false))
                    .as_ref().and_then(Value::as_str) == Some("connected")
        };
        if connected(ACCOUNT_WINDOW) || connected(VERIFY_WINDOW) {
            crate::youtube_audio::account_changed();
            self.record_link(true);
            self.close_sign_in();
            return Phase::Connected;
        }
        if self.deadline.is_some_and(|deadline| Instant::now() >= deadline) {
            self.close_sign_in();
            return Phase::TimedOut;
        }
        if account.is_none() {
            self.close_sign_in();
            return Phase::Closed;
        }
        // Google may leave the challenge tab open after phone approval. Ask YouTube
        // Music in the same isolated profile whether its own account is now active.
        let now = Instant::now();
        if self.next_account_probe.is_none_or(|due| now >= due) {
            self.next_account_probe = Some(now + Duration::from_secs(12));
            if let Some(browser) = &self.browser { browser.window(VERIFY_WINDOW, &ORIGIN.parse().unwrap()); }
        }
        Phase::Waiting
    }

    fn content_browser(&mut self) -> Result<&mut Browser, &'static str> {
        std::fs::create_dir_all(&self.profile).map_err(|_| "youtube-music-browser")?;
        Ok(self.browser.get_or_insert_with(|| Browser { app: self.app.clone(), profile: self.profile.clone() }))
    }
    fn browse(&mut self, url: reqwest::Url, personal: bool) -> Result<Vec<YouTubeMusicItem>, &'static str> {
        let detail = matches!(url.path(), "/playlist") || url.path().starts_with("/browse/") || url.path().starts_with("/channel/");
        if !detail { return self.browse_catalog(url, personal, &catalog_expression(false)); }
        let key = url.as_str().to_owned();
        self.details.retain(|(_, time, _)| time.elapsed() < Duration::from_secs(300));
        if let Some((_, _, items)) = self.details.iter().find(|(path, _, _)| path == &key) {
            self.catalogue_tracks = items.iter().filter(|i| i.kind == "track").cloned().collect();
            return Ok(items.clone());
        }
        let items = self.browse_catalog(url, personal, &catalog_expression(false))?;
        if !items.is_empty() && !PARTIAL.lock().unwrap().contains(&key) {
            if self.details.len() >= 12 { self.details.pop_front(); }
            self.details.push_back((key, Instant::now(), items.clone()));
        }
        Ok(items)
    }

    fn saved_artists(&mut self) -> Result<Vec<YouTubeMusicItem>, &'static str> {
        // The service's own list of the library's artists, with their pictures.
        if let Ok(artists) = self.browse_catalog(content_url("/library/artists").unwrap(), true, &catalog_expression(false)) {
            if artists.iter().any(|item| item.kind == "artist") { return Ok(artists); }
        }
        let expression = catalog_expression(true);
        let mut result = self.browse_by(content_url("/library/songs").unwrap(), true, &expression, false)?;
        let mut known: std::collections::HashSet<_> = result.iter().map(|item| item.id.clone()).collect();
        if let Ok(albums) = self.browse_by(content_url("/library/albums").unwrap(), true, &expression, false) {
            result.extend(albums.into_iter().filter(|item| known.insert(item.id.clone())));
        }
        Ok(result)
    }

    /// The list asked of the service itself from inside its own page, the way the page does (and
    /// ytmusicapi, YouTube.js and the players built on them): one answer with every cover and the rest of a
    /// long list, in a fraction of the time a whole page takes to load and be read. Nothing when the page is
    /// not ready or the answer is not the expected one: the page is then read as before.
    fn ask_directly(&mut self, url: &reqwest::Url) -> Option<Value> {
        static SERIAL: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let browser = self.content_browser().ok()?;
        let there = browser.app.get_webview_window(CATALOG_WINDOW).and_then(|window| window.url().ok())
            .is_some_and(|at| at.origin().ascii_serialization() == ORIGIN);
        if !there { browser.window(CATALOG_WINDOW, &ORIGIN.parse().ok()?)?; }
        let path = serde_json::to_string(&format!("{}{}", url.path(), url.query().map(|query| format!("?{query}")).unwrap_or_default())).ok()?;
        let started = Instant::now();
        // A cold profile takes its time to load the page the questions are asked from.
        let ready_by = started + Duration::from_secs(if there { 4 } else { 14 });
        let until = started + Duration::from_secs(40);
        while Instant::now() < until {
            if browser.requires_consent(CATALOG_WINDOW) { return None; }
            let key = SERIAL.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let script = format!("(() => {{ if (location.origin !== '{ORIGIN}') return {{ failed: 'origin' }}; const jobs = (window.__asterCatalogue ??= {{}}); const key = 'k{key}'; const chooseArtwork = {ARTWORK}; jobs[key] = {{ done: false }}; ({ASK_CATALOG})({{ path: {path} }}).then((value) => {{ jobs[key] = {{ done: true, value }}; }}, () => {{ jobs[key] = {{ done: true, value: {{ failed: 'error' }} }}; }}); return {{ started: true }}; }})()");
            let read = format!("(() => {{ const job = window.__asterCatalogue?.k{key}; if (!job?.done) return null; delete window.__asterCatalogue.k{key}; return job.value; }})()");
            let mut value = browser.evaluate(CATALOG_WINDOW, &script, false).filter(|value| value["started"] == true).map(|_| Value::Null);
            while value.as_ref().is_some_and(Value::is_null) && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(60));
                value = Some(browser.evaluate(CATALOG_WINDOW, &read, false).unwrap_or(Value::Null));
            }
            match value {
                Some(value) if value["items"].is_array() => return Some(value),
                // The page has not loaded its own settings yet.
                Some(value) if matches!(value["failed"].as_str(), Some("context" | "origin")) && Instant::now() < ready_by => {}
                None if Instant::now() < ready_by => {}
                Some(value) => {
                    crate::log::warn(&format!("youtube music catalog path={} way=direct refused ({}), the page is read instead",
                        url.path().chars().take(24).collect::<String>(), value["failed"].as_str().unwrap_or("no answer")));
                    return None;
                }
                None => return None,
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        None
    }

    fn browse_catalog(&mut self, url: reqwest::Url, personal: bool, expression: &str) -> Result<Vec<YouTubeMusicItem>, &'static str> {
        self.browse_by(url, personal, expression, true)
    }

    fn browse_by(&mut self, url: reqwest::Url, personal: bool, expression: &str, direct: bool) -> Result<Vec<YouTubeMusicItem>, &'static str> {
        let started = Instant::now();
        let asked = if direct { self.ask_directly(&url) } else { None };
        let way = if asked.is_some() { "direct" } else { "page" };
        let value = match asked {
            Some(value) => value,
            None => {
                let browser = self.content_browser()?;
                browser.window(CATALOG_WINDOW, &url).ok_or("youtube-music-content")?;
                let tab = CATALOG_WINDOW;
                match browser.wait_on(&tab, &url, expression, false) {
                    Some(value) => value,
                    None => {
                        let consent = browser.requires_consent(&tab);
                        crate::log::warn(&format!("youtube music catalog path={} way=page outcome={} read_ms={}",
                            url.path().chars().take(24).collect::<String>(), if consent { "consent" } else { "no answer" }, started.elapsed().as_millis()));
                        return Err(if consent { "youtube-music-consent" } else { "youtube-music-content" });
                    }
                }
            }
        };
        {
            // Counts only: which list came short, by which way and in how long.
            let rows = value["items"].as_array().map(Vec::as_slice).unwrap_or_default();
            let of = |kind: &str| rows.iter().filter(|row| row["kind"] == kind).count();
            crate::log::info(&format!(
                "youtube music catalog path={} way={way} rows={} (tracks={} albums={} artists={} playlists={}) no_cover={} video_frames={} covers_looked_up={} parts={} left={} asked_again={} signed_in={} read_ms={}",
                url.path().chars().take(24).collect::<String>(), rows.len(), of("track"), of("album"), of("artist"), of("playlist"),
                rows.iter().filter(|row| row["art"].is_null()).count(), value["frames"].as_u64().unwrap_or(0), value["lookedUp"].as_u64().unwrap_or(0), value["pages"].as_u64().unwrap_or(0), value["left"].as_u64().unwrap_or(0), value["again"].as_u64().unwrap_or(0),
                value["signedIn"].as_bool().map_or("unknown", |signed| if signed { "yes" } else { "no" }), started.elapsed().as_millis()));
        }
        {
            let mut partial = PARTIAL.lock().unwrap();
            partial.retain(|kept| kept != url.as_str());
            if value["late"] == true {
                if partial.len() >= 24 { partial.remove(0); }
                partial.push(url.as_str().to_owned());
            }
        }
        let verified = value["signedIn"].as_bool();
        // Core 3.4.0 (code check N0950): a list read while the sign-in is open doesn't end its tracking: signed out
        // leaves it waiting; signed in finishes it the way the sign-in's own poll does (its window closed).
        let signing_in = matches!(self.phase, Phase::Waiting | Phase::Verifying);
        if verified == Some(true) {
            if signing_in {
                crate::youtube_audio::account_changed();
                self.close_sign_in();
            }
            self.phase = Phase::Connected;
            self.record_link(true);
        } else if verified == Some(false) && signing_in {
            // Not signed in yet: the sign-in stays open and tracked.
        } else if verified == Some(false) {
            if self.phase == Phase::Connected { self.details.clear(); }
            self.phase = Phase::Idle;
            self.record_link(false);
        }
        if personal && verified != Some(true) { return Err("youtube-music-not-connected"); }
        let mut items: Vec<YouTubeMusicItem> = serde_json::from_value(value["items"].clone()).map_err(|_| "youtube-music-content")?;
        items.retain(|item| content_url(&item.path).is_some());
        // Only play a sequence from a selected collection, rather than mixing unrelated
        // suggestions from the homepage or search.
        self.catalogue_tracks = if url.path() == "/playlist" || url.path().starts_with("/browse/MPRE") || url.path().starts_with("/browse/VL") {
            items.clone()
        } else {
            Vec::new()
        };
        Ok(items)
    }

}

async fn operation<T: Send + 'static>(
    service: &YouTubeMusic, f: impl FnOnce(&mut MusicSession) -> T + Send + 'static,
) -> Result<T, &'static str> {
    let session = service.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut state = session.lock().map_err(|_| "youtube-music-browser")?;
        Ok(f(&mut state))
    }).await.map_err(|_| "youtube-music-browser")?
}

#[tauri::command]
pub async fn youtube_music_start(service: tauri::State<'_, YouTubeMusic>) -> Result<YouTubeMusicStatus, &'static str> {
    let session = service.0.clone();
    let (status, started) = operation(&service, |state| {
        #[cfg(windows)]
        { state.phase = state.start(); }
        #[cfg(not(windows))]
        { state.phase = Phase::Failed; }
        (YouTubeMusicStatus { phase: state.phase }, state.deadline)
    }).await?;
    #[cfg(windows)]
    if status.phase == Phase::Waiting {
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_millis(550)).await;
                let session = session.clone();
                let waiting = tauri::async_runtime::spawn_blocking(move || {
                    let Ok(mut state) = session.lock() else { return false; };
                    if state.deadline != started || state.phase != Phase::Waiting { return false; }
                    state.phase = state.poll();
                    state.phase == Phase::Waiting
                }).await.unwrap_or(false);
                if !waiting { break; }
            }
        });
    }
    Ok(status)
}

#[tauri::command]
pub async fn youtube_music_status(service: tauri::State<'_, YouTubeMusic>, verify: Option<bool>) -> Result<YouTubeMusicStatus, &'static str> {
    operation(&service, move |state| {
        #[cfg(windows)]
        { state.phase = if verify == Some(true) { state.verify() } else { state.poll() }; }
        #[cfg(not(windows))]
        let _ = verify;
        YouTubeMusicStatus { phase: state.phase }
    }).await
}

#[tauri::command]
pub async fn youtube_music_cancel(service: tauri::State<'_, YouTubeMusic>) -> Result<YouTubeMusicStatus, &'static str> {
    operation(&service, |state| {
        if matches!(state.phase, Phase::Waiting | Phase::Verifying) {
            #[cfg(windows)]
            state.close_sign_in();
            state.phase = Phase::Idle;
        }
        YouTubeMusicStatus { phase: state.phase }
    }).await
}

#[tauri::command]
pub async fn youtube_music_consent(app: tauri::AppHandle, service: tauri::State<'_, YouTubeMusic>) -> Result<bool, &'static str> {
    #[cfg(windows)]
    {
        let host = app.clone();
        operation(&service, move |state| {
            let browser = state.content_browser()?;
            let target = host.get_webview_window(CATALOG_WINDOW).and_then(|window| window.url().ok())
                .filter(|url| allowed_page(url) && matches!(url.host_str(), Some("consent.google.com" | "consent.youtube.com")))
                .unwrap_or_else(|| ORIGIN.parse().unwrap());
            browser.window(CONSENT_WINDOW, &target).ok_or("youtube-music-browser")?;
            Ok::<_, &'static str>(())
        }).await??;
        let deadline = tokio::time::Instant::now() + WAIT_LIMIT;
        while let Some(window) = app.get_webview_window(CONSENT_WINDOW) {
            if window.url().ok().is_some_and(|url| url.host_str() == Some("music.youtube.com")) {
                let _ = window.close();
                return Ok(true);
            }
            if tokio::time::Instant::now() >= deadline { let _ = window.close(); break; }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
    }
    Ok(false)
}

#[tauri::command]
pub async fn youtube_music_disconnect(service: tauri::State<'_, YouTubeMusic>) -> Result<YouTubeMusicStatus, &'static str> {
    #[cfg(windows)]
    { let mut player = service.1.lock().map_err(|_| "youtube-music-content")?; player.reset(); }
    operation(&service, |state| {
        #[cfg(windows)]
        {
            let browser = state.content_browser()?;
            let window = browser.app.get_webview_window(CATALOG_WINDOW)
                .or_else(|| browser.window(CATALOG_WINDOW, &ORIGIN.parse().unwrap()))
                .ok_or("youtube-music-browser")?;
            window.clear_all_browsing_data().map_err(|_| "youtube-music-browser")?;
            // Core 3.4.0 (code check N0951): WebView2 clears in the background and a window closed at once can cut it
            // short; the window is kept 3 s first. (Its cookies are never read to check: Core doesn't touch them.)
            std::thread::sleep(std::time::Duration::from_secs(3));
            close_windows(&state.app);
            state.browser = None;
            state.record_link(false);
            state.catalogue_tracks.clear();
            state.details.clear();
            state.deadline = None;
        }
        state.phase = Phase::Idle;
        Ok(YouTubeMusicStatus { phase: state.phase })
    }).await?
}

#[tauri::command]
pub async fn youtube_music_browse(
    service: tauri::State<'_, YouTubeMusic>, section: String, query: Option<String>, path: Option<String>,
) -> Result<Vec<YouTubeMusicItem>, &'static str> {
    // A list is being looked at: what the first track needs is made ready meanwhile. Core: only while this player is
    // the backup in use; YouTube Music's own player needs nothing looked up.
    #[cfg(windows)]
    if crate::eternal::ytm_player::backup_in_use() { crate::youtube_audio::warm(&service.2); }
    let (url, personal) = match (path, query.filter(|query| !query.trim().is_empty()), section.as_str()) {
        (Some(path), _, _) => {
            let url = content_url(&path).filter(|url| url.path() != "/watch");
            let personal = url.as_ref().is_some_and(|url| url.path().starts_with("/library"));
            (url, personal)
        },
        (None, Some(query), _) => {
            let mut url = content_url("/search").unwrap();
            url.query_pairs_mut().append_pair("q", &query.trim().chars().take(160).collect::<String>());
            (Some(url), false)
        }
        (None, None, "home") => (content_url("/"), false),
        (None, None, "library") => (content_url("/library"), true),
        _ => (None, false),
    };
    let url = url.ok_or("youtube-music-content")?;
    // Core 2.0.0: songs from your upload lists play inside the YouTube Music page (eternal/ytm_prefetch.rs).
    let uploads = url.path().contains("uploaded") || url.path().contains("privately_owned");
    #[cfg(windows)]
    { let result = operation(&service, move |state| {
        let home = url.path() == "/";
        if url.path() == "/library/artists" { return state.saved_artists(); }
        match state.browse(url, personal) {
            Ok(mut items) if home && !items.iter().any(|item| item.kind == "album" || item.kind == "playlist") => {
                let supplemental = state.browse(content_url("/explore").unwrap(), false);
                if items.is_empty() { return supplemental; }
                if let Ok(extra) = supplemental {
                    let mut seen: std::collections::HashSet<_> = items.iter().map(|item| (item.kind.clone(), item.id.clone())).collect();
                    items.extend(extra.into_iter().filter(|item| seen.insert((item.kind.clone(), item.id.clone()))));
                }
                Ok(items)
            },
            Err("youtube-music-content") if home => state.browse(content_url("/explore").unwrap(), false),
            result => result,
        }
    }).await?;
    if let (true, Ok(items)) = (uploads, &result) {
        crate::eternal::ytm_prefetch::remember_uploads(items.iter().filter(|item| item.kind == "track").map(|item| item.id.clone()));
    }
    result }
    #[cfg(not(windows))]
    { let _ = (service, url, personal, uploads); Err("youtube-music-browser") }
}

#[tauri::command]
pub async fn youtube_music_open(service: tauri::State<'_, YouTubeMusic>, path: String, queue: Option<Vec<YouTubeMusicItem>>, radio: Option<bool>, start: Option<f64>) -> Result<(), &'static str> {
    let url = content_url(&path).filter(|url| url.path() == "/watch").ok_or("youtube-music-content")?;
    #[cfg(windows)]
    {
        // Core 2.4.0 (the owner's choice): YouTube Music's own player in Core's signed-in page plays it; this player
        // only takes ordinary songs as the backup, when that page failed (eternal/ytm_player.rs).
        let mut queue = queue;
        for item in queue.iter_mut().flatten() { item.length_from_more(); }
        let list = serde_json::to_value(&queue).unwrap_or(Value::Null);
        if let Some(result) = crate::eternal::ytm_player::open(&service.2, list, &path, start).await { return result; }
        let items = match queue {
            Some(items) => items,
            None => operation(&service, |state| state.catalogue_tracks.clone()).await?,
        };
        // 2.4.0: a whole library plays (2.3.0 refused a list over 2,500 songs with "Could not open YouTube Music").
        if items.len() > 20_000 { return Err("youtube-music-content"); }
        let mut order = youtube_music_order::Order::start(&items, &path);
        if order.current.is_none() {
            let id = video_id(&url)?;
            let selected = YouTubeMusicItem { id, path: path.clone(), title: String::new(), kind: "track".into(), subtitle: None, art: None, section: None, description: None, background: None, portrait: None, seconds: None, upload: None, more: None };
            order = youtube_music_order::Order::start(&[selected], &path);
        }
        let gen = {
            let mut player = service.1.lock().map_err(|_| "youtube-music-content")?;
            let gen = player.reserve();
            // Core 2.0.0: a song carries on with YouTube Music's Up next (not uploads or podcast episodes).
            let selected = order.current.as_ref().map(entry_id).unwrap_or_default();
            player.core.radio = radio.unwrap_or(true) && !crate::eternal::ytm_prefetch::is_upload(&selected);
            player.core.radio_list.clear();
            player.core.radio_session = next_radio_session();
            player.core.radio_misses = 0;
            player.core.radio_busy = false;
            player.core.failures = 0;
            // Core 2.3.0 (2.2.0 tour, "Continue listening starts from the beginning"): an episode carries on where you stopped.
            player.seek = start.filter(|at| at.is_finite() && *at >= 1.).map(|at| (at, true));
            // Core 2.4.0: the chosen song shows at once and what played stops now; the timing line starts here.
            let readied = crate::eternal::ytm_prefetch::ready_for(&selected);
            player.mark_press(&selected, readied);
            player.audio = None;
            player.core.lined_up = None;
            player.order = order.clone();
            player.publish(true);
            gen
        };
        load_order(service.2.clone(), service.1.clone(), order, gen).await
    }
    #[cfg(not(windows))]
    { let _ = (service, url, queue, radio, start); Err("youtube-music-browser") }
}
#[cfg(test)]
mod tests {
    use super::content_url;
    #[test]
    fn catalogue_and_playback_stay_on_the_pinned_origin() {
        for path in ["/", "/library", "/search?q=ab", "/watch?v=dQw4w9WgXcQ", "/playlist?list=PL_A", "/browse/MPREb_foo"] {
            assert!(content_url(path).is_some(), "{path}");
        }
        for path in ["https://music.youtube.com", "//accounts.google.com/ServiceLogin", "/\\evil.example", "/watch?v=x", "/redirect?q=https://example.net", "/browse/../foo", "/playlist?list=a%2Fb"] {
            assert!(content_url(path).is_none(), "{path}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn remote_views_are_pinned_to_the_service() {
        for url in [
            "https://music.youtube.com/",
            "https://accounts.google.com/ServiceLogin",
            "https://www.google.it/accounts/SetSID",
            "https://www.google.co.uk/accounts/SetSID",
        ] {
            assert!(super::allowed_page(&url.parse().unwrap()));
        }
        for url in [
            "https://accounts.google.com.attacker.invalid/",
            "https://www.google.it.attacker.invalid/accounts/SetSID",
            "https://www.google.it/accounts/SetSIDextra",
            "https://www.google.it/url",
            "http://www.google.it/accounts/SetSID",
            "https://music.youtube.com:1234/",
            "https://user@music.youtube.com/",
            "file:///C:/tmp",
        ] {
            assert!(!super::allowed_page(&url.parse().unwrap()));
        }
    }
}

#[derive(Default, serde::Deserialize, Serialize)]
pub struct YouTubePlayerChange { action: Option<String>, position: Option<f64>, volume: Option<f64>, shuffle: Option<bool>, repeat: Option<String> }

#[tauri::command]
pub async fn youtube_music_player(
    service: tauri::State<'_, YouTubeMusic>, change: Option<YouTubePlayerChange>,
) -> Result<Option<serde_json::Value>, &'static str> {
    #[cfg(windows)]
    {
        // Core 2.4.0: YouTube Music's own player in Core's page, unless this player is the backup in use.
        let routed = change.as_ref().map(|change| serde_json::to_value(change).unwrap_or(Value::Null));
        if let Some(answer) = crate::eternal::ytm_player::change(&service.2, routed).await { return answer; }
        let change_play = change.as_ref().and_then(|c| c.action.as_deref()).is_some_and(|s| matches!(s,"play"|"toggle"));
        let request = {
            let _switch = crate::music_exclusive::SWITCH.lock().unwrap();
            let mut player = service.1.lock().map_err(|_| "youtube-music-content")?;
            let request = player.change(change.unwrap_or_default())?;
            if change_play && request.is_none() && player.audio.as_ref().is_some_and(native::Audio::playing) {
                crate::music_exclusive::youtube_started(&service.2);
            }
            // Core 2.4.0: every screen hears the change now (the new song's title on Next, before it opens).
            player.publish(true);
            request
        };
        if let Some((order, generation)) = request { load_order(service.2.clone(), service.1.clone(), order, generation).await?; }
        let mut player = service.1.lock().map_err(|_| "youtube-music-content")?;
        player.publish(false);
        player.snapshot()
    }
    #[cfg(not(windows))]
    { let _ = (service, change); Ok(None) }
}
#[derive(serde::Deserialize, Serialize)]
pub struct YouTubeQueueChange {
    action: String, id: String, uri: String,
    /// Core 2.4.0, "move": where it goes in Up next.
    #[serde(default)]
    to: Option<usize>,
    /// Core 2.4.0, "next" and "add": the song to put in Up next (Play next, Add to queue).
    #[serde(default)]
    entry: Option<QueueEntryIn>,
}
#[derive(serde::Deserialize, Serialize, Default)]
pub struct QueueEntryIn { #[serde(default)] title: String, artist: Option<String>, art: Option<String>, seconds: Option<f64>, upload: Option<bool> }
#[cfg(windows)]
static QUEUED: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

#[tauri::command]
pub async fn youtube_music_queue(
    service: tauri::State<'_, YouTubeMusic>, change: Option<YouTubeQueueChange>,
) -> Result<Option<serde_json::Value>, &'static str> {
    #[cfg(windows)]
    {
        // Core 2.4.0: YouTube Music's own queue in Core's page, unless this player is the backup in use.
        let routed = change.as_ref().map(|change| serde_json::to_value(change).unwrap_or(Value::Null));
        if let Some(answer) = crate::eternal::ytm_player::queue(&service.2, routed).await { return answer; }
        let request = {
            let mut player = service.1.lock().map_err(|_| "youtube-music-content")?;
            let request = if let Some(change) = change {
                if matches!(change.action.as_str(), "next" | "add") {
                    // Core 2.4.0: Play next / Add to queue (a song from anywhere in Music).
                    let url = content_url(&change.uri).filter(|url| url.path() == "/watch").ok_or("youtube-music-content")?;
                    let video = video_id(&url)?;
                    if player.order.current.is_none() { return Err("youtube-music-content"); }
                    let given = change.entry.unwrap_or_default();
                    let number = QUEUED.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    let entry = youtube_music_order::Entry { id: format!("{video}:q{number}"), uri: format!("/watch?v={video}"),
                        title: given.title.chars().take(240).collect(), artist: given.artist, art: given.art.filter(|art| art.starts_with("https://")),
                        can_remove: true, seconds: given.seconds.filter(|value| value.is_finite() && *value > 0.),
                        upload: given.upload.unwrap_or(false) || crate::eternal::ytm_prefetch::is_upload(&video) };
                    let position = if change.action == "next" { 0 } else { usize::MAX };
                    if position == 0 { player.core.lined_up = None; }
                    player.order.insert(position, entry);
                    None
                } else {
                    let pos = player.order.locate(&change.id, &change.uri).ok_or("youtube-music-content")?;
                    match change.action.as_str() {
                        // 2.4.0: no longer cancels a song on its way (the load keeps the queue as it is now).
                        "remove" => { if pos == 0 { player.core.lined_up = None; } player.order.remove(pos); None }
                        "move" => {
                            let to = change.to.ok_or("youtube-music-content")?;
                            if pos == 0 || to == 0 { player.core.lined_up = None; }
                            player.order.move_entry(pos, to);
                            None
                        }
                        "jump" => { let mut order = player.order.clone(); order.select(pos); player.go(order) }
                        _ => return Err("youtube-music-content"),
                    }
                }
            } else { None };
            if request.is_none() && !player.pending { player.refresh_ahead(); }
            player.publish(true);
            request
        };
        if let Some((order,generation)) = request { load_order(service.2.clone(),service.1.clone(),order,generation).await?; }
        let player = service.1.lock().map_err(|_| "youtube-music-content")?;
        Ok(player.order.current.as_ref().map(|_| player.order.snapshot()))
    }
    #[cfg(not(windows))]
    { let _ = (service, change); Ok(None) }
}

#[cfg(windows)]
fn video_id(url: &reqwest::Url) -> Result<String, &'static str> {
    let mut ids = url.query_pairs().filter(|(k, _)| k == "v");
    let value = ids.next().ok_or("youtube-music-content")?.1;
    if ids.next().is_some() || value.len() != 11 {
        return Err("youtube-music-content");
    }
    Ok(value.into_owned())
}

#[cfg(windows)]
struct Player {
    audio: Option<native::Audio>,
    order: youtube_music_order::Order,
    volume_path: PathBuf,
    volume: f64,
    preview_gain: f64,
    shuffle: bool,
    repeat: String,
    generation: u64,
    cancel: tokio::sync::watch::Sender<bool>,
    pending: bool,
    auto_advance: bool,
    seek: Option<(f64, bool)>,
    // Core 2.0.0 (review "Music", Awesome Mix's engine): the next song lined up for a gapless start, stall
    // recovery, skipping songs that won't play, and radio continuation (eternal/ytm_native.rs, ytm_prefetch.rs).
    core: CorePlayer,
    /// Core 2.4.0: the last press, until its sound is heard (the "press to sound" log line).
    press: Option<Press>,
    /// Core 2.4.0: what the last `core:music` event said (the next is sent when something changed).
    events: Events,
}

/// Core 2.4.0: a press that starts a song, for the timing line.
#[cfg(windows)]
struct Press { at: Instant, id: String, readied: bool }

/// Core 2.4.0: the player's own events replace the screens' 1.5 s poll (2.3.0 tour, "buttons lag").
#[cfg(windows)]
#[derive(Default)]
struct Events { now: String, queue: u64, at: Option<Instant>, sent: bool }

/// The event every Music screen follows (src/eternal/music/playerEngine.ts): `now` always, `queue` when it changed.
#[cfg(windows)]
const PLAYER_EVENT: &str = "core:music";

/// Core 2.0.0: what the player keeps beyond Aster's.
#[cfg(windows)]
#[derive(Default)]
struct CorePlayer {
    /// The song after this one, already decoding behind it, and the order once it starts.
    lined_up: Option<(youtube_music_order::Order, native::Audio)>,
    lining_up: bool,
    /// Stall recovery: where the song last moved, since when, and reloads tried for this song.
    last_elapsed: f64,
    still_since: Option<Instant>,
    reloads: u32,
    reload_id: String,
    /// Songs in a row that wouldn't play (skipping stops after a run of them).
    failures: u32,
    /// Radio continuation: on for songs (not uploads or episodes); the watch list to continue; misses in a row.
    radio: bool,
    radio_list: String,
    radio_busy: bool,
    radio_misses: u32,
    radio_count: u32,
    /// Core 3.4.0 (code check N0949): which queue a radio lookup was made for (a new queue or a reset changes it; an
    /// ordinary Next doesn't).
    radio_session: u64,
    /// A short line about the last skip, for the player card.
    notice: Option<(String, Instant)>,
}

#[cfg(windows)]
type TrackRequest = (youtube_music_order::Order, u64);

#[cfg(windows)]
enum Tick { Load(TrackRequest), LineUp(youtube_music_order::Order, String, u64), Radio(String, String, Vec<String>, u64) }

#[cfg(windows)]
fn entry_id(entry: &youtube_music_order::Entry) -> String {
    content_url(&entry.uri).and_then(|url| video_id(&url).ok()).unwrap_or_default()
}

#[cfg(windows)]
impl Player {
    fn new(dir: &Path, app: tauri::AppHandle) -> Arc<Mutex<Self>> {
        let volume_path = dir.join("youtube-music-volume");
        let _ = CORE_APP.set(app.clone());
        let player = Arc::new(Mutex::new(Self {
            audio: None,
            order: Default::default(),
            volume: crate::music_volume::load(&volume_path).unwrap_or(1.),
            preview_gain: 1.0,
            volume_path,
            shuffle: false,
            repeat: "off".into(),
            generation: 0,
            cancel: tokio::sync::watch::channel(false).0,
            pending: false,
            auto_advance: false,
            seek: None,
            core: CorePlayer::default(),
            press: None,
            events: Events::default(),
        }));
        let weak = Arc::downgrade(&player);
        tauri::async_runtime::spawn(async move {
            let mut last = (Instant::now(), std::time::SystemTime::now());
            loop {
                tokio::time::sleep(Duration::from_millis(250)).await;
                let Some(state) = weak.upgrade() else { break; };
                native::tick();
                // Core 2.4.0: a long gap here means the PC slept (or Core was held up): song addresses fetched before
                // it may be refused now (2.3.0 tour, "download stopped at byte 0"), so the next lookups are fresh.
                let gap = last.0.elapsed().max(last.1.elapsed().unwrap_or_default());
                last = (Instant::now(), std::time::SystemTime::now());
                if gap > Duration::from_secs(30) {
                    crate::eternal::ytm_prefetch::forget_addresses(&format!("Core was away for {} s (sleep)", gap.as_secs()), false);
                }
                let action = {
                    let Ok(mut player) = state.lock() else { break; };
                    let action = player.tick();
                    player.publish(false);
                    action
                };
                match action {
                    Some(Tick::Load((order, generation))) => {
                        if load_order(app.clone(), state, order, generation).await.is_err() {
                            crate::log::warn("YouTube Music could not start the next track");
                        }
                        // Core 3.4.0 (code check N0952): a slow start isn't taken for the PC having slept.
                        last = (Instant::now(), std::time::SystemTime::now());
                    }
                    // Core 3.4.0 (code check N0952): lining up the next song and topping up the radio run on their own (each
                    // is marked busy before it starts), so the watch over the playing song keeps its 250 ms beat meanwhile.
                    Some(Tick::LineUp(order, id, generation)) => { tauri::async_runtime::spawn(line_up(app.clone(), state, order, id, generation)); }
                    Some(Tick::Radio(seed, list, exclude, generation)) => {
                        tauri::async_runtime::spawn(continue_radio(app.clone(), state, seed, list, exclude, generation));
                    }
                    None => {}
                }
            }
        });
        player
    }

    /// Core 2.0.0: one look at the song playing: gapless hand-over, a song that failed or stalled, lining up the
    /// next song, and topping up the radio.
    fn tick(&mut self) -> Option<Tick> {
        if self.pending { return None; }
        self.sounded();
        let audio = self.audio.as_mut()?;
        if audio.failed() {
            let id = self.order.current.as_ref().map(entry_id).unwrap_or_default();
            crate::log::warn(&format!("[core] YouTube Music: {id} stopped playing; skipping it"));
            crate::eternal::ytm_prefetch::invalidate(&id);
            self.core.lined_up = None;
            self.core.failures += 1;
            self.core.notice = Some(("Skipped a song that wouldn't play".into(), Instant::now()));
            if self.core.failures > 6 { self.auto_advance = false; self.audio = None; return None; }
            return self.skip_broken();
        }
        if audio.ended() {
            if !self.auto_advance { return None; }
            // Gapless: the song lined up behind this one has already begun.
            // Core 3.4.0 (code check N0948): the stored order only says which song was lined up; the live queue (with any
            // add, remove or move since) is advanced to it, and a song no longer next isn't used.
            let lined = self.core.lined_up.take().and_then(|(stored, next)| {
                let live = self.peek_next().filter(|_| self.repeat != "one")?;
                let same = live.current.as_ref().map(|entry| entry.id.as_str()) == stored.current.as_ref().map(|entry| entry.id.as_str());
                same.then_some((live, next))
            });
            if let Some((order, next)) = lined {
                self.audio = Some(next);
                self.order = order;
                self.core.still_since = None;
                self.core.reloads = 0;
                self.core.failures = 0;
                let _ = crate::eternal::ytm_prefetch::shuffle_choice(&[]); // the pick was used
                self.after_start();
                return None;
            }
            self.auto_advance = false;
            return self.advance(true).map(Tick::Load);
        }
        let (elapsed, playing, length) = (audio.elapsed(), audio.playing(), audio.length());
        // Stall recovery: playing, yet nothing moved for 2.8 s: reload at the same place (twice), then skip.
        if playing && self.auto_advance {
            if (elapsed - self.core.last_elapsed).abs() > 0.05 {
                self.core.last_elapsed = elapsed;
                self.core.still_since = None;
                if elapsed > 5. { self.core.failures = 0; }
            } else if self.core.still_since.get_or_insert_with(Instant::now).elapsed() > Duration::from_millis(2800) {
                self.core.still_since = None;
                let id = self.order.current.as_ref().map(entry_id).unwrap_or_default();
                self.core.lined_up = None;
                if self.core.reloads < 2 {
                    self.core.reloads += 1;
                    crate::log::info(&format!("[core] YouTube Music: {id} stalled at {elapsed:.1} s; reloading there (try {})", self.core.reloads));
                    crate::eternal::ytm_prefetch::invalidate(&id);
                    let generation = self.reserve();
                    self.seek = Some((elapsed, true));
                    return Some(Tick::Load((self.order.clone(), generation)));
                }
                crate::log::warn(&format!("[core] YouTube Music: {id} kept stalling; skipping it"));
                self.core.notice = Some(("Skipped a song that kept stalling".into(), Instant::now()));
                return self.skip_broken();
            }
        } else {
            self.core.still_since = None;
        }
        // Line the next song up 20 s before this one ends (not uploads: they have no backup).
        if self.core.lined_up.is_none() && !self.core.lining_up && self.repeat != "one" && length > 0. && length - elapsed < 20. {
            if let Some(order) = self.peek_next() {
                let id = order.current.as_ref().map(entry_id).unwrap_or_default();
                if !id.is_empty() && !crate::eternal::ytm_prefetch::is_upload(&id) {
                    self.core.lining_up = true;
                    return Some(Tick::LineUp(order, id, self.generation));
                }
            }
        }
        // Radio: top the queue up from YouTube Music's Up next when fewer than 4 songs are left.
        if self.core.radio && !self.core.radio_busy && self.core.radio_misses < 2 && self.order.next.len() < 4 && self.repeat == "off" {
            let seed = self.order.next.last().or(self.order.current.as_ref()).map(entry_id).unwrap_or_default();
            if !seed.is_empty() {
                self.core.radio_busy = true;
                let list = if self.core.radio_list.is_empty() { format!("RDAMVM{seed}") } else { self.core.radio_list.clone() };
                let mut exclude: Vec<String> = self.order.next.iter().map(entry_id).collect();
                if let Some(current) = self.order.current.as_ref() { exclude.push(entry_id(current)); }
                return Some(Tick::Radio(seed, list, exclude, self.core.radio_session));
            }
        }
        None
    }

    /// The order after this song, as `next(true)` would choose it, without changing anything.
    fn peek_next(&self) -> Option<youtube_music_order::Order> {
        self.order.current.as_ref()?;
        let mut order = self.order.clone();
        if order.next.is_empty() {
            if self.repeat != "all" { return None; }
            order.rewind();
            return Some(order);
        }
        let index = if self.shuffle {
            crate::eternal::ytm_prefetch::shuffle_peek(&order.next.iter().map(entry_id).collect::<Vec<_>>())?
        } else { 0 };
        order.advance(index);
        Some(order)
    }

    /// A song has started: prepare the one after it, and note what plays.
    fn after_start(&mut self) {
        let id = self.order.current.as_ref().map(entry_id);
        crate::eternal::ytm_prefetch::playing(id.as_deref());
        // Reloads after a stall count per song.
        if id.as_deref() != Some(self.core.reload_id.as_str()) { self.core.reloads = 0; self.core.reload_id = id.unwrap_or_default(); }
        self.core.last_elapsed = self.audio.as_ref().map_or(0., native::Audio::elapsed);
        self.core.lining_up = false;
        // Core 2.4.0: the next four are made ready now, on their own worker (ytm_prefetch::ahead).
        self.refresh_ahead();
    }

    fn refresh_ahead(&self) {
        let upcoming = self.order.next.iter().map(entry_id).filter(|id| !id.is_empty()).collect();
        if let Some(app) = CORE_APP.get() { crate::eternal::ytm_prefetch::ahead(app, upcoming, self.shuffle); }
    }

    /// Core 2.4.0, instant Next: the song a press goes to shows at once and the old one stops now; sound starts as
    /// soon as the new song's first part arrives. The song lined up behind this one (gapless) starts with no lookup
    /// at all. Several presses in a row: each one moves on from the song shown, and only the last loads (the
    /// generation cancels the others).
    fn go(&mut self, order: youtube_music_order::Order) -> Option<TrackRequest> {
        let id = order.current.as_ref().map(entry_id).unwrap_or_default();
        let lined = !id.is_empty() && self.audio.is_some()
            && self.core.lined_up.as_ref().is_some_and(|(next, _)| next.current.as_ref().map(entry_id).as_deref() == Some(id.as_str()));
        if lined {
            let (_, audio) = self.core.lined_up.take()?;
            self.invalidate(); // a load under way is cancelled
            self.mark_press(&id, true);
            audio.play();
            self.audio = Some(audio); // the old song leaves the feed; this one plays from its first part
            self.order = order;
            self.auto_advance = true;
            self.core.still_since = None;
            self.core.failures = 0;
            if let Some(app) = CORE_APP.get() { crate::music_exclusive::youtube_started(app); }
            self.after_start();
            return None;
        }
        let readied = crate::eternal::ytm_prefetch::ready_for(&id);
        self.mark_press(&id, readied);
        let generation = self.reserve();
        self.audio = None; // the old song stops now
        self.order = order.clone();
        Some((order, generation))
    }

    fn mark_press(&mut self, id: &str, readied: bool) {
        self.press = Some(Press { at: Instant::now(), id: id.to_owned(), readied });
    }

    /// Core 2.4.0: one timing line per press, once its sound is heard ("press to sound: N ms, readied|not readied").
    fn sounded(&mut self) {
        let Some(press) = &self.press else { return };
        let waited = press.at.elapsed();
        let heard = self.audio.as_ref().is_some_and(|audio| audio.playing() && audio.started());
        if !heard {
            if waited > Duration::from_secs(60) {
                crate::log::warn(&format!("[core:music] press to sound: no sound 60 s after the press ({})", press.id));
                self.press = None;
            }
            return;
        }
        let playing = self.order.current.as_ref().map(entry_id).unwrap_or_default();
        let other = if playing == press.id { String::new() } else { format!(", {} was skipped", press.id) };
        crate::log::info(&format!("[core:music] press to sound: {} ms, {}, backup player (song {playing}{other})", waited.as_millis(),
            if press.readied { "readied" } else { "not readied" }));
        self.press = None;
    }

    /// Core 2.4.0: sends `core:music` when what plays changed (title, state, a notice), when the queue changed, and
    /// once a second while playing (the screens move the position between). `force`: now, whatever changed.
    fn publish(&mut self, force: bool) {
        use tauri::Emitter;
        // Core 2.4.0: heard only while it is the backup in use (YouTube Music's own player in Core's page sends its own).
        if !crate::eternal::ytm_player::backup_in_use() { return; }
        let Some(app) = CORE_APP.get().cloned() else { return };
        let now = self.snapshot().ok().flatten();
        let playing = now.as_ref().is_some_and(|value| value["playing"].as_bool() == Some(true) && value["loading"].as_bool() != Some(true));
        let signature = now.as_ref().map(|value| { let mut value = value.clone(); value["elapsed"] = Value::Null; value.to_string() }).unwrap_or_default();
        let queue = self.order.signature();
        let queue_changed = queue != self.events.queue || !self.events.sent;
        let due = force || queue_changed || signature != self.events.now
            || (playing && self.events.at.is_none_or(|at| at.elapsed() >= Duration::from_secs(1)));
        if !due { return; }
        self.events = Events { now: signature, queue, at: Some(Instant::now()), sent: true };
        let mut payload = serde_json::Map::new();
        payload.insert("now".into(), now.unwrap_or(Value::Null));
        if queue_changed || force {
            payload.insert("queue".into(), if self.order.current.is_some() { self.order.snapshot() } else { Value::Null });
        }
        let _ = app.emit(PLAYER_EVENT, Value::Object(payload));
    }

    fn invalidate(&mut self) {
        self.cancel.send_replace(true);
        self.generation = self.generation.wrapping_add(1);
        self.pending = false;
        self.seek = None;
        self.core.lined_up = None;
        self.core.lining_up = false;
    }

    fn reserve(&mut self) -> u64 {
        self.invalidate();
        self.cancel = tokio::sync::watch::channel(false).0;
        self.pending = true;
        self.generation
    }

    fn reset(&mut self) {
        self.invalidate();
        self.press = None;
        self.auto_advance = false;
        self.audio = None;
        self.order = Default::default();
        self.core = CorePlayer::default();
        self.core.radio_session = next_radio_session();
    }

    /// The order after this song (Next, or the song ending), as the player will play it.
    fn next_order(&self, automatic: bool) -> Option<youtube_music_order::Order> {
        self.order.current.as_ref()?;
        let mut order = self.order.clone();
        if !(automatic && self.repeat == "one") {
            if !order.next.is_empty() {
                // Core: shuffle plays the song made ready in advance, when it is still queued.
                let prepared = if self.shuffle { crate::eternal::ytm_prefetch::shuffle_choice(&order.next.iter().map(entry_id).collect::<Vec<_>>()) } else { None };
                let index = if let Some(index) = prepared { index } else if self.shuffle {
                    std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .unwrap_or_default()
                        .subsec_nanos() as usize
                        % order.next.len()
                } else {
                    0
                };
                order.advance(index);
            } else if self.repeat == "all" {
                order.rewind();
            } else {
                return None;
            }
        }
        Some(order)
    }

    /// The song after this one starts by itself (it ended, failed or kept stalling): shown at once, loaded next.
    /// Core 3.5.0 (code check N0955): a song that failed or kept stalling moves on without repeat-one choosing it again;
    /// with nothing after it, playback stops (the dead audio goes) instead of staying "playing" and retrying forever.
    fn skip_broken(&mut self) -> Option<Tick> {
        if let Some(request) = self.advance(false) { return Some(Tick::Load(request)); }
        crate::log::info("[core:music] YouTube Music: nothing after the song that stopped; playback stopped");
        self.audio = None;
        self.auto_advance = false;
        self.core.reloads = 0;
        self.core.notice = Some(("Playback stopped: the last song wouldn't play".into(), Instant::now()));
        None
    }

    fn advance(&mut self, automatic: bool) -> Option<TrackRequest> {
        let order = self.next_order(automatic)?;
        let generation = self.reserve();
        self.audio = None;
        self.order = order.clone();
        Some((order, generation))
    }

    fn change(
        &mut self,
        change: YouTubePlayerChange,
    ) -> Result<Option<TrackRequest>, &'static str> {
        if let Some(volume) = change.volume.filter(|n| n.is_finite()) {
            self.volume = volume.clamp(0., 1.);
            crate::music_volume::save(&self.volume_path, self.volume);
            if let Some(audio) = &self.audio {
                audio.volume(self.volume * self.preview_gain);
            }
        }
        if let Some(shuffle) = change.shuffle {
            if shuffle != self.shuffle { self.core.lined_up = None; }
            self.shuffle = shuffle;
        }
        if let Some(repeat) = change.repeat {
            if !matches!(repeat.as_str(), "off" | "one" | "all") {
                return Err("youtube-music-content");
            }
            if repeat == "one" { self.core.lined_up = None; }
            self.repeat = repeat;
        }
        if let Some(position) = change.position {
            let Some(audio) = &self.audio else {
                return Ok(None);
            };
            let length = audio.length();
            if !position.is_finite() || position < 0. || length <= 0. {
                return Err("youtube-music-content");
            }
            let target = position.min((length - 0.05).max(0.));
            let seek = (target, audio.playing());
            let generation = self.reserve();
            self.seek = Some(seek);
            return Ok(Some((self.order.clone(), generation)));
        }
        let Some(action) = change.action.as_deref() else {
            return Ok(None);
        };
        if action == "pause" || (action == "toggle" && (self.audio.as_ref().is_some_and(native::Audio::playing) || self.audio.is_none() && self.pending)) {
            self.invalidate();
            self.press = None;
            self.auto_advance = false;
            if let Some(audio) = &self.audio {
                audio.pause();
            }
            return Ok(None);
        }
        // Core 2.4.0: Next and Previous answer while a song is still on its way too (each moves on from the song shown).
        match action {
            "next" => {
                self.core.failures = 0;
                return Ok(self.next_order(false).and_then(|order| self.go(order)));
            }
            "previous" => {
                if self.order.current.is_none() { return Ok(None); }
                let mut order = self.order.clone();
                if self.audio.as_ref().is_none_or(|audio| audio.elapsed() < 3.) {
                    order.previous();
                }
                return Ok(self.go(order));
            }
            _ => {}
        }
        if self.audio.is_none() {
            // Paused while the song was still on its way: Play loads it.
            if matches!(action, "toggle" | "play") && self.order.current.is_some() && !self.pending {
                let id = self.order.current.as_ref().map(entry_id).unwrap_or_default();
                self.mark_press(&id, crate::eternal::ytm_prefetch::ready_for(&id));
                let generation = self.reserve();
                return Ok(Some((self.order.clone(), generation)));
            }
            return Ok(None);
        }
        let Some(audio) = &self.audio else { return Ok(None) };
        match action {
            "toggle" | "play" if audio.ended() => Ok(Some((self.order.clone(), self.reserve()))),
            "toggle" | "play" => {
                audio.play();
                self.auto_advance = true;
                self.core.still_since = None;
                Ok(None)
            }
            _ => Err("youtube-music-content"),
        }
    }

    fn snapshot(&mut self) -> Result<Option<Value>, &'static str> {
        // Core 2.0.0: a song that failed no longer breaks the answer (the widget kept its last state and its
        // buttons did nothing); the player skips it and the card shows a short notice.
        // Core 2.4.0: the song a press goes to shows at once, before it opens (`loading`), with its own title and art.
        let Some(current) = self.order.current.as_ref() else {
            return Ok(None);
        };
        let audio = self.audio.as_ref();
        let id = entry_id(current);
        let notice = self.core.notice.as_ref().filter(|(_, at)| at.elapsed() < Duration::from_secs(6)).map(|(text, _)| text.clone());
        let title = if current.title.is_empty() { audio.map(|audio| audio.title.as_str()).unwrap_or("") } else { current.title.as_str() };
        let length = audio.map(native::Audio::length).filter(|value| *value > 0.).or(current.seconds).unwrap_or(0.);
        let upload = current.upload || crate::eternal::ytm_prefetch::is_upload(&id);
        Ok(Some(serde_json::json!({
            "id": current.id, "videoId": id, "title": title,
            "artist":current.artist.as_deref().unwrap_or(""),"album":null,"cover":current.art,
            "duration":length,"elapsed":audio.map_or(0., native::Audio::elapsed),"volume":self.volume,
            "playing":audio.is_some_and(native::Audio::playing) || self.pending,
            "shuffle":self.shuffle,"repeat":self.repeat,"canShuffle":true,"canRepeat":true,
            "notice": notice, "loading": self.pending, "upNext": self.order.next.len(), "upload": upload
        })))
    }
}

/// The signed-in page is there to be asked.
#[cfg(windows)]
pub(crate) fn page_open(app: &tauri::AppHandle) -> bool {
    app.get_webview_window(CATALOG_WINDOW).and_then(|window| window.url().ok()).is_some_and(|url| url.origin().ascii_serialization() == ORIGIN)
}

/// Core: Aster 1.2 reads the account's cookies here for its TV route (youtube_account.rs). In Core the sign-in never
/// leaves YouTube Music's page (src/eternal/music/noCookies.test.mjs), so that route has none and stays off.
pub(crate) async fn account_cookies(_app: &tauri::AppHandle) -> Option<Vec<(String, String)>> { None }

/// The service's own player, asked from inside the signed-in page for the audio of one track (see
/// youtube_music_player.js). Nothing when the page is not open or does not answer.
#[cfg(windows)]
pub(crate) async fn page_player(app: &tauri::AppHandle, id: &str, timestamp: u64) -> Option<Value> {
    static SERIAL: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let window = app.get_webview_window(CATALOG_WINDOW)?;
    if window.url().ok()?.origin().ascii_serialization() != ORIGIN { return None; }
    let key = SERIAL.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let id = serde_json::to_string(id).ok()?;
    let start = format!("(() => {{ const jobs = (window.__asterPlayer ??= {{}}); jobs.k{key} = null; ({ASK_PLAYER})({id}, {timestamp}).then((value) => {{ jobs.k{key} = value; }}, () => {{ jobs.k{key} = {{ failed: 'error' }}; }}); return true; }})()");
    let read = format!("(() => {{ const value = window.__asterPlayer?.k{key}; if (!value) return null; delete window.__asterPlayer.k{key}; return value; }})()");
    tauri::async_runtime::spawn_blocking(move || {
        let evaluate = |script: &str| {
            let (tx, rx) = std::sync::mpsc::channel();
            window.eval_with_callback(script, move |json| { let _ = tx.send(serde_json::from_str::<Value>(&json).ok()); }).ok()?;
            rx.recv_timeout(Duration::from_secs(2)).ok().flatten()
        };
        if evaluate(&start)? != Value::Bool(true) { return None; }
        let until = Instant::now() + Duration::from_secs(4);
        while Instant::now() < until {
            std::thread::sleep(Duration::from_millis(40));
            let Some(value) = evaluate(&read).filter(|value| !value.is_null()) else { continue };
            return Some(value);
        }
        None
    }).await.ok().flatten()
}

#[cfg(not(windows))]
pub(crate) fn page_open(_app: &tauri::AppHandle) -> bool { false }
#[cfg(not(windows))]
pub(crate) async fn page_player(_app: &tauri::AppHandle, _id: &str, _timestamp: u64) -> Option<serde_json::Value> { None }

#[cfg(windows)]
static CORE_APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();

/// Core 2.0.0: decodes the next song behind the one playing, so it starts the moment this one ends.
#[cfg(windows)]
async fn line_up(app: tauri::AppHandle, state: Arc<Mutex<Player>>, order: youtube_music_order::Order, id: String, generation: u64) {
    let source = crate::eternal::ytm_prefetch::source(app.clone(), id.clone()).await;
    let audio = match source {
        Ok(crate::eternal::ytm_prefetch::Source::Stream(media)) => {
            let host = app.clone();
            tauri::async_runtime::spawn_blocking(move || native::Audio::open_next(&host, media)).await.ok().and_then(Result::ok)
        }
        _ => None, // it is looked up (and skipped if it won't play) on its turn
    };
    let Ok(mut player) = state.lock() else { return };
    player.core.lining_up = false;
    if player.generation != generation || player.pending { return; }
    // N0948: not kept when repeat is now one, or the song is no longer the one that comes next.
    let still_next = player.repeat != "one" && player.peek_next().and_then(|next| next.current.map(|entry| entry.id))
        == order.current.as_ref().map(|entry| entry.id.clone());
    if !still_next { return; }
    if let Some(audio) = audio { player.core.lined_up = Some((order, audio)); }
}

/// Core 2.0.0: more songs from YouTube Music's Up next, after the last one queued (a picked song carries on as a
/// radio, as in YouTube Music and Awesome Mix).
#[cfg(windows)]
/// A new radio session number (N0949).
fn next_radio_session() -> u64 {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

#[cfg(windows)]
async fn continue_radio(app: tauri::AppHandle, state: Arc<Mutex<Player>>, seed: String, list: String, exclude: Vec<String>, session: u64) {
    let mut answer = crate::eternal::ytm_page::up_next(&app, &seed, &list).await;
    // Nothing new from that list: the last song's own radio.
    let own = format!("RDAMVM{seed}");
    let fresh = |tracks: &[crate::eternal::ytm_page::NextTrack]| tracks.iter().any(|track| !track.episode && !exclude.contains(&track.id));
    if list != own && !answer.as_ref().is_ok_and(|(tracks, _)| fresh(tracks.as_slice())) {
        answer = crate::eternal::ytm_page::up_next(&app, &seed, &own).await;
    }
    let Ok(mut player) = state.lock() else { return };
    // N0949: the queue it was asked for is gone (another song, album, upload or episode opened, or a reset): nothing is
    // touched; that queue's own state is already fresh.
    if player.core.radio_session != session || !player.core.radio { return; }
    player.core.radio_busy = false;
    let Ok((tracks, returned)) = answer else { player.core.radio_misses += 1; return };
    let mut seen: std::collections::HashSet<String> = exclude.into_iter().collect();
    let mut added = 0;
    for track in tracks {
        if track.episode || !seen.insert(track.id.clone()) || crate::eternal::ytm_prefetch::unplayable(&track.id).is_some() { continue; }
        player.core.radio_count += 1;
        let number = player.core.radio_count;
        player.order.next.push(youtube_music_order::Entry {
            id: format!("{}:radio{number}", track.id), uri: format!("/watch?v={}", track.id), title: track.title,
            artist: track.artist, art: track.art, can_remove: true, seconds: None, upload: false,
        });
        added += 1;
    }
    if added == 0 { player.core.radio_misses += 1; } else { player.core.radio_misses = 0; }
    if !returned.is_empty() { player.core.radio_list = returned; }
    // Keep the queue a sensible length.
    if player.order.next.len() > 400 { player.order.next.truncate(400); }
}

#[cfg(windows)]
async fn load_order(
    app: tauri::AppHandle,
    state: Arc<Mutex<Player>>,
    order: youtube_music_order::Order,
    generation: u64,
) -> Result<(), &'static str> {
    let _ = CORE_APP.set(app.clone());
    // Core 2.0.0: a song that won't play is skipped (up to five in a row) instead of leaving the player silent.
    let mut order = order;
    let mut skipped = 0;
    // Core 2.4.0: an address refused at its first byte gets one fresh lookup before the song is skipped.
    let mut fresh_tried = false;
    let result: Result<Option<native::Audio>, &'static str> = loop {
        let attempt: Result<Option<native::Audio>, &'static str> = async {
            let current = order.current.as_ref().ok_or("youtube-music-content")?;
            let url = content_url(&current.uri).ok_or("youtube-music-content")?;
            let (volume, offset, mut cancel) = {
                let player = state.lock().map_err(|_| "youtube-music-content")?;
                if player.generation != generation { return Ok(None); }
                (player.volume * player.preview_gain, player.seek.map_or(0., |s| s.0), player.cancel.subscribe())
            };
            let id = video_id(&url)?;
            let source = tokio::select! {
                biased;
                _ = cancel.wait_for(|value| *value) => return Ok(None),
                result = crate::eternal::ytm_prefetch::source(app.clone(), id.clone()) => result.map_err(|error| {
                    crate::log::info(&format!("[core] YouTube Music: {id} won't play ({})", error.chars().take(160).collect::<String>()));
                    "youtube-music-content"
                })?,
            };
            let host = app.clone();
            let audio = tauri::async_runtime::spawn_blocking(move || match source {
                crate::eternal::ytm_prefetch::Source::Stream(media) => native::Audio::open(&host, media, volume, offset, Some(cancel)),
            })
            .await
            .map_err(|_| "youtube-music-content")??;
            Ok(Some(audio))
        }
        .await;
        match attempt {
            Err(error) if error == native::ADDRESS_REFUSED && !fresh_tried => {
                fresh_tried = true;
                let current = order.current.as_ref().map(entry_id).unwrap_or_default();
                crate::eternal::ytm_prefetch::forget_addresses(&format!("{current}'s address was refused at its first byte"), true);
                crate::youtube_audio::forget_stream(&current); // Core 3.3.0: Aster's fast routes leave this song's address too
                if state.lock().map_or(true, |player| player.generation != generation) { return Ok(()); }
            }
            Err(error) if skipped < 5 => {
                let current = order.current.as_ref().map(entry_id).unwrap_or_default();
                crate::eternal::ytm_prefetch::invalidate(&current);
                let Ok(mut player) = state.lock() else { break Err(error) };
                if player.generation != generation { return Ok(()); }
                if player.order.next.is_empty() { break Err(error); }
                player.core.notice = Some(("Skipped a song that wouldn't play".into(), Instant::now()));
                player.seek = None;
                // 2.4.0: the song it skips to shows at once (the player's queue is the one the screens see).
                player.order.advance(0);
                order = player.order.clone();
                player.publish(true);
                drop(player);
                skipped += 1;
            }
            other => break other,
        }
    };
    let _switch = crate::music_exclusive::SWITCH.lock().unwrap();
    let mut player = state.lock().map_err(|_| "youtube-music-content")?;
    if player.generation != generation {
        return Ok(());
    }
    player.pending = false;
    let _ = order; // 2.4.0: the queue shown is the player's own (edits made while the song opened are kept)
    let result = result.inspect_err(|_| player.publish(true));
    if let Some(audio) = result? {
        audio.volume(player.volume * player.preview_gain);
        player.audio = Some(audio);
        let play = player.seek.take().is_none_or(|s| s.1);
        if play {
            player.audio.as_ref().unwrap().play();
            crate::music_exclusive::youtube_started(&app);
        }
        player.auto_advance = play;
        player.core.still_since = None;
        player.after_start(); // 2.4.0: also makes the next four ready (ytm_prefetch::ahead)
        player.publish(true);
    }
    Ok(())
}

#[cfg(all(windows,test))]
mod cancellation_tests {
    use super::*;
    #[test]
    fn toggle_during_preroll_cancels_the_pending_source_without_cancelling_its_replacement() {
        let mut player = Player { audio: None, order: Default::default(), volume_path: PathBuf::new(),
            volume: 0., preview_gain: 1., shuffle: false, repeat: "off".into(), generation: 0, cancel: tokio::sync::watch::channel(false).0,
            pending: false, auto_advance: false, seek: None, core: CorePlayer::default(), press: None, events: Events::default() };
        let first = player.reserve();
        let old = player.cancel.subscribe();
        player.change(YouTubePlayerChange { action: Some("toggle".into()), ..Default::default() }).unwrap();
        assert!(*old.borrow());
        assert!(!player.pending);
        let next = player.reserve();
        let current = player.cancel.subscribe();
        assert_ne!(first,next);
        assert!(!*current.borrow());
        player.reset();
        assert!(*current.borrow());
    }

    fn song(id: &str, video: &str) -> YouTubeMusicItem {
        YouTubeMusicItem { id: id.into(), title: id.into(), section: None, description: None, background: None, portrait: None,
            subtitle: Some(format!("{id} artist")), art: Some(format!("https://example.invalid/{id}.jpg")), kind: "track".into(),
            path: format!("/watch?v={video}"), seconds: Some(200.), upload: None, more: None }
    }

    /// Core 2.4.0 (2.3.0 review, "Next"): the song a press goes to is what the player shows at once (2.3.0 kept the
    /// old title until the new song opened), and three presses in a row move three songs on with only the last loading.
    #[test]
    fn next_shows_the_new_song_at_once_and_three_presses_load_only_the_last() {
        let items = [song("A", "aaaaaaaaaaa"), song("B", "bbbbbbbbbbb"), song("C", "ccccccccccc"), song("D", "ddddddddddd")];
        let mut player = Player { audio: None, order: youtube_music_order::Order::start(&items, &items[0].path), volume_path: PathBuf::new(),
            volume: 1., preview_gain: 1., shuffle: false, repeat: "off".into(), generation: 0, cancel: tokio::sync::watch::channel(false).0,
            pending: false, auto_advance: true, seek: None, core: CorePlayer::default(), press: None, events: Events::default() };
        let next = || YouTubePlayerChange { action: Some("next".into()), ..Default::default() };
        let (order, first) = player.change(next()).unwrap().expect("a load");
        assert_eq!(order.current.as_ref().unwrap().id, "B");
        let shown = player.snapshot().unwrap().unwrap();
        assert_eq!(shown["title"], "B");
        assert_eq!(shown["artist"], "B artist");
        assert_eq!(shown["loading"], true);
        assert_eq!(shown["duration"], 200.);
        let cancel_first = player.cancel.subscribe();
        let (_, second) = player.change(next()).unwrap().unwrap();
        let (order, third) = player.change(next()).unwrap().unwrap();
        assert_eq!(order.current.as_ref().unwrap().id, "D");
        assert_eq!(player.snapshot().unwrap().unwrap()["title"], "D");
        assert!(*cancel_first.borrow(), "the earlier load is cancelled");
        assert!(first != second && second != third && player.generation == third, "only the last press's load counts");
        assert_eq!(player.press.as_ref().map(|press| press.id.as_str()), Some("ddddddddddd"));
        // Previous while D is on its way goes back to C, not to the start of D.
        let (order, _) = player.change(YouTubePlayerChange { action: Some("previous".into()), ..Default::default() }).unwrap().unwrap();
        assert_eq!(order.current.as_ref().unwrap().id, "C");
    }
}
