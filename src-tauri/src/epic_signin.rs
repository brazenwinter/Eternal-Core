//! Epic sign-in in Aster's own window (Settings → General → Accounts): Epic's login page, then the
//! authorization code Epic shows on its redirect endpoint, read without a browser.
use std::time::Duration;

use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};
use tokio::time::timeout;

const WINDOW: &str = "epic-login";
/// Xbox, PlayStation, Nintendo, Steam and the other buttons on Epic's page sign in through the
/// provider in a pop-up that reports back to Epic's page (window.opener) and closes itself.
const PROVIDER_WINDOW: &str = "epic-login-provider";
/// Where the pop-up's own `window.close()` is sent. When a page closes a pop-up, WebView2 removes
/// the page but the window around it stays, empty and fullscreen over Epic's page; this address
/// lets Aster close the window itself.
const CLOSE_SIGNAL: &str = "aster-close.invalid";
const CLOSE_SCRIPT: &str = "window.close = () => { location.href = 'https://aster-close.invalid/'; };";
const UNAVAILABLE: &str = "Epic sign-in unavailable";

#[cfg(test)]
fn epic_origin(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str() == Some("www.epicgames.com")
        && url.username().is_empty() && url.password().is_none() && url.port().is_none() && url.fragment().is_none()
}

fn login_navigation(url: &Url) -> bool {
    // Sign-in can redirect to the identity provider the player chooses on Epic.
    url.scheme() == "https" && url.username().is_empty() && url.password().is_none() && url.port().is_none()
}

pub(crate) async fn configured_authorization(app: &AppHandle, client_id: &str) -> Result<String, String> {
    let (login, callback) = configured_login_urls(client_id).ok_or(UNAVAILABLE)?;
    complete_authorization(app, login, callback, None).await
}

/// Core 3.1.0 (A7): opens Epic's own page for a step Epic asks of him (its updated privacy policy, say), lets him
/// do it there, then asks Epic for the sign-in again in the same window. Core never clicks on Epic's pages.
pub(crate) async fn step_authorization(app: &AppHandle, client_id: &str, step: crate::eternal::epic_steps::Step) -> Result<String, String> {
    let (login, callback) = configured_login_urls(client_id).ok_or(UNAVAILABLE)?;
    complete_authorization(app, login, callback, Some(step)).await
}

fn configured_login_urls(client_id: &str) -> Option<(Url, Url)> {
    if client_id.is_empty() || client_id.len() > 128 || !client_id.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._".contains(&b)) { return None; }
    let mut callback = Url::parse("https://www.epicgames.com/id/api/redirect").ok()?;
    callback.query_pairs_mut().append_pair("clientId", client_id).append_pair("responseType", "code");
    let mut login = Url::parse("https://www.epicgames.com/id/login").ok()?;
    login.query_pairs_mut().append_pair("redirectUrl", callback.as_str());
    Some((login, callback))
}

async fn complete_authorization(app: &AppHandle, login: Url, callback: Url, step: Option<crate::eternal::epic_steps::Step>) -> Result<String, String> {
    use crate::eternal::epic_steps::{self as steps, Landing};
    // Core 3.1.0: no InPrivate. Epic's own device cookie stays in Core's separate Epic profile between tries, so
    // each try no longer looks like a brand-new device to Epic's checks (3.0.0 tour, A7).
    steps::reset_pages();
    let first = step.as_ref().map_or_else(|| login.clone(), |step| step.page.clone());
    let builder = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::External(first))
        .data_directory(crate::eternal::web_profiles::profile(crate::eternal::web_profiles::EPIC));
    let window = crate::login_window::configure(app, builder).title("Epic Games · Aster")
        .on_navigation(|url| {
            let allowed = login_navigation(url);
            if allowed { crate::eternal::epic_steps::log_page(url); }
            allowed
        })
        .on_new_window({
            let app = app.clone();
            move |url, features| provider_popup(&app, url, features)
        })
        .build().map_err(|_| UNAVAILABLE)?;
    crate::login_window::track(&window);
    crate::log::info(if step.is_some() { "[core:epic] sign-in window opened on Epic's step page" } else { "[core:epic] sign-in window opened" });
    let expected = serde_json::to_string(callback.as_str()).map_err(|_| UNAVAILABLE)?;
    let script = format!(r#"(() => {{
        if (location.href !== {expected} || document.contentType !== 'application/json') return null;
        let json = null;
        try {{ json = JSON.parse(document.querySelector('pre')?.textContent || document.body.innerText); }} catch {{ return null; }}
        if (!json || typeof json !== 'object') return null;
        const code = typeof json.authorizationCode === 'string' ? json.authorizationCode : null;
        return {{ code, json: code ? null : {{ errorCode: json.errorCode ?? null, correctiveAction: json.correctiveAction ?? null, continuationUrl: json.continuationUrl ?? null }} }};
    }})()"#);
    // The step Epic is waiting on, while its page is open: (its path, how many steps so far).
    let mut on_step: Option<String> = step.as_ref().map(|step| step.page.path().to_owned());
    let mut steps_taken = usize::from(step.is_some());
    let result = timeout(Duration::from_secs(600), async {
        loop {
            let Some(current) = app.get_webview_window(WINDOW) else {
                if on_step.is_some() {
                    crate::log::info("[core:epic] the step page was closed before it moved on");
                    return Err(steps::STEP_LEFT.to_owned());
                }
                crate::log::info("[core:epic] sign-in window closed before a code came back");
                return Err("Epic sign-in cancelled".to_owned());
            };
            let url = current.url().ok();
            if url.as_ref() == Some(&callback) {
                let (tx, mut rx) = tokio::sync::mpsc::channel(1);
                if current.eval_with_callback(&script, move |json| {
                    let _ = tx.try_send(serde_json::from_str::<serde_json::Value>(&json).unwrap_or_default());
                }).is_ok() {
                    if let Ok(Some(answer)) = timeout(Duration::from_secs(2), rx.recv()).await {
                        match steps::landing(&answer, valid_code) {
                            Landing::Code(code) => {
                                crate::log::info("[core:epic] code received: yes");
                                return Ok(code);
                            }
                            Landing::Step(next) if steps_taken < steps::MAX_STEPS => {
                                steps_taken += 1;
                                crate::log::info(&format!("[core:epic] Epic asks for a step: {} ({}); opening its page {}",
                                    next.action, steps::what_it_asks(&next.action), steps::page_line(&next.page)));
                                on_step = Some(next.page.path().to_owned());
                                let _ = current.navigate(next.page);
                                // Core 3.4.0 (code check 57): navigate only starts the move. Until the step page
                                // commits, the window still shows the callback and its old answer, which read as one
                                // more step each pass and used up the allowed steps on one slow page. Wait (up to
                                // 15 s) for it to leave the callback first.
                                let left_by = std::time::Instant::now() + Duration::from_secs(15);
                                while std::time::Instant::now() < left_by {
                                    tokio::time::sleep(Duration::from_millis(250)).await;
                                    let Some(window) = app.get_webview_window(WINDOW) else { break };
                                    if window.url().ok().as_ref() != Some(&callback) { break; }
                                }
                            }
                            Landing::Step(_) => {
                                crate::log::warn("[core:epic] Epic kept asking for steps; stopped after three");
                                return Err("Epic keeps asking for more steps. Try signing in again later.".to_owned());
                            }
                            Landing::Refused(code) => {
                                crate::log::warn(&format!("[core:epic] code received: no (Epic answered {})", code.unwrap_or_else(|| "with no error code".into())));
                                return Err("Epic stopped the sign-in. Try again in a moment.".to_owned());
                            }
                            Landing::Nothing => {}
                        }
                    }
                }
            } else if let (Some(path), Some(url)) = (on_step.as_deref(), url.as_ref()) {
                if steps::moved_on(path, url) {
                    crate::log::info(&format!("[core:epic] the step page moved on to {}; asking Epic for the sign-in again", steps::page_line(url)));
                    on_step = None;
                    let _ = current.navigate(login.clone());
                }
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }).await.unwrap_or_else(|_| {
        crate::log::info("[core:epic] sign-in window timed out after 10 minutes");
        Err("Epic sign-in expired".to_owned())
    });
    close_provider_windows(app);
    let _ = window.close();
    result
}

/// Closes every provider pop-up still open.
fn close_provider_windows(app: &AppHandle) {
    for (label, window) in app.webview_windows() {
        if label.starts_with(PROVIDER_WINDOW) { let _ = window.close(); }
    }
}

/// Closes the given windows after the current WebView2 event has returned: closing a window from
/// inside a new-window or navigation handler stalls the request on Windows.
fn close_later(app: &AppHandle, labels: Vec<String>) {
    if labels.is_empty() { return; }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        for label in labels {
            if let Some(window) = app.get_webview_window(&label) { let _ = window.close(); }
        }
    });
}

/// The provider's pop-up, created by Aster so it stays tied to Epic's page (same session, and
/// `window.opener` to report the sign-in back). Only https pages, one pop-up at a time, and none
/// of its own.
fn provider_popup(app: &AppHandle, url: Url, features: tauri::webview::NewWindowFeatures) -> tauri::webview::NewWindowResponse<tauri::Wry> {
    use tauri::webview::NewWindowResponse;
    if !login_navigation(&url) && url.as_str() != "about:blank" { return NewWindowResponse::Deny; }
    // A closed pop-up keeps its label until Windows has torn it down, so a second press right after
    // closing the first would collide: each pop-up gets a label of its own.
    let previous: Vec<String> = app.webview_windows().into_keys().filter(|label| label.starts_with(PROVIDER_WINDOW)).collect();
    close_later(app, previous);
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let label = format!("{PROVIDER_WINDOW}-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    let Ok(blank) = "about:blank".parse::<Url>() else { return NewWindowResponse::Deny };
    // WebView2 can only host the pop-up in the opener's own environment and profile: the same data
    // folder, browser arguments (login_window::configure) and private mode (Core 3.1.0: off for both). A mismatch leaves the
    // request pending and Epic's window frozen.
    crate::log::info(&format!("Epic sign-in provider window: opening {}", url.host_str().unwrap_or("about:blank")));
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(blank)).window_features(features)
        .data_directory(crate::eternal::web_profiles::profile(crate::eternal::web_profiles::EPIC));
    let window = crate::login_window::configure(app, builder).title("Epic Games · Aster")
        .initialization_script(CLOSE_SCRIPT)
        .on_navigation({
            let (app, label) = (app.clone(), label.clone());
            move |next| {
                if next.host_str() == Some(CLOSE_SIGNAL) {
                    close_later(&app, vec![label.clone()]);
                    return false;
                }
                login_navigation(next) || next.as_str() == "about:blank"
            }
        })
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build();
    match window {
        Ok(window) => {
            crate::log::info("Epic sign-in provider window: created");
            crate::login_window::track(&window);
            NewWindowResponse::Create { window }
        }
        Err(error) => {
            crate::log::warn(&format!("Epic sign-in provider window: {error}"));
            NewWindowResponse::Deny
        }
    }
}

fn valid_code(code: &str) -> bool {
    (1..=1024).contains(&code.len()) && code.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._~".contains(&b))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn configured_epic_client_returns_to_its_own_callback() {
        let (login, callback) = configured_login_urls("fixture-client").unwrap();
        assert_eq!(login.host_str(), Some("www.epicgames.com"));
        assert_eq!(login.path(), "/id/login");
        assert_eq!(login.query_pairs().find(|(name, _)| name == "redirectUrl").unwrap().1, callback.as_str());
        assert!(epic_origin(&callback));
        assert_eq!(callback.path(), "/id/api/redirect");
        assert!(callback.query_pairs().any(|(k,v)| k == "clientId" && v == "fixture-client"));
        for invalid in ["", "id&responseType=token", "bad/id"] { assert!(configured_login_urls(invalid).is_none()); }
        assert!(!valid_code("one\nsecond") && valid_code("abc-_.~9"));
    }
}
