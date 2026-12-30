//! Buy (Core 1.3.0, reworked in 1.4.0 and 2.1.0): the ways to pay for a Steam store game, each on the seller's own
//! page. Core never fills in payment details and never signs in anywhere.
//!
//! - Core 4.0.0 (3.5.0 tour, item 9): Core's own shop address is the shop's own search for the game, opened in Core's shop
//!   window, which looks there for the game's page and opens it when there's exactly one (shop_check.rs). The hidden check of
//!   3.2.0 to 3.5.0 is gone. Coming back to the same game at the same shop opens the page he left there (item 11).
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

pub async fn open_shop(app: AppHandle, appid: u32, shop: Shop, name: Option<String>, title: Option<String>, price: Option<String>, cut: Option<u32>) -> Result<(), String> {
    let name: Option<String> = name.map(|name| name.chars().take(40).collect());
    let title: Option<String> = title.map(|title| title.chars().take(120).collect());
    let (url, shown, own) = shop_url(appid, &shop, name.as_deref(), title.as_deref()).ok_or("Core has no page for that shop yet")?;
    let id = format!("core-buy:{}:{appid}", if shop == Shop::Keys { "keys" } else { "store" });
    let host = tauri::Url::parse(&url).ok().and_then(|url| url.host_str().map(str::to_string)).unwrap_or_default();
    // Core 3.2.0 (T1): the path too (never the query), so the log shows which address was opened.
    let path = tauri::Url::parse(&url).ok().map(|url| url.path().to_owned()).unwrap_or_default();
    crate::log::info(&format!("[core] buy: {} page for app {appid} ({shown}, {host}{path})", if shop == Shop::Keys { "gg.deals" } else { "store" }));
    if shop == Shop::Store && super::keyshops::shop_page(&url, &shown) {
        crate::log::info(&format!("[core] buy: opened {host} (shop's own page)"));
    }
    // Core 4.0.0 (drawing 69): the top line's game, price, "Steam key · 25% off" and the game's picture.
    let visit = visit_for(appid, &shop, &shown, title.as_deref(), price.as_deref(), cut);
    // Core 4.0.0 (item 9): Core's own address for a shop is its search for the game; the shop window looks there for the game's
    // page. Item 11: the page he left at this shop for this game comes back instead.
    let opened = if shop == Shop::Store && own {
        let key = super::keyshops::plain_key(&shown);
        let place = key.as_deref().zip(title.as_deref()).and_then(|(key, title)| super::shop_window::place_for(key, title))
            .filter(|place| super::keyshops::shop_page(place, &shown));
        let searches = super::keyshops::search_addresses(&shown, title.as_deref());
        match (key, place) {
            (Some(_), Some(place)) => {
                let at = tauri::Url::parse(&place).ok().map(|url| format!("{}{}", url.host_str().unwrap_or_default(), url.path())).unwrap_or_default();
                crate::log::info(&format!("[core:shop] back to the page he left at {shown} ({at})"));
                super::shop_window::open(&app, &place, visit)
            }
            (Some(key), None) if !searches.is_empty() => {
                let urls = super::shop_check::addresses(&key, searches);
                let home = super::keyshops::home_page(&shown).unwrap_or_else(|| url.clone());
                let job = super::shop_check::Job { key, shown: shown.clone(), title: title.clone().unwrap_or_default(), urls, at: 0, home, done: false };
                super::shop_window::open_find(&app, job, visit)
            }
            _ => super::shop_window::open(&app, &url, visit),
        }
    } else {
        super::shop_window::open(&app, &url, visit)
    };
    // Core 3.4.0 (board M34Browser): the shop opens inside Core, in its own window and profile (shop_window.rs). Edge, as
    // before, only when Core's window can't be made.
    match opened {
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

/// Pure: the second line of Core's top line (drawing 69: "Steam key · 25% off").
pub fn detail_line(shop: &Shop, shown: &str, cut: Option<u32>) -> String {
    match (shop, cut.filter(|cut| (1..100).contains(cut))) {
        (Shop::Keys, _) => "Key sites on gg.deals".to_owned(),
        (Shop::Store, Some(cut)) => format!("Steam key \u{b7} {cut}% off"),
        (Shop::Store, None) => format!("Steam key at {shown}"),
    }
}

/// What the shop window's top line shows (Core 4.0.0, drawing 69).
fn visit_for(appid: u32, shop: &Shop, shown: &str, title: Option<&str>, price: Option<&str>, cut: Option<u32>) -> super::shop_window::Visit {
    let price: String = price.unwrap_or_default().chars().filter(|ch| !ch.is_control()).take(24).collect();
    super::shop_window::Visit {
        game: title.unwrap_or(shown).to_owned(),
        detail: detail_line(shop, shown, cut),
        price,
        art: (appid > 0).then(|| format!("https://cdn.akamai.steamstatic.com/steam/apps/{appid}/header.jpg")),
        shop: shown.to_owned(),
    }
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
        // Core 4.0.0 (drawing 69): the top line's second line.
        assert_eq!(super::detail_line(&super::Shop::Store, "GameBillet", Some(25)), "Steam key \u{b7} 25% off");
        assert_eq!(super::detail_line(&super::Shop::Store, "GameBillet", Some(0)), "Steam key at GameBillet");
        assert_eq!(super::detail_line(&super::Shop::Keys, "gg.deals", Some(40)), "Key sites on gg.deals");
    }
}
