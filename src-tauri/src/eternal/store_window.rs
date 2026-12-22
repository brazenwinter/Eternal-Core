//! Steam's store page inside Core: the game's page in a full-screen Core window, signed in with the session
//! of Core's own Steam sign-in (the same WebView profile), instead of the Steam client's desktop store.
//! Escape (or the pad's B, routed like the sign-in windows) closes it. Steam's own page does the rest.
//! Since Core 1.3.0 Buy goes to Steam's own store in Big Picture (buy.rs); this window serves the Wishlist
//! button, and every step logs as "[core] store window" so a fallback to Steam says why.
//! Core 1.4.0: it's also Buy › Steam's fallback when Core can't watch Big Picture, and Steam's "Activate a
//! product" page (registerkey) with a key already filled in; Vonn ticks Steam's agreement and presses Continue
//! himself. A key travels only in the page's address, which is never logged (only host and path are). When the
//! window closes, "core-store-window-closed" tells the frontend Core has the screen back.

use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "core-steam-store";
/// The label of the window open now. Each window gets a label of its own: a closed window keeps its label until
/// Windows has torn it down, and a second press right after closing the first used to collide with it.
static CURRENT: Mutex<Option<String>> = Mutex::new(None);

fn log(text: &str) { crate::log::info(&format!("[core] store window: {text}")); }

fn page(appid: u32, wishlist: bool) -> Result<Url, String> {
    let anchor = if wishlist { "#add_to_wishlist_area" } else { "#game_area_purchase" };
    Url::parse(&format!("https://store.steampowered.com/app/{appid}/{anchor}")).map_err(|error| error.to_string())
}

/// Where the store window may go: Steam's own sites and https pages (payment providers at checkout).
/// steam:// links would open the Steam client, which this window exists to avoid.
fn allowed(url: &Url) -> bool {
    url.scheme() == "https" || url.scheme() == "about"
}

/// Host and path only: a query can carry a session.
fn where_(url: &Url) -> String {
    format!("{}{}", url.host_str().unwrap_or(url.scheme()), url.path())
}

pub fn open(app: &AppHandle, appid: u32, wishlist: bool) -> Result<(), String> {
    log(&format!("opening app {appid}{}", if wishlist { " at its wishlist button" } else { "" }));
    let result = page(appid, wishlist).and_then(|url| open_inner(app, url));
    if let Err(error) = &result { crate::log::warn(&format!("[core] store window: couldn't open for app {appid}: {error}")); }
    result
}

/// A Steam product key as Steam prints them (AAAAA-BBBBB-CCCCC, five groups, or the older shapes): letters,
/// digits and dashes only, so nothing else ever reaches the address.
pub fn key_shaped(key: &str) -> bool {
    let groups: Vec<&str> = key.split('-').collect();
    (10..=40).contains(&key.len()) && groups.len() >= 2 && groups.iter().all(|group| (3..=8).contains(&group.len()))
        && key.chars().all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit() || ch == '-')
}

/// Steam's "Activate a product" page in this window, with the key filled in when there is one.
pub fn register_key(app: &AppHandle, key: Option<&str>) -> Result<(), String> {
    let mut url = Url::parse("https://store.steampowered.com/account/registerkey").map_err(|error| error.to_string())?;
    if let Some(key) = key {
        if !key_shaped(key) { return Err("That doesn't look like a Steam key".into()); }
        url.query_pairs_mut().append_pair("key", key);
    }
    log(&format!("opening Activate a product{}", if key.is_some() { " with a key filled in" } else { "" }));
    let result = open_inner(app, url);
    if let Err(error) = &result { crate::log::warn(&format!("[core] store window: couldn't open Activate a product: {error}")); }
    result
}

fn open_inner(app: &AppHandle, url: Url) -> Result<(), String> {
    let current = CURRENT.lock().ok().and_then(|label| label.clone());
    if let Some(window) = current.as_deref().and_then(|label| app.get_webview_window(label)) {
        let usable = window.is_visible().unwrap_or(false);
        match usable.then(|| window.navigate(url.clone())) {
            Some(Ok(())) => {
                let _ = window.set_focus();
                log("reused the open window");
                return Ok(());
            }
            Some(Err(error)) => log(&format!("the open window didn't take the page ({error}); opening a new one")),
            None => log("the last window is closing; opening a new one"),
        }
        let _ = window.destroy();
    }
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let label = format!("{LABEL}-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    if crate::login_window::browser_args(app).is_none() { log("the main window's browser arguments weren't found; WebView2 may refuse the shared profile"); }
    if crate::eternal::window_lookup::main_window(app).is_none() { log("no main window to own the store window"); }
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url))
        .data_directory(crate::paths::get().main_webview().to_path_buf());
    let window = crate::login_window::configure(app, builder)
        .title("Steam Store · Core")
        .on_navigation(|next| {
            let ok = allowed(next);
            if !ok { log(&format!("kept a {}: link from leaving the window", next.scheme())); }
            ok
        })
        .on_page_load(|window, load| {
            if load.event() != tauri::webview::PageLoadEvent::Finished { return; }
            crate::login_window::apply_scrollbar(&window);
            let at = where_(load.url());
            // Steam's sign-in page here means the window didn't get the session of Core's Steam sign-in.
            if load.url().path().starts_with("/login") { log(&format!("showing {at}: not signed in to Steam in Core's profile")); }
            else { log(&format!("showing {at}")); }
        })
        .build()
        .map_err(|error| format!("WebView2 couldn't make the window: {error}"))?;
    crate::login_window::track(&window);
    if let Ok(mut current) = CURRENT.lock() { *current = Some(label.clone()); }
    let closed = label.clone();
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            if let Ok(mut current) = CURRENT.lock() { if current.as_deref() == Some(closed.as_str()) { *current = None; } }
            // Core 1.4.0: Core has the screen back (Buy checks for a new game, offers to activate a key).
            let _ = handle.emit("core-store-window-closed", ());
        }
    });
    let _ = window.set_focus();
    log(&format!("opened ({label})"));
    Ok(())
}

/// The frontend's reason when it falls back to Steam itself, so the log says why.
pub fn note_fallback(reason: &str) {
    let reason: String = reason.chars().filter(|ch| !ch.is_control()).take(300).collect();
    crate::log::warn(&format!("[core] store window: falling back to Steam: {reason}"));
}

#[cfg(test)]
mod tests {
    #[test]
    fn store_window_stays_on_the_web() {
        assert!(super::allowed(&tauri::Url::parse("https://checkout.steampowered.com/checkout/").unwrap()));
        assert!(!super::allowed(&tauri::Url::parse("steam://store/10").unwrap()));
        assert_eq!(super::where_(&tauri::Url::parse("https://store.steampowered.com/login/?redir=x").unwrap()), "store.steampowered.com/login/");
        assert_eq!(super::where_(&tauri::Url::parse("https://store.steampowered.com/account/registerkey?key=AAAAA-BBBBB-CCCCC").unwrap()),
            "store.steampowered.com/account/registerkey");
    }

    #[test]
    fn only_key_shaped_text_reaches_the_address() {
        assert!(super::key_shaped("AAAAA-BBBBB-CCCCC"));
        assert!(super::key_shaped("AAAAA-BBBBB-CCCCC-DDDDD-EEEEE"));
        assert!(!super::key_shaped("AAAAA BBBBB CCCCC"));
        assert!(!super::key_shaped("aaaaa-bbbbb-ccccc"));
        assert!(!super::key_shaped("AAAAA-BBBBB-CCCCC&x=1"));
        assert!(!super::key_shaped("https://example.com"));
    }
}
