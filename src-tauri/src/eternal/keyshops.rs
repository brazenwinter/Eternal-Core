//! Who Buy sends Vonn to (Core 1.4.0, signed off 20 Dec).
//!
//! - "Cheapest • <shop>" only lists official shops that sell Steam keys (Humble, Green Man Gaming, Fanatical,
//!   GamesPlanet, WinGameStore, IndieGala). GOG and Epic sell their own copies, not Steam keys, so they're out.
//! - "Key Site • <site>" adds each key site's usual fees from Core's own table, labelled as estimates: the site
//!   shows the final total before anyone pays.
//!
//! Also the price reader shared by the gg.deals page reader (ggdeals_page.rs).

/// The official Steam-key shops, by a lower-case, letters-and-digits form of the names IsThereAnyDeal and gg.deals
/// use ("GreenManGaming", "Green Man Gaming", "GamesPlanet US", "Humble Store", "IndieGala Store"…), and the name
/// Core shows.
const STEAM_KEY_STORES: &[(&str, &str)] = &[
    ("humble", "Humble"),
    ("greenmangaming", "Green Man Gaming"),
    ("fanatical", "Fanatical"),
    ("gamesplanet", "GamesPlanet"),
    ("wingamestore", "WinGameStore"),
    ("indiegala", "IndieGala"),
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

/// A key site's usual fees, as a share of the price plus a fixed part, in the price's currency. Estimates kept by
/// Core: payment and service fees at checkout, for a card payment, as the sites listed them in December 2026.
/// Sites not listed here count as no fee (the total says "fees not known").
const KEY_SITE_FEES: &[(&str, &str, f64, f64)] = &[
    // (plain name, shown name, percent, fixed)
    ("eneba", "Eneba", 5.0, 0.99),
    ("instantgaming", "Instant Gaming", 0.0, 0.0),
    ("yuplay", "Yuplay", 0.0, 0.0),
    ("g2a", "G2A", 6.5, 0.99),
    ("kinguin", "Kinguin", 6.0, 0.99),
    ("gamivo", "Gamivo", 4.5, 0.49),
    ("k4g", "K4G", 3.0, 0.49),
    ("cdkeys", "CDKeys", 0.0, 0.0),
    ("hrkgame", "HRK Game", 3.0, 0.0),
    ("driffle", "Driffle", 5.0, 0.49),
    ("gameseal", "GameSeal", 4.0, 0.49),
    ("mmoga", "MMOGA", 0.0, 0.0),
    ("gamesdeal", "GamesDeal", 3.0, 0.0),
    ("difmark", "Difmark", 4.0, 0.0),
    ("allyouplay", "AllYouPlay", 0.0, 0.0),
    ("2game", "2Game", 0.0, 0.0),
];

/// A key site's shown name and its fees on a price, rounded to cents: (total, fees, known).
pub fn with_fees(site: &str, amount: f64) -> (f64, f64, bool) {
    let name = plain(site);
    match KEY_SITE_FEES.iter().find(|(key, ..)| name.starts_with(key)) {
        Some((_, _, percent, fixed)) => {
            let fees = if *percent == 0.0 && *fixed == 0.0 { 0.0 } else { round(amount * percent / 100.0 + fixed) };
            (round(amount + fees), fees, true)
        }
        None => (round(amount), 0.0, false),
    }
}

/// The name Core shows for a key site (the table's spelling when it knows the site).
pub fn key_site_name(site: &str) -> String {
    let name = plain(site);
    KEY_SITE_FEES.iter().find(|(key, ..)| name.starts_with(key)).map(|(_, shown, ..)| (*shown).to_string())
        .unwrap_or_else(|| site.trim().chars().take(40).collect())
}

/// Core 2.0.0: where each shop lives, for Buy's allow-list (Core opens a shop's own page only), and its search page
/// for a game, used when Core has no direct link (gg.deals' page couldn't be read, or a link didn't land on the
/// shop). `{q}` is the game's name, encoded. (plain name, shown name, domain, search page)
const SHOP_HOMES: &[(&str, &str, &str, &str)] = &[
    // The six official Steam-key shops.
    ("humble", "Humble", "humblebundle.com", "https://www.humblebundle.com/store/search?search={q}"),
    ("greenmangaming", "Green Man Gaming", "greenmangaming.com", "https://www.greenmangaming.com/search?query={q}"),
    ("fanatical", "Fanatical", "fanatical.com", "https://www.fanatical.com/en/search?search={q}"),
    ("gamesplanet", "GamesPlanet", "gamesplanet.com", "https://us.gamesplanet.com/search?query={q}"),
    ("wingamestore", "WinGameStore", "wingamestore.com", "https://www.wingamestore.com/search/?SearchWord={q}"),
    ("indiegala", "IndieGala", "indiegala.com", "https://www.indiegala.com/search/{q}"),
    // Key sites (the fee table's sites).
    ("eneba", "Eneba", "eneba.com", "https://www.eneba.com/store/all?text={q}"),
    ("instantgaming", "Instant Gaming", "instant-gaming.com", "https://www.instant-gaming.com/en/search/?q={q}"),
    ("yuplay", "Yuplay", "yuplay.com", "https://www.yuplay.com/"),
    ("g2a", "G2A", "g2a.com", "https://www.g2a.com/search?query={q}"),
    ("kinguin", "Kinguin", "kinguin.net", "https://www.kinguin.net/listing?phrase={q}"),
    ("gamivo", "Gamivo", "gamivo.com", "https://www.gamivo.com/search/{q}"),
    ("k4g", "K4G", "k4g.com", "https://k4g.com/"),
    ("cdkeys", "CDKeys", "cdkeys.com", "https://www.cdkeys.com/catalogsearch/result/?q={q}"),
    ("hrkgame", "HRK Game", "hrkgame.com", "https://www.hrkgame.com/"),
    ("driffle", "Driffle", "driffle.com", "https://driffle.com/search?q={q}"),
    ("gameseal", "GameSeal", "gameseal.com", "https://gameseal.com/"),
    ("mmoga", "MMOGA", "mmoga.com", "https://www.mmoga.com/"),
    ("gamesdeal", "GamesDeal", "gamesdeal.com", "https://www.gamesdeal.com/"),
    ("difmark", "Difmark", "difmark.com", "https://difmark.com/"),
    ("allyouplay", "AllYouPlay", "allyouplay.com", "https://www.allyouplay.com/"),
    ("2game", "2Game", "2game.com", "https://2game.com/"),
];

/// The key site Buy sends Vonn to when gg.deals names no site (its page couldn't be read): no fees in Core's table.
pub const DEFAULT_KEY_SITE: &str = "Instant Gaming";

fn home_of(shop: &str) -> Option<&'static (&'static str, &'static str, &'static str, &'static str)> {
    let name = plain(shop);
    if name.is_empty() { return None; }
    SHOP_HOMES.iter().find(|(key, ..)| name.starts_with(key))
}

/// Whether an address is the named shop's own https page: its domain or a subdomain of it. A key site Core's table
/// doesn't list counts when the address's site name is the shop's name ("GamersGate" → gamersgate.com).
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

fn round(value: f64) -> f64 { (value * 100.0).round() / 100.0 }

/// A price as a number, from a shop's text ("$7.49", "7,49€", "1.299,00 ₽", "¥ 1,980", "~$19.86").
pub fn amount_of(text: &str) -> Option<f64> {
    let digits: String = text.chars().filter(|c| c.is_ascii_digit() || *c == '.' || *c == ',').collect();
    let digits = digits.trim_matches(|c| c == '.' || c == ',');
    if !digits.chars().any(|c| c.is_ascii_digit()) { return None; }
    let at = digits.rfind(['.', ',']);
    // A separator followed by exactly two digits is the decimal point; otherwise it groups thousands.
    let decimals = at.filter(|at| digits.len() - at - 1 == 2);
    let (whole, cents) = match decimals { Some(at) => (&digits[..at], &digits[at + 1..]), None => (digits, "0") };
    let whole: String = whole.chars().filter(char::is_ascii_digit).collect();
    format!("{}.{cents}", if whole.is_empty() { "0" } else { whole.as_str() }).parse::<f64>().ok().filter(|value| value.is_finite())
}

/// An amount written like a sample price from the same page ("$19.86" → "$21.73"; "19,86 €" → "21,73 €").
pub fn like(sample: &str, amount: f64) -> String {
    let sample = sample.trim();
    let comma = sample.rfind(',').is_some_and(|at| sample.len() - at - 1 == 2 || sample[at + 1..].chars().take_while(char::is_ascii_digit).count() == 2);
    let number = format!("{amount:.2}");
    let number = if comma { number.replace('.', ",") } else { number };
    let first = sample.find(|c: char| c.is_ascii_digit()).unwrap_or(0);
    let last = sample.rfind(|c: char| c.is_ascii_digit()).map(|at| at + 1).unwrap_or(sample.len());
    format!("{}{number}{}", &sample[..first], &sample[last..]).trim().replace('~', "")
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
    }

    #[test]
    fn key_site_fees_are_added() {
        let (total, fees, known) = with_fees("Eneba", 17.99);
        assert!(known);
        assert_eq!(fees, 1.89);
        assert_eq!(total, 19.88);
        assert_eq!(with_fees("Instant Gaming", 20.45), (20.45, 0.0, true));
        assert_eq!(with_fees("Some New Site", 9.5), (9.5, 0.0, false));
        assert_eq!(key_site_name("instant-gaming.com"), "Instant Gaming");
    }

    #[test]
    fn prices_read_and_write_in_the_page_currency() {
        assert_eq!(amount_of("$7.49"), Some(7.49));
        assert_eq!(amount_of("7,49€"), Some(7.49));
        assert_eq!(amount_of("1.299,00 ₽"), Some(1299.0));
        assert_eq!(amount_of("¥ 1,980"), Some(1980.0));
        assert_eq!(amount_of("Free"), None);
        assert_eq!(like("$19.86", 21.7), "$21.70");
        assert_eq!(like("19,86 €", 21.7), "21,70 €");
        assert_eq!(like("~$1.00", 2.5), "$2.50");
    }

    #[test]
    fn shop_pages_are_allow_listed() {
        assert!(shop_page("https://www.humblebundle.com/store/portal-2", "Humble"));
        assert!(shop_page("https://us.gamesplanet.com/game/x", "GamesPlanet"));
        assert!(!shop_page("https://www.humblebundle.com.evil.example/", "Humble"));
        assert!(!shop_page("http://www.humblebundle.com/", "Humble"));
        assert!(!shop_page("https://www.fanatical.com/", "Humble"));
        assert!(!shop_page("https://gg.deals/redirect/1/", "Eneba"));
        assert!(shop_page("https://www.gamersgate.com/product/x/", "GamersGate"));
        assert!(!shop_page("https://gamersgate.evil.example/", "GamersGate"));
        assert_eq!(shop_search("Green Man Gaming", Some("Portal 2")).as_deref(), Some("https://www.greenmangaming.com/search?query=Portal+2"));
        assert_eq!(shop_search("IndieGala", Some("A & B")).as_deref(), Some("https://www.indiegala.com/search/A%20%26%20B"));
        assert_eq!(shop_search("Yuplay", Some("x")).as_deref(), Some("https://www.yuplay.com/"));
        assert_eq!(shop_search("Unknown Shop", Some("x")), None);
    }
}
