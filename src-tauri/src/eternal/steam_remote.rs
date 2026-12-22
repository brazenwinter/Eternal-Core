#![cfg_attr(not(windows), allow(dead_code))]
//! Core 2.3.0 (2.2.0 tour, "high priority", his find: Scarlett's way). A Steam download asked of the Steam client on
//! this PC through Steam's Remote Downloads service (`IClientCommService` on api.steampowered.com, what the Steam phone
//! app uses), so Steam downloads in the background with no window at all.
//!
//! The Web API token comes from Core's own Steam web sign-in (Settings › Accounts › Steam, the session
//! accounts/steam_account_web.rs keeps): a hidden page of that signed-in browser reads steamcommunity.com's
//! `/chat/clientjstoken`, and a real page load renews an expired sign-in. His exception (21 Dec): Core may hold this.
//! The token lives in memory only, is never logged, never written to a file, and no URL that carries it is ever
//! logged (Steam web addresses are logged without their query).
//!
//! The calls, their fields and the decisions follow Scarlett's (github.com/Eltarras/scarlett, MIT, Copyright (c) 2026
//! Hussein Eltarras; Scarlett/Services/Downloads/SteamRemoteClient.cs, SteamRemoteData.cs, SteamInstaller.cs and
//! Scarlett/Services/Library/SteamWebToken.cs, SteamCommunity.cs), rewritten in Rust. Notice in docs/eternal/CREDITS.md.
//!
//! Also here, for every route (steam_install.rs): why Steam holds a download (a game running, a suspended one included,
//! paused, disk full, an error), the stub record and quiet Steam restart of the last resort, and Cancel's rule.

use serde_json::Value;
use std::future::Future;

pub(crate) const LOG: &str = "[core:steam-dl]";
const API: &str = "https://api.steampowered.com/IClientCommService/";

// ---- The token (a JWT): read locally, never sent once old ---------------------------------------------------------

/// A token this close to its end counts as ended: a download outlives it (Scarlett: SteamWebToken.Margin).
const MARGIN_SECS: i64 = 600;

/// The token's `exp` claim (Unix seconds), or None when it isn't a readable JWT.
pub(crate) fn token_expiry(jwt: &str) -> Option<i64> {
    use base64::Engine;
    let mut parts = jwt.split('.');
    let (_, payload, _, extra) = (parts.next()?, parts.next()?, parts.next()?, parts.next());
    if extra.is_some() || payload.is_empty() { return None; }
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok()?;
    let claims: Value = serde_json::from_slice(&bytes).ok()?;
    let exp = &claims["exp"];
    exp.as_i64().or_else(|| exp.as_str().and_then(|text| text.parse().ok())).filter(|seconds| *seconds > 0)
}

pub(crate) fn token_usable(jwt: &str, now: i64) -> bool {
    token_expiry(jwt).is_some_and(|end| end - now > MARGIN_SECS)
}

/// "expires in 21 h 4 min", "expired 3 h 0 min ago", "unreadable", "missing": for the log, never the token.
pub(crate) fn describe_token(jwt: Option<&str>, now: i64) -> String {
    let Some(jwt) = jwt.filter(|jwt| !jwt.trim().is_empty()) else { return "missing".into() };
    let Some(end) = token_expiry(jwt) else { return "unreadable".into() };
    let span = |seconds: i64| if seconds >= 3600 { format!("{} h {} min", seconds / 3600, seconds % 3600 / 60) } else { format!("{} min", (seconds / 60).max(0)) };
    if end > now { format!("expires in {}", span(end - now)) } else { format!("expired {} ago", span(now - end)) }
}

/// `https://steamcommunity.com/chat/clientjstoken`: `{ logged_in, steamid, token, … }`. The token only when signed in.
pub(crate) fn parse_clientjstoken(body: &str) -> (bool, Option<u64>, Option<String>) {
    let Ok(root) = serde_json::from_str::<Value>(body) else { return (false, None, None) };
    let signed = root["logged_in"].as_bool() == Some(true);
    let id = root["steamid"].as_str().and_then(|id| id.parse().ok()).or_else(|| root["steamid"].as_u64());
    let token = root["token"].as_str().filter(|token| signed && !token.is_empty()).map(str::to_owned);
    (signed, id, token)
}

// ---- Steam's answers (lenient: {"response":{…}}, numbers as strings or numbers, false fields left out) -----------

fn response(body: &str) -> Option<Value> {
    let root: Value = serde_json::from_str(body).ok()?;
    if !root.is_object() { return None; }
    match root.get("response") {
        Some(inner) if inner.is_object() => Some(inner.clone()),
        Some(_) => None,
        None => Some(root),
    }
}

fn u64_of(value: &Value) -> Option<u64> {
    value.as_u64().or_else(|| value.as_str().and_then(|text| text.parse().ok()))
}
fn u64_at(object: &Value, key: &str) -> u64 { u64_of(&object[key]).unwrap_or(0) }
fn i64_at(object: &Value, key: &str, fallback: i64) -> i64 {
    object[key].as_i64().or_else(|| object[key].as_str().and_then(|text| text.parse().ok())).unwrap_or(fallback)
}
fn flag_at(object: &Value, key: &str) -> bool {
    object[key].as_bool().unwrap_or_else(|| object[key].as_i64().is_some_and(|n| n != 0))
}
fn text_at(object: &Value, key: &str) -> String {
    match &object[key] { Value::String(text) => text.clone(), Value::Null => String::new(), other => other.to_string() }
}

/// One signed-in Steam client (GetAllClientLogonInfo).
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Session { pub instance: u64, pub machine: String }

/// GetAllClientLogonInfo. None when the body isn't an answer; sessions without an instance id are skipped.
pub(crate) fn parse_sessions(body: &str) -> Option<Vec<Session>> {
    let answer = response(body)?;
    Some(answer["sessions"].as_array().into_iter().flatten().filter_map(|session| {
        let instance = u64_of(&session["client_instanceid"]).filter(|id| *id != 0)?;
        Some(Session { instance, machine: text_at(session, "machine_name") })
    }).collect())
}

/// This PC's session: only when exactly one machine name matches (case ignored). Also the names Steam sees, and how
/// many matched, for the log.
pub(crate) fn match_pc(sessions: &[Session], machine: &str) -> (Option<u64>, Vec<String>, usize) {
    let names = sessions.iter().map(|session| session.machine.clone()).collect();
    let matches: Vec<&Session> = sessions.iter().filter(|session| session.machine.trim().eq_ignore_ascii_case(machine.trim())).collect();
    (if matches.len() == 1 { Some(matches[0].instance) } else { None }, names, matches.len())
}

/// One app in GetClientAppList.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct ClientApp {
    pub appid: u32,
    pub downloading: i64,
    pub rate: u64,
    pub downloaded: u64,
    pub to_download: u64,
    pub installed: bool,
    pub paused: bool,
    pub changing: bool,
    pub staged: u64,
    pub to_stage: u64,
    pub required: u64,
    pub queue_position: i64,
    pub running: bool,
    pub percent: i64,
}

impl ClientApp {
    /// Steam has it in its download queue or is working on it.
    pub fn in_queue(&self) -> bool {
        self.changing || self.downloading > 0 || self.queue_position >= 0 || self.to_download > 0 || self.downloaded > 0
    }
    fn moving(&self) -> bool { self.downloading > 0 || self.rate > 0 }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct AppList {
    /// Free bytes Steam reports for its library.
    pub available: u64,
    pub apps: Vec<ClientApp>,
    /// Games Steam itself counts as running: app id and Steam's extra words.
    pub running: Vec<(u32, String)>,
    /// The shortest wait Steam asks for before the next read (refetch_interval_sec_*), when it gives one.
    pub refetch: Option<u64>,
}

/// GetClientAppList. None when the body isn't an answer.
pub(crate) fn parse_app_list(body: &str) -> Option<AppList> {
    let answer = response(body)?;
    let apps = answer["apps"].as_array().into_iter().flatten().filter_map(|app| {
        let appid = u32::try_from(u64_at(app, "appid")).ok().filter(|id| *id > 0)?;
        Some(ClientApp {
            appid, downloading: i64_at(app, "num_downloading", 0), rate: u64_at(app, "bytes_download_rate"),
            downloaded: u64_at(app, "bytes_downloaded"), to_download: u64_at(app, "bytes_to_download"),
            installed: flag_at(app, "installed"), paused: flag_at(app, "download_paused"), changing: flag_at(app, "changing"),
            staged: u64_at(app, "bytes_staged"), to_stage: u64_at(app, "bytes_to_stage"), required: u64_at(app, "bytes_required"),
            queue_position: i64_at(app, "queue_position", -1), running: flag_at(app, "running"),
            percent: i64_at(app, "update_percentage", 0),
        })
    }).collect();
    let info = &answer["client_info"];
    let running = info["running_games"].as_array().into_iter().flatten().filter_map(|game| {
        let id = u32::try_from(u64_at(game, "appid")).ok().filter(|id| *id > 0)?;
        Some((id, text_at(game, "extra_info")))
    }).collect();
    let refetch = ["refetch_interval_sec_full", "refetch_interval_sec_changing", "refetch_interval_sec_updating"].iter()
        .filter_map(|key| u64_of(&answer[*key])).filter(|n| *n > 0).min();
    Some(AppList { available: u64_at(&answer, "bytes_available"), apps, running, refetch })
}

/// A write method's fields as `input_json` (Steam's other way of taking them): long ids as strings, so nothing goes
/// through a double; short numbers as numbers.
pub(crate) fn input_json(fields: &[(&'static str, String)]) -> String {
    let object: serde_json::Map<String, Value> = fields.iter().map(|(name, value)| {
        let small = !value.is_empty() && value.len() <= 9 && value.bytes().all(|b| b.is_ascii_digit());
        (name.to_string(), if small { Value::from(value.parse::<u64>().unwrap_or(0)) } else { Value::from(value.clone()) })
    }).collect();
    Value::Object(object).to_string()
}

// ---- Decisions ------------------------------------------------------------------------------------------------------

/// How one call went, kept apart so the row and the log can say why Core fell back.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Status { Ok, NotSignedIn, HttpError }

/// A call's outcome. `detail` is for the log: never the token, never the address.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Reply { pub status: Status, pub http: u16, pub body: Option<String>, pub detail: String }

impl Reply {
    pub fn ok(body: &str) -> Self { Self { status: Status::Ok, http: 200, body: Some(body.into()), detail: "HTTP 200".into() } }
    pub fn http(code: u16) -> Self {
        let status = if matches!(code, 401 | 403) { Status::NotSignedIn } else { Status::HttpError };
        Self { status, http: code, body: None, detail: format!("HTTP {code}") }
    }
    pub fn signed_out(detail: &str) -> Self { Self { status: Status::NotSignedIn, http: 0, body: None, detail: detail.into() } }
}

/// Why the remote route wasn't used (Ok: it was).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Fallback { Ok, NoAccount, NotSignedIn, SessionsFailed, NoMatchingPc, InstallFailed }

impl Fallback {
    pub fn word(self) -> &'static str {
        match self {
            Self::Ok => "ok", Self::NoAccount => "no Steam sign-in in Core", Self::NotSignedIn => "Steam's web sign-in ran out",
            Self::SessionsFailed => "Steam's list of PCs didn't come", Self::NoMatchingPc => "this PC isn't in Steam's list",
            Self::InstallFailed => "Steam didn't take the request",
        }
    }
    /// The player can fix it by signing in again in Settings.
    pub fn sign_in(self) -> bool { matches!(self, Self::NoAccount | Self::NotSignedIn) }
}

/// Whether the remote route goes ahead, or the first reason it can't. None: that step wasn't reached.
pub(crate) fn route(has_account: bool, sessions: Option<Status>, matched: Option<u64>, install: Option<Status>) -> Fallback {
    if !has_account { return Fallback::NoAccount; }
    match sessions {
        None | Some(Status::HttpError) => return Fallback::SessionsFailed,
        Some(Status::NotSignedIn) => return Fallback::NotSignedIn,
        Some(Status::Ok) => {}
    }
    if matched.is_none() { return Fallback::NoMatchingPc; }
    match install {
        Some(Status::Ok) => Fallback::Ok,
        Some(Status::NotSignedIn) => Fallback::NotSignedIn,
        _ => Fallback::InstallFailed,
    }
}

/// After InstallClientApp was accepted: what to do while Steam takes the game on (Scarlett: 45 s, then up to 4 min).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Wait { Follow, Wait, WaitLonger, Fail }
pub(crate) const TAKE_SECS: u64 = 45;
pub(crate) const TAKE_LONG_SECS: u64 = 240;

pub(crate) fn after_install(waited_secs: u64, has_it: bool) -> Wait {
    if has_it { Wait::Follow } else if waited_secs < TAKE_SECS { Wait::Wait } else if waited_secs < TAKE_LONG_SECS { Wait::WaitLonger } else { Wait::Fail }
}

/// The record's own fields (top level of AppState), keys in any case.
pub(crate) fn record_fields(text: &str) -> Vec<(String, String)> {
    let document = crate::vdf::parse(text.trim_start_matches('\u{feff}'));
    document.get("AppState").map(|state| state.entries().iter()
        .filter_map(|(key, value)| value.as_str().map(|value| (key.to_lowercase(), value.to_owned()))).collect()).unwrap_or_default()
}
fn field<'a>(fields: &'a [(String, String)], key: &str) -> Option<&'a str> {
    fields.iter().find(|(name, _)| name == &key.to_lowercase()).map(|(_, value)| value.as_str())
}

/// The values a stub record starts with; Steam changes them once it loads it.
const STUB: [(&str, &str); 6] = [("StateFlags", "1026"), ("buildid", "0"), ("LastUpdated", "0"), ("SizeOnDisk", "0"), ("BytesToDownload", "0"), ("BytesDownloaded", "0")];

/// The last resort's record for a game: "needs download" (1026), the folder named after the game. Steam reads new
/// records only as it starts, hence the restart.
pub(crate) fn stub_record(appid: u32, name: &str) -> String {
    let name: String = name.chars().filter(|c| !c.is_control() && *c != '"').collect();
    let folder: String = name.chars().filter(|c| !"<>:\"/\\|?*".contains(*c)).collect::<String>().trim().trim_end_matches('.').to_owned();
    let folder = if folder.is_empty() || folder == "." || folder == ".." { format!("app {appid}") } else { folder };
    format!("\"AppState\"\n{{\n\t\"appid\"\t\t\"{appid}\"\n\t\"Universe\"\t\t\"1\"\n\t\"name\"\t\t\"{name}\"\n\t\"StateFlags\"\t\t\"1026\"\n\t\"installdir\"\t\t\"{folder}\"\n\t\"LastUpdated\"\t\t\"0\"\n\t\"SizeOnDisk\"\t\t\"0\"\n\t\"buildid\"\t\t\"0\"\n\t\"BytesToDownload\"\t\t\"0\"\n\t\"BytesDownloaded\"\t\t\"0\"\n\t\"AutoUpdateBehavior\"\t\t\"0\"\n\t\"AllowOtherDownloadsWhileRunning\"\t\t\"0\"\n\t\"ScheduledAutoUpdate\"\t\t\"0\"\n}}\n")
}

/// The record is a stub, for this app, exactly as written: Steam never loaded it.
pub(crate) fn is_untouched_stub(text: &str, appid: u32) -> bool {
    let fields = record_fields(text);
    field(&fields, "appid") == Some(appid.to_string().as_str()) && STUB.iter().all(|(key, value)| field(&fields, key) == Some(*value))
}

/// Steam's "not enough disk space" in a record's UpdateResult.
pub(crate) const DISK_FULL: i64 = 12;

/// Steam gave up on the download: its record shows the update paused (512) with an error result. None while it is
/// installed, still going, or stopped for something that isn't a failure (paused or cancelled by the player,
/// suspended while a game runs, busy: 2, 3, 4, 16, 19, 20).
pub(crate) fn steam_gave_up(text: &str) -> Option<i64> {
    let fields = record_fields(text);
    let flags: u32 = field(&fields, "StateFlags")?.parse().ok()?;
    let result: i64 = field(&fields, "UpdateResult")?.parse().ok()?;
    if flags & 4 != 0 || flags & 512 == 0 { return None; }
    (![0, 2, 3, 4, 16, 19, 20].contains(&result)).then_some(result)
}

/// Evidence that Steam took the game on after InstallClientApp: its client lists it, or the record is Steam's (it
/// changed since the call, appeared and isn't a stub, or has a real build or bytes).
pub(crate) fn steam_has_it(now: Option<&str>, at_install: Option<&str>, appid: u32, app: Option<&ClientApp>) -> bool {
    if app.is_some_and(|app| app.in_queue() || app.installed) { return true; }
    let Some(now) = now else { return false };
    if at_install.is_some_and(|before| before != now) { return true; }
    if at_install.is_none() && !is_untouched_stub(now, appid) { return true; }
    let fields = record_fields(now);
    if field(&fields, "buildid").is_some_and(|build| !build.is_empty() && build != "0") { return true; }
    let bytes = ["BytesToDownload", "BytesDownloaded", "SizeOnDisk"].iter().any(|key| field(&fields, key).is_some_and(|v| !v.is_empty() && v != "0"));
    field(&fields, "StateFlags").is_some_and(|flags| flags != "1026") && bytes
}

/// Why Steam holds a download, in the row's words (steamPhase.ts).
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Hold { Game(String), Paused, DiskFull, Error(String) }

impl Hold {
    pub fn reason(&self) -> &'static str {
        match self { Self::Game(_) => "game", Self::Paused => "paused", Self::DiskFull => "disk", Self::Error(_) => "error" }
    }
    pub fn detail(&self) -> Option<String> {
        match self { Self::Game(name) | Self::Error(name) => Some(name.clone()), _ => None }
    }
}

/// A game in the way: one Steam itself counts as running (a suspended one too: its processes still run), named after
/// Core's suspended game when it is one, else by `name_of`, else "a game".
fn game_in_the_way(running: &[(u32, String)], own: u32, suspended: &[(u32, String)], name_of: &dyn Fn(u32) -> Option<String>) -> Option<String> {
    let id = running.iter().map(|(id, _)| *id).find(|id| *id != own).or_else(|| suspended.first().map(|(id, _)| *id))?;
    Some(suspended.iter().find(|(sid, _)| *sid == id).map(|(_, name)| name.clone()).or_else(|| name_of(id)).unwrap_or_else(|| "a game".into()))
}

/// The remote route's reading: why the game isn't coming down, or None while it is (or simply waits its turn).
pub(crate) fn hold_remote(app: &ClientApp, list: &AppList, suspended: &[(u32, String)], name_of: &dyn Fn(u32) -> Option<String>) -> Option<Hold> {
    if (app.installed && !app.changing) || app.moving() { return None; }
    let game = game_in_the_way(&list.running, app.appid, suspended, name_of);
    if list.available > 0 && app.required > list.available { return Some(Hold::DiskFull); }
    if app.paused { return Some(game.map(Hold::Game).unwrap_or(Hold::Paused)); }
    if app.queue_position <= 0 { return game.map(Hold::Game); }
    None
}

/// Steam's own Downloads page's reading (the in-client route, queue_expression): its error, its pause, a game running.
/// `gave_up` is the record's own failure (steam_gave_up).
pub(crate) fn hold_client(answer: &Value, gave_up: Option<i64>, game: Option<String>) -> Option<Hold> {
    if answer["active"].as_bool() == Some(true) { return None; }
    let error = answer["error"].as_str().map(str::trim).filter(|text| !text.is_empty()).map(|text| text.chars().take(120).collect::<String>());
    let lower = error.as_deref().unwrap_or("").to_lowercase();
    if gave_up == Some(DISK_FULL) || lower.contains("disk space") || lower.contains("not enough space") || lower.contains("disk full") {
        return Some(Hold::DiskFull);
    }
    if let Some(error) = error { return Some(Hold::Error(error)); }
    if let Some(result) = gave_up { return Some(Hold::Error(format!("Steam error {result}"))); }
    let paused = answer["paused"].as_bool() == Some(true) || answer["overviewPaused"].as_bool() == Some(true);
    if paused { return Some(game.map(Hold::Game).unwrap_or(Hold::Paused)); }
    game.map(Hold::Game)
}

/// His rule (22 Dec): Steam restarts only as the last resort, never with a game running or suspended.
pub(crate) fn restart_allowed(steam_game: u32, core_running: usize, suspended: usize) -> bool {
    steam_game == 0 && core_running == 0 && suspended == 0
}

/// What a game's existing record means for a new press of Download.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Record { None, Installed, Leftover }

/// 2.2.0's stall (steam_install.rs:418-421): a record with a transfer phase was taken as "on its way" and only followed.
/// Now it is a Leftover, which is put back in Steam's queue and started, never just followed.
pub(crate) fn record_of(manifest: Option<crate::library::steam::Manifest>) -> Record {
    match manifest {
        Some(m) if m.installed() => Record::Installed,
        Some(m) if m.transfer_phase().is_some() => Record::Leftover,
        _ => Record::None,
    }
}

/// The in-client route's answer for a Leftover after Core asked Steam to queue and start it.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Resumed { Running, Queued(u32), Held(Hold), Idle, Unsupported }

pub(crate) fn resumed(answer: Option<&Value>, hold: Option<Hold>) -> Resumed {
    let Some(answer) = answer else { return Resumed::Idle };
    if answer["state"].as_str() == Some("unsupported") { return Resumed::Unsupported; }
    if answer["active"].as_bool() == Some(true) { return Resumed::Running; }
    if let Some(hold) = hold { return Resumed::Held(hold); }
    match answer["ahead"].as_u64().map(|n| n as u32).filter(|n| *n > 0) {
        Some(ahead) if answer["listed"].as_bool() == Some(true) => Resumed::Queued(ahead),
        _ => Resumed::Idle,
    }
}

/// Cancel's rule (his sign-off): pause and remove only a download Core started for a game that wasn't installed;
/// anything installed or updating only leaves Steam's queue.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Cancel { RemoveRemote, Dequeue }

pub(crate) fn cancel_step(started_fresh: bool, remote: bool, installed_now: bool) -> Cancel {
    if started_fresh && remote && !installed_now { Cancel::RemoveRemote } else { Cancel::Dequeue }
}

/// What the row shows from Steam's remote figures, in Aster's follower's words (steam_install.rs live_transfer): the
/// phase, percent, bytes done and total. A held download reads "pending", so the row says why.
pub(crate) fn live_of(app: &ClientApp, held: bool) -> Option<(&'static str, f32, u64, u64)> {
    if app.installed && !app.changing && app.to_download == 0 { return None; }
    let percent = |done: u64, total: u64| if total > 0 { (100.0 * done.min(total) as f64 / total as f64) as f32 } else { app.percent.clamp(0, 100) as f32 };
    if held { return Some(("pending", 0.0, 0, 0)); }
    if app.paused { return Some(("paused", app.percent.clamp(0, 100) as f32, 0, 0)); }
    let downloaded_all = app.to_download > 0 && app.downloaded >= app.to_download;
    if app.moving() || app.changing {
        if app.to_download > 0 && !downloaded_all { return Some(("downloading", percent(app.downloaded, app.to_download), app.downloaded.min(app.to_download), app.to_download)); }
        if app.to_stage > 0 { return Some(("installing", percent(app.staged, app.to_stage), app.staged.min(app.to_stage), app.to_stage)); }
        if app.moving() { return Some(("downloading", percent(0, 0), 0, 0)); }
    }
    app.in_queue().then_some(("pending", 0.0, 0, 0))
}

// ---- The calls, behind a small trait so tests never reach the network ---------------------------------------------

pub(crate) trait Transport: Sync {
    /// A read method (GET), the token added by the transport.
    fn get(&self, method: &'static str, fields: Vec<(&'static str, String)>) -> impl Future<Output = Reply> + Send;
    /// A write method (POST): form fields, or `input_json` when `as_json`.
    fn post(&self, method: &'static str, fields: Vec<(&'static str, String)>, as_json: bool) -> impl Future<Output = Reply> + Send;
}

/// Steam answered 400 to plain form fields once and `input_json` worked: remembered for the next write (Scarlett).
static POST_AS_JSON: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub(crate) struct Remote<T: Transport> { pub transport: T }

impl<T: Transport> Remote<T> {
    pub async fn sessions(&self) -> (Status, Option<Vec<Session>>, String) {
        let reply = self.transport.get("GetAllClientLogonInfo", Vec::new()).await;
        if reply.status != Status::Ok { return (reply.status, None, format!("GetAllClientLogonInfo: {}", reply.detail)); }
        match reply.body.as_deref().and_then(parse_sessions) {
            Some(sessions) => (Status::Ok, Some(sessions), format!("GetAllClientLogonInfo: {}", reply.detail)),
            None => (Status::HttpError, None, format!("GetAllClientLogonInfo: {}, unreadable answer", reply.detail)),
        }
    }

    pub async fn app_list(&self, instance: u64, appid: u32) -> Result<AppList, String> {
        let reply = self.transport.get("GetClientAppList", vec![
            ("fields", "all".into()), ("filters", "none".into()), ("client_instanceid", instance.to_string()),
            ("include_client_info", "true".into()), ("language", "english".into()), ("filter_appids[0]", appid.to_string()),
        ]).await;
        if reply.status != Status::Ok { return Err(format!("GetClientAppList: {}", reply.detail)); }
        reply.body.as_deref().and_then(parse_app_list).ok_or_else(|| format!("GetClientAppList: {}, unreadable answer", reply.detail))
    }

    pub async fn install(&self, instance: u64, appid: u32) -> Reply {
        self.write("InstallClientApp", vec![("appid", appid.to_string()), ("client_instanceid", instance.to_string())]).await
    }

    /// action 1 resumes downloading, 0 pauses.
    pub async fn set_update_state(&self, instance: u64, appid: u32, resume: bool) -> Reply {
        self.write("SetClientAppUpdateState", vec![("appid", appid.to_string()), ("action", if resume { "1" } else { "0" }.into()),
            ("client_instanceid", instance.to_string())]).await
    }

    pub async fn uninstall(&self, instance: u64, appid: u32) -> Reply {
        self.write("UninstallClientApp", vec![("appid", appid.to_string()), ("client_instanceid", instance.to_string())]).await
    }

    /// Form fields, or input_json when Steam answers 400 to those (whichever worked is remembered and logged).
    async fn write(&self, method: &'static str, fields: Vec<(&'static str, String)>) -> Reply {
        use std::sync::atomic::Ordering;
        let as_json = POST_AS_JSON.load(Ordering::Relaxed);
        let reply = self.transport.post(method, fields.clone(), as_json).await;
        if reply.http != 400 { return reply.with_method(method); }
        crate::log::info(&format!("{LOG} {method}: HTTP 400 with {}; trying {}", if as_json { "input_json" } else { "form fields" },
            if as_json { "form fields" } else { "input_json" }));
        let again = self.transport.post(method, fields, !as_json).await;
        if again.status == Status::Ok {
            POST_AS_JSON.store(!as_json, Ordering::Relaxed);
            crate::log::info(&format!("{LOG} {method} works with {}", if as_json { "form fields" } else { "input_json" }));
        }
        again.with_method(method)
    }
}

impl Reply {
    fn with_method(mut self, method: &str) -> Self { self.detail = format!("{method}: {}", self.detail); self }
}

// ---- What the follower and Cancel ask -------------------------------------------------------------------------------

/// A download Core asked Steam for: which route, this PC's Steam session (remote), whether the game had no install
/// before, and a stub record Core wrote (last resort).
#[derive(Clone, Debug, Default)]
pub(crate) struct Started { pub route: &'static str, pub instance: Option<u64>, pub fresh: bool, pub stub: Option<std::path::PathBuf> }

static STARTED: std::sync::Mutex<Vec<(u32, Started)>> = std::sync::Mutex::new(Vec::new());
/// Steam's remote figures for a download the remote watcher follows: when read, and what the row shows.
type Live = (std::time::Instant, &'static str, f32, u64, u64);
static LIVE: std::sync::Mutex<Vec<(u32, Live)>> = std::sync::Mutex::new(Vec::new());

pub(crate) fn note_started(appid: u32, started: Started) {
    if let Ok(mut list) = STARTED.lock() { list.retain(|(id, _)| *id != appid); list.push((appid, started)); }
}
pub(crate) fn started(appid: u32) -> Option<Started> {
    STARTED.lock().ok()?.iter().find(|(id, _)| *id == appid).map(|(_, started)| started.clone())
}
pub(crate) fn forget(appid: u32) {
    if let Ok(mut list) = STARTED.lock() { list.retain(|(id, _)| *id != appid); }
    if let Ok(mut live) = LIVE.lock() { live.retain(|(id, _)| *id != appid); }
}
fn set_live(appid: u32, now: Option<(&'static str, f32, u64, u64)>) {
    if let Ok(mut live) = LIVE.lock() {
        live.retain(|(id, _)| *id != appid);
        if let Some((phase, percent, done, total)) = now { live.push((appid, (std::time::Instant::now(), phase, percent, done, total))); }
    }
}

/// Aster's follower (steam_install.rs `live_transfer`): Steam's remote figures for this game, while fresh (10 s). The
/// remote route works without Steam's UI connection, so this is the row's progress there.
#[cfg(windows)]
pub(crate) fn live(appid: u32) -> Option<crate::steam_update_client::LiveTransfer> {
    let live = LIVE.lock().ok()?;
    let (_, (at, phase, percent, downloaded, total)) = live.iter().find(|(id, _)| *id == appid)?;
    (at.elapsed() < std::time::Duration::from_secs(10))
        .then(|| crate::steam_update_client::LiveTransfer { phase: *phase, percent: *percent, downloaded: *downloaded, total: *total })
}

/// The remote watcher follows this game (the in-client queue watch stays out of its way).
pub(crate) fn watching(appid: u32) -> bool { started(appid).is_some_and(|started| started.route == "remote") }

// ---- The real transport, the token and this PC (Windows) ------------------------------------------------------------

#[cfg(windows)]
pub(crate) use real::*;

#[cfg(windows)]
mod real {
    use super::*;
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Manager};

    /// The token and the account it is for. No Debug, no Display: it is never printed.
    struct Held { account: u64, token: String }
    static TOKEN: std::sync::Mutex<Option<Held>> = std::sync::Mutex::new(None);
    /// One renewal at a time, and not again within a minute (a renewal loads a page in the hidden browser).
    static RENEW: tokio::sync::Mutex<Option<Instant>> = tokio::sync::Mutex::const_new(None);

    fn now() -> i64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0) }

    /// The Steam account Core is signed in to (Settings › Accounts › Steam), when it is.
    pub(crate) fn account(app: &AppHandle) -> Option<u64> {
        let state = app.try_state::<crate::store::AppState>()?;
        let user = state.user.lock().ok()?;
        let (signed, id) = crate::accounts::steam_identity(&user.accounts);
        id.filter(|_| signed)
    }

    fn held(account: u64) -> Option<String> {
        let held = TOKEN.lock().ok()?;
        held.as_ref().filter(|held| held.account == account && token_usable(&held.token, now())).map(|held| held.token.clone())
    }

    fn drop_token() { if let Ok(mut held) = TOKEN.lock() { *held = None; } }

    /// A usable token for this account: the one in memory, else the signed-in browser's (`/chat/clientjstoken`), else
    /// after a real page load that renews the sign-in. `renew`: the one in memory was refused.
    async fn web_token(app: &AppHandle, account: u64, renew: bool) -> Option<String> {
        if !renew { if let Some(token) = held(account) { return Some(token); } }
        let mut last = RENEW.lock().await;
        if !renew { if let Some(token) = held(account) { return Some(token); } }
        // A read loads a page in the hidden browser: once a minute at most, whoever asks.
        if last.is_some_and(|at| at.elapsed() < Duration::from_secs(60)) { return None; }
        *last = Some(Instant::now());
        drop_token();
        let body = super::super::steam_web_read::read(app, super::super::steam_web_read::Page::ChatToken).await.ok()?;
        let (signed, id, token) = parse_clientjstoken(&body);
        crate::log::info(&format!("{LOG} web sign-in: signed in {signed}, same account {}, token {}", id == Some(account),
            describe_token(token.as_deref(), now())));
        let token = token.filter(|token| id == Some(account) && token_usable(token, now()))?;
        if let Ok(mut held) = TOKEN.lock() { *held = Some(Held { account, token: token.clone() }); }
        Some(token)
    }

    pub(crate) struct Web { pub app: AppHandle, pub account: u64 }

    fn client() -> reqwest::Client {
        reqwest::Client::builder().timeout(Duration::from_secs(15)).user_agent("Core (Steam downloads)").build().unwrap_or_default()
    }

    /// One call. Never logs or returns the address (it carries the token): errors keep only their kind.
    async fn send(request: reqwest::RequestBuilder) -> Reply {
        match request.send().await {
            Err(error) => Reply { status: Status::HttpError, http: 0, body: None,
                detail: if error.is_timeout() { "timed out".into() } else if error.is_connect() { "no connection".into() } else { "request failed".into() } },
            Ok(response) => {
                let code = response.status().as_u16();
                if matches!(code, 401 | 403) { return Reply::http(code); }
                let eresult = response.headers().get("x-eresult").and_then(|value| value.to_str().ok()).map(str::to_owned);
                let body = response.text().await.ok();
                if !(200..300).contains(&code) { return Reply { body, ..Reply::http(code) }; }
                // Service methods answer 200 with Steam's own result in a header; 1 is OK.
                if let Some(result) = eresult.filter(|result| result != "1") {
                    return Reply { status: Status::HttpError, http: code, body, detail: format!("HTTP {code}, Steam result {result}") };
                }
                Reply { status: Status::Ok, http: code, body, detail: format!("HTTP {code}") }
            }
        }
    }

    impl Web {
        /// The call with a token; a refused token is renewed once and the call made once more.
        async fn call(&self, make: impl Fn(&str) -> reqwest::RequestBuilder + Send + Sync) -> Reply {
            let Some(token) = web_token(&self.app, self.account, false).await else { return Reply::signed_out("no usable token") };
            let reply = send(make(&token)).await;
            if reply.status != Status::NotSignedIn { return reply; }
            crate::log::info(&format!("{LOG} Steam refused the token ({}); renewing the web sign-in", reply.detail));
            let Some(token) = web_token(&self.app, self.account, true).await else { return Reply::signed_out("the token was refused and no new one came") };
            let again = send(make(&token)).await;
            if again.status == Status::NotSignedIn { drop_token(); }
            again
        }
    }

    impl Transport for Web {
        fn get(&self, method: &'static str, fields: Vec<(&'static str, String)>) -> impl Future<Output = Reply> + Send {
            async move {
                let url = format!("{API}{method}/v1/");
                self.call(|token| client().get(&url).query(&[("access_token", token)]).query(&fields)).await
            }
        }

        fn post(&self, method: &'static str, fields: Vec<(&'static str, String)>, as_json: bool) -> impl Future<Output = Reply> + Send {
            async move {
                let url = format!("{API}{method}/v1/");
                let form: Vec<(&'static str, String)> = if as_json { vec![("input_json", input_json(&fields))] } else { fields };
                self.call(|token| client().post(&url).query(&[("access_token", token)]).form(&form)).await
            }
        }
    }

    /// This PC's name as Steam lists it (Windows' NetBIOS name).
    pub(crate) fn machine() -> String { std::env::var("COMPUTERNAME").unwrap_or_default() }

    /// The game Steam says is running now (its registry's RunningAppID), 0 when none.
    pub(crate) fn steam_running_game() -> u32 {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        if !super::super::steam_tools::steam_running() { return 0; }
        RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Valve\Steam").ok()
            .and_then(|key| key.get_value::<u32, _>("RunningAppID").ok()).unwrap_or(0)
    }

    /// The name Steam or Core's library has for an app.
    pub(crate) fn name_of(app: &AppHandle, appid: u32) -> Option<String> {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        app.try_state::<crate::store::AppState>().and_then(|state| crate::find_game(&state, &format!("steam:{appid}"))).map(|game| game.name)
            .or_else(|| RegKey::predef(HKEY_CURRENT_USER).open_subkey(format!(r"Software\Valve\Steam\Apps\{appid}")).ok()
                .and_then(|key| key.get_value::<String, _>("Name").ok()).filter(|name| !name.trim().is_empty()))
    }

    /// Core's suspended Steam games (Quick Resume): app id and title.
    pub(crate) fn suspended_steam() -> Vec<(u32, String)> {
        super::super::resume::snapshot(false).suspended.into_iter()
            .filter_map(|game| Some((game.id.strip_prefix("steam:")?.parse().ok()?, game.title))).collect()
    }

    /// Games running or suspended, for the last resort: Steam's own running game, Core's running games, Core's
    /// suspended ones. The first name found, for the row.
    pub(crate) fn games_in_the_way(app: &AppHandle) -> Option<String> {
        let suspended = super::super::resume::snapshot(false).suspended;
        if let Some(game) = suspended.first() { return Some(game.title.clone()); }
        let steam = steam_running_game();
        let running: Vec<String> = app.try_state::<crate::store::AppState>()
            .map(|state| state.running.lock().map(|list| list.iter().map(|game| game.id.clone()).collect()).unwrap_or_default()).unwrap_or_default();
        if restart_allowed(steam, running.len(), 0) { return None; }
        Some(running.first().and_then(|id| app.try_state::<crate::store::AppState>().and_then(|state| crate::find_game(&state, id)).map(|game| game.name))
            .or_else(|| (steam != 0).then(|| name_of(app, steam)).flatten()).unwrap_or_else(|| "a game".into()))
    }

    fn record_text(appid: u32) -> Option<String> {
        std::fs::read_to_string(crate::library::steam::manifest_path(appid)?).ok()
    }

    /// Starts a closed Steam in the background (Steam's windows are kept out of sight by steam_silent.rs).
    fn ensure_steam() -> bool {
        if super::super::steam_tools::steam_running() { return true; }
        let Some(client) = crate::library::steam::steam_client() else { return false };
        crate::log::info(&format!("{LOG} Steam is closed; starting it in the background"));
        std::process::Command::new(client).arg("-silent").spawn().is_ok()
    }

    /// The remote route's answer.
    pub(crate) enum Asked { Taken(u64), Fallback(Fallback, String), Gave(String) }

    /// Remote install first: this PC in Steam's list, InstallClientApp, then up to 4 minutes for Steam to take it on.
    /// `say` speaks the row's steps. Never brings Steam forward, never restarts it.
    pub(crate) async fn install(app: &AppHandle, id: &str, appid: u32, say: &(dyn Fn(&'static str) + Send + Sync)) -> Asked {
        let Some(account) = account(app) else {
            crate::log::info(&format!("{LOG} {id}: remote route: {}", Fallback::NoAccount.word()));
            return Asked::Fallback(Fallback::NoAccount, String::new());
        };
        let was_closed = !super::super::steam_tools::steam_running();
        if was_closed { say("steam"); if !ensure_steam() { return Asked::Fallback(Fallback::SessionsFailed, "Steam couldn't be started".into()); } }
        let remote = Remote { transport: Web { app: app.clone(), account } };
        let machine = machine();
        // A Steam that was just started signs in and shows up in the list a little later: up to 90 s.
        let deadline = Instant::now() + Duration::from_secs(if was_closed { 90 } else { 8 });
        let (mut status, mut matched, mut detail) = (None, None, String::new());
        loop {
            let (now_status, sessions, now_detail) = remote.sessions().await;
            status = Some(now_status);
            detail = now_detail;
            if let Some(sessions) = sessions {
                let (instance, names, count) = match_pc(&sessions, &machine);
                matched = instance;
                detail = format!("{detail}; this PC is '{machine}', Steam sees [{}]{}", names.iter().map(|n| format!("'{n}'")).collect::<Vec<_>>().join(", "),
                    if count > 1 { ", more than one matches" } else { "" });
            }
            if matched.is_some() || now_status == Status::NotSignedIn || Instant::now() >= deadline { break; }
            tokio::time::sleep(Duration::from_secs(3)).await;
        }
        let Some(instance) = matched else {
            let why = route(true, status, None, None);
            crate::log::info(&format!("{LOG} {id}: remote route: {} ({detail})", why.word()));
            return Asked::Fallback(why, detail);
        };
        // A stub record Core wrote earlier that Steam never loaded: taken away, so Steam makes its own.
        if let Some(path) = crate::library::steam::manifest_path(appid) {
            if std::fs::read_to_string(&path).is_ok_and(|text| is_untouched_stub(&text, appid)) && std::fs::remove_file(&path).is_ok() {
                crate::log::info(&format!("{LOG} {id}: removed Core's earlier stub record that Steam never loaded"));
            }
        }
        let at_install = record_text(appid);
        let fresh = !crate::library::steam::manifest_path(appid).as_deref().and_then(crate::library::steam::read_manifest).is_some_and(|m| m.installed());
        // Noted before asking: a Cancel that lands while the request is on its way still reaches Steam.
        note_started(appid, Started { route: "remote", instance: Some(instance), fresh, stub: None });
        let reply = remote.install(instance, appid).await;
        let why = route(true, status, matched, Some(reply.status));
        if why != Fallback::Ok {
            forget(appid);
            crate::log::info(&format!("{LOG} {id}: remote route: {} ({})", why.word(), reply.detail));
            return Asked::Fallback(why, reply.detail);
        }
        crate::log::info(&format!("{LOG} {id}: Steam accepted the remote install on this PC ({})", reply.detail));
        let start = Instant::now();
        let mut said_longer = false;
        loop {
            let list = remote.app_list(instance, appid).await;
            let mine = list.as_ref().ok().and_then(|list| list.apps.iter().find(|app| app.appid == appid).cloned());
            let has_it = steam_has_it(record_text(appid).as_deref(), at_install.as_deref(), appid, mine.as_ref());
            match after_install(start.elapsed().as_secs(), has_it) {
                Wait::Follow => {
                    crate::log::info(&format!("{LOG} {id}: Steam took it on after {} s", start.elapsed().as_secs()));
                    // A press on a paused download (A to retry): Steam resumes it.
                    if mine.as_ref().is_some_and(|app| app.paused) {
                        let resumed = remote.set_update_state(instance, appid, true).await;
                        crate::log::info(&format!("{LOG} {id}: it was paused; resume asked: {}", resumed.detail));
                    }
                    return Asked::Taken(instance);
                }
                Wait::WaitLonger if !said_longer => {
                    said_longer = true;
                    crate::log::info(&format!("{LOG} {id}: no sign of Steam taking it on after {TAKE_SECS} s; waiting longer"));
                }
                Wait::Fail => {
                    forget(appid);
                    crate::log::info(&format!("{LOG} {id}: Steam accepted the remote install but never took it on"));
                    return Asked::Gave("Steam accepted the download but never started it".into());
                }
                _ => {}
            }
            tokio::time::sleep(Duration::from_secs(3)).await;
        }
    }

    /// Follows a remote download: Steam's figures every few seconds for the row (`live`), and why it waits when it
    /// does (`held` steps). Ends when the game is installed, Steam no longer has it, or Cancel forgot it.
    pub(crate) fn watch(app: AppHandle, id: String, appid: u32, instance: u64, say: impl Fn(&AppHandle, &str, Option<Hold>, Option<u32>) + Send + 'static) {
        // One watcher per game (a second press, or A to retry, finds it already watched).
        static WATCHERS: std::sync::Mutex<Vec<u32>> = std::sync::Mutex::new(Vec::new());
        {
            let Ok(mut list) = WATCHERS.lock() else { return };
            if list.contains(&appid) { return; }
            list.push(appid);
        }
        struct Leave(u32);
        impl Drop for Leave { fn drop(&mut self) { if let Ok(mut list) = WATCHERS.lock() { list.retain(|id| *id != self.0); } } }
        tauri::async_runtime::spawn(async move {
            let _leave = Leave(appid);
            let Some(account) = account(&app) else { return };
            let remote = Remote { transport: Web { app: app.clone(), account } };
            let end = Instant::now() + Duration::from_secs(12 * 60 * 60);
            let (mut said, mut missing, mut failures, mut every) = (None::<String>, 0u32, 0u32, 3u64);
            while Instant::now() < end && watching(appid) {
                tokio::time::sleep(Duration::from_secs(every)).await;
                let list = match remote.app_list(instance, appid).await {
                    Ok(list) => { failures = 0; list }
                    Err(detail) => {
                        failures += 1;
                        if failures == 1 { crate::log::info(&format!("{LOG} {id}: progress unavailable: {detail}")); }
                        // Steam keeps refusing: ask only now and then; Aster's follower reads the record meanwhile.
                        every = if failures >= 3 { 60 } else { 5 };
                        set_live(appid, None);
                        continue;
                    }
                };
                every = list.refetch.unwrap_or(3).clamp(2, 30);
                let Some(mine) = list.apps.iter().find(|app| app.appid == appid).cloned() else {
                    missing += 1;
                    if missing >= 10 { crate::log::info(&format!("{LOG} {id}: Steam no longer lists it; following the record only")); break; }
                    continue;
                };
                missing = 0;
                if mine.installed && !mine.changing && mine.to_download == 0 {
                    crate::log::info(&format!("{LOG} {id}: Steam says it's installed"));
                    if let Ok(mut list) = STARTED.lock() { list.retain(|(known, _)| *known != appid); }
                    break;
                }
                let suspended = suspended_steam();
                let hold = hold_remote(&mine, &list, &suspended, &|other| name_of(&app, other));
                set_live(appid, live_of(&mine, hold.is_some()));
                let ahead = (hold.is_none() && !mine.moving() && mine.queue_position > 0).then_some(mine.queue_position as u32);
                let now = format!("{:?}/{:?}", hold, ahead);
                if said.as_deref() != Some(now.as_str()) {
                    crate::log::info(&format!("{LOG} {id}: Steam says downloading {}, paused {}, queue {}, {} of {} bytes{}", mine.downloading, mine.paused,
                        mine.queue_position, mine.downloaded, mine.to_download, hold.as_ref().map(|hold| format!("; held: {}", hold.reason())).unwrap_or_default()));
                    say(&app, &id, hold, ahead);
                    said = Some(now);
                }
            }
            set_live(appid, None);
        });
    }

    /// Cancel on a download the remote route started: pause, then remove it (Steam drops the partial files of a game
    /// that was never installed). "ok" or "failed".
    pub(crate) async fn remove(app: &AppHandle, id: &str, appid: u32, instance: u64) -> &'static str {
        let Some(account) = account(app) else { return "failed" };
        let remote = Remote { transport: Web { app: app.clone(), account } };
        let paused = remote.set_update_state(instance, appid, false).await;
        let removed = remote.uninstall(instance, appid).await;
        crate::log::info(&format!("{LOG} {id}: cancel: pause {}, remove {}", paused.detail, removed.detail));
        if removed.status == Status::Ok { "ok" } else { "failed" }
    }

    /// A press of A on a held remote download: Steam is asked to resume it. Answers whether Steam took it.
    pub(crate) async fn resume(app: &AppHandle, id: &str, appid: u32, instance: u64) -> bool {
        let Some(account) = account(app) else { return false };
        let reply = Remote { transport: Web { app: app.clone(), account } }.set_update_state(instance, appid, true).await;
        crate::log::info(&format!("{LOG} {id}: resume asked: {}", reply.detail));
        reply.status == Status::Ok
    }
}

// ---- The last resort's record (any platform, for the tests) ----------------------------------------------------------

/// The Steam library to put a stub record in: the one with the most free space (Scarlett), Steam's own when unsure.
pub(crate) fn pick_library(libraries: &[(std::path::PathBuf, Option<u64>)]) -> Option<std::path::PathBuf> {
    libraries.iter().max_by_key(|(_, free)| free.unwrap_or(0)).map(|(path, _)| path.clone())
}

/// Every Steam library's steamapps folder (libraryfolders.vdf), Steam's own first.
pub(crate) fn libraries(root: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out = vec![root.join("steamapps")];
    if let Ok(text) = std::fs::read_to_string(root.join("steamapps").join("libraryfolders.vdf")) {
        let parsed = crate::vdf::parse(&text);
        for (_, entry) in parsed.get("libraryfolders").map(|folders| folders.entries()).unwrap_or_default() {
            if let Some(path) = entry.str("path").or_else(|| entry.as_str()) {
                let apps = std::path::PathBuf::from(path).join("steamapps");
                if !out.iter().any(|known| known.to_string_lossy().eq_ignore_ascii_case(&apps.to_string_lossy())) { out.push(apps); }
            }
        }
    }
    out.retain(|apps| apps.is_dir());
    out
}

/// Writes the stub record (temp file and rename; never over an existing record). Answers its path.
pub(crate) fn write_stub(appid: u32, name: &str) -> Result<std::path::PathBuf, String> {
    let root = crate::library::steam::steam_root().ok_or("Steam isn't installed")?;
    let choices: Vec<_> = libraries(&root).into_iter().map(|apps| { let free = crate::store_game_operations::free_bytes(&apps); (apps, free) }).collect();
    let apps = pick_library(&choices).ok_or("No Steam library found")?;
    let path = apps.join(format!("appmanifest_{appid}.acf"));
    if path.exists() { return Err("A record is already there".into()); }
    let temp = apps.join(format!("appmanifest_{appid}.acf.core-tmp"));
    std::fs::write(&temp, stub_record(appid, name)).map_err(|error| format!("Couldn't write the record: {error}"))?;
    std::fs::rename(&temp, &path).map_err(|error| { let _ = std::fs::remove_file(&temp); format!("Couldn't write the record: {error}") })?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    use std::sync::Mutex;

    fn jwt(exp: i64) -> String {
        let part = |text: &str| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(text);
        format!("{}.{}.{}", part("{\"alg\":\"EdDSA\"}"), part(&format!("{{\"sub\":\"76561198000000000\",\"exp\":{exp}}}")), part("sig"))
    }

    #[test]
    fn a_token_is_used_only_while_it_has_ten_minutes_left() {
        let now = 1_800_000_000;
        assert!(token_usable(&jwt(now + 3600), now));
        assert!(!token_usable(&jwt(now + 300), now));
        assert!(!token_usable(&jwt(now - 1), now));
        assert!(!token_usable("not.a.jwt", now));
        assert!(!token_usable("", now));
        assert_eq!(describe_token(Some(jwt(now + 3 * 3600 + 240).as_str()), now), "expires in 3 h 4 min");
        assert_eq!(describe_token(None, now), "missing");
        // The description never holds the token.
        assert!(!describe_token(Some(jwt(now + 60).as_str()), now).contains('.'));
    }

    #[test]
    fn reads_the_chat_token_page() {
        let (signed, id, token) = parse_clientjstoken("{\"logged_in\":true,\"steamid\":\"76561198000000001\",\"token\":\"abc.def.ghi\",\"account_name\":\"x\"}");
        assert!(signed);
        assert_eq!(id, Some(76561198000000001));
        assert_eq!(token.as_deref(), Some("abc.def.ghi"));
        assert_eq!(parse_clientjstoken("{\"logged_in\":false,\"token\":\"abc\"}"), (false, None, None));
        assert_eq!(parse_clientjstoken("<html>"), (false, None, None));
    }

    #[test]
    fn finds_this_pc_only_when_one_name_matches() {
        let sessions = parse_sessions(r#"{"response":{"sessions":[{"client_instanceid":"9007199254740993","machine_name":"LIVING-ROOM"},{"client_instanceid":0,"machine_name":"x"},{"client_instanceid":12,"machine_name":"Deck"}]}}"#).unwrap();
        assert_eq!(sessions.len(), 2);
        // 64-bit ids survive (no double on the way).
        assert_eq!(match_pc(&sessions, "living-room").0, Some(9007199254740993));
        assert_eq!(match_pc(&sessions, "OFFICE").0, None);
        let twice = vec![Session { instance: 1, machine: "PC".into() }, Session { instance: 2, machine: "pc".into() }];
        assert_eq!(match_pc(&twice, "PC"), (None, vec!["PC".into(), "pc".into()], 2));
        assert_eq!(parse_sessions("{\"response\":{}}"), Some(Vec::new()));
        assert_eq!(parse_sessions("nope"), None);
    }

    #[test]
    fn reads_steams_app_list() {
        let list = parse_app_list(r#"{"response":{"bytes_available":"500","refetch_interval_sec_full":10,"refetch_interval_sec_updating":"3",
            "apps":[{"appid":3787240,"app":"Marvel Tokon","num_downloading":1,"bytes_download_rate":"1000","bytes_downloaded":"40","bytes_to_download":"100","download_paused":false,"queue_position":0,"bytes_required":"900"}],
            "client_info":{"machine_name":"PC","running_games":[{"appid":1245620,"extra_info":"","time_running_sec":"30"}]}}}"#).unwrap();
        assert_eq!(list.available, 500);
        assert_eq!(list.refetch, Some(3));
        assert_eq!(list.running, vec![(1245620, String::new())]);
        let app = &list.apps[0];
        assert_eq!((app.appid, app.downloaded, app.to_download, app.queue_position, app.required), (3787240, 40, 100, 0, 900));
        // Left-out fields read as nothing, the queue position as "not in the queue".
        let bare = parse_app_list(r#"{"response":{"apps":[{"appid":10}]}}"#).unwrap();
        assert_eq!(bare.apps[0].queue_position, -1);
        assert!(!bare.apps[0].in_queue());
    }

    #[test]
    fn writes_input_json_without_doubles() {
        let text = input_json(&[("appid", "3787240".into()), ("client_instanceid", "9007199254740993".into()), ("action", "1".into())]);
        let value: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(value["appid"], 3787240);
        assert_eq!(value["client_instanceid"], "9007199254740993");
        assert_eq!(value["action"], 1);
    }

    #[test]
    fn the_route_says_why_it_fell_back() {
        assert_eq!(route(false, None, None, None), Fallback::NoAccount);
        assert_eq!(route(true, Some(Status::NotSignedIn), None, None), Fallback::NotSignedIn);
        assert_eq!(route(true, Some(Status::HttpError), None, None), Fallback::SessionsFailed);
        assert_eq!(route(true, Some(Status::Ok), None, None), Fallback::NoMatchingPc);
        assert_eq!(route(true, Some(Status::Ok), Some(5), Some(Status::HttpError)), Fallback::InstallFailed);
        assert_eq!(route(true, Some(Status::Ok), Some(5), Some(Status::NotSignedIn)), Fallback::NotSignedIn);
        assert_eq!(route(true, Some(Status::Ok), Some(5), Some(Status::Ok)), Fallback::Ok);
        assert!(Fallback::NoAccount.sign_in() && Fallback::NotSignedIn.sign_in() && !Fallback::NoMatchingPc.sign_in());
        assert_eq!(after_install(10, false), Wait::Wait);
        assert_eq!(after_install(60, false), Wait::WaitLonger);
        assert_eq!(after_install(300, false), Wait::Fail);
        assert_eq!(after_install(300, true), Wait::Follow);
    }

    #[test]
    fn a_stub_is_ours_only_while_steam_never_touched_it() {
        let stub = stub_record(570, "Dota: \"2\"");
        assert!(is_untouched_stub(&stub, 570));
        assert!(!is_untouched_stub(&stub, 571));
        assert!(stub.contains("\"installdir\"\t\t\"Dota 2\""));
        assert!(stub.contains("\"StateFlags\"\t\t\"1026\""));
        let loaded = stub.replace("\"buildid\"\t\t\"0\"", "\"buildid\"\t\t\"1234\"");
        assert!(!is_untouched_stub(&loaded, 570));
        // Steam took it on once the record changed or shows its own figures; our untouched stub never counts.
        assert!(!steam_has_it(Some(&stub), Some(&stub), 570, None));
        assert!(!steam_has_it(Some(&stub), None, 570, None));
        assert!(steam_has_it(Some(&loaded), Some(&stub), 570, None));
        assert!(steam_has_it(None, None, 570, Some(&ClientApp { appid: 570, queue_position: 0, ..Default::default() })));
        assert!(!steam_has_it(None, None, 570, Some(&ClientApp { appid: 570, queue_position: -1, ..Default::default() })));
    }

    #[test]
    fn steams_own_failure_in_the_record() {
        let record = |flags: u32, result: i64| format!("\"AppState\"\n{{\n\t\"appid\"\t\t\"1\"\n\t\"StateFlags\"\t\t\"{flags}\"\n\t\"UpdateResult\"\t\t\"{result}\"\n}}\n");
        assert_eq!(steam_gave_up(&record(1026 | 512, 12)), Some(DISK_FULL));
        assert_eq!(steam_gave_up(&record(1026 | 512, 4)), None);
        assert_eq!(steam_gave_up(&record(1026, 12)), None);
        assert_eq!(steam_gave_up(&record(4 | 512, 12)), None);
    }

    fn list(running: &[u32], available: u64) -> AppList {
        AppList { available, running: running.iter().map(|id| (*id, String::new())).collect(), ..Default::default() }
    }

    #[test]
    fn says_why_a_remote_download_waits() {
        let names = |id: u32| (id == 1245620).then(|| "Elden Ring".to_owned());
        let waiting = ClientApp { appid: 10, queue_position: 0, to_download: 100, required: 100, ..Default::default() };
        // A suspended game in Quick Resume still runs to Steam: named after Core's own title.
        assert_eq!(hold_remote(&waiting, &list(&[1245620], 0), &[(1245620, "ELDEN RING".into())], &names), Some(Hold::Game("ELDEN RING".into())));
        assert_eq!(hold_remote(&waiting, &list(&[1245620], 0), &[], &names), Some(Hold::Game("Elden Ring".into())));
        assert_eq!(hold_remote(&ClientApp { paused: true, ..waiting.clone() }, &list(&[], 0), &[], &names), Some(Hold::Paused));
        assert_eq!(hold_remote(&waiting, &list(&[], 50), &[], &names), Some(Hold::DiskFull));
        // Moving, or simply waiting its turn behind another download: no hold.
        assert_eq!(hold_remote(&ClientApp { downloading: 1, ..waiting.clone() }, &list(&[1245620], 0), &[], &names), None);
        assert_eq!(hold_remote(&ClientApp { queue_position: 2, ..waiting.clone() }, &list(&[], 0), &[], &names), None);
        assert_eq!(hold_remote(&waiting, &list(&[], 0), &[], &names), None);
    }

    #[test]
    fn says_why_steams_own_queue_holds_it() {
        let answer = |extra: Value| { let mut base = serde_json::json!({ "listed": true, "active": false }); base.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone()); base };
        assert_eq!(hold_client(&answer(serde_json::json!({ "paused": true })), None, None), Some(Hold::Paused));
        assert_eq!(hold_client(&answer(serde_json::json!({ "overviewPaused": true })), None, Some("Elden Ring".into())), Some(Hold::Game("Elden Ring".into())));
        assert_eq!(hold_client(&answer(serde_json::json!({ "error": "Not enough disk space" })), None, None), Some(Hold::DiskFull));
        assert_eq!(hold_client(&answer(serde_json::json!({ "error": "Content still encrypted" })), None, None), Some(Hold::Error("Content still encrypted".into())));
        assert_eq!(hold_client(&answer(serde_json::json!({})), Some(DISK_FULL), None), Some(Hold::DiskFull));
        assert_eq!(hold_client(&answer(serde_json::json!({})), None, None), None);
        assert_eq!(hold_client(&serde_json::json!({ "active": true, "paused": true }), None, None), None);
        assert_eq!(Hold::Game("X".into()).reason(), "game");
        assert_eq!(Hold::DiskFull.detail(), None);
    }

    #[test]
    fn a_leftover_record_is_resumed_not_just_followed() {
        use crate::library::steam::Manifest;
        // His stuck games: a record Steam made (2 or 1026), nothing downloaded. 2.2.0 only followed it, for ever.
        for flags in [2, 1026] {
            assert_eq!(record_of(Some(Manifest { flags, ..Default::default() })), Record::Leftover);
        }
        assert_eq!(record_of(Some(Manifest { flags: 4, ..Default::default() })), Record::Installed);
        assert_eq!(record_of(None), Record::None);
        // Steam's queue after Core asked it to start the game: running, in line behind others, held, or idle.
        assert_eq!(resumed(Some(&serde_json::json!({ "listed": true, "active": true })), None), Resumed::Running);
        assert_eq!(resumed(Some(&serde_json::json!({ "listed": true, "active": false, "ahead": 2 })), None), Resumed::Queued(2));
        assert_eq!(resumed(Some(&serde_json::json!({ "listed": true, "active": false })), Some(Hold::Paused)), Resumed::Held(Hold::Paused));
        // Listed but idle with no reason, or not listed at all: never "following" for ever; Core goes on.
        assert_eq!(resumed(Some(&serde_json::json!({ "listed": true, "active": false, "ahead": 0 })), None), Resumed::Idle);
        assert_eq!(resumed(Some(&serde_json::json!({ "listed": false })), None), Resumed::Idle);
        assert_eq!(resumed(None, None), Resumed::Idle);
        assert_eq!(resumed(Some(&serde_json::json!({ "state": "unsupported" })), None), Resumed::Unsupported);
    }

    #[test]
    fn steam_restarts_only_with_nothing_running_or_suspended() {
        assert!(restart_allowed(0, 0, 0));
        assert!(!restart_allowed(1245620, 0, 0));
        assert!(!restart_allowed(0, 1, 0));
        assert!(!restart_allowed(0, 0, 1));
    }

    #[test]
    fn cancel_removes_only_a_fresh_download_core_started() {
        assert_eq!(cancel_step(true, true, false), Cancel::RemoveRemote);
        assert_eq!(cancel_step(true, true, true), Cancel::Dequeue);
        assert_eq!(cancel_step(false, true, false), Cancel::Dequeue);
        assert_eq!(cancel_step(true, false, false), Cancel::Dequeue);
    }

    #[test]
    fn the_row_reads_steams_remote_figures() {
        let app = ClientApp { appid: 1, downloading: 1, rate: 10, downloaded: 25, to_download: 100, queue_position: 0, ..Default::default() };
        assert_eq!(live_of(&app, false), Some(("downloading", 25.0, 25, 100)));
        assert_eq!(live_of(&app, true), Some(("pending", 0.0, 0, 0)));
        let applying = ClientApp { downloaded: 100, staged: 50, to_stage: 200, ..app.clone() };
        assert_eq!(live_of(&applying, false), Some(("installing", 25.0, 50, 200)));
        assert_eq!(live_of(&ClientApp { paused: true, percent: 40, downloading: 0, rate: 0, ..app.clone() }, false), Some(("paused", 40.0, 0, 0)));
        assert_eq!(live_of(&ClientApp { appid: 1, installed: true, ..Default::default() }, false), None);
    }

    #[test]
    fn picks_the_library_with_the_most_room() {
        let a = std::path::PathBuf::from("C:/Steam/steamapps");
        let b = std::path::PathBuf::from("D:/Games/steamapps");
        assert_eq!(pick_library(&[(a.clone(), Some(10)), (b.clone(), Some(500))]), Some(b));
        assert_eq!(pick_library(&[(a.clone(), None)]), Some(a));
        assert_eq!(pick_library(&[]), None);
    }

    /// Canned answers in order; the calls made, for the checks.
    struct Fake { replies: Mutex<Vec<Reply>>, calls: Mutex<Vec<(String, bool)>> }
    impl Fake {
        fn new(replies: Vec<Reply>) -> Self { Self { replies: Mutex::new(replies), calls: Mutex::new(Vec::new()) } }
        fn next(&self) -> Reply { let mut list = self.replies.lock().unwrap(); if list.is_empty() { Reply::http(500) } else { list.remove(0) } }
    }
    impl Transport for Fake {
        fn get(&self, method: &'static str, _fields: Vec<(&'static str, String)>) -> impl Future<Output = Reply> + Send {
            self.calls.lock().unwrap().push((method.into(), false));
            let reply = self.next();
            async move { reply }
        }
        fn post(&self, method: &'static str, _fields: Vec<(&'static str, String)>, as_json: bool) -> impl Future<Output = Reply> + Send {
            self.calls.lock().unwrap().push((method.into(), as_json));
            let reply = self.next();
            async move { reply }
        }
    }

    #[test]
    fn a_write_turned_down_with_400_tries_input_json_and_remembers() {
        POST_AS_JSON.store(false, std::sync::atomic::Ordering::Relaxed);
        let remote = Remote { transport: Fake::new(vec![Reply::http(400), Reply::ok("{}"), Reply::ok("{}")]) };
        let first = futures::executor::block_on(remote.install(7, 570));
        assert_eq!(first.status, Status::Ok);
        assert!(first.detail.starts_with("InstallClientApp: "));
        let second = futures::executor::block_on(remote.set_update_state(7, 570, true));
        assert_eq!(second.status, Status::Ok);
        let calls = remote.transport.calls.lock().unwrap().clone();
        assert_eq!(calls, vec![("InstallClientApp".into(), false), ("InstallClientApp".into(), true), ("SetClientAppUpdateState".into(), true)]);
        POST_AS_JSON.store(false, std::sync::atomic::Ordering::Relaxed);
    }

    #[test]
    fn reads_sessions_and_progress_through_the_trait() {
        let remote = Remote { transport: Fake::new(vec![
            Reply::ok(r#"{"response":{"sessions":[{"client_instanceid":"77","machine_name":"PC"}]}}"#),
            Reply::http(401),
            Reply::ok(r#"{"response":{"apps":[{"appid":570,"num_downloading":1}]}}"#),
        ]) };
        let (status, sessions, _) = futures::executor::block_on(remote.sessions());
        assert_eq!(status, Status::Ok);
        assert_eq!(match_pc(&sessions.unwrap(), "pc").0, Some(77));
        let (status, sessions, detail) = futures::executor::block_on(remote.sessions());
        assert_eq!((status, sessions), (Status::NotSignedIn, None));
        assert_eq!(detail, "GetAllClientLogonInfo: HTTP 401");
        let list = futures::executor::block_on(remote.app_list(77, 570)).unwrap();
        assert_eq!(list.apps[0].downloading, 1);
    }
}
