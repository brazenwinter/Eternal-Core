//! Core 2.4.0 (the owner's choice, 22 Dec: "Yes, I have Premium"): YouTube Music's own player, inside Core's
//! signed-in YouTube Music page (ytm_page.rs), is the one player for every YouTube Music song, upload and podcast
//! episode. Its own queue is Up next, so Core, the phone and the web share history and likes.
//!
//! - **Commands.** youtube_music.rs's `youtube_music_open`, `youtube_music_player` and `youtube_music_queue` (what
//!   every screen calls, Aster's included) come here first ([`open`], [`change`], [`queue`]). Each is sent into the
//!   page (ytm_player.js) as YouTube Music's own actions; the answer shows the change at once and the page's own event
//!   confirms it.
//! - **Events.** The page posts every change of its player and its queue through WebView2's message channel
//!   ([`hook`]); Core sends them on as `core:music`, the event every screen already follows. No poll: the page ticks
//!   the time once a second while a song plays.
//! - **Backup.** When the page fails to start a song twice in a row, or the page itself won't start, ordinary songs
//!   go to the older account-free player (youtube_music.rs's own player with yt-dlp, no account); it is logged
//!   ("[core:music] page player failed: …; using the backup player for ordinary songs") and the self-check shows it
//!   in amber. The page is tried again two minutes later, and at once for an upload. Uploads have no backup.
//! - **Awake.** While the page holds a song it is told it is on show (WebView2's own visibility switch) with a normal
//!   memory target, so WebView2 never slows or suspends it behind a game; the page reports if it ever was held back.
//!
//! - **Reads (2.5.0).** The 2.4.0 tour showed the page's messages never reaching Core (not one in a whole run), so
//!   Core no longer waits for them: it reads the page's state through eval (the path the library already proves,
//!   ytm_page.rs `evaluate`) twice a second while a song starts, once a second while one plays, and every 5 s while
//!   one is paused; each control is confirmed by a read 300 ms later. A start counts when the page plays the song or
//!   YouTube Music's other version of it. Messages, where they do arrive, are a speed-up. Both ends log their
//!   failures: whether the listener attached, the first message of each page load, ignored messages, and one line of
//!   the page's own state (with its last lines) at every give-up.
//!
//! The sign-in stays in the page: nothing here reads, copies, logs or passes on a cookie or token, and yt-dlp never
//! gets an account. What comes back from the page is what Core shows and plain words for the log.

use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicU8, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// The page side (installed by the page's init script on every load, ytm_page.rs).
pub(crate) const PLAYER: &str = include_str!("ytm_player.js");
const EVENT: &str = "core:music";
/// After the page failed, ordinary songs stay on the backup this long before the page is tried again.
const PAGE_AGAIN_AFTER: Duration = Duration::from_secs(120);
const START_LIMIT: Duration = Duration::from_secs(12);
/// An upload may start through its own address, a reload of the page.
const UPLOAD_START_LIMIT: Duration = Duration::from_secs(20);

// ---- The rules (pure, tested) ----

/// Who plays YouTube Music now.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) enum Mode {
    #[default]
    Page,
    /// The page failed (`reason`) at `since`; ordinary songs play on the backup player.
    Backup { since: Instant, reason: String },
}

#[derive(Debug, PartialEq)]
pub(crate) enum Route { Page, Backup }

/// Where a press plays: the page, except an ordinary song within two minutes of the page failing. An upload always
/// tries the page (it has no backup), and so does every song while the backup's own addresses are being refused
/// (2.5.0: the 2.4.0 tour's backup was refused at every first byte).
pub(crate) fn route(upload: bool, mode: &Mode, at: Instant, backup_refused: bool) -> Route {
    match mode {
        Mode::Backup { since, .. } if !upload && !backup_refused && at.saturating_duration_since(*since) < PAGE_AGAIN_AFTER => Route::Backup,
        _ => Route::Page,
    }
}

#[derive(Debug, PartialEq)]
pub(crate) enum AfterFailure { TryAgain, Backup, NoBackup }

/// After `failures` failed starts in a row: once is tried again; twice, an ordinary song goes to the backup player and
/// an upload stops there (it has no backup).
pub(crate) fn after_failure(failures: u32, upload: bool) -> AfterFailure {
    if failures < 2 { AfterFailure::TryAgain } else if upload { AfterFailure::NoBackup } else { AfterFailure::Backup }
}

/// The log line for one press (from the press to the page reporting playback).
pub(crate) fn press_line(ms: u128, what: &str, id: &str, how: &str) -> String {
    format!("[core:music] press to sound: {ms} ms, page player ({what} {id}{})", if how.is_empty() { String::new() } else { format!(", {how}") })
}

/// Core 4.0.0 (tour 12): a press line with what was asked; a different song says so plainly. Pure.
pub(crate) fn asked_line(line: &str, asked: &str, played: &str) -> String {
    if asked == played { format!("{line}; asked {asked}, plays {played}") }
    else { format!("{line}; asked {asked}, plays {played} (another id: the song's other version, or not the song asked for)") }
}

/// How a start was heard (2.5.0): Core read it from the page, or the page's own message reached Core.
pub(crate) const BY_READ: &str = "read from the page";
pub(crate) const BY_MESSAGE: &str = "through its own message";

/// The parts of a press line's "how", joined.
pub(crate) fn joined(parts: &[&str]) -> String {
    parts.iter().filter(|part| !part.is_empty()).copied().collect::<Vec<_>>().join(", ")
}

/// How often Core reads the page (2.5.0): twice a second while a song starts, once a second while one plays, every
/// 5 s while one is loaded but paused, and not at all when the page holds nothing.
pub(crate) fn read_pace(starting: bool, playing: bool, loaded: bool) -> Option<Duration> {
    if starting { Some(Duration::from_millis(500)) }
    else if playing { Some(Duration::from_secs(1)) }
    else if loaded { Some(Duration::from_secs(5)) }
    else { None }
}

/// Whether a read shows the asked song under way after all (2.5.0): the page plays it, its other version, or a new
/// song since the press (YouTube Music may hand back another id for the same song).
pub(crate) fn read_shows_start(read: &Value, asked: &str) -> bool {
    let id = read["id"].as_str().unwrap_or_default();
    if read["code"].as_i64() != Some(1) || id.is_empty() { return false; }
    id == asked || read["twin"].as_bool() == Some(true) || read["from"].as_str().is_some_and(|from| from != id) || read["from"].is_null()
}

fn player_state(code: i64) -> &'static str {
    match code { -2 => "no player", -1 => "not started", 0 => "ended", 1 => "playing", 2 => "paused", 3 => "buffering", 5 => "cued", _ => "unknown" }
}

/// One line of the page's own state when a try gives up (2.5.0), from a read (None: the page didn't answer one).
pub(crate) fn give_up_line(read: Option<&Value>, asked: &str) -> String {
    let yes = |value: &Value| if value.as_bool() == Some(true) { "yes" } else { "no" };
    let Some(read) = read else { return "[core:music] page at give-up: the page didn't answer a read".into() };
    if read["missing"].as_bool() == Some(true) { return "[core:music] page at give-up: driver no (Core's driver isn't in the page)".into(); }
    if let Some(error) = read["error"].as_str() { return format!("[core:music] page at give-up: the read failed ({})", error.chars().take(80).collect::<String>()); }
    let code = read["code"].as_i64().unwrap_or(-2);
    let id = read["id"].as_str().unwrap_or_default();
    let asked_line = if id == asked { "yes".to_owned() }
        else if id.is_empty() { "no (nothing loaded)".to_owned() }
        else if read["twin"].as_bool() == Some(true) { format!("no (counterpart {id})") }
        else { format!("no (playing {id})") };
    format!("[core:music] page at give-up: driver {}, player {}, video {}, state {}({code}), playing id is the one asked: {asked_line}, hidden: {}, posts {} sent / {} failed{}, ticks {}, reloads {}",
        yes(&read["installed"]), yes(&read["player"]), yes(&read["video"]), player_state(code), yes(&read["hidden"]),
        read["sent"].as_u64().unwrap_or(0), read["failedPosts"].as_u64().unwrap_or(0),
        read["postError"].as_str().filter(|error| !error.is_empty()).map(|error| format!(" ({})", error.chars().take(60).collect::<String>())).unwrap_or_default(),
        yes(&read["ticks"]), read["reloads"].as_u64().unwrap_or(0))
}

/// Why the page's messages don't reach Core, from reads before and after a ping (2.5.0, the self-check).
pub(crate) fn messages_verdict(before: Option<&Value>, after: Option<&Value>, listening: u8) -> String {
    let Some(after) = after else { return "the page didn't answer a read either".into() };
    let failed = |read: Option<&Value>| read.and_then(|read| read["failedPosts"].as_u64()).unwrap_or(0);
    let sent = |read: Option<&Value>| read.and_then(|read| read["sent"].as_u64()).unwrap_or(0);
    if failed(Some(after)) > failed(before) {
        let error = after["postError"].as_str().unwrap_or_default();
        return format!("the page can't send{}; Core follows it by reading the page", if error.is_empty() { String::new() } else { format!(" ({error})") });
    }
    let listener = match listening { 1 => "attached", 2 => "couldn't attach", _ => "not known" };
    if sent(Some(after)) > sent(before) {
        return format!("the page sends, but Core doesn't hear it (listener {listener}); Core follows it by reading the page");
    }
    format!("the page sent nothing (listener {listener}); Core follows it by reading the page")
}

/// A kind of failure logged at most once a minute, with how many were left out (2.5.0: the 2.4.0 tour's log had the
/// backup's refusals two or three times a second).
#[derive(Default)]
pub(crate) struct Quiet { logged: Option<Instant>, left_out: u32, last: Option<Instant> }

impl Quiet {
    /// One at `at`: Some(left out since the last line) when it's to be logged now.
    pub(crate) fn note(&mut self, at: Instant) -> Option<u32> {
        self.last = Some(at);
        if self.logged.is_some_and(|logged| at.saturating_duration_since(logged) < Duration::from_secs(60)) {
            self.left_out += 1;
            return None;
        }
        self.logged = Some(at);
        Some(std::mem::take(&mut self.left_out))
    }
    /// Whether one came within `within` of `at`.
    pub(crate) fn lately(&self, at: Instant, within: Duration) -> bool { self.last.is_some_and(|last| at.saturating_duration_since(last) < within) }
}

static REFUSALS: LazyLock<Mutex<Quiet>> = LazyLock::new(Default::default);

/// The backup player's address was refused (ytm_native.rs): logged once a minute at most.
pub(crate) fn backup_refused(line: &str) {
    let left_out = REFUSALS.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).note(Instant::now());
    if let Some(left_out) = left_out {
        crate::log::warn(&format!("{line}{}", if left_out > 0 { format!(" ({left_out} more refusals in the last minute)") } else { String::new() }));
    }
}

/// Whether the backup's addresses were refused in the last 10 minutes: songs then never go to it.
pub(crate) fn backup_refused_lately() -> bool {
    REFUSALS.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).lately(Instant::now(), Duration::from_secs(600))
}

/// The log line when the page player gives way to the backup.
pub(crate) fn backup_line(reason: &str) -> String {
    format!("[core:music] page player failed: {reason}; using the backup player for ordinary songs")
}

fn way_name(way: &str) -> &'static str {
    match way {
        "here" => "already in YouTube Music's player",
        "queue" => "through YouTube Music's own queue",
        "address" => "through the song's own page",
        _ => "",
    }
}

fn good_video(id: &str) -> bool { id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') }

/// The song id in a YouTube Music path (/watch?v=…).
pub(crate) fn video_in(path: &str) -> Option<String> {
    let query = path.strip_prefix("/watch?")?;
    let mut ids = query.split('&').filter_map(|pair| pair.strip_prefix("v="));
    let id = ids.next()?;
    (ids.next().is_none() && good_video(id)).then(|| id.to_owned())
}

/// Core's list (youtube_music.rs's YouTubeMusicItem, as JSON) as the page's: id, title, artist, art, length, upload.
/// The chosen song is always in it.
pub(crate) fn songs_from(list: &Value, chosen: &str) -> (Vec<Value>, usize) {
    let mut songs: Vec<Value> = list.as_array().into_iter().flatten().filter_map(|item| {
        let path = item["path"].as_str().unwrap_or_default();
        let id = video_in(path).or_else(|| item["id"].as_str().filter(|id| good_video(id)).map(str::to_owned))?;
        if !matches!(item["kind"].as_str(), None | Some("track" | "song" | "episode")) { return None; }
        Some(json!({ "id": id, "title": item["title"].as_str().unwrap_or_default().chars().take(240).collect::<String>(),
            "artist": item["subtitle"].as_str().or(item["artist"].as_str()), "art": item["art"].as_str().filter(|art| art.starts_with("https://")),
            "seconds": item["seconds"].as_f64(), "upload": item["upload"].as_bool().unwrap_or(false) || crate::eternal::ytm_prefetch::is_upload(&id) }))
    }).take(20_000).collect();
    let index = match songs.iter().position(|song| song["id"].as_str() == Some(chosen)) {
        Some(index) => index,
        None => {
            songs = vec![json!({ "id": chosen, "title": "", "upload": crate::eternal::ytm_prefetch::is_upload(chosen) })];
            0
        }
    };
    (songs, index)
}

fn entry_of(song: &Value) -> Value {
    let id = song["id"].as_str().unwrap_or_default();
    json!({ "id": format!("{id}#0"), "uri": format!("/watch?v={id}"), "title": song["title"], "artist": song["artist"], "art": song["art"],
        "canRemove": true, "seconds": song["seconds"], "upload": song["upload"] })
}

/// What plays after a change, shown before the page confirms it (the page's event follows). Pure.
pub(crate) fn optimistic_now(now: &Value, queue: &Value, change: &Value) -> Value {
    if now.is_null() { return Value::Null; }
    let mut now = now.clone();
    if let Some(volume) = change["volume"].as_f64().filter(|value| value.is_finite()) { now["volume"] = json!(volume.clamp(0., 1.)); }
    if let Some(on) = change["shuffle"].as_bool() { now["shuffle"] = json!(on); }
    if let Some(mode) = change["repeat"].as_str().filter(|mode| matches!(*mode, "off" | "all" | "one")) { now["repeat"] = json!(mode); }
    if let Some(at) = change["position"].as_f64().filter(|value| value.is_finite() && *value >= 0.) { now["elapsed"] = json!(at); }
    match change["action"].as_str() {
        Some("play") => { now["playing"] = json!(true); now["elsewhere"] = json!(false); now["notice"] = Value::Null; }
        Some("pause") => now["playing"] = json!(false),
        Some("toggle") => {
            let playing = now["playing"].as_bool() == Some(true) && now["elsewhere"].as_bool() != Some(true);
            now["playing"] = json!(!playing);
            if !playing { now["elsewhere"] = json!(false); now["notice"] = Value::Null; }
        }
        Some("next") if now["repeat"].as_str() != Some("one") => {
            if let Some(next) = queue["next"].as_array().and_then(|next| next.first()) {
                let video = next["uri"].as_str().and_then(|uri| uri.strip_prefix("/watch?v=")).unwrap_or_default();
                for (to, from) in [("title", "title"), ("artist", "artist"), ("album", "album"), ("cover", "art"), ("upload", "upload"), ("albumId", "albumId"), ("artistId", "artistId")] { now[to] = next[from].clone(); }
                now["id"] = next["id"].clone();
                now["videoId"] = json!(video);
                now["elapsed"] = json!(0.);
                now["duration"] = json!(next["seconds"].as_f64().unwrap_or(0.));
                now["loading"] = json!(true);
                now["playing"] = json!(true);
            }
        }
        _ => {}
    }
    now
}

/// Up next after a change, shown before the page confirms it (the same steps as queueOps.ts). Pure.
pub(crate) fn optimistic_queue(queue: &Value, change: &Value) -> Value {
    if queue.is_null() { return Value::Null; }
    let mut queue = queue.clone();
    let mut next: Vec<Value> = queue["next"].as_array().cloned().unwrap_or_default();
    let action = change["action"].as_str().unwrap_or_default();
    if matches!(action, "next" | "add") {
        let entry = change["entry"].clone();
        let video = change["uri"].as_str().and_then(video_in).unwrap_or_default();
        let shown = json!({ "id": format!("{video}#new"), "uri": format!("/watch?v={video}"), "title": entry["title"], "artist": entry["artist"],
            "art": entry["art"], "canRemove": true, "seconds": entry["seconds"], "upload": entry["upload"] });
        if action == "next" { next.insert(0, shown); } else { next.push(shown); }
    } else if let Some(at) = next.iter().position(|entry| entry["id"] == change["id"]) {
        match action {
            "remove" => { next.remove(at); }
            "jump" => { queue["current"] = next[at].clone(); next.drain(..=at); }
            "move" => {
                let moved = next.remove(at);
                let to = change["to"].as_u64().unwrap_or(0).min(next.len() as u64) as usize;
                next.insert(to, moved);
            }
            _ => {}
        }
    }
    queue["next"] = Value::Array(next);
    queue
}

// ---- State ----

struct Press { at: Instant, from: Option<String>, target: Option<String>, what: &'static str, by_start: bool,
    /// The page's messages heard before the press, and whether "followed by reading" was logged for it (2.5.0).
    messages: u64, followed: bool }

impl Press {
    fn new(from: Option<String>, target: Option<String>, what: &'static str, by_start: bool) -> Self {
        Press { at: Instant::now(), from, target, what, by_start, messages: MESSAGES.load(Ordering::Acquire), followed: false }
    }
}

#[derive(Default)]
struct State {
    mode: Mode,
    failures: u32,
    /// What the page said last (Null: nothing), and Up next.
    now: Value,
    queue: Value,
    press: Option<Press>,
    playing: bool,
    checking: bool,
    hidden: bool,
    /// A line of Core's own for the player card (the page failed on an upload), and until when.
    notice: Option<(String, Instant)>,
    gaps: VecDeque<u64>,
    said: HashMap<&'static str, Instant>,
    /// Up next as Core last read it (the page sends the queue on a read only when it differs).
    qsig: String,
    /// When Core last sent what plays to the screens, and the time it said (reads send only changes).
    sent: Option<(Instant, f64)>,
    /// 3.1.0 (U1): the song whose picture's source was logged last (once per song).
    art_logged: String,
    /// 3.1.0 (U4): the song whose radio Core logged last.
    radio_logged: String,
    /// 3.2.0 (M1): the way the page's last Next or Previous went ("queue", "navigation" …), as its reads say, and the
    /// last step line written to the log (once each).
    step_way: String,
    step_logged: String,
}

static STATE: LazyLock<Mutex<State>> = LazyLock::new(Default::default);
/// Each press's number: a newer press supersedes an older one still waiting.
static TOKEN: AtomicU64 = AtomicU64::new(0);
/// The backup player is the one in use (its own events go to the screens then, the page's don't).
static BACKUP: AtomicBool = AtomicBool::new(false);
/// WebView2's browser process for the page (the visualiser reads its sound).
static BROWSER: AtomicU32 = AtomicU32::new(0);

#[derive(Clone, Default)]
struct Signal { started: Option<u64>, failed: Option<(u64, String)>, gaps: u64, playing: Option<String>, pong: u64 }

/// 2.5.0: the page's messages heard since Core started, page loads (WebView2's own load events), the load whose
/// first message was logged, whether the listener attached (0 not yet, 1 yes, 2 no), the self-check's pings, how
/// many starts are waiting (they read the page themselves), and whether the reader runs.
static MESSAGES: AtomicU64 = AtomicU64::new(0);
static LOADS: AtomicU64 = AtomicU64::new(0);
static HEARD_LOAD: AtomicU64 = AtomicU64::new(u64::MAX);
static LISTENING: AtomicU8 = AtomicU8::new(0);
static PINGS: AtomicU64 = AtomicU64::new(0);
static STARTING: AtomicU32 = AtomicU32::new(0);
static READER: AtomicBool = AtomicBool::new(false);
static SIGNAL: LazyLock<tokio::sync::watch::Sender<Signal>> = LazyLock::new(|| tokio::sync::watch::channel(Signal::default()).0);

fn lock() -> std::sync::MutexGuard<'static, State> { STATE.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) }

/// Whether the backup player is in use (youtube_music.rs sends its events only then).
pub(crate) fn backup_in_use() -> bool { BACKUP.load(Ordering::Acquire) }

/// The backup player's state for the self-check: in use, why, and since how long.
pub(crate) fn backup_state() -> (bool, Option<(String, Duration)>) {
    let mode = lock().mode.clone();
    (backup_in_use(), match mode { Mode::Backup { since, reason } => Some((reason, since.elapsed())), Mode::Page => None })
}

/// The page's browser process while it plays (the visualiser's source), else None.
/// 3.1.0 (A8, stalls on Music and in the Control Center): the visualiser asks this 30 times a second through a
/// command that runs on the main thread, so it never waits for the player's state: when a read or a press holds
/// it, the answer of the last look stands.
pub(crate) fn audio_process() -> Option<u32> {
    let pid = BROWSER.load(Ordering::Acquire);
    if pid == 0 || backup_in_use() { return None; }
    let holds = match STATE.try_lock() {
        Ok(state) => { let holds = !state.now.is_null(); HOLDS.store(holds, Ordering::Release); holds }
        Err(std::sync::TryLockError::Poisoned(state)) => !state.into_inner().now.is_null(),
        Err(std::sync::TryLockError::WouldBlock) => HOLDS.load(Ordering::Acquire),
    };
    holds.then_some(pid)
}
/// Whether the page held a song at the last look (audio_process's answer while the state is busy).
static HOLDS: AtomicBool = AtomicBool::new(false);

/// The gaps between songs measured lately (ms), newest last.
pub(crate) fn gaps() -> Vec<u64> { lock().gaps.iter().copied().collect() }

/// A kind of log line at most once in `seconds`.
fn once_in(state: &mut State, kind: &'static str, seconds: u64) -> bool {
    let due = state.said.get(kind).is_none_or(|at| at.elapsed() >= Duration::from_secs(seconds));
    if due { state.said.insert(kind, Instant::now()); }
    due
}

/// Sends what plays (and Up next when given) to every screen: the page's word, with Core's own notice where one stands.
fn emit(app: &AppHandle, state: &State, queue: Option<&Value>) {
    if state.checking || backup_in_use() { return; }
    let mut now = state.now.clone();
    if let (false, Some((line, until))) = (now.is_null(), &state.notice) {
        if *until > Instant::now() && now["notice"].is_null() { now["notice"] = json!(line); }
    }
    let mut payload = serde_json::Map::new();
    payload.insert("now".into(), now);
    if let Some(queue) = queue { payload.insert("queue".into(), if state.now.is_null() { Value::Null } else { queue.clone() }); }
    let _ = app.emit(EVENT, Value::Object(payload));
}

/// The page told to stay on show (WebView2's visibility switch) with a normal memory target while it holds a song,
/// and to rest when it holds none.
fn awake(app: &AppHandle, on: bool) {
    crate::eternal::ytm_page::awake(app, on);
    #[cfg(windows)]
    if on {
        if let Some(window) = app.get_webview_window(crate::eternal::ytm_page::LABEL) {
            let _ = window.with_webview(|view| unsafe {
                use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL};
                use windows::core::Interface;
                if let Ok(core) = view.controller().CoreWebView2().and_then(|core| core.cast::<ICoreWebView2_19>()) {
                    let _ = core.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL);
                }
            });
        }
    }
}

/// Core 3.3.0 (his 3.2.0 tour P5, "music fade too abrupt"): Core's transient fade level for the page player, on top of
/// YouTube Music's own volume, which it never changes (ytm_player.js `gainTo`). music_exclusive.rs's
/// `music_preview_gain` sends it here as well as to the backup player, so Warp's fade and the game theme previews reach
/// the player that really plays. Logs the level sent at each quarter (and at 0 and 1), once each per fade.
pub(crate) fn page_gain(app: &AppHandle, gain: f64) -> bool {
    if !gain.is_finite() { return false; }
    let gain = gain.clamp(0., 1.);
    // About 16 times a second while a game takes its first frames: only the call, never the whole driver again (`run`).
    let sent = app.get_webview_window(crate::eternal::ytm_page::LABEL)
        .is_some_and(|window| window.eval(format!("window.__coreYtmPlayer?.run(\"control\", {{ action: \"gain\", value: {gain} }})")).is_ok());
    let quarter = gain_quarter(gain);
    if GAIN_SAID.swap(quarter, Ordering::AcqRel) != quarter {
        crate::log::info(&format!("[core:warp] music: level {gain:.2} {} the page player", if sent { "applied to" } else { "not sent (no page) to" }));
    }
    sent
}

/// The quarter a fade level falls in (0 to 4), for page_gain's log.
fn gain_quarter(gain: f64) -> u8 { (gain.clamp(0., 1.) * 4.).round() as u8 }

/// The last quarter page_gain logged (5: none yet).
static GAIN_SAID: AtomicU8 = AtomicU8::new(5);

/// Runs one of the page player's actions (fire and forget: the page's events answer). False when there's no page.
fn run(app: &AppHandle, name: &str, args: Value) -> bool {
    let Some(window) = app.get_webview_window(crate::eternal::ytm_page::LABEL) else { return false };
    let Ok(name) = serde_json::to_string(name) else { return false };
    window.eval(format!("(() => {{ if (!window.__coreYtmPlayer) {{ {PLAYER}; }} return window.__coreYtmPlayer?.run({name}, {args}); }})()")).is_ok()
}

// ---- The page's events ----

/// Listens to the page's messages (once per page window; ytm_page.rs calls this when it makes the window).
/// 2.5.0: every step's failure is logged ("page messages: listening" or why not), where 2.4.0 dropped both results.
pub(crate) fn hook(app: &AppHandle, window: &tauri::WebviewWindow) {
    ensure_reader(app);
    #[cfg(windows)]
    {
        let app = app.clone();
        let asked = window.with_webview(move |view| unsafe {
            use webview2_com::{take_pwstr, WebMessageReceivedEventHandler};
            use windows::core::PWSTR;
            let core = match view.controller().CoreWebView2() {
                Ok(core) => core,
                Err(error) => {
                    LISTENING.store(2, Ordering::Release);
                    crate::log::warn(&format!("[core:music] page messages: couldn't listen (no WebView2 page, {:#010x})", error.code().0 as u32));
                    return;
                }
            };
            let mut pid = 0u32;
            if core.BrowserProcessId(&mut pid).is_ok() { BROWSER.store(pid, Ordering::Release); }
            let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut source = PWSTR::null();
                if args.Source(&mut source).is_err() { ignored("an unreadable source"); return Ok(()); }
                let source = take_pwstr(source);
                let url = reqwest::Url::parse(&source);
                if !url.as_ref().is_ok_and(|url| url.scheme() == "https" && url.host_str() == Some("music.youtube.com")) {
                    // The host only: never the page's whole address.
                    ignored(url.ok().as_ref().and_then(|url| url.host_str()).unwrap_or("an unreadable address"));
                    return Ok(());
                }
                // 3.3.0 (N6): the page sends its messages as text (ytm_player.js `post`): an object failed the window's
                // first listener (Tauri's own, which reads text only), and WebView2 never passed it on to this one.
                // An object is still read, should an older driver send one.
                let mut raw = PWSTR::null();
                let text = if args.TryGetWebMessageAsString(&mut raw).is_ok() { Some(take_pwstr(raw)) } else { None };
                let raw = match text {
                    Some(text) => text,
                    None => {
                        let mut json = PWSTR::null();
                        if args.WebMessageAsJson(&mut json).is_err() { ignored("music.youtube.com, unreadable"); return Ok(()); }
                        take_pwstr(json)
                    }
                };
                if raw.len() > 512 * 1024 { ignored("music.youtube.com, too long"); return Ok(()); }
                if let Some(message) = page_message(&raw) { on_page(&app, message); }
                Ok(())
            }));
            let mut token = 0;
            match core.add_WebMessageReceived(&handler, &mut token) {
                Ok(()) => {
                    LISTENING.store(1, Ordering::Release);
                    crate::log::info("[core:music] page messages: listening");
                }
                Err(error) => {
                    LISTENING.store(2, Ordering::Release);
                    crate::log::warn(&format!("[core:music] page messages: couldn't listen ({:#010x})", error.code().0 as u32));
                }
            }
        });
        if let Err(error) = asked {
            LISTENING.store(2, Ordering::Release);
            crate::log::warn(&format!("[core:music] page messages: couldn't listen ({error})"));
        }
    }
    #[cfg(not(windows))]
    let _ = (app, window);
}

/// One of the page driver's messages from what WebView2 handed over (the text the page sent, or an object's JSON),
/// or None when it isn't one. 3.3.0 (N6).
pub(crate) fn page_message(raw: &str) -> Option<Value> {
    let message = serde_json::from_str::<Value>(raw).ok()?;
    let message = match message { Value::String(text) => serde_json::from_str::<Value>(&text).ok()?, other => other };
    (message["coreYtm"].as_i64() == Some(1)).then_some(message)
}

/// A message the Source check (or its reading) turned away: logged once a minute, by host only.
#[cfg(windows)]
fn ignored(from: &str) {
    if once_in(&mut lock(), "ignored", 60) {
        crate::log::warn(&format!("[core:music] page messages: one ignored (from {})", from.chars().take(80).collect::<String>()));
    }
}

/// WebView2's own load events for the page (ytm_page.rs): a load that brings no message in 10 s is logged.
pub(crate) fn page_load(_app: &AppHandle, finished: bool) {
    if !finished { LOADS.fetch_add(1, Ordering::AcqRel); return; }
    let load = LOADS.load(Ordering::Acquire);
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(10)).await;
        if LOADS.load(Ordering::Acquire) == load && HEARD_LOAD.load(Ordering::Acquire) != load {
            crate::log::warn(&format!("[core:music] page messages: none 10 s after the page loaded (listener {}); Core reads the page instead",
                match LISTENING.load(Ordering::Acquire) { 1 => "attached", 2 => "not attached", _ => "not known" }));
        }
    });
}

fn clip(value: &Value, size: usize) -> String { value.as_str().unwrap_or_default().chars().filter(|c| !c.is_control()).take(size).collect() }

/// One message from the page. Runs on WebView2's thread: quick, and never waits on the page.
fn on_page(app: &AppHandle, message: Value) {
    let kind = message["kind"].as_str().unwrap_or_default();
    MESSAGES.fetch_add(1, Ordering::AcqRel);
    let load = LOADS.load(Ordering::Acquire);
    if HEARD_LOAD.swap(load, Ordering::AcqRel) != load {
        crate::log::info(&format!("[core:music] page messages: first one this load ({})", kind.chars().take(20).collect::<String>()));
    }
    let mut state = lock();
    match kind {
        "state" => {
            let now = message["now"].clone();
            // Core 4.0.0 (code check N0289): a song that really didn't start keeps its card and its notice until the notice
            // runs out, from a message as from a read (apply_read).
            if now.is_null() && state.notice.as_ref().is_some_and(|(_, until)| *until > Instant::now()) && !state.now.is_null() { return; }
            let queue = message.get("queue").cloned();
            take_state(app, state, now, queue, BY_MESSAGE);
        }
        "started" => {
            let token = message["token"].as_u64().unwrap_or(0);
            let id = clip(&message["id"], 11);
            let asked = Some(clip(&message["asked"], 11)).filter(|asked| !asked.is_empty()).unwrap_or_else(|| id.clone());
            resolve_start(&mut state, &asked, &id, message["way"].as_str().unwrap_or_default(), BY_MESSAGE);
            drop(state);
            SIGNAL.send_modify(|signal| { if signal.started.is_none_or(|started| token > started) { signal.started = Some(token); } });
        }
        "radio" => radio_heard(&mut state, &message),
        // Core 4.0.0 (tour 13): a song ended and nothing started after it; the page plays the next one itself.
        "ended" => crate::log::info(&format!("[core:music] song ended: nothing started after {}; the page plays {} ({})", clip(&message["from"], 11),
            clip(&message["to"], 11), if message["way"].as_str() == Some("queue") { "next in YouTube Music's queue" } else { "next in Core's list" })),
        "pong" => {
            let n = message["n"].as_u64().unwrap_or(0);
            drop(state);
            SIGNAL.send_modify(|signal| { signal.pong = signal.pong.max(n); });
        }
        "failed" => {
            let token = message["token"].as_u64().unwrap_or(0);
            let reason = clip(&message["reason"], 160);
            drop(state);
            SIGNAL.send_modify(|signal| { signal.failed = Some((token, reason)); });
        }
        "gap" => {
            let ms = message["ms"].as_u64().unwrap_or(0);
            crate::log::info(&format!("[core:music] gap between songs: {ms} ms ({} to {})", clip(&message["from"], 11), clip(&message["to"], 11)));
            state.gaps.push_back(ms);
            while state.gaps.len() > 20 { state.gaps.pop_front(); }
            drop(state);
            SIGNAL.send_modify(|signal| { signal.gaps += 1; });
        }
        "ad" => {
            if message["on"].as_bool() == Some(true) {
                crate::log::warn(&format!("[core:music] an ad is playing in YouTube Music's page ({}); with Premium there should be none", clip(&message["id"], 11)));
            } else {
                crate::log::info("[core:music] the ad in YouTube Music's page ended");
            }
        }
        "elsewhere" => crate::log::info(if message["on"].as_bool() == Some(true) {
            "[core:music] YouTube Music paused: the account is playing on another device (Resume here takes it back)"
        } else { "[core:music] YouTube Music plays here again" }),
        "visibility" => {
            state.hidden = message["hidden"].as_bool() == Some(true);
            if state.hidden && state.playing {
                crate::log::warn("[core:music] the page says it's hidden while a song plays; WebView2 may slow it (Core keeps it on show while it plays)");
            }
        }
        "throttled" if once_in(&mut state, "throttled", 30) => crate::log::warn(&format!(
            "[core:music] the page's timers were held back {} ms (page hidden: {}); WebView2 slowed it", message["ms"].as_u64().unwrap_or(0),
            if message["hidden"].as_bool() == Some(true) { "yes" } else { "no" })),
        "paused" if once_in(&mut state, "paused", 30) => crate::log::warn(&format!(
            "[core:music] the page paused by itself; Core didn't ask (page hidden: {}, {})", if message["hidden"].as_bool() == Some(true) { "yes" } else { "no" },
            clip(&message["visibility"], 20))),
        "frozen" => crate::log::warn("[core:music] WebView2 froze YouTube Music's page; its song stopped for that reason"),
        "resumed" => crate::log::warn("[core:music] WebView2 let YouTube Music's page go again after freezing it; its song had stopped for that reason"),
        "error" => crate::log::warn(&format!("[core:music] YouTube Music's player reported error {} ({})", message["code"].as_i64().unwrap_or(0), clip(&message["id"], 11))),
        "log" => crate::log::info(&format!("[core:music] page: {}", clip(&message["text"], 300))),
        "hello" => crate::log::info(&format!("[core:music] YouTube Music's page player is ready (signed in: {}{})",
            if message["signedIn"].as_bool() == Some(true) { "yes" } else { "no" },
            if message["carrying"].as_bool() == Some(true) { "; carrying on with the song it was starting" } else { "" })),
        _ => {}
    }
}

/// What plays (and Up next when given), from a message or a read: a waiting Next/Previous/Up next press is resolved,
/// Core's other players stop when the page starts, a hiccup's backup gives way, and the screens are told.
fn take_state(app: &AppHandle, mut state: std::sync::MutexGuard<'static, State>, now: Value, queue: Option<Value>, how: &'static str) {
    // A press (Next, Previous, a song in Up next) is heard once a new song plays (its other version counts).
    let id = now["videoId"].as_str().map(str::to_owned);
    let heard = now["playing"].as_bool() == Some(true) && now["loading"].as_bool() != Some(true);
    if heard && how == BY_READ && id != state.press.as_ref().and_then(|press| press.from.clone()) { followed(&mut state); }
    let resolved = state.press.as_ref().filter(|press| !press.by_start).and_then(|press| {
        if heard && id.is_some() && id != press.from {
            let way = if press.what == "Up next" { String::new() } else { step_way_name(&state.step_way) };
            let line = press_line(press.at.elapsed().as_millis(), press.what, id.as_deref().unwrap_or_default(), &joined(&[way.as_str(), how]));
            // Core 4.0.0 (tour 12): each skip says what was asked and what plays.
            Some(Ok(match press.target.as_deref() { Some(asked) => asked_line(&line, asked, id.as_deref().unwrap_or_default()), None => line }))
        } else if press.at.elapsed() > Duration::from_secs(60) {
            Some(Err(format!("[core:music] press to sound: no new song 60 s after the press ({})", press.what)))
        } else { None }
    });
    if let Some(line) = resolved {
        match line { Ok(line) => crate::log::info(&line), Err(line) => crate::log::warn(&line) }
        state.press = None;
    }
    // The page started playing: Core's other players stop, as when the backup starts.
    if heard && !state.playing && !state.checking {
        let host = app.clone();
        tauri::async_runtime::spawn(async move {
            let _switch = crate::music_exclusive::SWITCH.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            crate::music_exclusive::youtube_started(&host);
        });
    }
    // 2.5.0: a good play clears Core's own notice ("didn't start").
    if heard { state.notice = None; }
    // 3.1.0 (U1): a read that brings no picture (or a lesser one) for the song Core already has one for keeps it.
    let mut now = now;
    keep_known(&state.now, &mut now);
    if let Some(line) = art_line(&mut state.art_logged, &now) { crate::log::info(&line); }
    let changed = how == BY_MESSAGE || queue.is_some() || worth_sending(&state.now, &now, state.sent.map(|(at, elapsed)| (at.elapsed().as_secs_f64(), elapsed)));
    state.playing = heard;
    if now.is_null() != state.now.is_null() && !state.checking { awake(app, !now.is_null()); }
    state.now = now;
    if let Some(queue) = &queue { state.queue = queue.clone(); }
    if !state.checking && heard {
        if backup_in_use() {
            // The page plays again (a song it was asked for, or the phone handed it back): the backup steps aside.
            crate::log::info("[core:music] the page player plays again; the backup player steps aside");
            BACKUP.store(false, Ordering::Release);
            let host = app.clone();
            tauri::async_runtime::spawn(async move { crate::youtube_music::pause_backup(&host); });
        } else if matches!(state.mode, Mode::Backup { .. }) {
            // 2.5.0: a hiccup chose the backup; the page plays, so ordinary songs go straight back to it.
            crate::log::info("[core:music] the page plays again; ordinary songs go back to it");
        }
        state.mode = Mode::Page;
    }
    if changed {
        state.sent = Some((Instant::now(), state.now["elapsed"].as_f64().unwrap_or(0.)));
        emit(app, &state, queue.as_ref());
    }
    drop(state);
    SIGNAL.send_modify(|signal| { signal.playing = if heard { id } else { None }; });
}

/// 3.1.0 (U1, "full player song art doesn't load"): what Core already knew about the same song stays when a read
/// brings less: the cover (none, or only the video thumbnail where Core had the song's own picture), and the album's
/// and artist's ids. Pure.
pub(crate) fn keep_known(old: &Value, new: &mut Value) {
    if !new.is_object() || !old.is_object() { return; }
    let same = |key: &str| old[key].as_str().is_some() && old[key] == new[key];
    if !same("videoId") { return; }
    let old_cover = old["cover"].as_str().filter(|url| !url.is_empty());
    let weak = new["cover"].as_str().is_none_or(|url| url.is_empty())
        || (new["artFrom"].as_str() == Some("thumbnail") && old["artFrom"].as_str() != Some("thumbnail"));
    if let (Some(cover), true) = (old_cover, weak) {
        new["cover"] = json!(cover);
        new["artFrom"] = json!("kept");
    }
    for key in ["albumId", "artistId", "album"] {
        if new[key].as_str().is_none_or(|value| value.is_empty()) && old[key].as_str().is_some_and(|value| !value.is_empty()) {
            new[key] = old[key].clone();
        }
    }
}

/// One line per song naming where its picture came from (page, kept, mediaSession, thumbnail, core, none); None when
/// this song's line was already written. Never the address itself.
pub(crate) fn art_line(logged: &mut String, now: &Value) -> Option<String> {
    let id = now["videoId"].as_str().filter(|id| good_video(id))?;
    if now["loading"].as_bool() == Some(true) || logged == id { return None; }
    let from = now["artFrom"].as_str().unwrap_or(if now["cover"].as_str().is_some() { "page" } else { "none" });
    *logged = id.to_owned();
    Some(format!("[core:music] art: {} ({id})", from.chars().filter(|c| c.is_ascii_alphabetic()).take(16).collect::<String>()))
}

/// Whether a read's state is worth sending to the screens (they move the time on by themselves): anything but the
/// time changed, or the time is more than 1.5 s off where the screens put it. `sent`: seconds since the last send,
/// and the time it said. Pure.
pub(crate) fn worth_sending(old: &Value, new: &Value, sent: Option<(f64, f64)>) -> bool {
    let without_time = |value: &Value| { let mut value = value.clone(); if value.is_object() { value["elapsed"] = Value::Null; } value };
    if without_time(old) != without_time(new) { return true; }
    let Some((since, elapsed)) = sent else { return true };
    let expected = if new["playing"].as_bool() == Some(true) && new["loading"].as_bool() != Some(true) { elapsed + since } else { elapsed };
    (new["elapsed"].as_f64().unwrap_or(0.) - expected).abs() > 1.5
}

/// Once per press: the page plays, Core found it by reading, and no message of the page's came since the press.
fn followed(state: &mut State) {
    let messages = MESSAGES.load(Ordering::Acquire);
    if let Some(press) = state.press.as_mut().filter(|press| !press.followed && press.messages == messages) {
        press.followed = true;
        crate::log::info("[core:music] the page plays but its messages don't reach Core; following it by reading the page");
    }
}

/// The page started the song Core asked for (`id`: what it plays, maybe the song's other version).
fn resolve_start(state: &mut State, asked: &str, id: &str, way: &str, how: &'static str) {
    if how == BY_READ { followed(state); }
    let other = if id != asked && !id.is_empty() { format!("as {asked}'s other version") } else { String::new() };
    let line = state.press.as_ref().filter(|press| press.by_start && press.target.as_deref() == Some(asked))
        .map(|press| press_line(press.at.elapsed().as_millis(), press.what, id, &joined(&[way_name(way), other.as_str(), how])));
    if let Some(line) = line {
        crate::log::info(&line);
        state.press = None;
    }
}

// ---- Reading the page (2.5.0) ----

/// 3.1.0 (U4): the page added the radio of a song after Core's list ran out (from its message or a read), logged once.
fn radio_heard(state: &mut State, radio: &Value) {
    let seed = clip(&radio["seed"], 11);
    if seed.is_empty() || state.radio_logged == seed { return; }
    crate::log::info(&format!("[core:music] up next: radio added after {seed} ({} songs)", radio["count"].as_u64().unwrap_or(0)));
    state.radio_logged = seed;
}

/// 3.2.0 (M1): the page's way for a Next or Previous in the press line's words. Pure.
pub(crate) fn step_way_name(way: &str) -> String {
    match way { "queue" => "by queue", "navigation" => "by navigation", "api" => "by the player's own button", "list" => "from Core's list",
        // Core 4.0.0 (tour 12): Core named the song.
        "goto-queue" => "picked by its id in YouTube Music's queue", "goto-list" => "asked for by its id", "goto-here" => "already playing", _ => "" }.to_owned()
}

/// 3.2.0 (M1): the line for how the page's last Next or Previous ended, once per step (None: not ended, or already
/// written). Pure.
pub(crate) fn step_line(step: &Value, logged: &str) -> Option<(String, String)> {
    let result = step["result"].as_str()?;
    let key = format!("{}:{}:{}", step["at"].as_f64().unwrap_or(0.), step["what"].as_str().unwrap_or_default(), result);
    if key == logged { return None; }
    let id = |value: &Value| value.as_str().filter(|id| good_video(id)).unwrap_or("none").to_owned();
    let what = step["what"].as_str().filter(|what| matches!(*what, "next" | "previous" | "up next" | "song ended")).unwrap_or("next");
    let line = match result {
        "stuck" => format!("[core:music] {what}: didn't move ({} → {} asked, way {}); Up next put back", id(&step["from"]), id(&step["to"]), step_way_name(step["way"].as_str().unwrap_or_default())),
        "restarted" => format!("[core:music] {what}: started the song again"),
        _ => format!("[core:music] {what}: {}, {} → {}", step_way_name(step["way"].as_str().unwrap_or_default()), id(&step["from"]), id(&step["to"])),
    };
    Some((line, key))
}

/// 3.2.0 (M1): a Next or Previous that hasn't sounded in 3 s: Core reads the page with its last 30 lines (written to the
/// log once), and asks for Up next afresh so the screens stop showing the song the press was going to.
fn press_follow_up(app: &AppHandle, pressed: Instant) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(3)).await;
        let what = {
            let mut state = lock();
            let Some(press) = state.press.as_ref().filter(|press| press.at == pressed && !press.by_start) else { return };
            let what = press.what;
            state.qsig.clear();
            what
        };
        let read = read_page(&app, true).await;
        let Some(read) = read else {
            crate::log::warn(&format!("[core:music] {}: no new song 3 s after the press, and the page didn't answer a read", what.to_lowercase()));
            return;
        };
        crate::log::warn(&format!("[core:music] {}: no new song 3 s after the press (page: {}, playing {}, way {}); the page's lines follow",
            what.to_lowercase(), player_state(read["code"].as_i64().unwrap_or(-2)), clip(&read["id"], 11),
            step_way_name(read["step"]["way"].as_str().unwrap_or_default())));
        for line in read["ring"].as_array().into_iter().flatten().filter_map(Value::as_str).rev().take(12).collect::<Vec<_>>().into_iter().rev() {
            crate::log::info(&format!("[core:music] page (read): {}", line.chars().filter(|c| !c.is_control()).take(220).collect::<String>()));
        }
        apply_read(&app, &read);
    });
}

/// One read of the page (None: no page, or it didn't answer in 3 s). `ring`: with the page's last 30 lines.
async fn read_page(app: &AppHandle, ring: bool) -> Option<Value> {
    let window = app.get_webview_window(crate::eternal::ytm_page::LABEL)?;
    let args = json!({ "qsig": lock().qsig.clone(), "ring": ring });
    let expression = format!("(() => {{ try {{ return window.__coreYtmPlayer?.peek?.({args}) ?? {{ missing: true }}; }} \
        catch (error) {{ return {{ error: String(error?.name ?? error).slice(0, 80) }}; }} }})()");
    tauri::async_runtime::spawn_blocking(move || crate::eternal::ytm_page::evaluate(&window, &expression)).await.ok().flatten()
}

/// What a read found, taken as the page's messages would be: a start or a failure Core waits for, what plays and Up
/// next. A page without Core's driver gets it back.
fn apply_read(app: &AppHandle, read: &Value) {
    if read["missing"].as_bool() == Some(true) || read["error"].is_string() {
        if once_in(&mut lock(), "missing", 60) {
            crate::log::warn(&format!("[core:music] page read: {}", match read["error"].as_str() {
                Some(error) => format!("the read failed ({})", error.chars().take(80).collect::<String>()),
                None => "Core's driver isn't in YouTube Music's page; putting it back".into(),
            }));
        }
        if read["missing"].as_bool() == Some(true) { run(app, "publish", json!({})); }
        return;
    }
    if let Some(token) = read["started"]["token"].as_u64().filter(|token| *token > 0) {
        if SIGNAL.borrow().started.is_none_or(|started| token > started) {
            let id = clip(&read["started"]["id"], 11);
            let asked = Some(clip(&read["started"]["asked"], 11)).filter(|asked| !asked.is_empty()).unwrap_or_else(|| id.clone());
            resolve_start(&mut lock(), &asked, &id, read["started"]["way"].as_str().unwrap_or_default(), BY_READ);
            SIGNAL.send_modify(|signal| { signal.started = Some(token); });
        }
    }
    if let Some(token) = read["failed"]["token"].as_u64().filter(|token| *token > 0) {
        if SIGNAL.borrow().failed.as_ref().is_none_or(|(failed, _)| token > *failed) {
            let reason = clip(&read["failed"]["reason"], 160);
            SIGNAL.send_modify(|signal| { signal.failed = Some((token, reason)); });
        }
    }
    let queue = read.get("queue").cloned();
    let mut state = lock();
    radio_heard(&mut state, &read["radio"]);
    if let Some(way) = read["step"]["way"].as_str() { state.step_way = way.chars().take(16).collect(); }
    if let Some((line, key)) = step_line(&read["step"], &state.step_logged) {
        if read["step"]["result"].as_str() == Some("stuck") { crate::log::warn(&line); } else { crate::log::info(&line); }
        state.step_logged = key;
    }
    // A song that really didn't start was stopped in the page: Core keeps showing it, paused, with its notice, until the
    // notice runs out (a read would otherwise blank the player under the line saying why).
    if read["now"].is_null() && state.notice.as_ref().is_some_and(|(_, until)| *until > Instant::now()) && !state.now.is_null() { return; }
    if queue.is_some() { if let Some(qsig) = read["qsig"].as_str() { state.qsig = qsig.chars().take(20_000).collect(); } }
    take_state(app, state, read["now"].clone(), queue, BY_READ);
}

/// The reader: one task, reading at [`read_pace`]; starts read for themselves while they wait.
fn ensure_reader(app: &AppHandle) {
    if READER.swap(true, Ordering::AcqRel) { return; }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let pace = {
                let state = lock();
                read_pace(state.press.is_some(), state.playing, !state.now.is_null() || backup_in_use())
            };
            tokio::time::sleep(pace.unwrap_or(Duration::from_secs(1))).await;
            if pace.is_none() || STARTING.load(Ordering::Acquire) > 0 { continue; }
            if let Some(read) = read_page(&app, false).await { apply_read(&app, &read); }
        }
    });
}

/// A control's answer checked by a read 300 ms later.
fn confirm_soon(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(300)).await;
        if let Some(read) = read_page(&app, false).await { apply_read(&app, &read); }
    });
}

/// Counts a start that reads the page while it waits (the reader stays out meanwhile).
struct Starting;
impl Starting { fn new() -> Self { STARTING.fetch_add(1, Ordering::AcqRel); Starting } }
impl Drop for Starting { fn drop(&mut self) { STARTING.fetch_sub(1, Ordering::AcqRel); } }

// ---- Commands (from youtube_music.rs) ----

enum Attempt { Superseded, Failed(String) }

/// Plays `path`'s song with the rest of `list` as Up next. None: the backup player takes it (youtube_music.rs goes on).
pub(crate) async fn open(app: &AppHandle, list: Value, path: &str, start: Option<f64>) -> Option<Result<(), &'static str>> {
    ensure_reader(app);
    let chosen = video_in(path)?;
    let (songs, index) = songs_from(&list, &chosen);
    let upload = songs[index]["upload"].as_bool() == Some(true);
    let mode = lock().mode.clone();
    if route(upload, &mode, Instant::now(), backup_refused_lately()) == Route::Backup {
        BACKUP.store(true, Ordering::Release);
        return None;
    }
    let mut token = TOKEN.fetch_add(1, Ordering::AcqRel) + 1;
    {
        let mut state = lock();
        let from = state.now["videoId"].as_str().map(str::to_owned);
        state.press = Some(Press::new(from, Some(chosen.clone()), if upload { "upload" } else { "song" }, true));
        state.notice = None;
        // The chosen song shows at once (the page's own event follows).
        let song = &songs[index];
        let volume = state.now["volume"].as_f64().unwrap_or(1.);
        let (shuffle, repeat) = (state.now["shuffle"].as_bool().unwrap_or(false), state.now["repeat"].as_str().unwrap_or("off").to_owned());
        state.now = json!({ "id": format!("{chosen}#0"), "videoId": chosen, "title": song["title"], "artist": song["artist"], "album": null, "cover": song["art"],
            "duration": song["seconds"].as_f64().unwrap_or(0.), "elapsed": 0., "volume": volume, "playing": true, "loading": true, "shuffle": shuffle,
            "repeat": repeat, "canShuffle": true, "canRepeat": true, "notice": null, "upload": upload, "elsewhere": false, "ad": false, "engine": "page" });
        state.queue = json!({ "current": entry_of(song), "next": songs[index + 1..].iter().take(200).map(entry_of).collect::<Vec<_>>(),
            "total": songs.len() - index - 1 });
        // The backup goes quiet; its events stop with it.
        let was_backup = BACKUP.swap(false, Ordering::AcqRel);
        // Core 3.4.0 (N0287): off this state's lock, as take_state does (the page's callback takes the same lock).
        if was_backup { let host = app.clone(); tauri::async_runtime::spawn(async move { crate::youtube_music::pause_backup(&host); }); }
        let queue = state.queue.clone();
        emit(app, &state, Some(&queue));
    }
    SIGNAL.send_modify(|_| {}); // an older press still waiting gives way
    let mut tries = 0u32;
    loop {
        tries += 1;
        match attempt(app, &songs, index, start, token, upload, tries).await {
            Ok(()) => {
                let mut state = lock();
                if state.failures > 0 || mode != Mode::Page { crate::log::info("[core:music] the page player starts songs again"); }
                state.failures = 0;
                state.mode = Mode::Page;
                return Some(Ok(()));
            }
            Err(Attempt::Superseded) => return Some(Ok(())),
            Err(Attempt::Failed(reason)) => {
                let mut state = lock();
                state.failures += 1;
                crate::log::warn(&format!("[core:music] the page player didn't start {chosen} (try {}): {reason}", state.failures));
                // 2.5.0: the backup only when a read showed the page isn't playing (the try's last read did), and never
                // while the backup's own addresses are being refused.
                let backup_refused = backup_refused_lately();
                match after_failure(state.failures, upload) {
                    // Core 3.4.0 (N0282): the second try gets its own token, so the first try's failure (still in SIGNAL, and in
                    // later page reads) can't end it at once. Another press meanwhile: this start gave way.
                    AfterFailure::TryAgain => match TOKEN.compare_exchange(token, token + 1, Ordering::AcqRel, Ordering::Acquire) {
                        Ok(_) => { token += 1; continue }
                        Err(_) => return Some(Ok(())),
                    },
                    AfterFailure::Backup if !backup_refused => {
                        crate::log::warn(&backup_line(&reason));
                        state.failures = 0;
                        state.mode = Mode::Backup { since: Instant::now(), reason };
                        state.press = None;
                        drop(state);
                        run(app, "control", json!({ "action": "stop" }));
                        BACKUP.store(true, Ordering::Release);
                        return None;
                    }
                    AfterFailure::Backup | AfterFailure::NoBackup => {
                        crate::log::warn(&format!("[core:music] page player failed: {reason}; {}", if upload { "uploads have no backup player" }
                            else { "the backup player's addresses are being refused too, so nothing plays it" }));
                        state.failures = 0;
                        state.press = None;
                        // 2.5.0: a real failure stops the page, so nothing plays under a line saying it didn't.
                        run(app, "control", json!({ "action": "stop" }));
                        state.notice = Some((notice_line(upload, NOTICES.fetch_add(1, Ordering::AcqRel)).into(), Instant::now() + Duration::from_secs(20)));
                        if !state.now.is_null() { state.now["playing"] = json!(false); state.now["loading"] = json!(false); }
                        state.playing = false;
                        emit(app, &state, None);
                        return Some(Err("youtube-music-content"));
                    }
                }
            }
        }
    }
}

/// One try at starting the song in the page: the page up and signed in, the song asked for, then its own word that
/// it plays (or failed), within 12 s (20 s for an upload).
/// Core's own line on the player card when a song really didn't start (it stops in the page; never the same words
/// twice running).
pub(crate) fn notice_line(upload: bool, turn: u32) -> &'static str {
    const UPLOAD: [&str; 2] = ["Your upload didn't start in YouTube Music's player. Try it again in a moment.",
        "That upload wouldn't start just now. Another go in a moment should do it."];
    const SONG: [&str; 2] = ["That song didn't start in YouTube Music's player. Try it again in a moment.",
        "YouTube Music wouldn't start that one just now. Another go in a moment should do it."];
    let lines = if upload { UPLOAD } else { SONG };
    lines[turn as usize % lines.len()]
}
static NOTICES: AtomicU32 = AtomicU32::new(0);

/// One try at starting the song in the page: the page up and signed in, the song asked for, then the page read twice
/// a second (and its own word, where it arrives) until it plays or fails, within 12 s (20 s for an upload).
async fn attempt(app: &AppHandle, songs: &[Value], index: usize, start: Option<f64>, token: u64, upload: bool, tries: u32) -> Result<(), Attempt> {
    let ready = crate::eternal::ytm_page::call(app, "ready", json!({}), Duration::from_secs(30)).await
        .map_err(|error| Attempt::Failed(format!("the page didn't start ({})", error.chars().take(80).collect::<String>())))?;
    if TOKEN.load(Ordering::Acquire) != token { return Err(Attempt::Superseded); }
    if ready["signedIn"].as_bool() == Some(false) { return Err(Attempt::Failed("YouTube Music says you're signed out".into())); }
    if tries == 1 {
        let read = read_page(app, false).await;
        crate::log::info(&format!("[core:music] press: {} {} (upload: {}), page up {} min, driver installed: {}",
            if upload { "upload" } else { "song" }, songs[index]["id"].as_str().unwrap_or_default(), if upload { "yes" } else { "no" },
            crate::eternal::ytm_page::age().map_or_else(|| "?".to_owned(), |age| (age.as_secs() / 60).to_string()),
            match read.as_ref().map(|read| read["installed"].as_bool()) { Some(Some(true)) => "yes", Some(_) => "no", None => "not read" }));
    }
    awake(app, true);
    crate::eternal::ytm_page::quiet_catalog(app);
    play_in_page(app, songs, index, start.unwrap_or(0.), token, false, if upload { UPLOAD_START_LIMIT } else { START_LIMIT }, tries > 1).await
}

/// Asks the page to play, then reads it twice a second (its own message, where one arrives, answers sooner) until it
/// plays, fails or `limit` runs out. At the end one more read decides: the page playing the song (or its other
/// version, or a new song since the press) is a start; otherwise the page's own state goes to the log.
async fn play_in_page(app: &AppHandle, songs: &[Value], index: usize, start: f64, token: u64, paused: bool, limit: Duration, retry: bool) -> Result<(), Attempt> {
    let _starting = Starting::new();
    let mut signal = SIGNAL.subscribe();
    let asked = songs[index]["id"].as_str().unwrap_or_default().to_owned();
    if !run(app, "playList", json!({ "list": songs, "index": index, "start": start.max(0.), "token": token, "paused": paused, "retry": retry })) {
        return Err(Attempt::Failed("the page couldn't be asked".into()));
    }
    let until = Instant::now() + limit;
    loop {
        if TOKEN.load(Ordering::Acquire) != token { return Err(Attempt::Superseded); }
        {
            let now = signal.borrow_and_update();
            if now.started == Some(token) { return Ok(()); }
            if let Some((_, reason)) = now.failed.as_ref().filter(|(failed, _)| *failed == token) { return Err(Attempt::Failed(reason.clone())); }
        }
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() { break; }
        if tokio::time::timeout(left.min(Duration::from_millis(500)), signal.changed()).await.is_ok() { continue; }
        if let Some(read) = read_page(app, false).await { apply_read(app, &read); }
    }
    // The last read decides.
    let read = read_page(app, true).await;
    if TOKEN.load(Ordering::Acquire) != token { return Err(Attempt::Superseded); }
    if let Some(read) = &read {
        apply_read(app, read);
        if signal.borrow().started == Some(token) { return Ok(()); }
        if !paused && read_shows_start(read, &asked) {
            let id = read["id"].as_str().unwrap_or_default().to_owned();
            {
                let mut state = lock();
                followed(&mut state);
                resolve_start(&mut state, &asked, &id, read["way"].as_str().unwrap_or_default(), BY_READ);
            }
            crate::log::info(&format!("[core:music] the page plays {id} (asked {asked}); Core follows it"));
            run(app, "publish", json!({}));
            return Ok(());
        }
    }
    crate::log::warn(&give_up_line(read.as_ref(), &asked));
    for line in read.as_ref().and_then(|read| read["ring"].as_array()).into_iter().flatten().filter_map(Value::as_str).take(30) {
        crate::log::info(&format!("[core:music] page (read): {}", line.chars().filter(|c| !c.is_control()).take(220).collect::<String>()));
    }
    Err(Attempt::Failed(format!("it didn't start in {} s", limit.as_secs())))
}

/// The player's buttons. None: the backup player is in use (youtube_music.rs answers).
pub(crate) async fn change(app: &AppHandle, change: Option<Value>) -> Option<Result<Option<Value>, &'static str>> {
    if backup_in_use() { return None; }
    let Some(change) = change else {
        let now = lock().now.clone();
        return Some(Ok((!now.is_null()).then_some(now)));
    };
    let mut state = lock();
    if state.now.is_null() { return Some(Ok(None)); }
    if let Some(volume) = change["volume"].as_f64().filter(|value| value.is_finite()) {
        run(app, "control", json!({ "action": "volume", "value": (volume.clamp(0., 1.) * 100.).round() }));
    }
    if let Some(on) = change["shuffle"].as_bool() { run(app, "control", json!({ "action": "shuffle", "value": on })); }
    if let Some(mode) = change["repeat"].as_str() {
        if !matches!(mode, "off" | "all" | "one") { return Some(Err("youtube-music-content")); }
        run(app, "control", json!({ "action": "repeat", "value": mode }));
    }
    if let Some(at) = change["position"].as_f64() {
        if !at.is_finite() || at < 0. { return Some(Err("youtube-music-content")); }
        run(app, "control", json!({ "action": "seek", "value": at }));
    }
    if let Some(action) = change["action"].as_str() {
        if !matches!(action, "play" | "pause" | "toggle" | "next" | "previous") { return Some(Err("youtube-music-content")); }
        let from = state.now["videoId"].as_str().map(str::to_owned);
        // Previous more than 3 s into a song starts it again: no new song to time.
        let restart = action == "previous" && state.now["elapsed"].as_f64().unwrap_or(0.) > 3.;
        // 3.3.0 (N5, his tour: the first Next took 3 s, then three more fired back to back and skipped four songs): a
        // Next or Previous while one is still on its way merges into it. The screens keep what they show.
        let skip = action == "next" || (action == "previous" && !restart);
        if skip && skip_pending(state.press.as_ref().map(|press| (press.what, press.by_start, press.at.elapsed()))) {
            if once_in(&mut state, "merged", 2) {
                crate::log::info(&format!("[core:music] {action}: pressed again while the last press is on its way; merged into it"));
            }
            let now = state.now.clone();
            return Some(Ok(Some(now)));
        }
        if skip {
            let target = if action == "next" && state.now["repeat"].as_str() != Some("one") {
                state.queue["next"][0]["uri"].as_str().and_then(video_in)
            } else { None };
            let press = Press::new(from, target, if action == "next" { "Next" } else { "Previous" }, false);
            press_follow_up(app, press.at);
            state.press = Some(press);
            state.step_way.clear();
        }
        // 3.3.0 (N5): the press carries when it was sent, so the page drops one that reaches it late.
        if !run(app, "control", json!({ "action": action, "sentAt": epoch_ms() })) { return Some(Err("youtube-music-content")); }
    }
    let now = optimistic_now(&state.now, &state.queue, &change);
    state.now = now.clone();
    // 2.5.0: a confirmed control clears Core's own notice; a read 300 ms later checks the answer.
    if change["action"].is_string() { state.notice = None; }
    emit(app, &state, None);
    drop(state);
    confirm_soon(app);
    Some(Ok(Some(now)))
}

/// 3.3.0 (N5): whether a Next or Previous press is still on its way (`press`: what it was, whether it was a start,
/// and how long ago), so a new one merges into it. A start's press never blocks a skip; one older than 6 s has had
/// its answer (the page's own checks end by then) or never will. Pure.
pub(crate) fn skip_pending(press: Option<(&str, bool, Duration)>) -> bool {
    press.is_some_and(|(what, by_start, age)| !by_start && matches!(what, "Next" | "Previous") && age < Duration::from_secs(6))
}

/// Milliseconds since 1970 (the page's own clock reads the same).
fn epoch_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|since| since.as_millis() as u64).unwrap_or(0)
}

/// Up next's changes (Play next, Add to queue, Remove, Move, play one now). None: the backup player is in use.
pub(crate) async fn queue(app: &AppHandle, change: Option<Value>) -> Option<Result<Option<Value>, &'static str>> {
    if backup_in_use() { return None; }
    let mut state = lock();
    let Some(change) = change else {
        return Some(Ok((!state.now.is_null() && !state.queue.is_null()).then(|| state.queue.clone())));
    };
    let action = change["action"].as_str().unwrap_or_default();
    match action {
        "next" | "add" => {
            let Some(video) = change["uri"].as_str().and_then(video_in) else { return Some(Err("youtube-music-content")) };
            if state.now.is_null() { return Some(Err("youtube-music-content")); }
            run(app, "queue", json!({ "action": action, "video": video, "upload": change["entry"]["upload"].as_bool().unwrap_or(false) }));
        }
        "remove" | "move" | "jump" => {
            let id = change["id"].as_str().unwrap_or_default();
            if action == "jump" {
                let from = state.now["videoId"].as_str().map(str::to_owned);
                let target = id.split('#').next().filter(|id| good_video(id)).map(str::to_owned);
                state.press = Some(Press::new(from, target, "Up next", false));
            }
            run(app, "queue", json!({ "action": action, "id": id, "to": change["to"].as_u64() }));
        }
        _ => return Some(Err("youtube-music-content")),
    }
    let queue = optimistic_queue(&state.queue, &change);
    state.queue = queue.clone();
    emit(app, &state, Some(&queue));
    drop(state);
    confirm_soon(app);
    Some(Ok((!queue.is_null()).then_some(queue)))
}

/// Core 4.0.0 (his 3.5.0 tour 12): what a "play this id" press asks for, checked. `list` is Core's own list (the shape
/// [`songs_from`] reads), `index` the song's place in it (a list can hold a song twice), `what` the press ("next",
/// "previous", "up next", "song ended"). None: no good song id, or `what` isn't one of those. Pure.
pub(crate) fn goto_args(target: &str, list: &Value, index: usize, what: &str) -> Option<(Vec<Value>, usize, &'static str)> {
    if !good_video(target) { return None; }
    let what: &'static str = match what { "next" => "Next", "previous" => "Previous", "up next" => "Up next", "song ended" => "Song ended", _ => return None };
    let (songs, first) = songs_from(list, target);
    let index = if songs.get(index).and_then(|song| song["id"].as_str()) == Some(target) { index } else { first };
    Some((songs, index, what))
}

/// The log line for a "play this id" press (Core 4.0.0, tour 12: each skip says what was asked). Pure.
pub(crate) fn goto_line(what: &str, target: &str, from: Option<&str>, upload: bool) -> String {
    format!("[core:music] {}: Core asks for {target}{} (from {}); YouTube Music plays it by its id", what.to_lowercase(),
        if upload { ", an upload" } else { "" }, from.unwrap_or("nothing"))
}

/// Core 4.0.0 (his 3.5.0 tour 12, "skipping songs is buggy, like it refreshes the whole player"): Next, Previous, a
/// song picked in Up next and a song that ended outside YouTube Music's queue all play the song Core shows, by its id,
/// with Core's list around it. The page picks it in YouTube Music's own queue when that queue follows the song playing
/// and holds it, else asks YouTube Music for it by its id (ytm_player.js `goto`); it never starts a radio or the
/// player's own next while Core names a song. `fade_in`: the new song comes up over that many ms (the skip fade, 14).
#[tauri::command]
pub(crate) async fn ytm_goto(app: AppHandle, target: String, list: Value, index: usize, what: String, fade_in: Option<u32>) -> Result<Option<Value>, String> {
    if backup_in_use() { return Err("youtube-music-backup".into()); }
    let Some((songs, index, what)) = goto_args(&target, &list, index, &what) else { return Err("youtube-music-content".into()) };
    let mut state = lock();
    let from = state.now["videoId"].as_str().map(str::to_owned);
    let song = songs[index].clone();
    let upload = song["upload"].as_bool() == Some(true);
    crate::log::info(&goto_line(what, &target, from.as_deref(), upload));
    let press = Press::new(from, Some(target.clone()), what, false);
    press_follow_up(&app, press.at);
    state.press = Some(press);
    state.step_way.clear();
    state.notice = None;
    let fade = fade_in.map(|ms| ms.min(2000));
    if !run(&app, "goto", json!({ "id": target, "list": songs, "index": index, "what": what.to_lowercase(), "fadeIn": fade })) {
        state.press = None;
        return Err("youtube-music-content".into());
    }
    // The song shows at once; the page's own word follows.
    let volume = state.now["volume"].as_f64().unwrap_or(1.);
    let (shuffle, repeat) = (state.now["shuffle"].as_bool().unwrap_or(false), state.now["repeat"].as_str().unwrap_or("off").to_owned());
    state.now = json!({ "id": format!("{target}#0"), "videoId": target, "title": song["title"], "artist": song["artist"], "album": null, "cover": song["art"],
        "duration": song["seconds"].as_f64().unwrap_or(0.), "elapsed": 0., "volume": volume, "playing": true, "loading": true, "shuffle": shuffle,
        "repeat": repeat, "canShuffle": true, "canRepeat": true, "notice": null, "upload": upload, "elsewhere": false, "ad": false, "engine": "page" });
    let queue = json!({ "current": entry_of(&song), "next": songs[index + 1..].iter().take(200).map(entry_of).collect::<Vec<_>>(),
        "total": songs.len() - index - 1, "follows": true });
    state.queue = queue.clone();
    emit(&app, &state, Some(&queue));
    let now = state.now.clone();
    drop(state);
    confirm_soon(&app);
    Ok(Some(now))
}

/// Core 4.0.0 (tour 14): the skip fade's sound. `to` 0 to 1 over `ms` (at most 2 s), on top of YouTube Music's own
/// volume, which it never changes; 1 puts it back. Inside the page, so it stays smooth whatever Core's window is doing.
#[tauri::command]
pub(crate) fn ytm_skip_fade(app: AppHandle, to: f64, ms: u32) -> bool {
    if backup_in_use() || !to.is_finite() { return false; }
    run(&app, "control", json!({ "action": "skipFade", "value": to.clamp(0., 1.), "ms": ms.min(2000) }))
}

/// Pauses the page's song (another of Core's players started, or Core is closing).
pub(crate) fn pause(app: &AppHandle) {
    let mut state = lock();
    if state.playing {
        drop(state);
        // Core 4.0.0 (tour 13): every stop says who asked for it.
        crate::log::info("[core:music] stop: another of Core's players started (a file or the backup player), so YouTube Music paused");
        run(app, "control", json!({ "action": "pause" }));
        return;
    }
    // Core 3.4.0 (N0284): a song still starting gives way too: its start is superseded (no retry) and the page stops, so it
    // never sounds after the other player and stops it.
    let starting = STARTING.load(Ordering::Acquire) > 0 || state.press.as_ref().is_some_and(|press| press.by_start);
    if !starting { return; }
    TOKEN.fetch_add(1, Ordering::AcqRel);
    state.press = None;
    if !state.now.is_null() { state.now["playing"] = json!(false); state.now["loading"] = json!(false); }
    emit(app, &state, None);
    drop(state);
    SIGNAL.send_modify(|_| {}); // the waiting start sees it's superseded at once
    run(app, "control", json!({ "action": "stop" }));
    crate::log::info("[core:music] another player started while a YouTube Music song was starting; that start stops");
}

/// Ready on highlight: the page and its player up, so the press only starts the song (one look; nothing is asked of
/// YouTube beyond loading the page once).
pub(crate) async fn warm(app: &AppHandle) -> bool {
    if app.get_webview_window(crate::eternal::ytm_page::LABEL).is_some() { return true; }
    crate::eternal::ytm_page::call(app, "ready", json!({}), Duration::from_secs(30)).await.is_ok()
}

// ---- The self-check (music_check.rs) ----

/// What played before the check, put back (paused) after it.
pub(crate) struct Saved { songs: Vec<Value>, start: f64 }

/// Starts a check: the screens keep showing what they showed, and the page plays silently.
pub(crate) fn check_begin(app: &AppHandle) -> Option<Saved> {
    let saved = {
        let mut state = lock();
        state.checking = true;
        let current = state.now["videoId"].as_str().filter(|id| good_video(id)).map(str::to_owned);
        let saved = current.map(|id| {
            let mut songs = vec![json!({ "id": id, "title": state.now["title"], "artist": state.now["artist"], "art": state.now["cover"], "upload": state.now["upload"] })];
            songs.extend(state.queue["next"].as_array().into_iter().flatten().filter_map(|entry| {
                let id = entry["uri"].as_str().and_then(video_in)?;
                Some(json!({ "id": id, "title": entry["title"], "artist": entry["artist"], "art": entry["art"], "upload": entry["upload"] }))
            }));
            Saved { songs, start: state.now["elapsed"].as_f64().unwrap_or(0.) }
        });
        saved
    };
    awake(app, true);
    run(app, "control", json!({ "action": "silent", "value": true }));
    saved
}

/// Plays `songs[index]` silently; ms from asking to the page reporting playback.
pub(crate) async fn check_play(app: &AppHandle, songs: &[Value], index: usize) -> Result<u128, String> {
    let began = Instant::now();
    crate::eternal::ytm_page::call(app, "ready", json!({}), Duration::from_secs(30)).await.map_err(|error| format!("the page didn't start ({error})"))?;
    run(app, "control", json!({ "action": "silent", "value": true }));
    let token = TOKEN.fetch_add(1, Ordering::AcqRel) + 1;
    match play_in_page(app, songs, index, 0., token, false, UPLOAD_START_LIMIT, false).await {
        Ok(()) => Ok(began.elapsed().as_millis()),
        Err(Attempt::Failed(reason)) => Err(reason),
        Err(Attempt::Superseded) => Err("another song was asked for meanwhile".into()),
    }
}

/// Presses Next; ms until another song plays.
pub(crate) async fn check_next(app: &AppHandle) -> Result<u128, String> {
    let mut signal = SIGNAL.subscribe();
    let from = signal.borrow().playing.clone();
    let began = Instant::now();
    if !run(app, "control", json!({ "action": "next" })) { return Err("the page couldn't be asked".into()); }
    let played = tokio::time::timeout(Duration::from_secs(12), signal.wait_for(|signal| signal.playing.is_some() && signal.playing != from)).await
        .is_ok_and(|answer| answer.is_ok());
    if played { Ok(began.elapsed().as_millis()) } else { Err("no other song played within 12 s".into()) }
}

/// 3.2.0: YouTube Music's own player is the one playing (the self-check's live Next runs only then).
pub(crate) fn page_plays() -> bool { !backup_in_use() && lock().playing }

/// 3.2.0 (M1, the self-check skipped Next on every tour): Next while music plays, silently and behind the screens:
/// from the song playing to the next one, then Previous back to it and the same moment in it. Ok: ms to the next song,
/// and whether it got back.
pub(crate) async fn check_next_live(app: &AppHandle) -> Result<(u128, bool), String> {
    let (from, elapsed, upcoming) = {
        let state = lock();
        (state.now["videoId"].as_str().filter(|id| good_video(id)).map(str::to_owned), state.now["elapsed"].as_f64().unwrap_or(0.),
            state.queue["next"].as_array().is_some_and(|next| !next.is_empty()))
    };
    let Some(from) = from else { return Err("nothing plays on YouTube Music's own player".into()) };
    if !upcoming { return Err("Up next is empty, so there's nothing to move to".into()) }
    lock().checking = true;
    run(app, "control", json!({ "action": "silent", "value": true }));
    let result = check_next(app).await;
    let mut back = false;
    if result.is_ok() {
        let mut signal = SIGNAL.subscribe();
        run(app, "control", json!({ "action": "previous" }));
        back = tokio::time::timeout(Duration::from_secs(12), signal.wait_for(|signal| signal.playing.as_deref() == Some(from.as_str()))).await
            .is_ok_and(|answer| answer.is_ok());
        if back { run(app, "control", json!({ "action": "seek", "value": elapsed })); }
    }
    run(app, "control", json!({ "action": "silent", "value": false }));
    lock().checking = false;
    run(app, "publish", json!({}));
    confirm_soon(app);
    crate::log::info(&format!("[core:music] self-check: Next while music plays: {}; back to {from}: {}",
        match &result { Ok(ms) => format!("next song after {ms} ms"), Err(reason) => reason.clone() }, if back { "yes" } else { "no" }));
    result.map(|ms| (ms, back))
}

/// Lets the song playing run into the next from 4 s before its end; the gap between them (ms).
pub(crate) async fn check_gap(app: &AppHandle) -> Result<u64, String> {
    let duration = lock().now["duration"].as_f64().unwrap_or(0.);
    if duration < 10. { return Err("the song's length isn't known yet".into()); }
    let mut signal = SIGNAL.subscribe();
    let before = signal.borrow().gaps;
    // A seek is not a press: the song running out into the next is measured as it would be in use.
    tokio::time::sleep(Duration::from_millis(3200)).await;
    run(app, "control", json!({ "action": "seek", "value": duration - 4. }));
    let followed = tokio::time::timeout(Duration::from_secs(15), signal.wait_for(|signal| signal.gaps > before)).await
        .is_ok_and(|answer| answer.is_ok());
    if !followed { return Err("the next song didn't follow within 15 s".into()); }
    let gap = lock().gaps.back().copied();
    gap.ok_or_else(|| "no gap was measured".into())
}

/// How far the song moved in `seconds` while Core's page stays hidden, and whether the page said it was hidden.
pub(crate) async fn check_hidden(seconds: u64) -> (f64, bool) {
    let first = lock().now["elapsed"].as_f64().unwrap_or(0.);
    tokio::time::sleep(Duration::from_secs(seconds)).await;
    let state = lock();
    (state.now["elapsed"].as_f64().unwrap_or(0.) - first, state.hidden)
}

/// 2.5.0, the self-check's "Page driver installed": a read of the page. Ok: a plain detail; Err: why not.
pub(crate) async fn check_driver(app: &AppHandle) -> Result<String, String> {
    let Some(read) = read_page(app, false).await else { return Err("the page didn't answer a read".into()) };
    if read["missing"].as_bool() == Some(true) { return Err("Core's driver isn't in the page".into()); }
    if let Some(error) = read["error"].as_str() { return Err(format!("the read failed ({error})")); }
    if read["installed"].as_bool() != Some(true) {
        return Err(format!("still waiting for YouTube Music's app in the page ({} tries)", read["tries"].as_u64().unwrap_or(0)));
    }
    Ok(format!("YouTube Music's player {}", if read["player"].as_bool() == Some(true) { "found" } else { "not loaded yet (it appears once something plays)" }))
}

/// 2.5.0, the self-check's "Page messages reach Core": the page posts a ping and Core waits 2 s for it. Err names
/// which half is broken (from reads before and after).
pub(crate) async fn check_messages(app: &AppHandle) -> Result<u128, String> {
    let before = read_page(app, false).await;
    let n = PINGS.fetch_add(1, Ordering::AcqRel) + 1;
    let mut signal = SIGNAL.subscribe();
    let began = Instant::now();
    if !run(app, "ping", json!({ "n": n })) { return Err("the page couldn't be asked".into()); }
    let heard = tokio::time::timeout(Duration::from_secs(2), signal.wait_for(|signal| signal.pong >= n)).await.is_ok_and(|answer| answer.is_ok());
    if heard { return Ok(began.elapsed().as_millis()); }
    let after = read_page(app, false).await;
    Err(messages_verdict(before.as_ref(), after.as_ref(), LISTENING.load(Ordering::Acquire)))
}

/// Ends a check: the page's volume back, what played before put back (paused) or nothing loaded, the screens told.
pub(crate) async fn check_end(app: &AppHandle, saved: Option<Saved>) {
    run(app, "control", json!({ "action": "stop" }));
    // Put back while still silent (the page starts a song before it can pause it), then the volume as it was.
    let restored = match saved {
        Some(saved) => {
            let token = TOKEN.fetch_add(1, Ordering::AcqRel) + 1;
            play_in_page(app, &saved.songs, 0, saved.start, token, true, START_LIMIT, false).await.is_ok()
        }
        None => false,
    };
    run(app, "control", json!({ "action": "silent", "value": false }));
    let mut state = lock();
    state.checking = false;
    if !restored { state.now = Value::Null; state.queue = Value::Null; state.playing = false; }
    let queue = state.queue.clone();
    emit(app, &state, Some(&queue));
    drop(state);
    if restored { run(app, "publish", json!({})); } else { awake(app, false); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fade_levels_are_logged_by_quarter() {
        // Core 3.3.0 (P5): one log line per quarter of a fade, not one per step.
        assert_eq!(gain_quarter(1.), 4);
        assert_eq!(gain_quarter(0.9), 4);
        assert_eq!(gain_quarter(0.5), 2);
        assert_eq!(gain_quarter(0.1), 0);
        assert_eq!(gain_quarter(0.), 0);
        assert_eq!(gain_quarter(7.), 4);
    }

    #[test]
    fn the_page_plays_unless_it_just_failed_and_uploads_always_try_it() {
        let now = Instant::now();
        assert_eq!(route(false, &Mode::Page, now, false), Route::Page);
        assert_eq!(route(true, &Mode::Page, now, false), Route::Page);
        let failed = Mode::Backup { since: now, reason: "x".into() };
        assert_eq!(route(false, &failed, now + Duration::from_secs(30), false), Route::Backup);
        assert_eq!(route(true, &failed, now + Duration::from_secs(30), false), Route::Page);
        assert_eq!(route(false, &failed, now + PAGE_AGAIN_AFTER, false), Route::Page);
        // 2.5.0: a backup that is being refused never takes a song.
        assert_eq!(route(false, &failed, now + Duration::from_secs(30), true), Route::Page);
    }

    #[test]
    fn the_page_is_read_twice_a_second_while_starting_and_once_a_second_while_playing() {
        assert_eq!(read_pace(true, false, true), Some(Duration::from_millis(500)));
        assert_eq!(read_pace(false, true, true), Some(Duration::from_secs(1)));
        assert_eq!(read_pace(false, false, true), Some(Duration::from_secs(5)));
        assert_eq!(read_pace(false, false, false), None);
    }

    #[test]
    fn a_read_decides_whether_the_song_started_its_other_version_counts() {
        let asked = "aaaaaaaaaaa";
        assert!(read_shows_start(&json!({ "code": 1, "id": asked, "from": "rrrrrrrrrrr" }), asked));
        assert!(read_shows_start(&json!({ "code": 1, "id": "bbbbbbbbbbb", "twin": true, "from": "rrrrrrrrrrr" }), asked));
        assert!(read_shows_start(&json!({ "code": 1, "id": "bbbbbbbbbbb", "from": "rrrrrrrrrrr" }), asked));
        // Still the song from before the press, or not playing: no start.
        assert!(!read_shows_start(&json!({ "code": 1, "id": "rrrrrrrrrrr", "from": "rrrrrrrrrrr" }), asked));
        assert!(!read_shows_start(&json!({ "code": 3, "id": asked, "from": "rrrrrrrrrrr" }), asked));
        assert!(!read_shows_start(&json!({ "code": -1, "id": null }), asked));
        assert_eq!(press_line(800, "song", "bbbbbbbbbbb", &joined(&[way_name("queue"), "as aaaaaaaaaaa's other version", BY_READ])),
            "[core:music] press to sound: 800 ms, page player (song bbbbbbbbbbb, through YouTube Music's own queue, as aaaaaaaaaaa's other version, read from the page)");
    }

    #[test]
    fn the_page_explains_itself_at_each_give_up() {
        let read = json!({ "installed": true, "player": true, "video": true, "code": 1, "id": "bbbbbbbbbbb", "twin": true, "hidden": false,
            "sent": 41, "failedPosts": 0, "postError": "", "ticks": true, "reloads": 1 });
        assert_eq!(give_up_line(Some(&read), "aaaaaaaaaaa"), "[core:music] page at give-up: driver yes, player yes, video yes, state playing(1), \
            playing id is the one asked: no (counterpart bbbbbbbbbbb), hidden: no, posts 41 sent / 0 failed, ticks yes, reloads 1");
        let silent = json!({ "installed": true, "player": false, "video": false, "code": -2, "id": null, "hidden": true, "sent": 0, "failedPosts": 12,
            "postError": "no chrome.webview", "ticks": true, "reloads": 0 });
        assert!(give_up_line(Some(&silent), "aaaaaaaaaaa").contains("state no player(-2), playing id is the one asked: no (nothing loaded), hidden: yes, posts 0 sent / 12 failed (no chrome.webview)"));
        assert_eq!(give_up_line(None, "x"), "[core:music] page at give-up: the page didn't answer a read");
        assert!(give_up_line(Some(&json!({ "missing": true })), "x").contains("driver no"));
    }

    #[test]
    fn the_self_check_names_the_broken_half() {
        let before = json!({ "sent": 5, "failedPosts": 0 });
        assert!(messages_verdict(Some(&before), Some(&json!({ "sent": 5, "failedPosts": 1, "postError": "no chrome.webview" })), 1)
            .starts_with("the page can't send (no chrome.webview)"));
        assert!(messages_verdict(Some(&before), Some(&json!({ "sent": 6, "failedPosts": 0 })), 2).contains("Core doesn't hear it (listener couldn't attach)"));
        assert_eq!(messages_verdict(Some(&before), None, 1), "the page didn't answer a read either");
    }

    #[test]
    fn a_skip_while_one_is_on_its_way_merges() {
        assert!(skip_pending(Some(("Next", false, Duration::from_millis(800)))));
        assert!(skip_pending(Some(("Previous", false, Duration::from_secs(5)))));
        assert!(!skip_pending(Some(("Next", false, Duration::from_secs(7)))));
        assert!(!skip_pending(Some(("song", true, Duration::from_millis(100)))));
        assert!(!skip_pending(Some(("Up next", false, Duration::from_millis(100)))));
        assert!(!skip_pending(None));
    }

    #[test]
    fn page_messages_come_as_text_or_as_an_object() {
        // 3.3.0 (N6): the page sends text; WebView2 hands text over as is.
        let text = r#"{"coreYtm":1,"kind":"pong","n":3}"#;
        assert_eq!(page_message(text).unwrap()["n"], 3);
        // An object's JSON, or text read through the JSON getter (a JSON string holding the message).
        assert_eq!(page_message(&serde_json::to_string(text).unwrap()).unwrap()["kind"], "pong");
        assert!(page_message(r#"{"kind":"pong"}"#).is_none());
        assert!(page_message("aster-youtube-exit").is_none());
        assert!(page_message(r#""not json""#).is_none());
    }

    #[test]
    fn refusals_are_logged_once_a_minute_with_a_count() {
        let mut quiet = Quiet::default();
        let at = Instant::now();
        assert_eq!(quiet.note(at), Some(0));
        assert_eq!(quiet.note(at + Duration::from_secs(1)), None);
        assert_eq!(quiet.note(at + Duration::from_secs(2)), None);
        assert_eq!(quiet.note(at + Duration::from_secs(61)), Some(2));
        assert!(quiet.lately(at + Duration::from_secs(70), Duration::from_secs(600)));
        assert!(!quiet.lately(at + Duration::from_secs(700), Duration::from_secs(600)));
        assert!(!Quiet::default().lately(at, Duration::from_secs(600)));
    }

    #[test]
    fn reads_reach_the_screens_only_when_something_changed() {
        let now = json!({ "videoId": "aaaaaaaaaaa", "playing": true, "loading": false, "elapsed": 10. });
        let later = json!({ "videoId": "aaaaaaaaaaa", "playing": true, "loading": false, "elapsed": 11. });
        assert!(!worth_sending(&now, &later, Some((1.0, 10.))));
        assert!(worth_sending(&now, &json!({ "videoId": "aaaaaaaaaaa", "playing": true, "loading": false, "elapsed": 40. }), Some((1.0, 10.))));
        assert!(worth_sending(&now, &json!({ "videoId": "aaaaaaaaaaa", "playing": false, "loading": false, "elapsed": 11. }), Some((1.0, 10.))));
        assert!(worth_sending(&now, &later, None));
        assert_ne!(notice_line(true, 0), notice_line(true, 1));
        assert!(notice_line(false, 0).contains("song"));
    }

    #[test]
    fn two_failed_starts_switch_ordinary_songs_to_the_backup_and_uploads_have_none() {
        assert_eq!(after_failure(1, false), AfterFailure::TryAgain);
        assert_eq!(after_failure(1, true), AfterFailure::TryAgain);
        assert_eq!(after_failure(2, false), AfterFailure::Backup);
        assert_eq!(after_failure(2, true), AfterFailure::NoBackup);
        assert_eq!(backup_line("it didn't start in 12 s"),
            "[core:music] page player failed: it didn't start in 12 s; using the backup player for ordinary songs");
    }

    #[test]
    fn the_timing_line_runs_from_the_press_to_the_page_playing() {
        assert_eq!(press_line(420, "song", "abcdefghijk", way_name("queue")),
            "[core:music] press to sound: 420 ms, page player (song abcdefghijk, through YouTube Music's own queue)");
        assert_eq!(press_line(95, "Next", "abcdefghijk", ""), "[core:music] press to sound: 95 ms, page player (Next abcdefghijk)");
    }

    #[test]
    fn lists_become_the_pages_songs_with_the_chosen_one_in_them() {
        assert_eq!(video_in("/watch?v=abcdefghijk").as_deref(), Some("abcdefghijk"));
        assert_eq!(video_in("/watch?v=abc"), None);
        assert_eq!(video_in("/browse/MPREb_x"), None);
        let list = json!([
            { "kind": "track", "path": "/watch?v=aaaaaaaaaaa", "id": "aaaaaaaaaaa", "title": "A", "subtitle": "Someone" },
            { "kind": "album", "path": "/browse/MPREb_x", "id": "MPREb_x", "title": "An album" },
            { "kind": "track", "path": "/watch?v=bbbbbbbbbbb", "id": "bbbbbbbbbbb", "title": "B", "upload": true },
        ]);
        let (songs, index) = songs_from(&list, "bbbbbbbbbbb");
        assert_eq!(songs.len(), 2);
        assert_eq!(index, 1);
        assert_eq!(songs[0]["artist"], "Someone");
        assert_eq!(songs[1]["upload"], true);
        let (alone, index) = songs_from(&Value::Null, "ccccccccccc");
        assert_eq!((alone.len(), index), (1, 0));
    }

    #[test]
    fn a_read_without_a_picture_keeps_the_one_core_had_for_the_same_song() {
        let old = json!({ "videoId": "aaaaaaaaaaa", "cover": "https://lh3.googleusercontent.com/x=w544-h544", "artFrom": "page", "albumId": "MPREb_1" });
        let mut none = json!({ "videoId": "aaaaaaaaaaa", "cover": null, "artFrom": "none", "albumId": null });
        keep_known(&old, &mut none);
        assert_eq!(none["cover"], old["cover"]);
        assert_eq!(none["artFrom"], "kept");
        assert_eq!(none["albumId"], "MPREb_1");
        let mut thumb = json!({ "videoId": "aaaaaaaaaaa", "cover": "https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg", "artFrom": "thumbnail" });
        keep_known(&old, &mut thumb);
        assert_eq!(thumb["cover"], old["cover"]);
        // Another song never inherits the picture.
        let mut other = json!({ "videoId": "bbbbbbbbbbb", "cover": null });
        keep_known(&old, &mut other);
        assert!(other["cover"].is_null());
        let mut logged = String::new();
        assert_eq!(art_line(&mut logged, &none).as_deref(), Some("[core:music] art: kept (aaaaaaaaaaa)"));
        assert_eq!(art_line(&mut logged, &none), None);
    }

    #[test]
    fn buttons_show_at_once() {
        let now = json!({ "videoId": "aaaaaaaaaaa", "title": "A", "playing": true, "volume": 0.5, "repeat": "off", "elapsed": 30. });
        let queue = json!({ "current": { "id": "aaaaaaaaaaa#0" }, "next": [{ "id": "bbbbbbbbbbb#0", "uri": "/watch?v=bbbbbbbbbbb", "title": "B", "art": "https://x", "seconds": 200. }] });
        assert_eq!(optimistic_now(&now, &queue, &json!({ "action": "toggle" }))["playing"], false);
        assert_eq!(optimistic_now(&now, &queue, &json!({ "volume": 0.8 }))["volume"], 0.8);
        let next = optimistic_now(&now, &queue, &json!({ "action": "next" }));
        assert_eq!((next["title"].as_str(), next["videoId"].as_str(), next["loading"].as_bool(), next["elapsed"].as_f64()), (Some("B"), Some("bbbbbbbbbbb"), Some(true), Some(0.)));
        let mut one = now.clone();
        one["repeat"] = json!("one");
        assert_eq!(optimistic_now(&one, &queue, &json!({ "action": "next" }))["title"], "A");
        let away = json!({ "videoId": "aaaaaaaaaaa", "playing": false, "elsewhere": true, "notice": "elsewhere" });
        let back = optimistic_now(&away, &queue, &json!({ "action": "toggle" }));
        assert_eq!((back["playing"].as_bool(), back["elsewhere"].as_bool(), back["notice"].is_null()), (Some(true), Some(false), true));
    }

    #[test]
    fn next_and_previous_say_which_way_they_went_once() {
        assert_eq!(step_way_name("queue"), "by queue");
        assert_eq!(step_way_name("navigation"), "by navigation");
        assert_eq!(step_way_name("odd"), "");
        let step = json!({ "what": "next", "way": "navigation", "from": "aaaaaaaaaaa", "to": "bbbbbbbbbbb", "at": 5., "result": "stuck" });
        let (line, key) = step_line(&step, "").unwrap();
        assert!(line.contains("next: didn't move") && line.contains("by navigation"), "{line}");
        assert!(step_line(&step, &key).is_none());
        assert!(step_line(&json!({ "what": "next", "at": 5. }), "").is_none());
        let moved = json!({ "what": "previous", "way": "queue", "from": "aaaaaaaaaaa", "to": "bbbbbbbbbbb", "at": 6., "result": "moved" });
        assert_eq!(step_line(&moved, &key).unwrap().0, "[core:music] previous: by queue, aaaaaaaaaaa → bbbbbbbbbbb");
    }

    #[test]
    fn up_next_changes_show_at_once() {
        let queue = json!({ "current": { "id": "a#0" }, "next": [{ "id": "b#0" }, { "id": "c#0" }, { "id": "d#0" }] });
        let ids = |queue: &Value| queue["next"].as_array().unwrap().iter().map(|entry| entry["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        assert_eq!(ids(&optimistic_queue(&queue, &json!({ "action": "remove", "id": "c#0" }))), ["b#0", "d#0"]);
        assert_eq!(ids(&optimistic_queue(&queue, &json!({ "action": "move", "id": "b#0", "to": 2 }))), ["c#0", "d#0", "b#0"]);
        let jumped = optimistic_queue(&queue, &json!({ "action": "jump", "id": "c#0" }));
        assert_eq!((jumped["current"]["id"].as_str(), ids(&jumped)), (Some("c#0"), vec!["d#0".to_owned()]));
        let added = optimistic_queue(&queue, &json!({ "action": "next", "uri": "/watch?v=eeeeeeeeeee", "entry": { "title": "E" } }));
        assert_eq!(ids(&added)[0], "eeeeeeeeeee#new");
        assert!(optimistic_queue(&Value::Null, &json!({ "action": "remove", "id": "b#0" })).is_null());
    }

    #[test]
    fn a_skip_plays_the_song_core_shows_by_its_id() {
        // Core 4.0.0 (tour 12): Next names the song; the list around it comes along, and its place picks the right copy.
        let list = json!([
            { "kind": "track", "path": "/watch?v=aaaaaaaaaaa", "id": "aaaaaaaaaaa", "title": "A" },
            { "kind": "track", "path": "/watch?v=bbbbbbbbbbb", "id": "bbbbbbbbbbb", "title": "B", "upload": true },
            { "kind": "track", "path": "/watch?v=ccccccccccc", "id": "ccccccccccc", "title": "C" },
            { "kind": "track", "path": "/watch?v=bbbbbbbbbbb", "id": "bbbbbbbbbbb", "title": "B again" },
        ]);
        let (songs, index, what) = goto_args("bbbbbbbbbbb", &list, 3, "next").unwrap();
        assert_eq!((songs.len(), index, what), (4, 3, "Next"));
        assert_eq!(songs[index]["title"].as_str(), Some("B again"));
        // A place that doesn't hold the song falls back to its first copy.
        assert_eq!(goto_args("bbbbbbbbbbb", &list, 0, "previous").unwrap().1, 1);
        assert_eq!(goto_args("ccccccccccc", &list, 2, "up next").unwrap().2, "Up next");
        assert_eq!(goto_args("ccccccccccc", &list, 2, "song ended").unwrap().2, "Song ended");
        // A song that isn't in the list still plays, alone.
        let (alone, at, _) = goto_args("ddddddddddd", &list, 1, "next").unwrap();
        assert_eq!((alone.len(), at, alone[0]["id"].as_str()), (1, 0, Some("ddddddddddd")));
        assert!(goto_args("bad", &list, 0, "next").is_none());
        assert!(goto_args("bbbbbbbbbbb", &list, 0, "radio").is_none());
    }

    #[test]
    fn each_skip_says_what_was_asked_and_what_plays() {
        assert_eq!(goto_line("Next", "bbbbbbbbbbb", Some("aaaaaaaaaaa"), false),
            "[core:music] next: Core asks for bbbbbbbbbbb (from aaaaaaaaaaa); YouTube Music plays it by its id");
        assert!(goto_line("Song ended", "bbbbbbbbbbb", None, true).contains("song ended: Core asks for bbbbbbbbbbb, an upload (from nothing)"));
        let line = press_line(250, "Next", "bbbbbbbbbbb", "picked by its id in YouTube Music's queue");
        assert!(asked_line(&line, "bbbbbbbbbbb", "bbbbbbbbbbb").ends_with("; asked bbbbbbbbbbb, plays bbbbbbbbbbb"));
        assert!(asked_line(&line, "bbbbbbbbbbb", "ccccccccccc").contains("plays ccccccccccc (another id"));
        assert_eq!(step_way_name("goto-list"), "asked for by its id");
        assert_eq!(step_way_name("goto-queue"), "picked by its id in YouTube Music's queue");
        let ended = json!({ "what": "song ended", "way": "goto-list", "from": "aaaaaaaaaaa", "to": "bbbbbbbbbbb", "at": 7., "result": "moved" });
        assert_eq!(step_line(&ended, "").unwrap().0, "[core:music] song ended: asked for by its id, aaaaaaaaaaa → bbbbbbbbbbb");
    }
}
