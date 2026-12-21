//! YouTube Music: where each song's audio comes from (Core 2.0.0, review "Music"; Awesome Mix's resolver, ported).
//!
//! In order, for one song:
//! 1. YouTube Music's own signed-in player answer, asked inside Core's signed-in YouTube Music page
//!    (eternal/ytm_page.rs), so the sign-in never leaves that page. Only direct audio addresses count (a ciphered
//!    one is left to yt-dlp, which can decipher it).
//! 2. yt-dlp with the `visionos` client first (no JS runtime or PO token needed), then `tv_downgraded,web_embedded`,
//!    then yt-dlp's own default; one retry each (youtube_audio.rs). No account is ever handed to yt-dlp.
//! 3. Your uploads are private to your account: when the player answer can't give a direct address, the page plays
//!    the upload itself ([`Source::Page`]), never yt-dlp.
//!
//! Every address is probed (a 2-byte ranged GET, 4 s) before it is used, so a client YouTube has locked out (its
//! addresses answer 403 on the first byte) hands over to the next. Answers are kept by song id until 3 minutes
//! before they expire, and kept while the song plays, so seeking and Previous never look the song up again; two
//! requests for the same song share one lookup (a later one waits up to 6 s, then looks up on its own). Songs
//! YouTube refuses for good (private, removed, blocked in the country, copyright) are remembered for 30 days, age
//! checks for 7, anything else for 20 seconds; the player skips them (youtube_music.rs). The list is a small JSON
//! file in Core's data folder, written via a temporary file and a rename.
//!
//! Core 2.1.0 (2.0.0 tour, "uploads say Could not open YouTube Music"): an upload is known by YouTube Music's own
//! player answer (its music video type), not only by having browsed the upload list first; an upload never goes on
//! the 30-day list; and a song is only remembered for long when the signed-in page itself answered for it (when the
//! page couldn't be asked, a "private" or "unavailable" from yt-dlp may be an upload, so the page tries it). The
//! 2.0.0 list, which may hold uploads wrongly refused, is left behind: 2.1.0 keeps a new one.
//!
//! As soon as a song starts, the next one is looked up in the background ([`ahead`]); with shuffle on, the pick of
//! the next song is made then too ([`shuffle_choice`]).

use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use crate::youtube_audio::YouTubeAudio;

/// Where a song plays from.
pub(crate) enum Source {
    /// An audio address for Core's own player.
    Stream(YouTubeAudio),
    /// Played inside Core's signed-in YouTube Music page (uploads).
    Page,
}

#[derive(Default)]
struct State {
    /// Looked-up audio by video id, with when its address expires.
    ready: HashMap<String, (Instant, YouTubeAudio)>,
    /// The song playing now: never dropped from `ready` while it plays.
    current: Option<String>,
    /// Lookups under way, by id; the receiver turns true when the lookup ends.
    busy: HashMap<String, tokio::sync::watch::Receiver<bool>>,
    /// The id shuffle should play next, chosen when the current song started.
    shuffle_pick: Option<String>,
    /// Songs YouTube refused: id → (until, reason, permanent).
    refused: HashMap<String, (u64, String, bool)>,
    refused_loaded: bool,
    /// Your uploads (from the Library's upload lists).
    uploads: HashSet<String>,
    /// What yt-dlp said last, by target address.
    said: HashMap<String, String>,
}

static STATE: LazyLock<Mutex<State>> = LazyLock::new(|| Mutex::new(State::default()));
static PROBE: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .connect_timeout(Duration::from_secs(4)).timeout(Duration::from_secs(4)).build().unwrap_or_default());

const PERMANENT: &[&str] = &["private video", "video unavailable", "this video is not available", "has been removed", "no longer available",
    "account associated with this video has been terminated", "copyright", "not available in your country", "not made this video available"];
const AGE: &[&str] = &["confirm your age", "age-restricted", "inappropriate for some users"];
const CLIENTS: &[Option<&str>] = &[Some("visionos"), Some("tv_downgraded,web_embedded"), None];

fn now_secs() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() }
fn list_path() -> std::path::PathBuf { crate::paths::get().data().join("core-youtube-music-unplayable-2.json") }

fn load_refused(state: &mut State) {
    if state.refused_loaded || cfg!(test) { return; }
    state.refused_loaded = true;
    let Ok(text) = std::fs::read_to_string(list_path()) else { return };
    let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&text) else { return };
    let now = now_secs();
    for (id, entry) in map {
        let until = entry["until"].as_u64().unwrap_or(0);
        if until > now { state.refused.insert(id, (until, entry["reason"].as_str().unwrap_or("unavailable").to_owned(), true)); }
    }
}

fn save_refused(state: &State) {
    if cfg!(test) { return; }
    let now = now_secs();
    let keep: serde_json::Map<String, Value> = state.refused.iter().filter(|(_, (until, _, permanent))| *permanent && *until > now)
        .map(|(id, (until, reason, _))| (id.clone(), json!({ "until": until, "reason": reason }))).collect();
    let path = list_path();
    let temporary = path.with_extension("json.tmp");
    if std::fs::write(&temporary, Value::Object(keep).to_string()).is_ok() && std::fs::rename(&temporary, &path).is_err() {
        let _ = std::fs::remove_file(&temporary);
    }
}

/// Why `id` won't play, when YouTube refused it recently.
pub(crate) fn unplayable(id: &str) -> Option<String> {
    let mut state = STATE.lock().ok()?;
    load_refused(&mut state);
    let (until, reason, _) = state.refused.get(id)?.clone();
    if until <= now_secs() { state.refused.remove(id); return None; }
    Some(reason)
}

/// `lasting`: whether the refusal may be kept for days (only when the signed-in page answered for the song and it
/// isn't an upload); otherwise it is kept 20 seconds, like any passing failure.
fn remember_refusal(id: &str, message: &str, lasting: bool) {
    let lowered = message.to_lowercase();
    let lasting = lasting && !is_upload(id);
    let (seconds, permanent) = if lasting && PERMANENT.iter().any(|marker| lowered.contains(marker)) { (30 * 86_400, true) }
        else if lasting && AGE.iter().any(|marker| lowered.contains(marker)) { (7 * 86_400, true) } else { (20, false) };
    let reason: String = message.rsplit("ERROR: ").next().unwrap_or(message).split(". Use --cookies").next().unwrap_or("").trim().chars().take(240).collect();
    let Ok(mut state) = STATE.lock() else { return };
    load_refused(&mut state);
    state.refused.insert(id.to_owned(), (now_secs() + seconds, if reason.is_empty() { "unavailable".into() } else { reason }, permanent));
    if permanent {
        save_refused(&state);
        crate::log::info(&format!("[core] YouTube Music: {id} won't play; it is skipped from now on"));
    }
}

/// youtube_audio.rs: what yt-dlp said when it failed, for [`remember_refusal`].
pub(crate) fn extractor_said(target: &str, tail: &str) {
    if let Ok(mut state) = STATE.lock() {
        if state.said.len() > 32 { state.said.clear(); }
        state.said.insert(target.to_owned(), tail.chars().take(600).collect());
    }
}
fn said_for(id: &str) -> String {
    STATE.lock().ok().and_then(|mut state| state.said.remove(&format!("https://www.youtube.com/watch?v={id}"))).unwrap_or_default()
}

/// Your uploads, as the Library reads them: they never go to yt-dlp, and they get no radio.
pub(crate) fn remember_uploads(ids: impl IntoIterator<Item = String>) {
    if let Ok(mut state) = STATE.lock() {
        if state.uploads.len() > 20_000 { state.uploads.clear(); }
        load_refused(&mut state);
        let mut cleared = false;
        for id in ids {
            // An upload is never on the unplayable list (2.1.0).
            cleared |= state.refused.remove(&id).is_some();
            state.uploads.insert(id);
        }
        if cleared { save_refused(&state); }
    }
}
pub(crate) fn is_upload(id: &str) -> bool { STATE.lock().is_ok_and(|state| state.uploads.contains(id)) }

/// The song that plays now (kept in the cache however full it gets).
pub(crate) fn playing(id: Option<&str>) {
    if let Ok(mut state) = STATE.lock() { state.current = id.map(str::to_owned); }
}

/// Forgets `id`'s address (it stalled or failed): the next lookup asks again.
pub(crate) fn invalidate(id: &str) {
    if let Ok(mut state) = STATE.lock() { state.ready.remove(id); }
}

fn cached(id: &str) -> Option<YouTubeAudio> {
    let state = STATE.lock().ok()?;
    let (expires, audio) = state.ready.get(id)?;
    (*expires > Instant::now() + Duration::from_secs(180)).then(|| audio.clone())
}

fn keep(id: &str, audio: &YouTubeAudio, life: Duration) {
    let Ok(mut state) = STATE.lock() else { return };
    let now = Instant::now();
    state.ready.retain(|_, (expires, _)| *expires > now + Duration::from_secs(180));
    if state.ready.len() >= 40 {
        let current = state.current.clone();
        state.ready.retain(|key, _| Some(key) == current.as_ref());
    }
    state.ready.insert(id.to_owned(), (now + life, audio.clone()));
}

/// A 2-byte ranged GET: is the address really playable?
async fn probe(audio: &YouTubeAudio) -> bool {
    let Some(url) = crate::youtube_audio::youtube_media_url(&audio.url) else { return false };
    let mut request = PROBE.get(url).header("Range", "bytes=0-1");
    for (name, value) in &audio.http_headers {
        if !matches!(name.to_ascii_lowercase().as_str(), "host" | "content-length" | "connection" | "accept-encoding" | "range" | "cookie") {
            request = request.header(name.as_str(), value.as_str());
        }
    }
    match request.send().await {
        Ok(response) => matches!(response.status().as_u16(), 200 | 206) && response.bytes().await.is_ok(),
        Err(_) => false,
    }
}

/// What the signed-in page said about a song.
enum PageAnswer {
    /// A direct audio address, and how long it lives.
    Audio(YouTubeAudio, Duration),
    /// The page answered, but with no address Core can use (`upload`: YouTube Music says it's one of your uploads).
    NoAddress { reason: String, upload: bool },
}

/// The signed-in page's player answer, as an address (the best audio format it gives without a cipher). Err when
/// the page couldn't be asked at all.
async fn from_page(app: &tauri::AppHandle, id: &str) -> Result<PageAnswer, String> {
    let answer = crate::eternal::ytm_page::call(app, "player", json!({ "id": id }), Duration::from_secs(12)).await?;
    let upload = answer["upload"].as_bool().unwrap_or(false);
    if upload { remember_uploads([id.to_owned()]); }
    let status = answer["status"].as_str().unwrap_or_default();
    if !status.is_empty() && status != "OK" {
        let reason = answer["reason"].as_str().filter(|reason| !reason.is_empty()).unwrap_or(status).to_owned();
        return Ok(PageAnswer::NoAddress { reason, upload });
    }
    let Some(best) = answer["formats"].as_array().and_then(|formats| formats.iter()
        .filter(|format| format["url"].as_str().is_some_and(|url| crate::youtube_audio::youtube_media_url(url).is_some()))
        .max_by_key(|format| format["bitrate"].as_u64().unwrap_or(0))) else {
        return Ok(PageAnswer::NoAddress { reason: "player answer contained no direct audio address".into(), upload });
    };
    let seconds = answer["seconds"].as_f64().filter(|value| *value > 0.)
        .or_else(|| best["ms"].as_f64().filter(|value| *value > 0.).map(|ms| ms / 1000.));
    let audio: YouTubeAudio = serde_json::from_value(json!({
        "id": id, "title": answer["title"].as_str().unwrap_or_default(), "url": best["url"], "duration": seconds,
        "http_headers": { "Referer": "https://music.youtube.com/", "Origin": "https://music.youtube.com",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" },
    })).map_err(|_| "player answer unreadable")?;
    let life = answer["expires"].as_u64().filter(|value| *value > 0).unwrap_or(14_400).clamp(300, 21_600);
    Ok(PageAnswer::Audio(audio, Duration::from_secs(life)))
}

async fn look_up(app: &tauri::AppHandle, id: &str) -> Result<Source, String> {
    // Whether the signed-in page answered for this song: only then may a refusal be kept for days.
    let mut answered = false;
    let mut reason = match from_page(app, id).await {
        Ok(PageAnswer::Audio(audio, life)) => {
            answered = true;
            if probe(&audio).await { keep(id, &audio, life); return Ok(Source::Stream(audio)); }
            "the player answer's address was refused".to_owned()
        }
        Ok(PageAnswer::NoAddress { reason, upload }) => {
            if upload { return Ok(Source::Page); }
            answered = true;
            reason
        }
        Err(error) => {
            crate::log::info(&format!("[core] YouTube Music page couldn't answer for {id} ({})", error.chars().take(120).collect::<String>()));
            error
        }
    };
    if is_upload(id) { return Ok(Source::Page); }
    for client in CLIENTS {
        match crate::youtube_audio::resolve_with_client(app, id, *client).await {
            Ok(audio) => {
                if probe(&audio).await {
                    keep(id, &audio, Duration::from_secs(4 * 3600));
                    return Ok(Source::Stream(audio));
                }
                crate::log::info(&format!("[core] YouTube Music: client {} gave an address the server refused for {id}", client.unwrap_or("default")));
            }
            Err(error) => {
                let said = said_for(id);
                let limited = error.contains("limiting requests");
                reason = if said.is_empty() { error } else { said };
                // A limit comes from YouTube: another client would get the same.
                if limited { return Err(reason); }
                // Private for one client is private for all: straight to the page.
                if reason.to_lowercase().contains("private video") { break; }
            }
        }
    }
    // A private or "unavailable" song may be an upload the page couldn't confirm: the page tries before Core gives up.
    let lowered = reason.to_lowercase();
    if lowered.contains("private video") || (!answered && lowered.contains("video unavailable")) {
        return Ok(Source::Page);
    }
    remember_refusal(id, &reason, answered);
    Err(reason)
}

/// Where `id` plays from: the kept answer when it's fresh, a lookup under way, or a new lookup.
pub(crate) async fn source(app: tauri::AppHandle, id: String) -> Result<Source, String> {
    if let Some(reason) = unplayable(&id) { return Err(reason); }
    if let Some(audio) = cached(&id) { return Ok(Source::Stream(audio)); }
    let waiting = STATE.lock().ok().and_then(|state| state.busy.get(&id).cloned());
    if let Some(mut done) = waiting {
        // Playback never waits long behind a slow background lookup.
        let _ = tokio::time::timeout(Duration::from_secs(6), done.wait_for(|finished| *finished)).await;
        if let Some(audio) = cached(&id) { return Ok(Source::Stream(audio)); }
        if let Some(reason) = unplayable(&id) { return Err(reason); }
    }
    let (finished, done) = tokio::sync::watch::channel(false);
    if let Ok(mut state) = STATE.lock() { state.busy.insert(id.clone(), done); }
    let result = look_up(&app, &id).await;
    if let Ok(mut state) = STATE.lock() { state.busy.remove(&id); }
    let _ = finished.send(true);
    result
}

/// A song just started: look up the one after it. `upcoming` is the queue after the current song, as video ids, in
/// order. With `shuffle`, one of them is picked now and remembered for [`shuffle_choice`].
pub(crate) fn ahead(app: &tauri::AppHandle, upcoming: Vec<String>, shuffle: bool) {
    if upcoming.is_empty() { return; }
    let next = if shuffle {
        upcoming[SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().subsec_nanos() as usize % upcoming.len()].clone()
    } else { upcoming[0].clone() };
    if let Ok(mut state) = STATE.lock() { state.shuffle_pick = shuffle.then(|| next.clone()); }
    if cached(&next).is_some() || unplayable(&next).is_some() || is_upload(&next) { return; }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // A moment's grace, so the song that just started gets the network first.
        tokio::time::sleep(Duration::from_secs(3)).await;
        if STATE.lock().is_ok_and(|state| state.busy.contains_key(&next)) { return; }
        if source(app, next).await.is_err() {
            crate::log::info("[core] YouTube Music: couldn't prepare the next song; it is skipped or tried again on its turn");
        }
    });
}

/// With shuffle on: where in `upcoming` the song picked by [`ahead`] is, if it is still there.
pub(crate) fn shuffle_choice(upcoming: &[String]) -> Option<usize> {
    let pick = STATE.lock().ok()?.shuffle_pick.take()?;
    upcoming.iter().position(|id| id == &pick)
}

/// The same pick, without using it up (the player lines up the next song before its turn).
pub(crate) fn shuffle_peek(upcoming: &[String]) -> Option<usize> {
    let pick = STATE.lock().ok()?.shuffle_pick.clone()?;
    upcoming.iter().position(|id| id == &pick)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn refusals_are_kept_by_kind() {
        remember_refusal("aaaaaaaaaaa", "ERROR: [youtube] aaaaaaaaaaa: Video unavailable. This video has been removed", true);
        remember_refusal("bbbbbbbbbbb", "connection reset", true);
        remember_refusal("ccccccccccc", "ERROR: [youtube] ccccccccccc: Video unavailable", false);
        remember_uploads(["ddddddddddd".to_owned()]);
        remember_refusal("ddddddddddd", "ERROR: [youtube] ddddddddddd: Video unavailable", true);
        let state = STATE.lock().unwrap();
        assert!(state.refused["aaaaaaaaaaa"].2);
        assert!(!state.refused["bbbbbbbbbbb"].2);
        assert!(state.refused["bbbbbbbbbbb"].0 <= now_secs() + 20);
        assert!(!state.refused["ccccccccccc"].2);
        assert!(!state.refused["ddddddddddd"].2);
    }
}
