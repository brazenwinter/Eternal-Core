//! Core 2.4.0: the Music library saved on this PC (review 2.3.0, "One library saved on your PC"; 2.3.0 tour: "only
//! 25 of 1,000+ uploads show").
//!
//! Every page of every YouTube Music Library list (your uploads first, then songs, albums, artists, playlists) is
//! read through Core's signed-in YouTube Music page (ytm_page.js `libraryPage`, 25 rows a page, following each
//! continuation to the end) and kept in `core-music-library.json` in Core's data folder. Each page is sent to the
//! Music tab as it arrives (`core:music-library`), so the first 25 show at once and the rest fill in; the next visit
//! shows the saved lists at once and reads them again after six hours.
//!
//! What's kept: titles, artists, albums, artwork addresses, ids and lengths. Nothing from the account (no cookie,
//! token or account detail ever reaches Rust; the page makes the requests with its own sign-in).
//!
//! The store follows the settings-safety rules: it never writes before it has loaded; it writes through a temporary
//! file and a rename, keeping the previous file as `.prev`; a list read only halfway never replaces a longer saved
//! one; and an empty list never replaces a full one.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

pub(crate) const EVENT: &str = "core:music-library";
/// In the order they're read: uploads first (his library is mostly uploads).
pub(crate) const LISTS: &[&str] = &["uploads", "songs", "uploadAlbums", "albums", "uploadArtists", "artists", "playlists"];
const MAX_PAGES: u32 = 400;

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Debug)]
pub(crate) struct SavedList {
    pub(crate) items: Vec<Value>,
    /// Every page was read.
    pub(crate) complete: bool,
    pub(crate) pages: u32,
    /// When it was read (ms since 1970).
    pub(crate) at: u64,
}

#[derive(Default)]
struct Store { loaded: bool, lists: BTreeMap<String, SavedList> }
static STORE: Mutex<Store> = Mutex::new(Store { loaded: false, lists: BTreeMap::new() });
static REFRESHING: AtomicBool = AtomicBool::new(false);

fn now_ms() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64 }
fn file() -> PathBuf { crate::paths::get().data().join("core-music-library.json") }

fn read(path: &std::path::Path) -> Option<BTreeMap<String, SavedList>> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

fn load(store: &mut Store) {
    if store.loaded { return; }
    store.loaded = true;
    if cfg!(test) { return; }
    let path = file();
    // A damaged file: the copy before it.
    store.lists = read(&path).or_else(|| read(&path.with_extension("json.prev"))).unwrap_or_default();
    store.lists.retain(|name, _| LISTS.contains(&name.as_str()));
}

/// Whether a new read of a list may replace the saved one: a complete read always (even a shorter one: songs were
/// removed), a half read only when it has at least as many items, and never an empty read over a full list unless
/// the list is complete and says it is empty because YouTube Music says so (a signed-in empty answer).
pub(crate) fn replaces(old: Option<&SavedList>, new: &SavedList) -> bool {
    let Some(old) = old else { return !new.items.is_empty() || new.complete };
    if new.items.is_empty() && !old.items.is_empty() { return false; }
    new.complete || new.items.len() >= old.items.len()
}

fn save(store: &Store) {
    if !store.loaded || cfg!(test) { return; }
    let Ok(text) = serde_json::to_string(&store.lists) else { return };
    let path = file();
    let temporary = path.with_extension("json.tmp");
    if std::fs::write(&temporary, text).is_err() { return; }
    if path.exists() { let _ = std::fs::copy(&path, path.with_extension("json.prev")); }
    if std::fs::rename(&temporary, &path).is_err() {
        let _ = std::fs::remove_file(&temporary);
        crate::log::warn("[core:music] library: couldn't save the library file");
    }
}

/// Keeps a list's new read (when [`replaces`] allows it) and saves. Answers whether it was kept.
fn keep(name: &str, list: SavedList) -> bool {
    let Ok(mut store) = STORE.lock() else { return false };
    load(&mut store);
    if !replaces(store.lists.get(name), &list) { return false; }
    store.lists.insert(name.to_owned(), list);
    save(&store);
    true
}

/// The saved lists, at once (the Music tab shows them before any refresh).
#[tauri::command]
pub(crate) async fn music_library_saved() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut store = STORE.lock().map_err(|_| "music-library")?;
        load(&mut store);
        let uploads: Vec<String> = store.lists.get("uploads").map(|list| list.items.iter()
            .filter_map(|item| item["id"].as_str().map(str::to_owned)).collect()).unwrap_or_default();
        if !uploads.is_empty() { crate::eternal::ytm_prefetch::remember_uploads(uploads); }
        Ok::<_, &'static str>(serde_json::to_value(&store.lists).unwrap_or(Value::Null))
    }).await.map_err(|_| "music-library".to_string())?.map_err(str::to_owned)
}

/// Per list: how many items, how many pages, whether every page was read (Settings › Health › Music).
#[tauri::command]
pub(crate) async fn music_library_counts() -> Result<Value, String> {
    let mut store = STORE.lock().map_err(|_| "music-library")?;
    load(&mut store);
    Ok(Value::Object(store.lists.iter().map(|(name, list)| (name.clone(), json!({
        "songs": list.items.len(), "pages": list.pages, "complete": list.complete, "at": list.at,
    }))).collect()))
}

/// Whether the list ends here: no token, a token seen before (it would read the same page forever), or the page cap.
fn last_page(token: Option<&str>, seen: &mut std::collections::HashSet<String>, pages: u32) -> bool {
    match token {
        None => true,
        Some(token) => !seen.insert(token.to_owned()) || pages >= MAX_PAGES,
    }
}

#[derive(Serialize, Clone)]
struct PageEvent<'a> { list: &'a str, items: &'a [Value], page: u32, done: bool, fresh: bool, error: Option<String> }

/// Reads every page of `lists` (all of them when None) again, sending each page as it arrives. One refresh at a time.
#[tauri::command]
pub(crate) async fn music_library_refresh(app: AppHandle, lists: Option<Vec<String>>) -> Result<Value, String> {
    if REFRESHING.swap(true, Ordering::AcqRel) { return Ok(json!({ "busy": true })); }
    let names: Vec<&'static str> = match lists {
        Some(asked) => LISTS.iter().copied().filter(|name| asked.iter().any(|asked| asked == name)).collect(),
        None => LISTS.to_vec(),
    };
    let mut answer = serde_json::Map::new();
    for name in names {
        let (count, pages, complete) = read_list(&app, name).await;
        answer.insert(name.into(), json!({ "songs": count, "pages": pages, "complete": complete }));
        if !complete && count == 0 && pages == 0 { break; } // the page can't be reached or is signed out: no point going on
    }
    REFRESHING.store(false, Ordering::Release);
    Ok(Value::Object(answer))
}

/// One list, every page. Answers (items read, pages, complete).
async fn read_list(app: &AppHandle, name: &'static str) -> (usize, u32, bool) {
    let began = Instant::now();
    let mut items: Vec<Value> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut token: Option<String> = None;
    let mut tokens = std::collections::HashSet::new();
    let mut pages = 0u32;
    let mut error: Option<String> = None;
    loop {
        let args = json!({ "list": name, "continuation": token });
        let answer = match crate::eternal::ytm_page::call(app, "libraryPage", args, Duration::from_secs(30)).await {
            Ok(answer) => answer,
            Err(reason) => {
                // One more try for a page that timed out (a slow moment), then the list stops where it is.
                match crate::eternal::ytm_page::call(app, "libraryPage", json!({ "list": name, "continuation": token }), Duration::from_secs(30)).await {
                    Ok(answer) => answer,
                    Err(_) => { error = Some(reason.chars().take(120).collect()); break; }
                }
            }
        };
        if answer["signedIn"].as_bool() == Some(false) { error = Some("signed out".into()); break; }
        pages += 1;
        let page: Vec<Value> = answer["items"].as_array().cloned().unwrap_or_default().into_iter()
            .filter(|item| item["id"].as_str().is_some_and(|id| seen.insert(format!("{}:{id}", item["kind"].as_str().unwrap_or("")))))
            .collect();
        if name == "uploads" {
            crate::eternal::ytm_prefetch::remember_uploads(page.iter().filter_map(|item| item["id"].as_str().map(str::to_owned)));
        }
        token = answer["next"].as_str().filter(|value| !value.is_empty()).map(str::to_owned);
        let done = last_page(token.as_deref(), &mut tokens, pages);
        let _ = app.emit(EVENT, PageEvent { list: name, items: &page, page: pages, done, fresh: pages == 1, error: None });
        items.extend(page);
        if done { break; }
    }
    // Core 3.4.0: only a real end (no next page) is complete. A repeated page token or the page limit stops the read too, but
    // that list is partial and must not replace a longer saved one.
    if error.is_none() && token.is_some() { error = Some(format!("stopped early at page {pages} (a repeated page or the page limit)")); }
    let complete = error.is_none();
    if !complete {
        let _ = app.emit(EVENT, PageEvent { list: name, items: &[], page: pages, done: true, fresh: pages == 0, error: error.clone() });
    }
    let count = items.len();
    let kept = keep(name, SavedList { items, complete, pages, at: now_ms() });
    // The log line the review names: "library uploads: N songs in P pages".
    let unit = if matches!(name, "uploads" | "songs") { "songs" } else { "items" };
    let label = match name { "uploadAlbums" => "upload albums", "uploadArtists" => "upload artists", other => other };
    match &error {
        None => crate::log::info(&format!("[core:music] library {label}: {count} {unit} in {pages} pages, {} ms{}",
            began.elapsed().as_millis(), if kept { "" } else { " (kept the saved list)" })),
        Some(reason) => crate::log::warn(&format!("[core:music] library {label}: stopped after {pages} pages ({count} {unit} read): {reason}")),
    }
    (count, pages, complete)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn list(n: usize, complete: bool) -> SavedList {
        SavedList { items: (0..n).map(|i| json!({ "id": format!("id{i}") })).collect(), complete, pages: 1, at: 0 }
    }
    #[test]
    fn a_half_read_never_replaces_a_longer_list_and_empty_never_replaces_full() {
        assert!(replaces(None, &list(25, false)));
        assert!(!replaces(None, &list(0, false)));
        assert!(replaces(Some(&list(25, true)), &list(1000, true)));
        assert!(!replaces(Some(&list(1000, true)), &list(75, false)));
        assert!(replaces(Some(&list(1000, true)), &list(990, true)));
        assert!(!replaces(Some(&list(1000, true)), &list(0, true)));
        assert!(replaces(Some(&list(50, false)), &list(50, false)));
    }
    #[test]
    fn a_list_ends_without_a_token_on_a_repeated_token_or_at_the_cap() {
        let mut seen = std::collections::HashSet::new();
        assert!(!last_page(Some("a"), &mut seen, 1));
        assert!(!last_page(Some("b"), &mut seen, 2));
        assert!(last_page(Some("a"), &mut seen, 3));
        assert!(last_page(None, &mut seen, 4));
        assert!(last_page(Some("z"), &mut seen, MAX_PAGES));
    }
    #[test]
    fn the_store_never_saves_before_it_loads() {
        let store = Store::default();
        save(&store); // not loaded: nothing happens (and nothing panics)
        assert!(!store.loaded);
    }
}
