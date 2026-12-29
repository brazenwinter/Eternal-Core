//! Core 3.4.0 (boards M34Browser, Tour31Shop): shops and key sites open inside Core instead of in Edge in front of it.
//!
//! The shop's own page, left as it is, in a full-screen Core window with a profile of its own (web_profiles::SHOPS), so a
//! shop's sign-in never mixes with Steam's, Xbox's or Core's own page storage. The controller works as on Core's other web
//! windows (login_window::track: pointer on the left stick, hold Y for Core's keyboard, B closes). He signs in and pays on
//! the shop's own page; Core never fills in a card or a password and never presses Buy. When the shop sends him to a sign-in
//! that refuses any window that isn't a browser (Google, Apple), that page opens in Edge instead and Core's window closes;
//! Core comes back by itself when Edge closes (site_window::follow). When Core's window can't be made, Buy uses Edge as
//! before. Only the host and path are ever logged, never a query.
//!
//! Core 3.4.0, second round (boards Tour31Shop, M34Browser, M34Motion3): Core's top line above the page (the game, its
//! price at this shop and the steps Sign in, Pay, Your key) in a small window of Core's own (public/shop-bar.html), the
//! shop's window sitting right under it; the D-pad ring that jumps link to link with the pointer following, so A presses
//! it; X opens the page in Edge; and a sign-in that refuses Core's window (Google, Apple) asks "Open it in Edge / Stay
//! here" instead of Edge opening by itself (shop_window.js). The page itself is never restyled, filtered or filled in.
//!
//! Core 3.5.0 (3.4.0 tour, items 17 and 18):
//! - Ads: uBlock Origin Lite (GPL-3.0, from its own releases, unpacked by the Windows build into resources\ShopAddons\uBOLite)
//!   is loaded into this window's own profile as a browser add-on. Cookie prompts: DuckDuckGo's autoconsent (MPL-2.0,
//!   src-tauri/vendor/autoconsent, unmodified) runs in every frame and answers with the most private choice; a prompt with no
//!   way to refuse is hidden; Core never accepts. X's sheet in the window turns both off for one site if a shop misbehaves
//!   (%LOCALAPPDATA%\Core\shop-sites.json, settings_guard's rules); the page then opens again with the new choice.
//! - Controller: B goes back a page and closes only when there is no page to go back to (back(), from login_window's
//!   dismiss); L1 / R1 move a page; the ring reaches boxes laid over the page and starts on its main button
//!   (shop_window.js). Core still never fills in, presses or buys anything on a shop's page.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "core-shop";
static CURRENT: Mutex<Option<String>> = Mutex::new(None);
/// The sign-in page a shop asked for that refuses Core's window, until he answers the prompt.
static PENDING: Mutex<Option<String>> = Mutex::new(None);
/// The step shown on Core's top line (0: none yet).
static STEP: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);
/// The top line's height at 1080p (the drawing's 56 px), scaled to the screen.
const BAR_1080: f64 = 56.0;

fn log(text: &str) { crate::log::info(&format!("[core:shop] {text}")); }

/// Core 3.5.0 (item 18): whether the shop's page has a page to go back to (WebView2's HistoryChanged), whether X's sheet is
/// open, the shop window's handle, and the app, so B (login_window's dismiss) can go back before it closes.
static CAN_BACK: AtomicBool = AtomicBool::new(false);
static SHEET: AtomicBool = AtomicBool::new(false);
static SHOP_HWND: AtomicUsize = AtomicUsize::new(0);
static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();
/// The window's title and top line, kept to open the page again after a change of the site's choice.
static LAST: Mutex<Option<(String, String)>> = Mutex::new(None);
/// While the window is made again for a changed choice: its closing isn't the shop closing.
static REOPENING: AtomicBool = AtomicBool::new(false);
/// What Core last set the ad blocker to in the shops' profile (None: not known yet).
static BLOCKER: Mutex<Option<bool>> = Mutex::new(None);

const SITE_JS: &str = include_str!("shop_site.js");
const COOKIES_JS: &str = include_str!("shop_cookies.js");
const AUTOCONSENT_JS: &str = include_str!("../../vendor/autoconsent/autoconsent.standalone.js");

/// Pure (Core 3.5.0, item 17): a page's site for the per-site choice, the same rule as coreSite in shop_site.js: the last two
/// labels of the host, three where the second-last is a country's co/com/net/org/gov/ac/edu.
pub fn site_of(host: &str) -> String {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty() || host.contains(':') || host.bytes().all(|b| b.is_ascii_digit() || b == b'.') { return host; }
    let parts: Vec<&str> = host.split('.').collect();
    if parts.len() <= 2 { return host; }
    let (tld, second) = (parts[parts.len() - 1], parts[parts.len() - 2]);
    let keep = if tld.len() == 2 && matches!(second, "co" | "com" | "net" | "org" | "gov" | "ac" | "edu") { 3 } else { 2 };
    parts[parts.len() - keep..].join(".")
}

/// Core 3.5.0 (item 17): the sites where he allowed ads and cookie prompts. A site switched back keeps its line (false), so
/// the file is never written empty over a full one (settings_guard's rule).
#[derive(serde::Serialize, serde::Deserialize, Default, Debug, PartialEq)]
#[serde(default)]
struct Sites { allowed: std::collections::BTreeMap<String, bool> }

fn sites_path() -> Option<std::path::PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| std::path::PathBuf::from(root).join("Core").join("shop-sites.json"))
}
fn load_sites() -> Sites {
    sites_path().and_then(|path| std::fs::read_to_string(path).ok()).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}
/// settings_guard's rules: loaded first by the caller, a temp file and a rename, the last copy kept, never an emptied one over a
/// full one.
fn save_sites(sites: &Sites) {
    let Some(path) = sites_path() else { return };
    if sites.allowed.is_empty() && path.exists() { return; }
    let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path));
    let Ok(text) = serde_json::to_string_pretty(sites) else { return };
    if path.exists() { let _ = std::fs::copy(&path, path.with_extension("json.bak")); }
    let temporary = path.with_extension("json.tmp");
    if std::fs::write(&temporary, text).is_ok() { let _ = std::fs::rename(&temporary, &path); }
}
/// Pure: the allowed sites, for the page's scripts.
fn allowed_of(sites: &Sites) -> Vec<String> { sites.allowed.iter().filter(|(_, on)| **on).map(|(site, _)| site.clone()).collect() }

/// Pure (Core 3.5.0, item 17): autoconsent inside Core's wrapper, which skips the sites he allowed.
pub fn cookie_script(allowed: &[String]) -> String {
    COOKIES_JS.replace("/*SITE*/", SITE_JS)
        .replace("/*ALLOWED*/", &serde_json::to_string(allowed).unwrap_or_else(|_| "[]".into()))
        .replace("/*BUNDLE*/", AUTOCONSENT_JS)
}

/// Pure: Core's controller script for the page, with the site rule beside it (inside one closure, so nothing is left on the
/// page's own globals but __coreShop).
pub fn page_script(token: &str, accent: &str, allowed: &[String]) -> String {
    format!("(() => {{\n{SITE_JS}\n({})({}, {}, {});\n}})()", include_str!("shop_window.js"), serde_json::json!(token),
        serde_json::json!(accent), serde_json::json!({ "allowed": allowed }))
}

/// Core 3.5.0 (item 18): B in the shop window (login_window's dismiss, for the controller's B and for Esc). Closes Core's
/// prompt or X's sheet first, then goes back a page; false when there's nothing to go back to, and the window closes.
pub fn back(hwnd: usize) -> bool {
    if hwnd == 0 || SHOP_HWND.load(Ordering::Relaxed) != hwnd { return false; }
    let Some(app) = APP.get() else { return false };
    let Some(window) = CURRENT.lock().ok().and_then(|label| label.clone()).and_then(|label| app.get_webview_window(&label)) else { return false };
    let pending = PENDING.lock().map(|mut pending| pending.take().is_some()).unwrap_or(false);
    if pending || SHEET.swap(false, Ordering::Relaxed) {
        let _ = window.eval("window.__coreShop && window.__coreShop.dismiss()");
        log("B closed Core's prompt or options");
        return true;
    }
    if CAN_BACK.load(Ordering::Relaxed) {
        let _ = window.eval("history.back()");
        log("B went back a page");
        return true;
    }
    false
}

fn where_(url: &Url) -> String { format!("{}{}", url.host_str().unwrap_or(url.scheme()), url.path()) }

/// Pure: sign-in pages that refuse an embedded window, so they go to Edge.
pub fn refuses_embedded(url: &Url) -> bool {
    matches!(url.host_str(), Some("accounts.google.com" | "appleid.apple.com" | "idmsa.apple.com"))
}

/// Pure: which of the top line's steps a shop's page is (1 Sign in, 2 Pay, 3 Your key), from its address alone; None
/// when the address says nothing (the step stays as it was).
pub fn step_for(url: &Url) -> Option<u8> {
    let text = format!("{}{}", url.host_str().unwrap_or_default(), url.path()).to_ascii_lowercase();
    let has = |words: &[&str]| words.iter().any(|word| text.contains(word));
    if has(&["thank", "success", "complete", "confirmation", "order-received", "/orders", "my-orders", "/library", "/keys", "/downloads"]) { Some(3) }
    else if has(&["checkout", "payment", "/pay", "/cart", "basket", "/order"]) { Some(2) }
    else if has(&["login", "signin", "sign-in", "sign_in", "/auth", "/account/sign", "register"]) { Some(1) }
    else { None }
}

/// Pure: a message from Core's script in the shop page, checked against this window's token.
/// Core 3.5.0: Sheet (X's sheet opened or closed), Site (allow or block ads and cookie prompts on this site), Cookies (what
/// autoconsent did, for one log line: refused or failed, and the prompt maker's short name).
#[derive(Debug, PartialEq)]
pub enum PageAsk { Point(i32, i32), Edge, OpenEdge, Stay, Sheet(bool), Site(bool), Cookies(&'static str, String) }
pub fn page_ask(text: &str, token: &str) -> Option<PageAsk> {
    let rest = text.strip_prefix("core-shop:")?.strip_prefix(token)?.strip_prefix(':')?;
    match rest {
        "edge" => Some(PageAsk::Edge),
        "open-edge" => Some(PageAsk::OpenEdge),
        "stay" => Some(PageAsk::Stay),
        "sheet:1" => Some(PageAsk::Sheet(true)),
        "sheet:0" => Some(PageAsk::Sheet(false)),
        "site:allow" => Some(PageAsk::Site(true)),
        "site:block" => Some(PageAsk::Site(false)),
        _ if rest.starts_with("cookies:") => {
            let (result, cmp) = rest["cookies:".len()..].split_once(':')?;
            let result = match result { "refused" => "refused", "failed" => "failed", _ => return None };
            let cmp: String = cmp.chars().filter(|ch| ch.is_ascii_alphanumeric() || matches!(ch, ' ' | '_' | '.' | '-')).take(40).collect();
            (!cmp.is_empty()).then_some(PageAsk::Cookies(result, cmp))
        }
        _ => {
            let (x, y) = rest.strip_prefix("point:")?.split_once(',')?;
            let (x, y) = (x.parse::<i32>().ok()?, y.parse::<i32>().ok()?);
            (0..=16384).contains(&x).then_some(())?;
            (0..=16384).contains(&y).then_some(())?;
            Some(PageAsk::Point(x, y))
        }
    }
}

/// A token for one window's messages: no script of the page can read it (it lives in Core's injected closure).
fn new_token() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    hasher.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or_default());
    format!("{:016x}", hasher.finish())
}

fn accent(app: &AppHandle) -> String {
    app.try_state::<crate::store::AppState>().and_then(|state| {
        let user = state.user.lock().ok()?;
        let value = user.settings.aster.as_ref()?.get("accent")?.as_str()?;
        (value.len() == 7 && value.starts_with('#') && value[1..].bytes().all(|b| b.is_ascii_hexdigit())).then(|| value.to_owned())
    }).unwrap_or_else(|| "#E0314A".into())
}

/// Opens a page in Edge, closes Core's shop window, and brings Core back when Edge closes (as round one did for sign-ins).
fn to_edge(app: &AppHandle, label: &str, page: String, why: &str) {
    if let Ok(url) = Url::parse(&page) { log(&format!("{why}: opening {} in Edge", where_(&url))); }
    let app = app.clone();
    let label = label.to_string();
    // Not inside a WebView2 callback: it doesn't like a window closing under it.
    tauri::async_runtime::spawn(async move {
        #[cfg(windows)]
        {
            let follow = app.clone();
            let opened = tauri::async_runtime::spawn_blocking(move || {
                let before = super::site_window::before();
                let id = "core-shop:edge".to_string();
                crate::launcher::open_site_window(&follow, &page, id.clone()).map(|()| super::site_window::follow(follow, before, id))
            }).await;
            if !matches!(opened, Ok(Ok(()))) { log("Edge didn't open"); return; }
        }
        #[cfg(not(windows))]
        let _ = page;
        if let Some(window) = app.get_webview_window(&label) { let _ = window.close(); }
    });
}

fn update_bar(app: &AppHandle, label: &str, info: serde_json::Value) {
    if let Some(bar) = app.get_webview_window(&format!("{label}-bar")) {
        let _ = bar.eval(format!("window.coreBar && window.coreBar({info})"));
    }
}

/// Core's top line: a small window of Core's own across the top of the shop's screen; the shop's window right under it.
/// Without it (it couldn't be made), the shop stays full screen as before.
fn add_bar(app: &AppHandle, shop: &tauri::WebviewWindow, label: &str, info: serde_json::Value) {
    let Ok(Some(monitor)) = shop.current_monitor() else { return; };
    let (origin, size) = (*monitor.position(), *monitor.size());
    let bar_h = ((size.height as f64) * BAR_1080 / 1080.0).round().max(24.0) as u32;
    let made = WebviewWindowBuilder::new(app, format!("{label}-bar"), WebviewUrl::App("shop-bar.html".into()))
        .decorations(false).resizable(false).skip_taskbar(true).focused(false).focusable(false).visible(false)
        .title("Core").owner(shop).and_then(|builder| builder.build());
    let bar = match made { Ok(bar) => bar, Err(error) => { log(&format!("the top line couldn't be made ({error}); the shop stays full screen")); return; } };
    let _ = shop.set_fullscreen(false);
    let _ = shop.set_position(tauri::PhysicalPosition::new(origin.x, origin.y + bar_h as i32));
    let _ = shop.set_size(tauri::PhysicalSize::new(size.width, size.height.saturating_sub(bar_h)));
    let _ = bar.set_position(tauri::PhysicalPosition::new(origin.x, origin.y));
    let _ = bar.set_size(tauri::PhysicalSize::new(size.width, bar_h));
    let ready = bar.clone();
    let _ = ready.show();
    let _ = shop.set_focus();
    // The page may still be loading: fill it in now and again once it has had a moment.
    let _ = ready.eval(format!("window.coreBar && window.coreBar({info})"));
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(600)).await;
        let _ = ready.eval(format!("window.coreBar && window.coreBar({info})"));
    });
    log(&format!("top line up ({bar_h} px)"));
}

/// Pure: what Core's window may show. Web pages only; other schemes (an app link, a file) stay out.
pub fn allowed(url: &Url) -> bool { url.scheme() == "https" || url.scheme() == "about" || url.scheme() == "blob" }

/// Opens the shop's page in Core's own window. `name` is the window's title (the game); `offer` the top line's second
/// line ("$29.99 at Northwind Keys").
pub fn open(app: &AppHandle, url: &str, name: &str, offer: &str) -> Result<(), String> {
    let url = Url::parse(url).map_err(|error| error.to_string())?;
    if url.scheme() != "https" { return Err("Not a web page".into()); }
    let _ = APP.set(app.clone());
    if let Ok(mut last) = LAST.lock() { *last = Some((name.to_owned(), offer.to_owned())); }
    if let Some(window) = CURRENT.lock().ok().and_then(|label| label.clone()).and_then(|label| app.get_webview_window(&label)) {
        if window.is_visible().unwrap_or(false) && window.navigate(url.clone()).is_ok() {
            let _ = window.set_focus();
            update_bar(app, window.label(), serde_json::json!({ "game": name, "offer": offer, "step": step_for(&url).unwrap_or(0) }));
            log(&format!("reused the open window for {}", where_(&url)));
            return Ok(());
        }
        let _ = window.destroy();
    }
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let label = format!("{LABEL}-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url.clone()))
        .data_directory(crate::eternal::web_profiles::profile(crate::eternal::web_profiles::SHOPS));
    let edge = app.clone();
    let closer_label = label.clone();
    let title: String = name.chars().filter(|ch| !ch.is_control()).take(80).collect();
    let offer: String = offer.chars().filter(|ch| !ch.is_control()).take(80).collect();
    let token = new_token();
    // Core 3.5.0 (item 17): the sites he allowed ads and cookie prompts on, read once for this window (a change opens it again).
    let allowed_sites = allowed_of(&load_sites());
    let script = page_script(&token, &accent(app), &allowed_sites);
    STEP.store(step_for(&url).unwrap_or(0), std::sync::atomic::Ordering::Relaxed);
    CAN_BACK.store(false, Ordering::Relaxed);
    SHEET.store(false, Ordering::Relaxed);
    let window = crate::login_window::configure(app, builder)
        .title(format!("{title} · Core"))
        // Core 3.5.0 (item 17): add-ons in this window's own profile (only the shops' profile has them), and autoconsent in
        // every frame, where cookie prompts often live.
        .browser_extensions_enabled(true)
        .initialization_script_for_all_frames(cookie_script(&allowed_sites))
        .initialization_script(script)
        .on_navigation(move |next| {
            if refuses_embedded(next) {
                // Core 3.4.0 (M34Browser): asked, not done by itself. The page stays; the prompt chooses.
                log(&format!("{} won't sign in inside Core; asking whether to open it in Edge", next.host_str().unwrap_or_default()));
                if let Ok(mut pending) = PENDING.lock() { *pending = Some(next.to_string()); }
                let app = edge.clone();
                let label = closer_label.clone();
                tauri::async_runtime::spawn(async move {
                    if let Some(window) = app.get_webview_window(&label) { let _ = window.eval("window.__coreShop && window.__coreShop.prompt()"); }
                });
                return false;
            }
            let ok = allowed(next);
            if !ok { log(&format!("kept a {}: link from leaving the window", next.scheme())); }
            else if let Some(step) = step_for(next) {
                if STEP.swap(step, std::sync::atomic::Ordering::Relaxed) != step {
                    update_bar(&edge, &closer_label, serde_json::json!({ "step": step }));
                }
            }
            ok
        })
        .on_page_load(|window, load| {
            if load.event() != tauri::webview::PageLoadEvent::Finished { return; }
            crate::login_window::apply_scrollbar(&window);
            log(&format!("showing {}", where_(load.url())));
            // Core 3.5.0 (item 17): on another site, the ad blocker follows that site's choice (the page loads once more when
            // it changes).
            let wanted = !allowed_of(&load_sites()).contains(&site_of(load.url().host_str().unwrap_or_default()));
            if BLOCKER.lock().ok().and_then(|known| *known).is_some_and(|known| known != wanted) { follow_blocker(&window, wanted); }
        })
        .build()
        .map_err(|error| format!("WebView2 couldn't make the window: {error}"))?;
    crate::login_window::track(&window);
    if let Ok(mut current) = CURRENT.lock() { *current = Some(label.clone()); }
    #[cfg(windows)]
    { SHOP_HWND.store(window.hwnd().map(|hwnd| hwnd.0 as usize).unwrap_or_default(), Ordering::Relaxed); }
    listen_page(app, &window, &label, token);
    start_blocker(app, &window, !allowed_sites.contains(&site_of(url.host_str().unwrap_or_default())));
    add_bar(app, &window, &label, serde_json::json!({ "game": title, "offer": offer, "step": STEP.load(std::sync::atomic::Ordering::Relaxed), "accent": accent(app) }));
    let handle = app.clone();
    let closed = label.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            if let Some(bar) = handle.get_webview_window(&format!("{closed}-bar")) { let _ = bar.destroy(); }
            if let Ok(mut pending) = PENDING.lock() { *pending = None; }
            if let Ok(mut current) = CURRENT.lock() { if current.as_deref() == Some(closed.as_str()) { *current = None; } }
            SHEET.store(false, Ordering::Relaxed);
            CAN_BACK.store(false, Ordering::Relaxed);
            // Core 3.5.0: made again for a changed site choice; the shop hasn't closed.
            if REOPENING.load(Ordering::Relaxed) { log("shop window made again for the site's new choice"); return; }
            SHOP_HWND.store(0, Ordering::Relaxed);
            log("shop window closed");
            // Core has the screen back: the after-buy check (a key on the clipboard, a new game) runs as for the Steam window.
            let _ = handle.emit("core-store-window-closed", "shop");
        }
    });
    let _ = window.set_focus();
    log(&format!("opened {} ({label})", where_(&url)));
    Ok(())
}

/// Core's script in the page asks for three things: move the pointer onto the ringed link (so A presses it), Edge with
/// this page (X), and the prompt's answer. Anything without this window's token is ignored.
#[cfg(windows)]
fn listen_page(app: &AppHandle, window: &tauri::WebviewWindow, label: &str, token: String) {
    use webview2_com::{take_pwstr, WebMessageReceivedEventHandler};
    use windows::core::PWSTR;
    let app = app.clone();
    let label = label.to_string();
    let hwnd = window.hwnd().map(|hwnd| hwnd.0 as usize).unwrap_or_default();
    let pages = app.clone();
    let page_label = label.clone();
    let _ = window.with_webview(move |webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN;
        use webview2_com::{AcceleratorKeyPressedEventHandler, HistoryChangedEventHandler};
        let Ok(core) = webview.controller().CoreWebView2() else { return; };
        // Core 3.5.0 (item 18): whether B has a page to go back to.
        let history = core.clone();
        let mut changed = 0;
        let _ = core.add_HistoryChanged(&HistoryChangedEventHandler::create(Box::new(move |_, _| {
            let mut back = windows::core::BOOL::default();
            let _ = history.CanGoBack(&mut back);
            CAN_BACK.store(back.as_bool(), Ordering::Relaxed);
            Ok(())
        })), &mut changed);
        // Core 3.5.0 (item 18): L1 / R1 arrive as the browser's Back and Forward keys; here they move a page instead.
        let mut bumpers = 0;
        let _ = webview.controller().add_AcceleratorKeyPressed(&AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()); };
            let mut key = 0;
            let mut kind = Default::default();
            args.VirtualKey(&mut key)?;
            args.KeyEventKind(&mut kind)?;
            let direction = match key { 0xA6 => -1, 0xA7 => 1, _ => return Ok(()) }; // VK_BROWSER_BACK, VK_BROWSER_FORWARD
            args.SetHandled(true)?;
            if kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN {
                if let Some(window) = pages.get_webview_window(&page_label) {
                    let _ = window.eval(format!("window.__coreShop && window.__coreShop.page({direction})"));
                }
            }
            Ok(())
        })), &mut bumpers);
        let mut cookie = 0;
        let _ = core.add_WebMessageReceived(&WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()); };
            let mut raw = PWSTR::null();
            if args.TryGetWebMessageAsString(&mut raw).is_err() { return Ok(()); }
            match page_ask(&take_pwstr(raw), &token) {
                Some(PageAsk::Point(x, y)) => point_at(hwnd, x, y),
                Some(PageAsk::Edge) => {
                    if let Some(page) = app.get_webview_window(&label).and_then(|window| window.url().ok()) {
                        if page.scheme() == "https" { to_edge(&app, &label, page.to_string(), "X pressed"); }
                    }
                }
                Some(PageAsk::OpenEdge) => {
                    if let Some(page) = PENDING.lock().ok().and_then(|mut pending| pending.take()) { to_edge(&app, &label, page, "he chose Edge for the sign-in"); }
                }
                Some(PageAsk::Stay) => {
                    if let Ok(mut pending) = PENDING.lock() { *pending = None; }
                    log("he stayed in Core's window");
                }
                Some(PageAsk::Sheet(open)) => SHEET.store(open, Ordering::Relaxed),
                Some(PageAsk::Site(allow)) => change_site(&app, &label, allow),
                Some(PageAsk::Cookies(result, cmp)) => {
                    let host = app.get_webview_window(&label).and_then(|window| window.url().ok())
                        .and_then(|page| page.host_str().map(str::to_owned)).unwrap_or_default();
                    log(&format!("cookie prompt {result} on {host} ({cmp})"));
                }
                None => {}
            }
            Ok(())
        })), &mut cookie);
    });
}

#[cfg(not(windows))]
fn listen_page(_app: &AppHandle, _window: &tauri::WebviewWindow, _label: &str, _token: String) {}

/// Core 3.5.0 (item 17): X's sheet › Ads and cookie prompts. Keeps the site's choice, then opens the same page again in a new
/// window, so autoconsent and the ad blocker start with it. Never inside a WebView2 callback.
fn change_site(app: &AppHandle, label: &str, allow: bool) {
    let Some(page) = app.get_webview_window(label).and_then(|window| window.url().ok()).filter(|page| page.scheme() == "https") else { return };
    let site = site_of(page.host_str().unwrap_or_default());
    if site.is_empty() { return; }
    let mut sites = load_sites();
    sites.allowed.insert(site.clone(), allow);
    save_sites(&sites);
    log(&format!("ads and cookie prompts {} on {site}", if allow { "allowed" } else { "blocked again" }));
    let (title, offer) = LAST.lock().ok().and_then(|last| last.clone()).unwrap_or_default();
    let app = app.clone();
    let label = label.to_owned();
    tauri::async_runtime::spawn(async move {
        REOPENING.store(true, Ordering::Relaxed);
        if let Some(window) = app.get_webview_window(&label) { let _ = window.destroy(); }
        tokio::time::sleep(std::time::Duration::from_millis(350)).await;
        let opened = open(&app, page.as_str(), &title, &offer);
        REOPENING.store(false, Ordering::Relaxed);
        if let Err(error) = opened { log(&format!("couldn't open the page again ({error})")); let _ = app.emit("core-store-window-closed", "shop"); }
    });
}

/// Core 3.5.0 (item 17): loads uBlock Origin Lite into the shops' profile (WebView2 keeps it there; adding it again is
/// harmless) and sets it to the site's choice. Without the add-on in this build, cookie prompts are still answered.
#[cfg(windows)]
fn start_blocker(app: &AppHandle, window: &tauri::WebviewWindow, wanted: bool) {
    let folder = app.path().resource_dir().ok().map(|dir| dir.join("ShopAddons").join("uBOLite"));
    let Some(folder) = folder.filter(|folder| folder.join("manifest.json").is_file()) else {
        log("the ad blocker isn't in this build (ShopAddons\\uBOLite); cookie prompts are still answered");
        return;
    };
    let path = folder.to_string_lossy().into_owned();
    let _ = window.with_webview(move |view| unsafe {
        use webview2_com::ProfileAddBrowserExtensionCompletedHandler;
        let Ok(core) = view.controller().CoreWebView2() else { return };
        let Some(profile) = extension_profile(&core) else { log("this WebView2 can't load add-ons; ads aren't blocked"); return };
        let page = core.clone();
        let added = profile.AddBrowserExtension(&windows::core::HSTRING::from(path.as_str()), &ProfileAddBrowserExtensionCompletedHandler::create(Box::new(move |result, _| {
            match &result {
                Ok(()) => log("ad blocker ready (uBlock Origin Lite)"),
                Err(error) => log(&format!("ad blocker: WebView2 answered {} when adding it (kept from before if it's there)", error)),
            }
            set_blocker(&page, wanted);
            Ok(())
        })));
        if let Err(error) = added { log(&format!("ad blocker couldn't be added ({})", error)); }
    });
}
#[cfg(not(windows))]
fn start_blocker(_app: &AppHandle, _window: &tauri::WebviewWindow, _wanted: bool) {}

/// The ad blocker to a new site's choice in an open window.
#[cfg(windows)]
fn follow_blocker(window: &tauri::WebviewWindow, wanted: bool) {
    let _ = window.with_webview(move |view| unsafe {
        if let Ok(core) = view.controller().CoreWebView2() { set_blocker(&core, wanted); }
    });
}
#[cfg(not(windows))]
fn follow_blocker(_window: &tauri::WebviewWindow, _wanted: bool) {}

#[cfg(windows)]
unsafe fn extension_profile(core: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2)
    -> Option<webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Profile7> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_13, ICoreWebView2Profile7};
    use windows::core::Interface;
    core.cast::<ICoreWebView2_13>().ok()?.Profile().ok()?.cast::<ICoreWebView2Profile7>().ok()
}

/// Turns the shops' add-ons on or off; the page loads once more when that changed anything.
#[cfg(windows)]
unsafe fn set_blocker(core: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2, wanted: bool) {
    use webview2_com::{BrowserExtensionEnableCompletedHandler, ProfileGetBrowserExtensionsCompletedHandler};
    let Some(profile) = extension_profile(core) else { return };
    let page = core.clone();
    let _ = profile.GetBrowserExtensions(&ProfileGetBrowserExtensionsCompletedHandler::create(Box::new(move |result, list| {
        if let Ok(mut known) = BLOCKER.lock() { *known = Some(wanted); }
        let Some(list) = list.filter(|_| result.is_ok()) else { return Ok(()) };
        let mut count = 0u32;
        let _ = list.Count(&mut count);
        for n in 0..count {
            let Ok(extension) = list.GetValueAtIndex(n) else { continue };
            let mut on = windows::core::BOOL::default();
            let _ = extension.IsEnabled(&mut on);
            if on.as_bool() == wanted { continue; }
            let page = page.clone();
            let _ = extension.Enable(wanted, &BrowserExtensionEnableCompletedHandler::create(Box::new(move |done| {
                match done {
                    Ok(()) => { log(if wanted { "ad blocker on for this site" } else { "ad blocker off for this site" }); let _ = page.Reload(); }
                    Err(error) => log(&format!("the ad blocker couldn't be switched ({})", error)),
                }
                Ok(())
            })));
        }
        Ok(())
    })));
}

/// The pointer onto a point of the shop's page (device pixels from its top left), kept inside the window.
#[cfg(windows)]
fn point_at(hwnd: usize, x: i32, y: i32) {
    use windows_sys::Win32::{Foundation::{POINT, RECT}, Graphics::Gdi::ClientToScreen, UI::WindowsAndMessaging::{GetClientRect, SetCursorPos}};
    if hwnd == 0 { return; }
    let window = hwnd as windows_sys::Win32::Foundation::HWND;
    let mut client = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    let mut corner = POINT { x: 0, y: 0 };
    unsafe {
        if GetClientRect(window, &mut client) == 0 || ClientToScreen(window, &mut corner) == 0 { return; }
        let x = x.clamp(0, (client.right - 1).max(0));
        let y = y.clamp(0, (client.bottom - 1).max(0));
        SetCursorPos(corner.x + x, corner.y + y);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn google_and_apple_sign_ins_go_to_edge_and_only_web_pages_stay() {
        assert!(refuses_embedded(&Url::parse("https://accounts.google.com/o/oauth2/auth").unwrap()));
        assert!(refuses_embedded(&Url::parse("https://appleid.apple.com/auth").unwrap()));
        assert!(!refuses_embedded(&Url::parse("https://www.fanatical.com/en/game/x").unwrap()));
        assert!(allowed(&Url::parse("https://www.gamesplanet.com/").unwrap()));
        assert!(!allowed(&Url::parse("steam://run/10").unwrap()));
        assert!(!allowed(&Url::parse("file:///C:/x").unwrap()));
    }

    #[test]
    fn steps_come_from_the_address_and_messages_need_the_token() {
        let step = |url: &str| step_for(&Url::parse(url).unwrap());
        assert_eq!(step("https://shop.example/account/login?next=/cart"), Some(1));
        assert_eq!(step("https://shop.example/checkout/payment"), Some(2));
        assert_eq!(step("https://shop.example/checkout/thank-you"), Some(3));
        assert_eq!(step("https://shop.example/game/tide-runner"), None);
        assert_eq!(page_ask("core-shop:abc:point:120,48", "abc"), Some(PageAsk::Point(120, 48)));
        assert_eq!(page_ask("core-shop:abc:edge", "abc"), Some(PageAsk::Edge));
        assert_eq!(page_ask("core-shop:zzz:edge", "abc"), None);
        assert_eq!(page_ask("core-shop:abc:point:-5,10", "abc"), None);
        assert_eq!(page_ask("core-shop:abc:open-edge", "abc"), Some(PageAsk::OpenEdge));
        assert_ne!(new_token(), "");
        // Core 3.5.0
        assert_eq!(page_ask("core-shop:abc:sheet:1", "abc"), Some(PageAsk::Sheet(true)));
        assert_eq!(page_ask("core-shop:abc:site:allow", "abc"), Some(PageAsk::Site(true)));
        assert_eq!(page_ask("core-shop:abc:site:block", "abc"), Some(PageAsk::Site(false)));
        assert_eq!(page_ask("core-shop:zzz:site:allow", "abc"), None);
        assert_eq!(page_ask("core-shop:abc:cookies:refused:Sourcepoint top", "abc"), Some(PageAsk::Cookies("refused", "Sourcepoint top".into())));
        assert_eq!(page_ask("core-shop:abc:cookies:accepted:x", "abc"), None);
        assert_eq!(page_ask("core-shop:abc:cookies:failed:<b>", "abc"), Some(PageAsk::Cookies("failed", "b".into())));
    }

    #[test]
    fn a_site_is_its_last_two_labels() {
        // Core 3.5.0 (item 17): the same cases as src/eternal/shops/shopAddons.test.mjs checks for coreSite.
        for (host, site) in [("www.gamebillet.com", "gamebillet.com"), ("us.gamesplanet.com", "gamesplanet.com"), ("shop.example.co.uk", "example.co.uk"),
            ("www.nuuvem.com.br", "nuuvem.com.br"), ("fanatical.com", "fanatical.com"), ("GamersGate.com.", "gamersgate.com"), ("127.0.0.1", "127.0.0.1"), ("", "")] {
            assert_eq!(site_of(host), site, "{host}");
        }
    }

    #[test]
    fn the_cookie_script_skips_allowed_sites_and_carries_autoconsent_unchanged() {
        let script = cookie_script(&["gamebillet.com".to_owned()]);
        assert!(script.contains(r#"})(["gamebillet.com"]);"#));
        assert!(script.contains("function coreSite(host)"));
        assert!(script.contains(AUTOCONSENT_JS));
        assert!(!script.contains("/*BUNDLE*/") && !script.contains("/*ALLOWED*/") && !script.contains("/*SITE*/"));
        assert!(AUTOCONSENT_JS.contains(r#"autoAction: "optOut""#), "autoconsent must refuse by default");
        let page = page_script("tok", "#E0314A", &[]);
        assert!(page.starts_with("(() => {") && page.contains(r##"("tok", "#E0314A", {"allowed":[]})"##));
        let allowed = allowed_of(&Sites { allowed: [("a.com".to_owned(), true), ("b.com".to_owned(), false)].into_iter().collect() });
        assert_eq!(allowed, vec!["a.com".to_owned()]);
    }
}
