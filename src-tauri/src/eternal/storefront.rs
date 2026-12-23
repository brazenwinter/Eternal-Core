//! Core's Steam storefront (Core 1.3.0, src/eternal/storefront): every price for a game in one answer
//! (IsThereAnyDeal by default, CheapShark without its key, gg.deals' key-shop price with its key), a game's DLC and whether a deal on sale includes
//! all of it, and the store's lists sorted by Steam itself (price, reviews, release date, name), optionally
//! only Steam Deck verified games. Steam's public store endpoints only; no key, no sign-in.

use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use crate::art::{client, get_json};
use crate::model::Game;

const KEEP: Duration = Duration::from_secs(6 * 3600);

// ---- Prices -------------------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AllPrices {
    pub itad: Option<super::itad::Prices>,
    pub ggdeals: Option<super::ggdeals::Prices>,
    /// Core 2.0.0: CheapShark's Steam-key shops, only when IsThereAnyDeal isn't set up (no key needed).
    pub cheapshark: Option<super::cheapshark::Prices>,
    /// A service that answered with a problem (a key it didn't accept, no answer), in plain words.
    pub problems: Vec<String>,
}

/// Every service at once; any can be missing (no key, game unknown, no answer). Core 2.1.0: IsThereAnyDeal is the
/// default; CheapShark stands in when its key isn't set or it doesn't answer. gg.deals (with its key) gives only
/// its lowest key-shop price, shown with its credit on Buy's "Compare key sites" row.
pub async fn prices(appid: u32, country: &str) -> AllPrices {
    let has_itad = super::vault::get("itad-key").is_some(); // only whether it's there matters here
    let (itad, ggdeals) = futures::join!(super::itad::prices(appid, country), super::ggdeals::prices(appid, country));
    let mut problems = Vec::new();
    let itad_failed = has_itad && itad.is_err();
    let itad = itad.unwrap_or_else(|problem| { problems.push(problem); None });
    let ggdeals = ggdeals.unwrap_or_else(|problem| { problems.push(problem); None });
    let cheapshark = if !has_itad || itad_failed {
        super::cheapshark::prices(appid).await.unwrap_or_else(|problem| { problems.push(problem); None })
    } else { None };
    AllPrices { itad, ggdeals, cheapshark, problems }
}

// ---- DLC ----------------------------------------------------------------------------------------

#[derive(Clone, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AllDlcDeal {
    /// The package's name as Steam sells it ("… Complete Edition").
    pub name: String,
    pub price: Option<String>,
    pub cut: u32,
    /// Core 2.5.0: the package's id, so Buy can open its own page (the DLC page's "All DLC" row).
    pub package: u64,
}

#[derive(Clone, Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct DlcInfo {
    /// DLC Steam lists for the game.
    pub count: u32,
    /// A package on sale right now that has the game and every one of its DLC.
    pub all_dlc: Option<AllDlcDeal>,
}

static DLC: LazyLock<Mutex<HashMap<u32, (Instant, DlcInfo)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// Text without markup or repeated spaces.
fn plain(html: &str) -> String {
    let mut out = String::new();
    let mut tag = false;
    for ch in html.chars() {
        match ch { '<' => tag = true, '>' => { tag = false; out.push(' ') } _ if !tag => out.push(ch), _ => {} }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A package's name and current price from its `option_text` ("Name - <span …>$79.99</span> $39.99").
fn option_parts(text: &str) -> (String, Option<String>) {
    let text = plain(text);
    match text.rsplit_once(" - ") {
        Some((name, price)) => (name.trim().to_string(), price.split_whitespace().last().map(str::to_string)),
        None => (text, None),
    }
}

/// Packages on sale in an appdetails answer: (package id, its name, its price, percent off).
fn subs_on_sale(data: &Value) -> Vec<(u64, String, Option<String>, u32)> {
    data.get("package_groups").and_then(Value::as_array).into_iter().flatten()
        .flat_map(|group| group.get("subs").and_then(Value::as_array).into_iter().flatten())
        .filter(|sub| sub.get("is_free_license").and_then(Value::as_bool) != Some(true))
        .filter_map(|sub| {
            let cut = sub.get("percent_savings").and_then(Value::as_u64).unwrap_or(0) as u32;
            let id = sub.get("packageid").and_then(|id| id.as_u64().or_else(|| id.as_str()?.parse().ok()))?;
            let (name, price) = option_parts(sub.get("option_text").and_then(Value::as_str).unwrap_or_default());
            (cut > 0).then_some((id, name, price, cut))
        })
        .collect()
}

fn dlc_ids(data: &Value) -> HashSet<u64> {
    data.get("dlc").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_u64).collect()
}

/// Whether a packagedetails answer's apps cover the game and all its DLC.
fn covers(package: &Value, appid: u64, dlc: &HashSet<u64>) -> bool {
    let apps: HashSet<u64> = package.get("apps").and_then(Value::as_array).into_iter().flatten()
        .filter_map(|app| app.get("id").and_then(Value::as_u64)).collect();
    !dlc.is_empty() && apps.contains(&appid) && dlc.iter().all(|id| apps.contains(id))
}

pub async fn dlc(appid: u32) -> Result<DlcInfo, String> {
    if let Some((at, kept)) = DLC.lock().ok().and_then(|cache| cache.get(&appid).cloned()) {
        if at.elapsed() < KEEP { return Ok(kept); }
    }
    const UNREACHABLE: &str = "Couldn't reach Steam";
    let answer = get_json(client().get("https://store.steampowered.com/api/appdetails").query(&[("appids", appid.to_string())]))
        .await.ok_or(UNREACHABLE)?;
    let data = answer.pointer(&format!("/{appid}/data")).cloned().unwrap_or(Value::Null);
    let dlc = dlc_ids(&data);
    let mut info = DlcInfo { count: dlc.len() as u32, all_dlc: None };
    if !dlc.is_empty() {
        for (package, name, price, cut) in subs_on_sale(&data).into_iter().take(6) {
            let details = get_json(client().get("https://store.steampowered.com/api/packagedetails").query(&[("packageids", package.to_string())])).await;
            let Some(found) = details.as_ref().and_then(|details| details.pointer(&format!("/{package}/data"))) else { continue };
            if covers(found, appid as u64, &dlc) {
                info.all_dlc = Some(AllDlcDeal { name, price, cut, package });
                break;
            }
        }
    }
    if let Ok(mut cache) = DLC.lock() { cache.insert(appid, (Instant::now(), info.clone())); }
    Ok(info)
}

/// What Core already knows about these games' DLC, without asking (store tiles show the badge once known).
pub fn dlc_known(ids: &[u32]) -> HashMap<u32, DlcInfo> {
    let Ok(cache) = DLC.lock() else { return HashMap::new() };
    ids.iter().filter_map(|id| cache.get(id).filter(|(at, _)| at.elapsed() < KEEP).map(|(_, info)| (*id, info.clone()))).collect()
}

// ---- Sorted lists -------------------------------------------------------------------------------

#[derive(Serialize)]
pub struct Page {
    games: Vec<Game>,
    more: bool,
}

const PAGE: u32 = 50;

/// Steam's own sort for its search results; None keeps the list's own order.
fn steam_sort(sort: &str) -> Option<&'static str> {
    match sort { "price" => Some("Price_ASC"), "reviews" => Some("Reviews_DESC"), "newest" => Some("Released_DESC"), "name" => Some("Name_ASC"), _ => None }
}

/// The app id in a search result's image address; bundles and packages have none.
fn appid_in_logo(logo: &str) -> Option<u32> {
    let rest = &logo[logo.find("/apps/")? + "/apps/".len()..];
    rest.split('/').next()?.parse().ok()
}

/// One page of a store list ("top", "new", "deals", "soon"), in Steam's sort and only Deck verified games if asked.
pub async fn list(list: &str, tag: Option<u32>, start: u32, sort: &str, deck: bool, language: &str) -> Result<Page, String> {
    const UNREACHABLE: &str = "Couldn't reach Steam";
    let mut query: Vec<(&str, String)> = vec![("json", "1".into()), ("category1", "998".into()), ("count", PAGE.to_string()), ("start", start.to_string()), ("l", language.into())];
    query.extend(match list {
        "new" => vec![("filter", "popularnew".to_string())],
        "deals" => vec![("specials", "1".to_string())],
        "soon" => vec![("filter", "popularcomingsoon".to_string())],
        _ => vec![("filter", "topsellers".to_string())],
    });
    match steam_sort(sort) {
        Some(order) => query.push(("sort_by", order.into())),
        None if list == "new" => query.push(("sort_by", "Released_DESC".into())),
        None => {}
    }
    if deck { query.push(("deck_compatibility", "3".into())); }
    if let Some(tag) = tag { query.push(("tags", tag.to_string())); }
    let answer = get_json(client().get("https://store.steampowered.com/search/results/").query(&query)).await.ok_or(UNREACHABLE)?;
    let results = answer.get("items").and_then(Value::as_array).ok_or(UNREACHABLE)?;
    let mut seen = HashSet::new();
    let ids: Vec<u32> = results.iter().filter_map(|item| appid_in_logo(item.get("logo")?.as_str()?)).filter(|id| seen.insert(*id)).collect();
    let names = crate::steam_store::genre_names(language).await.unwrap_or_default();
    let games = if ids.is_empty() { Vec::new() } else { crate::steam_store::games_of(&ids, language, &names).await.ok_or(UNREACHABLE)? };
    Ok(Page { games, more: !results.is_empty() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_package_on_sale_with_every_dlc_counts_as_all_dlc() {
        let data = json!({"dlc": [11, 12], "package_groups": [{"subs": [
            {"packageid": 100, "percent_savings": 0, "option_text": "Game - $59.99"},
            {"packageid": 200, "percent_savings": 50, "option_text": "Game Complete Edition - <span class=\"discount_original_price\">$79.99</span> $39.99"}]}]});
        let subs = subs_on_sale(&data);
        assert_eq!(subs, vec![(200, "Game Complete Edition".to_string(), Some("$39.99".to_string()), 50)]);
        let dlc = dlc_ids(&data);
        assert!(covers(&json!({"apps": [{"id": 10}, {"id": 11}, {"id": 12}]}), 10, &dlc));
        assert!(!covers(&json!({"apps": [{"id": 10}, {"id": 11}]}), 10, &dlc));
        assert_eq!(steam_sort("reviews"), Some("Reviews_DESC"));
        assert_eq!(appid_in_logo("https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/620/capsule_sm_120.jpg"), Some(620));
    }
}
