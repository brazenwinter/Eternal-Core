//! Core 3.4.0 (build-notes "Simkl in place of Trakt", his words 27 Dec 2:50 PM ET: "Yes, use Simkl"): Simkl carries his
//! place and watched marks between Core on the TV and Nuvio on his handhelds. It replaces the Trakt bridge, which never
//! shipped (free Trakt accounts allow one outside app; Core and Nuvio need two).
//!
//! Simkl's own rules (api.simkl.org: /api-rules, /resources/rate-limits, /guides/scrobble, the AUTH V2 device flow; read
//! 27 Dec 2026), and what Core does about each:
//! - The client_id is public and may ship; a client_secret must never ship. Core registers as a "TV, devices & command line"
//!   app and signs in with the device flow (a code on his phone), which needs no secret. Core holds no secret at all.
//! - Core's client_id comes from the build (CORE_SIMKL_CLIENT_ID at compile time) or from Windows Credential Manager
//!   ("Core/simkl-client-id"). Without one the Settings row stays hidden and nothing here runs.
//! - 10 reads and 1 write a second; with AUTH V2, 500 requests a day for a free user, shared by all his apps. Core sends
//!   writes one at a time at least 1.1 s apart, drops a repeat of the same scrobble within 20 s, stops reading when the
//!   day's allowance is nearly spent (X-RateLimit-Remaining) and waits out a daily 429 (Retry-After).
//! - No background polling. Core asks /sync/activities first, on start or a visible action at most every 20 minutes (the
//!   front end's throttle), and reads /sync/playback only when its playback stamp changed.
//! - start / pause / stop carry progress 0 to 100; stop at 80 or more marks watched, below that Simkl keeps a saved place.
//! - Saved places last 7 days on a free account: a place missing on Simkl never erases Core's or Stremio's (the front end
//!   only adds or replaces with a newer place, never removes).
//! - Titles shown from Simkl data link to their Simkl page (`page` on each place, simkl.com/<kind>/<id>/<slug>).
//!
//! The sign-in (access and refresh token) lives in Credential Manager ("Core/simkl-token"), never in a file, never logged,
//! never sent to the page. Off until he connects. Nothing here logs a token, a code, the client_id or an address with a query.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const API: &str = "https://api.simkl.com";
const TOKEN: &str = "simkl-token";
const APP_NAME: &str = "core";
const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
/// Below this many requests left today, Core stops reading (scrobbles still go).
const KEEP_FOR_WRITES: u64 = 25;

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .timeout(Duration::from_secs(15)).user_agent(format!("{APP_NAME}/{APP_VERSION}")).build().unwrap_or_default());

/// The device code being shown on the TV while he connects (only this run, never written down).
static PENDING: LazyLock<Mutex<Option<Pending>>> = LazyLock::new(|| Mutex::new(None));
/// Writes go one at a time, at least 1.1 s apart (Simkl: 1 POST a second).
static WRITE_LOCK: LazyLock<tokio::sync::Mutex<Option<Instant>>> = LazyLock::new(|| tokio::sync::Mutex::new(None));
static GATE: LazyLock<Mutex<Gate>> = LazyLock::new(|| Mutex::new(Gate::default()));
/// The last playback list and the activities stamp it was read at (this run only).
static CACHE: LazyLock<Mutex<Cache>> = LazyLock::new(|| Mutex::new(Cache::default()));

#[derive(Clone)]
struct Pending { device_code: String, expires_at: u64 }

#[derive(Default)]
struct Gate { hold_until: u64, remaining: Option<u64>, recent: HashMap<String, Instant> }

#[derive(Default)]
struct Cache { stamp: Option<String>, list: Vec<Paused> }

#[derive(Serialize, Deserialize, Clone)]
struct Token { access: String, refresh: String, expires_at: u64, #[serde(default)] scope: String }

fn now() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

/// Core's own Simkl client_id: from the build, else from Credential Manager. Public, but still never logged.
fn client_id() -> Option<String> {
    option_env!("CORE_SIMKL_CLIENT_ID").map(str::to_owned).filter(|v| !v.trim().is_empty())
        .or_else(|| super::vault::get("simkl-client-id"))
        // An entry typed with Windows' own Credential Manager or cmdkey is stored as UTF-16: drop its NULs (the id is ASCII).
        .map(|v| v.replace('\0', "").trim().to_owned()).filter(|v| !v.is_empty())
}

fn read_token() -> Option<Token> { serde_json::from_str(&super::vault::get_held(TOKEN)?).ok() }
fn save_token(token: &Token) -> Result<(), String> {
    super::vault::set_held(TOKEN, &serde_json::to_string(token).map_err(|e| e.to_string())?)
}

/// A token answer (`/oauth2/token`); `old_refresh` is kept when a refresh answer leaves it out (Simkl's are non-rotating).
fn token_from(body: &Value, old_refresh: Option<&str>) -> Option<Token> {
    let access = body.get("access_token")?.as_str()?.to_owned();
    let refresh = body.get("refresh_token").and_then(Value::as_str).or(old_refresh)?.to_owned();
    let expires_in = body.get("expires_in").and_then(Value::as_u64).unwrap_or(604_800);
    let scope = body.get("scope").and_then(Value::as_str).unwrap_or_default().to_owned();
    Some(Token { access, refresh, expires_at: now() + expires_in, scope })
}

pub(crate) fn can_write(scope: &str) -> bool { scope.split_whitespace().any(|s| s == "media:write") }

/// What a device-flow poll answer means: HTTP status plus the `error` word Simkl sends. Simkl has no "denied" answer;
/// the code simply runs out, so the TV keeps its own time limit (expires_in).
pub(crate) fn poll_word(status: u16, error: &str) -> &'static str {
    match (status, error) {
        (200, _) => "connected",
        (_, "authorization_pending") => "pending",
        (_, "slow_down") | (429, _) => "slow",
        (_, "expired_token") => "expired",
        (_, "access_denied") => "denied",
        (401, _) | (_, "invalid_client") => "badapp",
        _ => "pending",
    }
}

/// A Stremio id as Simkl's item: "tt123" (a film) or "tt123:1:5" (an episode). Only IMDb ids are sent.
pub(crate) fn simkl_item(id: &str, kind: &str) -> Option<Value> {
    let mut parts = id.split(':');
    let imdb = parts.next()?;
    if !imdb.starts_with("tt") || imdb.len() < 3 || !imdb[2..].bytes().all(|b| b.is_ascii_digit()) { return None; }
    match (parts.next(), parts.next()) {
        (Some(season), Some(episode)) => {
            let (season, episode) = (season.parse::<u32>().ok()?, episode.parse::<u32>().ok()?);
            Some(json!({ "show": { "ids": { "imdb": imdb } }, "episode": { "season": season, "number": episode } }))
        }
        _ if kind == "movie" => Some(json!({ "movie": { "ids": { "imdb": imdb } } })),
        _ => None,
    }
}

/// Progress for a scrobble: 0 to 100 with at most two decimals (Simkl's format).
pub(crate) fn progress_of(progress: f64) -> f64 {
    if !progress.is_finite() { return 0.0; }
    (progress.clamp(0.0, 100.0) * 100.0).round() / 100.0
}

/// Whether a read may go now: not while Simkl asked Core to wait, and not when today's allowance is nearly spent.
fn may_read() -> Result<(), String> {
    let gate = GATE.lock().map_err(|_| "busy")?;
    if now() < gate.hold_until { return Err("Simkl asked Core to wait a while".into()); }
    if gate.remaining.is_some_and(|left| left < KEEP_FOR_WRITES) { return Err("Saving today's Simkl allowance for what you watch".into()); }
    Ok(())
}

/// Reads Simkl's rate headers after every answer: what's left today, and a daily 429's wait.
fn note_limits(response: &reqwest::Response) {
    let header = |name: &str| response.headers().get(name).and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<u64>().ok());
    let Ok(mut gate) = GATE.lock() else { return };
    if let Some(left) = header("x-ratelimit-remaining") { gate.remaining = Some(left); }
    if response.status().as_u16() == 429 {
        if let Some(wait) = header("retry-after") {
            gate.hold_until = now() + wait.min(36 * 3600);
            crate::log::warn(&format!("[core:simkl] today's allowance is spent; Core waits {} min", wait / 60));
        }
    }
}

/// The query every call carries (client_id, app-name, app-version).
fn query(id: &str) -> [(&'static str, String); 3] {
    [("client_id", id.to_owned()), ("app-name", APP_NAME.to_owned()), ("app-version", APP_VERSION.to_owned())]
}

/// A valid access token, refreshed first when it's within a day of running out (access 7 days, refresh 180, sliding).
async fn access(id: &str) -> Result<String, String> {
    let token = read_token().ok_or("Simkl isn't connected")?;
    if token.expires_at > now() + 86_400 { return Ok(token.access); }
    let response = CLIENT.post(format!("{API}/oauth2/token")).query(&query(id))
        .form(&[("grant_type", "refresh_token"), ("client_id", id), ("refresh_token", token.refresh.as_str())])
        .send().await.map_err(|_| "Couldn't reach Simkl")?;
    note_limits(&response);
    if !response.status().is_success() {
        crate::log::warn(&format!("[core:simkl] the sign-in couldn't be renewed ({}); connect again in Settings", response.status().as_u16()));
        return Err("Simkl's sign-in ran out; connect again".into());
    }
    let body: Value = response.json().await.map_err(|_| "Simkl answered oddly")?;
    let mut fresh = token_from(&body, Some(&token.refresh)).ok_or("Simkl answered oddly")?;
    if fresh.scope.is_empty() { fresh.scope = token.scope.clone(); }
    let keep = fresh.clone();
    tauri::async_runtime::spawn_blocking(move || save_token(&keep)).await.map_err(|e| e.to_string())??;
    crate::log::info("[core:simkl] sign-in renewed");
    Ok(fresh.access)
}

#[derive(Serialize)]
pub struct SimklStatus { configured: bool, connected: bool, can_write: bool }

#[tauri::command]
pub async fn simkl_status() -> SimklStatus {
    tauri::async_runtime::spawn_blocking(|| {
        let configured = client_id().is_some();
        let token = if configured { read_token() } else { None };
        let connected = token.is_some();
        SimklStatus { configured, connected, can_write: token.is_some_and(|t| can_write(&t.scope)) }
    }).await.unwrap_or(SimklStatus { configured: false, connected: false, can_write: false })
}

#[derive(Serialize)]
pub struct DeviceCode { user_code: String, verification_url: String, verification_url_complete: String, expires_in: u64, interval: u64 }

/// Step one: a code to enter at simkl.com/pin on his phone (the QR code opens it with the code filled in).
#[tauri::command]
pub async fn simkl_connect_start() -> Result<DeviceCode, String> {
    let id = tauri::async_runtime::spawn_blocking(client_id).await.map_err(|e| e.to_string())?.ok_or("Core's Simkl app isn't set up yet")?;
    let response = CLIENT.post(format!("{API}/oauth2/device")).query(&query(&id))
        .form(&[("client_id", id.as_str()), ("scope", "media:read media:write")]).send().await
        .map_err(|_| "Couldn't reach Simkl")?;
    note_limits(&response);
    let status = response.status().as_u16();
    if status == 401 {
        crate::log::warn("[core:simkl] connect: Simkl doesn't know Core's app (it must be a V2 \"TV, devices\" app)");
        return Err("Simkl doesn't recognise Core's app. It needs to be a TV and devices app.".into());
    }
    if !response.status().is_success() { return Err(format!("Simkl said no ({status})")); }
    let body: Value = response.json().await.map_err(|_| "Simkl answered oddly")?;
    let device_code = body.get("device_code").and_then(Value::as_str).ok_or("Simkl answered oddly")?.to_owned();
    let expires_in = body.get("expires_in").and_then(Value::as_u64).unwrap_or(900);
    *PENDING.lock().map_err(|_| "busy")? = Some(Pending { device_code, expires_at: now() + expires_in });
    crate::log::info("[core:simkl] connect: a code is on the TV");
    let url = body.get("verification_uri").and_then(Value::as_str).unwrap_or("https://simkl.com/pin").to_owned();
    Ok(DeviceCode {
        user_code: body.get("user_code").and_then(Value::as_str).unwrap_or_default().to_owned(),
        verification_url_complete: body.get("verification_uri_complete").and_then(Value::as_str).map(str::to_owned).unwrap_or_else(|| url.clone()),
        verification_url: url, expires_in, interval: body.get("interval").and_then(Value::as_u64).unwrap_or(5).max(1),
    })
}

/// Step two, every `interval` seconds: "pending", "slow", "connected", "expired", "denied" or "badapp".
#[tauri::command]
pub async fn simkl_connect_poll() -> Result<String, String> {
    let pending = PENDING.lock().map_err(|_| "busy")?.clone().ok_or("No code is waiting")?;
    if now() > pending.expires_at { *PENDING.lock().map_err(|_| "busy")? = None; return Ok("expired".into()); }
    let id = tauri::async_runtime::spawn_blocking(client_id).await.map_err(|e| e.to_string())?.ok_or("Core's Simkl app isn't set up")?;
    let response = CLIENT.post(format!("{API}/oauth2/token")).query(&query(&id))
        .form(&[("grant_type", "urn:ietf:params:oauth:grant-type:device_code"), ("client_id", id.as_str()), ("device_code", pending.device_code.as_str())])
        .send().await.map_err(|_| "Couldn't reach Simkl")?;
    note_limits(&response);
    let status = response.status().as_u16();
    let body: Value = response.json().await.unwrap_or(Value::Null);
    let word = poll_word(status, body.get("error").and_then(Value::as_str).unwrap_or_default());
    if word == "connected" {
        let token = token_from(&body, None).ok_or("Simkl answered oddly")?;
        if !can_write(&token.scope) { crate::log::warn("[core:simkl] connected read-only; Simkl didn't give Core leave to send what you watch"); }
        tauri::async_runtime::spawn_blocking(move || save_token(&token)).await.map_err(|e| e.to_string())??;
        if let Ok(mut cache) = CACHE.lock() { *cache = Cache::default(); }
        crate::log::info("[core:simkl] connected");
    }
    if word == "badapp" { crate::log::warn("[core:simkl] connect: Simkl doesn't know Core's app"); }
    if matches!(word, "connected" | "expired" | "denied" | "badapp") { *PENDING.lock().map_err(|_| "busy")? = None; }
    Ok(word.into())
}

/// Disconnect: the sign-in is revoked at Simkl where it can be (revoking one token revokes both), and cleared here.
#[tauri::command]
pub async fn simkl_disconnect() -> Result<(), String> {
    let (token, id) = tauri::async_runtime::spawn_blocking(|| (read_token(), client_id())).await.map_err(|e| e.to_string())?;
    if let (Some(token), Some(id)) = (token, id) {
        let _ = CLIENT.post(format!("{API}/oauth2/revoke")).query(&query(&id))
            .form(&[("client_id", id.as_str()), ("token", token.refresh.as_str())]).send().await;
    }
    tauri::async_runtime::spawn_blocking(|| super::vault::set_held(TOKEN, "")).await.map_err(|e| e.to_string())??;
    if let Ok(mut cache) = CACHE.lock() { *cache = Cache::default(); }
    crate::log::info("[core:simkl] disconnected");
    Ok(())
}

/// Whether this scrobble repeats the same one within 20 s (Simkl throttles those; nothing is counted twice).
pub(crate) fn repeated(recent: &mut HashMap<String, Instant>, key: &str, at: Instant) -> bool {
    recent.retain(|_, then| at.saturating_duration_since(*then) < Duration::from_secs(20));
    if recent.contains_key(key) { return true; }
    recent.insert(key.to_owned(), at);
    false
}

/// Scrobble: `action` is "start", "pause" or "stop"; `progress` 0 to 100 (stop at 80 or more marks watched). Quiet when
/// Simkl isn't connected or can't take writes.
#[tauri::command]
pub async fn simkl_scrobble(id: String, kind: String, action: String, progress: f64) -> Result<(), String> {
    if !matches!(action.as_str(), "start" | "pause" | "stop") { return Err("Unknown scrobble".into()); }
    let (token, app) = tauri::async_runtime::spawn_blocking(|| (read_token(), client_id())).await.map_err(|e| e.to_string())?;
    let (Some(token), Some(app)) = (token, app) else { return Ok(()) };
    if !can_write(&token.scope) { return Ok(()); }
    let Some(mut body) = simkl_item(&id, &kind) else { return Ok(()) };
    let progress = progress_of(progress);
    body["progress"] = json!(progress);
    {
        let mut gate = GATE.lock().map_err(|_| "busy")?;
        if now() < gate.hold_until { return Ok(()); }
        if repeated(&mut gate.recent, &format!("{id}|{action}"), Instant::now()) { return Ok(()); }
    }
    let mut last = WRITE_LOCK.lock().await;
    if let Some(at) = *last {
        let gap = Duration::from_millis(1100).saturating_sub(at.elapsed());
        if !gap.is_zero() { tokio::time::sleep(gap).await; }
    }
    let bearer = access(&app).await?;
    let response = CLIENT.post(format!("{API}/scrobble/{action}")).query(&query(&app)).bearer_auth(bearer).json(&body).send().await;
    *last = Some(Instant::now());
    drop(last);
    let response = response.map_err(|_| "Couldn't reach Simkl")?;
    note_limits(&response);
    let status = response.status().as_u16();
    // 409: Simkl already counted this one within the hour, which is fine. 404: it couldn't match the title.
    if status >= 400 && status != 409 { crate::log::warn(&format!("[core:simkl] scrobble {action} answered {status}")); }
    else if action != "pause" { crate::log::info(&format!("[core:simkl] scrobble {action} at {}%", progress.round())); }
    Ok(())
}

#[derive(Serialize, Clone)]
pub struct Paused { id: String, kind: String, progress: f64, paused_at: String, runtime: Option<u64>, title: String,
    episode_title: Option<String>, page: Option<String> }

/// The playback stamps out of /sync/activities (films, shows, anime), or None when it has none.
pub(crate) fn playback_stamp(activities: &Value) -> Option<String> {
    let parts: Vec<&str> = ["movies", "tv_shows", "anime"].iter()
        .map(|kind| activities.get(*kind).and_then(|v| v.get("playback")).and_then(Value::as_str).unwrap_or("")).collect();
    if parts.iter().all(|p| p.is_empty()) { None } else { Some(parts.join("|")) }
}

/// His saved places at Simkl (films and episodes with IMDb ids), for Continue watching. Asks /sync/activities first and
/// reads /sync/playback only when its playback stamp moved; the front end calls this at most every 20 minutes.
#[tauri::command]
pub async fn simkl_playback() -> Result<Vec<Paused>, String> {
    let (token, app) = tauri::async_runtime::spawn_blocking(|| (read_token(), client_id())).await.map_err(|e| e.to_string())?;
    let (Some(_), Some(app)) = (token, app) else { return Ok(Vec::new()) };
    may_read()?;
    let bearer = access(&app).await?;
    let response = CLIENT.get(format!("{API}/sync/activities")).query(&query(&app)).bearer_auth(&bearer).send().await
        .map_err(|_| "Couldn't reach Simkl")?;
    note_limits(&response);
    if !response.status().is_success() { return Err(format!("Simkl answered {}", response.status().as_u16())); }
    let activities: Value = response.json().await.map_err(|_| "Simkl answered oddly")?;
    let stamp = playback_stamp(&activities);
    {
        let cache = CACHE.lock().map_err(|_| "busy")?;
        if stamp.is_some() && cache.stamp == stamp {
            crate::log::info(&format!("[core:simkl] places unchanged ({} kept)", cache.list.len()));
            return Ok(cache.list.clone());
        }
    }
    may_read()?;
    let response = CLIENT.get(format!("{API}/sync/playback")).query(&query(&app)).bearer_auth(&bearer).send().await
        .map_err(|_| "Couldn't reach Simkl")?;
    note_limits(&response);
    if !response.status().is_success() { return Err(format!("Simkl answered {}", response.status().as_u16())); }
    let list: Vec<Value> = response.json().await.map_err(|_| "Simkl answered oddly")?;
    let out: Vec<Paused> = list.iter().filter_map(paused_of).collect();
    crate::log::info(&format!("[core:simkl] read {} saved places", out.len()));
    if let Ok(mut cache) = CACHE.lock() { *cache = Cache { stamp, list: out.clone() }; }
    Ok(out)
}

fn text(value: &Value, key: &str) -> String { value.get(key).and_then(Value::as_str).unwrap_or_default().to_owned() }

/// A title's own page at Simkl: simkl.com/<movies|tv|anime>/<numeric id>/<slug>.
pub(crate) fn simkl_page(section: &str, ids: Option<&Value>) -> Option<String> {
    let ids = ids?;
    let id = ids.get("simkl").and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.parse().ok())))?;
    let path = match section { "movie" => "movies", "show" => "tv", "anime" => "anime", _ => return None };
    let slug: String = ids.get("slug").and_then(Value::as_str).unwrap_or("").chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect::<String>().to_ascii_lowercase();
    Some(if slug.is_empty() { format!("https://simkl.com/{path}/{id}") } else { format!("https://simkl.com/{path}/{id}/{slug}") })
}

fn minutes(value: Option<&Value>) -> Option<u64> {
    value.and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f.round() as u64))).filter(|m| *m > 0)
}

pub(crate) fn paused_of(entry: &Value) -> Option<Paused> {
    let progress = entry.get("progress")?.as_f64()?;
    let paused_at = entry.get("paused_at").or_else(|| entry.get("watched_at"))?.as_str()?.to_owned();
    match entry.get("type")?.as_str()? {
        "movie" => {
            let movie = entry.get("movie")?;
            let imdb = movie.pointer("/ids/imdb")?.as_str()?;
            Some(Paused { id: imdb.to_owned(), kind: "movie".into(), progress, paused_at, runtime: minutes(movie.get("runtime")),
                title: text(movie, "title"), episode_title: None, page: simkl_page("movie", movie.get("ids")) })
        }
        "episode" => {
            let (section, show) = if let Some(show) = entry.get("show") { ("show", show) } else { ("anime", entry.get("anime")?) };
            let imdb = show.pointer("/ids/imdb")?.as_str()?;
            let episode = entry.get("episode")?;
            let season = episode.get("season").and_then(Value::as_u64).or_else(|| episode.get("tvdb_season").and_then(Value::as_u64))?;
            let number = episode.get("number").and_then(Value::as_u64).or_else(|| episode.get("tvdb_number").and_then(Value::as_u64))?;
            Some(Paused { id: format!("{imdb}:{season}:{number}"), kind: "series".into(), progress, paused_at,
                runtime: minutes(episode.get("runtime")).or_else(|| minutes(show.get("runtime"))), title: text(show, "title"),
                episode_title: episode.get("title").and_then(Value::as_str).map(str::to_owned), page: simkl_page(section, show.get("ids")) })
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stremio_ids_become_simkl_items() {
        assert_eq!(simkl_item("tt0111161", "movie").unwrap(), json!({ "movie": { "ids": { "imdb": "tt0111161" } } }));
        assert_eq!(simkl_item("tt0903747:2:5", "series").unwrap(),
            json!({ "show": { "ids": { "imdb": "tt0903747" } }, "episode": { "season": 2, "number": 5 } }));
        assert!(simkl_item("kitsu:123", "series").is_none());
        assert!(simkl_item("tt0903747", "series").is_none());
    }

    #[test]
    fn device_poll_answers_are_read_as_simkl_documents_them() {
        assert_eq!(poll_word(200, ""), "connected");
        assert_eq!(poll_word(400, "authorization_pending"), "pending");
        assert_eq!(poll_word(400, "slow_down"), "slow");
        assert_eq!(poll_word(400, "expired_token"), "expired");
        assert_eq!(poll_word(401, "invalid_client"), "badapp");
        assert_eq!(poll_word(500, ""), "pending");
    }

    #[test]
    fn tokens_keep_the_old_refresh_and_know_their_scope() {
        let fresh = token_from(&json!({ "access_token": "a", "refresh_token": "r", "expires_in": 604800, "scope": "media:read media:write" }), None).unwrap();
        assert!(can_write(&fresh.scope));
        let renewed = token_from(&json!({ "access_token": "b", "expires_in": 604800 }), Some("r")).unwrap();
        assert_eq!(renewed.refresh, "r");
        assert!(!can_write("media:read"));
        assert!(token_from(&json!({ "access_token": "a" }), None).is_none());
    }

    #[test]
    fn progress_has_two_decimals_and_stays_in_range() {
        assert_eq!(progress_of(41.23456), 41.23);
        assert_eq!(progress_of(140.0), 100.0);
        assert_eq!(progress_of(f64::NAN), 0.0);
    }

    #[test]
    fn the_same_scrobble_within_twenty_seconds_is_sent_once() {
        let mut recent = HashMap::new();
        let at = Instant::now();
        assert!(!repeated(&mut recent, "tt1|start", at));
        assert!(repeated(&mut recent, "tt1|start", at + Duration::from_secs(5)));
        assert!(!repeated(&mut recent, "tt1|pause", at + Duration::from_secs(6)));
        assert!(!repeated(&mut recent, "tt1|start", at + Duration::from_secs(26)));
    }

    #[test]
    fn activities_give_one_playback_stamp() {
        let a = json!({ "all": "x", "movies": { "playback": "2026-12-27T10:00:00Z" }, "tv_shows": { "playback": "2026-12-26T10:00:00Z" } });
        assert_eq!(playback_stamp(&a).unwrap(), "2026-12-27T10:00:00Z|2026-12-26T10:00:00Z|");
        assert!(playback_stamp(&json!({ "all": "x" })).is_none());
    }

    #[test]
    fn saved_places_keep_only_imdb_items_and_link_to_simkl() {
        let film = json!({ "id": 7, "type": "movie", "progress": 41.5, "paused_at": "2027-01-09T21:00:00Z",
            "movie": { "title": "Heat", "year": 1995, "runtime": 170, "ids": { "imdb": "tt1", "simkl": 53536, "slug": "heat" } } });
        let p = paused_of(&film).unwrap();
        assert_eq!((p.id.as_str(), p.kind.as_str(), p.runtime, p.title.as_str()), ("tt1", "movie", Some(170), "Heat"));
        assert_eq!(p.page.as_deref(), Some("https://simkl.com/movies/53536/heat"));
        let episode = json!({ "type": "episode", "progress": 10, "paused_at": "x", "episode": { "season": 1, "number": 3, "title": "Pilot" },
            "show": { "title": "Show", "ids": { "imdb": "tt2", "simkl": "17465" } } });
        let e = paused_of(&episode).unwrap();
        assert_eq!(e.id, "tt2:1:3");
        assert_eq!(e.page.as_deref(), Some("https://simkl.com/tv/17465"));
        assert!(paused_of(&json!({ "type": "movie", "progress": 1.0, "paused_at": "x", "movie": { "ids": {} } })).is_none());
        let anime = json!({ "type": "episode", "progress": 5, "paused_at": "x", "episode": { "number": 4 }, "anime": { "ids": { "anidb": 9 } } });
        assert!(paused_of(&anime).is_none());
    }
}
