//! Buy (Core 1.3.0, reworked in 1.4.0): the three ways to pay for a Steam store game, each on the seller's own
//! page. Core never fills in payment details and never signs in anywhere.
//!
//! - "Cheapest • <shop>": an official shop that sells Steam keys (keyshops.rs), the game's page there, from
//!   IsThereAnyDeal's link, CheapShark's (Core 2.0.0, no key needed) or gg.deals' (ggdeals_page.rs), in its own Edge app window, opened and adopted like a
//!   website on the Apps tab (launcher::open_site_window). Edge's profile keeps Vonn's sign-ins at the shops.
//! - "Steam": the game in Steam's own store in Big Picture. While Core can see Steam's pages (Steam's UI connection,
//!   the same one Core uses for downloads), it watches for the store to close, as when Vonn backs out or finishes
//!   buying, and then closes Big Picture (if Core opened it) and comes back in front. Without that connection, or
//!   if Big Picture doesn't come up, the game's page opens in Core's own signed-in store window (store_window.rs).
//! - "Key Site • <site>": the key site's page for the game, where gg.deals' link leads, in an Edge app window; when
//!   gg.deals' page couldn't be read, the key site's own search page (Core 2.0.0: never gg.deals itself).
//! - After a key site or the cheapest store, Steam's "Activate a product" with the key filled in, in Core's own
//!   store window (store_window::register_key).
//!
//! The frontend only names the way and the shop; the addresses stay here.

use tauri::AppHandle;
#[cfg(windows)]
use std::time::{Duration, Instant};
#[cfg(windows)]
use tauri::Emitter;

/// What Buy asks Edge to show.
#[derive(Debug, PartialEq)]
pub enum Shop { Store, Keys }

impl Shop {
    pub fn parse(which: &str) -> Option<Self> {
        match which { "store" => Some(Shop::Store), "keys" => Some(Shop::Keys), _ => None }
    }
}

/// Core 2.0.0 (1.4.0 tour): Core never opens gg.deals, IsThereAnyDeal or a tracker in Edge, only the shop's own page.
/// Where a price service's link leads is found here first:
/// - IsThereAnyDeal's link: followed here, step by step, to the shop.
/// - gg.deals' /redirect/ link: found in gg.deals' hidden window when its page was read (ggdeals_page.rs); a tracker
///   in front of the shop is then followed here (never back to gg.deals).
/// - CheapShark's deal link: CheapShark asks apps to send people through it and blocks automated visits, so Edge
///   opens it and arrives at the shop (the one price service address Edge is given).
/// Anything that doesn't land on the named shop's own page gives way to that shop's search page for the game.
static FOLLOW: std::sync::LazyLock<reqwest::Client> = std::sync::LazyLock::new(|| reqwest::Client::builder()
    .timeout(std::time::Duration::from_secs(8)).user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Core")
    .redirect(reqwest::redirect::Policy::custom(|attempt| {
        let host = attempt.url().host_str().unwrap_or_default().to_ascii_lowercase();
        // Never back through gg.deals (its check) or CheapShark (it asks not to be visited automatically).
        if attempt.previous().len() >= 8 || ["gg.deals", "cheapshark.com"].iter().any(|own| host == *own || host.ends_with(&format!(".{own}"))) {
            attempt.stop()
        } else if attempt.url().scheme() != "https" { attempt.stop() } else { attempt.follow() }
    }))
    .build().unwrap_or_default());

/// Where a link ends up after its redirects (only the address is kept; the page itself is never read).
async fn follow(url: &str) -> Option<String> {
    let response = FOLLOW.get(url).send().await.ok()?;
    let landed = response.url().to_string();
    drop(response);
    Some(landed)
}

/// The shop's own page for `link` when it is one, or after following it; None otherwise.
async fn own_page(link: Option<String>, shop: &str) -> Option<String> {
    let link = link?;
    if super::keyshops::shop_page(&link, shop) { return Some(link); }
    let landed = follow(&link).await?;
    super::keyshops::shop_page(&landed, shop).then_some(landed)
}

/// CheapShark's deal link, exactly as CheapShark gives it (https://www.cheapshark.com/redirect?dealID=…).
fn cheapshark_link(url: &str) -> bool {
    tauri::Url::parse(url).is_ok_and(|url| url.scheme() == "https" && url.host_str() == Some("www.cheapshark.com")
        && url.path() == "/redirect" && url.query_pairs().count() == 1 && url.query_pairs().all(|(key, _)| key == "dealID"))
}

/// The address Edge opens for the chosen way, and the shop's name for the log.
async fn shop_url(appid: u32, shop: &Shop, name: Option<&str>, title: Option<&str>) -> Option<(String, String)> {
    match shop {
        Shop::Store => {
            // The shop Buy showed, or the cheapest one Core knows.
            let itad = super::itad::kept(appid).map(|prices| prices.stores).unwrap_or_default();
            let cheap = super::cheapshark::kept(appid).map(|prices| prices.stores).unwrap_or_default();
            let page = super::ggdeals_page::kept(appid).map(|offers| offers.official).unwrap_or_default();
            let name: String = match name {
                Some(name) => name.to_string(),
                None => itad.first().map(|deal| deal.shop.clone()).or_else(|| cheap.first().map(|deal| deal.shop.clone()))
                    .or_else(|| page.first().map(|offer| offer.shop.clone()))?,
            };
            super::keyshops::steam_key_store(&name)?;
            let named = |list: &[super::itad::Deal]| list.iter().find(|deal| deal.shop.eq_ignore_ascii_case(&name)).and_then(|deal| deal.url.clone());
            if let Some(url) = own_page(named(&itad), &name).await { return Some((url, name)); }
            if let Some(url) = named(&cheap).filter(|url| cheapshark_link(url)) { return Some((url, name)); }
            if let Some(url) = own_page(super::ggdeals_page::shop_link(appid, false, &name), &name).await { return Some((url, name)); }
            super::keyshops::shop_search(&name, title).map(|url| (url, name))
        }
        Shop::Keys => {
            // The key site gg.deals named; with none (its page couldn't be read), Core's usual key site's search.
            let name = name.filter(|name| !name.eq_ignore_ascii_case("gg.deals")).map(str::to_string)
                .unwrap_or_else(|| super::keyshops::DEFAULT_KEY_SITE.to_string());
            if let Some(url) = own_page(super::ggdeals_page::shop_link(appid, true, &name), &name).await { return Some((url, name)); }
            super::keyshops::shop_search(&name, title).map(|url| (url, name))
        }
    }
}

pub async fn open_shop(app: AppHandle, appid: u32, shop: Shop, name: Option<String>, title: Option<String>) -> Result<(), String> {
    let name: Option<String> = name.map(|name| name.chars().take(40).collect());
    let title: Option<String> = title.map(|title| title.chars().take(120).collect());
    let (url, shown) = shop_url(appid, &shop, name.as_deref(), title.as_deref()).await.ok_or("Core has no page for that shop yet")?;
    let id = format!("core-buy:{}:{appid}", if shop == Shop::Keys { "keys" } else { "store" });
    let host = tauri::Url::parse(&url).ok().and_then(|url| url.host_str().map(str::to_string)).unwrap_or_default();
    crate::log::info(&format!("[core] buy: {} page for app {appid} ({shown}, {host}) in Edge", if shop == Shop::Keys { "key site" } else { "store" }));
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || crate::launcher::open_site_window(&app, &url, id))
            .await.map_err(|error| error.to_string())?
    }
    #[cfg(not(windows))]
    { let _ = (app, url, id); Err("Only on Windows".into()) }
}

/// Steam Big Picture's window, by its title.
#[cfg(windows)]
fn big_picture_open() -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowW, IsWindowVisible};
    ["Steam Big Picture Mode", "Steam Big Picture"].iter().any(|title| {
        let title: Vec<u16> = title.encode_utf16().chain(std::iter::once(0)).collect();
        let hwnd = unsafe { FindWindowW(std::ptr::null(), title.as_ptr()) };
        !hwnd.is_null() && unsafe { IsWindowVisible(hwnd) } != 0
    })
}

/// Steam's store and checkout pages open in Steam right now, as Steam's UI connection lists them. None when
/// Core can't see Steam's pages (the connection is off, or the port isn't Steam's own).
#[cfg(windows)]
async fn store_pages() -> Option<usize> {
    if !crate::steam_update_client::available() { return None; }
    let client = reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(2)).build().ok()?;
    let targets: Vec<serde_json::Value> = client.get("http://127.0.0.1:8080/json/list").send().await.ok()?
        .error_for_status().ok()?.json().await.ok()?;
    Some(targets.iter().filter(|target| target["type"].as_str() == Some("page"))
        .filter_map(|target| tauri::Url::parse(target["url"].as_str()?).ok())
        .filter(|url| matches!(url.host_str(), Some("store.steampowered.com" | "checkout.steampowered.com")))
        .count())
}

/// Waits for Steam's store to close (Vonn backed out or finished buying), then brings Core back: Big Picture
/// closes if Core opened it, Core comes to the front, and "core-buy-back" tells the frontend to look for the game.
#[cfg(windows)]
fn watch_store(app: AppHandle, appid: u32, close_big_picture: bool) {
    tauri::async_runtime::spawn(async move {
        let log = |text: &str| crate::log::info(&format!("[core] buy: {text}"));
        let start = Instant::now();
        let mut seen = false;
        while start.elapsed() < Duration::from_secs(30) {
            if store_pages().await.unwrap_or(0) > 0 { seen = true; break; }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
        if !seen { log("Steam's store page wasn't seen; Big Picture stays as you leave it"); return; }
        log("watching Steam's store");
        let mut gone = 0;
        while start.elapsed() < Duration::from_secs(60 * 60) {
            tokio::time::sleep(Duration::from_secs(1)).await;
            match store_pages().await {
                Some(0) | None => gone += 1,
                Some(_) => gone = 0,
            }
            // Three quiet seconds: the store has closed rather than moved between its pages.
            if gone >= 3 { break; }
        }
        log(&format!("Steam's store closed; back to Core{}", if close_big_picture { " (closing Big Picture)" } else { "" }));
        if close_big_picture { let _ = crate::launcher::open_external("steam://close/bigpicture"); }
        tokio::time::sleep(Duration::from_millis(600)).await;
        crate::launcher::to_front(&app);
        let _ = app.emit("core-buy-back", appid);
    });
}

/// Buy › Steam. Answers where it went: "bigpicture" (watched, Core comes back by itself) or "window" (Core's own
/// store window; closing it brings Core back).
pub async fn steam_store(app: AppHandle, appid: u32) -> Result<&'static str, String> {
    #[cfg(windows)]
    {
        // Core can only bring itself back from Big Picture if it can see Steam's pages.
        if !crate::steam_update_client::available() {
            crate::log::info("[core] buy: Steam's UI connection is off; Steam's page opens in Core's store window");
            super::store_window::open(&app, appid, false)?;
            return Ok("window");
        }
        let was_open = big_picture_open();
        if !was_open {
            crate::log::info("[core] buy: opening Big Picture");
            crate::launcher::open_external_window(app.clone(), "steam://open/bigpicture".into()).await?;
            let mut up = false;
            for _ in 0..40 {
                if big_picture_open() { up = true; break; }
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
            if !up {
                crate::log::info("[core] buy: Big Picture didn't come up; Steam's page opens in Core's store window");
                super::store_window::open(&app, appid, false)?;
                return Ok("window");
            }
            // Big Picture takes its first link once its own home has drawn.
            tokio::time::sleep(Duration::from_millis(1500)).await;
        }
        crate::log::info(&format!("[core] buy: Steam's store page for app {appid}"));
        crate::launcher::open_external_window(app.clone(), format!("steam://store/{appid}")).await?;
        watch_store(app, appid, !was_open);
        Ok("bigpicture")
    }
    #[cfg(not(windows))]
    {
        let _ = (app, appid);
        Err("Only on Windows".into())
    }
}

/// Steam's "Activate a product" in Core's own store window, with the key filled in when the frontend found one
/// on the clipboard. The key is never kept or logged.
pub fn activate(app: &AppHandle, key: Option<String>) -> Result<(), String> {
    let key = key.map(|key| key.trim().to_ascii_uppercase()).filter(|key| !key.is_empty());
    super::store_window::register_key(app, key.as_deref())
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_cheapsharks_own_deal_link_goes_to_edge() {
        assert!(super::cheapshark_link("https://www.cheapshark.com/redirect?dealID=abc%3D"));
        assert!(!super::cheapshark_link("https://www.cheapshark.com/redirect?dealID=a&to=https://evil.example"));
        assert!(!super::cheapshark_link("http://www.cheapshark.com/redirect?dealID=a"));
        assert!(!super::cheapshark_link("https://www.cheapshark.com/api/1.0/games"));
        assert!(!super::cheapshark_link("https://gg.deals/redirect/1/"));
        assert_eq!(super::Shop::parse("keys"), Some(super::Shop::Keys));
    }
}
