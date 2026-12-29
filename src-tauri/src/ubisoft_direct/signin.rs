//! The Ubisoft sign-in: Ubisoft's own login page in an Aster window. The player types their
//! credentials there, on Ubisoft's page; Aster never sees or keeps the password. The page script
//! watches the session answer the login page receives and hands it back through a navigation
//! Aster intercepts, the way Efxlve Launcher does (src-tauri/src/companion/ubisoft_login.rs).

use std::time::Duration;

use base64::Engine;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};

use super::Session;
use crate::store::AppState;

/// Ubisoft's sign-in page, for the application Aster's session belongs to. The overlay page used before
/// is no sign-in page any more: on 23 Dec it only answered «Ubisoft services are temporarily unavailable».
/// `AFTER_LOGIN` is no page at all (it answers 404): the login page only leaves for it once the account is
/// signed in, so Aster stops there and never shows it.
const LOGIN_PAGE: &str = "https://connect.ubisoft.com/login";
const AFTER_LOGIN: &str = "https://connect.ubisoft.com/ready";

/// The language Ubisoft's page is asked for, from Aster's own.
fn page_language(aster: &str) -> &'static str {
    match aster.split(['-', '_']).next().unwrap_or_default().to_ascii_lowercase().as_str() {
        "it" => "it-IT", "fr" => "fr-FR", "de" => "de-DE", "es" => "es-ES", "ru" => "ru-RU", "pt" => "pt-BR",
        "pl" => "pl-PL", "nl" => "nl-NL", "ja" => "ja-JP", "ko" => "ko-KR", "zh" => "zh-CN", "tr" => "tr-TR",
        "sv" => "sv-SE", "da" => "da-DK", "fi" => "fi-FI", "nb" | "no" => "nb-NO", "cs" => "cs-CZ", "hu" => "hu-HU",
        "ar" => "ar-AE", "th" => "th-TH", "uk" => "uk-UA",
        _ => "en-US",
    }
}

fn login_page(language: &str) -> Option<Url> {
    let mut page = Url::parse(LOGIN_PAGE).ok()?;
    page.query_pairs_mut().append_pair("appId", super::APP_ID).append_pair("genomeId", super::GENOME_ID)
        .append_pair("lang", page_language(language)).append_pair("nextUrl", AFTER_LOGIN);
    Some(page)
}
const HANDOFF_HOST: &str = "ubisoft-session.aster.invalid";
const LABEL: &str = "ubisoft-authorization";
const CLOSED: &str = "Sign-in was closed before it finished";
/// The page said it was done and kept no session Aster can use.
const NOT_READ: &str = "Ubisoft's servers didn't answer. Try again in a moment.";

/// Watches the login page's session request. `rememberMe` is forced on so the answer carries
/// the long-lived token; a two-step login's intermediate answer is skipped.
const WATCH_SCRIPT: &str = r#"
(function () {
  if (window.__asterUbiHooks) return;
  window.__asterUbiHooks = true;
  if (location.hostname !== "connect.cdn.ubisoft.com" && location.hostname !== "connect.ubisoft.com") return;
  var session = null;
  var timer = null;
  function b64(text) {
    var bytes = new TextEncoder().encode(text);
    var bin = "";
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function withRememberMe(body) {
    try {
      if (!body || typeof body !== "string") return body;
      var data = JSON.parse(body);
      if (data && typeof data === "object" && !data.rememberMe) {
        data.rememberMe = true;
        return JSON.stringify(data);
      }
    } catch (e) {}
    return body;
  }
  function payload(data) {
    if (typeof data === "string") {
      try { data = JSON.parse(data); } catch (e) { return null; }
    }
    if (!data || typeof data !== "object") return null;
    if (data.payload && typeof data.payload === "object") data = data.payload;
    if (data.twoFactorAuthenticationTicket) return null;
    if (!data.ticket || !data.sessionId) return null;
    return {
      ticket: data.ticket,
      sessionId: data.sessionId,
      userId: data.userId || data.profileId || "",
      nameOnPlatform: data.nameOnPlatform || data.username || "",
      rememberMeTicket: data.rememberMeTicket || ""
    };
  }
  function handoff() {
    if (!session || window.__asterUbiSent) return;
    window.__asterUbiSent = true;
    clearTimeout(timer);
    var top = window.top || window;
    try { top.location.replace("https://ubisoft-session.aster.invalid/#" + b64(JSON.stringify(session))); }
    catch (e) { location.replace("https://ubisoft-session.aster.invalid/#" + b64(JSON.stringify(session))); }
  }
  function inspect(url, method, text) {
    if (!url) return;
    if (url.indexOf("/profiles/sessions") !== -1 && method === "POST") {
      var live = payload(text);
      if (!live) return;
      // At once: the sign-in page leaves for its next address right after this answer, and nothing
      // set here would outlive that.
      session = live;
      handoff();
    } else if (url.indexOf("/configcache/api/postauth") !== -1) {
      handoff();
    }
  }
  var open = XMLHttpRequest.prototype.open;
  var send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__asterUrl = String(url || "");
    this.__asterMethod = String(method || "").toUpperCase();
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    var xhr = this;
    if (xhr.__asterMethod === "POST" && xhr.__asterUrl.indexOf("/profiles/sessions") !== -1) body = withRememberMe(body);
    xhr.addEventListener("load", function () {
      if (xhr.status !== 200) return;
      var text = "";
      try { text = xhr.responseText; } catch (e) { text = ""; }
      inspect(xhr.__asterUrl, xhr.__asterMethod, text);
    });
    return send.call(this, body);
  };
  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function (input, init) {
      var url = (typeof input === "string") ? input : (input && input.url) || "";
      var method = (init && init.method) ? String(init.method).toUpperCase()
        : (input && typeof input !== "string" && input.method) ? String(input.method).toUpperCase() : "GET";
      var args = [input, init];
      if (method === "POST" && url.indexOf("/profiles/sessions") !== -1 && init && init.body) {
        var next = {};
        for (var key in init) next[key] = init[key];
        next.body = withRememberMe(init.body);
        args = [input, next];
      }
      return origFetch.apply(this, args).then(function (response) {
        if (response && response.ok) {
          response.clone().text().then(function (text) { inspect(url, method, text); }).catch(function () {});
        }
        return response;
      });
    };
  }
  if (location.href.indexOf("two-fa-email") !== -1) {
    var tries = 0;
    var poll = setInterval(function () {
      tries += 1;
      var box = document.getElementById("rdCheckbox");
      if (box && !box.checked) box.checked = true;
      var device = document.querySelector("input[name='deviceName']");
      if (device && !device.value) device.value = "Core";
      if (tries >= 240) clearInterval(poll);
    }, 250);
  }
})();
"#;

/// What the login page keeps on its own address once the account is signed in, two-step or not: the session,
/// the long-lived token beside it and the account's name. Lutris and the Galaxy plugin read the same three.
const SAVED_SCRIPT: &str = r#"
(function () {
  if (location.hostname !== "connect.ubisoft.com") return null;
  function saved(key) {
    try { return JSON.parse(localStorage.getItem("PROD" + key)) || {}; } catch (e) { return {}; }
  }
  var login = saved("loginData");
  if (!login.ticket || !login.sessionId) return null;
  return {
    ticket: login.ticket,
    sessionId: login.sessionId,
    userId: login.userId || login.profileId || "",
    nameOnPlatform: login.nameOnPlatform || saved("lastProfile").nameOnPlatform || "",
    rememberMeTicket: saved("rememberMe").rememberMeTicket || ""
  };
})()
"#;

/// What the sign-in window reports while it is open.
enum Step {
    Session(Session),
    /// The page is leaving for `AFTER_LOGIN`: the account is signed in.
    Finished,
}

fn is_after_login(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str() == Some("connect.ubisoft.com") && url.path().trim_end_matches('/') == "/ready"
}

fn saved_from(json: &str) -> Option<Session> {
    serde_json::from_str::<Session>(json).ok().filter(Session::usable)
}

/// The session the login page saved, read from the page itself: it is still open, its next address was refused.
async fn saved_session(window: &tauri::WebviewWindow) -> Option<Session> {
    let (send, mut receive) = tokio::sync::mpsc::channel(1);
    window.eval_with_callback(SAVED_SCRIPT, move |json| { let _ = send.try_send(saved_from(&json)); }).ok()?;
    tokio::time::timeout(Duration::from_secs(5), receive.recv()).await.ok()??
}

fn session_from(url: &Url) -> Option<Session> {
    if url.scheme() != "https" || url.host_str() != Some(HANDOFF_HOST) { return None; }
    let raw = base64::engine::general_purpose::STANDARD.decode(url.fragment()?.trim()).ok()?;
    let session: Session = serde_json::from_slice(&raw).ok()?;
    session.usable().then_some(session)
}

/// Opens Ubisoft's login page and waits for the session it hands over; then keeps it sealed in
/// the profile. A sign-in is the only time Aster takes a brand-new session.
pub(crate) async fn sign_in(app: &AppHandle) -> Result<Session, String> {
    static LOGIN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _login = LOGIN.try_lock().map_err(|_| "Sign-in already in progress")?;
    super::init(app);
    let language = app.state::<AppState>().user.lock().unwrap().settings.language.clone();
    let login = login_page(&language).ok_or("Account linking unavailable")?;
    let (send, mut receive) = tokio::sync::mpsc::channel::<Step>(4);
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(login))
        .incognito(true).title("Ubisoft · Aster")
        .data_directory(crate::eternal::web_profiles::profile(crate::eternal::web_profiles::UBISOFT)) // Core 3.3.0
        .initialization_script_for_all_frames(WATCH_SCRIPT)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .on_navigation(move |url| {
            if url.host_str() == Some(HANDOFF_HOST) {
                if let Some(session) = session_from(url) { let _ = send.try_send(Step::Session(session)); }
                return false;
            }
            if is_after_login(url) {
                let _ = send.try_send(Step::Finished);
                return false;
            }
            url.scheme() == "https" && url.username().is_empty() && url.password().is_none()
        });
    let window = crate::login_window::configure(app, builder).build().map_err(|_| "Account linking unavailable")?;
    crate::login_window::track(&window);
    let result = tokio::time::timeout(Duration::from_secs(600), async {
        loop {
            match tokio::time::timeout(Duration::from_millis(250), receive.recv()).await {
                Ok(Some(Step::Session(session))) => return Ok(session),
                Ok(Some(Step::Finished)) => {
                    let saved = match saved_session(&window).await {
                        Some(session) => Some(session),
                        // The page can hand the account over a moment after it moved on.
                        None => match tokio::time::timeout(Duration::from_secs(2), receive.recv()).await {
                            Ok(Some(Step::Session(session))) => Some(session),
                            _ => None,
                        },
                    };
                    crate::log::info(&format!("ubisoft sign-in: the page finished by itself, account read from it={}", saved.is_some()));
                    return saved.ok_or(NOT_READ);
                }
                Ok(None) => return Err(CLOSED),
                Err(_) if app.get_webview_window(LABEL).is_none() => return Err(CLOSED),
                Err(_) => {}
            }
        }
    }).await.unwrap_or(Err(CLOSED));
    let _ = window.close();
    let session = result?;
    super::save(&app.state::<AppState>(), &session)?;
    crate::log::info("ubisoft account signed in");
    Ok(session)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sign_in_page_is_ubisofts_own_for_asters_application_and_language() {
        let page = login_page("it").unwrap();
        assert_eq!(page.host_str(), Some("connect.ubisoft.com"));
        assert_eq!(page.path(), "/login");
        let asked: std::collections::HashMap<_, _> = page.query_pairs().into_owned().collect();
        assert_eq!(asked["appId"], crate::ubisoft_direct::APP_ID);
        assert_eq!(asked["lang"], "it-IT");
        assert_eq!(asked["nextUrl"], "https://connect.ubisoft.com/ready");
        assert_eq!(page_language("pt-BR"), "pt-BR");
        assert_eq!(page_language("xx"), "en-US");
    }

    #[test]
    fn the_address_after_the_sign_in_is_recognised_and_never_opened() {
        for address in [AFTER_LOGIN, "https://connect.ubisoft.com/ready?connectSsoId=x", "https://connect.ubisoft.com/ready/"] {
            assert!(is_after_login(&Url::parse(address).unwrap()), "{address}");
        }
        assert!(!is_after_login(&login_page("en").unwrap()), "the login page only names it");
        assert!(!is_after_login(&Url::parse("https://example.com/ready").unwrap()));
    }

    #[test]
    fn the_session_the_page_saved_is_read_only_when_complete() {
        let session = saved_from(r#"{"ticket":"t","sessionId":"s","userId":"u","nameOnPlatform":"n","rememberMeTicket":"r"}"#).unwrap();
        assert_eq!((session.ticket.as_str(), session.remember.as_str()), ("t", "r"));
        assert!(saved_from("null").is_none());
        assert!(saved_from(r#"{"ticket":"t"}"#).is_none());
    }

    #[test]
    fn only_the_handoff_address_carries_a_session() {
        let json = r#"{"ticket":"t","sessionId":"s","userId":"u","nameOnPlatform":"n","rememberMeTicket":"r"}"#;
        let fragment = base64::engine::general_purpose::STANDARD.encode(json);
        let url = Url::parse(&format!("https://{HANDOFF_HOST}/#{fragment}")).unwrap();
        let session = session_from(&url).unwrap();
        assert_eq!((session.ticket.as_str(), session.remember.as_str()), ("t", "r"));
        let other = Url::parse(&format!("https://example.com/#{fragment}")).unwrap();
        assert!(session_from(&other).is_none());
        let empty = base64::engine::general_purpose::STANDARD.encode(r#"{"ticket":"t"}"#);
        assert!(session_from(&Url::parse(&format!("https://{HANDOFF_HOST}/#{empty}")).unwrap()).is_none());
    }
}
