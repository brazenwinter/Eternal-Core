//! The store's Exclusives tab (Core 2.1.0, board T20Store): games Steam doesn't sell, each bought on its own store.
//!
//! - Free this week: Epic's public free-games feed (store-site-backend-static.ak.epicgames.com/freeGamesPromotions),
//!   free now and coming next, with their dates.
//! - Epic exclusives: Epic's store search (the same GraphQL Core reads for metadata), newest releases plus a few
//!   well-known Epic titles, kept only when Steam doesn't sell them.
//! - GOG: GOG's public catalogue by best sellers, kept only when Steam doesn't sell them.
//! - EA app, Battle.net: no public lists exist, so IsThereAnyDeal's list for that shop, only with its key.
//!   Core 2.2.0: the Ubisoft section is gone. IsThereAnyDeal lists no Ubisoft deals, so it was always empty.
//! - PC Game Pass comes from Aster's own catalogue in the frontend, which asks `not_on_steam` for its titles.
//!
//! "Not on Steam" (ggdeals-stores.md's plan): IsThereAnyDeal's game info names a Steam app (with its key, for games
//! it lists), else Steam's own store search for the title: an exact match (edition words aside) means Steam sells it,
//! a near match is unsure and stays out, no match means it's an exclusive. Coming-soon pages are in Steam's search,
//! so they count as on Steam. Answers are kept 7 days in %LOCALAPPDATA%\Core\Store\steam-check.json, so a timed
//! exclusive drops off once it reaches Steam. The file is read before it's ever written, written through a
//! temporary file, keeps its previous copy, and is never written emptier than it was.
//!
//! Buying opens the store's own page in Core's Edge window (or IsThereAnyDeal's deal link, which goes on to the
//! shop); `open` only takes addresses on these stores' own sites. No key sites on this tab.

use futures::stream::{self, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

/// How long a store list is kept in memory before it's read again.
const LIST_KEEP: Duration = Duration::from_secs(6 * 3600);
/// How long a Steam check holds.
const CHECK_KEEP_SECS: i64 = 7 * 24 * 3600;
/// The most games each section shows, and how many it looks through to find them.
const SHOWN: usize = 12;
const LOOKED_AT: usize = 30;

pub(crate) static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .timeout(Duration::from_secs(15)).user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Core").build().unwrap_or_default());

#[derive(Clone, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    /// "<store>:<its id>", unique on the tab.
    pub id: String,
    pub title: String,
    /// The store's name as Core shows it ("Epic", "GOG", "EA app", "Ubisoft", "Battle.net").
    pub store: &'static str,
    /// The price as the store writes it; None when Core doesn't know it.
    pub price: Option<String>,
    pub free: bool,
    pub cut: u32,
    /// Wide art (about 16:9), then tall art, when the store has them.
    pub wide: Option<String>,
    pub tall: Option<String>,
    /// The page Buy opens (checked again by `open`).
    pub link: String,
    /// Free games: when the offer starts and ends (ISO 8601, as Epic writes them).
    pub starts: Option<String>,
    pub ends: Option<String>,
    /// Free games: "now" or "next".
    pub when: Option<&'static str>,
}

#[derive(Clone, Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub id: &'static str,
    pub items: Vec<Item>,
    /// Set when the store didn't answer (the tab hides the section and says nothing more).
    pub failed: bool,
}

// ---- The Steam check, kept on disk ---------------------------------------------------------------

#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Verdict { OnSteam, NotOnSteam, Unsure }

#[derive(Clone, Serialize, Deserialize, Debug)]
struct Checked { verdict: Verdict, at: i64 }

#[derive(Default)]
struct Checks { loaded: bool, map: HashMap<String, Checked>, stored: usize }

static CHECKS: LazyLock<Mutex<Checks>> = LazyLock::new(|| Mutex::new(Checks::default()));

fn now() -> i64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|time| time.as_secs() as i64).unwrap_or(0) }

/// Today's date in UTC as "YYYY-MM-DD" (the civil-from-days conversion).
fn today() -> String {
    let days = now().div_euclid(86_400);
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

fn folder() -> Option<PathBuf> { std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("Store")) }

fn read_checks(path: &std::path::Path) -> Option<HashMap<String, Checked>> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

/// Reads the kept checks once (a damaged file falls back to its previous copy).
fn load_checks() {
    let Ok(mut checks) = CHECKS.lock() else { return };
    if checks.loaded { return; }
    checks.loaded = true;
    let Some(dir) = folder() else { return };
    let found = read_checks(&dir.join("steam-check.json")).or_else(|| read_checks(&dir.join("steam-check.json.prev"))).unwrap_or_default();
    checks.stored = found.len();
    // Answers from before this run count until they're 7 days old; fresher ones from this run win.
    for (title, checked) in found { checks.map.entry(title).or_insert(checked); }
}

/// Writes the checks: never before they were read, never emptier than what's on disk, through a temporary file,
/// keeping the previous copy.
fn save_checks() {
    let Ok(mut checks) = CHECKS.lock() else { return };
    if !checks.loaded { return; }
    let fresh: HashMap<&String, &Checked> = checks.map.iter().filter(|(_, c)| now() - c.at < CHECK_KEEP_SECS).collect();
    if fresh.is_empty() || fresh.len() * 2 < checks.stored { return; }
    let Some(dir) = folder() else { return };
    if std::fs::create_dir_all(&dir).is_err() { return; }
    let Ok(text) = serde_json::to_string(&fresh) else { return };
    let path = dir.join("steam-check.json");
    let temporary = dir.join("steam-check.json.tmp");
    if std::fs::write(&temporary, text).is_err() { return; }
    if path.is_file() { let _ = std::fs::copy(&path, dir.join("steam-check.json.prev")); }
    if std::fs::rename(&temporary, &path).is_ok() { checks.stored = fresh.len(); }
}

const EDITIONS: &[&str] = &["game of the year edition", "goty edition", "standard edition", "deluxe edition", "digital deluxe edition",
    "definitive edition", "complete edition", "ultimate edition", "gold edition", "enhanced edition", "pc edition", "edition"];

/// A title reduced for comparing: lower case, no ™/®/©, letters, digits and single spaces, no edition words.
pub fn normalise(title: &str) -> String {
    let lower = title.to_lowercase().replace(['\u{2122}', '\u{00AE}', '\u{00A9}'], "").replace('&', " and ");
    let mut text: String = lower.chars().map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect::<String>()
        .split_whitespace().collect::<Vec<_>>().join(" ");
    for words in EDITIONS {
        if let Some(rest) = text.strip_suffix(words) { text = rest.trim_end().to_string(); break; }
    }
    text
}

/// The verdict from Steam's store search answer for a title.
fn verdict_from(wanted: &str, answer: &Value) -> Verdict {
    let names: Vec<String> = answer.get("items").and_then(Value::as_array).into_iter().flatten()
        .filter(|item| item.get("type").and_then(Value::as_str).is_none_or(|kind| kind == "app"))
        .filter_map(|item| item.get("name").and_then(Value::as_str)).map(normalise).collect();
    if names.iter().any(|name| name == wanted) { return Verdict::OnSteam; }
    // "Alan Wake" for "Alan Wake 2" is another game; "Fortnite Festival" for "Fortnite" might be the same one.
    if names.iter().any(|name| name.starts_with(&format!("{wanted} ")) || name.replace(' ', "") == wanted.replace(' ', "")) { return Verdict::Unsure; }
    Verdict::NotOnSteam
}

async fn steam_search(wanted: &str) -> Option<Verdict> {
    let answer: Value = CLIENT.get("https://store.steampowered.com/api/storesearch/").query(&[("term", wanted), ("l", "english"), ("cc", "US")])
        .send().await.ok()?.error_for_status().ok()?.json().await.ok()?;
    Some(verdict_from(wanted, &answer))
}

/// Whether Steam sells a game; None when Core can't tell right now (not kept).
async fn check(title: &str, itad_id: Option<&str>) -> Option<Verdict> {
    let wanted = normalise(title);
    if wanted.is_empty() { return None; }
    load_checks();
    if let Some(kept) = CHECKS.lock().ok().and_then(|checks| checks.map.get(&wanted).cloned()) {
        if now() - kept.at < CHECK_KEEP_SECS { return Some(kept.verdict); }
    }
    let itad = match itad_id { Some(id) => super::itad::on_steam(id).await, None => None };
    let verdict = if itad == Some(true) { Verdict::OnSteam } else { steam_search(&wanted).await? };
    if let Ok(mut checks) = CHECKS.lock() { checks.map.insert(wanted, Checked { verdict, at: now() }); }
    Some(verdict)
}

/// Keeps the games Steam doesn't sell, in order, up to SHOWN (four checks at a time).
pub(crate) async fn only_exclusives(items: Vec<(Item, Option<String>)>) -> Vec<Item> {
    let verdicts: Vec<(Item, Option<Verdict>)> = stream::iter(items.into_iter().take(LOOKED_AT))
        .map(|(item, itad)| async move { let verdict = check(&item.title, itad.as_deref()).await; (item, verdict) })
        .buffered(4).collect().await;
    save_checks();
    verdicts.into_iter().filter(|(_, verdict)| *verdict == Some(Verdict::NotOnSteam)).map(|(item, _)| item).take(SHOWN).collect()
}

/// For the frontend's lists (PC Game Pass): true for each title Steam doesn't sell, false when it does or Core isn't sure.
pub async fn not_on_steam(titles: Vec<String>) -> Vec<bool> {
    let verdicts: Vec<Option<Verdict>> = stream::iter(titles.into_iter().take(60))
        .map(|title| async move { check(&title, None).await }).buffered(4).collect().await;
    save_checks();
    verdicts.into_iter().map(|verdict| verdict == Some(Verdict::NotOnSteam)).collect()
}

// ---- Epic ---------------------------------------------------------------------------------------

pub(crate) fn country_code(country: &str) -> String {
    let code: String = country.chars().filter(char::is_ascii_alphabetic).take(2).collect::<String>().to_uppercase();
    if code.len() == 2 { code } else { "US".into() }
}

fn epic_image(images: Option<&Value>, kinds: &[&str]) -> Option<String> {
    let images = images?.as_array()?;
    kinds.iter().find_map(|kind| images.iter().find(|image| image.get("type").and_then(Value::as_str) == Some(kind))
        .and_then(|image| image.get("url")?.as_str()).filter(|url| url.starts_with("https://")).map(str::to_string))
}

/// The game's page on Epic: its product page slug, or the free-games page when Epic hasn't named it yet.
fn epic_link(element: &Value) -> String {
    let slug = element.pointer("/catalogNs/mappings").and_then(Value::as_array).into_iter().flatten()
        .find(|mapping| mapping.get("pageType").and_then(Value::as_str).is_none_or(|kind| kind == "productHome"))
        .and_then(|mapping| mapping.get("pageSlug")?.as_str())
        .or_else(|| element.pointer("/offerMappings/0/pageSlug").and_then(Value::as_str))
        .or_else(|| element.get("productSlug").and_then(Value::as_str).map(|slug| slug.trim_end_matches("/home")))
        .filter(|slug| !slug.is_empty() && slug.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
    match slug {
        Some(slug) => format!("https://store.epicgames.com/p/{slug}"),
        None => "https://store.epicgames.com/free-games".to_string(),
    }
}

/// A free offer's dates, from `promotions.<list>[].promotionalOffers[]`, when it's free (100% off).
fn free_window(element: &Value, list: &str) -> Option<(String, String)> {
    element.pointer(&format!("/promotions/{list}")).and_then(Value::as_array).into_iter().flatten()
        .flat_map(|group| group.get("promotionalOffers").and_then(Value::as_array).into_iter().flatten())
        .find(|offer| offer.pointer("/discountSetting/discountPercentage").and_then(Value::as_u64) == Some(0))
        .and_then(|offer| Some((offer.get("startDate")?.as_str()?.to_string(), offer.get("endDate")?.as_str()?.to_string())))
}

fn free_items(answer: &Value) -> Vec<Item> {
    let mut now_free = Vec::new();
    let mut next = Vec::new();
    for element in answer.pointer("/data/Catalog/searchStore/elements").and_then(Value::as_array).into_iter().flatten() {
        let Some(title) = element.get("title").and_then(Value::as_str).map(str::trim).filter(|title| !title.is_empty()) else { continue };
        let (when, window) = match (free_window(element, "promotionalOffers"), free_window(element, "upcomingPromotionalOffers")) {
            (Some(window), _) => ("now", window),
            (None, Some(window)) => ("next", window),
            _ => continue,
        };
        let id = element.get("id").and_then(Value::as_str).unwrap_or(title);
        let item = Item {
            id: format!("epic-free:{id}"),
            title: title.to_string(),
            store: "Epic",
            price: element.pointer("/price/totalPrice/fmtPrice/originalPrice").and_then(Value::as_str).map(str::to_string),
            free: true,
            cut: 100,
            wide: epic_image(element.get("keyImages"), &["OfferImageWide", "DieselStoreFrontWide", "featuredMedia", "Thumbnail"]),
            tall: epic_image(element.get("keyImages"), &["OfferImageTall", "DieselStoreFrontTall", "Thumbnail"]),
            link: epic_link(element),
            starts: Some(window.0),
            ends: Some(window.1),
            when: Some(when),
        };
        if when == "now" { now_free.push(item) } else { next.push(item) }
    }
    next.sort_by(|a, b| a.starts.cmp(&b.starts));
    now_free.into_iter().chain(next).take(6).collect()
}

pub(crate) async fn epic_free(country: &str) -> Result<Vec<Item>, String> {
    let country = country_code(country);
    let answer: Value = CLIENT.get("https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions")
        .query(&[("locale", "en-US"), ("country", country.as_str()), ("allowCountries", country.as_str())])
        .send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    Ok(free_items(&answer))
}

const EPIC_LIST: &str = "query searchStoreQuery($keywords: String, $country: String!, $locale: String, $sortBy: String, $sortDir: String, $count: Int, $onSale: Boolean) {
  Catalog { searchStore(keywords: $keywords, country: $country, locale: $locale, category: \"games/edition/base\", count: $count, sortBy: $sortBy, sortDir: $sortDir, onSale: $onSale) {
    elements { id title releaseDate productSlug keyImages { type url } seller { name }
      catalogNs { mappings(pageType: \"productHome\") { pageSlug pageType } }
      price(country: $country) { totalPrice { discountPrice originalPrice discount fmtPrice(locale: $locale) { originalPrice discountPrice } } } }
  } }
}";

/// Well-known Epic titles, each checked against Steam like the rest (one that reaches Steam drops out by itself).
const EPIC_KNOWN: &[&str] = &["Alan Wake 2", "Fortnite", "Unreal Tournament", "Fall Guys", "Rocket League"];

pub(crate) fn epic_items(answer: &Value) -> Vec<Item> {
    answer.pointer("/data/Catalog/searchStore/elements").and_then(Value::as_array).into_iter().flatten().filter_map(|element| {
        let title = element.get("title").and_then(Value::as_str)?.trim().to_string();
        let total = element.pointer("/price/totalPrice");
        let amount = total.and_then(|t| t.get("discountPrice")).and_then(Value::as_u64);
        let shown = total.and_then(|t| t.pointer("/fmtPrice/discountPrice")).and_then(Value::as_str).map(str::to_string);
        let original = total.and_then(|t| t.get("originalPrice")).and_then(Value::as_u64).unwrap_or(0);
        let free = amount == Some(0);
        Some(Item {
            id: format!("epic:{}", element.get("id").and_then(Value::as_str).unwrap_or(&title)),
            price: if free { None } else { shown.filter(|text| text != "0") },
            free,
            cut: match (amount, original) { (Some(now), was) if was > now && was > 0 => (((was - now) * 100) / was) as u32, _ => 0 },
            wide: epic_image(element.get("keyImages"), &["OfferImageWide", "DieselStoreFrontWide", "Thumbnail"]),
            tall: epic_image(element.get("keyImages"), &["OfferImageTall", "DieselStoreFrontTall"]),
            link: epic_link(element),
            store: "Epic", starts: None, ends: None, when: None, title,
        })
    }).collect()
}

/// Core 2.5.0: Epic's GraphQL turned the bare POST away on every visit (his 2.4.0 log: "epic didn't load"). Asked now
/// as Epic's own store page asks (its origin and referrer, a browser's accept headers), and Epic's answer is logged
/// (the HTTP status only), so the log says whether Epic is refusing or unreachable.
pub(crate) async fn epic_query(variables: Value) -> Option<Value> {
    let sent = CLIENT.post("https://store.epicgames.com/graphql")
        .header("Content-Type", "application/json")
        .header("Accept", "application/json, text/plain, */*")
        .header("Accept-Language", "en-US,en;q=0.9")
        .header("Origin", "https://store.epicgames.com")
        .header("Referer", "https://store.epicgames.com/en-US/browse")
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0")
        .json(&json!({ "query": EPIC_LIST, "variables": variables })).send().await;
    let answer = match sent {
        Ok(answer) => answer,
        Err(error) => { crate::log::info(&format!("[core] store: epic unreachable ({})", if error.is_timeout() { "timed out" } else { "no connection" })); return None; }
    };
    let status = answer.status();
    if !status.is_success() { crate::log::info(&format!("[core] store: epic answered {}", status.as_u16())); return None; }
    let body: Option<Value> = answer.json().await.ok();
    if body.as_ref().and_then(|body| body.pointer("/data/Catalog/searchStore/elements")).is_none() {
        crate::log::info(&format!("[core] store: epic answered {} without a list{}", status.as_u16(),
            if body.as_ref().and_then(|body| body.get("errors")).is_some() { " (it named errors)" } else { "" }));
        return None;
    }
    body
}

pub(crate) async fn epic_exclusives(country: &str) -> Result<Vec<Item>, String> {
    let country = country_code(country);
    let mut found: Vec<Item> = Vec::new();
    // The well-known titles first: each search's best hit, when its name matches.
    // Owned titles: a stream over borrowed ones makes the command's future not Send.
    let queries: Vec<(String, String)> = EPIC_KNOWN.iter().map(|title| (title.to_string(), country.clone())).collect();
    let known = stream::iter(queries).map(|(title, country): (String, String)| async move {
        let answer = epic_query(json!({ "keywords": title, "country": country, "locale": "en-US", "count": 5 })).await?;
        epic_items(&answer).into_iter().find(|item| normalise(&item.title) == normalise(&title))
    }).buffered(3).collect::<Vec<_>>().await;
    found.extend(known.into_iter().flatten());
    let newest = epic_query(json!({ "country": country, "locale": "en-US", "sortBy": "releaseDate", "sortDir": "DESC", "count": 40 })).await;
    let reached = newest.is_some();
    // Released ones only: a game that isn't out yet may still come to Steam.
    let today = today();
    if let Some(answer) = newest {
        let released: Vec<&Value> = answer.pointer("/data/Catalog/searchStore/elements").and_then(Value::as_array).into_iter().flatten()
            .filter(|element| element.get("releaseDate").and_then(Value::as_str).is_some_and(|day| day.get(..10).is_some_and(|day| day <= today.as_str())))
            .collect();
        found.extend(epic_items(&json!({"data": {"Catalog": {"searchStore": {"elements": released}}}})));
    }
    if found.is_empty() && !reached { return Err("Couldn't reach Epic".into()); }
    let mut seen = std::collections::HashSet::new();
    found.retain(|item| seen.insert(normalise(&item.title)));
    Ok(found)
}

// ---- GOG ----------------------------------------------------------------------------------------

pub(crate) fn gog_items(answer: &Value) -> Vec<Item> {
    answer.get("products").and_then(Value::as_array).into_iter().flatten().filter_map(|product| {
        let title = product.get("title").and_then(Value::as_str)?.trim().to_string();
        let id = product.get("id").and_then(|v| v.as_str().map(str::to_string).or_else(|| v.as_u64().map(|n| n.to_string())))?;
        let slug = product.get("slug").and_then(Value::as_str).filter(|slug| slug.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'));
        let link = product.get("storeLink").and_then(Value::as_str).filter(|url| url.starts_with("https://www.gog.com/")).map(str::to_string)
            .or_else(|| slug.map(|slug| format!("https://www.gog.com/en/game/{slug}")))?;
        let price = product.pointer("/price/final").and_then(Value::as_str).map(str::to_string);
        let free = product.pointer("/price/finalMoney/amount").and_then(Value::as_str).and_then(|n| n.parse::<f64>().ok()) == Some(0.0);
        let cut = product.pointer("/price/discount").and_then(Value::as_str)
            .and_then(|text| text.trim_matches(|c: char| !c.is_ascii_digit()).parse::<u32>().ok()).unwrap_or(0);
        let https = |key: &str| product.get(key).and_then(Value::as_str).filter(|url| url.starts_with("https://")).map(str::to_string);
        Some(Item { id: format!("gog:{id}"), price: if free { None } else { price }, free, cut, wide: https("coverHorizontal"), tall: https("coverVertical"),
            link, store: "GOG", starts: None, ends: None, when: None, title })
    }).collect()
}

pub(crate) async fn gog_bestsellers(country: &str) -> Result<Vec<Item>, String> {
    let answer: Value = CLIENT.get("https://catalog.gog.com/v1/catalog").query(&[("limit", "48"), ("order", "desc:bestselling"),
        ("productType", "in:game"), ("locale", "en-US"), ("countryCode", &country_code(country))])
        .send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    Ok(gog_items(&answer))
}

// ---- EA app, Ubisoft, Battle.net through IsThereAnyDeal ------------------------------------------

async fn itad_shop(names: &[&str], store: &'static str, country: &str) -> Result<Vec<(Item, Option<String>)>, String> {
    if super::vault::get("itad-key").is_none() { return Ok(Vec::new()); }
    let Some(shop) = super::itad::shop_id(names, country).await else { return Ok(Vec::new()) };
    let list = super::itad::listings(shop, country, 60).await?;
    Ok(list.into_iter().filter_map(|listing| {
        let link = listing.url.filter(|url| allowed(url))?;
        let free = listing.price.as_deref().is_some_and(|price| price.chars().any(|c| c.is_ascii_digit()) && price.chars().filter(char::is_ascii_digit).all(|c| c == '0'));
        Some((Item { id: format!("{}:{}", store.to_ascii_lowercase().replace([' ', '.'], ""), listing.id), title: listing.title, store,
            price: if free { None } else { listing.price }, free, cut: listing.cut, wide: listing.art, tall: None, link, starts: None, ends: None, when: None },
            Some(listing.id)))
    }).collect())
}

// ---- The tab ------------------------------------------------------------------------------------

static LISTS: LazyLock<Mutex<HashMap<String, (Instant, Vec<Section>)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// Every section, in the tab's order (PC Game Pass is the frontend's), each with the games Steam doesn't sell.
pub async fn sections(country: &str) -> Vec<Section> {
    let country = country_code(country);
    // Core 2.2.0: kept apart with and without the IsThereAnyDeal key, so adding the key fills EA app and Battle.net
    // straight away (only whether it's there matters here).
    let cache = format!("{country}:{}", super::vault::get("itad-key").is_some());
    if let Some((at, kept)) = LISTS.lock().ok().and_then(|lists| lists.get(&cache).cloned()) {
        if at.elapsed() < LIST_KEEP { return kept; }
    }
    let plain = |found: Result<Vec<Item>, String>| found.map(|items| items.into_iter().map(|item| (item, None)).collect::<Vec<_>>());
    let (free, epic, gog, ea, battlenet) = futures::join!(
        epic_free(&country),
        async { plain(epic_exclusives(&country).await) },
        async { plain(gog_bestsellers(&country).await) },
        itad_shop(&["EA Store", "EA App", "EA"], "EA app", &country),
        itad_shop(&["Blizzard", "Battle.net"], "Battle.net", &country),
    );
    let mut out = vec![match free {
        Ok(items) => { keep_good(&cache, "free", &items); Section { id: "free", items, failed: false } }
        Err(error) => { crate::log::info(&format!("[core] exclusives: Epic's free games didn't load ({error})")); last_good(&cache, "free") }
    }];
    for (id, found) in [("epic", epic), ("ea", ea), ("battlenet", battlenet), ("gog", gog)] {
        out.push(match found {
            Ok(items) => { let items = only_exclusives(items).await; keep_good(&cache, id, &items); Section { id, items, failed: false } }
            Err(error) => { crate::log::info(&format!("[core] exclusives: {id} didn't load ({error})")); last_good(&cache, id) }
        });
    }
    // Core 2.2.0: one line per read, so an empty section can be told from a failed one in Core's log.
    crate::log::info(&format!("[core] exclusives: {}", out.iter()
        .map(|section| if section.failed { format!("{} failed", section.id) } else { format!("{} {}", section.id, section.items.len()) })
        .collect::<Vec<_>>().join(", ")));
    let complete = !out.iter().any(|section| section.failed);
    if complete {
        if let Ok(mut lists) = LISTS.lock() { lists.insert(cache, (Instant::now(), out.clone())); }
    }
    out
}

/// Core 2.5.0 (Epic failed on every visit, so nothing was ever kept and every store was read again each time): each
/// section keeps its last good list. A section that fails now shows that list (still marked failed, so it's asked
/// again next visit) instead of going empty.
static GOOD: LazyLock<Mutex<HashMap<String, Vec<Item>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn keep_good(cache: &str, id: &str, items: &[Item]) {
    if items.is_empty() { return; }
    if let Ok(mut good) = GOOD.lock() { good.insert(format!("{cache}:{id}"), items.to_vec()); }
}

fn last_good(cache: &str, id: &'static str) -> Section {
    let items = GOOD.lock().ok().and_then(|good| good.get(&format!("{cache}:{id}")).cloned()).unwrap_or_default();
    if !items.is_empty() { crate::log::info(&format!("[core] exclusives: {id} shows its last good list ({} games)", items.len())); }
    Section { id, items, failed: true }
}

/// The stores' own sites (and IsThereAnyDeal's deal links, which go on to them).
fn allowed(url: &str) -> bool {
    let Ok(parsed) = tauri::Url::parse(url) else { return false };
    if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() || parsed.port().is_some() { return false; }
    let Some(host) = parsed.host_str().map(str::to_ascii_lowercase) else { return false };
    ["store.epicgames.com", "www.gog.com", "gog.com", "www.ea.com", "ea.com", "store.ubisoft.com", "shop.battle.net", "us.shop.battle.net",
        "eu.shop.battle.net", "itad.link", "isthereanydeal.com"]
        .iter().any(|own| host == *own || (own.matches('.').count() == 1 && host.ends_with(&format!(".{own}"))))
}

/// Opens a game's page on its own store in Core's Edge app window.
pub async fn open(app: AppHandle, url: String, store: String) -> Result<(), String> {
    if !allowed(&url) { return Err("Core only opens the store's own page".into()); }
    let store: String = store.chars().filter(|c| c.is_ascii_alphanumeric()).take(20).collect::<String>().to_ascii_lowercase();
    let host = tauri::Url::parse(&url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_default();
    crate::log::info(&format!("[core] exclusives: {store} page ({host}) in Edge"));
    #[cfg(windows)]
    {
        let id = format!("core-exclusive:{store}");
        tauri::async_runtime::spawn_blocking(move || crate::launcher::open_site_window(&app, &url, id))
            .await.map_err(|error| error.to_string())?
    }
    #[cfg(not(windows))]
    { let _ = (app, url); Err("Only on Windows".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_compare_without_marks_or_editions() {
        assert_eq!(normalise("Alan Wake 2™ Deluxe Edition"), "alan wake 2");
        assert_eq!(normalise("Tom Clancy's Rainbow Six® Siege"), "tom clancy s rainbow six siege");
        assert_eq!(normalise("Ratchet & Clank"), "ratchet and clank");
    }

    #[test]
    fn steams_search_decides() {
        let answer = json!({"items": [{"type": "app", "name": "Alan Wake"}, {"type": "app", "name": "Alan Wake's American Nightmare"}]});
        assert_eq!(verdict_from("alan wake 2", &answer), Verdict::NotOnSteam);
        assert_eq!(verdict_from("alan wake", &answer), Verdict::OnSteam);
        let answer = json!({"items": [{"type": "app", "name": "Fortnite Festival Pass"}]});
        assert_eq!(verdict_from("fortnite", &answer), Verdict::Unsure);
        assert_eq!(verdict_from("hob", &json!({"items": []})), Verdict::NotOnSteam);
    }

    #[test]
    fn free_games_now_and_next() {
        let answer = json!({"data": {"Catalog": {"searchStore": {"elements": [
            {"id": "a", "title": "Hob", "catalogNs": {"mappings": [{"pageSlug": "hob", "pageType": "productHome"}]},
             "promotions": {"promotionalOffers": [], "upcomingPromotionalOffers": [{"promotionalOffers": [
                {"startDate": "2026-12-23T16:00:00.000Z", "endDate": "2026-12-30T16:00:00.000Z", "discountSetting": {"discountPercentage": 0}}]}]}},
            {"id": "b", "title": "Mystery Game", "productSlug": "[]",
             "promotions": {"promotionalOffers": [{"promotionalOffers": [
                {"startDate": "2026-12-21T16:00:00.000Z", "endDate": "2026-12-22T16:00:00.000Z", "discountSetting": {"discountPercentage": 0}}]}]}},
            {"id": "c", "title": "On sale", "promotions": {"promotionalOffers": [{"promotionalOffers": [
                {"startDate": "x", "endDate": "y", "discountSetting": {"discountPercentage": 50}}]}]}}]}}}});
        let items = free_items(&answer);
        assert_eq!(items.iter().map(|i| (i.title.as_str(), i.when)).collect::<Vec<_>>(), [("Mystery Game", Some("now")), ("Hob", Some("next"))]);
        assert_eq!(items[0].link, "https://store.epicgames.com/free-games");
        assert_eq!(items[1].link, "https://store.epicgames.com/p/hob");
    }

    #[test]
    fn only_the_stores_own_sites_open() {
        assert!(allowed("https://store.epicgames.com/p/hob"));
        assert!(allowed("https://www.gog.com/en/game/x"));
        assert!(allowed("https://itad.link/abc/"));
        assert!(!allowed("https://store.epicgames.com.evil.example/"));
        assert!(!allowed("http://www.gog.com/"));
        assert!(!allowed("https://gg.deals/game/x/"));
    }
}
