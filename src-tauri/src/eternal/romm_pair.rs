//! Core 3.1.0 (emulation item 15): pair Core with RomM by code, so no RomM password has to stay on this PC.
//!
//! RomM's own flow (docs.romm.app, Developers › Client API Tokens): in RomM's web page he makes a client token for Core
//! and presses Pair; RomM shows an 8-digit code, good for 5 minutes and once. Core sends the code to
//! `POST /api/client-tokens/exchange` (`{"code": "12345678"}`) and gets the token back (`rmm_` and 64 hex digits). The
//! token goes straight into Windows' Credential Manager (vault.rs, held: the page can't read it), is sent only to his
//! RomM as `Authorization: Bearer`, and is never logged or written to a file. Core checks the token works before it
//! keeps it. After that, Core offers (one press, never by itself) to forget the RomM password it stored; until he
//! presses, the username and password keep working as before (romm.rs `authorization` takes the token first).

use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

pub const TOKEN: &str = "romm-token";

fn log(line: &str) { crate::log::info(&format!("[core:romm] {line}")); }

fn client() -> reqwest::Client {
    reqwest::Client::builder().connect_timeout(Duration::from_secs(10)).timeout(Duration::from_secs(30))
        .user_agent("Core (Eternal)").build().unwrap_or_default()
}

/// The code as he typed it: eight digits, spaces and dashes allowed between them.
pub fn code_of(text: &str) -> Option<String> {
    let digits: String = text.chars().filter(|ch| !matches!(ch, ' ' | '-')).collect();
    (digits.len() == 8 && digits.chars().all(|ch| ch.is_ascii_digit())).then_some(digits)
}

/// A RomM client token: `rmm_` and 64 hex digits.
pub fn looks_like_token(text: &str) -> bool {
    text.len() == 68 && text.starts_with("rmm_") && text[4..].chars().all(|ch| ch.is_ascii_hexdigit())
}

/// The token in RomM's answer, wherever it sits (its documentation names the token, not the field).
pub fn token_in(answer: &Value) -> Option<String> {
    match answer {
        Value::String(text) if looks_like_token(text) => Some(text.clone()),
        Value::Object(map) => ["raw_token", "token", "access_token", "client_token"].iter().filter_map(|key| map.get(*key))
            .chain(map.values()).find_map(token_in),
        Value::Array(list) => list.iter().find_map(token_in),
        _ => None,
    }
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct PairState {
    /// A client token is kept.
    pub paired: bool,
    /// The RomM password is still stored.
    pub password_stored: bool,
}

pub fn state() -> PairState {
    PairState { paired: super::vault::get_held(TOKEN).is_some(), password_stored: super::vault::get("romm-password").is_some() }
}

/// Exchanges the code for a token, checks it, keeps it. Never logs the code or the token.
pub async fn pair(address: &str, code: &str) -> Result<PairState, String> {
    let base = super::romm::server(address)?;
    let code = code_of(code).ok_or("The code is the eight digits RomM shows")?;
    log("pairing by code: asking RomM for a token");
    let response = client().post(format!("{base}/api/client-tokens/exchange")).json(&serde_json::json!({ "code": code }))
        .send().await.map_err(|_| "Couldn't reach your RomM server".to_owned())?;
    let status = response.status().as_u16();
    if !(200..300).contains(&status) {
        log(&format!("pairing by code: RomM answered {status}"));
        return Err(match status {
            400 | 401 | 403 | 404 | 410 => "RomM didn't take that code. Codes last five minutes and work once: make a new one".into(),
            _ => "RomM couldn't pair just now".into(),
        });
    }
    let answer: Value = response.json().await.map_err(|_| "RomM's answer couldn't be read".to_owned())?;
    let token = token_in(&answer).ok_or_else(|| { log("pairing by code: RomM's answer held no token"); "RomM's answer held no token".to_owned() })?;
    // The token is checked before it's kept: a call that needs a sign-in.
    let check = client().get(format!("{base}/api/platforms")).header("Authorization", format!("Bearer {token}"))
        .send().await.map_err(|_| "Couldn't reach your RomM server".to_owned())?;
    if !check.status().is_success() {
        log(&format!("pairing by code: the new token didn't work ({})", check.status().as_u16()));
        return Err("RomM gave a token that doesn't work. Give it read access to games and write access to saves and devices".into());
    }
    super::vault::set_held(TOKEN, &token)?;
    log("paired by code: the token is kept in Windows' Credential Manager");
    Ok(state())
}

/// His press on "Forget the RomM password": only once a working token is kept.
pub async fn forget_password(address: &str) -> Result<PairState, String> {
    let base = super::romm::server(address)?;
    let token = super::vault::get_held(TOKEN).ok_or("Pair with a code first")?;
    let check = client().get(format!("{base}/api/platforms")).header("Authorization", format!("Bearer {token}"))
        .send().await.map_err(|_| "Couldn't reach your RomM server, so the password stays for now".to_owned())?;
    if !check.status().is_success() { return Err("The pairing doesn't work right now, so the password stays".into()); }
    super::vault::set("romm-password", "")?;
    log("the stored RomM password was forgotten at his press; the paired token signs in");
    Ok(state())
}

/// Forgets the token on this PC (RomM's own page lists and removes tokens; Core removes nothing there).
pub fn unpair() -> PairState {
    if let Err(error) = super::vault::set_held(TOKEN, "") { crate::log::warn(&format!("[core:romm] the token couldn't be forgotten: {error}")); }
    else { log("pairing forgotten on this PC"); }
    state()
}

// ---- Core 3.1.0 (board M31Pair): pairing that starts on the TV ----
//
// RomM's device authorization (RFC 8628 style, rommapp/romm PR 3308): Core asks RomM for a pairing
// (`POST /api/auth/device/init`) and shows the short code and a QR code of RomM's own approval page; he approves on his phone
// (RomM's page says what Core asks for, and he can change the name); Core asks every few seconds
// (`POST /api/auth/device/token`) until RomM hands over the token. The device code, the secret half, never leaves Rust and
// is never logged; the token goes straight into Credential Manager, as with the 8-digit code. Core never asks for a scope
// that changes or deletes games. A RomM without this (404) keeps the 8-digit code from RomM's page.

/// What Core asks RomM for: read games, download them, read and add saves, read collections, register itself, read BIOS.
pub const SCOPES: &[&str] = &["me.read", "roms.read", "platforms.read", "collections.read", "assets.read", "assets.write", "devices.read", "devices.write", "firmware.read"];

struct Flow { base: String, device_code: String, interval: u64, expires_at: i64, next_at: i64 }
static FLOW: std::sync::Mutex<Option<Flow>> = std::sync::Mutex::new(None);

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    /// RomM can pair this way. False: use the 8-digit code from RomM's page.
    pub supported: bool,
    pub user_code: String,
    /// RomM's own approval page for this code (for the QR), only when it's on his RomM's address.
    pub url: Option<String>,
    /// RomM's address, to type on another screen.
    pub address: String,
    pub expires_at: i64,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Polled {
    /// "waiting", "done", "denied", "expired", "none" (no pairing open) or "failed".
    pub state: &'static str,
    pub pair: Option<PairState>,
    pub line: Option<String>,
}

/// RomM's approval link, only when it points at his own RomM (same scheme, host and port): a QR never leads anywhere else.
pub fn same_server(base: &str, link: &str) -> bool {
    let (Ok(base), Ok(link)) = (reqwest::Url::parse(base), reqwest::Url::parse(link)) else { return false };
    base.scheme() == link.scheme() && base.host_str() == link.host_str() && base.port_or_known_default() == link.port_or_known_default()
        && link.username().is_empty() && link.password().is_none()
}

/// The code as the screen shows it: "K7MX – 4RQP" (letters and digits only, in two halves).
pub fn shown_code(code: &str) -> String {
    let clean: String = code.chars().filter(|ch| ch.is_ascii_alphanumeric()).map(|ch| ch.to_ascii_uppercase()).take(12).collect();
    if clean.len() == 8 { format!("{} \u{2013} {}", &clean[..4], &clean[4..]) } else { clean }
}

/// What RomM's token answer says: the token, or the reason it hasn't one yet.
pub enum Said { Token(String, Option<String>), Pending, SlowDown, Denied, Expired, Other(u16) }

pub fn read_token_answer(status: u16, answer: &Value) -> Said {
    if let Some(token) = answer.get("access_token").and_then(Value::as_str).filter(|token| looks_like_token(token)) {
        let device = answer.get("device_id").and_then(|id| id.as_str().map(str::to_owned).or_else(|| id.as_u64().map(|n| n.to_string())));
        return Said::Token(token.to_owned(), device);
    }
    let error = answer.get("error").and_then(Value::as_str)
        .or_else(|| answer.get("detail").and_then(|detail| detail.as_str().or_else(|| detail.get("error").and_then(Value::as_str))))
        .unwrap_or_default();
    match error {
        "authorization_pending" => Said::Pending,
        "slow_down" => Said::SlowDown,
        "access_denied" => Said::Denied,
        "expired_token" => Said::Expired,
        _ => Said::Other(status),
    }
}

/// A stable name for this PC in RomM's list (never the Windows user's name).
fn device_identifier() -> String {
    let host = std::env::var("COMPUTERNAME").unwrap_or_default();
    format!("core-{}", &super::saves::md5::hex(format!("core:{host}").as_bytes())[..16])
}

pub async fn start(address: &str, version: &str) -> Result<Started, String> {
    let base = super::romm::server(address)?;
    let body = serde_json::json!({
        "client_device_identifier": device_identifier(), "name": "Core on the TV", "client": "core", "platform": "windows",
        "client_version": version, "requested_scopes": SCOPES,
    });
    log("pairing on the TV: asking RomM for a code");
    let response = client().post(format!("{base}/api/auth/device/init")).json(&body)
        .send().await.map_err(|_| "Couldn't reach your RomM server".to_owned())?;
    let status = response.status().as_u16();
    if matches!(status, 404 | 405) {
        log("pairing on the TV: this RomM doesn't offer it; the code from RomM's page still works");
        return Ok(Started { supported: false, address: base, ..Started::default() });
    }
    if !(200..300).contains(&status) {
        log(&format!("pairing on the TV: RomM answered {status}"));
        return Err(if status == 429 { "RomM asks Core to wait a minute before trying again".into() } else { "RomM couldn't start pairing just now".into() });
    }
    let answer: Value = response.json().await.map_err(|_| "RomM's answer couldn't be read".to_owned())?;
    let text = |key: &str| answer.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
    let device_code = text("device_code");
    let user_code = text("user_code");
    if device_code.is_empty() || device_code.len() > 256 || user_code.is_empty() { return Err("RomM's answer held no pairing code".into()); }
    let link = [text("verification_url_complete"), text("verification_uri_complete")].into_iter().find(|link| !link.is_empty());
    let url = link.filter(|link| same_server(&base, link));
    let expires_in = answer.get("expires_in").and_then(Value::as_i64).unwrap_or(600).clamp(60, 600);
    let interval = answer.get("interval").and_then(Value::as_u64).unwrap_or(5).clamp(2, 30);
    let now = crate::model::now();
    *FLOW.lock().unwrap_or_else(|e| e.into_inner()) = Some(Flow { base: base.clone(), device_code, interval, expires_at: now + expires_in, next_at: now });
    log("pairing on the TV: showing RomM's code; it lasts ten minutes and works once");
    Ok(Started { supported: true, user_code: shown_code(&user_code), url, address: base, expires_at: now + expires_in })
}

/// One look at RomM's answer, at most every `interval` seconds (the page asks every second; Core keeps RomM's pace).
pub async fn poll(address: &str) -> Polled {
    let (base, device_code) = {
        let mut flow = FLOW.lock().unwrap_or_else(|e| e.into_inner());
        let Some(open) = flow.as_mut() else { return Polled { state: "none", ..Polled::default() } };
        let now = crate::model::now();
        if now >= open.expires_at { *flow = None; log("pairing on the TV: the code ran out"); return Polled { state: "expired", ..Polled::default() }; }
        if now < open.next_at { return Polled { state: "waiting", ..Polled::default() }; }
        open.next_at = now + open.interval as i64;
        (open.base.clone(), open.device_code.clone())
    };
    if super::romm::server(address).ok().as_deref() != Some(base.as_str()) {
        cancel();
        return Polled { state: "failed", line: Some("The RomM address changed, so this pairing stopped".into()), ..Polled::default() };
    }
    let body = serde_json::json!({ "device_code": device_code, "grant_type": "urn:ietf:params:oauth:grant-type:device_code" });
    let Ok(response) = client().post(format!("{base}/api/auth/device/token")).json(&body).send().await else {
        return Polled { state: "waiting", line: Some("Couldn't reach your RomM server; still trying".into()), ..Polled::default() };
    };
    let status = response.status().as_u16();
    let answer: Value = response.json().await.unwrap_or(Value::Null);
    match read_token_answer(status, &answer) {
        Said::Pending => Polled { state: "waiting", ..Polled::default() },
        Said::SlowDown => {
            if let Some(open) = FLOW.lock().unwrap_or_else(|e| e.into_inner()).as_mut() { open.interval = (open.interval + 5).min(30); }
            Polled { state: "waiting", ..Polled::default() }
        }
        Said::Denied => { cancel(); log("pairing on the TV: denied on RomM's page"); Polled { state: "denied", ..Polled::default() } }
        Said::Expired => { cancel(); log("pairing on the TV: RomM says the code ran out"); Polled { state: "expired", ..Polled::default() } }
        Said::Other(code) => {
            log(&format!("pairing on the TV: RomM answered {code} while waiting"));
            Polled { state: "waiting", ..Polled::default() }
        }
        Said::Token(token, device) => {
            cancel();
            let check = client().get(format!("{base}/api/platforms")).header("Authorization", format!("Bearer {token}")).send().await;
            if !check.is_ok_and(|check| check.status().is_success()) {
                log("pairing on the TV: the new token didn't work");
                return Polled { state: "failed", line: Some("RomM approved it, but the token doesn't open your games. Pair again".into()), ..Polled::default() };
            }
            if let Err(error) = super::vault::set_held(TOKEN, &token) { return Polled { state: "failed", line: Some(error), ..Polled::default() }; }
            // RomM made this PC a device with the token: Core's saves use it unless this PC already had one.
            if let Some(device) = device.filter(|id| !id.is_empty() && id.len() <= 80 && id.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-')) {
                super::saves::memory::change(|memory| { if memory.device_id.is_none() { memory.device_id = Some(device.clone()); } });
            }
            log("paired on the TV: the token is kept in Windows' Credential Manager");
            Polled { state: "done", pair: Some(state()), line: None }
        }
    }
}

pub fn cancel() { *FLOW.lock().unwrap_or_else(|e| e.into_inner()) = None; }

#[tauri::command]
pub async fn romm_pair_start(app: tauri::AppHandle, address: String) -> Result<Started, String> {
    let version = app.package_info().version.to_string();
    start(&address, &version).await
}

#[tauri::command]
pub async fn romm_pair_poll(address: String) -> Polled { poll(&address).await }

#[tauri::command]
pub fn romm_pair_cancel() { cancel(); }

#[tauri::command]
pub async fn romm_pair_state() -> PairState { tauri::async_runtime::spawn_blocking(state).await.unwrap_or_default() }

#[tauri::command]
pub async fn romm_pair(address: String, code: String) -> Result<PairState, String> { pair(&address, &code).await }

#[tauri::command]
pub async fn romm_forget_password(address: String) -> Result<PairState, String> { forget_password(&address).await }

#[tauri::command]
pub async fn romm_unpair() -> PairState { tauri::async_runtime::spawn_blocking(unpair).await.unwrap_or_default() }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pairing_on_the_tv_reads_romms_answers() {
        let token = format!("rmm_{}", "ab12".repeat(16));
        assert!(matches!(read_token_answer(200, &serde_json::json!({ "access_token": token, "device_id": "d-1", "scopes": [] })),
            Said::Token(found, Some(device)) if found == token && device == "d-1"));
        assert!(matches!(read_token_answer(400, &serde_json::json!({ "error": "authorization_pending" })), Said::Pending));
        assert!(matches!(read_token_answer(400, &serde_json::json!({ "detail": "slow_down" })), Said::SlowDown));
        assert!(matches!(read_token_answer(400, &serde_json::json!({ "detail": { "error": "access_denied" } })), Said::Denied));
        assert!(matches!(read_token_answer(400, &serde_json::json!({ "error": "expired_token" })), Said::Expired));
        assert!(matches!(read_token_answer(500, &serde_json::Value::Null), Said::Other(500)));
        assert_eq!(shown_code("k7mx4rqp"), "K7MX \u{2013} 4RQP");
        assert!(same_server("http://serverv3:8080", "http://serverv3:8080/pair?code=K7MX4RQP"));
        assert!(!same_server("http://serverv3:8080", "https://evil.example/pair"));
        assert!(!same_server("http://serverv3:8080", "http://serverv3:9999/pair"));
        // Core never asks for a scope that writes or deletes games.
        assert!(!SCOPES.iter().any(|scope| scope.starts_with("roms.write") || scope.contains("delete") || *scope == "users.write"));
    }

    #[test]
    fn the_code_is_eight_digits() {
        assert_eq!(code_of("1234 5678").as_deref(), Some("12345678"));
        assert_eq!(code_of("1234-5678").as_deref(), Some("12345678"));
        assert!(code_of("1234567").is_none() && code_of("abcdefgh").is_none() && code_of("123456789").is_none());
    }

    #[test]
    fn the_token_is_found_wherever_romm_puts_it() {
        let token = format!("rmm_{}", "ab12".repeat(16));
        assert_eq!(token_in(&serde_json::json!({ "raw_token": token })), Some(token.clone()));
        assert_eq!(token_in(&serde_json::json!({ "id": 4, "name": "Core", "token": token })), Some(token.clone()));
        assert_eq!(token_in(&serde_json::json!({ "data": { "value": token } })), Some(token.clone()));
        assert_eq!(token_in(&serde_json::json!({ "token": "rmm_short" })), None);
        assert!(!looks_like_token(&format!("xyz_{}", "a".repeat(64))));
    }
}
