//! IsThereAnyDeal prices for Steam store games: the best current deal across shops and the lowest
//! price on record. Uses the free API key Vonn enters in Settings (kept in Windows' Credential
//! Manager, src/eternal/vault.rs); with no key nothing is asked. Answers are kept 6 hours per game.
//!
//! Core 2.1.0: IsThereAnyDeal is the store's default price source (Vonn, 21 Dec: "we will now default to
//! isthereanydeal"); CheapShark stands in only without a key or when IsThereAnyDeal doesn't answer
//! (storefront.rs). A deal counts as a Steam key when IsThereAnyDeal's DRM field says Steam (any authorised
//! shop it covers, not only Core's named ones); shops that list no DRM fall back to Core's list (keyshops.rs).
//! Prices fold in voucher codes. Buy opens IsThereAnyDeal's own deal link in Edge, which goes straight on to the
//! shop (buy.rs). The deals of GOG, Epic, Microsoft, EA, Ubisoft and Blizzard's stores (their own copies, not
//! Steam keys) become the Buy sheet's quiet "Also on …" line.

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

const API: &str = "https://api.isthereanydeal.com";
const KEEP: Duration = Duration::from_secs(6 * 3600);

#[derive(Clone, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Deal {
    pub shop: String,
    pub price: String,
    pub regular: Option<String>,
    pub cut: u32,
    /// Core 1.3.0: the amount, to compare shops, and IsThereAnyDeal's link to the shop's page (never sent to the
    /// frontend: Buy asks Rust to open it, src-tauri/src/eternal/buy.rs).
    pub amount: f64,
    #[serde(skip)]
    pub url: Option<String>,
}

/// Core 2.1.0: one deal, with the DRM IsThereAnyDeal lists for it (empty when it lists none).
struct Listed {
    deal: Deal,
    drm: Vec<String>,
}

#[derive(Clone, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Prices {
    /// The cheapest current deal, any shop.
    pub best: Option<Deal>,
    /// Steam's own current price, when IsThereAnyDeal lists it.
    pub steam: Option<Deal>,
    /// The lowest price on record, any shop.
    pub lowest: Option<String>,
    /// The cheapest current deal at an official shop that sells Steam keys (Buy's "Cheapest • <shop>"; since
    /// Core 1.4.0 never GOG or Epic, which don't sell Steam keys: keyshops.rs).
    pub store: Option<Deal>,
    /// Core 1.4.0: every Steam-key shop's current deal, cheapest first, under Core's name for the shop.
    pub stores: Vec<Deal>,
    /// Core 2.1.0: the same game on another platform's own store (GOG, Epic, Microsoft Store, EA app, Ubisoft,
    /// Battle.net), cheapest first, for "Also on GOG $17.99". Never a Steam key, so never Buy's cheapest.
    pub elsewhere: Vec<Deal>,
}

/// Stores that sell their own platform's copies, by IsThereAnyDeal's shop name, and the name Core shows.
const OTHER_PLATFORMS: &[(&str, &str)] = &[
    ("gog", "GOG"), ("epicgame", "Epic"), ("microsoftstore", "Microsoft Store"), ("eastore", "EA app"), ("eaapp", "EA app"),
    ("ubisoft", "Ubisoft"), ("blizzard", "Battle.net"), ("battlenet", "Battle.net"),
];

fn plain(name: &str) -> String { name.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_ascii_lowercase() }

/// Core's name for another platform's own store; None for Steam and the key shops.
pub fn other_platform(shop: &str) -> Option<&'static str> {
    let name = plain(shop);
    OTHER_PLATFORMS.iter().find(|(key, _)| name.starts_with(key)).map(|(_, shown)| *shown)
}

/// Core's name for a shop whose deal is a Steam key: by the deal's DRM when IsThereAnyDeal lists one, otherwise
/// by Core's list of official Steam-key shops. Never Steam itself, a platform's own store or a subscription.
fn steam_key_shop(shop: &str, drm: &[String]) -> Option<String> {
    let name = plain(shop);
    if name == "steam" || name.contains("choice") || other_platform(shop).is_some() { return None; }
    if let Some(known) = super::keyshops::steam_key_store(shop) {
        return (drm.is_empty() || drm.iter().any(|d| plain(d) == "steam")).then(|| known.to_string());
    }
    // A shop Core doesn't name yet: only when IsThereAnyDeal says the key is for Steam.
    drm.iter().any(|d| plain(d) == "steam").then(|| shop.trim().chars().take(40).collect())
}

static CACHE: LazyLock<Mutex<HashMap<(u32, String), (Instant, Option<Prices>)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .timeout(Duration::from_secs(12)).user_agent("Core (Eternal)").build().unwrap_or_default());

pub(super) fn money(value: &Value) -> Option<String> {
    let amount = value.get("amount")?.as_f64()?;
    let currency = value.get("currency").and_then(Value::as_str).unwrap_or("USD");
    let symbol = match currency { "USD" | "CAD" | "AUD" => "$", "EUR" => "€", "GBP" => "£", "JPY" => "¥", _ => "" };
    Some(if symbol.is_empty() { format!("{amount:.2} {currency}") } else { format!("{symbol}{amount:.2}") })
}

fn deal(value: &Value) -> Option<Listed> {
    let amount = value.pointer("/price/amount")?.as_f64()?;
    let drm = value.get("drm").and_then(Value::as_array).into_iter().flatten()
        .filter_map(|d| d.get("name").and_then(Value::as_str).or_else(|| d.as_str())).map(str::to_string).collect();
    Some(Listed { drm, deal: Deal {
        shop: value.pointer("/shop/name")?.as_str()?.to_string(),
        price: money(value.get("price")?)?,
        regular: value.get("regular").and_then(money),
        cut: value.get("cut").and_then(Value::as_u64).unwrap_or(0) as u32,
        amount,
        url: value.get("url").and_then(Value::as_str).filter(|url| url.starts_with("https://")).map(str::to_string),
    } })
}

/// Cheapest first, one per shop (IsThereAnyDeal lists GamesPlanet once per region).
fn cheapest_per_shop(mut list: Vec<Deal>) -> Vec<Deal> {
    list.sort_by(|a, b| a.amount.total_cmp(&b.amount));
    let mut seen = std::collections::HashSet::new();
    list.retain(|deal| seen.insert(deal.shop.clone()));
    list
}

/// Reads one game's entry of /games/prices/v3.
fn prices_of(entry: &Value) -> Prices {
    let deals: Vec<Listed> = entry.get("deals").and_then(Value::as_array).into_iter().flatten().filter_map(deal).collect();
    let best = deals.iter().min_by(|a, b| a.deal.amount.total_cmp(&b.deal.amount)).map(|listed| listed.deal.clone());
    let steam = deals.iter().find(|listed| listed.deal.shop == "Steam").map(|listed| listed.deal.clone());
    let lowest = entry.pointer("/historyLow/all").and_then(money);
    let stores = cheapest_per_shop(deals.iter().filter_map(|listed| steam_key_shop(&listed.deal.shop, &listed.drm)
        .map(|shown| Deal { shop: shown, ..listed.deal.clone() })).collect());
    let elsewhere = cheapest_per_shop(deals.iter()
        .filter(|listed| !listed.drm.iter().any(|d| plain(d) == "steam"))
        .filter_map(|listed| other_platform(&listed.deal.shop).map(|shown| Deal { shop: shown.to_string(), ..listed.deal.clone() })).collect());
    let store = stores.first().cloned();
    Prices { best, steam, lowest, store, stores, elsewhere }
}

async fn ask(appid: u32, country: &str, key: &str) -> Result<Option<Prices>, String> {
    const UNREACHABLE: &str = "Couldn't reach IsThereAnyDeal";
    let lookup: Value = CLIENT.get(format!("{API}/games/lookup/v1")).query(&[("key", key), ("appid", &appid.to_string())])
        .send().await.map_err(|_| UNREACHABLE)?
        .error_for_status().map_err(|error| if error.status().is_some_and(|s| s.as_u16() == 401 || s.as_u16() == 403) { "IsThereAnyDeal didn't accept the key" } else { UNREACHABLE })?
        .json().await.map_err(|_| UNREACHABLE)?;
    let Some(id) = lookup.pointer("/game/id").and_then(Value::as_str).filter(|_| lookup.get("found").and_then(Value::as_bool) != Some(false)) else { return Ok(None) };
    let answer: Value = CLIENT.post(format!("{API}/games/prices/v3")).query(&[("key", key), ("country", country), ("vouchers", "true")])
        .json(&[id]).send().await.map_err(|_| UNREACHABLE)?
        .error_for_status().map_err(|_| UNREACHABLE)?
        .json().await.map_err(|_| UNREACHABLE)?;
    Ok(answer.as_array().and_then(|list| list.iter().find(|entry| entry.get("id").and_then(Value::as_str) == Some(id))).map(prices_of))
}

/// Prices for a Steam app. Ok(None) without a key, or when IsThereAnyDeal doesn't know the game.
pub async fn prices(appid: u32, country: &str) -> Result<Option<Prices>, String> {
    let country: String = country.chars().filter(char::is_ascii_alphabetic).take(2).collect::<String>().to_uppercase();
    let country = if country.len() == 2 { country } else { "US".into() };
    if let Some((at, kept)) = CACHE.lock().ok().and_then(|cache| cache.get(&(appid, country.clone())).cloned()) {
        if at.elapsed() < KEEP { return Ok(kept); }
    }
    let Some(key) = super::vault::get("itad-key") else { return Ok(None) };
    let found = ask(appid, &country, &key).await?;
    if let Ok(mut cache) = CACHE.lock() { cache.insert((appid, country), (Instant::now(), found.clone())); }
    Ok(found)
}

/// What was last read for a game, any country (Buy opens the chosen store's page from it).
pub fn kept(appid: u32) -> Option<Prices> {
    CACHE.lock().ok()?.iter().filter(|((id, _), _)| *id == appid).max_by_key(|(_, (at, _))| *at).and_then(|(_, (_, found))| found.clone())
}

// ---- Core 2.1.0: the store's Exclusives tab (exclusives.rs) --------------------------------------

/// A game at one shop, from IsThereAnyDeal's deals list.
pub struct Listing {
    pub id: String,
    pub title: String,
    pub price: Option<String>,
    pub cut: u32,
    pub url: Option<String>,
    pub art: Option<String>,
}

fn country_code(country: &str) -> String {
    let code: String = country.chars().filter(char::is_ascii_alphabetic).take(2).collect::<String>().to_uppercase();
    if code.len() == 2 { code } else { "US".into() }
}

/// IsThereAnyDeal's id for a shop in the country's list, by a name it starts with ("Ubisoft", "EA", "Blizzard").
pub async fn shop_id(names: &[&str], country: &str) -> Option<u64> {
    let key = super::vault::get("itad-key")?;
    let shops: Value = CLIENT.get(format!("{API}/service/shops/v1")).query(&[("key", key.as_str()), ("country", &country_code(country))])
        .send().await.ok()?.error_for_status().ok()?.json().await.ok()?;
    shops.as_array()?.iter().find(|shop| shop.get("title").and_then(Value::as_str)
        .is_some_and(|title| names.iter().any(|name| plain(title).starts_with(&plain(name)))))?.get("id")?.as_u64()
}

/// Games IsThereAnyDeal lists at one shop, on sale or not (`nondeals`). Empty without a key.
pub async fn listings(shop: u64, country: &str, limit: u32) -> Result<Vec<Listing>, String> {
    let Some(key) = super::vault::get("itad-key") else { return Ok(Vec::new()) };
    const UNREACHABLE: &str = "Couldn't reach IsThereAnyDeal";
    let answer: Value = CLIENT.get(format!("{API}/deals/v2")).query(&[("key", key.as_str()), ("country", &country_code(country)),
        ("shops", &shop.to_string()), ("limit", &limit.min(100).to_string()), ("nondeals", "true"), ("mature", "false")])
        .send().await.map_err(|_| UNREACHABLE)?.error_for_status().map_err(|_| UNREACHABLE)?.json().await.map_err(|_| UNREACHABLE)?;
    Ok(answer.get("list").and_then(Value::as_array).into_iter().flatten().filter(|entry| {
        entry.get("type").and_then(Value::as_str).is_none_or(|kind| kind == "game")
    }).filter_map(|entry| {
        let deal = entry.get("deal");
        Some(Listing {
            id: entry.get("id")?.as_str()?.to_string(),
            title: entry.get("title")?.as_str()?.trim().to_string(),
            price: deal.and_then(|deal| deal.get("price")).and_then(money),
            cut: deal.and_then(|deal| deal.get("cut")).and_then(Value::as_u64).unwrap_or(0) as u32,
            url: deal.and_then(|deal| deal.get("url")).and_then(Value::as_str).filter(|url| url.starts_with("https://")).map(str::to_string),
            art: ["/assets/banner400", "/assets/banner600", "/assets/banner300", "/assets/boxart"].iter()
                .find_map(|at| entry.pointer(at).and_then(Value::as_str)).filter(|url| url.starts_with("https://")).map(str::to_string),
        })
    }).collect())
}

/// Whether IsThereAnyDeal knows a Steam app for this game: Some(true) with one, Some(false) without, None when it
/// can't say (no key, no answer).
pub async fn on_steam(id: &str) -> Option<bool> {
    let key = super::vault::get("itad-key")?;
    let info: Value = CLIENT.get(format!("{API}/games/info/v2")).query(&[("key", key.as_str()), ("id", id)])
        .send().await.ok()?.error_for_status().ok()?.json().await.ok()?;
    Some(info.get("appid").is_some_and(|appid| appid.as_u64().is_some_and(|n| n > 0)))
}

#[cfg(test)]
mod tests {
    #[test]
    fn best_steam_and_lowest() {
        let entry = serde_json::json!({"id": "x", "historyLow": {"all": {"amount": 4.99, "currency": "USD"}},
            "deals": [
                {"shop": {"id": 61, "name": "Steam"}, "price": {"amount": 19.99, "currency": "USD"}, "regular": {"amount": 39.99, "currency": "USD"}, "cut": 50},
                {"shop": {"id": 35, "name": "GOG"}, "price": {"amount": 14.99, "currency": "USD"}, "regular": {"amount": 39.99, "currency": "USD"}, "cut": 63}]});
        let prices = super::prices_of(&entry);
        assert_eq!(prices.best.as_ref().map(|d| d.shop.as_str()), Some("GOG"));
        assert_eq!(prices.steam.as_ref().map(|d| d.price.as_str()), Some("$19.99"));
        assert_eq!(prices.lowest.as_deref(), Some("$4.99"));
        // GOG sells no Steam keys: it never becomes Buy's cheapest store.
        assert_eq!(prices.store, None);
        let entry = serde_json::json!({"id": "x", "deals": [
            {"shop": {"id": 36, "name": "GreenManGaming"}, "price": {"amount": 23.99, "currency": "USD"}, "cut": 40},
            {"shop": {"id": 37, "name": "Humble Store"}, "price": {"amount": 24.49, "currency": "USD"}, "cut": 39},
            {"shop": {"id": 35, "name": "GOG"}, "price": {"amount": 14.99, "currency": "USD"}, "cut": 63}]});
        let prices = super::prices_of(&entry);
        assert_eq!(prices.store.as_ref().map(|d| d.shop.as_str()), Some("Green Man Gaming"));
        assert_eq!(prices.stores.iter().map(|d| d.shop.as_str()).collect::<Vec<_>>(), ["Green Man Gaming", "Humble"]);
        assert_eq!(prices.elsewhere.iter().map(|d| d.shop.as_str()).collect::<Vec<_>>(), ["GOG"]);
        // Core 2.1.0: a shop Core doesn't name counts when its DRM is Steam; a named shop selling another DRM doesn't.
        let entry = serde_json::json!({"id": "x", "deals": [
            {"shop": {"id": 1, "name": "Playsum"}, "price": {"amount": 9.99, "currency": "USD"}, "drm": [{"id": 61, "name": "Steam"}]},
            {"shop": {"id": 2, "name": "Fanatical"}, "price": {"amount": 5.99, "currency": "USD"}, "drm": [{"id": 3, "name": "Epic Games Launcher"}]},
            {"shop": {"id": 3, "name": "Epic Game Store"}, "price": {"amount": 4.99, "currency": "USD"}, "drm": [{"id": 3, "name": "Epic Games Launcher"}]}]});
        let prices = super::prices_of(&entry);
        assert_eq!(prices.stores.iter().map(|d| d.shop.as_str()).collect::<Vec<_>>(), ["Playsum"]);
        assert_eq!(prices.elsewhere.iter().map(|d| d.shop.as_str()).collect::<Vec<_>>(), ["Epic"]);
    }
}
