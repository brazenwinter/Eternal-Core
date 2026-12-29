//! Buy (Core 1.3.0, reworked in 1.4.0 and 2.1.0): the ways to pay for a Steam store game, each on the seller's own
//! page. Core never fills in payment details and never signs in anywhere.
//!
//! - Core 3.2.0 (T1): Core's own shop address goes through shop_check.rs first: the search page where the shop answers it this
//!   build, else the shop's home page and a line in Core ("… wouldn't open its search, so here's its home page").
//! - "Cheapest • <shop>": an official shop that sells Steam keys (itad.rs, keyshops.rs). Core 2.1.0 opens
//!   IsThereAnyDeal's own deal link in its own Edge app window, opened and adopted like a website on the Apps tab
//!   (launcher::open_site_window). Core 3.1.0 (T1): without that link, the shop's own search page for the game from
//!   Core's shop list (keyshops.rs); CheapShark gives prices only, its redirect is never opened. Edge's profile keeps
//!   Vonn's sign-ins at the shops.
//! - "Steam": the game's (or DLC's, or bundle's) page in Core's own signed-in store window (store_window.rs). Core 2.5.0
//!   dropped Big Picture from Buy: Steam stays in the background and Core keeps the controller.
//! - "Xbox" (2.5.0): xbox.com's page in Core's own window, Edge as its fallback until tried on his PC.
//! - "Compare key sites" (Core 2.1.0, Vonn's call on 21 Dec): gg.deals' own page for the game, in an Edge app window,
//!   from the address gg.deals' API gives (its terms ask for exactly that), or gg.deals' search without a key.
//!   Core no longer reads gg.deals' pages or follows links past them.
//! - After a key site or the cheapest store, Steam's "Activate a product" with the key filled in, in Core's own
//!   store window (store_window::register_key).
//!
//! The frontend only names the way and the shop; the addresses stay here.

use tauri::AppHandle;

/// What Buy asks Edge to show.
#[derive(Debug, PartialEq)]
pub enum Shop { Store, Keys }

impl Shop {
    pub fn parse(which: &str) -> Option<Self> {
        match which { "store" => Some(Shop::Store), "keys" => Some(Shop::Keys), _ => None }
    }
}

fn https_host(url: &str) -> Option<String> {
    let url = tauri::Url::parse(url).ok()?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() || url.port().is_some() { return None; }
    url.host_str().map(str::to_ascii_lowercase)
}

fn on(host: &str, domain: &str) -> bool { host == domain || host.ends_with(&format!(".{domain}")) }

/// IsThereAnyDeal's deal link (its own redirect to the shop), or a link straight to the named shop's page.
fn itad_link(url: &str, shop: &str) -> bool {
    https_host(url).is_some_and(|host| on(&host, "itad.link") || on(&host, "isthereanydeal.com")) || super::keyshops::shop_page(url, shop)
}

/// A page on gg.deals itself (never a gg.deals redirect onward to a shop).
fn ggdeals_page(url: &str) -> bool {
    tauri::Url::parse(url).is_ok_and(|parsed| https_host(url).as_deref() == Some("gg.deals") && !parsed.path().starts_with("/redirect"))
}

/// gg.deals' search for a game, when its API key isn't set (or gg.deals didn't know the game).
fn ggdeals_search(title: Option<&str>) -> String {
    let mut url = tauri::Url::parse("https://gg.deals/search/").expect("a fixed address");
    let title: String = title.unwrap_or_default().replace(['\u{2122}', '\u{00AE}', '\u{00A9}'], "").split_whitespace().collect::<Vec<_>>().join(" ");
    if !title.is_empty() { url.query_pairs_mut().append_pair("title", &title.chars().take(80).collect::<String>()); }
    url.to_string()
}

/// The address Edge opens for the chosen way, the shop's name for the log, and whether it is Core's own address from its
/// shop list (Core 3.2.0: those go through the shop check; IsThereAnyDeal's deal links are opened as given).
fn shop_url(appid: u32, shop: &Shop, name: Option<&str>, title: Option<&str>) -> Option<(String, String, bool)> {
    match shop {
        Shop::Store => {
            // The shop Buy showed, or the cheapest one Core knows.
            let itad = super::itad::kept(appid).map(|prices| prices.stores).unwrap_or_default();
            let cheap = super::cheapshark::kept(appid).map(|prices| prices.stores).unwrap_or_default();
            let name: String = match name {
                Some(name) => name.to_string(),
                None => itad.first().map(|deal| deal.shop.clone()).or_else(|| cheap.first().map(|deal| deal.shop.clone()))?,
            };
            let named = |list: &[super::itad::Deal]| list.iter().find(|deal| deal.shop.eq_ignore_ascii_case(&name)).and_then(|deal| deal.url.clone());
            if let Some(url) = named(&itad).filter(|url| itad_link(url, &name)) { return Some((url, name, false)); }
            // Core 3.1.0 (T1): CheapShark is for prices only. Its redirect was refused by Cloudflare on the 3.0.0 tour
            // ("Access denied" for Fanatical), so Core opens the shop's own page from its own shop list instead.
            super::keyshops::steam_key_store(&name)?;
            super::keyshops::shop_search(&name, title).map(|url| (url, name, true))
        }
        Shop::Keys => {
            let page = super::ggdeals::kept(appid).and_then(|prices| prices.url).filter(|url| ggdeals_page(url));
            Some((page.unwrap_or_else(|| ggdeals_search(title)), "gg.deals".to_string(), false))
        }
    }
}

pub async fn open_shop(app: AppHandle, appid: u32, shop: Shop, name: Option<String>, title: Option<String>, price: Option<String>) -> Result<(), String> {
    let name: Option<String> = name.map(|name| name.chars().take(40).collect());
    let title: Option<String> = title.map(|title| title.chars().take(120).collect());
    let (mut url, shown, own) = shop_url(appid, &shop, name.as_deref(), title.as_deref()).ok_or("Core has no page for that shop yet")?;
    // Core 3.2.0 (T1): Core's own address for a shop (not IsThereAnyDeal's link) goes through the shop check: the search page
    // where the shop answers it, else its home page with a line in Core.
    if shop == Shop::Store && own {
        if let Some((checked, line)) = super::shop_check::pick(&app, &shown, title.as_deref()).await {
            url = checked;
            if let Some(line) = line {
                crate::log::info(&format!("[core:store] buy: {shown} refused its search this build; opening its home page"));
                use tauri::Emitter;
                let _ = app.emit_to("main", "core-buy-note", line);
            }
        }
    }
    let id = format!("core-buy:{}:{appid}", if shop == Shop::Keys { "keys" } else { "store" });
    let host = tauri::Url::parse(&url).ok().and_then(|url| url.host_str().map(str::to_string)).unwrap_or_default();
    // Core 3.2.0 (T1): the path too (never the query), so the log shows which address was opened.
    let path = tauri::Url::parse(&url).ok().map(|url| url.path().to_owned()).unwrap_or_default();
    crate::log::info(&format!("[core] buy: {} page for app {appid} ({shown}, {host}{path})", if shop == Shop::Keys { "gg.deals" } else { "store" }));
    if shop == Shop::Store && super::keyshops::shop_page(&url, &shown) {
        crate::log::info(&format!("[core] buy: opened {host} (shop's own page)"));
    }
    // Core 3.4.0 (board M34Browser): the shop opens inside Core, in its own window and profile (shop_window.rs). Edge, as
    // before, only when Core's window can't be made.
    // Core 3.4.0 (Tour31Shop): the top line's second line, "$29.99 at Northwind Keys".
    let price: Option<String> = price.map(|price| price.chars().filter(|ch| !ch.is_control()).take(24).collect());
    let offer = match price.as_deref() { Some(price) if !price.is_empty() => format!("{price} at {shown}"), _ => shown.clone() };
    match super::shop_window::open(&app, &url, title.as_deref().unwrap_or(&shown), &offer) {
        Ok(()) => { crate::log::info("[core] buy: the shop is open inside Core"); return Ok(()); }
        Err(error) => crate::log::warn(&format!("[core] buy: Core's shop window didn't open ({error}); Edge instead")),
    }
    #[cfg(windows)]
    {
        // Core 3.1.0 (T2): the shop's window itself is followed, and Core comes forward the moment it closes.
        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            let before = super::site_window::before();
            crate::launcher::open_site_window(&app, &url, id.clone())?;
            super::site_window::follow(app, before, id);
            Ok(())
        }).await.map_err(|error| error.to_string())?
    }
    #[cfg(not(windows))]
    { let _ = (app, url, id); Err("Only on Windows".into()) }
}

/// Buy › Steam (Core 2.5.0): the game's, DLC's or bundle's page in Core's own store window, always. Big Picture is gone
/// from Buy: it brought Steam forward (his silent-Steam rule), handed the pads to Steam, and its watch counted a slow
/// check as "the store closed" and pulled him back after 5 seconds. Answers "window".
pub async fn steam_store(app: AppHandle, appid: u32, package: Option<u32>) -> Result<&'static str, String> {
    let target = match package {
        Some(id) if id > 0 => super::store_window::Target::Sub(id),
        _ => super::store_window::Target::App(appid),
    };
    super::store_window::signed_in(&app).await; // Core 3.3.0
    super::store_window::open_target(&app, target)?;
    Ok("window")
}

/// Core 2.5.0: Xbox Buy in Core's own window at xbox.com. Edge stays its fallback until it has been tried on his PC:
/// when Core's window can't be made, the same page opens in Core's Edge app window.
pub async fn xbox_store(app: AppHandle, product: String) -> Result<&'static str, String> {
    let product = super::store_window::xbox_product(&product).ok_or("Not a Microsoft Store product")?.to_string();
    match super::store_window::open_xbox(&app, &product) {
        Ok(()) => Ok("window"),
        Err(error) => {
            crate::log::warn(&format!("[core] buy: xbox window didn't open ({error}); Edge instead"));
            #[cfg(windows)]
            {
                let url = format!("https://www.xbox.com/games/store/_/{product}");
                tauri::async_runtime::spawn_blocking(move || crate::launcher::open_site_window(&app, &url, "core-buy:xbox".into()))
                    .await.map_err(|error| error.to_string())??;
                Ok("edge")
            }
            #[cfg(not(windows))]
            { let _ = app; Err("Only on Windows".into()) }
        }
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
    fn only_the_price_services_own_links_go_to_edge() {
        // Core 3.1.0 (T1): CheapShark's redirect never goes to Edge; the shop's own page does.
        assert!(!super::itad_link("https://www.cheapshark.com/redirect?dealID=abc%3D", "Fanatical"));
        assert_eq!(super::super::keyshops::shop_search("Fanatical", Some("Portal 2")).as_deref(), Some("https://www.fanatical.com/en/search?search=Portal+2"));
        assert!(super::itad_link("https://itad.link/abc/", "Humble"));
        assert!(super::itad_link("https://www.humblebundle.com/store/x", "Humble"));
        assert!(!super::itad_link("https://itad.link.evil.example/", "Humble"));
        assert!(super::ggdeals_page("https://gg.deals/game/portal-2/"));
        assert!(!super::ggdeals_page("https://gg.deals/redirect/123/"));
        assert!(!super::ggdeals_page("https://gg.deals.evil.example/game/x/"));
        assert_eq!(super::ggdeals_search(Some("Portal 2\u{2122}")), "https://gg.deals/search/?title=Portal+2");
        assert_eq!(super::Shop::parse("keys"), Some(super::Shop::Keys));
    }
}
