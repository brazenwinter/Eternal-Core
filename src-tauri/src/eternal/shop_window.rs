//! Core 3.4.0 (boards M34Browser, Tour31Shop): shops and key sites open inside Core instead of in Edge in front of it.
//!
//! The shop's own page, left as it is, in a full-screen Core window with a profile of its own (web_profiles::SHOPS), so a
//! shop's sign-in never mixes with Steam's, Xbox's or Core's own page storage. The controller works as on Core's other web
//! windows (login_window::track: pointer on the left stick, hold Y for Core's keyboard, B closes). He signs in and pays on
//! the shop's own page; Core never fills in a card or a password and never presses Buy. When the shop sends him to a sign-in
//! that refuses any window that isn't a browser (Google, Apple), Core asks "Open it in Edge / Stay here"; Core comes back by
//! itself when Edge closes (site_window::follow). When Core's window can't be made, Buy uses Edge as before. Only the host and
//! path are ever logged, never a query.
//!
//! Core 3.5.0 (3.4.0 tour, items 17 and 18): uBlock Origin Lite (GPL-3.0, unpacked by the Windows build into
//! resources\ShopAddons\uBOLite) as a browser add-on in this window's own profile; DuckDuckGo's autoconsent (MPL-2.0,
//! src-tauri/vendor/autoconsent, unmodified) in every frame, answering cookie prompts with the most private choice; X's sheet
//! turns both off for one site (%LOCALAPPDATA%\Core\shop-sites.json). B goes back a page and closes only when there is no page
//! to go back to (back(), from login_window's dismiss); L1 / R1 move a page.
//!
//! Core 4.0.0 (3.5.0 tour, items 9, 10 and 11; drawing 69, T35Shop):
//! - Item 9: Buy opens the shop's own search for the game here, and this window looks for the game's page there
//!   (shop_check.rs, open_find): exactly one match opens, several stay for him to pick, none tries the shop's next search and
//!   last its front page, which the top line says.
//! - Item 10: the ad blocker never ran: WebView2 answered 0x80004005 when Core added it from the address Tauri gives (with the
//!   \\?\ prefix). Core now adds it from the plain address, then from a copy in its own LOCALAPPDATA folder (names starting
//!   with _ left out, but _locales), then that copy once more, logging the exact error and the address's form each time. The
//!   window starts blank and opens the shop's page only once the blocker is in and checked (or after a few seconds at most).
//!   Cookie prompts are hidden from the first frame (shop_cookies.js) while autoconsent refuses them.
//! - Item 11: Core's top line is the drawing's: the game's picture and name, "Steam key · 25% off", the price, four steps
//!   (1 The game, 2 Basket, 3 Pay, 4 Your key) and Go to Buy. The page script's ring stops only where it matters (search,
//!   results, editions, basket, buy, pay); X's sheet lets it visit every link; L2 / R2 (which reach this window as the volume
//!   keys) jump between search, the game and the basket; Start is Go to Buy, which only moves the ring to the shop's own
//!   button. The page he left at a shop comes back when he opens the same game there again (shop-places.json).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder};

use super::shop_check::{self, Found, Job, Next};

const LABEL: &str = "core-shop";
static CURRENT: Mutex<Option<String>> = Mutex::new(None);
/// The sign-in page a shop asked for that refuses Core's window, until he answers the prompt.
static PENDING: Mutex<Option<String>> = Mutex::new(None);
/// The step shown on Core's top line (1 The game, 2 Basket, 3 Pay, 4 Your key).
static STEP: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);
/// The top line's height at 1080p (drawing 69: 128 px), scaled to the screen.
const BAR_1080: f64 = 128.0;

fn log(text: &str) { crate::log::info(&format!("[core:shop] {text}")); }

/// Core 3.5.0 (item 18): whether the shop's page has a page to go back to (WebView2's HistoryChanged), whether X's sheet is
/// open, the shop window's handle, and the app, so B (login_window's dismiss) can go back before it closes.
static CAN_BACK: AtomicBool = AtomicBool::new(false);
static SHEET: AtomicBool = AtomicBool::new(false);
static SHOP_HWND: AtomicUsize = AtomicUsize::new(0);
static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();
/// What the top line shows, kept to open the page again after a change of the site's choice.
static LAST: Mutex<Option<Visit>> = Mutex::new(None);
/// While the window is made again for a changed choice: its closing isn't the shop closing.
static REOPENING: AtomicBool = AtomicBool::new(false);
/// What Core last set the ad blocker to in the shops' profile (None: not known yet).
static BLOCKER: Mutex<Option<bool>> = Mutex::new(None);
/// Core 4.0.0 (item 9): the search Core is looking through for the game, and whether a page of it is still to load.
static JOB: Mutex<Option<Job>> = Mutex::new(None);
static FIND_WAITING: AtomicBool = AtomicBool::new(false);
/// Core 4.0.0 (item 11): the page the window shows, kept for coming back when it closes.
static PLACE: Mutex<Option<String>> = Mutex::new(None);

const SITE_JS: &str = include_str!("shop_site.js");
const COOKIES_JS: &str = include_str!("shop_cookies.js");
const AUTOCONSENT_JS: &str = include_str!("../../vendor/autoconsent/autoconsent.standalone.js");

/// Core 4.0.0 (drawing 69): what Core's top line shows over a shop.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Visit {
    /// The game's name.
    pub game: String,
    /// "Steam key · 25% off".
    pub detail: String,
    /// "$44.99" (may be empty).
    pub price: String,
    /// The game's picture (Steam's own, https only).
    pub art: Option<String>,
    /// The shop's name as Core shows it.
    pub shop: String,
}

impl Visit {
    /// Pure: the top line's fill-in for this visit.
    pub fn bar(&self, step: u8, accent: &str) -> serde_json::Value {
        let art = self.art.as_deref().filter(|art| art.starts_with("https://"));
        serde_json::json!({ "game": self.game, "detail": self.detail, "price": self.price, "art": art, "step": step, "accent": accent })
    }
}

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

fn core_file(name: &str) -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join(name))
}
fn load_sites() -> Sites {
    core_file("shop-sites.json").and_then(|path| std::fs::read_to_string(path).ok()).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}
/// settings_guard's rules: loaded first by the caller, a temp file and a rename, the last copy kept, never an emptied one over a
/// full one.
fn save_json(path: Option<PathBuf>, empty: bool, text: Option<String>) {
    let (Some(path), Some(text)) = (path, text) else { return };
    if empty && path.exists() { return; }
    let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path));
    if path.exists() { let _ = std::fs::copy(&path, path.with_extension("json.bak")); }
    let temporary = path.with_extension("json.tmp");
    if std::fs::write(&temporary, text).is_ok() { let _ = std::fs::rename(&temporary, &path); }
}
fn save_sites(sites: &Sites) {
    save_json(core_file("shop-sites.json"), sites.allowed.is_empty(), serde_json::to_string_pretty(sites).ok());
}
/// Pure: the allowed sites, for the page's scripts.
fn allowed_of(sites: &Sites) -> Vec<String> { sites.allowed.iter().filter(|(_, on)| **on).map(|(site, _)| site.clone()).collect() }

/// Pure (Core 3.5.0, item 17): autoconsent inside Core's wrapper, which skips the sites he allowed.
pub fn cookie_script(allowed: &[String]) -> String {
    COOKIES_JS.replace("/*SITE*/", SITE_JS)
        .replace("/*ALLOWED*/", &serde_json::to_string(allowed).unwrap_or_else(|_| "[]".into()))
        .replace("/*BUNDLE*/", AUTOCONSENT_JS)
}

/// Pure: Core's controller script for the page, with the site rule and the shops' parts beside it (inside one closure, so
/// nothing is left on the page's own globals but __coreShop).
pub fn page_script(token: &str, accent: &str, allowed: &[String]) -> String {
    format!("(() => {{\n{SITE_JS}\n({})({}, {}, {});\n}})()", include_str!("shop_window.js"), serde_json::json!(token),
        serde_json::json!(accent), serde_json::json!({ "allowed": allowed }))
}

/// Core 3.5.0 (item 18): B in the shop window (login_window's dismiss, for the controller's B and for Esc). Closes Core's
/// prompt or X's sheet first, then goes back a page; false when there's nothing to go back to, and the window closes.
pub fn back(hwnd: usize) -> bool {
    if hwnd == 0 || SHOP_HWND.load(Ordering::Relaxed) != hwnd { return false; }
    let Some(app) = APP.get() else { return false };
    let Some(window) = current_window(app) else { return false };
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

fn current_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    CURRENT.lock().ok().and_then(|label| label.clone()).and_then(|label| app.get_webview_window(&label))
}

fn where_(url: &Url) -> String { format!("{}{}", url.host_str().unwrap_or(url.scheme()), url.path()) }

/// Pure: sign-in pages that refuse an embedded window, so they go to Edge.
pub fn refuses_embedded(url: &Url) -> bool {
    matches!(url.host_str(), Some("accounts.google.com" | "appleid.apple.com" | "idmsa.apple.com"))
}

/// Pure (Core 4.0.0, drawing 69): which of the top line's four steps (1 The game, 2 Basket, 3 Pay, 4 Your key) a shop's page
/// is, from its address alone; None when the address says nothing (a sign-in, a page of the shop: the step stays).
pub fn step_for(url: &Url) -> Option<u8> {
    let text = format!("{}{}", url.host_str().unwrap_or_default(), url.path()).to_ascii_lowercase();
    let has = |words: &[&str]| words.iter().any(|word| text.contains(word));
    // Core 4.0.0: "complete" and "success" only as a step of an order (a game called "… Complete Edition" is no receipt).
    if has(&["thank", "/success", "order-complete", "checkout/complete", "/complete", "confirmation", "order-received", "/orders", "my-orders", "/library", "/keys", "/downloads"]) { Some(4) }
    else if has(&["checkout", "payment", "/pay", "/order"]) { Some(3) }
    else if has(&["/cart", "basket", "/bag"]) { Some(2) }
    else { None }
}

/// Pure: a message from Core's script in the shop page, checked against this window's token.
/// Core 3.5.0: Sheet (X's sheet opened or closed), Site (allow or block ads and cookie prompts on this site), Cookies (what
/// autoconsent did, for one log line: refused or failed, and the prompt maker's short name).
/// Core 4.0.0: Find (what the page found on a search, shop_check::parse_found reads it), Say (Go to Buy moved the ring, or
/// found no Buy button), Hid (how many cookie boxes were hidden from the first frame).
#[derive(Debug, PartialEq)]
pub enum PageAsk { Point(i32, i32), Edge, OpenEdge, Stay, Sheet(bool), Site(bool), Cookies(&'static str, String), Find(String), Say(&'static str), Hid(u32) }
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
        "say:to-buy" => Some(PageAsk::Say("to-buy")),
        "say:no-buy" => Some(PageAsk::Say("no-buy")),
        _ if rest.starts_with("find:") => (rest.len() < 2100).then(|| PageAsk::Find(rest["find:".len()..].to_owned())),
        _ if rest.starts_with("hid:") => rest["hid:".len()..].parse::<u32>().ok().filter(|n| *n < 1000).map(PageAsk::Hid),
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

/// Core 4.0.0: a line on the top line for a few seconds (Core's word when it falls back to a shop's front page, and so on).
fn note(app: &AppHandle, label: &str, line: &str) { update_bar(app, label, serde_json::json!({ "note": line })); }

/// Core's top line: a small window of Core's own across the top of the shop's screen; the shop's window right under it.
/// Without it (it couldn't be made), the shop stays full screen as before.
fn add_bar(app: &AppHandle, shop: &tauri::WebviewWindow, label: &str, info: serde_json::Value) {
    let Ok(Some(monitor)) = shop.current_monitor() else { return; };
    let (origin, size) = (*monitor.position(), *monitor.size());
    let bar_h = ((size.height as f64) * BAR_1080 / 1080.0).round().max(48.0) as u32;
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
        tokio::time::sleep(Duration::from_millis(600)).await;
        let _ = ready.eval(format!("window.coreBar && window.coreBar({info})"));
    });
    log(&format!("top line up ({bar_h} px)"));
}

/// Pure: what Core's window may show. Web pages only; other schemes (an app link, a file) stay out.
pub fn allowed(url: &Url) -> bool { url.scheme() == "https" || url.scheme() == "about" || url.scheme() == "blob" }

/// Opens a page in Core's own shop window, with the top line `visit` describes.
pub fn open(app: &AppHandle, url: &str, visit: Visit) -> Result<(), String> { open_at(app, url, visit, None) }

/// Core 4.0.0 (item 9): opens the shop's first search address for the game and looks there for the game's page.
pub fn open_find(app: &AppHandle, job: Job, visit: Visit) -> Result<(), String> {
    let url = job.current().ok_or("No search address")?.to_owned();
    open_at(app, &url, visit, Some(job))
}

fn open_at(app: &AppHandle, url: &str, visit: Visit, job: Option<Job>) -> Result<(), String> {
    let url = Url::parse(url).map_err(|error| error.to_string())?;
    if url.scheme() != "https" { return Err("Not a web page".into()); }
    let _ = APP.set(app.clone());
    if let Some(job) = &job { log(&format!("find: {} search 1 of {} for the game", job.key, job.urls.len())); }
    FIND_WAITING.store(job.is_some(), Ordering::Relaxed);
    if let Ok(mut slot) = JOB.lock() { *slot = job; }
    if let Ok(mut last) = LAST.lock() { *last = Some(visit.clone()); }
    if let Ok(mut place) = PLACE.lock() { *place = None; }
    let step = step_for(&url).unwrap_or(1);
    STEP.store(step, Ordering::Relaxed);
    if let Some(window) = current_window(app) {
        if window.is_visible().unwrap_or(false) && window.navigate(url.clone()).is_ok() {
            let _ = window.set_focus();
            update_bar(app, window.label(), visit.bar(step, &accent(app)));
            log(&format!("reused the open window for {}", where_(&url)));
            return Ok(());
        }
        let _ = window.destroy();
    }
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let label = format!("{LABEL}-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    // Core 4.0.0 (item 10): the window starts blank; the shop's page opens once the ad blocker is in (start_blocker).
    let blank = Url::parse("about:blank").map_err(|error| error.to_string())?;
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(blank))
        .data_directory(crate::eternal::web_profiles::profile(crate::eternal::web_profiles::SHOPS));
    let edge = app.clone();
    let closer_label = label.clone();
    let title: String = visit.game.chars().filter(|ch| !ch.is_control()).take(80).collect();
    let token = new_token();
    // Core 3.5.0 (item 17): the sites he allowed ads and cookie prompts on, read once for this window (a change opens it again).
    let allowed_sites = allowed_of(&load_sites());
    let script = page_script(&token, &accent(app), &allowed_sites);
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
                if STEP.swap(step, Ordering::Relaxed) != step {
                    update_bar(&edge, &closer_label, serde_json::json!({ "step": step }));
                }
            }
            ok
        })
        .on_page_load(|window, load| {
            if load.event() != tauri::webview::PageLoadEvent::Finished || load.url().scheme() != "https" { return; }
            crate::login_window::apply_scrollbar(&window);
            log(&format!("showing {}", where_(load.url())));
            // Core 3.5.0 (item 17): on another site, the ad blocker follows that site's choice (the page loads once more when
            // it changes).
            let wanted = !allowed_of(&load_sites()).contains(&site_of(load.url().host_str().unwrap_or_default()));
            if BLOCKER.lock().ok().and_then(|known| *known).is_some_and(|known| known != wanted) { follow_blocker(&window, wanted); }
            page_loaded(&window, load.url());
        })
        .build()
        .map_err(|error| format!("WebView2 couldn't make the window: {error}"))?;
    crate::login_window::track(&window);
    if let Ok(mut current) = CURRENT.lock() { *current = Some(label.clone()); }
    #[cfg(windows)]
    { SHOP_HWND.store(window.hwnd().map(|hwnd| hwnd.0 as usize).unwrap_or_default(), Ordering::Relaxed); }
    listen_page(app, &window, &label, token);
    hook_keys(&window);
    start_blocker(app, &window, !allowed_sites.contains(&site_of(url.host_str().unwrap_or_default())), url.clone());
    add_bar(app, &window, &label, visit.bar(step, &accent(app)));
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
            if let Ok(mut job) = JOB.lock() { *job = None; }
            // Core 4.0.0 (item 11): the page he left at this shop, for the next time he opens the same game there.
            let place = PLACE.lock().ok().and_then(|mut place| place.take());
            let visit = LAST.lock().ok().and_then(|last| last.clone());
            if let (Some(visit), Some(key)) = (visit.as_ref(), visit.as_ref().and_then(|visit| super::keyshops::plain_key(&visit.shop))) {
                let page = place.filter(|page| super::keyshops::shop_page(page, &visit.shop)).and_then(|page| Url::parse(&page).ok());
                let game = visit.game.clone();
                tauri::async_runtime::spawn_blocking(move || keep_place(&key, &game, page.as_ref()));
            }
            log("shop window closed");
            // Core has the screen back: the after-buy check (a key on the clipboard, a new game) runs as for the Steam window.
            let _ = handle.emit("core-store-window-closed", "shop");
        }
    });
    let _ = window.set_focus();
    log(&format!("opened {} ({label})", where_(&url)));
    Ok(())
}

/// Core 4.0.0 (items 9 and 11): a page of the shop has loaded: kept as the page he is on, and, when it's the search Core opened
/// for the game, looked through for the game's page.
fn page_loaded(window: &tauri::WebviewWindow, url: &Url) {
    if let Ok(mut place) = PLACE.lock() { *place = Some(url.to_string()); }
    let Some(job) = JOB.lock().ok().and_then(|job| job.clone()).filter(|job| !job.done) else { return };
    if !FIND_WAITING.swap(false, Ordering::Relaxed) {
        // He went somewhere himself before Core had an answer: Core stops looking.
        if let Ok(mut slot) = JOB.lock() { if let Some(job) = slot.as_mut() { job.done = true; } }
        log(&format!("find: {}: he moved on before Core had an answer; Core stopped looking", job.key));
        return;
    }
    log(&format!("find: {} search {} of {} showing ({}); looking for the game", job.key, job.at + 1, job.urls.len(), where_(url)));
    let ask = serde_json::json!({ "title": job.title });
    let _ = window.eval(format!("window.__coreShop && window.__coreShop.find({ask})"));
}

fn go_to(window: &tauri::WebviewWindow, href: &str) {
    if let Ok(url) = Url::parse(href) { if url.scheme() == "https" { let _ = window.navigate(url); } }
}

/// Core 4.0.0 (item 9): what the page found on a search, and the next step (shop_check::next). Never on the UI thread.
fn handle_found(app: &AppHandle, label: &str, text: &str) {
    let Some(found) = shop_check::parse_found(text) else { return };
    let Some(window) = app.get_webview_window(label) else { return };
    let Ok(mut slot) = JOB.lock() else { return };
    let Some(job) = slot.as_mut().filter(|job| !job.done) else { return };
    let (n, of) = (job.at + 1, job.urls.len());
    let own = matches!(&found, Found::One(href) if super::keyshops::shop_page(href, &job.shown));
    let words = shop_check::found_words(&found);
    match shop_check::next(job, &found, own) {
        Next::Here => {
            job.done = true;
            shop_check::remember(&job.key, job.index(), "one");
            log(&format!("find: {} search {n} of {of}: the shop opened the game's own page itself", job.key));
        }
        Next::Open(href) => {
            job.done = true;
            shop_check::remember(&job.key, job.index(), "one");
            let at = Url::parse(&href).map(|url| where_(&url)).unwrap_or_default();
            log(&format!("find: {} search {n} of {of} gave {words}; opening {at}", job.key));
            STEP.store(1, Ordering::Relaxed);
            go_to(&window, &href);
        }
        Next::Try(at) => {
            log(&format!("find: {} search {n} of {of} gave {words}; trying search {} of {of}", job.key, at + 1));
            job.at = at;
            if let Some(next) = job.current().map(str::to_owned) { FIND_WAITING.store(true, Ordering::Relaxed); go_to(&window, &next); }
        }
        Next::Home(line) => {
            job.done = true;
            shop_check::remember(&job.key, None, "home");
            log(&format!("find: {}: none of its {of} searches showed the game; opening its front page", job.key));
            let home = job.home.clone();
            go_to(&window, &home);
            note(app, label, &line);
            let _ = app.emit_to("main", "core-buy-note", line);
        }
        Next::Stay(line) => {
            job.done = true;
            shop_check::remember(&job.key, job.index(), "many");
            log(&format!("find: {} search {n} of {of} gave {words}; he picks", job.key));
            note(app, label, &line);
        }
    }
}

/// Core 4.0.0 (item 11): L2 / R2 in the shop window: the ring jumps between search, the game and the basket.
fn jump(direction: i32) {
    let Some(app) = APP.get().cloned() else { return };
    tauri::async_runtime::spawn(async move {
        if let Some(window) = current_window(&app) { let _ = window.eval(format!("window.__coreShop && window.__coreShop.jump({direction})")); }
    });
}

/// Pure (Core 4.0.0): L2 / R2 reach a web window as the volume keys (Aster's app controls); in a WM_APPCOMMAND, which way to
/// jump (APPCOMMAND_VOLUME_DOWN 9, APPCOMMAND_VOLUME_UP 10, read past the device bits).
pub fn volume_jump(lparam: isize) -> Option<i32> {
    match (lparam >> 16) & 0x0FFF { 9 => Some(-1), 10 => Some(1), _ => None }
}

/// Core 4.0.0: catches the volume keys that L2 / R2 send, so they jump instead of changing Windows' volume while a shop is in
/// front (only in this window; the subclass goes with it).
#[cfg(windows)]
unsafe extern "system" fn shop_keys(window: windows_sys::Win32::Foundation::HWND, message: u32, wparam: windows_sys::Win32::Foundation::WPARAM,
    lparam: windows_sys::Win32::Foundation::LPARAM, _: usize, _: usize) -> windows_sys::Win32::Foundation::LRESULT {
    use windows_sys::Win32::UI::{Shell::DefSubclassProc, WindowsAndMessaging::WM_APPCOMMAND};
    if message == WM_APPCOMMAND {
        if let Some(direction) = volume_jump(lparam) { jump(direction); return 1; }
    }
    DefSubclassProc(window, message, wparam, lparam)
}
#[cfg(windows)]
fn hook_keys(window: &tauri::WebviewWindow) {
    use windows_sys::Win32::UI::Shell::SetWindowSubclass;
    if let Ok(hwnd) = window.hwnd() { unsafe { SetWindowSubclass(hwnd.0, Some(shop_keys), 0x5C09, 0); } }
}
#[cfg(not(windows))]
fn hook_keys(_window: &tauri::WebviewWindow) {}

/// Core's script in the page asks for: the pointer onto the ringed link (so A presses it), Edge with this page (X), the
/// prompt's answer, the site's choice, and (4.0.0) what a search showed. Anything without this window's token is ignored.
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
        // Core 4.0.0 (item 11): L2 / R2 arrive as the volume keys; here they jump between search, the game and the basket.
        let mut bumpers = 0;
        let _ = webview.controller().add_AcceleratorKeyPressed(&AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()); };
            let mut key = 0;
            let mut kind = Default::default();
            args.VirtualKey(&mut key)?;
            args.KeyEventKind(&mut kind)?;
            // VK_BROWSER_BACK, VK_BROWSER_FORWARD, VK_VOLUME_DOWN, VK_VOLUME_UP
            let call = match key { 0xA6 => "page(-1)", 0xA7 => "page(1)", 0xAE => "jump(-1)", 0xAF => "jump(1)", _ => return Ok(()) };
            args.SetHandled(true)?;
            if kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN {
                if let Some(window) = pages.get_webview_window(&page_label) {
                    let _ = window.eval(format!("window.__coreShop && window.__coreShop.{call}"));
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
                Some(PageAsk::Hid(count)) => {
                    let host = app.get_webview_window(&label).and_then(|window| window.url().ok())
                        .and_then(|page| page.host_str().map(str::to_owned)).unwrap_or_default();
                    log(&format!("hid {count} cookie box(es) on {host} from the first frame"));
                }
                Some(PageAsk::Find(text)) => {
                    let (app, label) = (app.clone(), label.clone());
                    tauri::async_runtime::spawn_blocking(move || handle_found(&app, &label, &text));
                }
                Some(PageAsk::Say("to-buy")) => {
                    update_bar(&app, &label, serde_json::json!({ "pulse": true }));
                    log("Go to Buy: the ring is on the shop's own button (he presses it)");
                }
                Some(PageAsk::Say(_)) => {
                    note(&app, &label, "No Buy button on this page that Core can see.");
                    log("Go to Buy: no Buy button found on this page");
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
    let visit = LAST.lock().ok().and_then(|last| last.clone()).unwrap_or_default();
    let app = app.clone();
    let label = label.to_owned();
    tauri::async_runtime::spawn(async move {
        REOPENING.store(true, Ordering::Relaxed);
        if let Some(window) = app.get_webview_window(&label) { let _ = window.destroy(); }
        tokio::time::sleep(Duration::from_millis(350)).await;
        let opened = open(&app, page.as_str(), visit);
        REOPENING.store(false, Ordering::Relaxed);
        if let Err(error) = opened { log(&format!("couldn't open the page again ({error})")); let _ = app.emit("core-store-window-closed", "shop"); }
    });
}

// ---- Core 4.0.0 (item 11): the page he left at each shop -------------------------------------------------------------------

#[derive(serde::Serialize, serde::Deserialize, Default, Debug, PartialEq, Clone)]
#[serde(default)]
struct Place { game: String, url: String, at: u64 }

#[derive(serde::Serialize, serde::Deserialize, Default, Debug, PartialEq)]
#[serde(default)]
struct Places { shops: std::collections::BTreeMap<String, Place> }

fn load_places() -> Places {
    core_file("shop-places.json").and_then(|path| std::fs::read_to_string(path).ok()).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

fn now() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or_default() }

/// How long a page he left stays one to come back to.
const PLACE_DAYS: u64 = 7;

/// Pure: the same game, whatever its case, marks or spaces.
pub fn same_game(a: &str, b: &str) -> bool {
    let plain = |text: &str| text.chars().filter(|ch| ch.is_alphanumeric()).flat_map(char::to_lowercase).collect::<String>();
    let (a, b) = (plain(a), plain(b));
    !a.is_empty() && a == b
}

/// Pure: whether a page is one to come back to: https, not after the purchase, not a sign-in or account page, and no sign-in
/// or session code in its address.
pub fn keeps(url: &Url) -> bool {
    if url.scheme() != "https" || step_for(url) == Some(4) { return false; }
    let path = url.path().to_ascii_lowercase();
    if ["login", "signin", "sign-in", "sign_in", "/auth", "register", "/account", "password", "oauth"].iter().any(|word| path.contains(word)) { return false; }
    let query = url.query().unwrap_or_default().to_ascii_lowercase();
    !["token", "session", "auth", "code=", "key=", "sig", "password"].iter().any(|word| query.contains(word))
}

/// Pure: the kept page for a game, when it is the same game and recent.
fn place_of(place: &Place, game: &str, at: u64) -> Option<String> {
    (!place.url.is_empty() && same_game(&place.game, game) && at.saturating_sub(place.at) < PLACE_DAYS * 86_400).then(|| place.url.clone())
}

/// The page he left at this shop for this game, if it is one to come back to (buy.rs).
pub fn place_for(key: &str, game: &str) -> Option<String> {
    load_places().shops.get(key).and_then(|place| place_of(place, game, now())).filter(|url| Url::parse(url).is_ok_and(|url| keeps(&url)))
}

/// Keeps the page he left (or, when it isn't one to come back to, an empty line: the file never shrinks to nothing).
fn keep_place(key: &str, game: &str, page: Option<&Url>) {
    // An adult game's name never goes into a file (his 28 Dec rule, eternal/adult.rs): its shop page isn't kept.
    let adult = super::adult::hide_adult(std::borrow::Cow::Borrowed(game)) != game;
    let game = if adult { "" } else { game };
    let url = page.filter(|page| !adult && keeps(page)).map(|page| { let mut page = page.clone(); page.set_fragment(None); page.to_string() }).unwrap_or_default();
    if !url.is_empty() {
        let shown = Url::parse(&url).map(|url| where_(&url)).unwrap_or_default();
        log(&format!("kept the page he left at {key} for next time ({shown})"));
    }
    let mut places = load_places();
    places.shops.insert(key.to_owned(), Place { game: game.to_owned(), url, at: now() });
    save_json(core_file("shop-places.json"), places.shops.is_empty(), serde_json::to_string_pretty(&places).ok());
}

// ---- Core 4.0.0 (item 10): the ad blocker --------------------------------------------------------------------------------

/// Pure: a folder's address without the \\?\ prefix Tauri gives on Windows; \\?\UNC\server\share becomes \\server\share.
pub fn plain_path(path: &str) -> String {
    if let Some(rest) = path.strip_prefix(r"\\?\UNC\") { format!(r"\\{rest}") }
    else if let Some(rest) = path.strip_prefix(r"\\?\") { rest.to_owned() }
    else { path.to_owned() }
}

/// Pure: an address's form, for the log.
pub fn path_form(path: &str) -> &'static str {
    if path.starts_with(r"\\?\") { "with the \\\\?\\ prefix" } else if path.starts_with(r"\\") { "a network path" } else { "plain" }
}

/// Pure: an address for the log, Core's own folders named rather than spelled out (the Windows user name stays out of it).
pub fn shown_path(path: &str, roots: &[(String, String)]) -> String {
    let lower = path.to_ascii_lowercase();
    for (root, name) in roots {
        if !root.is_empty() && lower.starts_with(&root.to_ascii_lowercase()) { return format!("{name}{}", &path[root.len()..]); }
    }
    path.to_owned()
}

/// Pure: whether a file or folder of the add-on goes into Core's copy. Never one whose name starts with _ (Chromium refuses
/// those; Gemini found _metadata from a store download refused with access denied), except _locales: the add-on's own
/// language files, which Chromium reserves for exactly that and without which uBlock Origin Lite has no name and won't load.
pub fn copied(name: &str) -> bool { !name.starts_with('_') || name == "_locales" }

fn copy_tree(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        let Some(text) = name.to_str() else { continue };
        if !copied(text) { continue; }
        let kind = entry.file_type()?;
        if kind.is_dir() { copy_tree(&entry.path(), &to.join(&name))?; }
        else if kind.is_file() { std::fs::copy(entry.path(), to.join(&name))?; }
    }
    Ok(())
}

/// Copies the unpacked add-on into Core's own folder, `<local>\Core\ShopAddons\uBOLite-<version>` (user-writable, the same
/// across Core's updates, never OneDrive), once per version; a copy already there is used as it is.
pub fn copy_addon(from: &Path, local: &Path) -> std::io::Result<PathBuf> {
    let manifest = std::fs::read(from.join("manifest.json"))?;
    let version = serde_json::from_slice::<serde_json::Value>(&manifest).ok()
        .and_then(|value| value.get("version").and_then(|version| version.as_str()).map(str::to_owned)).unwrap_or_default();
    let version: String = version.chars().filter(|ch| ch.is_ascii_alphanumeric() || *ch == '.').take(32).collect();
    let name = if version.is_empty() { "uBOLite".to_owned() } else { format!("uBOLite-{version}") };
    let root = local.join("Core").join("ShopAddons");
    let target = root.join(&name);
    if target.join("manifest.json").is_file() { return Ok(target); }
    std::fs::create_dir_all(&root)?;
    let temporary = root.join(format!("{name}.copying-{}", std::process::id()));
    copy_tree(from, &temporary)?;
    std::fs::rename(&temporary, &target)?;
    Ok(target)
}

/// Where the ad blocker can be added from: Core's own folder as it is, then a copy in Core's LOCALAPPDATA folder.
#[derive(Clone)]
#[cfg_attr(not(windows), allow(dead_code))]
struct Addon { resource: PathBuf, local: Option<PathBuf>, roots: Vec<(String, String)> }

/// Opens the shop's page once: after the ad blocker is in and checked, or when it can't be, or after a few seconds at most.
#[derive(Clone)]
struct Go { window: tauri::WebviewWindow, url: Url, done: Arc<AtomicBool> }

impl Go {
    fn now(&self, why: &str) {
        if self.done.swap(true, Ordering::AcqRel) { return; }
        log(&format!("opening the shop's page ({why})"));
        let (window, url) = (self.window.clone(), self.url.clone());
        tauri::async_runtime::spawn(async move { let _ = window.navigate(url); });
    }
}

/// Core 4.0.0 (item 10): makes sure uBlock Origin Lite is in the shops' profile before the shop's page opens: already there
/// (WebView2 keeps it), or added on one of three tries; then set to the site's choice and checked. Without the add-on in this
/// build, cookie prompts are still answered.
#[cfg(windows)]
fn start_blocker(app: &AppHandle, window: &tauri::WebviewWindow, wanted: bool, url: Url) {
    let go = Go { window: window.clone(), url, done: Arc::new(AtomicBool::new(false)) };
    let late = go.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(6)).await;
        late.now("the ad blocker took too long");
    });
    let resource = app.path().resource_dir().ok().map(|dir| dir.join("ShopAddons").join("uBOLite"));
    let Some(resource) = resource.filter(|folder| folder.join("manifest.json").is_file()) else {
        log("the ad blocker isn't in this build (ShopAddons\\uBOLite); cookie prompts are still answered");
        go.now("no ad blocker in this build");
        return;
    };
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let core_root = resource.parent().and_then(Path::parent).map(|root| plain_path(&root.to_string_lossy())).unwrap_or_default();
    let mut roots = vec![(core_root, "<Core>".to_owned())];
    if let Some(local) = &local { roots.push((plain_path(&local.to_string_lossy()), "%LOCALAPPDATA%".to_owned())); }
    let addon = Addon { resource, local, roots };
    let owner = window.clone();
    let asked = window.with_webview(move |view| unsafe {
        use webview2_com::ProfileGetBrowserExtensionsCompletedHandler;
        let Ok(core) = view.controller().CoreWebView2() else { go.now("no WebView2 page to add it to"); return };
        let Some(profile) = extension_profile(&core) else {
            log("this WebView2 can't load add-ons; ads aren't blocked");
            go.now("no add-ons in this WebView2");
            return;
        };
        let page = core.clone();
        let (window, again, more, go_on) = (owner.clone(), addon.clone(), go.clone(), go.clone());
        let listed = profile.GetBrowserExtensions(&ProfileGetBrowserExtensionsCompletedHandler::create(Box::new(move |result, list| {
            if list.filter(|_| result.is_ok()).is_some_and(|list| blocker_state(&list).is_some()) {
                log("ad blocker already in the shops' profile (uBlock Origin Lite)");
                set_blocker(&page, wanted);
                verify_blocker(&page, go_on.clone());
            } else {
                add_blocker(window.clone(), wanted, again.clone(), 1, go_on.clone());
            }
            Ok(())
        })));
        if listed.is_err() { add_blocker(owner, wanted, addon, 1, more); }
    });
    if asked.is_err() { log("the shop window went before the ad blocker could be added"); }
}
#[cfg(not(windows))]
fn start_blocker(_app: &AppHandle, window: &tauri::WebviewWindow, _wanted: bool, url: Url) {
    Go { window: window.clone(), url, done: Arc::new(AtomicBool::new(false)) }.now("no add-ons here");
}

/// One of the three tries (item 10): 1 Core's own folder by its plain address; 2 a copy in Core's LOCALAPPDATA folder;
/// 3 that copy once more, a few seconds later. After the third, the shop opens without it.
#[cfg(windows)]
fn add_blocker(window: tauri::WebviewWindow, wanted: bool, addon: Addon, attempt: u8, go: Go) {
    match attempt {
        1 => { let folder = addon.resource.clone(); try_add(window, wanted, addon, 1, folder, go); }
        2 | 3 => {
            tauri::async_runtime::spawn(async move {
                if attempt == 3 { tokio::time::sleep(Duration::from_secs(3)).await; }
                let (from, local) = (addon.resource.clone(), addon.local.clone());
                let copied = tauri::async_runtime::spawn_blocking(move || {
                    let local = local.ok_or_else(|| "LOCALAPPDATA isn't set".to_owned())?;
                    copy_addon(&from, &local).map_err(|error| error.to_string())
                }).await.map_err(|error| error.to_string()).and_then(|copied| copied);
                match copied {
                    Ok(folder) => try_add(window, wanted, addon, attempt, folder, go),
                    Err(error) => {
                        log(&format!("ad blocker: try {attempt} of 3: couldn't copy it into Core's own folder ({error})"));
                        add_blocker(window, wanted, addon, attempt + 1, go);
                    }
                }
            });
        }
        _ => {
            log("ad blocker: not loaded after three tries; ads aren't blocked in this window (cookie prompts are still answered)");
            go.now("the ad blocker didn't load");
        }
    }
}

#[cfg(windows)]
fn try_add(window: tauri::WebviewWindow, wanted: bool, addon: Addon, attempt: u8, folder: PathBuf, go: Go) {
    let raw = folder.to_string_lossy().into_owned();
    let path = plain_path(&raw);
    let place = if attempt == 1 { "Core's own folder" } else { "the copy in Core's LOCALAPPDATA folder" };
    let told = format!("try {attempt} of 3 ({place}, {} address {}; Tauri gave it {})", path_form(&path), shown_path(&path, &addon.roots), path_form(&raw));
    let owner = window.clone();
    let asked = window.with_webview(move |view| unsafe {
        use webview2_com::ProfileAddBrowserExtensionCompletedHandler;
        let Ok(core) = view.controller().CoreWebView2() else { go.now("no WebView2 page to add it to"); return };
        let Some(profile) = extension_profile(&core) else { go.now("no add-ons in this WebView2"); return };
        let page = core.clone();
        let (window, again, go_on, said) = (owner.clone(), addon.clone(), go.clone(), told.clone());
        let added = profile.AddBrowserExtension(&windows::core::HSTRING::from(path.as_str()), &ProfileAddBrowserExtensionCompletedHandler::create(Box::new(move |result, _| {
            match result {
                Ok(()) => {
                    log(&format!("ad blocker added on {said}"));
                    set_blocker(&page, wanted);
                    verify_blocker(&page, go_on.clone());
                }
                Err(error) => {
                    log(&format!("ad blocker: {said}: WebView2 answered {error}"));
                    add_blocker(window.clone(), wanted, again.clone(), attempt + 1, go_on.clone());
                }
            }
            Ok(())
        })));
        if let Err(error) = added {
            log(&format!("ad blocker: {told}: WebView2 refused it at once ({error})"));
            add_blocker(owner, wanted, addon, attempt + 1, go);
        }
    });
    if asked.is_err() { log("the shop window went before the ad blocker could be added"); }
}

/// Whether uBlock Origin Lite is in a list of the profile's add-ons, and whether it's on.
#[cfg(windows)]
unsafe fn blocker_state(list: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2BrowserExtensionList) -> Option<bool> {
    use webview2_com::take_pwstr;
    let mut count = 0u32;
    let _ = list.Count(&mut count);
    for n in 0..count {
        let Ok(extension) = list.GetValueAtIndex(n) else { continue };
        let mut name = windows::core::PWSTR::null();
        if extension.Name(&mut name).is_err() { continue; }
        if !take_pwstr(name).to_ascii_lowercase().contains("ublock") { continue; }
        let mut on = windows::core::BOOL::default();
        let _ = extension.IsEnabled(&mut on);
        return Some(on.as_bool());
    }
    None
}

/// Core 4.0.0 (item 10): checks that the ad blocker is there before the shop's page opens, says so in the log, then opens it.
#[cfg(windows)]
unsafe fn verify_blocker(core: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2, go: Go) {
    use webview2_com::ProfileGetBrowserExtensionsCompletedHandler;
    let Some(profile) = extension_profile(core) else { go.now("the ad blocker couldn't be checked"); return };
    let done = go.clone();
    let asked = profile.GetBrowserExtensions(&ProfileGetBrowserExtensionsCompletedHandler::create(Box::new(move |result, list| {
        match list.filter(|_| result.is_ok()).and_then(|list| blocker_state(&list)) {
            Some(true) => log("ad blocker running (uBlock Origin Lite), checked before the shop opened"),
            Some(false) => log("ad blocker in place, off for this site (his choice in X)"),
            None => log("ad blocker: WebView2 doesn't list it after adding it; ads may not be blocked"),
        }
        done.now("the ad blocker is checked");
        Ok(())
    })));
    if asked.is_err() { go.now("the ad blocker couldn't be checked"); }
}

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
                    Ok(()) => {
                        log(if wanted { "ad blocker on for this site" } else { "ad blocker off for this site" });
                        // Core 4.0.0: the blank page Core starts on needs no reload.
                        let mut source = windows::core::PWSTR::null();
                        let _ = page.Source(&mut source);
                        if webview2_com::take_pwstr(source).starts_with("https:") { let _ = page.Reload(); }
                    }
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
        // Core 4.0.0 (drawing 69): 1 The game, 2 Basket, 3 Pay, 4 Your key; a sign-in keeps the step it's on.
        assert_eq!(step("https://shop.example/account/login?next=/cart"), None);
        assert_eq!(step("https://shop.example/cart"), Some(2));
        assert_eq!(step("https://shop.example/basket/view"), Some(2));
        assert_eq!(step("https://shop.example/checkout/payment"), Some(3));
        assert_eq!(step("https://shop.example/checkout/thank-you"), Some(4));
        assert_eq!(step("https://shop.example/game/tide-runner"), None);
        assert_eq!(step("https://shop.example/portal-2-complete-edition"), None);
        assert_eq!(step("https://shop.example/checkout/complete"), Some(4));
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
        // Core 4.0.0
        assert_eq!(page_ask("core-shop:abc:find:one:https://www.gamebillet.com/x", "abc"), Some(PageAsk::Find("one:https://www.gamebillet.com/x".into())));
        assert_eq!(page_ask("core-shop:zzz:find:none", "abc"), None);
        assert_eq!(page_ask("core-shop:abc:say:to-buy", "abc"), Some(PageAsk::Say("to-buy")));
        assert_eq!(page_ask("core-shop:abc:say:buy-it", "abc"), None);
        assert_eq!(page_ask("core-shop:abc:hid:2", "abc"), Some(PageAsk::Hid(2)));
        assert_eq!(page_ask("core-shop:abc:hid:x", "abc"), None);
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

    #[test]
    fn the_ad_blocker_is_added_by_its_plain_address_and_the_log_names_the_form() {
        // Core 4.0.0 (item 10): Tauri's resource_dir() comes with the \\?\ prefix on Windows.
        assert_eq!(plain_path(r"\\?\C:\Program Files\Core\ShopAddons\uBOLite"), r"C:\Program Files\Core\ShopAddons\uBOLite");
        assert_eq!(plain_path(r"\\?\UNC\server\share\uBOLite"), r"\\server\share\uBOLite");
        assert_eq!(plain_path(r"C:\Core\uBOLite"), r"C:\Core\uBOLite");
        assert_eq!(path_form(r"\\?\C:\Core"), r"with the \\?\ prefix");
        assert_eq!(path_form(r"C:\Core"), "plain");
        assert_eq!(path_form(r"\\server\share"), "a network path");
        let roots = vec![(r"C:\Users\someone\AppData\Local".to_owned(), "%LOCALAPPDATA%".to_owned())];
        assert_eq!(shown_path(r"C:\Users\Someone\AppData\Local\Core\ShopAddons\uBOLite-1", &roots), r"%LOCALAPPDATA%\Core\ShopAddons\uBOLite-1");
        assert_eq!(shown_path(r"D:\Other", &roots), r"D:\Other");
    }

    #[test]
    fn the_copy_in_localappdata_leaves_out_names_starting_with_an_underscore_but_locales() {
        assert!(copied("manifest.json") && copied("js") && copied("_locales"));
        assert!(!copied("_metadata") && !copied("_x.js"));
        let scratch = std::env::temp_dir().join(format!("core-ubol-test-{}-{}", std::process::id(), new_token()));
        let from = scratch.join("from");
        let local = scratch.join("local");
        std::fs::create_dir_all(from.join("_metadata")).unwrap();
        std::fs::create_dir_all(from.join("_locales").join("en")).unwrap();
        std::fs::create_dir_all(from.join("js")).unwrap();
        std::fs::write(from.join("manifest.json"), r#"{"manifest_version":3,"version":"2026.1228.1533"}"#).unwrap();
        std::fs::write(from.join("_metadata").join("verified_contents.json"), "{}").unwrap();
        std::fs::write(from.join("_locales").join("en").join("messages.json"), "{}").unwrap();
        std::fs::write(from.join("js").join("a.js"), "1").unwrap();
        let copy = copy_addon(&from, &local).unwrap();
        assert_eq!(copy, local.join("Core").join("ShopAddons").join("uBOLite-2026.1228.1533"));
        assert!(copy.join("manifest.json").is_file() && copy.join("js").join("a.js").is_file());
        assert!(copy.join("_locales").join("en").join("messages.json").is_file());
        assert!(!copy.join("_metadata").exists());
        // Once per version: the copy already there is used as it is.
        assert_eq!(copy_addon(&from, &local).unwrap(), copy);
        let _ = std::fs::remove_dir_all(&scratch);
    }

    #[test]
    fn l2_and_r2_arrive_as_the_volume_commands() {
        assert_eq!(volume_jump(9 << 16), Some(-1));
        assert_eq!(volume_jump(10 << 16), Some(1));
        assert_eq!(volume_jump((0x8000 | 10) << 16), Some(1));
        assert_eq!(volume_jump(8 << 16), None);
    }

    #[test]
    fn the_page_he_left_comes_back_for_the_same_game_only() {
        let place = Place { game: "Tide Runner II".into(), url: "https://www.gamebillet.com/cart".into(), at: 1_000_000 };
        assert_eq!(place_of(&place, "tide runner ii\u{2122}", 1_000_100).as_deref(), Some("https://www.gamebillet.com/cart"));
        assert_eq!(place_of(&place, "Tide Runner", 1_000_100), None);
        assert_eq!(place_of(&place, "Tide Runner II", 1_000_000 + 8 * 86_400), None);
        assert_eq!(place_of(&Place { url: String::new(), ..place.clone() }, "Tide Runner II", 1_000_100), None);
        let keeps_url = |url: &str| keeps(&Url::parse(url).unwrap());
        assert!(keeps_url("https://www.gamebillet.com/cart"));
        assert!(keeps_url("https://www.gamebillet.com/tide-runner-ii"));
        assert!(!keeps_url("https://www.gamebillet.com/account/login"));
        assert!(!keeps_url("https://www.gamebillet.com/checkout/thank-you"));
        assert!(!keeps_url("https://www.gamebillet.com/x?session=abc"));
        assert!(same_game("Portal 2", "PORTAL 2") && !same_game("", ""));
        let visit = Visit { game: "Tide Runner II".into(), detail: "Steam key \u{b7} 25% off".into(), price: "$44.99".into(),
            art: Some("javascript:x".into()), shop: "GameBillet".into() };
        let bar = visit.bar(1, "#E0314A");
        assert_eq!(bar["art"], serde_json::Value::Null);
        assert_eq!(bar["step"], 1);
        assert_eq!(bar["detail"], "Steam key \u{b7} 25% off");
    }
}
