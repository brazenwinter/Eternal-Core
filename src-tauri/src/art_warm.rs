//! Andrea, 27 Dec: «occhio a tutto il ritardo nel caricamento degli artwork come ora con Luigi's Mansion 3».
//!
//! A picture chosen from a catalog is a web address, fetched the first time a screen asks for it. Luigi's
//! Mansion 3 had a 6 MB background nothing had asked for yet: it was fetched while its page was already open.
//! On his PC 192 chosen backgrounds, 133 square covers, 100 logos and 57 covers were in the same state.
//!
//! Here the picture each game of the library shows first is fetched ahead of time, one at a time, once Aster
//! has settled and never while a game runs. A background also gets the copy the page will ask for, so opening
//! a game for the first time costs a file read.

use std::collections::HashSet;
use std::path::PathBuf;
use std::time::Duration;

use tauri::{AppHandle, Manager};

use crate::art_thumbs;
use crate::model::Art;
use crate::store::AppState;

const FIRST: Duration = Duration::from_secs(60);
/// Later passes only look at names: they fetch what was chosen or found since the last one.
const EVERY: Duration = Duration::from_secs(10 * 60);
const BETWEEN: Duration = Duration::from_millis(120);

/// The same rule as the page's (artLoader.ts, isRemoteArt): the stores' own servers send pictures at the size
/// asked, and those are shown directly.
const SIZED_HOSTS: [&str; 6] = ["steamstatic.com", "steampowered.com", "steamusercontent.com", "s-microsoft.com", "xboxlive.com", "microsoft.com"];

fn catalog_picture(address: &str) -> bool {
    reqwest::Url::parse(address).is_ok_and(|url| matches!(url.scheme(), "https" | "http")
        && url.host_str().is_some_and(|host| !SIZED_HOSTS.iter().any(|sized|
            host.strip_suffix(sized).is_some_and(|before| before.is_empty() || before.ends_with('.')))))
}

struct Wanted {
    address: String,
    hero: bool,
}

/// What each game shows first: the player's choice, or what its store or the catalogs gave.
fn first_pictures(layers: &[Option<&Art>], wanted: &mut Vec<Wanted>) {
    let kinds: [(fn(&Art) -> &Vec<String>, bool); 4] = [(|a| &a.hero, true), (|a| &a.cover, false), (|a| &a.square_cover, false), (|a| &a.logo, false)];
    for (pick, hero) in kinds {
        let first = layers.iter().flatten().find_map(|art| pick(art).first());
        if let Some(address) = first.filter(|address| catalog_picture(address)) {
            wanted.push(Wanted { address: address.clone(), hero });
        }
    }
}

fn wanted(state: &AppState) -> Vec<Wanted> {
    if state.library_uncertain() { return Vec::new(); }
    let cache = state.cache.lock().unwrap_or_else(|e| e.into_inner());
    let user = state.user.lock().unwrap_or_else(|e| e.into_inner());
    let mut found = Vec::new();
    for game in &cache.library {
        let meta = user.meta.get(&game.id);
        if meta.is_some_and(|meta| meta.hidden) { continue; }
        first_pictures(&[meta.map(|meta| &meta.art), Some(&game.art), cache.art.get(&game.id).map(|record| &record.art)], &mut found);
    }
    let mut seen = HashSet::new();
    found.retain(|item| seen.insert(item.address.clone()));
    found
}

fn game_running(app: &AppHandle) -> bool {
    !app.state::<AppState>().running.lock().unwrap_or_else(|e| e.into_inner()).is_empty()
}

/// The names already on disk, without their extension, and how much they take.
fn on_disk() -> (HashSet<String>, u64) {
    let (mut names, mut bytes) = (HashSet::new(), 0);
    for entry in std::fs::read_dir(art_thumbs::remote_dir()).into_iter().flatten().flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.len() == 0 || path.extension().is_some_and(|kind| kind == "tmp") { continue; }
        bytes += meta.len();
        if let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) { names.insert(stem.to_owned()); }
    }
    (names, bytes)
}

/// The sizes the page asks a background for: the screen's width (artLoader.ts, artEdge.hero), and the full one
/// where it looks for the composition inside a wider canvas (heroArtwork.ts).
fn hero_edges(app: &AppHandle, address: &str) -> Vec<u32> {
    let width = app.get_webview_window("main").and_then(|window| window.current_monitor().ok().flatten())
        .map_or(1920, |monitor| monitor.size().width);
    let mut edges = vec![art_thumbs::clamp_edge(width.clamp(960, art_thumbs::MAX_EDGE))];
    if address.contains("steamgriddb.com/hero/") && address.to_ascii_lowercase().contains(".png") { edges.push(art_thumbs::MAX_EDGE); }
    edges.dedup();
    edges
}

async fn prepare_hero(app: &AppHandle, address: &str, path: PathBuf) {
    // The composition cut out of a wider transparent canvas is what the page shows: no other copy is needed.
    if crate::hero_art::crop_for(app, address.to_owned()).await.is_ok_and(|crop| crop.is_some()) { return; }
    let items = hero_edges(app, address).into_iter().map(|edge| (path.clone(), edge)).collect();
    art_thumbs::make_copies(items, crate::paths::get().cache().join("art-thumbs")).await;
}

async fn pass(app: &AppHandle, refused: &mut HashSet<String>, prepared: &mut HashSet<String>) {
    let handle = app.clone();
    let Ok((wanted, (names, mut bytes))) = tauri::async_runtime::spawn_blocking(move || (wanted(&handle.state::<AppState>()), on_disk())).await else { return };
    let (mut fetched, mut failed) = (0, 0);
    for item in wanted {
        let missing = !names.contains(&art_thumbs::remote_stem(&item.address));
        if refused.contains(&item.address) || (!missing && (!item.hero || prepared.contains(&item.address))) { continue; }
        // The disk and the line are the game's.
        if game_running(app) { break; }
        // The folder has a ceiling, and going past it removes the oldest pictures: never fetched in circles.
        if missing && bytes > art_thumbs::REMOTE_BUDGET / 4 * 3 { continue; }
        match art_thumbs::remote_file(&item.address).await {
            Ok(path) => {
                if missing {
                    fetched += 1;
                    bytes += std::fs::metadata(&path).map_or(0, |meta| meta.len());
                }
                if item.hero {
                    prepare_hero(app, &item.address, path).await;
                    prepared.insert(item.address);
                }
            }
            // Asked again at the next start: a picture that is gone is not asked every ten minutes.
            Err(_) => { failed += 1; refused.insert(item.address); }
        }
        tokio::time::sleep(BETWEEN).await;
    }
    if fetched + failed > 0 {
        crate::log::info(&format!("artwork: {fetched} chosen web pictures fetched ahead of time, {failed} not available"));
    }
}

pub(crate) fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST).await;
        let (mut refused, mut prepared) = (HashSet::new(), HashSet::new());
        loop {
            // Without a connection every picture would look unavailable: nothing is remembered as such then.
            let known = refused.len();
            pass(&app, &mut refused, &mut prepared).await;
            if refused.len() >= known + 8 { refused.clear(); }
            tokio::time::sleep(EVERY).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_catalog_pictures_are_fetched_ahead() {
        assert!(catalog_picture("https://cdn2.steamgriddb.com/hero/a.png") && catalog_picture("https://images.launchbox-app.com/a.jpg"));
        assert!(!catalog_picture("https://shared.steamstatic.com/a.jpg") && !catalog_picture("https://store-images.s-microsoft.com/image/a"));
        assert!(!catalog_picture(r"C:\art\a.jpg") && !catalog_picture("") && !catalog_picture("file:///C:/a.jpg"));
        assert!(catalog_picture("https://notsteamstatic.com/a.jpg"));
    }

    #[test]
    fn the_players_choice_comes_first_and_a_local_picture_needs_nothing() {
        let art = |hero: &str| Art { hero: vec![hero.into()], ..Default::default() };
        let (chosen, store) = (art("https://cdn2.steamgriddb.com/hero/a.png"), art("https://images.igdb.com/b.jpg"));
        let mut found = Vec::new();
        first_pictures(&[Some(&chosen), Some(&store)], &mut found);
        assert!(found.len() == 1 && found[0].hero && found[0].address.ends_with("a.png"));
        found.clear();
        first_pictures(&[Some(&art(r"C:\art\hero.jpg")), Some(&store)], &mut found);
        assert!(found.is_empty());
    }
}
