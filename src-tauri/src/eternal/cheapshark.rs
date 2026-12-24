//! CheapShark (Core 2.0.0, 1.4.0 tour: "Cheapest finds nothing"): Buy's "Cheapest • <shop>" when no
//! IsThereAnyDeal key is set. Free, no key, no sign-in. Looked up by Steam app id, and only the six official
//! shops that sell Steam keys count (keyshops.rs: Humble, Green Man Gaming, Fanatical, GamesPlanet, WinGameStore,
//! IndieGala). CheapShark's prices are in US dollars.
//!
//! API (apidocs.cheapshark.com, checked 20 Dec 2026):
//! - GET https://www.cheapshark.com/api/1.0/games?steamAppID=<id>  → [{ gameID, steamAppID, cheapest, external, … }]
//! - GET https://www.cheapshark.com/api/1.0/games?id=<gameID>      → { info: { title, steamAppID }, deals: [{ storeID,
//!   dealID, price, retailPrice, savings }] }
//! - GET https://www.cheapshark.com/api/1.0/stores                 → [{ storeID, storeName, isActive }]
//! - Core 3.1.0 (T1): Core no longer opens CheapShark's redirect (Cloudflare refused it in Edge on the 3.0.0 tour,
//!   "Access denied"). CheapShark gives prices only; Buy opens the shop's own page from Core's shop list (buy.rs,
//!   keyshops.rs). Nothing works round the refusal.
//!
//! Answers are kept 6 hours per game; the store list for the whole run. CheapShark asks for a User-Agent.

use serde_json::Value;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use super::itad::Deal;

const API: &str = "https://www.cheapshark.com/api/1.0";
const KEEP: Duration = Duration::from_secs(6 * 3600);

#[derive(Clone, serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Prices {
    /// Every Steam-key shop's current deal, cheapest first, under Core's name for the shop.
    pub stores: Vec<Deal>,
    /// The lowest price CheapShark has on record (any shop).
    pub lowest: Option<String>,
}

static CACHE: LazyLock<Mutex<HashMap<u32, (Instant, Option<Prices>)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static STORES: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .timeout(Duration::from_secs(12)).user_agent("Core (Eternal game shell)").build().unwrap_or_default());

/// CheapShark's own ids for the six shops, used when its store list can't be read.
const KNOWN_STORES: &[(&str, &str)] = &[("3", "GreenManGaming"), ("11", "Humble Store"), ("15", "Fanatical"),
    ("21", "WinGameStore"), ("27", "Gamesplanet"), ("30", "IndieGala")];

const UNREACHABLE: &str = "Couldn't reach CheapShark";

/// An id or price that CheapShark writes as text or a number.
fn text(value: Option<&Value>) -> Option<String> {
    let value = value?;
    value.as_str().map(str::to_string).or_else(|| value.as_u64().map(|n| n.to_string())).or_else(|| value.as_f64().map(|n| n.to_string()))
}

fn number(value: Option<&Value>) -> Option<f64> {
    text(value)?.trim().parse::<f64>().ok().filter(|n| n.is_finite() && *n >= 0.0)
}

fn dollars(amount: f64) -> String { format!("${amount:.2}") }

async fn get(url: &str, query: &[(&str, &str)]) -> Result<Value, String> {
    let response = CLIENT.get(url).query(query).send().await.map_err(|_| UNREACHABLE)?;
    if response.status().as_u16() == 429 { return Err("CheapShark asked Core to slow down; try again in a minute".into()); }
    response.error_for_status().map_err(|_| UNREACHABLE)?.json().await.map_err(|_| UNREACHABLE.to_string())
}

/// storeID → storeName, read once per run.
async fn store_names() -> HashMap<String, String> {
    if let Ok(known) = STORES.lock() { if !known.is_empty() { return known.clone(); } }
    let mut names: HashMap<String, String> = KNOWN_STORES.iter().map(|(id, name)| (id.to_string(), name.to_string())).collect();
    if let Ok(list) = get(&format!("{API}/stores"), &[]).await {
        for store in list.as_array().into_iter().flatten() {
            let (Some(id), Some(name)) = (text(store.get("storeID")), store.get("storeName").and_then(Value::as_str)) else { continue };
            if store.get("isActive").and_then(Value::as_u64) == Some(0) { names.remove(&id); continue; }
            names.insert(id, name.to_string());
        }
        if let Ok(mut known) = STORES.lock() { *known = names.clone(); }
    }
    names
}

/// One game's lookup answer, as Core's deals.
fn prices_of(game: &Value, names: &HashMap<String, String>) -> Prices {
    let mut stores: Vec<Deal> = game.get("deals").and_then(Value::as_array).into_iter().flatten().filter_map(|deal| {
        let name = names.get(&text(deal.get("storeID"))?)?;
        let shown = super::keyshops::steam_key_store(name)?;
        let amount = number(deal.get("price"))?;
        let regular = number(deal.get("retailPrice"));
        let cut = number(deal.get("savings")).map(|s| s.round().clamp(0.0, 100.0) as u32).unwrap_or(0);
        // Core 3.1.0 (T1): prices only. CheapShark's redirect is never kept or opened (Cloudflare refused it on the 3.0.0
        // tour); Buy opens the shop's own page from Core's shop list (keyshops.rs).
        Some(Deal { shop: shown.to_string(), price: dollars(amount), regular: regular.filter(|r| *r > amount).map(dollars), cut, amount, url: None })
    }).collect();
    stores.sort_by(|a, b| a.amount.total_cmp(&b.amount));
    let mut seen = std::collections::HashSet::new();
    stores.retain(|deal| seen.insert(deal.shop.clone()));
    let lowest = number(game.pointer("/cheapestPriceEver/price")).map(dollars);
    Prices { stores, lowest }
}

async fn ask(appid: u32) -> Result<Option<Prices>, String> {
    let id = appid.to_string();
    let found = get(&format!("{API}/games"), &[("steamAppID", id.as_str())]).await?;
    let entry = found.as_array().and_then(|list| list.iter().find(|game| text(game.get("steamAppID")).as_deref() == Some(id.as_str()))
        .or_else(|| list.first()));
    let Some(game_id) = entry.and_then(|game| text(game.get("gameID"))) else { return Ok(None) };
    let game = get(&format!("{API}/games"), &[("id", game_id.as_str())]).await?;
    let names = store_names().await;
    Ok(Some(prices_of(&game, &names)))
}

/// CheapShark's Steam-key shops for a Steam app. Ok(None) when CheapShark doesn't know the game.
pub async fn prices(appid: u32) -> Result<Option<Prices>, String> {
    if let Some((at, kept)) = CACHE.lock().ok().and_then(|cache| cache.get(&appid).cloned()) {
        if at.elapsed() < KEEP { return Ok(kept); }
    }
    let found = ask(appid).await?;
    if let Ok(mut cache) = CACHE.lock() { cache.insert(appid, (Instant::now(), found.clone())); }
    Ok(found)
}

/// What was last read for a game (Buy opens the chosen shop's deal from it).
pub fn kept(appid: u32) -> Option<Prices> {
    CACHE.lock().ok()?.get(&appid).and_then(|(_, found)| found.clone())
}

/// Core 3.0.0 (L9): CheapShark's best-rated deals on Steam itself (storeID 1), as Steam app ids, best first. Kept 30 min.
/// The deal carousel turns them into Steam's own entries (prices in his currency), so nothing is bought through here.
pub async fn top_steam_deals() -> Result<Vec<u32>, String> {
    static TOP: LazyLock<Mutex<Option<(Instant, Vec<u32>)>>> = LazyLock::new(|| Mutex::new(None));
    if let Some((at, kept)) = TOP.lock().ok().and_then(|top| top.clone()) {
        if at.elapsed() < Duration::from_secs(30 * 60) { return Ok(kept); }
    }
    let list = get(&format!("{API}/deals"), &[("storeID", "1"), ("sortBy", "Deal Rating"), ("onSale", "1"), ("pageSize", "20")]).await?;
    let ids = top_deal_ids(&list);
    if let Ok(mut top) = TOP.lock() { *top = Some((Instant::now(), ids.clone())); }
    Ok(ids)
}

/// Core 3.1.0 (A7): CheapShark's deals on the Epic Games Store (its store 25), best rated first, as CheapShark writes
/// them (exclusives.rs turns them into Epic's Deals and "Not on Steam" candidates). Kept an hour. Prices only: Core
/// never opens CheapShark's redirect (Cloudflare refused it on the 3.0.0 tour, T1); a deal opens Epic's own page.
pub async fn epic_store_deals() -> Result<Value, String> {
    static EPIC: LazyLock<Mutex<Option<(Instant, Value)>>> = LazyLock::new(|| Mutex::new(None));
    if let Some((at, kept)) = EPIC.lock().ok().and_then(|epic| epic.clone()) {
        if at.elapsed() < Duration::from_secs(3600) { return Ok(kept); }
    }
    let list = get(&format!("{API}/deals"), &[("storeID", "25"), ("sortBy", "Deal Rating"), ("onSale", "1"), ("pageSize", "60")]).await?;
    if !list.is_array() { return Err(UNREACHABLE.into()); }
    if let Ok(mut epic) = EPIC.lock() { *epic = Some((Instant::now(), list.clone())); }
    Ok(list)
}

/// The Steam app ids in a CheapShark deals answer, in its order, each once.
fn top_deal_ids(list: &Value) -> Vec<u32> {
    let mut seen = std::collections::HashSet::new();
    list.as_array().into_iter().flatten()
        .filter(|deal| number(deal.get("savings")).unwrap_or(0.0) >= 1.0)
        .filter_map(|deal| text(deal.get("steamAppID"))?.parse::<u32>().ok().filter(|id| *id > 0))
        .filter(|id| seen.insert(*id))
        .collect()
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_steam_key_shops_from_cheapshark() {
        let names: std::collections::HashMap<String, String> = [("1", "Steam"), ("3", "GreenManGaming"), ("7", "GOG"), ("11", "Humble Store")]
            .into_iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
        let game = serde_json::json!({"info": {"title": "Portal 2", "steamAppID": "620"}, "cheapestPriceEver": {"price": "0.99"},
            "deals": [
                {"storeID": "1", "dealID": "a", "price": "9.99", "retailPrice": "9.99", "savings": "0.000000"},
                {"storeID": "7", "dealID": "b", "price": "1.99", "retailPrice": "9.99", "savings": "80"},
                {"storeID": "11", "dealID": "c+d=", "price": "2.49", "retailPrice": "9.99", "savings": "75.075075"},
                {"storeID": "3", "dealID": "e", "price": "2.99", "retailPrice": "9.99", "savings": "70"}]});
        let prices = super::prices_of(&game, &names);
        assert_eq!(prices.stores.iter().map(|d| d.shop.as_str()).collect::<Vec<_>>(), ["Humble", "Green Man Gaming"]);
        assert_eq!(prices.stores[0].price, "$2.49");
        assert_eq!(prices.stores[0].cut, 75);
        assert_eq!(prices.stores[0].url, None, "CheapShark is for prices only (3.1.0, T1)");
        assert_eq!(prices.lowest.as_deref(), Some("$0.99"));
    }

    #[test]
    fn top_deals_are_steam_ids_in_order_once() {
        let list = serde_json::json!([
            {"title": "A", "steamAppID": "620", "savings": "75.0"},
            {"title": "B", "steamAppID": null, "savings": "60"},
            {"title": "C", "steamAppID": "400", "savings": "0.000000"},
            {"title": "D", "steamAppID": "620", "savings": "50"},
            {"title": "E", "steamAppID": 70, "savings": 40}]);
        assert_eq!(super::top_deal_ids(&list), vec![620, 70]);
    }
}
