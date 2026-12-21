//! gg.deals' page for a game, read the way a person sees it (Core 1.4.0, signed off 20 Dec): gg.deals' free API
//! gives only the cheapest key price, with no shop name, link or fees, so Buy reads the game's page in a hidden
//! Core window instead: each official shop and each key site, with its price and gg.deals' link to it.
//!
//! - Only with Vonn's gg.deals key set (the API names the page; ggdeals.rs). Nothing is typed, clicked or signed
//!   in to: the window loads the page, Core reads the two lists from `document`, and the window closes, within
//!   20 seconds whatever happens. A bot check ("Just a moment…") ends the read; Buy keeps the API's price.
//! - Official shops are kept only when they sell Steam keys, key sites get Core's fee estimates (keyshops.rs).
//! - Links stay here; the frontend only gets names and prices. Core 2.0.0: Buy never opens gg.deals' links; where each
//!   leads is found in the same hidden window with the navigation blocked (resolve_links), and Buy opens the shop.
//! - Answers are kept 30 minutes per game. Only the shop's host is ever logged.

use serde::Serialize;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "core-ggdeals-page";
const KEEP: Duration = Duration::from_secs(30 * 60);
const LIMIT: Duration = Duration::from_secs(20);
static GATE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Clone, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ShopOffer {
    /// Core's name for the shop.
    pub shop: String,
    /// The price on gg.deals, as the page writes it.
    pub price: String,
    pub amount: f64,
    /// Key sites: the price with Core's fee estimate, and the fees alone ("~$1.87"); `fees_known` is false for a
    /// site Core's table doesn't list (its total is the bare price).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_amount: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fees: Option<String>,
    pub fees_known: bool,
    /// gg.deals' link to the shop's page for the game; never sent to the frontend, and never opened in Edge.
    #[serde(skip)]
    pub url: String,
    /// Core 2.0.0: where that link leads (the shop's own address, or a tracker before it), read in the hidden window
    /// with the navigation blocked. Buy opens only a shop's own page (buy.rs).
    #[serde(skip)]
    pub shop_url: Option<String>,
}

#[derive(Clone, Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PageOffers {
    /// Official shops that sell Steam keys, cheapest first.
    pub official: Vec<ShopOffer>,
    /// Key sites, cheapest total (fees included) first.
    pub keys: Vec<ShopOffer>,
}

static CACHE: LazyLock<Mutex<HashMap<u32, (Instant, PageOffers)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
/// Core 2.0.0: the first address off gg.deals that the hidden window tried to open (blocked), while resolving a link.
static CAUGHT: Mutex<Option<String>> = Mutex::new(None);

/// Notes an address off gg.deals that the window was asked to open; the navigation itself never happens.
fn catch(url: &Url) {
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() { return; }
    let mut caught = CAUGHT.lock().unwrap_or_else(|e| e.into_inner());
    if caught.is_none() { *caught = Some(url.as_str().chars().take(2048).collect()); }
}

/// The two lists as the page shows them. gg.deals marks each deal row with its shop's name; the reader falls back
/// to the shop's logo text and to rows by class, so a small change in their markup doesn't empty the lists.
const READ: &str = r##"(() => {
  const title = document.title || "";
  const blocked = /^(just a moment|attention required|verifying|please wait|checking your browser)/i.test(title)
    || !!document.querySelector("#challenge-form, #cf-challenge-running, .cf-turnstile");
  const ready = document.readyState === "complete" && !blocked;
  const first = (selectors) => { for (const s of selectors) { const el = document.querySelector(s); if (el) return el; } return null; };
  const official = first(["#official-stores", "[id*='official-stores']", "[id*='officialStores']"]);
  const keys = first(["#keyshops", "[id*='keyshop']", "[id*='keyShops']"]);
  const priceOf = (node) => {
    for (const c of node.querySelectorAll(".price-inner, .game-price-current, .numeric, [class*='price']")) {
      const text = (c.textContent || "").replace(/\s+/g, " ").trim();
      if (/\d/.test(text) && text.length < 24 && !/%/.test(text)) return text;
    }
    return null;
  };
  const shopOf = (node) => node.getAttribute("data-shop-name")
    || node.querySelector("[data-shop-name]")?.getAttribute("data-shop-name")
    || node.querySelector(".shop-image img[alt], img[alt]")?.getAttribute("alt")
    || (node.querySelector(".shop-name, [class*='shop-name']")?.textContent || "").trim() || null;
  const linkOf = (node) => {
    const a = node.querySelector("a[href*='/redirect/']") || node.querySelector("a.full-link[href]");
    return a ? a.href : null;
  };
  const rows = (root) => {
    if (!root) return [];
    let nodes = [...root.querySelectorAll("[data-shop-name]")];
    if (!nodes.length) nodes = [...root.querySelectorAll(".game-item, .similar-deal-item, .deal-list-item, [class*='deal-item']")];
    nodes = nodes.filter((node) => !nodes.some((other) => other !== node && other.contains(node)));
    return nodes.slice(0, 40).map((node) => ({ shop: shopOf(node), price: priceOf(node), url: linkOf(node) }))
      .filter((row) => row.shop && row.price && row.url);
  };
  return { ready, blocked, found: !!(official || keys), official: rows(official), keys: rows(keys) };
})()"##;

/// gg.deals' own pages only (its redirect links included).
fn ggdeals_link(url: &str) -> bool {
    Url::parse(url).is_ok_and(|url| url.scheme() == "https" && url.username().is_empty() && url.password().is_none()
        && url.host_str().is_some_and(|host| host == "gg.deals" || host.ends_with(".gg.deals")))
}

/// The rows of one list, as Core shows them.
fn offers(rows: &serde_json::Value, key_sites: bool) -> Vec<ShopOffer> {
    let mut list: Vec<ShopOffer> = rows.as_array().into_iter().flatten().filter_map(|row| {
        let name = row["shop"].as_str()?.trim();
        let price: String = row["price"].as_str()?.trim().chars().take(24).collect();
        let url = row["url"].as_str().filter(|url| ggdeals_link(url))?.to_string();
        let amount = super::keyshops::amount_of(&price)?;
        if key_sites {
            let (total, fees, known) = super::keyshops::with_fees(name, amount);
            Some(ShopOffer {
                shop: super::keyshops::key_site_name(name), total: Some(super::keyshops::like(&price, total)), total_amount: Some(total),
                fees: (fees > 0.0).then(|| format!("~{}", super::keyshops::like(&price, fees))), fees_known: known, price, amount, url, shop_url: None,
            })
        } else {
            let shop = super::keyshops::steam_key_store(name)?.to_string();
            Some(ShopOffer { shop, price, amount, total: None, total_amount: None, fees: None, fees_known: true, url, shop_url: None })
        }
    }).collect();
    list.sort_by(|a, b| a.total_amount.unwrap_or(a.amount).total_cmp(&b.total_amount.unwrap_or(b.amount)));
    let mut seen = std::collections::HashSet::new();
    list.retain(|offer| seen.insert(offer.shop.to_lowercase()));
    list.truncate(12);
    list
}

/// The window is never shown, never focused and never listed, as news_article.rs's reader: Core keeps the
/// foreground and the pad.
fn hidden_window(app: &AppHandle, url: Url) -> Result<tauri::WebviewWindow, String> {
    if let Some(stale) = app.get_webview_window(LABEL) { let _ = stale.destroy(); }
    let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(url))
        .title("Core").visible(false).focused(false).skip_taskbar(true).decorations(false).shadow(false)
        .resizable(false).minimizable(false).maximizable(false).closable(false).always_on_bottom(true)
        .position(-32000.0, -32000.0).inner_size(1280.0, 900.0).devtools(false)
        .data_directory(crate::paths::get().webview("core-ggdeals"))
        .on_navigation(|url| {
            if url.scheme() == "https" && ggdeals_link(url.as_str()) { return true; }
            catch(url);
            false
        })
        .on_new_window(|url, _| { catch(&url); NewWindowResponse::Deny });
    if let Some(args) = crate::login_window::browser_args(app) { builder = builder.additional_browser_args(args); }
    let window = builder.build().map_err(|error| format!("WebView2 couldn't make the window: {error}"))?;
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = window.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW};
        unsafe {
            let style = GetWindowLongPtrW(hwnd.0, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd.0, GWL_EXSTYLE, (style & !(WS_EX_APPWINDOW as isize)) | (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) as isize);
        }
    }
    #[cfg(target_os = "windows")]
    {
        use windows::core::Interface;
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_8;
        let _ = window.with_webview(|view| unsafe {
            // Lays the page out inside the hidden window (the lists draw once scrolled into the layout), never heard.
            let _ = view.controller().SetIsVisible(true);
            if let Ok(audio) = view.controller().CoreWebView2().and_then(|core| core.cast::<ICoreWebView2_8>()) {
                let _ = audio.SetIsMuted(true);
            }
        });
    }
    Ok(window)
}

/// Destroys the window however the read ends.
struct Closing(tauri::WebviewWindow);
impl Drop for Closing {
    fn drop(&mut self) { let _ = self.0.destroy(); }
}

async fn read(window: &tauri::WebviewWindow) -> Option<serde_json::Value> {
    let (send, mut recv) = tokio::sync::mpsc::channel(1);
    window.eval_with_callback(READ, move |answer| { let _ = send.try_send(serde_json::from_str::<serde_json::Value>(&answer).ok()); }).ok()?;
    tokio::time::timeout(Duration::from_secs(3), recv.recv()).await.ok()??.filter(serde_json::Value::is_object)
}

fn log(text: &str) { crate::log::info(&format!("[core] gg.deals page: {text}")); }

/// Every shop on gg.deals' page for a Steam app. Ok(None) without a gg.deals key or a page for the game.
pub async fn offers_for(app: &AppHandle, appid: u32, country: &str) -> Result<Option<PageOffers>, String> {
    if let Some((at, kept)) = CACHE.lock().ok().and_then(|cache| cache.get(&appid).cloned()) {
        if at.elapsed() < KEEP { return Ok(Some(kept)); }
    }
    // Only while the key is set (its value stays in Credential Manager; only whether it's there matters here).
    if super::vault::get("ggdeals-key").is_none() { return Ok(None); }
    let page = match super::ggdeals::kept(appid) {
        Some(prices) => prices.url,
        None => super::ggdeals::prices(appid, country).await?.and_then(|prices| prices.url),
    };
    let Some(page) = page.filter(|url| ggdeals_link(url)) else { return Ok(None) };
    let url = Url::parse(&page).map_err(|error| error.to_string())?;
    let _gate = GATE.lock().await;
    log(&format!("reading app {appid}"));
    let closing = Closing(hidden_window(app, url)?);
    let started = Instant::now();
    let mut last: Option<PageOffers> = None;
    let mut ready_at: Option<Instant> = None;
    let found = loop {
        tokio::time::sleep(Duration::from_millis(500)).await;
        if started.elapsed() > LIMIT { break last.filter(|offers| !offers.official.is_empty() || !offers.keys.is_empty()); }
        let Some(state) = read(&closing.0).await else { continue };
        if state["blocked"].as_bool() == Some(true) && started.elapsed() > Duration::from_secs(8) {
            log("gg.deals showed a check; keeping its API price");
            break None;
        }
        if state["ready"].as_bool() != Some(true) { continue; }
        let ready = *ready_at.get_or_insert_with(Instant::now);
        let now = PageOffers { official: offers(&state["official"], false), keys: offers(&state["keys"], true) };
        let any = !now.official.is_empty() || !now.keys.is_empty();
        // Settled: the same lists twice in a row, or a loaded page that still shows none after 4 seconds.
        if any && last.as_ref() == Some(&now) { break Some(now); }
        if !any && ready.elapsed() > Duration::from_secs(4) {
            log(if state["found"].as_bool() == Some(true) { "the page lists no shops for it" } else { "the page's lists weren't found" });
            break Some(PageOffers::default());
        }
        last = Some(now);
    };
    let found = match found {
        Some(mut found) => { resolve_links(&closing.0, &mut found).await; Some(found) }
        None => None,
    };
    drop(closing);
    let Some(found) = found else { return Ok(None) };
    log(&format!("{} official, {} key sites ({} shop pages found)", found.official.len(), found.keys.len(),
        found.official.iter().chain(&found.keys).filter(|offer| offer.shop_url.is_some()).count()));
    if let Ok(mut cache) = CACHE.lock() { cache.insert(appid, (Instant::now(), found.clone())); }
    Ok(Some(found))
}

/// Core 2.0.0: where each of gg.deals' /redirect/ links leads, for the shops Buy can show (the first three of each
/// list), in the same hidden window: Core opens the link, the window's navigation hook blocks the step off gg.deals
/// and keeps its address (catch), and Buy later opens that shop's own page, never gg.deals. A check or a slow link
/// just leaves that shop without an address (Buy then opens the shop's search page). At most 12 seconds in all.
async fn resolve_links(window: &tauri::WebviewWindow, found: &mut PageOffers) {
    let started = Instant::now();
    let offers = found.official.iter_mut().take(3).chain(found.keys.iter_mut().take(3));
    for offer in offers {
        if started.elapsed() > Duration::from_secs(12) { break; }
        let Ok(link) = Url::parse(&offer.url) else { continue };
        *CAUGHT.lock().unwrap_or_else(|e| e.into_inner()) = None;
        if window.navigate(link).is_err() { break; }
        let asked = Instant::now();
        let mut blocked = false;
        while asked.elapsed() < Duration::from_secs(5) {
            tokio::time::sleep(Duration::from_millis(150)).await;
            if CAUGHT.lock().unwrap_or_else(|e| e.into_inner()).is_some() { break; }
            // gg.deals put its check in front of the link: stop here, the lists stand without addresses.
            if asked.elapsed() > Duration::from_secs(2) && read(window).await.is_some_and(|state| state["blocked"].as_bool() == Some(true)) {
                blocked = true;
                break;
            }
        }
        if blocked { log("gg.deals showed a check while finding shop pages; Buy uses each shop's search"); break; }
        offer.shop_url = CAUGHT.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(host) = offer.shop_url.as_deref().and_then(|url| Url::parse(url).ok()).and_then(|url| url.host_str().map(str::to_string)) {
            log(&format!("{} leads to {host}", offer.shop));
        }
    }
}

/// Core 2.0.0: where gg.deals' link for a shop leads, from the last read (None when it wasn't found).
pub fn shop_link(appid: u32, key_sites: bool, shop: &str) -> Option<String> {
    let cache = CACHE.lock().ok()?;
    let (_, offers) = cache.get(&appid)?;
    let list = if key_sites { &offers.keys } else { &offers.official };
    list.iter().find(|offer| offer.shop.eq_ignore_ascii_case(shop)).and_then(|offer| offer.shop_url.clone())
}

/// The cheapest official Steam-key shop on the page, for Buy when IsThereAnyDeal isn't set up.
pub fn kept(appid: u32) -> Option<PageOffers> {
    CACHE.lock().ok()?.get(&appid).map(|(_, offers)| offers.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_official_shops_and_key_sites() {
        let official = serde_json::json!([
            {"shop": "Steam", "price": "$39.99", "url": "https://gg.deals/redirect/1/"},
            {"shop": "GreenManGaming", "price": "$23.99", "url": "https://gg.deals/redirect/2/"},
            {"shop": "Humble Store", "price": "$24.49", "url": "https://gg.deals/redirect/3/"},
            {"shop": "Fanatical", "price": "$24.99", "url": "https://evil.example/redirect/4/"}]);
        let list = offers(&official, false);
        assert_eq!(list.iter().map(|offer| offer.shop.as_str()).collect::<Vec<_>>(), ["Green Man Gaming", "Humble"]);
        let keys = serde_json::json!([
            {"shop": "Instant Gaming", "price": "$20.45", "url": "https://gg.deals/redirect/5/"},
            {"shop": "Eneba", "price": "$17.99", "url": "https://gg.deals/redirect/6/"}]);
        let list = offers(&keys, true);
        assert_eq!(list[0].shop, "Eneba");
        assert_eq!(list[0].total.as_deref(), Some("$19.88"));
        assert_eq!(list[0].fees.as_deref(), Some("~$1.89"));
        assert_eq!(list[1].shop, "Instant Gaming");
        assert_eq!(list[1].fees, None);
        assert!(!ggdeals_link("http://gg.deals/x"));
        assert!(!ggdeals_link("https://gg.deals.example.com/"));
    }
}
