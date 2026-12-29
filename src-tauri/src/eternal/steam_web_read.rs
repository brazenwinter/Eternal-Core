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
        // Core 3.3.0 (3.2.0 tour N9, "3 of 4 Steam passes fail": the games page and the store said signed out while the
        // sign-in cookie worked): a real page load on the same site is how Steam carries a working sign-in over to it, so
        // the games page and the store get one too before they're called signed out.
        match self { Self::ChatToken | Self::GamesToken(_) => Some("/my/"), Self::StoreToken => Some("/"), Self::OwnedIds => None }
    }
    fn signed_out(self, body: &str) -> bool {
        match self {
            Self::ChatToken => !body.contains("\"logged_in\":true"),
            // Core 3.3.0: Steam answers a signed-out visitor with empty lists here (every account holds a package), and
            // without a token there.
            Self::OwnedIds => body.contains("\"logged_in\":false") || body.contains("\"rgOwnedPackages\":[]"),
            Self::StoreToken => body.contains("\"logged_in\":false") || body.contains("\"token\":null"),
            Self::GamesToken(_) => body.contains("\"logged_in\":false"),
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
///
/// Core 3.3.0: with a QR sign-in Steam's page can't renew the web session itself, which lasts a day: signed out, it is renewed
/// from that sign-in (at most every ten minutes, aurelia_steam.rs) and the page is read once more.
#[cfg(windows)]
pub(crate) async fn read_page(app: &tauri::AppHandle, page: Page, cookie: bool) -> Result<PageRead, &'static str> {
    let read = load_page(app, page, cookie).await;
    if !matches!(&read, Ok(read) if page.signed_out(&read.body)) || !crate::aurelia_steam::renew_after_sign_out(app).await { return read; }
    crate::log::info(&format!("{} {}{}: signed out; renewed from the QR sign-in, reading it again", super::steam_remote::LOG, page.origin(), page.log_path()));
    load_page(app, page, cookie).await
}

/// Core 3.3.0 (his 3.2.0 tour N8, "Core's main thread blocks 7 s while it reads Steam's web sign-in passes"): opening a
/// hidden WebView2 window on Steam's own browser profile starts that profile's browser, and Tauri builds a window on the
/// main thread, which waits there until the browser answers (his log: 7 s each, and the Downloads check opened four in a
/// row). Now the reader window is opened once and kept, hidden, for READER_KEEP after its last read: each read only
/// navigates it, which never waits on the main thread. The open is timed in the log.
#[cfg(windows)]
mod reader {
    use std::sync::atomic::AtomicBool;
    use std::sync::{Arc, Mutex};
    use tauri::Url;

    pub(super) enum Event { Body(String), Closed }

    /// What the read under way needs from the window's handlers (one read at a time: load_page's ONE).
    pub(super) struct Turn {
        pub script: String,
        /// The answer's origin, as text (scheme, host, port).
        pub origin: String,
        pub load_target: Url,
        pub load_path: String,
        pub bridge: Url,
        /// Set while the renewal page loads: only then does a page other than the answer lead back to it.
        pub renewing: Arc<AtomicBool>,
        /// A page's content has begun to load in this read. The blocked navigation that hands an answer back ends as a "finished"
        /// load too, of the page already there: without this it ran the script again, and could answer for the page before.
        pub content: bool,
        pub send: tokio::sync::mpsc::UnboundedSender<Event>,
    }

    pub(super) static TURN: Mutex<Option<Turn>> = Mutex::new(None);
    /// Bumped by every read; a close planned after a read happens only if no read came since.
    pub(super) static GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    /// Set when a read failed and its window was closed: the next read never reuses a window that may still be closing (its
    /// Destroyed event would end that read as "closed"); it destroys it and opens a new one, as before 3.3.0.
    pub(super) static FRESH: AtomicBool = AtomicBool::new(false);
    /// One read at a time, and the close planned after one never falls into the next.
    pub(super) static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    /// The window now in use. One Core is done with is let go here before it closes, so nothing it still says (its Destroyed
    /// event above all) reaches the read after it: one slow pass made every pass after it fail as "closed".
    static WINDOW: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    pub(super) fn let_go() -> u64 { WINDOW.fetch_add(1, std::sync::atomic::Ordering::AcqRel) + 1 }
    fn in_use(window: u64) -> bool { WINDOW.load(std::sync::atomic::Ordering::Acquire) == window }

    pub(super) fn send(window: u64, event: Event) {
        if !in_use(window) { return; }
        if let Ok(turn) = TURN.lock() { if let Some(turn) = turn.as_ref() { let _ = turn.send.send(event); } }
    }

    /// What a page that has loaded calls for. The window is asked for it once TURN is let go: its events lock it again.
    pub(super) enum Next { Script(String), Back(Url) }

    /// The main thread, for every page load of the reader window.
    pub(super) fn loaded(window: u64, finished: bool, url: &Url) -> Option<Next> {
        if !in_use(window) { return None; }
        let mut guard = TURN.lock().ok()?;
        next(guard.as_mut()?, finished, url)
    }

    /// Core 3.4.0 (code check N0253): an account with its own profile address: Steam sends `/profiles/<id>/games/` on
    /// to `/id/<name>/games/`, which is the same page.
    pub(super) fn same_games_page(load_path: &str, path: &str) -> bool {
        let games = |p: &str| p.trim_end_matches('/').ends_with("/games");
        load_path.starts_with("/profiles/") && games(load_path) && path.starts_with("/id/") && games(path)
            && path.trim_end_matches('/').split('/').count() == 4
    }

    pub(super) fn next(turn: &mut Turn, finished: bool, url: &Url) -> Option<Next> {
        if !finished { turn.content = true; return None; }
        if !std::mem::take(&mut turn.content) || url.origin().ascii_serialization() != turn.origin { return None; }
        if url.path() == turn.load_path || same_games_page(&turn.load_path, url.path()) { return Some(Next::Script(turn.script.clone())); }
        // The renewal page loaded (Steam renewed the sign-in on the way): the answer again.
        if turn.renewing.swap(false, std::sync::atomic::Ordering::SeqCst) { return Some(Next::Back(turn.load_target.clone())); }
        // Core 2.4.0: Steam sent the page to its sign-in: signed out, said at once (not 30 s later).
        if url.path().starts_with("/login") { let _ = turn.send.send(Event::Body("{\"logged_in\":false}".into())); }
        None
    }
}

/// How long the hidden reader stays open after its last read (3.3.0, N8).
#[cfg_attr(not(windows), allow(dead_code))]
const READER_KEEP: std::time::Duration = std::time::Duration::from_secs(90);

#[cfg(windows)]
async fn load_page(app: &tauri::AppHandle, page: Page, cookie: bool) -> Result<PageRead, &'static str> {
    use reader::{Event, Next, Turn, FRESH, GENERATION, ONE, TURN};
    use std::sync::atomic::Ordering;
    use std::time::Duration;
    use tauri::webview::PageLoadEvent;
    use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder};
    use tokio::sync::mpsc;

    // One hidden reader at a time; it shares Steam's own browser profile with Aster's Steam readers (2.4.0).
    let _one = ONE.lock().await;
    const LABEL: &str = "core-steam-read";
    GENERATION.fetch_add(1, Ordering::AcqRel);

    let mut challenge = [0u8; 18];
    getrandom::getrandom(&mut challenge).map_err(|_| "no answer")?;
    use base64::Engine;
    let bridge = format!("https://aster.invalid/core-steam/{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(challenge));
    let bridge_url = Url::parse(&bridge).map_err(|_| "no answer")?;
    let target = Url::parse(&format!("{}{}{}", page.origin(), page.path(), page.query())).map_err(|_| "no answer")?;
    let renew = page.renew_path().and_then(|path| Url::parse(&format!("{}{}", page.origin(), path)).ok());
    let renewing = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let (send, mut recv) = mpsc::unbounded_channel();
    if let Ok(mut turn) = TURN.lock() {
        *turn = Some(Turn { script: read_script(&bridge, page), origin: target.origin().ascii_serialization(), load_target: target.clone(), load_path: page.path(),
            bridge: bridge_url, renewing: renewing.clone(), content: false, send });
    }

    let fresh = FRESH.swap(false, Ordering::AcqRel);
    let window = match app.get_webview_window(LABEL) {
        // Kept from a read a moment ago: only navigated (no new browser, nothing waits on the main thread).
        Some(window) if !fresh && window.navigate(target.clone()).is_ok() => window,
        other => {
            let this = reader::let_go();
            if let Some(window) = other { let _ = window.destroy(); tokio::time::sleep(Duration::from_millis(200)).await; }
            let opening = std::time::Instant::now();
            let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(target.clone())).data_directory(profile());
            if let Some(args) = app.config().app.windows.first().and_then(|w| w.additional_browser_args.as_ref()) {
                builder = builder.additional_browser_args(args);
            }
            // Hidden: never visible, never focused, never in the taskbar (his rule: nothing comes forward unasked). The
            // handlers serve whichever read is under way (reader::TURN), so the window can be kept between reads.
            let window = builder.title("Core").inner_size(800.0, 600.0)
                .visible(false).focused(false).focusable(false).skip_taskbar(true)
                .on_page_load(move |view, loaded| {
                    match reader::loaded(this, loaded.event() == PageLoadEvent::Finished, loaded.url()) {
                        Some(Next::Script(script)) => { let _ = view.eval(script); }
                        Some(Next::Back(target)) => { let _ = view.navigate(target); }
                        None => {}
                    }
                })
                .on_navigation(move |url| {
                    if url.host_str() != Some("aster.invalid") { return true; }
                    let Ok(guard) = TURN.lock() else { return false };
                    if let Some(turn) = guard.as_ref() {
                        if url.origin() == turn.bridge.origin() && url.path() == turn.bridge.path() {
                            let text = url.fragment().filter(|part| part.len() <= 1_900_000)
                                .and_then(|part| percent_encoding::percent_decode_str(part).decode_utf8().ok()).map(|text| text.into_owned());
                            let _ = turn.send.send(Event::Body(text.unwrap_or_default()));
                        }
                    }
                    false
                }).build().map_err(|_| "no window")?;
            window.on_window_event(move |event| { if matches!(event, tauri::WindowEvent::Destroyed) { reader::send(this, Event::Closed); } });
            crate::log::info(&format!("{} web sign-in: the hidden reader took {} ms to open (kept {} s for the next read)",
                super::steam_remote::LOG, opening.elapsed().as_millis(), READER_KEEP.as_secs()));
            window
        }
    };

    let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
    let mut renewed = false;
    let result = loop {
        match tokio::time::timeout_at(deadline, recv.recv()).await {
            Ok(Some(Event::Body(body))) => {
                if page.signed_out(&body) && !renewed {
                    if let Some(renew) = renew.clone() {
                        renewed = true;
                        crate::log::info(&format!("{} web sign-in: renewing ({}{})", super::steam_remote::LOG, page.origin(), page.renew_path().unwrap_or("")));
                        renewing.store(true, Ordering::SeqCst);
                        if window.navigate(renew).is_ok() { continue; }
                        renewing.store(false, Ordering::SeqCst);
                    }
                }
                break if body.is_empty() { Err("unreadable") } else { Ok(body) };
            }
            Ok(None | Some(Event::Closed)) => break Err("closed"),
            Err(_) => break Err("too long"),
        }
    };
    if let Ok(mut turn) = TURN.lock() { *turn = None; }
    // The cookie store is read off the main thread (WebView2 deadlocks a read made from an event handler).
    let mut jar = None;
    if cookie && result.is_ok() {
        if let Ok(site) = Url::parse(&format!("{}/", page.origin())) {
            // Core 3.4.0 (his 3.3.0 tour 5): WebView2's own asynchronous read, so the main thread never waits on it
            // (cookies_for_url pumped the main thread's messages until the page answered; web_cookies.rs).
            let reader = window.clone();
            jar = tauri::async_runtime::spawn_blocking(move || super::web_cookies::cookie(&reader, site.as_str(), "steamLoginSecure",
                std::time::Duration::from_secs(8), "Steam's web page read")).await.ok().flatten();
        }
    }
    // A reader that failed starts afresh next time; one that answered stays a while for the next read, then closes.
    if result.is_err() { FRESH.store(true, Ordering::Release); reader::let_go(); let _ = window.close(); } else {
        let generation = GENERATION.load(Ordering::Acquire);
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(READER_KEEP).await;
            let _one = ONE.lock().await;
            if GENERATION.load(Ordering::Acquire) != generation { return; }
            if let Some(window) = app.get_webview_window(LABEL) {
                // Closing takes the main thread a moment: a read that comes meanwhile opens its own.
                FRESH.store(true, Ordering::Release);
                reader::let_go();
                let _ = window.close();
            }
        });
    }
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

    #[cfg(windows)]
    #[test]
    fn a_custom_profile_address_is_the_same_games_page() {
        assert!(reader::same_games_page("/profiles/76561198000000001/games/", "/id/vonn/games/"));
        assert!(reader::same_games_page("/profiles/76561198000000001/games/", "/id/vonn/games"));
        assert!(!reader::same_games_page("/profiles/76561198000000001/games/", "/id/vonn/"));
        assert!(!reader::same_games_page("/profiles/76561198000000001/games/", "/id/vonn/games/extra"));
        assert!(!reader::same_games_page("/chat/clientjstoken", "/id/vonn/games/"));
    }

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
        assert!(Page::StoreToken.signed_out("{\"success\":1,\"token\":null}"));
        assert!(Page::OwnedIds.signed_out("{\"rgOwnedApps\":[],\"rgOwnedPackages\":[],\"rgWishlist\":[]}"));
        assert!(!Page::OwnedIds.signed_out("{\"rgOwnedApps\":[],\"rgOwnedPackages\":[0],\"rgWishlist\":[]}"));
    }

    #[cfg(windows)]
    #[test]
    fn a_blocked_answers_own_end_never_runs_the_script_again() {
        use super::reader::{next, Event, Next, Turn};
        let url = |text: &str| tauri::Url::parse(text).unwrap();
        let (send, mut heard) = tokio::sync::mpsc::unbounded_channel();
        let renewing = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let target = url("https://steamcommunity.com/chat/clientjstoken");
        let mut turn = Turn { script: "read".into(), origin: target.origin().ascii_serialization(), load_target: target.clone(), load_path: target.path().into(),
            bridge: url("https://aster.invalid/core-steam/x"), renewing: renewing.clone(), content: false, send };
        assert!(next(&mut turn, true, &target).is_none(), "the page of the read before, ending as this one begins");
        assert!(next(&mut turn, false, &target).is_none());
        assert!(matches!(next(&mut turn, true, &target), Some(Next::Script(script)) if script == "read"));
        // Signed out: the renewal page is asked for, and the blocked answer's end comes first.
        renewing.store(true, std::sync::atomic::Ordering::SeqCst);
        assert!(next(&mut turn, true, &target).is_none(), "no second signed-out answer");
        next(&mut turn, false, &url("https://steamcommunity.com/my/"));
        assert!(matches!(next(&mut turn, true, &url("https://steamcommunity.com/profiles/1/")), Some(Next::Back(back)) if back == target));
        next(&mut turn, false, &url("https://steamcommunity.com/login/home/"));
        assert!(next(&mut turn, true, &url("https://steamcommunity.com/login/home/")).is_none());
        assert!(matches!(heard.try_recv(), Ok(Event::Body(body)) if body.contains("false")));
    }

    #[test]
    fn the_hidden_reader_is_kept_a_while_between_reads() {
        // Core 3.3.0 (N8): opening it waits on the main thread (7 s on his PC), so it's opened once and kept, but not forever.
        assert!(READER_KEEP >= std::time::Duration::from_secs(30));
        assert!(READER_KEEP <= std::time::Duration::from_secs(300));
    }
}
