//! YouTube Music: where each song's audio comes from for the backup player (Core 2.0.0, review "Music"; Awesome
//! Mix's resolver, ported).
//!
//! Core 2.4.0 (the owner's choice, 22 Dec: "Yes, I have Premium"): YouTube Music's own player in Core's signed-in page
//! plays every song, upload and episode (ytm_player.rs). This resolver now serves only the backup player, which plays
//! ordinary songs when that page fails (youtube_music.rs), and it uses no account at all:
//! 0. Core 3.3.0: Aster 1.2's two fast ways first (the service's own app, then its embedded player, asked directly;
//!    youtube_audio.rs `quick`), half a second where they answer.
//! 1. yt-dlp with the `visionos` client first (no JS runtime or PO token needed), then `tv_downgraded,web_embedded`,
//!    then yt-dlp's own default; one retry each (youtube_audio.rs). No account, cookie or sign-in is ever handed to
//!    yt-dlp, and the signed-in page's own player answer is no longer asked for.
//! 2. Your uploads are private to your account: they have no backup ([`NO_BACKUP_FOR_UPLOADS`]).
//!
//! Every address is probed (a 2-byte ranged GET, 4 s) before it is used, so a client YouTube has locked out (its
//! addresses answer 403 on the first byte) hands over to the next. Answers are kept by song id until 3 minutes
//! before they expire, and kept while the song plays, so seeking and Previous never look the song up again; two
//! requests for the same song share one lookup (a later one waits up to 6 s, then looks up on its own). A song
//! YouTube refuses is remembered for 20 seconds; the player skips it (youtube_music.rs). The 30-day list kept by
//! earlier builds (a small JSON file in Core's data folder) is still read, so a song refused for good stays skipped.
//!
//! Core 2.4.0 (2.3.0 review, "playing music", from Legacy's behaviour), for the backup player:
//! - Four ahead ([`ahead`]): as soon as a song starts, the next four (with shuffle on, the four Core will really play,
//!   chosen then: [`plan_ahead`]) are looked up one after another on their own worker, which never holds up a press;
//!   the very next one also starts downloading.
//! - Fresh addresses ([`forget_addresses`]): after the PC slept or Core's player was idle across a restart, and when a
//!   song's address is refused at its first byte (aster-2.log, 2.3.0 tour: "download stopped at byte 0"), every kept
//!   address is dropped, so the next lookup is new.
//! - Ready on highlight ([`ytm_ready`]): with the page as the player, a highlight only makes sure the page is up; on
//!   the backup, it looks the song up as before.

use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use crate::youtube_audio::YouTubeAudio;

/// Where a song plays from: an audio address for the backup player.
pub(crate) enum Source {
    Stream(YouTubeAudio),
}

/// Why an upload won't play on the backup player.
pub(crate) const NO_BACKUP_FOR_UPLOADS: &str = "uploads play only in YouTube Music's own player; they have no backup";

#[derive(Default)]
struct State {
    /// Looked-up audio by video id, with when its address expires.
    ready: HashMap<String, (Instant, YouTubeAudio)>,
    /// The song playing now: never dropped from `ready` while it plays.
    current: Option<String>,
    /// Lookups under way, by id; the receiver turns true when the lookup ends.
    busy: HashMap<String, tokio::sync::watch::Receiver<bool>>,
    /// The next songs in the order Core will play them (with shuffle, chosen when the current song started).
    plan: Vec<String>,
    /// Bumped by each [`ahead`]: an older worker stops.
    ahead_generation: u64,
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

/// `lasting`: whether the refusal may be kept for days (never for an upload; 2.4.0's backup lookups pass false, since
/// without the signed-in page a refusal may be an upload not listed yet); otherwise it is kept 20 seconds.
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
    if !cfg!(test) { crate::youtube_audio::forget_stream(id); } // 3.3.0: Aster's fast routes keep it too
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

async fn look_up(app: &tauri::AppHandle, id: &str) -> Result<Source, String> {
    if is_upload(id) { return Err(NO_BACKUP_FOR_UPLOADS.into()); }
    // 3.3.0 (Aster 1.2): the service's own app and its embedded player answer in half a second; yt-dlp takes ten.
    if let Some(audio) = crate::youtube_audio::quick(app, id).await {
        if probe(&audio).await {
            keep(id, &audio, Duration::from_secs(4 * 3600));
            return Ok(Source::Stream(audio));
        }
        crate::youtube_audio::forget_stream(id);
    }
    let mut reason = String::from("no address");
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
                // Private for one client is private for all (an upload the library hasn't listed yet, perhaps).
                if reason.to_lowercase().contains("private video") { break; }
            }
        }
    }
    remember_refusal(id, &reason, false);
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
    if let Ok(mut state) = STATE.lock() { state.busy.insert(id.clone(), done.clone()); }
    // 2.4.0: a lookup dropped halfway (a newer highlight cancels the last) still clears its mark.
    let _busy = Busy { id: id.clone(), mine: done, finished: Some(finished) };
    look_up(&app, &id).await
}

/// Clears a lookup's busy mark however it ends (finished, failed or dropped).
struct Busy { id: String, mine: tokio::sync::watch::Receiver<bool>, finished: Option<tokio::sync::watch::Sender<bool>> }
impl Drop for Busy {
    fn drop(&mut self) {
        if let Ok(mut state) = STATE.lock() {
            if state.busy.get(&self.id).is_some_and(|other| other.same_channel(&self.mine)) { state.busy.remove(&self.id); }
        }
        if let Some(finished) = self.finished.take() { let _ = finished.send(true); }
    }
}

/// How many songs ahead are made ready (Legacy's AHEAD).
pub(crate) const AHEAD: usize = 4;

/// The next songs Core will play, in order: the first four of `upcoming`, or with `shuffle` the picks already made
/// that are still queued, topped up with new random picks (`pick(n)` gives a number below n).
pub(crate) fn plan_ahead(upcoming: &[String], shuffle: bool, previous: &[String], mut pick: impl FnMut(usize) -> usize) -> Vec<String> {
    if !shuffle { return upcoming.iter().take(AHEAD).cloned().collect(); }
    let mut plan: Vec<String> = previous.iter().filter(|id| upcoming.contains(id)).take(AHEAD).cloned().collect();
    let mut rest: Vec<&String> = upcoming.iter().filter(|id| !plan.contains(id)).collect();
    while plan.len() < AHEAD && !rest.is_empty() {
        let index = pick(rest.len()) % rest.len();
        plan.push(rest.remove(index).clone());
    }
    plan
}

fn random(n: usize) -> usize {
    use std::hash::{BuildHasher, Hasher};
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    hasher.write_u128(SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos());
    (hasher.finish() as usize) % n.max(1)
}

/// Whether `id` would start at once on the backup player: its address is kept.
pub(crate) fn ready_for(id: &str) -> bool { cached(id).is_some() }

/// A song just started: make the next four ready, one after another, on their own worker. `upcoming` is the queue
/// after the current song, as video ids, in order; with `shuffle`, the four are the ones Core will really play.
pub(crate) fn ahead(app: &tauri::AppHandle, upcoming: Vec<String>, shuffle: bool) {
    let (plan, generation) = {
        let Ok(mut state) = STATE.lock() else { return };
        state.plan = plan_ahead(&upcoming, shuffle, &state.plan, random);
        state.ahead_generation += 1;
        (state.plan.clone(), state.ahead_generation)
    };
    if plan.is_empty() { return; }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let current = |gen: u64| STATE.lock().is_ok_and(|state| state.ahead_generation == gen);
        let (mut readied, mut first) = (0, true);
        for id in plan {
            if !current(generation) { return; } // a newer song started: its own worker takes over
            if unplayable(&id).is_some() || is_upload(&id) { first = false; continue; }
            let busy = STATE.lock().is_ok_and(|state| state.busy.contains_key(&id));
            if busy { first = false; continue; }
            match source(app.clone(), id.clone()).await {
                Ok(Source::Stream(media)) => {
                    readied += 1;
                    // The very next song's first bytes come in now, so Next starts it at once.
                    if first { crate::eternal::ytm_native::warm(&media); }
                }
                Err(_) => crate::log::info(&format!("[core:music] couldn't make {id} ready ahead; it is skipped or tried again on its turn")),
            }
            first = false;
        }
        if readied > 0 { crate::log::info(&format!("[core:music] {readied} of the next {} ready", AHEAD.min(upcoming.len()))); }
    });
}

/// With shuffle on: where in `upcoming` the next planned song is (used up: the plan moves on).
pub(crate) fn shuffle_choice(upcoming: &[String]) -> Option<usize> {
    let mut state = STATE.lock().ok()?;
    if state.plan.is_empty() { return None; }
    let pick = state.plan.remove(0);
    upcoming.iter().position(|id| id == &pick)
}

/// The same pick, without using it up (the player lines up the next song before its turn).
pub(crate) fn shuffle_peek(upcoming: &[String]) -> Option<usize> {
    let pick = STATE.lock().ok()?.plan.first().cloned()?;
    upcoming.iter().position(|id| id == &pick)
}

/// Drops every kept address (`why` goes to the log): after the PC slept, or when one was refused at its first byte
/// (they were fetched under the same conditions). `_first_byte`: the refused case (2.4.0's page addresses, which it
/// also passed over, are no longer used).
pub(crate) fn forget_addresses(why: &str, _first_byte: bool) {
    let Ok(mut state) = STATE.lock() else { return };
    let count = state.ready.len();
    state.ready.clear();
    crate::youtube_audio::forget_kept(); // 3.3.0
    crate::log::info(&format!("[core:music] fresh song addresses from now on ({why}; {count} dropped)"));
}

/// Core 2.4.0: ready on highlight. The Music screens ask a moment after a song is highlighted; one lookup at a time,
/// and a newer highlight cancels the one under way. Answers whether the song is ready.
static HIGHLIGHT: Mutex<Option<tokio::sync::watch::Sender<bool>>> = Mutex::new(None);

#[tauri::command]
pub(crate) async fn ytm_ready(app: tauri::AppHandle, id: String) -> Result<bool, String> {
    if id.len() != 11 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') { return Err("youtube-music-content".into()); }
    // 2.4.0: YouTube Music's own player plays it; what readies a press is the page being up, nothing looked up.
    if !crate::eternal::ytm_player::backup_in_use() { return Ok(crate::eternal::ytm_player::warm(&app).await); }
    let (cancel, mut cancelled) = tokio::sync::watch::channel(false);
    if let Some(older) = HIGHLIGHT.lock().ok().and_then(|mut slot| slot.replace(cancel)) { let _ = older.send(true); }
    if unplayable(&id).is_some() || is_upload(&id) { return Ok(false); }
    if cached(&id).is_some() { return Ok(true); }
    tokio::select! {
        biased;
        _ = cancelled.wait_for(|value| *value) => Ok(false),
        result = source(app, id) => Ok(result.is_ok()),
    }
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

    fn ids(list: &[&str]) -> Vec<String> { list.iter().map(|id| id.to_string()).collect() }

    #[test]
    fn four_ahead_in_order_or_the_four_shuffle_will_really_play() {
        let upcoming = ids(&["a", "b", "c", "d", "e", "f", "g"]);
        assert_eq!(plan_ahead(&upcoming, false, &[], |_| 0), ids(&["a", "b", "c", "d"]));
        assert_eq!(plan_ahead(&upcoming[..2], false, &[], |_| 0), ids(&["a", "b"]));
        // Shuffle: picks already made and still queued stay first, in their order; new picks fill up to four.
        let plan = plan_ahead(&upcoming, true, &ids(&["e", "zz", "b"]), |n| n - 1);
        assert_eq!(plan, ids(&["e", "b", "g", "f"]));
        assert_eq!(plan_ahead(&[], true, &[], |_| 0), Vec::<String>::new());
    }

    #[test]
    fn shuffle_plays_the_song_it_made_ready() {
        STATE.lock().unwrap().plan = ids(&["c", "a"]);
        let upcoming = ids(&["a", "b", "c"]);
        assert_eq!(shuffle_peek(&upcoming), Some(2));
        assert_eq!(shuffle_choice(&upcoming), Some(2));
        assert_eq!(shuffle_peek(&upcoming), Some(0));
        STATE.lock().unwrap().plan.clear();
    }

    #[test]
    fn a_cancelled_lookup_clears_its_busy_mark() {
        let (finished, done) = tokio::sync::watch::channel(false);
        STATE.lock().unwrap().busy.insert("eeeeeeeeeee".into(), done.clone());
        drop(Busy { id: "eeeeeeeeeee".into(), mine: done, finished: Some(finished) });
        assert!(!STATE.lock().unwrap().busy.contains_key("eeeeeeeeeee"));
        // Someone else's mark under the same id is left alone.
        let (_other_tx, other) = tokio::sync::watch::channel(false);
        let (finished, mine) = tokio::sync::watch::channel(false);
        STATE.lock().unwrap().busy.insert("fffffffffff".into(), other);
        drop(Busy { id: "fffffffffff".into(), mine, finished: Some(finished) });
        assert!(STATE.lock().unwrap().busy.contains_key("fffffffffff"));
        STATE.lock().unwrap().busy.remove("fffffffffff");
    }

    #[test]
    fn forgetting_addresses_drops_them_all() {
        forget_addresses("test", false);
        assert!(STATE.lock().unwrap().ready.is_empty());
    }
}
