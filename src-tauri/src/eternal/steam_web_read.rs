#![cfg_attr(not(windows), allow(dead_code))]
//! Core 2.3.0: one page of Steam's own web sites read with Core's Steam web sign-in (the browser profile Settings ›
//! Accounts › Steam signs in, as accounts/steam_account_web.rs reads it), in a hidden window that never takes focus.
//! Only fixed pages, each trimmed in the page to the few fields Core needs:
//! - steamcommunity.com/chat/clientjstoken: a Web API token for Steam's Remote Downloads (steam_remote.rs). When it
//!   says signed out, steamcommunity.com/my/ is loaded once first: a real page load is how Steam renews a sign-in.
//! - store.steampowered.com/dynamicstore/userdata/: the ids of the apps and packages the account owns (steam_dlc.rs),
//!   and since 2.5.0 the wishlist's app ids (Buy's after-buy check, store_owned.rs).
//!
//! Core 2.4.0 (2.3.0 tour: "downloads don't work, stuck on starting"; his log: the chat page's pass had no date Core
//! could read, and Core threw it away). Scarlett's passes, in Scarlett's order (Scarlett/Services/Library/
//! SteamCommunity.cs, MIT, Copyright (c) 2026 Hussein Eltarras): the sign-in cookie's own token (read from the browser's
//! cookie store, never from a page), the games page's `webapi_token`, the store's `pointssummary/ajaxgetasyncconfig`,
//! and the chat page last. Each is read here only; steam_remote.rs decides which to send.
//!
//! Nothing read here is logged. The page's text comes back through a navigation Core blocks (as Aster's reader does),
//! trimmed in the page to the fields Core needs. A pass and the cookie live only in memory.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Page {
    ChatToken,
    OwnedIds,
    /// Core 2.4.0: the account's games page, which carries a Web API token in its page data (Scarlett's second pass).
    GamesToken(u64),
    /// Core 2.4.0: the store's async config, `data.webapi_token` (Scarlett's third pass).
    StoreToken,
}

impl Page {
    fn origin(self) -> &'static str {
        match self {
            Self::ChatToken | Self::GamesToken(_) => "https://steamcommunity.com",
            Self::OwnedIds | Self::StoreToken => "https://store.steampowered.com",
        }
    }
    fn path(self) -> String {
        match self {
            Self::ChatToken => "/chat/clientjstoken".into(),
            Self::OwnedIds => "/dynamicstore/userdata/".into(),
            Self::GamesToken(account) => format!("/profiles/{account}/games/"),
            Self::StoreToken => "/pointssummary/ajaxgetasyncconfig".into(),
        }
    }
    /// Core 2.5.0: the path for the log: never the account number.
    fn log_path(self) -> String {
        match self { Self::GamesToken(_) => "/profiles/(your account)/games/".into(), other => other.path() }
    }
    /// The query the page is opened with (never logged).
    fn query(self) -> &'static str {
        match self { Self::GamesToken(_) => "?tab=all&l=english", _ => "" }
    }
    /// The page that renews an expired sign-in, loaded once when the first answer says signed out.
    fn renew_path(self) -> Option<&'static str> {
        match self { Self::ChatToken => Some("/my/"), _ => None }
    }
    fn signed_out(self, body: &str) -> bool {
        match self {
            Self::ChatToken => !body.contains("\"logged_in\":true"),
            _ => body.contains("\"logged_in\":false"),
        }
    }
}

/// The script run on the page: the fields Core needs as JSON, nothing else.
fn read_script(bridge: &str, page: Page) -> String {
    let bridge = serde_json::to_string(bridge).unwrap_or_default();
    let body = match page {
        Page::ChatToken | Page::OwnedIds => {
            let keep: &[&str] = if page == Page::ChatToken { &["logged_in", "steamid", "token"] } else { &["rgOwnedApps", "rgOwnedPackages", "rgWishlist"] };
            format!("let text = document.body ? document.body.innerText : '';
                try {{ const all = JSON.parse(text); const kept = {{}}; for (const key of {keep}) if (key in all) kept[key] = all[key]; text = JSON.stringify(kept); }} catch {{ text = ''; }}",
                keep = serde_json::to_string(keep).unwrap_or_else(|_| "[]".into()))
        }
        // Scarlett's pattern for the page data's token (plain or HTML-escaped quotes), and the signed-in account.
        Page::GamesToken(_) => "let text = '';
                try {
                    const html = document.documentElement ? document.documentElement.innerHTML : '';
                    const token = /(?:loyalty_)?webapi_token(?:&quot;|\")\\s*:\\s*(?:&quot;|\")([A-Za-z0-9._\\-]+)/.exec(html);
                    const id = /g_steamID\\s*=\\s*\"(\\d{17})\"/.exec(html);
                    text = JSON.stringify({ logged_in: !!id, steamid: id ? id[1] : null, token: token ? token[1] : null });
                } catch { text = ''; }".into(),
        Page::StoreToken => "let text = document.body ? document.body.innerText : '';
                try { const all = JSON.parse(text); const token = all && all.data && all.data.webapi_token;
                    text = JSON.stringify({ success: all ? all.success : null, token: typeof token === 'string' ? token : null }); }
                catch { text = JSON.stringify({ logged_in: false }); }".into(),
    };
    format!("(() => {{ {body}
        location.replace({bridge} + '#' + encodeURIComponent(text.slice(0, 600000)));
    }})()")
}

/// The browser profile Core's Steam sign-in lives in. One place, so the sign-in's own storage (2.4.0, Settings ›
/// Accounts › Steam) is read here too: keep this in step with the profile steam_account_web.rs signs in with.
#[cfg(windows)]
/// Core 2.4.0: Steam's own WebView2 storage (eternal/web_profiles.rs), where its sign-in now lives.
fn profile() -> std::path::PathBuf { crate::eternal::web_profiles::profile(crate::eternal::web_profiles::STEAM) }

/// A page read: its trimmed text, and (when asked) the sign-in cookie's value. No Debug: it can hold a pass.
pub(crate) struct PageRead { pub body: String, pub cookie: Option<String> }

/// The page's trimmed text.
pub(crate) async fn read(app: &tauri::AppHandle, page: Page) -> Result<String, &'static str> {
    read_page(app, page, false).await.map(|read| read.body)
}

/// The page's trimmed text, and with `cookie` the steamLoginSecure cookie's value for the page's site, read from the
/// browser's own cookie store once the page has loaded (WebView2's cookie manager; never through the page).
#[cfg(windows)]
pub(crate) async fn read_page(app: &tauri::AppHandle, page: Page, cookie: bool) -> Result<PageRead, &'static str> {
    use std::time::Duration;
    use tauri::webview::PageLoadEvent;
    use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder};
    use tokio::sync::{mpsc, Mutex};

    // One hidden reader at a time; it shares Steam's own browser profile with Aster's Steam readers (2.4.0).
    static ONE: Mutex<()> = Mutex::const_new(());
    let _one = ONE.lock().await;
    const LABEL: &str = "core-steam-read";
    if let Some(window) = app.get_webview_window(LABEL) { let _ = window.destroy(); tokio::time::sleep(Duration::from_millis(200)).await; }

    let mut challenge = [0u8; 18];
    getrandom::getrandom(&mut challenge).map_err(|_| "no answer")?;
    use base64::Engine;
    let bridge = format!("https://aster.invalid/core-steam/{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(challenge));
    let bridge_url = Url::parse(&bridge).map_err(|_| "no answer")?;
    let target = Url::parse(&format!("{}{}{}", page.origin(), page.path(), page.query())).map_err(|_| "no answer")?;
    let renew = page.renew_path().and_then(|path| Url::parse(&format!("{}{}", page.origin(), path)).ok());
    let origin = target.origin();
    let script = read_script(&bridge, page);

    enum Event { Body(String), Closed }
    let (send, mut recv) = mpsc::unbounded_channel();
    let body_send = send.clone();
    let login_send = send.clone();
    let (load_target, load_path) = (target.clone(), page.path());
    // Set while the renewal page loads: only then does a page other than the answer lead back to it.
    let renewing = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let renewing_page = renewing.clone();
    let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(target.clone())).data_directory(profile());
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
            // Core 2.4.0: Steam sent the page to its sign-in: signed out, said at once (not 30 s later).
            else if loaded.url().path().starts_with("/login") { let _ = login_send.send(Event::Body("{\"logged_in\":false}".into())); }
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
                        crate::log::info(&format!("{} web sign-in: renewing ({}{})", super::steam_remote::LOG, page.origin(), page.renew_path().unwrap_or("")));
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
    // The cookie store is read off the main thread (WebView2 deadlocks a read made from an event handler).
    let mut jar = None;
    if cookie && result.is_ok() {
        if let Ok(site) = Url::parse(&format!("{}/", page.origin())) {
            let reader = window.clone();
            jar = tauri::async_runtime::spawn_blocking(move || reader.cookies_for_url(site).ok()).await.ok().flatten()
                .and_then(|cookies| cookies.into_iter().find(|c| c.name() == "steamLoginSecure").map(|c| c.value().to_owned()));
        }
    }
    let _ = window.close();
    // The page's address without its query (the games page's carries nothing secret, but no query is ever logged).
    // Core 2.5.0: the games page's address carries his account number: logged as "your account".
    if let Err(why) = result { crate::log::info(&format!("{} {}{}: {why}", super::steam_remote::LOG, page.origin(), page.log_path())); }
    result.map(|body| PageRead { body, cookie: jar })
}

#[cfg(not(windows))]
pub(crate) async fn read_page(_app: &tauri::AppHandle, _page: Page, _cookie: bool) -> Result<PageRead, &'static str> { Err("unsupported") }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_fixed_pages_and_keeps_only_what_core_needs() {
        assert_eq!(format!("{}{}", Page::ChatToken.origin(), Page::ChatToken.path()), "https://steamcommunity.com/chat/clientjstoken");
        assert_eq!(format!("{}{}", Page::OwnedIds.origin(), Page::OwnedIds.path()), "https://store.steampowered.com/dynamicstore/userdata/");
        assert_eq!(format!("{}{}", Page::StoreToken.origin(), Page::StoreToken.path()), "https://store.steampowered.com/pointssummary/ajaxgetasyncconfig");
        assert_eq!(Page::GamesToken(76561198000000001).path(), "/profiles/76561198000000001/games/");
        let script = read_script("https://aster.invalid/core-steam/x", Page::OwnedIds);
        assert!(script.contains("[\"rgOwnedApps\",\"rgOwnedPackages\",\"rgWishlist\"]"));
        // The games page sends back only the token and the signed-in account, never the page.
        let games = read_script("https://aster.invalid/core-steam/x", Page::GamesToken(1));
        assert!(games.contains("webapi_token") && games.contains("g_steamID") && !games.contains("innerText"));
        assert!(read_script("https://aster.invalid/core-steam/x", Page::StoreToken).contains("all.data.webapi_token"));
        assert!(Page::ChatToken.signed_out("{\"logged_in\":false}"));
        assert!(!Page::ChatToken.signed_out("{\"logged_in\":true,\"token\":\"x\"}"));
        assert!(Page::StoreToken.signed_out("{\"logged_in\":false}"));
        assert!(!Page::StoreToken.signed_out("{\"success\":1,\"token\":\"x\"}"));
    }
}
