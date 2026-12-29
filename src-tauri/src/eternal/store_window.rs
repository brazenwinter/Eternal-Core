//! Steam's store page inside Core: the game's page in a full-screen Core window, signed in with the session
//! of Core's own Steam sign-in (the same WebView profile), instead of the Steam client's desktop store.
//! Escape (or the pad's B, routed like the sign-in windows) closes it. Steam's own page does the rest.
//! Core 1.4.0: it's also Steam's "Activate a product" page (registerkey) with a key already filled in; Vonn ticks
//! Steam's agreement and presses Continue himself. A key travels only in the page's address, which is never logged
//! (only host and path are). When the window closes, "core-store-window-closed" tells the frontend Core has the
//! screen back.
//!
//! Core 2.5.0 (the 2.4.0 tour, "We need to perfect buying games"): Buy › Steam opens here, never Big Picture (Steam
//! stays in the background, his silent-Steam rule). The window opens on the game's, the DLC's or the bundle's page at
//! its purchase area; Vonn confirms and pays on Steam's own page, Core never pays and never fills anything in.
//! Steam's thank-you page offers `steam://install/<id>`: instead of dropping that link, Core takes it as "start the
//! download", closes the window and tells the frontend ("core-store-install"), which starts Core's own silent download.
//! Every step logs as "[core] buy: …" so the after-buy chain can be read from aster.log.
//! Core 3.2.0 (3.1.0 tour B2, board Tour31Shop's key step): the key no longer travels in the page's address (that address
//! was likely kept in the window's history on disk). Core opens Activate a product plainly and fills Steam's "Product code"
//! field by script (store_registerkey.js) once the page has loaded. The key is held in memory only until it is filled (or
//! the window closes), never logged, never kept. Core never ticks Steam's agreement and never presses Continue; a refused
//! key gets a plain reason over Steam's page that stays until he presses OK, and Core never tries again by itself.
//! Xbox Buy (2.5.0) opens xbox.com's page for the game here too, in the Xbox sign-in's own profile; Edge stays its
//! fallback until it's been tried on his PC (buy.rs).

use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "core-steam-store";
const XBOX_LABEL: &str = "core-xbox-store";
/// The label of the window open now. Each window gets a label of its own: a closed window keeps its label until
/// Windows has torn it down, and a second press right after closing the first used to collide with it.
static CURRENT: Mutex<Option<String>> = Mutex::new(None);
static CURRENT_XBOX: Mutex<Option<String>> = Mutex::new(None);
/// Core 3.2.0 (B2): the key waiting for Steam's Activate page to load, in memory only; taken (cleared) as it is filled.
static PENDING_KEY: Mutex<Option<String>> = Mutex::new(None);

/// Pure: the fill script for Steam's Activate page with the key in it. None unless the key is key-shaped (letters, digits and
/// dashes only), so nothing else can ever reach the page's script.
pub fn fill_script(key: Option<&str>) -> Option<String> {
    let key = key.unwrap_or_default();
    if !key.is_empty() && !key_shaped(key) { return None; }
    Some(include_str!("store_registerkey.js").replace("__CORE_KEY__", key))
}

/// Pure: Steam's answer as the page script left it, in the log's words (never the key).
pub fn key_answer_line(state: &serde_json::Value) -> Option<String> {
    match state["answer"].as_str()? {
        "refused" => Some(format!("steam refused the key ({}); Core's reason stays up until OK, no retry", state["reason"].as_str().unwrap_or("other"))),
        "taken" => Some("steam took the key".into()),
        _ => None,
    }
}

fn log(text: &str) { crate::log::info(&format!("[core] store window: {text}")); }
fn buy_log(text: &str) { crate::log::info(&format!("[core] buy: {text}")); }

/// What the Steam window shows.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Target {
    /// A game's or a DLC's page, at its purchase area (Buy, or Get for a free game: Steam's "Add to library" sits there).
    App(u32),
    /// A package (a bundle such as "All DLC"), at its purchase area.
    Sub(u32),
    /// A game's page at its wishlist button.
    Wishlist(u32),
}

fn page(target: Target) -> Result<Url, String> {
    let address = match target {
        Target::App(id) => format!("https://store.steampowered.com/app/{id}/#game_area_purchase"),
        Target::Sub(id) => format!("https://store.steampowered.com/sub/{id}/#game_area_purchase"),
        Target::Wishlist(id) => format!("https://store.steampowered.com/app/{id}/#add_to_wishlist_area"),
    };
    Url::parse(&address).map_err(|error| error.to_string())
}

/// Where the store window may go: Steam's own sites and https pages (payment providers at checkout).
/// steam:// links would open the Steam client, which this window exists to avoid.
fn allowed(url: &Url) -> bool {
    url.scheme() == "https" || url.scheme() == "about"
}

/// Core 2.5.0: Steam's own "Install" after paying (`steam://install/<id>`, also `steam://run/<id>` on some pages):
/// the app id Core downloads itself. Anything else Steam's pages link to stays blocked.
pub fn install_link(url: &Url) -> Option<u32> {
    if url.scheme() != "steam" { return None; }
    // steam://install/10 parses with host "install" and path "/10".
    let host = url.host_str().unwrap_or_default();
    let path = url.path().trim_matches('/');
    let id = match host {
        "install" | "run" => path.split('/').next()?,
        "" => path.strip_prefix("install/").or_else(|| path.strip_prefix("run/"))?.split('/').next()?,
        _ => return None,
    };
    id.parse::<u32>().ok().filter(|id| *id > 0)
}

/// Host and path only: a query can carry a session.
fn where_(url: &Url) -> String {
    format!("{}{}", url.host_str().unwrap_or(url.scheme()), url.path())
}

/// Core 3.3.0: before one of these windows opens: a QR sign-in's web session lasts a day and Steam's page can't renew it, so
/// he would pay or activate a key on a signed-out page (aurelia_steam.rs `keep_web_session`). A window already open has it.
pub async fn signed_in(app: &AppHandle) {
    #[cfg(windows)]
    {
        let open = CURRENT.lock().ok().and_then(|label| label.clone()).is_some_and(|label| app.get_webview_window(&label).is_some());
        if !open { crate::aurelia_steam::keep_web_session(app).await; }
    }
    #[cfg(not(windows))]
    { let _ = app; }
}

/// The game's page (Wishlist), kept for the commands that already call it.
pub fn open(app: &AppHandle, appid: u32, wishlist: bool) -> Result<(), String> {
    open_target(app, if wishlist { Target::Wishlist(appid) } else { Target::App(appid) })
}

pub fn open_target(app: &AppHandle, target: Target) -> Result<(), String> {
    match target {
        Target::App(id) => buy_log(&format!("steam window open for app {id}")),
        Target::Sub(id) => buy_log(&format!("steam window open for package {id}")),
        Target::Wishlist(id) => log(&format!("opening app {id} at its wishlist button")),
    }
    let result = page(target).and_then(|url| open_inner(app, url));
    if let Err(error) = &result { crate::log::warn(&format!("[core] store window: couldn't open ({target:?}): {error}")); }
    result
}

/// A Steam product key as Steam prints them (AAAAA-BBBBB-CCCCC, five groups, or the older shapes): letters,
/// digits and dashes only, so nothing else ever reaches the address.
pub fn key_shaped(key: &str) -> bool {
    let groups: Vec<&str> = key.split('-').collect();
    (10..=40).contains(&key.len()) && groups.len() >= 2 && groups.iter().all(|group| (3..=8).contains(&group.len()))
        && key.chars().all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit() || ch == '-')
}

/// Steam's "Activate a product" page in this window. Core 3.2.0 (B2): a key is filled into Steam's field once the page has
/// loaded, never put in the address.
pub fn register_key(app: &AppHandle, key: Option<&str>) -> Result<(), String> {
    let url = Url::parse("https://store.steampowered.com/account/registerkey").map_err(|error| error.to_string())?;
    if let Some(key) = key {
        if !key_shaped(key) { return Err("That doesn't look like a Steam key".into()); }
    }
    if let Ok(mut pending) = PENDING_KEY.lock() { *pending = key.map(str::to_owned); }
    log(&format!("opening Activate a product{}", if key.is_some() { "; Core fills Steam's field once it loads" } else { "" }));
    let result = open_inner(app, url);
    if let Err(error) = &result { crate::log::warn(&format!("[core] store window: couldn't open Activate a product: {error}")); }
    result
}

/// Core 3.2.0 (B2): Steam's Activate page has loaded: the waiting key goes into Steam's field (taken from memory as it goes),
/// then Steam's answer is watched for the log. Never the key in a log line.
fn fill_key(window: &tauri::WebviewWindow) {
    let key = PENDING_KEY.lock().ok().and_then(|mut pending| pending.take());
    let Some(script) = fill_script(key.as_deref()) else { log("the key wasn't key-shaped, so nothing was filled"); return };
    drop(key);
    match window.eval(&script) {
        Ok(()) => buy_log("Activate a product: Core filled Steam's field; the agreement and Continue are his"),
        Err(error) => { crate::log::warn(&format!("[core] buy: Activate a product: the field couldn't be filled ({error})")); return; }
    }
    let window = window.clone();
    tauri::async_runtime::spawn(async move {
        let mut said: Option<String> = None;
        // Up to ten minutes: he may take his time over the agreement.
        for _ in 0..400 {
            tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
            let Ok(url) = window.url() else { break };
            if !url.path().starts_with("/account/registerkey") { break; }
            let (send, mut recv) = tokio::sync::mpsc::channel(1);
            if window.eval_with_callback("JSON.stringify(window.__coreKeyState || null)", move |answer| { let _ = send.try_send(answer); }).is_err() { break; }
            let Ok(Some(answer)) = tokio::time::timeout(std::time::Duration::from_secs(3), recv.recv()).await else { continue };
            // The callback gets the JSON text of the expression's value: a JSON string holding the state's JSON.
            let state: serde_json::Value = serde_json::from_str::<String>(&answer).ok().and_then(|text| serde_json::from_str(&text).ok())
                .or_else(|| serde_json::from_str(&answer).ok()).unwrap_or(serde_json::Value::Null);
            if let Some(line) = key_answer_line(&state) {
                if said.as_deref() != Some(line.as_str()) { buy_log(&line); }
                if state["answer"] == "taken" { break; }
                said = Some(line);
            }
        }
    });
}

/// Closes the Steam store window, if one is open (after Steam's own Install, or once the purchase shows as owned).
pub fn close(app: &AppHandle, why: &str) {
    let current = CURRENT.lock().ok().and_then(|label| label.clone());
    if let Some(window) = current.as_deref().and_then(|label| app.get_webview_window(label)) {
        buy_log(&format!("closing the steam window ({why})"));
        let _ = window.close();
    }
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
    }
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let label = format!("{LABEL}-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    // Core 3.4.0 (code check N0250): the new label is current before the old window goes, so the old one's teardown
    // neither wipes the key waiting for the new page nor says the store closed.
    if let Ok(mut current) = CURRENT.lock() { *current = Some(label.clone()); }
    if let Some(window) = current.as_deref().and_then(|label| app.get_webview_window(label)) { let _ = window.destroy(); }
    if crate::login_window::browser_args(app).is_none() { log("the main window's browser arguments weren't found; WebView2 may refuse the shared profile"); }
    if crate::eternal::window_lookup::main_window(app).is_none() { log("no main window to own the store window"); }
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url))
        .data_directory(crate::eternal::web_profiles::profile(crate::eternal::web_profiles::STEAM));
    let taker = app.clone();
    let window = crate::login_window::configure(app, builder)
        .title("Steam Store · Core")
        // Core 3.1.0 (T5): on Steam's age check the controller moves through day, month and year; he picks the date.
        .initialization_script(include_str!("store_agecheck.js"))
        .on_navigation(move |next| {
            // Core 2.5.0: Steam's Install after paying starts Core's own silent download instead.
            if let Some(appid) = install_link(next) {
                buy_log(&format!("steam's install link for app {appid}; Core starts the download itself"));
                let _ = taker.emit("core-store-install", appid);
                let closer = taker.clone();
                // Not from inside the navigation callback: WebView2 doesn't like a window closing under it.
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                    close(&closer, "steam asked to install");
                });
                return false;
            }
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
            else if load.url().path().starts_with("/agecheck/") { log(&format!("showing {at}: Steam's age check; d-pad moves day, month and year, he picks the date")); }
            else if load.url().host_str() == Some("checkout.steampowered.com") { buy_log(&format!("steam checkout showing ({at})")); }
            else if load.url().path().starts_with("/account/registerkey") { log(&format!("showing {at}")); fill_key(&window); }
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
            let was_current = CURRENT.lock().is_ok_and(|mut current| {
                let was = current.as_deref() == Some(closed.as_str());
                if was { *current = None; }
                was
            });
            if !was_current { buy_log("an earlier steam window closed"); return; }
            if let Ok(mut pending) = PENDING_KEY.lock() { *pending = None; } // Core 3.2.0 (B2): a key never outlives its window
            buy_log("steam window closed");
            // Core has the screen back (Buy keeps checking what he owns, offers to activate a key, re-reads the wishlist).
            let _ = handle.emit("core-store-window-closed", "steam");
        }
    });
    let _ = window.set_focus();
    log(&format!("opened ({label})"));
    Ok(())
}

/// A Microsoft Store product id as xbox.com uses them (9NBLGGH4R315): letters and digits only.
pub fn xbox_product(id: &str) -> Option<&str> {
    let id = id.trim();
    ((6..=20).contains(&id.len()) && id.chars().all(|ch| ch.is_ascii_alphanumeric())).then_some(id)
}

/// Core 2.5.0: xbox.com's page for a game in Core's window, signed in with the Xbox sign-in's own profile.
pub fn open_xbox(app: &AppHandle, product: &str) -> Result<(), String> {
    let product = xbox_product(product).ok_or("Not a Microsoft Store product")?;
    let url = Url::parse(&format!("https://www.xbox.com/games/store/_/{product}")).map_err(|error| error.to_string())?;
    buy_log(&format!("xbox window open for {product}"));
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let label = format!("{XBOX_LABEL}-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    // Core 3.4.0 (code check N0250): as for Steam, the new label is current before the old window goes.
    let previous = CURRENT_XBOX.lock().ok().and_then(|mut current| current.replace(label.clone()));
    if let Some(window) = previous.and_then(|label| app.get_webview_window(&label)) { let _ = window.destroy(); }
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url))
        .data_directory(crate::eternal::web_profiles::profile(crate::eternal::web_profiles::XBOX));
    let window = crate::login_window::configure(app, builder)
        .title("Xbox Store · Core")
        .on_navigation(|next| {
            let ok = next.scheme() == "https" || next.scheme() == "about";
            if !ok { log(&format!("kept a {}: link from leaving the xbox window", next.scheme())); }
            ok
        })
        .on_page_load(|window, load| {
            if load.event() != tauri::webview::PageLoadEvent::Finished { return; }
            crate::login_window::apply_scrollbar(&window);
            log(&format!("xbox showing {}", where_(load.url())));
        })
        .build()
        .map_err(|error| format!("WebView2 couldn't make the window: {error}"))?;
    crate::login_window::track(&window);
    if let Ok(mut current) = CURRENT_XBOX.lock() { *current = Some(label.clone()); }
    let handle = app.clone();
    let closed = label.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            let was_current = CURRENT_XBOX.lock().is_ok_and(|mut current| {
                let was = current.as_deref() == Some(closed.as_str());
                if was { *current = None; }
                was
            });
            if !was_current { return; }
            buy_log("xbox window closed");
            let _ = handle.emit("core-store-window-closed", "xbox");
        }
    });
    let _ = window.set_focus();
    Ok(())
}

/// The frontend's reason when it falls back to Steam itself, so the log says why.
pub fn note_fallback(reason: &str) {
    let reason: String = reason.chars().filter(|ch| !ch.is_control()).take(300).collect();
    crate::log::warn(&format!("[core] store window: falling back to Steam: {reason}"));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn store_window_stays_on_the_web() {
        assert!(allowed(&Url::parse("https://checkout.steampowered.com/checkout/").unwrap()));
        assert!(!allowed(&Url::parse("steam://store/10").unwrap()));
        assert_eq!(where_(&Url::parse("https://store.steampowered.com/login/?redir=x").unwrap()), "store.steampowered.com/login/");
        assert_eq!(where_(&Url::parse("https://store.steampowered.com/account/registerkey?key=AAAAA-BBBBB-CCCCC").unwrap()),
            "store.steampowered.com/account/registerkey");
    }

    #[test]
    fn steams_install_link_becomes_cores_download() {
        assert_eq!(install_link(&Url::parse("steam://install/1145360").unwrap()), Some(1145360));
        assert_eq!(install_link(&Url::parse("steam://run/10").unwrap()), Some(10));
        assert_eq!(install_link(&Url::parse("steam://install/0").unwrap()), None);
        assert_eq!(install_link(&Url::parse("steam://store/10").unwrap()), None);
        assert_eq!(install_link(&Url::parse("steam://install/abc").unwrap()), None);
        assert_eq!(install_link(&Url::parse("https://store.steampowered.com/install/10").unwrap()), None);
    }

    #[test]
    fn buy_opens_the_purchase_area() {
        assert_eq!(page(Target::App(10)).unwrap().as_str(), "https://store.steampowered.com/app/10/#game_area_purchase");
        assert_eq!(page(Target::Sub(54029)).unwrap().as_str(), "https://store.steampowered.com/sub/54029/#game_area_purchase");
        assert_eq!(page(Target::Wishlist(10)).unwrap().as_str(), "https://store.steampowered.com/app/10/#add_to_wishlist_area");
    }

    #[test]
    fn only_product_ids_reach_xbox_com() {
        assert_eq!(xbox_product("9NBLGGH4R315"), Some("9NBLGGH4R315"));
        assert_eq!(xbox_product("9NBL/../x"), None);
        assert_eq!(xbox_product("abc"), None);
    }

    #[test]
    fn only_key_shaped_text_reaches_the_address() {
        assert!(key_shaped("AAAAA-BBBBB-CCCCC"));
        assert!(key_shaped("AAAAA-BBBBB-CCCCC-DDDDD-EEEEE"));
        assert!(!key_shaped("AAAAA BBBBB CCCCC"));
        assert!(!key_shaped("aaaaa-bbbbb-ccccc"));
        assert!(!key_shaped("AAAAA-BBBBB-CCCCC&x=1"));
        assert!(!key_shaped("https://example.com"));
    }

    #[test]
    fn the_key_goes_into_steams_field_never_the_address() {
        let script = fill_script(Some("AAAAA-BBBBB-CCCCC")).unwrap();
        assert!(script.contains("const key = \"AAAAA-BBBBB-CCCCC\";"));
        assert!(!script.contains("__CORE_KEY__"));
        assert!(fill_script(Some("AAAAA\";alert(1)//")).is_none());
        assert!(fill_script(None).unwrap().contains("const key = \"\";"));
        // Core never ticks Steam's agreement or presses Continue.
        assert!(!script.contains("accept_ssa") && !script.contains("register_btn") && !script.contains(".click()"));
        assert_eq!(key_answer_line(&serde_json::json!({ "answer": "refused", "reason": "already-used" })).as_deref(),
            Some("steam refused the key (already-used); Core's reason stays up until OK, no retry"));
        assert_eq!(key_answer_line(&serde_json::json!({ "step": "filled" })), None);
    }
}
