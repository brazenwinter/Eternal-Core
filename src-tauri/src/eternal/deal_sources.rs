//! Core 3.0.0 (L9, 2.5.0 tour: "should be more than just wishlists suggestions"): the Store's Deal of the day draws from
//! more than the wishlist. Besides Steam's specials (already in the store's front page), it takes Steam's big front-page
//! picks (`/api/featured`, public, no key) and CheapShark's best-rated deals on Steam (cheapshark.rs). Both come back as
//! Steam's own store entries, so prices are in his currency and A opens the game's page as any other capsule. No sign-in,
//! no key; gg.deals is never asked. Each read is logged with its counts under [core:store].

use std::collections::HashSet;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

use crate::art::{client, get_json};
use crate::model::Game;

const KEEP: Duration = Duration::from_secs(30 * 60);
/// How many of each list are turned into store entries (the carousel shows five slides in all).
const EACH: usize = 8;

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DealSources {
    /// Steam's front-page picks (its big capsules first), as store entries.
    pub featured: Vec<Game>,
    /// CheapShark's best-rated Steam deals, as Steam's own store entries.
    pub top_deals: Vec<Game>,
}

static KEPT: LazyLock<Mutex<Option<(Instant, String, DealSources)>>> = LazyLock::new(|| Mutex::new(None));

/// The app ids in Steam's `/api/featured` answer: the big capsules, then the Windows picks, each once.
fn featured_ids(answer: &Value) -> Vec<u32> {
    let mut seen = HashSet::new();
    ["large_capsules", "featured_win"].iter()
        .flat_map(|key| answer.get(*key).and_then(Value::as_array).into_iter().flatten())
        .filter(|item| item.get("type").and_then(Value::as_u64).unwrap_or(0) == 0)
        .filter_map(|item| item.get("id")?.as_u64().and_then(|id| u32::try_from(id).ok()).filter(|id| *id > 0))
        .filter(|id| seen.insert(*id))
        .collect()
}

pub async fn read(language: &str) -> DealSources {
    if let Some((at, lang, kept)) = KEPT.lock().ok().and_then(|kept| kept.clone()) {
        if lang == language && at.elapsed() < KEEP { return kept; }
    }
    let featured_req = client().get("https://store.steampowered.com/api/featured/").query(&[("l", language)]);
    let (featured, top) = futures::join!(get_json(featured_req), super::cheapshark::top_steam_deals());
    let featured: Vec<u32> = featured.as_ref().map(featured_ids).unwrap_or_default().into_iter().take(EACH).collect();
    let top: Vec<u32> = match top {
        Ok(ids) => ids.into_iter().take(EACH).collect(),
        Err(why) => { crate::log::warn(&format!("[core:store] deal sources: CheapShark's top deals not read ({why})")); Vec::new() }
    };
    let mut all: Vec<u32> = featured.iter().chain(top.iter()).copied().collect();
    let mut seen = HashSet::new();
    all.retain(|id| seen.insert(*id));
    let names = crate::steam_store::genre_names(language).await.unwrap_or_default();
    let games = if all.is_empty() { Some(Vec::new()) } else { crate::steam_store::games_of(&all, language, &names).await };
    let Some(games) = games else {
        crate::log::warn(&format!("[core:store] deal sources: Steam didn't answer for {} picks", all.len()));
        return DealSources::default();
    };
    let pick = |ids: &[u32]| -> Vec<Game> { ids.iter().filter_map(|id| games.iter().find(|g| g.steam_app_id == Some(*id)).cloned()).collect() };
    let found = DealSources { featured: pick(&featured), top_deals: pick(&top) };
    crate::log::info(&format!("[core:store] deal sources: Steam featured {}, CheapShark top deals {}", found.featured.len(), found.top_deals.len()));
    if !found.featured.is_empty() || !found.top_deals.is_empty() {
        if let Ok(mut kept) = KEPT.lock() { *kept = Some((Instant::now(), language.to_string(), found.clone())); }
    }
    found
}

#[cfg(test)]
mod tests {
    #[test]
    fn featured_ids_take_big_capsules_then_windows_picks_once_and_skip_non_games() {
        let answer = serde_json::json!({
            "large_capsules": [{"id": 10, "type": 0}, {"id": 20, "type": 0}],
            "featured_win": [{"id": 20, "type": 0}, {"id": 30, "type": 1}, {"id": 40}],
            "featured_mac": [{"id": 50, "type": 0}]});
        assert_eq!(super::featured_ids(&answer), vec![10, 20, 40]);
    }
}
