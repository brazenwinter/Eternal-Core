//! Core 2.5.0 (the 2.4.0 tour: "We should combine all stores into one with the same rotating system as the new
//! friends"): the lists of the one Store's Epic and GOG pages, and Game Pass's Coming soon for its Xbox page.
//! Steam's lists are storefront.rs's and Aster's own; Xbox's are Aster's Microsoft Store lists and Game Pass catalogue.
//!
//! - Epic: Free this week (its free-games feed), Not on Steam (exclusives.rs), New (newest released), Deals (on sale).
//! - GOG: Best sellers, Deals (discounted), Not on Steam (best sellers Steam doesn't sell, exclusives.rs).
//! - Game Pass › Coming soon: the public "coming to PC Game Pass" list, each product read like a catalogue game.
//!
//! Each list is kept 6 hours, and its last good copy is kept for the run: a store that fails shows that copy, marked
//! `kept`, instead of going empty (his log: Epic failed on every visit). Each read logs one line with its count or why.

use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use super::exclusives::{self, Item};

const KEEP: Duration = Duration::from_secs(6 * 3600);

#[derive(Clone, Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct List {
    pub items: Vec<Item>,
    /// The store didn't answer this time.
    pub failed: bool,
    /// The items are the last good copy from earlier in this run.
    pub kept: bool,
}

static LISTS: LazyLock<Mutex<HashMap<String, (Instant, List)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static GOOD: LazyLock<Mutex<HashMap<String, Vec<Item>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// The lists each store has here, in its page's order (the Store's tabs for Epic and GOG).
pub fn known(store: &str, list: &str) -> bool {
    matches!((store, list), ("epic", "free" | "notOnSteam" | "new" | "deals") | ("gog", "best" | "deals" | "notOnSteam") | ("xbox", "soon"))
}

/// Released games only, from an Epic answer (a game that isn't out may still come to Steam, and New means out now).
fn released(answer: &Value, today: &str) -> Value {
    let kept: Vec<&Value> = answer.pointer("/data/Catalog/searchStore/elements").and_then(Value::as_array).into_iter().flatten()
        .filter(|element| element.get("releaseDate").and_then(Value::as_str).is_some_and(|day| day.get(..10).is_some_and(|day| day <= today)))
        .collect();
    json!({"data": {"Catalog": {"searchStore": {"elements": kept}}}})
}

fn today() -> String {
    // The same civil date exclusives.rs uses for Epic's release dates (UTC).
    let days = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|time| time.as_secs() as i64).unwrap_or(0).div_euclid(86_400);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + if month <= 2 { 1 } else { 0 };
    format!("{year:04}-{month:02}-{day:02}")
}

async fn gog(query: &[(&str, &str)]) -> Result<Vec<Item>, String> {
    let answer: Value = exclusives::CLIENT.get("https://catalog.gog.com/v1/catalog").query(query)
        .send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    Ok(exclusives::gog_items(&answer))
}

/// PC Game Pass's "coming soon" list (Microsoft's public list id). Not confirmed on his PC yet: an empty or failed
/// answer just leaves the shelf out.
const PASS_SOON: &str = "4165f752-d702-49c8-886b-fb57936f6bae";

async fn pass_soon(language: &str) -> Result<Vec<Item>, String> {
    let market = crate::gamepass::market(language);
    let list: Vec<Value> = exclusives::CLIENT.get("https://catalog.gamepass.com/sigls/v2")
        .query(&[("id", PASS_SOON), ("language", language), ("market", market.as_str())])
        .send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    // The first entry describes the list itself.
    let ids: Vec<String> = list.iter().filter_map(|entry| entry.get("id")?.as_str().map(str::to_string)).take(12).collect();
    let mut out = Vec::new();
    for id in ids {
        let Some(product) = super::store_window::xbox_product(&id).map(str::to_string) else { continue };
        let Some((title, hero, _)) = crate::gamepass::product_details(&product, language).await else { continue };
        out.push(Item { id: format!("gamepass-soon:{product}"), title, store: "Game Pass", price: None, free: false, cut: 0, wide: hero, tall: None,
            link: format!("https://www.xbox.com/games/store/_/{product}"), starts: None, ends: None, when: Some("next") });
    }
    Ok(out)
}

async fn read(store: &str, list: &str, country: &str, language: &str) -> Result<Vec<Item>, String> {
    let country = exclusives::country_code(country);
    let plain = |items: Vec<Item>| items.into_iter().map(|item| (item, None)).collect::<Vec<_>>();
    match (store, list) {
        ("epic", "free") => exclusives::epic_free(&country).await,
        ("epic", "notOnSteam") => Ok(exclusives::only_exclusives(plain(exclusives::epic_exclusives(&country).await?)).await),
        ("epic", "new") => {
            let answer = exclusives::epic_query(json!({ "country": country, "locale": "en-US", "sortBy": "releaseDate", "sortDir": "DESC", "count": 40 }))
                .await.ok_or("Couldn't reach Epic")?;
            Ok(exclusives::epic_items(&released(&answer, &today())))
        }
        ("epic", "deals") => {
            let answer = exclusives::epic_query(json!({ "country": country, "locale": "en-US", "sortBy": "currentPrice", "sortDir": "ASC", "count": 40, "onSale": true }))
                .await.ok_or("Couldn't reach Epic")?;
            Ok(exclusives::epic_items(&answer).into_iter().filter(|item| item.cut > 0 || item.free).collect())
        }
        ("gog", "best") => exclusives::gog_bestsellers(&country).await,
        ("gog", "deals") => gog(&[("limit", "48"), ("order", "desc:discount"), ("discounted", "eq:true"), ("productType", "in:game"),
            ("locale", "en-US"), ("countryCode", country.as_str())]).await,
        ("gog", "notOnSteam") => Ok(exclusives::only_exclusives(plain(exclusives::gog_bestsellers(&country).await?)).await),
        ("xbox", "soon") => pass_soon(language).await,
        _ => Err("Unknown list".into()),
    }
}

/// One list of the Store's Epic, GOG or Game Pass pages.
pub async fn list(store: &str, list: &str, country: &str, language: &str) -> List {
    if !known(store, list) { return List { failed: true, ..List::default() }; }
    let key = format!("{store}:{list}:{}", exclusives::country_code(country));
    if let Some((at, kept)) = LISTS.lock().ok().and_then(|lists| lists.get(&key).cloned()) {
        if at.elapsed() < KEEP { return kept; }
    }
    let language: String = language.chars().filter(|ch| ch.is_ascii_alphanumeric() || *ch == '-').take(12).collect();
    let language = if language.is_empty() { "en-us".to_string() } else { language.to_lowercase() };
    match read(store, list, country, &language).await {
        Ok(items) => {
            crate::log::info(&format!("[core] store: {store}/{list} read ({} games)", items.len()));
            if !items.is_empty() { if let Ok(mut good) = GOOD.lock() { good.insert(key.clone(), items.clone()); } }
            let found = List { items, failed: false, kept: false };
            if let Ok(mut lists) = LISTS.lock() { lists.insert(key, (Instant::now(), found.clone())); }
            found
        }
        Err(error) => {
            let items = GOOD.lock().ok().and_then(|good| good.get(&key).cloned()).unwrap_or_default();
            crate::log::info(&format!("[core] store: {store}/{list} didn't load ({error}){}", if items.is_empty() { String::new() } else { format!("; showing the last good list ({} games)", items.len()) }));
            List { kept: !items.is_empty(), items, failed: true }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_store_has_its_own_lists() {
        assert!(known("epic", "free") && known("epic", "notOnSteam") && known("epic", "new") && known("epic", "deals"));
        assert!(known("gog", "best") && known("gog", "deals") && known("gog", "notOnSteam"));
        assert!(known("xbox", "soon"));
        assert!(!known("ea", "best") && !known("gog", "free") && !known("battlenet", "deals"));
    }

    #[test]
    fn new_on_epic_means_released() {
        let answer = json!({"data": {"Catalog": {"searchStore": {"elements": [
            {"title": "Out", "releaseDate": "2026-12-01T00:00:00.000Z"}, {"title": "Soon", "releaseDate": "2027-03-01T00:00:00.000Z"}, {"title": "No date"}]}}}});
        let kept = released(&answer, "2026-12-22");
        let titles: Vec<&str> = kept.pointer("/data/Catalog/searchStore/elements").and_then(Value::as_array).unwrap().iter()
            .filter_map(|element| element["title"].as_str()).collect();
        assert_eq!(titles, ["Out"]);
    }
}
