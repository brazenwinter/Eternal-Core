//! Core 3.4.0 (his 3.3.0 tour, item 5: Core stopped answering for 2 to 7 s about every 22 minutes). His 3.3.0 log names the
//! wait: the main thread sat in a message loop of its own inside one of the app's tasks (GetMessageA, 52 samples). That is
//! how a cookie read through Tauri (`cookies_for_url`) works on Windows: the read is handed to the main thread, which then
//! pumps messages until WebView2 answers, and a hidden page that is still starting (Steam's sign-in check every 20-odd
//! minutes, aurelia_steam.rs and steam_web_read.rs) can take seconds. Even from a worker thread the main thread waited.
//!
//! Here the read is only started on the main thread (WebView2's own asynchronous GetCookies) and its answer comes back to
//! the caller's thread; the main thread never waits for it. Only Core's own code reads the cookie it asked for; nothing
//! is logged but the time it took.

use std::time::Duration;
#[cfg(windows)]
use std::time::Instant;

/// The value of cookie `name` for `url` in `window`'s profile, or None (none, or no answer within `wait`). Call from a
/// worker thread.
#[cfg(windows)]
pub(crate) fn cookie(window: &tauri::WebviewWindow, url: &str, name: &str, wait: Duration, why: &str) -> Option<String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2CookieList, ICoreWebView2_2};
    use webview2_com::{take_pwstr, GetCookiesCompletedHandler};
    use windows::core::{Interface, HSTRING, PWSTR};
    let started = Instant::now();
    let (send, receive) = std::sync::mpsc::channel::<Option<String>>();
    let (wanted, address) = (name.to_owned(), HSTRING::from(url));
    let failed = send.clone();
    let asked = window.with_webview(move |webview| unsafe {
        let manager = webview.controller().CoreWebView2().ok()
            .and_then(|core| core.cast::<ICoreWebView2_2>().ok())
            .and_then(|core| core.CookieManager().ok());
        let Some(manager) = manager else { let _ = failed.send(None); return; };
        let answer = send.clone();
        let handler = GetCookiesCompletedHandler::create(Box::new(move |result: windows::core::Result<()>, list: Option<ICoreWebView2CookieList>| {
            let mut found = None;
            if let (Ok(()), Some(list)) = (result, list) {
                let mut count = 0u32;
                let _ = list.Count(&mut count);
                for index in 0..count {
                    let Ok(item) = list.GetValueAtIndex(index) else { continue };
                    let mut raw = PWSTR::null();
                    if item.Name(&mut raw).is_err() || take_pwstr(raw) != wanted { continue; }
                    let mut value = PWSTR::null();
                    if item.Value(&mut value).is_ok() { found = Some(take_pwstr(value)); }
                    break;
                }
            }
            let _ = answer.send(found);
            Ok(())
        }));
        if manager.GetCookies(&address, &handler).is_err() { let _ = failed.send(None); }
    });
    if asked.is_err() { return None; }
    let answer = receive.recv_timeout(wait).ok().flatten();
    let took = started.elapsed().as_millis();
    if took > 1000 || answer.is_none() {
        crate::log::info(&format!("[core:watch] {why}: the cookie read took {took} ms off the main thread ({})", if answer.is_some() { "found" } else { "none" }));
    }
    answer
}
#[cfg(not(windows))]
pub(crate) fn cookie(_: &tauri::WebviewWindow, _: &str, _: &str, _: Duration, _: &str) -> Option<String> { None }
