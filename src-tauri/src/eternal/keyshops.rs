//! Who Buy sends Vonn to (Core 1.4.0, reworked in 2.1.0).
//!
//! - "Cheapest • <shop>" lists official shops that sell Steam keys. Since Core 2.1.0 IsThereAnyDeal's DRM field
//!   decides for any shop it covers (itad.rs); this list names the ones Core knows, for CheapShark (which gives no
//!   DRM) and for shops that list none. GOG and Epic sell their own copies, not Steam keys, so they're out.
//! - Key sites: Core 2.1.0 no longer names them or opens them; Buy's "Compare key sites" opens the game's page on
//!   gg.deals instead (Vonn, 21 Dec: "just make the key shop button open gg.deals").

/// The official Steam-key shops, by a lower-case, letters-and-digits form of the names IsThereAnyDeal and
/// CheapShark use ("GreenManGaming", "Green Man Gaming", "GamesPlanet US", "Humble Store", "IndieGala Store"…),
/// and the name Core shows. Core 2.1.0 adds the official shops IsThereAnyDeal covers that Core lacked.
const STEAM_KEY_STORES: &[(&str, &str)] = &[
    ("humble", "Humble"),
    ("greenmangaming", "Green Man Gaming"),
    ("fanatical", "Fanatical"),
    ("gamesplanet", "GamesPlanet"),
    ("wingamestore", "WinGameStore"),
    ("indiegala", "IndieGala"),
    ("allyouplay", "AllYouPlay"),
    ("gamersgate", "GamersGate"),
    ("dreamgame", "Dreamgame"),
    ("gamebillet", "GameBillet"),
    ("gamesload", "Gamesload"),
    ("joybuggy", "JoyBuggy"),
    ("newegg", "Newegg"),
    ("nuuvem", "Nuuvem"),
    ("planetplay", "PlanetPlay"),
    ("playsum", "Playsum"),
    ("dlgamer", "DLGamer"),
    ("macgamestore", "MacGameStore"),
];

fn plain(name: &str) -> String {
    name.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_ascii_lowercase()
}

/// Core's name for an official shop that sells Steam keys; None for any other shop (Steam, GOG, Epic…).
/// "Humble Bundle" and "Humble Store" both count; "Humble Choice" (a subscription) doesn't.
pub fn steam_key_store(name: &str) -> Option<&'static str> {
    let name = plain(name);
    if name.contains("choice") { return None; }
    STEAM_KEY_STORES.iter().find(|(key, _)| name.starts_with(key)).map(|(_, shown)| *shown)
}

/// Core 2.0.0: where each official shop lives, for Buy's allow-list (Core opens a shop's own page only), and its
/// search page for a game, used when Core has no deal link for it. `{q}` is the game's name, encoded.
/// (plain name, shown name, domain, search page)
const SHOP_HOMES: &[(&str, &str, &str, &str)] = &[
    ("humble", "Humble", "humblebundle.com", "https://www.humblebundle.com/store/search?search={q}"),
    ("greenmangaming", "Green Man Gaming", "greenmangaming.com", "https://www.greenmangaming.com/search?query={q}"),
    ("fanatical", "Fanatical", "fanatical.com", "https://www.fanatical.com/en/search?search={q}"),
    ("gamesplanet", "GamesPlanet", "gamesplanet.com", "https://us.gamesplanet.com/search?query={q}"),
    ("wingamestore", "WinGameStore", "wingamestore.com", "https://www.wingamestore.com/search/?SearchWord={q}"),
    ("indiegala", "IndieGala", "indiegala.com", "https://www.indiegala.com/search/{q}"),
    // Core 3.5.0 (3.4.0 tour, item 16: "gamebillet didn't pull up specific game"): every shop has its own search address
    // now. The first is the one its own home page links to where that was read (GameBillet, Dreamgame, DLGamer); the
    // rest, and the alternates below, are tried in order by the shop check (shop_check.rs), which keeps one only when its
    // page lists the probe game. A shop where none works opens its home page with a line in Core.
    ("allyouplay", "AllYouPlay", "allyouplay.com", "https://www.allyouplay.com/en/search?q={q}"),
    ("gamersgate", "GamersGate", "gamersgate.com", "https://www.gamersgate.com/games/?query={q}"),
    ("dreamgame", "Dreamgame", "dreamgame.com", "https://www.dreamgame.com/search?Box=true&q={q}"),
    ("gamebillet", "GameBillet", "gamebillet.com", "https://www.gamebillet.com/search?q={q}"),
    ("joybuggy", "JoyBuggy", "joybuggy.com", "https://www.joybuggy.com/products?search={q}"),
    ("newegg", "Newegg", "newegg.com", "https://www.newegg.com/p/pl?d={q}"),
    ("nuuvem", "Nuuvem", "nuuvem.com", "https://www.nuuvem.com/us-en/catalog/search/{q}"),
    ("planetplay", "PlanetPlay", "planetplay.com", "https://www.planetplay.com/us/store/?search={q}"),
    ("dlgamer", "DLGamer", "dlgamer.com", "https://www.dlgamer.com/marketplace?q={q}"),
    ("macgamestore", "MacGameStore", "macgamestore.com", "https://www.macgamestore.com/find/?q={q}"),
];

/// Core 3.2.0 (T1): more search addresses a shop has used, tried in order after the one above when the shop check
/// (shop_check.rs) finds that one refused. Green Man Gaming answered 406 to `/search?query=` on the 3.1.0 tour.
const SEARCH_ALTERNATES: &[(&str, &[&str])] = &[
    ("greenmangaming", &["https://www.greenmangaming.com/search/?query={q}", "https://www.greenmangaming.com/search/{q}/"]),
    // Core 3.5.0 (item 16): the other forms these shops have used; the check keeps the first whose page lists the game.
    ("allyouplay", &["https://www.allyouplay.com/en/catalog?search={q}", "https://www.allyouplay.com/search?query={q}"]),
    ("gamersgate", &["https://www.gamersgate.com/search/?query={q}"]),
    ("dreamgame", &["https://www.dreamgame.com/search?q={q}"]),
    ("gamebillet", &["https://www.gamebillet.com/search?adv=true&q={q}"]),
    ("joybuggy", &["https://www.joybuggy.com/search?q={q}"]),
    ("nuuvem", &["https://www.nuuvem.com/us-en/catalog/platforms/pc/search/{q}"]),
    ("planetplay", &["https://www.planetplay.com/us/store/?q={q}"]),
    ("dlgamer", &["https://www.dlgamer.com/en/marketplace?q={q}"]),
    ("macgamestore", &["https://www.macgamestore.com/find/?s={q}", "https://www.macgamestore.com/find/{q}/"]),
];

/// Core 3.2.0: the table's key for a shop ("Green Man Gaming" → "greenmangaming").
pub fn plain_key(shop: &str) -> Option<String> { home_of(shop).map(|(key, ..)| (*key).to_owned()) }

/// Core 3.2.0: Core's name for a shop in its table.
/// Core 4.0.0 (join): the hidden shop check that used it is gone (shops slice); kept for the table's own test.
#[cfg(test)]
pub fn shown_name(shop: &str) -> Option<&'static str> { home_of(shop).map(|(_, shown, ..)| *shown) }

/// Core 3.2.0: every shop in the table, for the check once per build.
/// Core 4.0.0 (join): the hidden shop check that used it is gone (shops slice); kept for the table's own test.
#[cfg(test)]
pub fn all_keys() -> Vec<&'static str> { SHOP_HOMES.iter().map(|(key, ..)| *key).collect() }

/// Every search address Core knows for a shop, in the order tried.
fn searches_of(key: &str) -> Vec<&'static str> {
    let Some((_, _, _, search)) = SHOP_HOMES.iter().find(|(k, ..)| *k == key) else { return Vec::new() };
    if !search.contains("{q}") { return Vec::new(); }
    let mut out = vec![*search];
    if let Some((_, more)) = SEARCH_ALTERNATES.iter().find(|(k, _)| *k == key) { out.extend(more.iter().copied()); }
    out
}

fn fill(search: &str, title: &str) -> String { search.replace("{q}", &urlencoding(title, search.contains("/{q}"))) }

fn clean_title(title: Option<&str>) -> String {
    let title: String = title.unwrap_or_default().replace(['\u{2122}', '\u{00AE}', '\u{00A9}'], "").split_whitespace().collect::<Vec<_>>().join(" ");
    title.chars().take(80).collect()
}

/// Core 3.2.0 (T1): what the shop check loads for a shop: its search addresses for the probe game, and its home page.
/// Core 4.0.0 (join): the hidden shop check that used it is gone (shops slice); kept for the table's own test.
#[cfg(test)]
pub fn check_addresses(key: &str, probe: &str) -> Option<(Vec<String>, String)> {
    let (_, _, domain, search) = SHOP_HOMES.iter().find(|(k, ..)| *k == key)?;
    let home = if search.contains("{q}") { format!("https://www.{domain}/") } else { (*search).to_owned() };
    Some((searches_of(key).iter().map(|search| fill(search, probe)).collect(), home))
}

/// Core 3.2.0 (T1): the shop's n-th search address for a game (the one the check found working).
/// Core 4.0.0 (join): the hidden shop check that used it is gone (shops slice); kept for the table's own test.
#[cfg(test)]
pub fn search_at(shop: &str, n: usize, title: Option<&str>) -> Option<String> {
    let (key, ..) = home_of(shop)?;
    let search = *searches_of(key).get(n)?;
    let title = clean_title(title);
    let url = if title.is_empty() { return home_page(shop) } else { fill(search, &title) };
    shop_page(&url, shop).then_some(url)
}

/// Core 4.0.0 (3.5.0 tour, item 9): every search address Core knows for a game at a shop, in the order they're tried in Core's
/// own shop window (shop_check.rs looks in that same window for the game's page). Empty without a title or a search address.
pub fn search_addresses(shop: &str, title: Option<&str>) -> Vec<String> {
    let Some((key, ..)) = home_of(shop) else { return Vec::new() };
    let title = clean_title(title);
    if title.is_empty() { return Vec::new(); }
    searches_of(key).iter().map(|search| fill(search, &title)).filter(|url| shop_page(url, shop)).collect()
}

/// Core 3.2.0 (T1): the shop's home page (where its search was refused).
pub fn home_page(shop: &str) -> Option<String> {
    let (_, _, domain, search) = home_of(shop)?;
    let url = if search.contains("{q}") { format!("https://www.{domain}/") } else { (*search).to_owned() };
    shop_page(&url, shop).then_some(url)
}

fn home_of(shop: &str) -> Option<&'static (&'static str, &'static str, &'static str, &'static str)> {
    let name = plain(shop);
    if name.is_empty() { return None; }
    SHOP_HOMES.iter().find(|(key, ..)| name.starts_with(key))
}

/// Whether an address is the named shop's own https page: its domain or a subdomain of it. A shop Core's table
/// doesn't list counts when the address's site name is the shop's name ("Playsum" → playsum.<tld>).
pub fn shop_page(url: &str, shop: &str) -> bool {
    let Ok(url) = tauri::Url::parse(url) else { return false };
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() || url.port().is_some() { return false; }
    let Some(host) = url.host_str().map(str::to_ascii_lowercase) else { return false };
    // Never the price services themselves.
    if ["gg.deals", "isthereanydeal.com", "itad.link", "cheapshark.com"].iter().any(|own| host == *own || host.ends_with(&format!(".{own}"))) { return false; }
    match home_of(shop) {
        Some((_, _, domain, _)) => host == *domain || host.ends_with(&format!(".{domain}")),
        None => {
            let wanted = plain(shop);
            let labels: Vec<&str> = host.split('.').collect();
            wanted.len() >= 4 && labels.len() >= 2 && plain(labels[labels.len() - 2]) == wanted
        }
    }
}

/// The shop's search page for a game (or its home page when Core has no search address for it, or no name).
pub fn shop_search(shop: &str, title: Option<&str>) -> Option<String> {
    let (_, _, domain, search) = home_of(shop)?;
    let title: String = title.unwrap_or_default().replace(['\u{2122}', '\u{00AE}', '\u{00A9}'], "").split_whitespace().collect::<Vec<_>>().join(" ");
    let title: String = title.chars().take(80).collect();
    let url = if !search.contains("{q}") { search.to_string() } else if title.is_empty() { format!("https://www.{domain}/") }
        else { search.replace("{q}", &urlencoding(&title, search.contains("/{q}"))) };
    shop_page(&url, shop).then_some(url)
}

/// Percent-encodes a search term (spaces as %20 in a path, + in a query).
fn urlencoding(text: &str, in_path: bool) -> String {
    let mut out = String::new();
    for byte in text.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(byte as char),
            b' ' if !in_path => out.push('+'),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_steam_key_shops_count_as_official() {
        assert_eq!(steam_key_store("GreenManGaming"), Some("Green Man Gaming"));
        assert_eq!(steam_key_store("Green Man Gaming"), Some("Green Man Gaming"));
        assert_eq!(steam_key_store("Humble Store"), Some("Humble"));
        assert_eq!(steam_key_store("GamesPlanet UK"), Some("GamesPlanet"));
        assert_eq!(steam_key_store("IndieGala Store"), Some("IndieGala"));
        assert_eq!(steam_key_store("Humble Choice"), None);
        assert_eq!(steam_key_store("GOG"), None);
        assert_eq!(steam_key_store("Epic Game Store"), None);
        assert_eq!(steam_key_store("Steam"), None);
        assert_eq!(steam_key_store("AllYouPlay"), Some("AllYouPlay"));
    }

    #[test]
    fn shop_pages_are_allow_listed() {
        assert!(shop_page("https://www.humblebundle.com/store/portal-2", "Humble"));
        assert!(shop_page("https://us.gamesplanet.com/game/x", "GamesPlanet"));
        assert!(!shop_page("https://www.humblebundle.com.evil.example/", "Humble"));
        assert!(!shop_page("http://www.humblebundle.com/", "Humble"));
        assert!(!shop_page("https://www.fanatical.com/", "Humble"));
        assert!(!shop_page("https://gg.deals/redirect/1/", "Humble"));
        assert!(shop_page("https://www.gamersgate.com/product/x/", "GamersGate"));
        assert!(!shop_page("https://gamersgate.evil.example/", "GamersGate"));
        assert_eq!(shop_search("Green Man Gaming", Some("Portal 2")).as_deref(), Some("https://www.greenmangaming.com/search?query=Portal+2"));
        assert_eq!(shop_search("IndieGala", Some("A & B")).as_deref(), Some("https://www.indiegala.com/search/A%20%26%20B"));
        assert_eq!(shop_search("Newegg", Some("Portal 2")).as_deref(), Some("https://www.newegg.com/p/pl?d=Portal+2"));
        assert_eq!(shop_search("Newegg", None).as_deref(), Some("https://www.newegg.com/"));
        assert_eq!(shop_search("Unknown Shop", Some("x")), None);
    }

    #[test]
    fn the_shop_check_tries_each_search_address_then_the_home_page() {
        let (searches, home) = check_addresses("greenmangaming", "Portal 2").unwrap();
        assert_eq!(searches, vec!["https://www.greenmangaming.com/search?query=Portal+2", "https://www.greenmangaming.com/search/?query=Portal+2",
            "https://www.greenmangaming.com/search/Portal%202/"]);
        assert_eq!(home, "https://www.greenmangaming.com/");
        // Core 3.5.0 (item 16): the ten shops that only had a home page each have a search address now.
        let (searches, home) = check_addresses("gamebillet", "Portal 2").unwrap();
        assert_eq!(searches, vec!["https://www.gamebillet.com/search?q=Portal+2", "https://www.gamebillet.com/search?adv=true&q=Portal+2"]);
        assert_eq!(home, "https://www.gamebillet.com/");
        for key in all_keys() {
            let (searches, _) = check_addresses(key, "Portal 2").unwrap();
            assert!(!searches.is_empty(), "{key} has no search address");
            assert!(searches.iter().all(|url| url.starts_with("https://") && url.contains("Portal")), "{key}: {searches:?}");
        }
        assert_eq!(shop_search("Nuuvem", Some("Portal 2")).as_deref(), Some("https://www.nuuvem.com/us-en/catalog/search/Portal%202"));
        assert_eq!(search_at("Green Man Gaming", 1, Some("Portal 2")).as_deref(), Some("https://www.greenmangaming.com/search/?query=Portal+2"));
        assert_eq!(search_at("Green Man Gaming", 9, Some("Portal 2")), None);
        assert_eq!(home_page("Green Man Gaming").as_deref(), Some("https://www.greenmangaming.com/"));
        assert_eq!(home_page("GamesPlanet").as_deref(), Some("https://www.gamesplanet.com/"));
        assert_eq!(plain_key("Green Man Gaming").as_deref(), Some("greenmangaming"));
        assert_eq!(shown_name("GreenManGaming"), Some("Green Man Gaming"));
        assert!(all_keys().contains(&"fanatical"));
        // Core 4.0.0 (item 9): the addresses the shop window tries in turn, all on the shop's own site.
        assert_eq!(search_addresses("GameBillet", Some("Portal 2\u{2122}")), vec!["https://www.gamebillet.com/search?q=Portal+2",
            "https://www.gamebillet.com/search?adv=true&q=Portal+2"]);
        assert!(search_addresses("GameBillet", None).is_empty());
        assert!(search_addresses("Unknown Shop", Some("Portal 2")).is_empty());
        for key in all_keys() {
            let urls = search_addresses(key, Some("Tide Runner II"));
            assert!(!urls.is_empty() && urls.iter().all(|url| shop_page(url, key)), "{key}: {urls:?}");
        }
    }
}
