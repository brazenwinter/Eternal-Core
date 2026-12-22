#![cfg_attr(not(windows), allow(dead_code))]
//! Core 2.3.0: one page of Steam's own web sites read with Core's Steam web sign-in (the browser profile Settings ›
//! Accounts › Steam signs in, as accounts/steam_account_web.rs reads it), in a hidden window that never takes focus.
//! Only two fixed pages, each a small JSON answer:
//! - steamcommunity.com/chat/clientjstoken: the Web API token for Steam's Remote Downloads (steam_remote.rs). When it
//!   says signed out, steamcommunity.com/my/ is loaded once first: a real page load is how Steam renews a sign-in.
//! - store.steampowered.com/dynamicstore/userdata/: the ids of the apps and packages the account owns (steam_dlc.rs).
//!
//! Nothing read here is logged. The page's text comes back through a navigation Core blocks (as Aster's reader does),
//! trimmed in the page to the fields Core needs.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Page { ChatToken, OwnedIds }

impl Page {
    fn origin(self) -> &'static str {
        match self { Self::ChatToken => "https://steamcommunity.com", Self::OwnedIds => "https://store.steampowered.com" }
    }
    fn path(self) -> &'static str {
        match self { Self::ChatToken => "/chat/clientjstoken", Self::OwnedIds => "/dynamicstore/userdata/" }
    }
    /// The page that renews an expired sign-in, loaded once when the first answer says signed out.
    fn renew_path(self) -> Option<&'static str> {
        match self { Self::ChatToken => Some("/my/"), Self::OwnedIds => None }
    }
    /// The fields kept (the rest of the answer never leaves the page).
    fn keep(self) -> &'static [&'static str] {
        match self { Self::ChatToken => &["logged_in", "steamid", "token"], Self::OwnedIds => &["rgOwnedApps", "rgOwnedPackages"] }
    }
    fn signed_out(self, body: &str) -> bool {
        match self {
            Self::ChatToken => !body.contains("\"logged_in\":true"),
            Self::OwnedIds => false,
        }
    }
}

/// The script run on the page: its text as JSON, only the kept fields.
fn read_script(bridge: &str, keep: &[&str]) -> String {
    format!("(() => {{
        let text = document.body ? document.body.innerText : '';
        try {{ const all = JSON.parse(text); const kept = {{}}; for (const key of {keep}) if (key in all) kept[key] = all[key]; text = JSON.stringify(kept); }} catch {{ text = ''; }}
        location.replace({bridge} + '#' + encodeURIComponent(text.slice(0, 600000)));
    }})()", keep = serde_json::to_string(keep).unwrap_or_else(|_| "[]".into()), bridge = serde_json::to_string(bridge).unwrap_or_default())
}

#[cfg(windows)]
pub(crate) async fn read(app: &tauri::AppHandle, page: Page) -> Result<String, &'static str> {
    use std::time::Duration;
    use tauri::webview::PageLoadEvent;
    use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder};
    use tokio::sync::{mpsc, Mutex};

    // One hidden reader at a time; it shares the player's browser profile with Aster's own readers.
    static ONE: Mutex<()> = Mutex::const_new(());
    let _one = ONE.lock().await;
    const LABEL: &str = "core-steam-read";
    if let Some(window) = app.get_webview_window(LABEL) { let _ = window.destroy(); tokio::time::sleep(Duration::from_millis(200)).await; }

    let mut challenge = [0u8; 18];
    getrandom::getrandom(&mut challenge).map_err(|_| "no answer")?;
    use base64::Engine;
    let bridge = format!("https://aster.invalid/core-steam/{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(challenge));
    let bridge_url = Url::parse(&bridge).map_err(|_| "no answer")?;
    let target = Url::parse(&format!("{}{}", page.origin(), page.path())).map_err(|_| "no answer")?;
    let renew = page.renew_path().and_then(|path| Url::parse(&format!("{}{}", page.origin(), path)).ok());
    let origin = target.origin();
    let script = read_script(&bridge, page.keep());

    enum Event { Body(String), Closed }
    let (send, mut recv) = mpsc::unbounded_channel();
    let body_send = send.clone();
    let (load_target, load_path) = (target.clone(), page.path());
    // Set while the renewal page loads: only then does a page other than the answer lead back to it.
    let renewing = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let renewing_page = renewing.clone();
    let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(target.clone()))
        .data_directory(crate::paths::get().main_webview().to_path_buf());
    if let Some(args) = app.config().app.windows.first().and_then(|w| w.additional_browser_args.as_ref()) {
        builder = builder.additional_browser_args(args);
    }
    // Hidden: never visible, never focused, never in the taskbar (his rule: nothing comes forward unasked).
    let window = builder.title("Core").inner_size(800.0, 600.0)
        .visible(false).focused(false).focusable(false).skip_taskbar(true)
        .on_page_load(move |view, loaded| {
            if loaded.event() != PageLoadEvent::Finished || loaded.url().origin() != origin { return; }
            if loaded.url().path() == load_path { let _ = view.eval(script.clone()); }
            // The renewal page loaded (Steam renewed the sign-in on the way): the answer again.
            else if renewing_page.swap(false, std::sync::atomic::Ordering::SeqCst) { let _ = view.navigate(load_target.clone()); }
        })
        .on_navigation(move |url| {
            if url.host_str() != Some("aster.invalid") { return true; }
            if url.origin() == bridge_url.origin() && url.path() == bridge_url.path() {
                let text = url.fragment().filter(|part| part.len() <= 1_900_000)
                    .and_then(|part| percent_encoding::percent_decode_str(part).decode_utf8().ok()).map(|text| text.into_owned());
                let _ = body_send.send(Event::Body(text.unwrap_or_default()));
            }
            false
        }).build().map_err(|_| "no window")?;
    window.on_window_event(move |event| { if matches!(event, tauri::WindowEvent::Destroyed) { let _ = send.send(Event::Closed); } });

    let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
    let mut renewed = false;
    let result = loop {
        match tokio::time::timeout_at(deadline, recv.recv()).await {
            Ok(Some(Event::Body(body))) => {
                if page.signed_out(&body) && !renewed {
                    if let Some(renew) = renew.clone() {
                        renewed = true;
                        crate::log::info(&format!("[core:steam-dl] web sign-in: renewing ({}{})", page.origin(), page.renew_path().unwrap_or("")));
                        renewing.store(true, std::sync::atomic::Ordering::SeqCst);
                        if window.navigate(renew).is_ok() { continue; }
                        renewing.store(false, std::sync::atomic::Ordering::SeqCst);
                    }
                }
                break if body.is_empty() { Err("unreadable") } else { Ok(body) };
            }
            Ok(None | Some(Event::Closed)) => break Err("closed"),
            Err(_) => break Err("too long"),
        }
    };
    let _ = window.close();
    if let Err(why) = result { crate::log::info(&format!("[core:steam-dl] {}{}: {why}", page.origin(), page.path())); }
    result
}

#[cfg(not(windows))]
pub(crate) async fn read(_app: &tauri::AppHandle, _page: Page) -> Result<String, &'static str> { Err("unsupported") }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_two_fixed_pages_and_keeps_only_what_core_needs() {
        assert_eq!(format!("{}{}", Page::ChatToken.origin(), Page::ChatToken.path()), "https://steamcommunity.com/chat/clientjstoken");
        assert_eq!(format!("{}{}", Page::OwnedIds.origin(), Page::OwnedIds.path()), "https://store.steampowered.com/dynamicstore/userdata/");
        let script = read_script("https://aster.invalid/core-steam/x", Page::OwnedIds.keep());
        assert!(script.contains("[\"rgOwnedApps\",\"rgOwnedPackages\"]"));
        assert!(Page::ChatToken.signed_out("{\"logged_in\":false}"));
        assert!(!Page::ChatToken.signed_out("{\"logged_in\":true,\"token\":\"x\"}"));
    }
}
