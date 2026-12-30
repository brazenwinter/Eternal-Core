//! Core 4.0.0 (3.5.0 tour, item 9: "Store: gamebillet didn't pull up specific game"): finding the game at a shop, in the shop
//! window itself.
//!
//! Until 3.5.0 Core tested every shop once per build in a hidden window, searching for one known game, and kept a shop's search
//! only when that page listed the game. The test looked before the shop had drawn its results, or in the wrong place: 13 of 16
//! shops answered normally and were still marked as refused, so Buy opened their front page (his log, 29 Dec). The hidden test
//! is gone (and with it code check N0210, Buy waiting on it). Now:
//!
//! - Buy opens the shop's own search for his game in Core's shop window (shop_window.rs), the address that found games last
//!   time first.
//! - Core's script in that window (shop_window.js, with each shop's parts in shop_site.js) looks for the game's page among the
//!   results, again and again until the list has settled (up to about ten seconds): a link to the shop's own page whose name
//!   is the game's.
//! - Exactly one: Core opens it. Several: he picks, the ring on the first ("GameBillet lists 3 that could be it. Pick yours.").
//!   None: the next search address the shop has used, and only after the last of them the shop's front page, which Core says
//!   on its top line ("GameBillet's search didn't show it, so here's its front page").
//! - Each step is one log line per shop: `[core:shop] find: gamebillet search 1 of 2 gave one match; opening www.gamebillet.com/x`.
//!   Never a query.
//! - What each shop's search gave last time is kept in `%LOCALAPPDATA%\Core\shop-find.json` (settings_guard's rules), so the
//!   address that worked is tried first next time, and the tour report can say how each shop did.
//!
//! Core still never presses, fills in or buys anything on a shop's page: opening the game's page is a navigation of Core's own
//! window to an address on the shop's own site.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use tauri::AppHandle;

/// What Core's script in the shop window found on a search page.
#[derive(Debug, Clone, PartialEq)]
pub enum Found {
    /// Exactly one result is the game: its address.
    One(String),
    /// Several results could be it (the same name more than once, or only near names).
    Many(usize),
    /// Nothing on the page is the game.
    None,
    /// The shop opened the game's own page by itself (some send a search with one result straight there).
    Here,
}

/// Pure: the page script's answer, from its message ("one:<address>", "many:<n>", "none").
pub fn parse_found(text: &str) -> Option<Found> {
    if text == "none" { return Some(Found::None); }
    if text == "here" { return Some(Found::Here); }
    if let Some(n) = text.strip_prefix("many:") { return n.parse::<usize>().ok().filter(|n| *n > 0 && *n < 10_000).map(Found::Many); }
    let href = text.strip_prefix("one:")?;
    (href.len() < 2048 && href.starts_with("https://")).then(|| Found::One(href.to_owned()))
}

/// One search for one game at one shop, while its window looks.
#[derive(Debug, Clone, PartialEq)]
pub struct Job {
    /// The shop's key in Core's table ("gamebillet") and the name Core shows ("GameBillet").
    pub key: String,
    pub shown: String,
    /// The game's name, as Buy showed it.
    pub title: String,
    /// The search addresses, in the order tried, each with its place in Core's own list (keyshops), and which one shows now.
    pub urls: Vec<(usize, String)>,
    pub at: usize,
    /// The shop's front page: the last resort.
    pub home: String,
    /// Done once the game's page, a list to pick from or the front page is showing.
    pub done: bool,
}

impl Job {
    /// The address the window shows now.
    pub fn current(&self) -> Option<&str> { self.urls.get(self.at).map(|(_, url)| url.as_str()) }
    /// Its place in Core's own list of the shop's search addresses.
    pub fn index(&self) -> Option<usize> { self.urls.get(self.at).map(|(n, _)| *n) }
}

/// What the shop window does with an answer.
#[derive(Debug, Clone, PartialEq)]
pub enum Next {
    /// Open the game's page.
    Open(String),
    /// Try the shop's next search address (its place in the job).
    Try(usize),
    /// The front page, and the line Core says on its top line.
    Home(String),
    /// Stay on this list, and the line Core says.
    Stay(String),
    /// The game's page is showing already.
    Here,
}

/// Pure: the next step for an answer. `own` says whether the one match's address is on the shop's own site (only those open).
pub fn next(job: &Job, found: &Found, own: bool) -> Next {
    match found {
        Found::Here => Next::Here,
        Found::One(href) if own => Next::Open(href.clone()),
        Found::Many(n) => Next::Stay(format!("{} lists {n} that could be it. Pick yours.", job.shown)),
        // A match off the shop's own site is never opened: it counts as nothing found here.
        Found::One(_) | Found::None if job.at + 1 < job.urls.len() => Next::Try(job.at + 1),
        Found::One(_) | Found::None => Next::Home(format!("{}'s search didn't show it, so here's its front page", job.shown)),
    }
}

/// Pure: the words for the log ("one match", "3 that could be it", "nothing").
pub fn found_words(found: &Found) -> String {
    match found { Found::Here => "the game's own page".into(), Found::One(_) => "one match".into(), Found::Many(n) => format!("{n} that could be it"), Found::None => "nothing".into() }
}

/// What a shop's search gave last time.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Last {
    /// The search address that listed the game (its place in Core's own list), None: none did yet.
    pub works: Option<usize>,
    /// "one", "many", "home".
    pub ended: String,
    /// Seconds since 1970.
    pub at: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
struct Kept { shops: BTreeMap<String, Last> }

fn kept_path() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("shop-find.json"))
}
fn load() -> Kept {
    kept_path().and_then(|path| std::fs::read_to_string(path).ok()).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}
/// settings_guard's rules: loaded first by the caller, a temp file and a rename, the last copy kept, never an emptied one over a
/// full one.
fn save(kept: &Kept) {
    let Some(path) = kept_path() else { return };
    if kept.shops.is_empty() && path.exists() { return; }
    let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path));
    let Ok(text) = serde_json::to_string_pretty(kept) else { return };
    if path.exists() { let _ = std::fs::copy(&path, path.with_extension("json.bak")); }
    let temporary = path.with_extension("json.tmp");
    if std::fs::write(&temporary, text).is_ok() { let _ = std::fs::rename(&temporary, &path); }
}

fn now() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or_default() }

/// Pure: the order to try a shop's `count` search addresses in: the one that listed the game last time first, then the rest.
pub fn order(last: Option<usize>, count: usize) -> Vec<usize> {
    let mut out: Vec<usize> = last.filter(|n| *n < count).into_iter().collect();
    out.extend((0..count).filter(|n| Some(*n) != last));
    out
}

/// A shop's search addresses for a game (in Core's own order, keyshops::search_addresses), the one that worked last time
/// first, each with its place in Core's list (Buy, buy.rs).
pub fn addresses(key: &str, urls: Vec<String>) -> Vec<(usize, String)> {
    let last = load().shops.get(key).and_then(|last| last.works);
    order(last, urls.len()).into_iter().filter_map(|n| urls.get(n).map(|url| (n, url.clone()))).collect()
}

/// Keeps how a shop's search ended. `works` is the place in Core's own list of the address that listed the game.
pub fn remember(key: &str, works: Option<usize>, ended: &str) {
    let mut kept = load();
    let previous = kept.shops.get(key).and_then(|last| last.works);
    kept.shops.insert(key.to_owned(), Last { works: works.or(previous), ended: ended.to_owned(), at: now() });
    save(&kept);
}

/// Pure: the tour report's words for one shop ("gamebillet: search 2 found it, opened the game's page").
pub fn line_for(shop: &str, last: &Last) -> String {
    let search = match last.works { Some(n) => format!("search {} found it", n + 1), None => "no search found it".to_owned() };
    let ended = match last.ended.as_str() { "one" => "opened the game's page", "many" => "showed a list to pick from", "home" => "opened the front page", _ => "not finished" };
    format!("{shop}: {search}, {ended}")
}

/// Core 4.0.0: nothing runs in the background any more (the hidden test went with item 9). Kept so Core's start-up call stays.
pub fn start(_app: &AppHandle) {}

/// For the tour report's self-checks: how each shop's search went last time.
pub fn report_lines(_app: &AppHandle) -> Vec<String> {
    let kept = load();
    if kept.shops.is_empty() { return vec!["no shop opened from Buy yet".into()]; }
    kept.shops.iter().map(|(shop, last)| line_for(shop, last)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn job(urls: usize, at: usize) -> Job {
        Job { key: "gamebillet".into(), shown: "GameBillet".into(), title: "Portal 2".into(),
            urls: (0..urls).map(|n| (n, format!("https://www.gamebillet.com/search{n}?q=Portal+2"))).collect(), at,
            home: "https://www.gamebillet.com/".into(), done: false }
    }

    #[test]
    fn exactly_one_match_opens_it_and_none_or_many_falls_back_with_a_line() {
        let href = "https://www.gamebillet.com/portal-2".to_owned();
        assert_eq!(next(&job(2, 0), &Found::One(href.clone()), true), Next::Open(href.clone()));
        // A match off the shop's own site never opens.
        assert_eq!(next(&job(2, 0), &Found::One(href.clone()), false), Next::Try(1));
        assert_eq!(next(&job(2, 0), &Found::None, true), Next::Try(1));
        assert_eq!(next(&job(2, 1), &Found::None, true), Next::Home("GameBillet's search didn't show it, so here's its front page".into()));
        assert_eq!(next(&job(1, 0), &Found::One(href), false), Next::Home("GameBillet's search didn't show it, so here's its front page".into()));
        assert_eq!(next(&job(2, 0), &Found::Many(3), true), Next::Stay("GameBillet lists 3 that could be it. Pick yours.".into()));
        assert_eq!(job(2, 1).current(), Some("https://www.gamebillet.com/search1?q=Portal+2"));
        assert_eq!(job(2, 1).index(), Some(1));
    }

    #[test]
    fn the_page_answer_is_read_strictly() {
        assert_eq!(parse_found("none"), Some(Found::None));
        assert_eq!(parse_found("many:3"), Some(Found::Many(3)));
        assert_eq!(parse_found("many:0"), None);
        assert_eq!(parse_found("one:https://www.gamebillet.com/portal-2"), Some(Found::One("https://www.gamebillet.com/portal-2".into())));
        assert_eq!(parse_found("one:javascript:alert(1)"), None);
        assert_eq!(parse_found("one:http://www.gamebillet.com/x"), None);
        assert_eq!(parse_found("maybe"), None);
        assert_eq!(parse_found("here"), Some(Found::Here));
        assert_eq!(next(&job(2, 0), &Found::Here, false), Next::Here);
        assert_eq!(found_words(&Found::Many(2)), "2 that could be it");
    }

    #[test]
    fn the_address_that_worked_last_time_goes_first() {
        assert_eq!(order(None, 3), vec![0, 1, 2]);
        assert_eq!(order(Some(1), 3), vec![1, 0, 2]);
        assert_eq!(order(Some(7), 2), vec![0, 1]);
        assert_eq!(order(Some(0), 0), Vec::<usize>::new());
        let last = Last { works: Some(1), ended: "one".into(), at: 0 };
        assert_eq!(line_for("gamebillet", &last), "gamebillet: search 2 found it, opened the game's page");
        assert_eq!(line_for("newegg", &Last { works: None, ended: "home".into(), at: 0 }), "newegg: no search found it, opened the front page");
    }
}
