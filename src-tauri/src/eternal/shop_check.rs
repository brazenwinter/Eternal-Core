//! Core 3.2.0 (3.1.0 tour, T1: "cannot open page for greenman, fanatical works"). Green Man Gaming answered 406 to the search
//! address Core opened, four times in a row, and Core couldn't tell: the page opens in his Edge, which never says what a page
//! answered. So Core checks each shop's address itself, once per build:
//!
//! - A hidden Core window (WebView2, its own empty profile under Core's local WebView folder: no sign-in, nothing typed, no
//!   cookies of his) loads each shop's search address for one known game, then its home page, and keeps the HTTP status
//!   WebView2 reports for the navigation. Nothing on the page is clicked; a page that asks to prove you're human just
//!   counts as refused (Core never works or goes round a check).
//! - Core 3.5.0 (3.4.0 tour, item 16: GameBillet opened its front page, not the game): a search address counts only when its
//!   page also lists the probe game, a link naming it, looked for for a few seconds after the page loads (the only thing
//!   Core reads there). A shop whose search answers but never lists the game is treated like one that refused.
//! - Where a shop has more than one search address Core knows (Green Man Gaming's moved once), the first that answers is used.
//! - Buy then opens the search page where it answered, and the shop's home page where it didn't, with one line in Core:
//!   "Green Man Gaming wouldn't open its search, so here's its home page". A shop not checked yet this build is checked at
//!   the press (a few seconds at most).
//! - Kept in `%LOCALAPPDATA%\Core\shop-check.json` (settings_guard's rules). One line in the log per run of the check:
//!   `[core:store] shop check: greenmangaming search 406, home 200; fanatical search 200 …`. Never a query.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Url, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "core-shop-check";
/// A game every shop sells, for the search address.
const PROBE: &str = "Portal 2";
const WAIT: Duration = Duration::from_secs(12);

/// What one shop answered this build.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Answer {
    /// The status of each search address tried, in order (0: no answer).
    pub search: Vec<u16>,
    pub home: u16,
    /// Which search address works (its index in keyshops::search_addresses), None: none.
    pub works: Option<usize>,
    /// Core 3.5.0 (item 16): whether each search address's page listed the probe game, in the order tried.
    pub found: Vec<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
struct Kept { version: String, shops: BTreeMap<String, Answer> }

/// Pure: a status a page loads with.
pub fn answered(status: u16) -> bool { (200..400).contains(&status) }

/// Pure: which search address to use, from the statuses of those tried (the first that answered).
pub fn working(search: &[u16]) -> Option<usize> { search.iter().position(|status| answered(*status)) }

/// Pure (Core 3.5.0, item 16): the first search address that answered and whose page listed the probe game.
pub fn working_found(search: &[u16], found: &[bool]) -> Option<usize> {
    search.iter().enumerate().position(|(n, status)| answered(*status) && found.get(n).copied().unwrap_or(false))
}

/// Pure (Core 3.5.0, item 16): the script that asks whether a page lists the probe game: a link whose text or address names
/// it. A heading such as "Results for Portal 2" or the search box itself doesn't count.
pub fn found_script(probe: &str) -> String {
    let words: Vec<String> = probe.split_whitespace().map(|word| word.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_ascii_lowercase())
        .filter(|word| !word.is_empty()).collect();
    let text = words.join("\\s*");
    let slug = words.join("[-_]?");
    format!("(() => {{ const t = /{text}/i, h = /{slug}/i; return [...document.querySelectorAll('a[href]')].some(a => t.test(a.textContent || '') || h.test(a.getAttribute('href') || '')); }})()")
}

/// Pure: the log's words for one shop ("greenmangaming search 406, home 200").
pub fn line_for(shop: &str, answer: &Answer) -> String {
    let search = if answer.search.is_empty() { "no search".to_owned() }
        else { format!("search {}", answer.search.iter().enumerate().map(|(n, s)| match (*s, answer.found.get(n)) {
            (0, _) => "no answer".to_owned(),
            (s, Some(false)) if answered(s) => format!("{s} without the game"),
            (s, _) => s.to_string(),
        }).collect::<Vec<_>>().join("/")) };
    format!("{shop} {search}, home {}", if answer.home == 0 { "no answer".to_owned() } else { answer.home.to_string() })
}

fn kept_path() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("shop-check.json"))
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

fn version(app: &AppHandle) -> String { app.package_info().version.to_string() }

/// This build's answer for a shop, if Core checked it already.
fn known(app: &AppHandle, plain: &str) -> Option<Answer> {
    let kept = load();
    (kept.version == version(app)).then(|| kept.shops.get(plain).cloned()).flatten()
}

fn remember(app: &AppHandle, plain: &str, answer: &Answer) {
    let mut kept = load();
    if kept.version != version(app) { kept = Kept { version: version(app), shops: BTreeMap::new() }; }
    kept.shops.insert(plain.to_owned(), answer.clone());
    save(&kept);
}

/// Only one hidden page at a time.
static BUSY: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Loads one address in the hidden window and answers its HTTP status (0: no answer in time, or a network error) and, when
/// `probe` is given and the page answered, whether it lists that game (Core 3.5.0, item 16).
#[cfg(windows)]
async fn status_of(app: &AppHandle, url: &str, probe: Option<&str>) -> (u16, bool) {
    let Ok(url) = Url::parse(url) else { return (0, false) };
    if url.scheme() != "https" { return (0, false); }
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let label = format!("{LABEL}-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let Ok(blank) = Url::parse("about:blank") else { return (0, false) };
    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(blank))
        .title("Core").visible(false).focused(false).skip_taskbar(true).decorations(false).shadow(false)
        .resizable(false).minimizable(false).maximizable(false).closable(false).always_on_bottom(true)
        .position(-32000.0, -32000.0).inner_size(1280.0, 900.0).devtools(false)
        .data_directory(crate::paths::get().webview("core-shop-check-webview"))
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
    if let Some(args) = crate::login_window::browser_args(app) { builder = builder.additional_browser_args(args); }
    let Ok(window) = builder.build() else { return (0, false) };
    struct Closing(tauri::WebviewWindow);
    impl Drop for Closing { fn drop(&mut self) { let _ = self.0.destroy(); } }
    let window = Closing(window);
    let (send, mut recv) = tokio::sync::mpsc::channel::<u16>(4);
    let hooked = window.0.with_webview(move |view| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2NavigationCompletedEventArgs2, ICoreWebView2_8};
        use webview2_com::{take_pwstr, NavigationCompletedEventHandler};
        use windows::core::{Interface, PWSTR};
        let Ok(core) = view.controller().CoreWebView2() else { return };
        if let Ok(audio) = core.cast::<ICoreWebView2_8>() { let _ = audio.SetIsMuted(true); }
        let source_of = core.clone();
        let mut token = 0;
        let _ = core.add_NavigationCompleted(&NavigationCompletedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut source = PWSTR::null();
            let _ = source_of.Source(&mut source);
            if take_pwstr(source).starts_with("about:") { return Ok(()); }
            let mut status = 0i32;
            if let Ok(args) = args.cast::<ICoreWebView2NavigationCompletedEventArgs2>() { let _ = args.HttpStatusCode(&mut status); }
            let _ = send.try_send(u16::try_from(status).unwrap_or(0));
            Ok(())
        })), &mut token);
    });
    if hooked.is_err() { return (0, false); }
    // The handler is in place before the page is asked for.
    tokio::time::sleep(Duration::from_millis(150)).await;
    if window.0.navigate(url).is_err() { return (0, false); }
    let status = tokio::time::timeout(WAIT, recv.recv()).await.ok().flatten().unwrap_or(0);
    let Some(probe) = probe.filter(|_| answered(status)) else { return (status, false) };
    // A shop's results often arrive after the page itself: looked for once a second, for a few seconds.
    let script = found_script(probe);
    for _ in 0..FOUND_TRIES {
        tokio::time::sleep(Duration::from_millis(1000)).await;
        if lists_game(&window.0, &script).await { return (status, true); }
    }
    (status, false)
}
#[cfg(not(windows))]
async fn status_of(_app: &AppHandle, _url: &str, _probe: Option<&str>) -> (u16, bool) { (0, false) }

/// Core 3.5.0 (item 16): how many times (a second apart) the check looks for the probe game on a search page.
const FOUND_TRIES: usize = 6;

/// Whether the hidden page lists the probe game now (the found_script's answer).
#[cfg(windows)]
async fn lists_game(window: &tauri::WebviewWindow, script: &str) -> bool {
    use webview2_com::{CoTaskMemPWSTR, ExecuteScriptCompletedHandler};
    let (ready, result) = tokio::sync::oneshot::channel::<bool>();
    let script = script.to_owned();
    if window.with_webview(move |view| unsafe {
        let Ok(core) = view.controller().CoreWebView2() else { return };
        let handler = ExecuteScriptCompletedHandler::create(Box::new(move |status, answer| {
            let _ = ready.send(status.is_ok() && answer == "true");
            Ok(())
        }));
        let script = CoTaskMemPWSTR::from(script.as_str());
        let _ = core.ExecuteScript(*script.as_ref().as_pcwstr(), &handler);
    }).is_err() { return false; }
    tokio::time::timeout(Duration::from_secs(2), result).await.ok().and_then(Result::ok).unwrap_or(false)
}

/// Checks one shop now: each search address for the probe game, then its home page.
async fn check_shop(app: &AppHandle, plain: &str) -> Option<Answer> {
    let (searches, home) = super::keyshops::check_addresses(plain, PROBE)?;
    let _guard = BUSY.lock().await;
    let mut answer = Answer::default();
    for url in &searches {
        let (status, found) = status_of(app, url, Some(PROBE)).await;
        answer.search.push(status);
        answer.found.push(found);
        // Core 3.5.0 (item 16): the next address is tried when this one answered without listing the game too.
        if answered(status) && found { break; }
    }
    answer.works = working_found(&answer.search, &answer.found);
    answer.home = status_of(app, &home, None).await.0;
    // No answer at all (no network, or the hidden page couldn't open): not kept, so the next press or Core's next start
    // checks again instead of treating the shop as unchecked-but-known for the rest of this build.
    // Core 3.4.0: kept for the build only when a search worked or every address answered; a search that timed out
    // (status 0) is asked again next time instead of being taken as a refusal.
    if answer.works.is_some() || (answer.home != 0 && answer.search.iter().all(|status| *status != 0)) { remember(app, plain, &answer); }
    Some(answer)
}

/// Buy › a shop (buy.rs): the address to open for the game and, when search was refused, the line Core says. Checks the shop
/// first when this build hasn't yet.
pub async fn pick(app: &AppHandle, shop: &str, title: Option<&str>) -> Option<(String, Option<String>)> {
    let plain = super::keyshops::plain_key(shop)?;
    let answer = match known(app, &plain) { Some(answer) => Some(answer), None => check_shop(app, &plain).await };
    let shown = super::keyshops::shown_name(shop).unwrap_or(shop).to_owned();
    match answer {
        // Not answered at all (no network, the check couldn't run): the first search address, as before.
        None => super::keyshops::shop_search(shop, title).map(|url| (url, None)),
        Some(answer) => match answer.works {
            Some(n) => super::keyshops::search_at(shop, n, title).map(|url| (url, None)),
            None if answer.search.iter().any(|s| *s == 0) => super::keyshops::shop_search(shop, title).map(|url| (url, None)),
            None if answer.search.is_empty() => super::keyshops::home_page(shop).map(|url| (url, None)),
            // Core 3.5.0 (item 16): said before the shop opens, whether its search refused or only never listed the game.
            None if answer.search.iter().any(|s| answered(*s)) => super::keyshops::home_page(shop)
                .map(|url| (url, Some(format!("{shown}'s search didn't find games here, so here's its home page")))),
            None => super::keyshops::home_page(shop).map(|url| (url, Some(format!("{shown} wouldn't open its search, so here's its home page")))),
        },
    }
}

static SWEPT: AtomicBool = AtomicBool::new(false);
/// Once per build, a few minutes after Core starts: every shop Core knows, one at a time, then one log line.
pub fn start(app: &AppHandle) {
    if SWEPT.swap(true, Ordering::AcqRel) { return; }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(240)).await;
        if load().version == version(&app) && !load().shops.is_empty() { return; }
        let mut lines = Vec::new();
        for plain in super::keyshops::all_keys() {
            if let Some(answer) = check_shop(&app, plain).await { lines.push(line_for(plain, &answer)); }
        }
        if !lines.is_empty() { crate::log::info(&format!("[core:store] shop check: {}", lines.join("; "))); }
    });
}

/// For the tour report's self-checks: what each shop answered this build.
pub fn report_lines(app: &AppHandle) -> Vec<String> {
    let kept = load();
    if kept.version != version(app) { return vec!["not run yet this build (it runs a few minutes after Core starts)".into()]; }
    kept.shops.iter().map(|(shop, answer)| line_for(shop, answer)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_search_address_that_answers_is_used() {
        assert_eq!(working(&[406, 200]), Some(1));
        assert_eq!(working(&[200]), Some(0));
        assert_eq!(working(&[406, 403]), None);
        assert_eq!(working(&[0]), None);
        assert!(answered(301) && !answered(406) && !answered(0));
    }

    #[test]
    fn the_log_line_names_statuses_never_addresses() {
        let answer = Answer { search: vec![406, 200], home: 200, works: Some(1), found: vec![false, true] };
        assert_eq!(line_for("greenmangaming", &answer), "greenmangaming search 406/200, home 200");
        assert_eq!(line_for("newegg", &Answer { search: vec![], home: 0, works: None, found: vec![] }), "newegg no search, home no answer");
        let empty = Answer { search: vec![200, 404], home: 200, works: None, found: vec![false, false] };
        assert_eq!(line_for("gamebillet", &empty), "gamebillet search 200 without the game/404, home 200");
    }

    #[test]
    fn a_search_counts_only_when_its_page_lists_the_game() {
        // Core 3.5.0 (item 16): GameBillet's front page answered 200 but never showed the game.
        assert_eq!(working_found(&[200, 200], &[false, true]), Some(1));
        assert_eq!(working_found(&[200], &[false]), None);
        assert_eq!(working_found(&[406, 200], &[false, true]), Some(1));
        assert_eq!(working_found(&[200], &[]), None);
        let script = found_script("Portal 2");
        assert!(script.contains("/portal\\s*2/i"), "{script}");
        assert!(script.contains("/portal[-_]?2/i"), "{script}");
        assert!(script.contains("a[href]"));
        assert!(!found_script("A & B").contains('&'));
    }
}
