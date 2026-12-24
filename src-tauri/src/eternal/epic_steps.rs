//! Core 3.1.0 (A7): Epic's sign-in, step by step.
//!
//! On the 3.0.0 tour his password was accepted, then Epic wanted one more step from him (its updated privacy
//! policy) and Core showed nothing useful. Epic names such a step a "corrective action" and gives the address of
//! its own page for it. Core now opens that page in its Epic window so he does the step there himself, then asks
//! Epic for the sign-in again and carries on. Core never accepts a policy or terms for him and never clicks on
//! Epic's pages: it only opens the page Epic named and watches where the window goes.
//!
//! Every step is logged as `[core:epic]`: the window, each page as host and path only (never a query, where
//! Epic's codes live), whether a code came back (never the code), the token exchange's HTTP status, the step's
//! name, and the library read's count. Never a token, a code, a continuation address or an account id.

use std::sync::Mutex;

use serde_json::Value;
use tauri::Url;

/// The error the sign-in returns while Epic waits for a step of his. Plain words: the Accounts row shows it.
pub const STEP_NEEDED: &str = "Epic needs one more step from you on its own page";
/// He closed Epic's step page before it moved on.
pub const STEP_LEFT: &str = "Epic's step wasn't finished. Sign in again when you're ready and Core carries on.";
/// The most steps Core walks him through in one sign-in before it stops asking.
pub const MAX_STEPS: usize = 3;

/// A step Epic asks for: its name (for the log and the words) and the page that does it.
#[derive(Clone, Debug, PartialEq)]
pub struct Step {
    pub action: String,
    pub page: Url,
}

static PENDING: Mutex<Option<Step>> = Mutex::new(None);
static LAST_PAGE: Mutex<String> = Mutex::new(String::new());
static LAST_LIBRARY: Mutex<Option<(usize, usize, Option<usize>)>> = Mutex::new(None);

/// Keeps the step the token exchange found, for the sign-in to open. In memory only.
pub fn remember(step: Step) {
    if let Ok(mut pending) = PENDING.lock() { *pending = Some(step); }
}

/// The step waiting to be opened, once.
pub fn take() -> Option<Step> {
    PENDING.lock().ok().and_then(|mut pending| pending.take())
}

/// Epic's name for the step, kept only when it looks like one (capitals, digits and underscores).
pub fn action_name(raw: &str) -> String {
    let raw = raw.trim();
    if !raw.is_empty() && raw.len() <= 64 && raw.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_') {
        raw.to_owned()
    } else {
        "UNKNOWN".to_owned()
    }
}

/// What the step asks of him, in plain words (the log and the Accounts row).
pub fn what_it_asks(action: &str) -> &'static str {
    match action {
        "PRIVACY_POLICY_ACCEPTANCE" => "read and accept Epic's updated privacy policy",
        "EULA_ACCEPTANCE" | "TOS_ACCEPTANCE" | "TERMS_OF_SERVICE_ACCEPTANCE" => "read and accept Epic's updated terms",
        "DATE_OF_BIRTH" | "DOB_REQUIRED" => "confirm your date of birth",
        "DISPLAY_NAME_CHANGE" | "DISPLAY_NAME_REQUIRED" => "choose a display name",
        "EMAIL_VERIFICATION" | "VERIFY_EMAIL" => "confirm your email address",
        "MFA_REQUIRED" | "TWO_FACTOR_REQUIRED" => "finish Epic's two-step check",
        _ => "finish a step Epic asks for",
    }
}

/// Epic's own page for a step: https on epicgames.com, no user name, password or port.
pub fn step_page(raw: &str) -> Option<Url> {
    let url = Url::parse(raw.trim()).ok()?;
    let host = url.host_str()?;
    let epic = host == "epicgames.com" || host.ends_with(".epicgames.com");
    (url.scheme() == "https" && epic && url.username().is_empty() && url.password().is_none() && url.port().is_none())
        .then_some(url)
}

/// The step in an answer from Epic (the token exchange's error, or the JSON page the sign-in ends on), when it
/// names one and gives a page Core may open.
pub fn step_from(value: &Value) -> Option<Step> {
    let text = |key: &str| value.get(key).and_then(Value::as_str);
    let corrective = text("errorCode").is_some_and(|code| code.contains("corrective_action")) || text("correctiveAction").is_some();
    if !corrective { return None; }
    let page = text("continuationUrl").or_else(|| text("continuation_url")).and_then(step_page)?;
    Some(Step { action: action_name(text("correctiveAction").unwrap_or_default()), page })
}

/// Epic's error code, cut to the characters an error code has (for the log only).
pub fn error_code(value: &Value) -> Option<String> {
    let code = value.get("errorCode").and_then(Value::as_str)?.trim();
    let clean: String = code.chars().take(96).filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')).collect();
    (!clean.is_empty()).then_some(clean)
}

/// An address as the log may show it: host and path, never the query or the fragment.
pub fn page_line(url: &Url) -> String {
    match url.host_str() {
        Some(host) => format!("{host}{}", url.path()),
        None => url.scheme().to_owned(),
    }
}

/// Logs a page the Epic window opened, once per page in a row.
pub fn log_page(url: &Url) {
    let line = page_line(url);
    if let Ok(mut last) = LAST_PAGE.lock() {
        if *last == line { return; }
        last.clone_from(&line);
    }
    crate::log::info(&format!("[core:epic] page {line}"));
}

/// Forgets the last page logged, so a new window logs its first page again.
pub fn reset_pages() {
    if let Ok(mut last) = LAST_PAGE.lock() { last.clear(); }
}

/// Whether the window has left Epic's step page for good: an Epic page outside its sign-in pages (`/id/...`),
/// other than the step page itself. Epic's sign-in pages (the step, a password check, a code check) stay his.
pub fn moved_on(step_path: &str, url: &Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    let epic = host == "epicgames.com" || host.ends_with(".epicgames.com");
    url.scheme() == "https" && epic && url.path() != step_path && !url.path().starts_with("/id/")
}

/// What the JSON page at the end of the sign-in holds, read by the window's script.
#[derive(Debug, PartialEq)]
pub enum Landing {
    Code(String),
    Step(Step),
    Refused(Option<String>),
    Nothing,
}

/// Reads the window script's answer (`{ code, json }`, the JSON page parsed or null).
pub fn landing(answer: &Value, valid: impl Fn(&str) -> bool) -> Landing {
    if let Some(code) = answer.get("code").and_then(Value::as_str).filter(|code| valid(code)) {
        return Landing::Code(code.to_owned());
    }
    let Some(json) = answer.get("json").filter(|json| json.is_object()) else { return Landing::Nothing };
    if let Some(step) = step_from(json) { return Landing::Step(step); }
    if json.get("errorCode").is_some() { return Landing::Refused(error_code(json)); }
    Landing::Nothing
}

/// The token exchange, with its HTTP status logged and a step Epic asks for kept for the sign-in.
pub async fn exchange(http: &reqwest::Client, endpoint: &str, id: &str, private: &str, code: &str) -> Result<Value, String> {
    let sent = http.post(endpoint).basic_auth(id, Some(private))
        .form(&[("grant_type", "authorization_code"), ("code", code), ("token_type", "eg1")]).send().await;
    let mut response = match sent {
        Ok(response) => response,
        Err(_) => {
            crate::log::warn("[core:epic] token exchange: Epic didn't answer");
            return Err("Epic didn't answer the sign-in. Try again in a moment.".into());
        }
    };
    let status = response.status();
    crate::log::info(&format!("[core:epic] token exchange: HTTP {}", status.as_u16()));
    let body = crate::external_stores::response_bytes(&mut response, 1 << 20).await
        .map_err(|_| "Epic's answer to the sign-in didn't arrive whole. Try again.".to_owned())?;
    let value: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    if status.is_success() { return Ok(value); }
    if let Some(step) = step_from(&value) {
        crate::log::info(&format!("[core:epic] Epic asks for a step: {} ({}); its page is {}",
            step.action, what_it_asks(&step.action), page_line(&step.page)));
        remember(step);
        return Err(STEP_NEEDED.into());
    }
    crate::log::warn(&format!("[core:epic] Epic turned down the sign-in (HTTP {}, {})",
        status.as_u16(), error_code(&value).unwrap_or_else(|| "no error code".into())));
    Err(format!("Epic turned down the sign-in (HTTP {}). Try again.", status.as_u16()))
}

/// The library read after a sign-in: its count logged, a failure in plain words.
pub fn library_read<T>(result: Result<Vec<T>, String>) -> Result<Vec<T>, String> {
    match result {
        Ok(games) => {
            crate::log::info(&format!("[core:epic] library read: {} games on the account", games.len()));
            Ok(games)
        }
        Err(_) => {
            crate::log::warn("[core:epic] library read failed");
            Err("Signed in, but Epic's library didn't answer. Try Sync now in a moment.".into())
        }
    }
}

/// What the library scan found for Epic, logged when it changes: games the Epic launcher installed, games Core
/// installed itself, and the games on the signed-in account (None when not signed in).
pub fn log_library(launcher: usize, core: usize, owned: Option<usize>) {
    if let Ok(mut last) = LAST_LIBRARY.lock() {
        if *last == Some((launcher, core, owned)) { return; }
        *last = Some((launcher, core, owned));
    }
    let account = match owned {
        Some(count) => format!("{count} on the account"),
        None => "not signed in, so no owned games listed".into(),
    };
    crate::log::info(&format!("[core:epic] library: {launcher} installed by the Epic launcher, {core} installed by Core, {account}"));
}

// ---- Core 3.2.0 (3.1.0 tour L2: an "FTP" tile with no art in Library › Other stores) ----
// Epic's account lists more than games: engines, add-ons, tools and other items with a catalogue entry. Such an item came
// through as a tile with a name and no picture. Core keeps an item only when Epic files it as a game (or files it under no
// category at all, so nothing is lost when Epic leaves the field out), and looks through more of Epic's picture kinds before
// it gives a game no art. Each item left out, and each game still without art, is logged once a run by its title.

static EPIC_LOGGED: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// The categories Epic files a catalogue item under (`categories[].path`), lower case.
fn epic_categories(data: &Value) -> Vec<String> {
    data.get("categories").and_then(Value::as_array).map(|list| list.iter()
        .filter_map(|entry| entry.get("path").and_then(Value::as_str)).map(str::to_ascii_lowercase).collect()).unwrap_or_default()
}

/// Whether a catalogue item from the account is a game: Ok, or Err with the categories that say it isn't (for the log).
/// No categories at all counts as a game. Epic's own games carry "games" (and often "games/edition/base").
pub fn epic_item_is_game(data: &Value) -> Result<(), String> {
    let paths = epic_categories(data);
    if paths.is_empty() || paths.iter().any(|path| path == "games" || path.starts_with("games/")) { return Ok(()); }
    Err(paths.join(", "))
}

/// The best picture Epic has for a game's tile: the tall box first (as before), then its other box and store pictures.
pub fn epic_cover(data: &Value) -> Option<&str> {
    const KINDS: [&str; 7] = ["DieselGameBoxTall", "OfferImageTall", "DieselGameBox", "DieselStoreFrontTall", "OfferImageWide",
        "DieselStoreFrontWide", "Thumbnail"];
    let images = data.get("keyImages").and_then(Value::as_array)?;
    KINDS.iter().find_map(|kind| images.iter().find(|image| image.get("type").and_then(Value::as_str) == Some(*kind))
        .and_then(|image| image.get("url")).and_then(Value::as_str).filter(|url| !url.trim().is_empty()))
}

fn log_once(key: String, line: impl FnOnce() -> String) {
    let Ok(mut seen) = EPIC_LOGGED.lock() else { return };
    if seen.iter().any(|known| *known == key) || seen.len() > 400 { return; }
    seen.push(key);
    crate::log::info(&line());
}

/// The log line for an account item that isn't a game, once per title a run.
pub fn log_left_out(title: &str, categories: &str) {
    log_once(format!("out:{title}"), || format!("[core:epic] library: left out \"{title}\" (not a game on Epic: {categories})"));
}

/// The log line for a game Epic gives no picture at all, once per title a run.
pub fn log_no_art(title: &str) {
    log_once(format!("art:{title}"), || format!("[core:epic] library: no picture from Epic for \"{title}\""));
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_games_stay_and_the_picture_falls_back() {
        let game = json!({"title": "Control", "categories": [{"path": "games"}, {"path": "games/edition/base"}, {"path": "applications"}],
            "keyImages": [{"type": "DieselGameBox", "url": "https://cdn.example/wide.jpg"}]});
        assert!(epic_item_is_game(&game).is_ok());
        assert_eq!(epic_cover(&game), Some("https://cdn.example/wide.jpg"));
        let tool = json!({"title": "FTP", "categories": [{"path": "engines"}, {"path": "applications"}], "keyImages": []});
        assert_eq!(epic_item_is_game(&tool), Err("engines, applications".to_string()));
        assert_eq!(epic_cover(&tool), None);
        let bare = json!({"title": "Old Thing"});
        assert!(epic_item_is_game(&bare).is_ok(), "no categories: kept, nothing lost");
        let tall = json!({"keyImages": [{"type": "Thumbnail", "url": "https://cdn.example/t.jpg"}, {"type": "OfferImageTall", "url": "https://cdn.example/tall.jpg"}]});
        assert_eq!(epic_cover(&tall), Some("https://cdn.example/tall.jpg"), "the tall box still wins");
    }

    #[test]
    fn a_step_needs_its_name_and_an_epic_page() {
        let answer = json!({
            "errorCode": "errors.com.epicgames.oauth.corrective_action_required",
            "correctiveAction": "PRIVACY_POLICY_ACCEPTANCE",
            "continuationUrl": "https://www.epicgames.com/id/login/correction?continuation=fixture"
        });
        let step = step_from(&answer).unwrap();
        assert_eq!(step.action, "PRIVACY_POLICY_ACCEPTANCE");
        assert_eq!(page_line(&step.page), "www.epicgames.com/id/login/correction");
        assert_eq!(what_it_asks(&step.action), "read and accept Epic's updated privacy policy");
        let elsewhere = json!({ "correctiveAction": "PRIVACY_POLICY_ACCEPTANCE", "continuationUrl": "https://example.com/x" });
        assert!(step_from(&elsewhere).is_none());
        let plain = json!({ "errorCode": "errors.com.epicgames.account.invalid_account_credentials" });
        assert!(step_from(&plain).is_none());
        assert_eq!(action_name("drop table; --"), "UNKNOWN");
    }

    #[test]
    fn only_epics_own_https_pages_open() {
        assert!(step_page("https://www.epicgames.com/id/x").is_some());
        assert!(step_page("https://epicgames.com/id/x").is_some());
        assert!(step_page("http://www.epicgames.com/id/x").is_none());
        assert!(step_page("https://www.epicgames.com.example.com/id/x").is_none());
        assert!(step_page("https://user@www.epicgames.com/id/x").is_none());
        assert!(step_page("https://www.epicgames.com:444/id/x").is_none());
    }

    #[test]
    fn the_log_never_shows_a_query() {
        let url = Url::parse("https://www.epicgames.com/id/api/redirect?clientId=a&code=secret#frag").unwrap();
        assert_eq!(page_line(&url), "www.epicgames.com/id/api/redirect");
        let value = json!({ "errorCode": "errors.com.epicgames<script>&code=x" });
        assert_eq!(error_code(&value).unwrap(), "errors.com.epicgamesscriptcodex");
    }

    #[test]
    fn the_step_page_moves_on_only_off_epics_sign_in_pages() {
        let step = "/id/login/correction";
        let at = |s: &str| Url::parse(s).unwrap();
        assert!(!moved_on(step, &at("https://www.epicgames.com/id/login/correction?x=1")));
        assert!(!moved_on(step, &at("https://www.epicgames.com/id/login/mfa")));
        assert!(!moved_on(step, &at("https://accounts.google.com/x")));
        assert!(moved_on(step, &at("https://www.epicgames.com/account/personal")));
        assert!(moved_on(step, &at("https://store.epicgames.com/en-US/")));
    }

    #[test]
    fn the_landing_page_reads_a_code_a_step_or_a_refusal() {
        let valid = |code: &str| !code.is_empty() && code.bytes().all(|b| b.is_ascii_alphanumeric());
        assert_eq!(landing(&json!({ "code": "abc123", "json": null }), valid), Landing::Code("abc123".into()));
        assert_eq!(landing(&json!({ "code": "bad code", "json": null }), valid), Landing::Nothing);
        let step = json!({ "code": null, "json": { "errorCode": "errors.com.epicgames.oauth.corrective_action_required",
            "correctiveAction": "DATE_OF_BIRTH", "continuationUrl": "https://www.epicgames.com/id/x" } });
        assert!(matches!(landing(&step, valid), Landing::Step(Step { ref action, .. }) if action == "DATE_OF_BIRTH"));
        let refused = json!({ "code": null, "json": { "errorCode": "errors.com.epicgames.common.forbidden" } });
        assert_eq!(landing(&refused, valid), Landing::Refused(Some("errors.com.epicgames.common.forbidden".into())));
    }
}
