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

/// Core 2.4.0: every step of a Steam download Core starts is logged under one tag (2.3.0's "[core:steam-dl]").
pub(crate) const LOG: &str = "[core:downloads]";
const API: &str = "https://api.steampowered.com/IClientCommService/";

// ---- The passes (Web API tokens): read locally, never sent once old ----------------------------------------------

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

/// Core 2.4.0: what a pass's own date says.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum TokenState { Missing, Unreadable, Expired, Ending, Valid }

pub(crate) fn token_state(jwt: Option<&str>, now: i64) -> TokenState {
    let Some(jwt) = jwt.filter(|jwt| !jwt.trim().is_empty()) else { return TokenState::Missing };
    match token_expiry(jwt) {
        None => TokenState::Unreadable,
        Some(end) if end <= now => TokenState::Expired,
        Some(end) if end - now <= MARGIN_SECS => TokenState::Ending,
        Some(_) => TokenState::Valid,
    }
}

/// Core 2.4.0 (his log, 22 Dec: "token unreadable", then nothing ever reached Steam): a pass whose date Core can't
/// read is still sent, and Steam's answer decides. Only one whose own date has passed (or ends within ten minutes) stays
/// home.
pub(crate) fn worth_sending(jwt: Option<&str>, now: i64) -> bool {
    matches!(token_state(jwt, now), TokenState::Valid | TokenState::Unreadable)
}

/// "expires in 21 h 4 min", "expired 3 h 0 min ago", "no readable date", "missing": for the log, never the token.
pub(crate) fn describe_token(jwt: Option<&str>, now: i64) -> String {
    let Some(jwt) = jwt.filter(|jwt| !jwt.trim().is_empty()) else { return "missing".into() };
    let Some(end) = token_expiry(jwt) else { return "no readable date".into() };
    let span = |seconds: i64| if seconds >= 3600 { format!("{} h {} min", seconds / 3600, seconds % 3600 / 60) } else { format!("{} min", (seconds / 60).max(0)) };
    if end > now { format!("expires in {}", span(end - now)) } else { format!("expired {} ago", span(now - end)) }
}

/// Core 2.4.0 (log-findings, step 1): the pass's shape for the log, never its value: length, parts, kind of characters,
/// and when its middle part is JSON, the names of its claims ("410 chars, 3 parts, base64url, claims iss sub aud exp").
pub(crate) fn token_shape(jwt: &str) -> String {
    use base64::Engine;
    let parts: Vec<&str> = jwt.split('.').collect();
    let kind = if jwt.bytes().all(|b| b.is_ascii_hexdigit()) { "hex" }
        else if jwt.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.' || b == b'=') { "base64url" } else { "other characters" };
    let claims = parts.get(1).and_then(|part| base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(part.trim_end_matches('=')).ok())
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .and_then(|value| value.as_object().map(|map| map.keys().take(12).cloned().collect::<Vec<_>>().join(" ")));
    format!("{} chars, {} part{}, {kind}{}", jwt.len(), parts.len(), if parts.len() == 1 { "" } else { "s" },
        claims.map(|names| format!(", claims {names}")).unwrap_or_else(|| ", no readable claims".into()))
}

/// `https://steamcommunity.com/chat/clientjstoken`: `{ logged_in, steamid, token, … }`. The token only when signed in.
pub(crate) fn parse_clientjstoken(body: &str) -> (bool, Option<u64>, Option<String>) {
    let Ok(root) = serde_json::from_str::<Value>(body) else { return (false, None, None) };
    let signed = root["logged_in"].as_bool() == Some(true);
    let id = root["steamid"].as_str().and_then(|id| id.parse().ok()).or_else(|| root["steamid"].as_u64());
    let token = root["token"].as_str().filter(|token| signed && !token.is_empty()).map(str::to_owned);
    (signed, id, token)
}

/// Core 2.4.0: the games page's or the store's trimmed answer (steam_web_read.rs): signed out, the account the page
/// is signed in to (the games page says), and the pass.
pub(crate) fn parse_page_pass(body: &str) -> (bool, Option<u64>, Option<String>) {
    let Ok(root) = serde_json::from_str::<Value>(body) else { return (false, None, None) };
    let signed_out = root["logged_in"].as_bool() == Some(false);
    let id = root["steamid"].as_str().and_then(|id| id.parse().ok());
    let token = root["token"].as_str().filter(|token| !signed_out && !token.is_empty()).map(str::to_owned);
    (signed_out, id, token)
}

/// Core 2.4.0: the sign-in cookie's value, "<steam id>||<token>" (URL-encoded, as Steam writes it): its account and token.
pub(crate) fn cookie_pass(value: &str) -> Option<(u64, String)> {
    let decoded = percent_encoding::percent_decode_str(value).decode_utf8().ok()?;
    let (id, token) = decoded.split_once("||")?;
    let id = id.parse().ok().filter(|id: &u64| (76_561_197_960_265_729..=76_561_202_255_233_023).contains(id))?;
    (!token.is_empty() && !token.contains("||")).then(|| (id, token.to_owned()))
}

/// Where a pass comes from, in Scarlett's order (SteamCommunity.WebApiTokenAsync, then the chat page after a renewal).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PassSource { Kept, Cookie, GamesPage, Store, Chat }

pub(crate) const PASS_ORDER: [PassSource; 5] = [PassSource::Kept, PassSource::Cookie, PassSource::GamesPage, PassSource::Store, PassSource::Chat];

impl PassSource {
    pub fn word(self) -> &'static str {
        match self {
            Self::Kept => "the pass Steam last took", Self::Cookie => "the sign-in cookie", Self::GamesPage => "the games page",
            Self::Store => "the store", Self::Chat => "the chat page",
        }
    }
    pub fn key(self) -> &'static str {
        match self { Self::Kept => "kept", Self::Cookie => "cookie", Self::GamesPage => "games", Self::Store => "store", Self::Chat => "chat" }
    }
}

/// One pass: where it came from, the account it says it is for (when it says), and the token. No Debug, no Display.
#[derive(Clone)]
pub(crate) struct Pass { pub source: PassSource, pub account: Option<u64>, pub token: String }

/// What reading one source gave.
#[derive(Clone)]
pub(crate) enum PassRead { Got(Pass), Missing(String), SignedOut }

/// How one pass fared with Steam, for the log and the check. Never the pass.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PassOutcome { Accepted, Refused, Unanswered, OldDate, OtherAccount, Missing, SignedOut, NotTried }

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct PassNote { pub source: PassSource, pub outcome: PassOutcome, pub date: String, pub detail: String }

impl PassNote {
    pub fn line(&self) -> String {
        let what = match self.outcome {
            PassOutcome::Accepted => "Steam took it", PassOutcome::Refused => "Steam refused it",
            PassOutcome::Unanswered => "Steam didn't answer", PassOutcome::OldDate => "too old to send",
            PassOutcome::OtherAccount => "for another account", PassOutcome::Missing => "none", PassOutcome::SignedOut => "signed out",
            PassOutcome::NotTried => "not tried",
        };
        format!("{}: {what}{}{}", self.source.word(), if self.date.is_empty() { String::new() } else { format!(" ({})", self.date) },
            if self.detail.is_empty() { String::new() } else { format!(", {}", self.detail) })
    }
}

/// Whether a pass is sent: None to send it, or why not. A pass for another account, or one whose own date is past.
pub(crate) fn judge_pass(pass: &Pass, account: u64, now: i64) -> Option<PassOutcome> {
    if pass.account.is_some_and(|id| id != account) { return Some(PassOutcome::OtherAccount); }
    if !worth_sending(Some(&pass.token), now) { return Some(PassOutcome::OldDate); }
    None
}

/// Core 2.4.0: one call with Scarlett's passes in Scarlett's order. Each source is read only when the ones before it
/// gave nothing Steam took; a pass Steam refuses (401/403) is reported as refused, and the next one is tried. The
/// first answer that isn't a refusal is the call's. Answers the reply, the pass Steam took, and a note per source.
pub(crate) async fn try_passes<R, RF, S, SF>(account: u64, now: i64, sources: &[PassSource], mut read: R, mut send: S) -> (Reply, Option<Pass>, Vec<PassNote>)
where R: FnMut(PassSource) -> RF, RF: Future<Output = PassRead>, S: FnMut(String) -> SF, SF: Future<Output = Reply> {
    let mut notes = Vec::new();
    let (mut refused, mut signed_out) = (0, false);
    for source in sources {
        let pass = match read(*source).await {
            PassRead::Got(pass) => pass,
            PassRead::Missing(why) => { notes.push(PassNote { source: *source, outcome: PassOutcome::Missing, date: String::new(), detail: why }); continue; }
            PassRead::SignedOut => { signed_out = true; notes.push(PassNote { source: *source, outcome: PassOutcome::SignedOut, date: String::new(), detail: String::new() }); continue; }
        };
        let date = describe_token(Some(&pass.token), now);
        if let Some(outcome) = judge_pass(&pass, account, now) {
            notes.push(PassNote { source: *source, outcome, date, detail: String::new() });
            continue;
        }
        let reply = send(pass.token.clone()).await;
        let detail = reply.detail.clone();
        match reply.status {
            Status::Refused => { refused += 1; notes.push(PassNote { source: *source, outcome: PassOutcome::Refused, date, detail }); }
            Status::Ok => { notes.push(PassNote { source: *source, outcome: PassOutcome::Accepted, date, detail }); return (reply, Some(pass), notes); }
            _ => { notes.push(PassNote { source: *source, outcome: PassOutcome::Unanswered, date, detail }); return (reply, None, notes); }
        }
    }
    let reply = if refused > 0 { Reply { status: Status::Refused, http: 401, body: None, detail: format!("Steam refused {refused} pass{}", if refused == 1 { "" } else { "es" }) } }
        else if signed_out { Reply { status: Status::SignedOut, http: 0, body: None, detail: "Core's Steam sign-in is signed out".into() } }
        else { Reply::no_pass("no pass came from Core's Steam sign-in") };
    (reply, None, notes)
}

// ---- Which account: the Steam app's on this PC (Scarlett), checked against Core's sign-in ---------------------------

/// The first Steam ID of an individual account (the 32-bit account id 0).
pub(crate) const STEAM_ID_BASE: u64 = 76_561_197_960_265_728;

/// loginusers.vdf: each account Steam on this PC knows (its Steam ID, its name on Steam, whether it was the last one).
pub(crate) fn login_users(text: &str) -> Vec<(u64, String, bool)> {
    let document = crate::vdf::parse(text.trim_start_matches('\u{feff}'));
    let Some(users) = document.get("users") else { return Vec::new() };
    users.entries().iter().filter_map(|(key, user)| {
        let id: u64 = key.parse().ok().filter(|id| *id > STEAM_ID_BASE)?;
        Some((id, user.str("PersonaName").unwrap_or_default().to_owned(), user.str("MostRecent") == Some("1")))
    }).collect()
}

/// Core 2.4.0 (plan item 3): the account the Steam app on this PC is signed in to. Steam's own registry while it runs
/// (ActiveUser, 0 when signed out), else Scarlett's reading of loginusers.vdf (the only account, or the most recent).
pub(crate) fn pick_desktop(active_user: Option<u32>, users: &[(u64, String, bool)]) -> Option<u64> {
    if let Some(user) = active_user.filter(|id| *id != 0) { return Some(STEAM_ID_BASE + user as u64); }
    if users.len() == 1 { return Some(users[0].0); }
    users.iter().find(|(_, _, recent)| *recent).map(|(id, _, _)| *id)
}

/// Whose download it is: the desktop account, Core's sign-in for it, or why not.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Who { Use(u64), NoAccount, Other { desktop: u64, web: u64 } }

pub(crate) fn whose(desktop: Option<u64>, web: Option<u64>) -> Who {
    match (desktop, web) {
        (_, None) => Who::NoAccount,
        (Some(desktop), Some(web)) if desktop != web => Who::Other { desktop, web },
        (desktop, Some(web)) => Who::Use(desktop.unwrap_or(web)),
    }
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

/// How one call went, kept apart so the row and the log can say why Core fell back. Core 2.4.0 (his log: every "sign-in
/// ran out" was a pass Core never sent): a pass Steam turned down is Refused, no pass at all is NoPass, and only Steam's
/// own word makes Core's sign-in SignedOut.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Status { Ok, Refused, NoPass, SignedOut, HttpError }

/// A call's outcome. `detail` is for the log: never the token, never the address.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Reply { pub status: Status, pub http: u16, pub body: Option<String>, pub detail: String }

impl Reply {
    pub fn ok(body: &str) -> Self { Self { status: Status::Ok, http: 200, body: Some(body.into()), detail: "HTTP 200".into() } }
    pub fn http(code: u16) -> Self {
        let status = if matches!(code, 401 | 403) { Status::Refused } else { Status::HttpError };
        Self { status, http: code, body: None, detail: format!("HTTP {code}") }
    }
    pub fn no_pass(detail: &str) -> Self { Self { status: Status::NoPass, http: 0, body: None, detail: detail.into() } }
}

/// Why the remote route wasn't used (Ok: it was).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Fallback { Ok, NoAccount, OtherAccount, SignedOut, NoPass, Refused, SessionsFailed, NoMatchingPc, InstallFailed }

impl Fallback {
    pub fn word(self) -> &'static str {
        match self {
            Self::Ok => "ok", Self::NoAccount => "Core isn't signed in to Steam",
            Self::OtherAccount => "Core is signed in to another Steam account than this PC's Steam",
            Self::SignedOut => "Core's Steam sign-in is signed out", Self::NoPass => "Core's Steam sign-in gave no pass",
            Self::Refused => "Steam refused every pass", Self::SessionsFailed => "Steam's list of PCs didn't come",
            Self::NoMatchingPc => "this PC isn't in Steam's list", Self::InstallFailed => "Steam didn't take the request",
        }
    }
    /// The row's short reason (steamPhase.ts), one per kind.
    pub fn key(self) -> &'static str {
        match self {
            Self::Ok => "ok", Self::NoAccount => "no_account", Self::OtherAccount => "other_account", Self::SignedOut => "signed_out",
            Self::NoPass => "no_pass", Self::Refused => "refused", Self::SessionsFailed => "no_list", Self::NoMatchingPc => "not_listed",
            Self::InstallFailed => "not_taken",
        }
    }
    /// The player can fix it by signing in again in Settings.
    pub fn sign_in(self) -> bool { matches!(self, Self::NoAccount | Self::SignedOut) }
}

fn fallback_of(status: Status) -> Option<Fallback> {
    match status {
        Status::Ok => None, Status::Refused => Some(Fallback::Refused), Status::NoPass => Some(Fallback::NoPass),
        Status::SignedOut => Some(Fallback::SignedOut), Status::HttpError => Some(Fallback::SessionsFailed),
    }
}

/// Whether the remote route goes ahead, or the first reason it can't. None: that step wasn't reached.
pub(crate) fn route(has_account: bool, sessions: Option<Status>, matched: Option<u64>, install: Option<Status>) -> Fallback {
    if !has_account { return Fallback::NoAccount; }
    let Some(sessions) = sessions else { return Fallback::SessionsFailed };
    if let Some(why) = fallback_of(sessions) { return why; }
    if matched.is_none() { return Fallback::NoMatchingPc; }
    match install {
        Some(Status::Ok) => Fallback::Ok,
        Some(Status::HttpError) | None => Fallback::InstallFailed,
        Some(other) => fallback_of(other).unwrap_or(Fallback::InstallFailed),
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

/// Core 2.4.0 (plan item 7, his log: a game still followed 22 minutes after Cancel): Cancel marks the game, and every
/// route, wait and follower of Core's checks the mark and stops. A new press of Download clears it.
static CANCELLED: std::sync::Mutex<Vec<u32>> = std::sync::Mutex::new(Vec::new());

pub(crate) fn mark_cancelled(appid: u32) {
    if let Ok(mut list) = CANCELLED.lock() { if !list.contains(&appid) { list.push(appid); } }
}
pub(crate) fn cancelled(appid: u32) -> bool { CANCELLED.lock().is_ok_and(|list| list.contains(&appid)) }
pub(crate) fn clear_cancelled(appid: u32) {
    if let Ok(mut list) = CANCELLED.lock() { list.retain(|id| *id != appid); }
}

/// What Cancel tells him, from what Steam itself answered (2.3.0 said "out of Steam's queue" for a game Steam never
/// listed). NeverHad: Steam had no download of it; Removed: Steam had it and let it go; Kept: Steam still has it;
/// Unknown: Steam couldn't be asked and left a record of its own.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Cancelled { NeverHad, Removed, Kept, Unknown }

impl Cancelled {
    pub fn word(self) -> &'static str {
        match self { Self::NeverHad => "never", Self::Removed => "removed", Self::Kept => "kept", Self::Unknown => "unknown" }
    }
}

/// `remote`: Steam's Remote Downloads removal (Some(true) done, Some(false) refused, None not asked). `dequeue`: Steam's
/// own Downloads list ("ok" with whether it listed the game, or why it couldn't be asked). `steam_record`: a record
/// Steam made (not Core's untouched stub) is still on disk.
pub(crate) fn cancel_said(remote: Option<bool>, dequeue: Option<(&str, Option<bool>)>, steam_record: bool) -> Cancelled {
    if remote == Some(true) { return Cancelled::Removed; }
    match dequeue {
        Some(("ok", Some(true))) => Cancelled::Removed,
        Some(("ok", _)) if !steam_record => Cancelled::NeverHad,
        Some(("ok", _)) => Cancelled::Removed,
        Some(("refused", _)) => Cancelled::Kept,
        _ if remote == Some(false) => Cancelled::Kept,
        _ if steam_record => Cancelled::Unknown,
        _ => Cancelled::NeverHad,
    }
}

/// Core 2.4.0 (plan item 1: "Steam is downloading it" is the only line that may call downloads working): Steam's own
/// figures show bytes coming down. Its Remote Downloads figures, its own Downloads list saying active and not paused, or
/// the record's downloaded bytes growing between two reads.
pub(crate) fn steam_is_downloading(app: Option<&ClientApp>, queue_active: Option<bool>, bytes_before: Option<u64>, bytes_now: Option<u64>) -> bool {
    app.is_some_and(|app| (app.downloading > 0 || app.rate > 0) && !app.paused)
        || queue_active == Some(true)
        || matches!((bytes_before, bytes_now), (Some(before), Some(now)) if now > before)
}

/// Core 2.5.0 (Aragami, 22 Dec: Steam showed Play, Core kept "installing"): Steam is done with the game when it says
/// installed and isn't changing it, whatever its byte figures say. Steam keeps bytes_to_download at the total after a
/// download ends (Among Us in the 2.4.0 log: 693574192 of 693574192), so 2.4.0's "and nothing left to download" never
/// came true and the watcher never ended.
pub(crate) fn finished(app: &ClientApp) -> bool { app.installed && !app.changing }

/// Core 2.5.0 (whole-build review): an installed game waiting in Steam's queue for an UPDATE also says installed and not
/// changing. So the watcher ends only when, besides that, every byte is down or Steam's record on disk says installed
/// with no update required.
pub(crate) fn done_with(app: &ClientApp, record_installed: bool) -> bool { finished(app) && (all_down(app) || record_installed) }

/// Core 3.0.0 (2.5.0 tour, review B2: the game page said Install after the download finished): when Steam's live answer
/// says done before its record on disk does, the follower waits this long for the record before saying done, since
/// Aster's library scan reads only the record. The front end rescans again at 3, 10 and 30 s if it still lags
/// (src/eternal/game/installCheck.ts).
pub(crate) const RECORD_WAIT_SECS: u64 = 60;

/// Core 2.5.0: Steam's own record on disk says fully installed (StateFlags bit 4) with no update required (bit 2 clear).
pub(crate) fn flags_installed(flags: u32) -> bool { flags & 4 != 0 && flags & 2 == 0 }

/// Core 2.5.0: the record's StateFlags as Steam's names, for the log ("installed, update started").
pub(crate) fn describe_flags(flags: u32) -> String {
    const NAMES: [(u32, &str); 16] = [(1, "uninstalled"), (2, "update required"), (4, "installed"), (8, "encrypted"), (16, "locked"),
        (32, "files missing"), (64, "app running"), (128, "files corrupt"), (256, "update running"), (512, "update paused"),
        (1024, "update started"), (2048, "uninstalling"), (131_072, "validating"), (262_144, "adding files"),
        (1_048_576, "downloading"), (2_097_152, "staging")];
    let mut words: Vec<&str> = NAMES.iter().filter(|(bit, _)| flags & bit != 0).map(|(_, name)| *name).collect();
    if flags & 524_288 != 0 { words.push("preallocating"); }
    if flags & 4_194_304 != 0 { words.push("committing"); }
    if flags & 8_388_608 != 0 { words.push("update stopping"); }
    if words.is_empty() { "none".into() } else { words.join(", ") }
}

/// Core 2.5.0: the record's text says fully installed (flags_installed). False when it has no readable StateFlags.
pub(crate) fn record_says_installed(text: &str) -> bool {
    field(&record_fields(text), "StateFlags").and_then(|flags| flags.parse::<u32>().ok()).is_some_and(flags_installed)
}

/// Core 2.5.0: every byte is down.
pub(crate) fn all_down(app: &ClientApp) -> bool { app.to_download > 0 && app.downloaded >= app.to_download }

/// Core 2.5.0 (Among Us, 2.4.0 log: "downloading 0, paused false, queue -1, 693574192 of 693574192" for 29 minutes):
/// everything is down, Steam isn't installing it, nothing moves, it isn't paused and nothing holds it. Steam has left it
/// outside its queue, and only a nudge gets it going.
pub(crate) fn idle_downloaded(app: &ClientApp, held: bool) -> bool {
    !app.installed && !app.changing && !app.moving() && !app.paused && !held && all_down(app)
}

/// Core 2.5.0: what to do about a download that sits idle (idle_downloaded). `Ask`: Steam's SetClientAppUpdateState
/// (resume), and with `in_client` also Steam's own resume in its app (steam_install.rs resume_expression).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Nudge { Wait, Ask { in_client: bool } }

/// Core 2.5.0: when to ask. The first ask after 30 s idle, then once a minute; the in-client resume on the second ask
/// (nothing moved within a minute of the first) and again every tenth ask. Any movement starts over.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Nudger { idle_since: Option<u64>, last_ask: Option<u64>, pub asks: u32 }

pub(crate) const NUDGE_FIRST_SECS: u64 = 30;
pub(crate) const NUDGE_EVERY_SECS: u64 = 60;

impl Nudger {
    /// `now`: seconds on a steady clock. `idle`: idle_downloaded now.
    pub fn step(&mut self, now: u64, idle: bool) -> Nudge {
        if !idle { *self = Self::default(); return Nudge::Wait; }
        let since = *self.idle_since.get_or_insert(now);
        if now.saturating_sub(since) < NUDGE_FIRST_SECS { return Nudge::Wait; }
        if self.last_ask.is_some_and(|at| now.saturating_sub(at) < NUDGE_EVERY_SECS) { return Nudge::Wait; }
        self.last_ask = Some(now);
        self.asks += 1;
        Nudge::Ask { in_client: self.asks % 10 == 2 }
    }
    /// Asked at least once and still idle.
    pub fn asked(&self) -> bool { self.asks > 0 }
}

/// Core 2.5.0: Steam's own result number in a call's detail ("GetClientAppList: HTTP 200, Steam result 21").
pub(crate) fn steam_result(detail: &str) -> Option<u32> {
    let (_, after) = detail.split_once("Steam result ")?;
    after.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()
}

/// EResult 21: NotLoggedOn. This PC's Steam has no signed-in session for the call (closed, signed out, or restarted
/// with a new session).
pub(crate) const NOT_LOGGED_ON: u32 = 21;

/// Core 2.5.0: Steam's figures in one line for the log (his log decides whether installs work): what it downloads,
/// its pause and place, installed and changing, staged and downloaded bytes.
pub(crate) fn describe_app(app: &ClientApp) -> String {
    format!("downloading {}, paused {}, queue {}, installed={} changing={}, staged {} of {}, {} of {} bytes, rate {} B/s, update {}%",
        app.downloading, app.paused, app.queue_position, app.installed, app.changing, app.staged, app.to_stage,
        app.downloaded, app.to_download, app.rate, app.percent)
}

/// Core 2.5.0: what the row says while the remote watcher follows a download (steam_install.rs watch_remote).
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Said {
    /// Steam holds it, and Core's id for the game in the way when Core knows it (so A can close it on his press).
    Held(Hold, Option<String>),
    /// In Steam's line behind others.
    Queued(u32),
    /// Steam is on it: its progress shows.
    Running,
    /// Every byte is down; Steam hasn't installed it yet.
    Downloaded,
    /// Steam is closed (or has no session): the install finishes once it's open.
    SteamClosed,
    /// Core is starting Steam quietly to finish it.
    StartingSteam,
    /// Steam says it's installed.
    Installed,
}

/// What the row shows from Steam's remote figures, in Aster's follower's words (steam_install.rs live_transfer): the
/// phase, percent, bytes done and total. A held download reads "pending", so the row says why.
/// Core 2.5.0: None once Steam says installed and not changing, whatever the bytes (finished). "installing" only while
/// Steam is changing it with bytes to stage; a download with every byte down that Steam isn't installing reads
/// "pending" with its full bar, so the row says what it waits for. A held one keeps its bytes.
pub(crate) fn live_of(app: &ClientApp, held: bool) -> Option<(&'static str, f32, u64, u64)> {
    if finished(app) { return None; }
    let percent = |done: u64, total: u64| if total > 0 { (100.0 * done.min(total) as f64 / total as f64) as f32 } else { app.percent.clamp(0, 100) as f32 };
    let bytes = (percent(app.downloaded, app.to_download), app.downloaded.min(app.to_download), app.to_download);
    if held { return Some(("pending", bytes.0, bytes.1, bytes.2)); }
    if app.paused { return Some(("paused", app.percent.clamp(0, 100) as f32, 0, 0)); }
    let downloaded_all = all_down(app);
    if app.moving() || app.changing {
        if app.to_download > 0 && !downloaded_all { return Some(("downloading", bytes.0, bytes.1, bytes.2)); }
        if app.to_stage > 0 && app.staged < app.to_stage { return Some(("installing", percent(app.staged, app.to_stage), app.staged.min(app.to_stage), app.to_stage)); }
        if app.moving() && !downloaded_all { return Some(("downloading", percent(0, 0), 0, 0)); }
    }
    if downloaded_all { return Some(("pending", 100.0, app.to_download, app.to_download)); }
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

/// Core 3.4.0 (code check N0243): games whose remote watcher stopped (12 hours awake, Steam leaving it out, no account)
/// while their entry stays for Cancel: the in-client queue watch looks after them again.
static WATCHER_GONE: std::sync::Mutex<Vec<u32>> = std::sync::Mutex::new(Vec::new());

pub(crate) fn note_started(appid: u32, started: Started) {
    if let Ok(mut gone) = WATCHER_GONE.lock() { gone.retain(|id| *id != appid); }
    if let Ok(mut list) = STARTED.lock() { list.retain(|(id, _)| *id != appid); list.push((appid, started)); }
    if let Ok(mut done) = DONE.lock() { done.retain(|id| *id != appid); }
}

/// Core 2.5.0: games Steam said are installed while Core followed them (from its remote figures or its files). Aster's
/// follower ends on it (steam_install.rs `follow`), so the row and Activities clear. A new start clears the mark.
static DONE: std::sync::Mutex<Vec<u32>> = std::sync::Mutex::new(Vec::new());

pub(crate) fn mark_done(appid: u32) {
    if let Ok(mut done) = DONE.lock() { if !done.contains(&appid) { done.push(appid); } }
}
pub(crate) fn done(appid: u32) -> bool { DONE.lock().is_ok_and(|done| done.contains(&appid)) }

/// Core 2.5.0 (his log: the Steam account number in the "web sign-in" lines): the account a pass names, for the log.
/// Never the number: "your account" when it names one, which is the only account Core sends passes for.
pub(crate) fn pass_account_word(account: Option<u64>) -> &'static str {
    if account.is_some() { "your account" } else { "an account it doesn't name" }
}

/// Core 2.5.0 (his log: his Steam account number in the "web sign-in" lines): a last net under every log line
/// (log.rs `write`). A Steam account number (SteamID64: 17 digits from 7656119) on its own reads "your account".
pub(crate) fn hide_steam_ids(text: &str) -> std::borrow::Cow<'_, str> {
    let bytes = text.as_bytes();
    let is_id = |at: usize| -> bool {
        at + 17 <= bytes.len() && bytes[at..at + 17].iter().all(u8::is_ascii_digit) && bytes[at..].starts_with(b"7656119")
            && (at == 0 || !bytes[at - 1].is_ascii_digit()) && bytes.get(at + 17).is_none_or(|next| !next.is_ascii_digit())
    };
    if !(0..bytes.len()).any(is_id) { return std::borrow::Cow::Borrowed(text); }
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    while at < bytes.len() {
        if is_id(at) { out.push_str("your account"); at += 17; continue; }
        let next = text[at..].chars().next().map(char::len_utf8).unwrap_or(1);
        out.push_str(&text[at..at + next]);
        at += next;
    }
    std::borrow::Cow::Owned(out)
}

/// Core 2.5.0: what the passes line says, without the passes' dates (they change every minute): the line is logged only
/// when this changes ("Steam didn't answer" every minute while Steam was closed, his log).
pub(crate) fn passes_key(notes: &[PassNote]) -> String {
    notes.iter().map(|note| format!("{}:{:?}:{}", note.source.key(), note.outcome, note.detail)).collect::<Vec<_>>().join("|")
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
        // Core 3.3.0 (Aster 1.2's fields): Steam's own app isn't asked on this route, so it offers no control and no place in line.
        .then(|| crate::steam_update_client::LiveTransfer {
            step: match *phase { "paused" => "paused-item", "pending" => "queued", "installing" => "disk", _ => "active" },
            counter: if *total > 0 { "overview" } else { "missing" }, phase: *phase, stopping: false, controllable: false,
            partial_progress: false, paused_head: false, position: 0,
            percent: *percent, downloaded: *downloaded, total: *total,
        })
}

/// The remote watcher follows this game (the in-client queue watch stays out of its way).
pub(crate) fn watching(appid: u32) -> bool { started(appid).is_some_and(|started| started.route == "remote") }

/// `watching`, and its watcher hasn't stopped: what the in-client queue watch keeps away from.
pub(crate) fn followed(appid: u32) -> bool {
    watching(appid) && !WATCHER_GONE.lock().is_ok_and(|gone| gone.contains(&appid))
}

// ---- The real transport, the token and this PC (Windows) ------------------------------------------------------------

#[cfg(windows)]
pub(crate) use real::*;

#[cfg(windows)]
mod real {
    use super::*;
    use super::super::steam_web_read::{self as web, Page};
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Manager};

    fn now() -> i64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0) }

    /// The Steam account Core is signed in to (Settings › Accounts › Steam), when it is.
    pub(crate) fn account(app: &AppHandle) -> Option<u64> {
        let state = app.try_state::<crate::store::AppState>()?;
        let user = state.user.lock().ok()?;
        let (signed, id) = crate::accounts::steam_identity(&user.accounts);
        id.filter(|_| signed)
    }

    /// Core 2.4.0: each account Steam on this PC knows (loginusers.vdf: Steam ID, name on Steam, the last one).
    pub(crate) fn login_users_here() -> Vec<(u64, String, bool)> {
        crate::library::steam::steam_root().and_then(|root| std::fs::read_to_string(root.join("config").join("loginusers.vdf")).ok())
            .map(|text| login_users(&text)).unwrap_or_default()
    }

    /// Core 2.4.0 (plan item 3, as Scarlett): the account the Steam app on this PC is signed in to.
    pub(crate) fn desktop_account() -> Option<u64> {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let active = RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Valve\Steam\ActiveProcess").ok()
            .and_then(|key| key.get_value::<u32, _>("ActiveUser").ok());
        pick_desktop(active, &login_users_here())
    }

    /// Whose download it is: this PC's Steam account, when Core's sign-in is the same one.
    pub(crate) fn who(app: &AppHandle) -> Who { whose(desktop_account(), account(app)) }

    // ---- Passes in memory only --------------------------------------------------------------------------------------

    /// The pass Steam last took, and its account. Never printed.
    static KEPT: std::sync::Mutex<Option<(u64, Pass)>> = std::sync::Mutex::new(None);
    /// What each page gave in the last minute: a page loads in the hidden browser at most once a minute per source.
    static READS: std::sync::Mutex<Vec<(PassSource, Instant, PassRead)>> = std::sync::Mutex::new(Vec::new());
    /// Passes Steam refused in the last ten minutes, as a hash (never the pass): not sent again meanwhile.
    static REFUSED: std::sync::Mutex<Vec<(u64, Instant)>> = std::sync::Mutex::new(Vec::new());
    const READ_LIFE: Duration = Duration::from_secs(60);
    const REFUSED_LIFE: Duration = Duration::from_secs(600);

    fn fingerprint(token: &str) -> u64 {
        use std::hash::{Hash, Hasher};
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        token.hash(&mut hasher);
        hasher.finish()
    }
    fn note_refused(token: &str) {
        if let Ok(mut list) = REFUSED.lock() {
            list.retain(|(_, at)| at.elapsed() < REFUSED_LIFE);
            list.push((fingerprint(token), Instant::now()));
        }
        if let Ok(mut kept) = KEPT.lock() { if kept.as_ref().is_some_and(|(_, pass)| pass.token == token) { *kept = None; } }
    }
    fn refused_lately(token: &str) -> bool {
        let mark = fingerprint(token);
        REFUSED.lock().is_ok_and(|list| list.iter().any(|(hash, at)| *hash == mark && at.elapsed() < REFUSED_LIFE))
    }

    fn remember(source: PassSource, read: &PassRead) {
        if let Ok(mut list) = READS.lock() { list.retain(|(known, _, _)| *known != source); list.push((source, Instant::now(), read.clone())); }
    }
    fn recent(source: PassSource) -> Option<PassRead> {
        READS.lock().ok()?.iter().find(|(known, at, _)| *known == source && at.elapsed() < READ_LIFE).map(|(_, _, read)| read.clone())
    }

    /// One line per pass read, for the log: where from, its date and shape. Never the pass.
    fn log_read(read: &PassRead, source: PassSource) {
        let line = match read {
            PassRead::Got(pass) => format!("{} gave a pass for {}: {}; {}", source.word(),
                pass_account_word(pass.account), describe_token(Some(&pass.token), now()), token_shape(&pass.token)),
            PassRead::Missing(why) => format!("{}: no pass ({why})", source.word()),
            PassRead::SignedOut => format!("{}: signed out", source.word()),
        };
        crate::log::info(&format!("{LOG} web sign-in: {line}"));
    }

    /// One source's pass. `fresh` (the Downloads check): read again now, and send even one Steam refused lately.
    async fn read_source(app: &AppHandle, account: u64, source: PassSource, fresh: bool) -> PassRead {
        let read = match source {
            PassSource::Kept => return KEPT.lock().ok().and_then(|kept| kept.as_ref().filter(|(id, _)| *id == account).map(|(_, pass)| pass.clone()))
                .map(|pass| PassRead::Got(Pass { source: PassSource::Kept, ..pass })).unwrap_or_else(|| PassRead::Missing("none yet".into())),
            _ if !fresh && recent(source).is_some() => recent(source).unwrap_or_else(|| PassRead::Missing("none".into())),
            PassSource::Cookie | PassSource::Chat => {
                // One load of the chat page gives both: the sign-in cookie from the browser's store, and the page's pass.
                let (cookie, chat) = match web::read_page(app, Page::ChatToken, true).await {
                    Ok(page) => {
                        let cookie = page.cookie.as_deref().and_then(cookie_pass)
                            .map(|(id, token)| PassRead::Got(Pass { source: PassSource::Cookie, account: Some(id), token }))
                            .unwrap_or_else(|| PassRead::Missing("no sign-in cookie".into()));
                        let (signed, id, token) = parse_clientjstoken(&page.body);
                        let chat = match token {
                            Some(token) => PassRead::Got(Pass { source: PassSource::Chat, account: id, token }),
                            None if !signed => PassRead::SignedOut,
                            None => PassRead::Missing("no pass on the page".into()),
                        };
                        (cookie, chat)
                    }
                    Err(why) => (PassRead::Missing(why.into()), PassRead::Missing(why.into())),
                };
                log_read(&cookie, PassSource::Cookie);
                log_read(&chat, PassSource::Chat);
                remember(PassSource::Cookie, &cookie);
                remember(PassSource::Chat, &chat);
                if source == PassSource::Cookie { cookie } else { chat }
            }
            PassSource::GamesPage | PassSource::Store => {
                let page = if source == PassSource::Store { Page::StoreToken } else { Page::GamesToken(account) };
                let read = match web::read(app, page).await {
                    Ok(body) => match parse_page_pass(&body) {
                        (true, _, _) => PassRead::SignedOut,
                        (_, id, Some(token)) => PassRead::Got(Pass { source, account: id, token }),
                        _ => PassRead::Missing("no pass on the page".into()),
                    },
                    Err(why) => PassRead::Missing(why.into()),
                };
                log_read(&read, source);
                remember(source, &read);
                read
            }
        };
        match read {
            PassRead::Got(pass) if !fresh && refused_lately(&pass.token) => PassRead::Missing("Steam refused it minutes ago".into()),
            other => other,
        }
    }

    pub(crate) struct Web { pub app: AppHandle, pub account: u64 }

    /// Core 3.5.0 (adult games, Keep from friends): one call to another Steam account service
    /// ("IAccountPrivateAppsService/ToggleAppPrivacy") through the same passes, in the same order. Answers the body; never
    /// logs or returns the address or the pass. `input` is the call's input_json.
    pub(crate) async fn account_service(app: &AppHandle, method: &str, input: String, post: bool) -> Result<String, String> {
        let account = match who(app) {
            Who::Use(account) => account,
            Who::NoAccount => return Err("Core isn't signed in to Steam".into()),
            Who::Other { .. } => return Err("Steam on this PC is signed in to another account than Core's".into()),
        };
        let web = Web { app: app.clone(), account };
        let url = format!("https://api.steampowered.com/{method}/v1/");
        let reply = if post {
            web.call(|token| client().post(&url).query(&[("access_token", token)]).form(&[("input_json", input.as_str())])).await
        } else {
            web.call(|token| client().get(&url).query(&[("access_token", token), ("input_json", input.as_str())])).await
        };
        if reply.status == Status::Ok { Ok(reply.body.unwrap_or_default()) } else { Err(reply.detail) }
    }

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
        /// Core 2.4.0: the call with Scarlett's passes in Scarlett's order (try_passes); a refused pass is reported as
        /// refused and the next one tried. Every pass's fate is logged, never the pass.
        async fn call(&self, make: impl Fn(&str) -> reqwest::RequestBuilder + Send + Sync) -> Reply {
            let make = &make;
            let (reply, taken, notes) = try_passes(self.account, now(), &PASS_ORDER,
                |source| read_source(&self.app, self.account, source, false),
                |token: String| { let request = make(&token); async move {
                    let reply = send(request).await;
                    if reply.status == Status::Refused { note_refused(&token); }
                    reply
                } }).await;
            if let Some(pass) = taken {
                if pass.source != PassSource::Kept {
                    crate::log::info(&format!("{LOG} Steam took the pass from {} ({})", pass.source.word(), describe_token(Some(&pass.token), now())));
                    if let Ok(mut kept) = KEPT.lock() { *kept = Some((self.account, pass)); }
                }
            }
            let quiet = notes.len() == 1 && notes[0].source == PassSource::Kept && notes[0].outcome == PassOutcome::Accepted;
            // Core 2.5.0: logged once, then only when it changes (not every minute while Steam is closed).
            static LAST: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
            let key = if quiet { String::new() } else { passes_key(&notes) };
            let changed = LAST.lock().map(|mut last| { let changed = last.as_deref() != Some(key.as_str()); *last = Some(key.clone()); changed }).unwrap_or(true);
            if !quiet && changed { crate::log::info(&format!("{LOG} passes: {}", notes.iter().map(PassNote::line).collect::<Vec<_>>().join("; "))); }
            reply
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

    /// Core 2.4.0, for the Downloads check: every pass read again now, each sent once to Steam's list of PCs on its
    /// own, so the check can say which Steam takes. The first one Steam takes is kept for the download. Also that
    /// list's PCs and this PC's match, from the first pass taken.
    pub(crate) async fn probe_passes(app: &AppHandle, account: u64) -> (Vec<PassNote>, Option<(Vec<String>, Option<u64>)>) {
        let (mut notes, mut sessions) = (Vec::new(), None);
        for source in PASS_ORDER.iter().copied().filter(|source| *source != PassSource::Kept) {
            let pass = match read_source(app, account, source, true).await {
                PassRead::Got(pass) => pass,
                PassRead::Missing(why) => { notes.push(PassNote { source, outcome: PassOutcome::Missing, date: String::new(), detail: why }); continue; }
                PassRead::SignedOut => { notes.push(PassNote { source, outcome: PassOutcome::SignedOut, date: String::new(), detail: String::new() }); continue; }
            };
            let date = describe_token(Some(&pass.token), now());
            if let Some(outcome) = judge_pass(&pass, account, now()) { notes.push(PassNote { source, outcome, date, detail: String::new() }); continue; }
            let reply = send(client().get(format!("{API}GetAllClientLogonInfo/v1/")).query(&[("access_token", pass.token.as_str())])).await;
            let outcome = match reply.status { Status::Ok => PassOutcome::Accepted, Status::Refused => PassOutcome::Refused, _ => PassOutcome::Unanswered };
            if outcome == PassOutcome::Refused { note_refused(&pass.token); }
            if outcome == PassOutcome::Accepted && sessions.is_none() {
                let list = reply.body.as_deref().and_then(parse_sessions).unwrap_or_default();
                let (instance, names, _) = match_pc(&list, &machine());
                sessions = Some((names, instance));
                if let Ok(mut kept) = KEPT.lock() { *kept = Some((account, pass.clone())); }
            }
            notes.push(PassNote { source, outcome, date, detail: reply.detail });
        }
        crate::log::info(&format!("{LOG} check: passes: {}", notes.iter().map(PassNote::line).collect::<Vec<_>>().join("; ")));
        (notes, sessions)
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

    /// Games running or suspended, for the last resort: Core's suspended ones, Core's running games, Steam's own
    /// running game. The first one found, with Core's id for it when Core knows it (so the row can close it, on his
    /// press), and its name.
    pub(crate) fn game_blocking_restart(app: &AppHandle) -> Option<(Option<String>, String)> {
        let suspended = super::super::resume::snapshot(false).suspended;
        if let Some(game) = suspended.first() { return Some((Some(game.id.clone()), game.title.clone())); }
        let steam = steam_running_game();
        let running: Vec<String> = app.try_state::<crate::store::AppState>()
            .map(|state| state.running.lock().map(|list| list.iter().map(|game| game.id.clone()).collect()).unwrap_or_default()).unwrap_or_default();
        if restart_allowed(steam, running.len(), 0) { return None; }
        if let Some(id) = running.first() {
            let name = app.try_state::<crate::store::AppState>().and_then(|state| crate::find_game(&state, id)).map(|game| game.name);
            return Some((Some(id.clone()), name.unwrap_or_else(|| "a game".into())));
        }
        Some((None, name_of(app, steam).unwrap_or_else(|| "a game".into())))
    }

    pub(crate) fn games_in_the_way(app: &AppHandle) -> Option<String> { game_blocking_restart(app).map(|(_, name)| name) }

    fn record_text(appid: u32) -> Option<String> {
        std::fs::read_to_string(crate::library::steam::manifest_path(appid)?).ok()
    }

    /// Starts a closed Steam in the background (Steam's windows are kept out of sight by steam_silent.rs).
    /// Core 3.3.0: never while a move or an update keeps it closed (aurelia_library.rs `start_permit`), and says so.
    async fn ensure_steam() -> Result<(), String> {
        if super::super::steam_tools::steam_running() { return Ok(()); }
        let client = crate::library::steam::steam_client().ok_or("Steam isn't installed")?;
        let _permit = crate::aurelia_library::start_permit().await.map_err(|why| {
            crate::log::info(&format!("{LOG} Steam stays closed for now: {why}"));
            why
        })?;
        if super::super::steam_tools::steam_running() { return Ok(()); }
        crate::log::info(&format!("{LOG} Steam is closed; starting it in the background"));
        std::process::Command::new(client).arg("-silent").spawn().map(drop).map_err(|_| "Steam couldn't be started".to_owned())
    }

    /// The remote route's answer.
    pub(crate) enum Asked { Taken(u64), Fallback(Fallback, String), Gave(String), Cancelled }

    /// The account for a remote call, or why there is none (logged).
    fn download_account(app: &AppHandle, id: &str) -> Result<u64, Fallback> {
        match who(app) {
            Who::Use(account) => Ok(account),
            Who::NoAccount => {
                crate::log::info(&format!("{LOG} {id}: remote route: {}", Fallback::NoAccount.word()));
                Err(Fallback::NoAccount)
            }
            Who::Other { .. } => {
                // Core 2.5.0: never the account numbers in the log.
                crate::log::info(&format!("{LOG} {id}: remote route: Steam on this PC is signed in to another account than Core's Steam sign-in"));
                Err(Fallback::OtherAccount)
            }
        }
    }

    /// Remote install first: this PC in Steam's list, InstallClientApp, then up to 4 minutes for Steam to take it on.
    /// `say` speaks the row's steps. Never brings Steam forward, never restarts it. Core 2.4.0: the account is this
    /// PC's Steam's (Scarlett), Scarlett's passes in order, and Cancel stops it at any step.
    pub(crate) async fn install(app: &AppHandle, id: &str, appid: u32, say: &(dyn Fn(&'static str) + Send + Sync)) -> Asked {
        let account = match download_account(app, id) { Ok(account) => account, Err(why) => return Asked::Fallback(why, String::new()) };
        let was_closed = !super::super::steam_tools::steam_running();
        if was_closed { say("steam"); if let Err(why) = ensure_steam().await { return Asked::Fallback(Fallback::SessionsFailed, why); } }
        say("asking");
        let remote = Remote { transport: Web { app: app.clone(), account } };
        let machine = machine();
        // A Steam that was just started signs in and shows up in the list a little later: up to 90 s.
        let deadline = Instant::now() + Duration::from_secs(if was_closed { 90 } else { 8 });
        let (mut status, mut matched, mut detail) = (None, None, String::new());
        loop {
            if cancelled(appid) { return Asked::Cancelled; }
            let (now_status, sessions, now_detail) = remote.sessions().await;
            status = Some(now_status);
            detail = now_detail;
            if let Some(sessions) = sessions {
                let (instance, names, count) = match_pc(&sessions, &machine);
                matched = instance;
                detail = format!("{detail}; this PC is '{machine}', Steam sees [{}]{}", names.iter().map(|n| format!("'{n}'")).collect::<Vec<_>>().join(", "),
                    if count > 1 { ", more than one matches" } else { "" });
            }
            // A pass problem doesn't get better by asking again.
            if matched.is_some() || !matches!(now_status, Status::Ok | Status::HttpError) || Instant::now() >= deadline { break; }
            tokio::time::sleep(Duration::from_secs(3)).await;
        }
        let Some(instance) = matched else {
            let why = route(true, status, None, None);
            crate::log::info(&format!("{LOG} {id}: remote route: {} ({detail})", why.word()));
            return Asked::Fallback(why, detail);
        };
        if cancelled(appid) { return Asked::Cancelled; }
        // A stub record Core wrote earlier that Steam never loaded: taken away, so Steam makes its own.
        if let Some(path) = crate::library::steam::manifest_path(appid) {
            if std::fs::read_to_string(&path).is_ok_and(|text| is_untouched_stub(&text, appid)) && std::fs::remove_file(&path).is_ok() {
                crate::log::info(&format!("{LOG} {id}: removed Core's earlier stub record that Steam never loaded"));
            }
        }
        let at_install = record_text(appid);
        let fresh = !crate::library::steam::manifest_path(appid).as_deref().and_then(crate::library::steam::read_manifest).is_some_and(|m| m.installed());
        // Core 2.5.0: a leftover record (an earlier download, a restart of Core): Steam is asked to carry on with it too,
        // not only when it is paused (Among Us, 2.4.0: every byte down, left outside Steam's queue).
        let leftover = record_of(crate::library::steam::manifest_path(appid).as_deref().and_then(crate::library::steam::read_manifest)) == Record::Leftover;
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
        say("accepted");
        let start = Instant::now();
        let mut said_longer = false;
        loop {
            if cancelled(appid) {
                // Core 3.4.0 (code check N0241): a Cancel whose removal reached Steam before this install did; a download
                // Core started fresh is taken out again (one that was there before only leaves the queue).
                if fresh {
                    crate::log::info(&format!("{LOG} {id}: cancelled while Steam took the install on; removing the fresh download"));
                    remove(app, id, appid, instance).await;
                }
                return Asked::Cancelled;
            }
            let list = remote.app_list(instance, appid).await;
            let mine = list.as_ref().ok().and_then(|list| list.apps.iter().find(|app| app.appid == appid).cloned());
            let has_it = steam_has_it(record_text(appid).as_deref(), at_install.as_deref(), appid, mine.as_ref());
            match after_install(start.elapsed().as_secs(), has_it) {
                Wait::Follow => {
                    crate::log::info(&format!("{LOG} {id}: Steam lists it after {} s", start.elapsed().as_secs()));
                    // A press on a paused download (A to retry): Steam resumes it. Core 2.5.0: a leftover too.
                    if mine.as_ref().is_some_and(|app| app.paused) || leftover {
                        let resumed = remote.set_update_state(instance, appid, true).await;
                        crate::log::info(&format!("{LOG} {id}: {}; asked Steam to resume it (SetClientAppUpdateState): {}",
                            if leftover { "a leftover from an earlier download" } else { "it was paused" }, resumed.detail));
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

    /// Core 2.4.0, for the Downloads check: Steam's own figures for one game on this PC (GetClientAppList), read only.
    pub(crate) async fn app_figures(app: &AppHandle, appid: u32, instance: u64) -> Result<(Option<ClientApp>, AppList), String> {
        let account = match who(app) { Who::Use(account) => account, _ => return Err("no account".into()) };
        let list = Remote { transport: Web { app: app.clone(), account } }.app_list(instance, appid).await?;
        Ok((list.apps.iter().find(|item| item.appid == appid).cloned(), list))
    }

    /// Core 2.5.0: Steam's record for the game says it's installed (record_says_installed).
    pub(crate) fn files_say_installed(appid: u32) -> bool { record_text(appid).as_deref().is_some_and(record_says_installed) }

    /// Core 2.5.0: Steam is done with the game: the follower ends, and the row and Activities clear. When Aster's
    /// follower has the row it ends on the mark (steam_install.rs `follow`) and says "done" itself; otherwise Core does.
    fn finish_installed(app: &AppHandle, id: &str, appid: u32, from: &str, total: u64) {
        crate::log::info(&format!("{LOG} {id}: Steam says it's installed (from {from})"));
        mark_done(appid);
        if let Ok(mut list) = STARTED.lock() { list.retain(|(known, _)| *known != appid); }
        set_live(appid, None);
        if !crate::steam_install::following(appid) {
            crate::install::publish(app, crate::install::Progress { id: id.to_owned(), state: "done".into(), percent: 100.0, downloaded: total, total, error: None, error_code: None });
        }
    }

    /// Core 3.0.0 (review B2): Steam's live answer says done; waits up to RECORD_WAIT_SECS for its record on disk to say
    /// installed too, so the rescan that follows "done" finds the game installed. Whether the record said so.
    async fn wait_for_record(appid: u32, id: &str) -> bool {
        if files_say_installed(appid) {
            crate::log::info(&format!("[core:install] {id}: Steam's record already says installed"));
            return true;
        }
        crate::log::info(&format!("[core:install] {id}: Steam says installed; waiting up to {RECORD_WAIT_SECS} s for its record on disk ({})",
            super::super::steam_install::describe_record(appid)));
        let clock = Instant::now();
        while clock.elapsed() < Duration::from_secs(RECORD_WAIT_SECS) {
            tokio::time::sleep(Duration::from_secs(2)).await;
            if cancelled(appid) {
                crate::log::info(&format!("[core:install] {id}: canceled while waiting for Steam's record"));
                return false;
            }
            if files_say_installed(appid) {
                crate::log::info(&format!("[core:install] {id}: Steam's record says installed after {} s", clock.elapsed().as_secs()));
                return true;
            }
        }
        crate::log::warn(&format!("[core:install] {id}: no installed record after {RECORD_WAIT_SECS} s ({}); saying done, the page rescans at 3, 10 and 30 s",
            super::super::steam_install::describe_record(appid)));
        false
    }

    /// Core 2.5.0: Steam is closed and nothing is running or suspended: started quietly (-silent; steam_silent.rs keeps
    /// its windows out of sight), at most once every five minutes. Whether it was started now.
    async fn start_steam_quietly(id: &str, last: &mut Option<Instant>, app: &AppHandle) -> bool {
        if last.is_some_and(|at| at.elapsed() < Duration::from_secs(300)) { return false; }
        if let Some((_, game)) = game_blocking_restart(app) {
            if last.is_none() { crate::log::info(&format!("{LOG} {id}: Steam is closed; it starts once {game} is closed")); }
            *last = Some(Instant::now());
            return false;
        }
        *last = Some(Instant::now());
        crate::log::info(&format!("{LOG} {id}: Steam is closed and no game is running or suspended; starting it quietly to finish the install"));
        ensure_steam().await.is_ok()
    }

    /// The row's words, said only when they change.
    fn speak(say: &impl Fn(&AppHandle, &str, Said), app: &AppHandle, id: &str, now: Said, row: &mut Option<Said>) {
        if row.as_ref() != Some(&now) { say(app, id, now.clone()); *row = Some(now); }
    }

    /// Follows a remote download: Steam's figures every few seconds for the row (`live`), and why it waits when it
    /// does (`held` steps). Ends when the game is installed, Steam no longer has it, or Cancel forgot it.
    /// Core 2.4.0 (plan item 6: progress as soon as Steam has the game): until Steam writes the game's record (when
    /// Aster's follower starts), the row's progress comes from here.
    /// Core 2.5.0 (Aragami: Steam showed Play, Core kept "installing"; Among Us: downloaded, never installed):
    /// - finished when Steam says installed and not changing, whatever the bytes, or when its record on disk says fully
    ///   installed (read every minute, also while Steam doesn't answer); the row clears.
    /// - a download with every byte down that Steam leaves idle (nothing in the way) is nudged: Steam is asked to resume
    ///   it after 30 s and once a minute, and its own in-client resume follows when a minute changed nothing. Each ask,
    ///   Steam's reply and the state a minute later are logged.
    /// - a game in the way names itself on the row (A closes it on his press); Steam closed says so, and Steam starts
    ///   quietly once nothing is running or suspended; Steam's "not logged on" (result 21) looks the session up again.
    /// - the state line carries installed= and changing=, logged on every change and every 5 minutes while it stays.
    pub(crate) fn watch(app: AppHandle, id: String, appid: u32, instance: u64, say: impl Fn(&AppHandle, &str, Said) + Send + 'static) {
        // One watcher per game (a second press, or A to retry, finds it already watched).
        static WATCHERS: std::sync::Mutex<Vec<u32>> = std::sync::Mutex::new(Vec::new());
        {
            let Ok(mut list) = WATCHERS.lock() else { return };
            if list.contains(&appid) { return; }
            list.push(appid);
        }
        if let Ok(mut gone) = WATCHER_GONE.lock() { gone.retain(|id| *id != appid); }
        struct Leave(u32);
        impl Drop for Leave {
            fn drop(&mut self) {
                if let Ok(mut list) = WATCHERS.lock() { list.retain(|id| *id != self.0); }
                if let Ok(mut gone) = WATCHER_GONE.lock() { if !gone.contains(&self.0) { gone.push(self.0); } }
            }
        }
        tauri::async_runtime::spawn(async move {
            let _leave = Leave(appid);
            let account = match who(&app) { Who::Use(account) => account, _ => return };
            let remote = Remote { transport: Web { app: app.clone(), account } };
            let mut instance = instance;
            let clock = Instant::now();
            // Core 3.4.0 (code check N0243): 12 hours of the loop's own waits (Windows' clock also counts time asleep).
            let mut awake = 0u64;
            let (mut said, mut missing, mut failures, mut every) = (None::<String>, 0u32, 0u32, 3u64);
            let mut told = false;
            let mut logged_at = Instant::now();
            let mut row: Option<Said> = None;
            let mut nudger = Nudger::default();
            let mut check_after: Option<(Instant, String)> = None;
            let mut files_checked: Option<Instant> = None;
            let mut lookup_at: Option<Instant> = None;
            let mut started_steam: Option<Instant> = None;
            let mut no_session = false;
            let mut total = 0u64;
            while awake < 12 * 60 * 60 && watching(appid) && !cancelled(appid) {
                tokio::time::sleep(Duration::from_secs(every)).await;
                awake += every;
                if !watching(appid) || cancelled(appid) { break; }
                // Steam's own record, once a minute, whatever its remote figures say (and while Steam doesn't answer).
                if files_checked.is_none_or(|at| at.elapsed() >= Duration::from_secs(60)) {
                    files_checked = Some(Instant::now());
                    if files_say_installed(appid) {
                        finish_installed(&app, &id, appid, "its files", total);
                        speak(&say, &app, &id, Said::Installed, &mut row);
                        break;
                    }
                }
                let answer = remote.app_list(instance, appid).await;
                // Core 3.4.0: Cancel can land while Steam's figures are on their way; an old answer must not bring the row back.
                if !watching(appid) || cancelled(appid) { break; }
                let list = match answer {
                    Ok(list) => {
                        if failures > 0 { crate::log::info(&format!("{LOG} {id}: Steam answers again after {failures} failed read{}", if failures == 1 { "" } else { "s" })); }
                        failures = 0;
                        no_session = false;
                        list
                    }
                    Err(detail) => {
                        failures += 1;
                        if failures == 1 { crate::log::info(&format!("{LOG} {id}: progress unavailable: {detail}")); }
                        // Steam keeps refusing: ask only now and then; Aster's follower reads the record meanwhile.
                        every = if failures >= 3 { 60 } else { 5 };
                        set_live(appid, None);
                        let running = super::super::steam_tools::steam_running();
                        if steam_result(&detail) == Some(NOT_LOGGED_ON) && lookup_at.is_none_or(|at| at.elapsed() >= Duration::from_secs(60)) {
                            lookup_at = Some(Instant::now());
                            // This PC's Steam may have restarted with a new session: looked up again.
                            let (status, sessions, _) = remote.sessions().await;
                            if !watching(appid) || cancelled(appid) { break; }
                            let found = sessions.as_deref().and_then(|sessions| match_pc(sessions, &machine()).0);
                            if !no_session || found.is_some_and(|found| found != instance) {
                                crate::log::info(&format!("{LOG} {id}: this PC's Steam has no session (result 21, NotLoggedOn); steam.exe running {}; looking the session up again -> {}",
                                    if running { "yes" } else { "no" },
                                    match found { Some(found) if found != instance => "found a new one", Some(_) => "the same one", None if status == Status::Ok => "none", None => "Steam's list didn't come" }));
                            }
                            no_session = true;
                            if let Some(found) = found.filter(|found| *found != instance) {
                                instance = found;
                                if let Ok(mut list) = STARTED.lock() {
                                    if let Some((_, started)) = list.iter_mut().find(|(known, _)| *known == appid) { started.instance = Some(found); }
                                }
                                every = 3;
                                continue;
                            }
                        }
                        if !running {
                            speak(&say, &app, &id, Said::SteamClosed, &mut row);
                            if start_steam_quietly(&id, &mut started_steam, &app).await {
                                speak(&say, &app, &id, Said::StartingSteam, &mut row);
                                every = 10;
                            }
                        }
                        continue;
                    }
                };
                every = list.refetch.unwrap_or(3).clamp(2, 30);
                let Some(mine) = list.apps.iter().find(|app| app.appid == appid).cloned() else {
                    missing += 1;
                    if missing >= 10 {
                        if files_say_installed(appid) { finish_installed(&app, &id, appid, "its files", total); speak(&say, &app, &id, Said::Installed, &mut row); }
                        else { crate::log::info(&format!("{LOG} {id}: Steam no longer lists it; following the record only")); }
                        break;
                    }
                    continue;
                };
                missing = 0;
                if mine.to_download > 0 { total = mine.to_download; }
                if finished(&mine) && done_with(&mine, files_say_installed(appid)) {
                    crate::log::info(&format!("{LOG} {id}: Steam says {}", describe_app(&mine)));
                    // 3.0.0 (review B2): done only once Steam's record says so too (or a minute has passed).
                    let recorded = wait_for_record(appid, &id).await;
                    if cancelled(appid) { break; }
                    finish_installed(&app, &id, appid, if recorded { "remote, then its files" } else { "remote, record not written yet" }, total);
                    speak(&say, &app, &id, Said::Installed, &mut row);
                    break;
                }
                let suspended = suspended_steam();
                let hold = hold_remote(&mine, &list, &suspended, &|other| name_of(&app, other));
                let live = live_of(&mine, hold.is_some());
                set_live(appid, live);
                if !told && steam_is_downloading(Some(&mine), None, None, None) {
                    told = true;
                    crate::log::info(&format!("{LOG} {id}: Steam is downloading it ({} of {} bytes, Steam's Remote Downloads figures)", mine.downloaded, mine.to_download));
                }
                // No record yet, so Aster's follower isn't running: the row's progress comes from here.
                let record_moving = crate::library::steam::manifest_path(appid).as_deref().and_then(crate::library::steam::read_manifest)
                    .is_some_and(|manifest| manifest.transfer_phase().is_some());
                if let (Some((phase, percent, downloaded, total)), false) = (live, record_moving) {
                    crate::install::publish(&app, crate::install::Progress { id: id.clone(), state: phase.into(), percent, downloaded, total, error: None, error_code: None });
                }
                let ahead = (hold.is_none() && !mine.moving() && mine.queue_position > 0).then_some(mine.queue_position as u32);
                let idle = idle_downloaded(&mine, hold.is_some());
                // The state line: on every change of what matters, and every 5 minutes while nothing changes.
                let now = format!("{hold:?}/{ahead:?}/{}/{}/{}/{}/{}/{}", mine.installed, mine.changing, mine.paused, mine.moving(), all_down(&mine), mine.queue_position);
                let changed = said.as_deref() != Some(now.as_str());
                if changed || logged_at.elapsed() >= Duration::from_secs(300) {
                    crate::log::info(&format!("{LOG} {id}: {}Steam says {}{}; {}", if changed { "" } else { "still: " }, describe_app(&mine),
                        hold.as_ref().map(|hold| format!("; held: {}", hold.reason())).unwrap_or_default(), super::super::steam_install::describe_record(appid)));
                    if changed && !list.running.is_empty() {
                        crate::log::info(&format!("{LOG} {id}: Steam counts as running: [{}]", list.running.iter().map(|(game, _)| game.to_string()).collect::<Vec<_>>().join(", ")));
                    }
                    logged_at = Instant::now();
                    said = Some(now);
                }
                // What the row says.
                let next = match &hold {
                    Some(hold @ Hold::Game(_)) => Said::Held(hold.clone(), game_blocking_restart(&app).and_then(|(game, _)| game)),
                    Some(hold) => Said::Held(hold.clone(), None),
                    None if idle => Said::Downloaded,
                    None => match ahead { Some(ahead) => Said::Queued(ahead), None => Said::Running },
                };
                speak(&say, &app, &id, next, &mut row);
                // A minute after an ask: the state, then.
                if let Some((at, asked)) = check_after.as_ref() {
                    if at.elapsed() >= Duration::from_secs(60) || !idle {
                        crate::log::info(&format!("{LOG} {id}: {} s after {asked}: Steam says {}", at.elapsed().as_secs(), describe_app(&mine)));
                        check_after = None;
                    }
                }
                // Nudge an idle download: Steam is asked to finish installing.
                if let Nudge::Ask { in_client } = nudger.step(clock.elapsed().as_secs(), idle) {
                    let reply = remote.set_update_state(instance, appid, true).await;
                    crate::log::info(&format!("{LOG} {id}: asked Steam to finish installing (SetClientAppUpdateState, ask {}): {}", nudger.asks, reply.detail));
                    let mut asked = "asking".to_owned();
                    if in_client {
                        let answer = super::super::steam_install::nudge_in_client(&app, &id, appid).await;
                        crate::log::info(&format!("{LOG} {id}: in-client resume: {answer}"));
                        asked = "asking (and the in-client resume)".into();
                    }
                    check_after = Some((Instant::now(), asked));
                }
            }
            if cancelled(appid) { crate::log::info(&format!("{LOG} {id}: the remote follower stopped (cancelled)")); }
            set_live(appid, None);
        });
    }

    /// Cancel on a download the remote route started: pause, then remove it (Steam drops the partial files of a game
    /// that was never installed). Whether Steam took the removal.
    pub(crate) async fn remove(app: &AppHandle, id: &str, appid: u32, instance: u64) -> bool {
        let account = match who(app) { Who::Use(account) => account, _ => return false };
        let remote = Remote { transport: Web { app: app.clone(), account } };
        let paused = remote.set_update_state(instance, appid, false).await;
        let removed = remote.uninstall(instance, appid).await;
        crate::log::info(&format!("{LOG} {id}: cancel: pause {}, remove {}", paused.detail, removed.detail));
        removed.status == Status::Ok
    }

    /// Core 3.1.0 (L2): Steam uninstalls a game in the background, through the same Remote Downloads route Cancel uses
    /// (UninstallClientApp on this PC's Steam). No Steam window. Answers whether Steam took the request; the caller then
    /// waits for Steam's install record to go before saying anything is gone. Steam closed is started silently first.
    pub(crate) async fn uninstall_quiet(app: &AppHandle, id: &str, appid: u32) -> Result<(), String> {
        let account = match who(app) {
            Who::Use(account) => account,
            Who::NoAccount => return Err("Core isn't signed in to Steam".into()),
            Who::Other { .. } => return Err("Steam on this PC is signed in to another account than Core's".into()),
        };
        let was_closed = !super::super::steam_tools::steam_running();
        if was_closed { ensure_steam().await?; }
        let remote = Remote { transport: Web { app: app.clone(), account } };
        let machine = machine();
        let deadline = Instant::now() + Duration::from_secs(if was_closed { 90 } else { 8 });
        let instance = loop {
            let (status, sessions, detail) = remote.sessions().await;
            if let Some(sessions) = sessions {
                if let (Some(instance), _, _) = match_pc(&sessions, &machine) { break instance; }
            }
            if !matches!(status, Status::Ok | Status::HttpError) || Instant::now() >= deadline {
                crate::log::info(&format!("[core:uninstall] {id}: Steam's list doesn't show this PC ({})", hide_steam_ids(&detail)));
                return Err("Steam didn't list this PC".into());
            }
            tokio::time::sleep(Duration::from_secs(3)).await;
        };
        let reply = remote.uninstall(instance, appid).await;
        crate::log::info(&format!("[core:uninstall] {id}: asked Steam to uninstall it in the background (UninstallClientApp): {}", hide_steam_ids(&reply.detail)));
        if reply.status == Status::Ok { Ok(()) } else { Err(format!("Steam refused ({:?}, {})", reply.status, hide_steam_ids(&reply.detail))) }
    }

    /// A press of A on a held remote download: Steam is asked to resume it. Answers whether Steam took it.
    pub(crate) async fn resume(app: &AppHandle, id: &str, appid: u32, instance: u64) -> bool {
        let account = match who(app) { Who::Use(account) => account, _ => return false };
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
pub(crate) fn write_stub(appid: u32, name: &str, place: Option<&str>) -> Result<std::path::PathBuf, String> {
    let root = crate::library::steam::steam_root().ok_or("Steam isn't installed")?;
    let choices: Vec<_> = libraries(&root).into_iter().map(|apps| { let free = crate::store_game_operations::free_bytes(&apps); (apps, free) }).collect();
    // Core 3.3.0: the library he picked on the install sheet, when it is one of Steam's; else the one with the most room.
    let picked = place.map(|place| std::path::Path::new(place).join("steamapps").to_string_lossy().replace('/', "\\").to_lowercase());
    let named = choices.iter().find(|(apps, _)| Some(apps.to_string_lossy().replace('/', "\\").to_lowercase()) == picked).map(|(apps, _)| apps.clone());
    if picked.is_some() && named.is_none() { return Err("The drive you picked isn't one of Steam's libraries any more".into()); }
    let apps = named.or_else(|| pick_library(&choices)).ok_or("No Steam library found")?;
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

    /// 2.4.0, his log (22 Dec, seven tries): "same account true, token unreadable", then nothing ever reached Steam.
    #[test]
    fn a_pass_without_a_readable_date_is_still_sent() {
        let now = 1_800_000_000;
        // The shape his chat page gave: no readable exp claim. 2.3.0 dropped it; now it goes to Steam.
        for unreadable in ["a1b2c3d4e5f60718293a4b5c6d7e8f90", "abc.def.ghi", "eyJhbGciOiJFZERTQSJ9.e30.sig"] {
            assert_eq!(token_state(Some(unreadable), now), TokenState::Unreadable);
            assert!(worth_sending(Some(unreadable), now), "{unreadable}");
        }
        assert_eq!(describe_token(Some("abc.def.ghi"), now), "no readable date");
        // A pass whose own date is past, or ends within ten minutes, stays home; a good one goes.
        assert!(!worth_sending(Some(&jwt(now - 60)), now));
        assert!(!worth_sending(Some(&jwt(now + 300)), now));
        assert!(worth_sending(Some(&jwt(now + 3600)), now));
        assert!(!worth_sending(None, now) && !worth_sending(Some("  "), now));
    }

    #[test]
    fn the_shape_of_a_pass_never_holds_the_pass() {
        let token = jwt(1_800_000_000);
        let shape = token_shape(&token);
        assert!(shape.contains("3 parts") && shape.contains("base64url") && shape.contains("claims exp sub"), "{shape}");
        for part in token.split('.') { assert!(!shape.contains(part)); }
        let hex = token_shape("a1b2c3d4e5f60718293a4b5c6d7e8f90");
        assert!(hex.starts_with("32 chars, 1 part, hex"), "{hex}");
        assert!(!hex.contains("a1b2"));
    }

    #[test]
    fn reads_the_sign_in_cookie_and_the_pages_passes() {
        let (id, token) = cookie_pass("76561198000000001%7C%7Ceyx.eyy.sig").unwrap();
        assert_eq!((id, token.as_str()), (76561198000000001, "eyx.eyy.sig"));
        assert_eq!(cookie_pass("76561198000000001||abc").map(|(id, _)| id), Some(76561198000000001));
        assert!(cookie_pass("12||abc").is_none());
        assert!(cookie_pass("76561198000000001||").is_none());
        assert!(cookie_pass("nothing").is_none());
        assert_eq!(parse_page_pass("{\"logged_in\":true,\"steamid\":\"76561198000000001\",\"token\":\"abc\"}"), (false, Some(76561198000000001), Some("abc".into())));
        assert_eq!(parse_page_pass("{\"success\":1,\"token\":\"abc\"}"), (false, None, Some("abc".into())));
        assert_eq!(parse_page_pass("{\"logged_in\":false}"), (true, None, None));
        assert_eq!(parse_page_pass("{\"success\":2,\"token\":null}"), (false, None, None));
    }

    fn pass(source: PassSource, account: Option<u64>, token: &str) -> PassRead {
        PassRead::Got(Pass { source, account, token: token.into() })
    }

    /// Runs try_passes with canned reads and Steam answering per token.
    fn run(reads: Vec<(PassSource, PassRead)>, answers: Vec<(&str, Reply)>) -> (Reply, Option<PassSource>, Vec<PassNote>, Vec<String>) {
        let now = 1_800_000_000;
        let sent = Mutex::new(Vec::new());
        let (reply, taken, notes) = futures::executor::block_on(try_passes(ACCOUNT, now, &PASS_ORDER,
            |source| { let read = reads.iter().find(|(known, _)| *known == source).map(|(_, read)| read.clone()).unwrap_or(PassRead::Missing("none".into())); async move { read } },
            |token: String| {
                sent.lock().unwrap().push(token.clone());
                let reply = answers.iter().find(|(known, _)| *known == token).map(|(_, reply)| reply.clone()).unwrap_or_else(|| Reply::http(500));
                async move { reply }
            }));
        (reply, taken.map(|pass| pass.source), notes, sent.into_inner().unwrap())
    }
    const ACCOUNT: u64 = 76561198000000001;

    #[test]
    fn passes_go_in_scarletts_order_and_a_refused_one_is_reported_as_refused() {
        // Cookie refused, games page taken: the store and chat pages are never read or sent.
        let (reply, taken, notes, sent) = run(
            vec![(PassSource::Cookie, pass(PassSource::Cookie, Some(ACCOUNT), "cookie")), (PassSource::GamesPage, pass(PassSource::GamesPage, Some(ACCOUNT), "games")),
                 (PassSource::Chat, pass(PassSource::Chat, Some(ACCOUNT), "chat"))],
            vec![("cookie", Reply::http(401)), ("games", Reply::ok("{}"))]);
        assert_eq!(reply.status, Status::Ok);
        assert_eq!(taken, Some(PassSource::GamesPage));
        assert_eq!(sent, vec!["cookie", "games"]);
        assert_eq!(notes.iter().map(|note| (note.source, note.outcome)).collect::<Vec<_>>(), vec![
            (PassSource::Kept, PassOutcome::Missing), (PassSource::Cookie, PassOutcome::Refused), (PassSource::GamesPage, PassOutcome::Accepted)]);
        assert!(notes[1].line().contains("Steam refused it"));
        for note in &notes { assert!(!note.line().contains("cookie\"") && !note.line().contains("games\"")); }
    }

    #[test]
    fn every_pass_refused_is_refused_not_signed_out() {
        let (reply, taken, _, sent) = run(
            vec![(PassSource::Cookie, pass(PassSource::Cookie, Some(ACCOUNT), "a")), (PassSource::Store, pass(PassSource::Store, None, "b")),
                 (PassSource::Chat, pass(PassSource::Chat, Some(ACCOUNT), "c.d.e"))],
            vec![("a", Reply::http(403)), ("b", Reply::http(401)), ("c.d.e", Reply::http(401))]);
        assert_eq!(reply.status, Status::Refused);
        assert!(reply.detail.contains("refused 3 passes"));
        assert_eq!(taken, None);
        assert_eq!(sent.len(), 3);
        assert_eq!(route(true, Some(reply.status), None, None), Fallback::Refused);
    }

    #[test]
    fn a_pass_for_another_account_or_out_of_date_is_never_sent() {
        let now = 1_800_000_000;
        let old = jwt(now - 10);
        let (reply, _, notes, sent) = run(
            vec![(PassSource::Cookie, pass(PassSource::Cookie, Some(ACCOUNT + 1), "theirs")), (PassSource::GamesPage, pass(PassSource::GamesPage, Some(ACCOUNT), &old)),
                 (PassSource::Chat, PassRead::SignedOut)],
            vec![]);
        assert!(sent.is_empty());
        assert_eq!(reply.status, Status::SignedOut);
        assert!(notes.iter().any(|note| note.outcome == PassOutcome::OtherAccount));
        assert!(notes.iter().any(|note| note.outcome == PassOutcome::OldDate));
        // Nothing at all: no pass, which isn't "signed out" either.
        let (reply, _, _, _) = run(vec![], vec![]);
        assert_eq!(reply.status, Status::NoPass);
        assert_eq!(route(true, Some(Status::NoPass), None, None).word(), "Core's Steam sign-in gave no pass");
    }

    #[test]
    fn a_steam_answer_that_isnt_about_the_pass_ends_the_round() {
        let (reply, taken, notes, sent) = run(
            vec![(PassSource::Cookie, pass(PassSource::Cookie, Some(ACCOUNT), "a")), (PassSource::Chat, pass(PassSource::Chat, Some(ACCOUNT), "b"))],
            vec![("a", Reply::http(500))]);
        assert_eq!((reply.status, taken, sent.len()), (Status::HttpError, None, 1));
        assert_eq!(notes.last().map(|note| note.outcome), Some(PassOutcome::Unanswered));
    }

    #[test]
    fn the_download_is_this_pcs_steam_accounts() {
        let users = login_users("\"users\"\n{\n\t\"76561198000000001\"\n\t{\n\t\t\"PersonaName\"\t\t\"Vonn\"\n\t\t\"MostRecent\"\t\t\"1\"\n\t}\n\t\"76561198000000002\"\n\t{\n\t\t\"PersonaName\"\t\t\"Other\"\n\t\t\"MostRecent\"\t\t\"0\"\n\t}\n}\n");
        assert_eq!(users.len(), 2);
        assert_eq!(users[0], (76561198000000001, "Vonn".into(), true));
        // Steam running: its live account wins; signed out (0) or closed: the most recent one.
        assert_eq!(pick_desktop(Some(39734274), &users), Some(STEAM_ID_BASE + 39734274));
        assert_eq!(pick_desktop(Some(0), &users), Some(76561198000000001));
        assert_eq!(pick_desktop(None, &[]), None);
        assert_eq!(whose(Some(1), Some(1)), Who::Use(1));
        assert_eq!(whose(None, Some(7)), Who::Use(7));
        assert_eq!(whose(Some(1), None), Who::NoAccount);
        assert_eq!(whose(Some(1), Some(2)), Who::Other { desktop: 1, web: 2 });
    }

    #[test]
    fn cancel_says_what_steam_really_did() {
        // His photo: "out of Steam's queue" for a game Steam never listed. Now: Steam never had it.
        assert_eq!(cancel_said(None, Some(("ok", Some(false))), false), Cancelled::NeverHad);
        assert_eq!(cancel_said(None, Some(("ok", Some(true))), false), Cancelled::Removed);
        assert_eq!(cancel_said(Some(true), None, true), Cancelled::Removed);
        assert_eq!(cancel_said(Some(false), Some(("unreachable", None)), true), Cancelled::Kept);
        assert_eq!(cancel_said(None, Some(("refused", None)), true), Cancelled::Kept);
        assert_eq!(cancel_said(None, Some(("off", None)), false), Cancelled::NeverHad);
        assert_eq!(cancel_said(None, Some(("off", None)), true), Cancelled::Unknown);
        assert_eq!(cancel_said(None, None, false), Cancelled::NeverHad);
        // Cancel stops Core's own work: the mark is seen by every loop until a new press.
        mark_cancelled(u32::MAX - 7);
        assert!(cancelled(u32::MAX - 7));
        clear_cancelled(u32::MAX - 7);
        assert!(!cancelled(u32::MAX - 7));
    }

    #[test]
    fn only_steams_own_figures_say_it_is_downloading() {
        let idle = ClientApp { appid: 1, queue_position: 0, to_download: 100, ..Default::default() };
        assert!(!steam_is_downloading(Some(&idle), None, None, None));
        assert!(steam_is_downloading(Some(&ClientApp { downloading: 1, ..idle.clone() }), None, None, None));
        assert!(!steam_is_downloading(Some(&ClientApp { rate: 10, paused: true, ..idle.clone() }), None, None, None));
        assert!(steam_is_downloading(None, Some(true), None, None));
        assert!(!steam_is_downloading(None, Some(false), Some(10), Some(10)));
        assert!(steam_is_downloading(None, None, Some(10), Some(20)));
        assert!(!steam_is_downloading(None, None, None, Some(20)));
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
        // 2.4.0: a refused pass is refused, not a sign-in that ran out; no pass and Steam's own "signed out" stay apart.
        assert_eq!(route(true, Some(Status::Refused), None, None), Fallback::Refused);
        assert_eq!(route(true, Some(Status::NoPass), None, None), Fallback::NoPass);
        assert_eq!(route(true, Some(Status::SignedOut), None, None), Fallback::SignedOut);
        assert_eq!(route(true, Some(Status::HttpError), None, None), Fallback::SessionsFailed);
        assert_eq!(route(true, Some(Status::Ok), None, None), Fallback::NoMatchingPc);
        assert_eq!(route(true, Some(Status::Ok), Some(5), Some(Status::HttpError)), Fallback::InstallFailed);
        assert_eq!(route(true, Some(Status::Ok), Some(5), Some(Status::Refused)), Fallback::Refused);
        assert_eq!(route(true, Some(Status::Ok), Some(5), Some(Status::Ok)), Fallback::Ok);
        assert!(Fallback::NoAccount.sign_in() && Fallback::SignedOut.sign_in());
        assert!(!Fallback::Refused.sign_in() && !Fallback::NoPass.sign_in() && !Fallback::NoMatchingPc.sign_in() && !Fallback::OtherAccount.sign_in());
        assert!(!Fallback::Refused.word().contains("ran out"));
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
        // Core 2.5.0: a held download keeps its bytes on the row.
        assert_eq!(live_of(&app, true), Some(("pending", 25.0, 25, 100)));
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
        assert_eq!((status, sessions), (Status::Refused, None));
        assert_eq!(detail, "GetAllClientLogonInfo: HTTP 401");
        let list = futures::executor::block_on(remote.app_list(77, 570)).unwrap();
        assert_eq!(list.apps[0].downloading, 1);
    }

    /// Core 2.5.0, Aragami (22 Dec) and Among Us 945360 (2.4.0 log): Steam keeps bytes_to_download at the total after
    /// the download ends. Installed and not changing is finished, whatever the bytes.
    #[test]
    fn installed_and_not_changing_is_finished_whatever_the_bytes() {
        let among_us = ClientApp { appid: 945_360, installed: true, changing: false, downloaded: 693_574_192, to_download: 693_574_192,
            queue_position: -1, ..Default::default() };
        assert!(finished(&among_us));
        assert!(done_with(&among_us, false), "every byte down: done even before the record is read");
        let update_queued = ClientApp { downloaded: 0, ..among_us.clone() };
        assert!(!done_with(&update_queued, false), "installed, waiting for an update: not done");
        assert!(done_with(&update_queued, true), "the record says installed with no update required");
        assert_eq!(live_of(&among_us, false), None);
        // 2.4.0's test never came true for this shape: that was the missed finish.
        assert!(!(among_us.installed && !among_us.changing && among_us.to_download == 0));
        // Still changing (Steam applying it), or not installed: not finished.
        assert!(!finished(&ClientApp { changing: true, ..among_us.clone() }));
        assert!(!finished(&ClientApp { installed: false, ..among_us.clone() }));
        // The record on disk: fully installed with no update required.
        let record = |flags: u32| format!("\"AppState\"\n{{\n\t\"appid\"\t\t\"945360\"\n\t\"StateFlags\"\t\t\"{flags}\"\n}}\n");
        assert!(record_says_installed(&record(4)));
        assert!(record_says_installed(&record(4 | 1024)));
        assert!(!record_says_installed(&record(1026)));
        assert!(!record_says_installed(&record(1030)));
        assert!(!record_says_installed("not a record"));
        assert_eq!(describe_flags(1030), "update required, installed, update started");
    }

    /// Core 2.5.0, Among Us (2.4.0 log, 762 to 1022): every byte down, not paused, nothing in the way, outside Steam's
    /// queue for 29 minutes. Core asks Steam to finish after 30 s, then once a minute; the in-client resume on the second.
    #[test]
    fn an_idle_finished_download_is_nudged() {
        let idle = ClientApp { appid: 945_360, downloaded: 693_574_192, to_download: 693_574_192, queue_position: -1, ..Default::default() };
        assert!(idle_downloaded(&idle, false));
        assert!(!idle_downloaded(&idle, true), "a game in the way waits");
        assert!(!idle_downloaded(&ClientApp { paused: true, ..idle.clone() }, false));
        assert!(!idle_downloaded(&ClientApp { changing: true, ..idle.clone() }, false));
        assert!(!idle_downloaded(&ClientApp { rate: 5, ..idle.clone() }, false));
        assert!(!idle_downloaded(&ClientApp { downloaded: 10, ..idle.clone() }, false));
        assert!(!idle_downloaded(&ClientApp { installed: true, ..idle.clone() }, false));
        // The row keeps its full bar and reads "pending" (Downloaded, waiting for Steam), never "installing".
        assert_eq!(live_of(&idle, false), Some(("pending", 100.0, 693_574_192, 693_574_192)));

        let mut nudger = Nudger::default();
        assert_eq!(nudger.step(0, true), Nudge::Wait);
        assert_eq!(nudger.step(29, true), Nudge::Wait);
        assert_eq!(nudger.step(30, true), Nudge::Ask { in_client: false });
        assert_eq!(nudger.step(60, true), Nudge::Wait);
        assert_eq!(nudger.step(90, true), Nudge::Ask { in_client: true });
        assert_eq!(nudger.step(150, true), Nudge::Ask { in_client: false });
        assert!(nudger.asked());
        // Anything moving starts over.
        assert_eq!(nudger.step(160, false), Nudge::Wait);
        assert!(!nudger.asked());
        assert_eq!(nudger.step(170, true), Nudge::Wait);
        assert_eq!(nudger.step(200, true), Nudge::Ask { in_client: false });
    }

    #[test]
    fn steams_not_logged_on_is_read_from_the_detail() {
        assert_eq!(steam_result("GetClientAppList: HTTP 200, Steam result 21"), Some(NOT_LOGGED_ON));
        assert_eq!(steam_result("GetClientAppList: HTTP 200, Steam result 2"), Some(2));
        assert_eq!(steam_result("GetClientAppList: HTTP 500"), None);
    }

    /// Core 2.5.0 (his log): the account number in "the sign-in cookie gave a pass for <id>". Never in a log line.
    #[test]
    fn no_steam_account_number_reaches_the_log() {
        assert_eq!(pass_account_word(Some(76_561_198_000_000_001)), "your account");
        assert_eq!(pass_account_word(None), "an account it doesn't name");
        let line = "[core:downloads] web sign-in: the sign-in cookie gave a pass for 76561198000000001: expires in 21 h";
        assert_eq!(hide_steam_ids(line), "[core:downloads] web sign-in: the sign-in cookie gave a pass for your account: expires in 21 h");
        assert_eq!(hide_steam_ids("/profiles/76561198000000001/games/ é"), "/profiles/your account/games/ é");
        // Other numbers stay: app ids, byte counts, a longer number that merely contains the digits.
        for kept in ["steam:945360", "693574192 of 693574192", "x 1765611980000000012 y", "765611980000"] {
            assert_eq!(hide_steam_ids(kept), kept);
        }
        assert!(matches!(hide_steam_ids("nothing here"), std::borrow::Cow::Borrowed(_)));
    }

    /// Core 2.5.0 ("Steam didn't answer" every minute while Steam was closed): the passes line's key leaves the dates
    /// out, so it is logged once and then only when something else changes.
    #[test]
    fn the_passes_line_repeats_only_on_change() {
        let note = |date: &str, outcome| PassNote { source: PassSource::Kept, outcome, date: date.into(), detail: "HTTP 200, Steam result 21".into() };
        assert_eq!(passes_key(&[note("expires in 22 h 34 min", PassOutcome::Unanswered)]), passes_key(&[note("expires in 22 h 29 min", PassOutcome::Unanswered)]));
        assert_ne!(passes_key(&[note("x", PassOutcome::Unanswered)]), passes_key(&[note("x", PassOutcome::Accepted)]));
    }
}
