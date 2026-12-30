//! Core 1.3.0: what RetroAchievements says beyond Aster's list, for Core's rarity tiers on a game's page.
//!
//! Aster reads a game's list with API_GetGameInfoAndUserProgress (achievement_links.rs) and keeps only
//! what its list shows. The same answer also says which unlocks were earned in hardcore
//! (`DateEarnedHardcore`) and how many players have each one (`NumAwarded` of the game's
//! `NumDistinctPlayers`). Aster hands Core that answer as it reads it (one line, marked `Core:`), Core keeps
//! the two facts per achievement here, and the game page asks for them. No request of Core's own, no
//! account data kept.

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Mutex;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub title: String,
    pub hardcore: bool,
    /// Share of the game's players who have it, in percent.
    pub rarity: Option<f32>,
    /// Core 4.0.0 (board M40Missable): RetroAchievements marks it as one you can miss (its type "missable").
    pub missable: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Extras {
    pub items: Vec<Item>,
}

static KEPT: Mutex<Option<HashMap<String, Extras>>> = Mutex::new(None);

fn read(data: &Value) -> Extras {
    let players = data.get("NumDistinctPlayers").and_then(number).filter(|n| *n > 0.0);
    let items: Vec<Item> = data.get("Achievements").and_then(Value::as_object).map(|items| items.values().filter_map(|row| {
        let title = row.get("Title").and_then(Value::as_str).filter(|v| !v.is_empty())?.to_owned();
        let hardcore = row.get("DateEarnedHardcore").and_then(Value::as_str).is_some_and(|date| !date.is_empty());
        let rarity = players.and_then(|players| row.get("NumAwarded").and_then(number)
            .map(|awarded| ((awarded / players * 100.0).clamp(0.0, 100.0) * 10.0).round() as f32 / 10.0));
        Some(Item { title, hardcore, rarity, missable: is_missable(row) })
    }).take(3000).collect()).unwrap_or_default();
    Extras { items }
}

/// Core 4.0.0: an achievement's type, as RetroAchievements writes it ("type" in a game's list, "Type" in its progression).
pub fn is_missable(row: &Value) -> bool {
    ["type", "Type"].iter().any(|key| row.get(*key).and_then(Value::as_str).is_some_and(|kind| kind.eq_ignore_ascii_case("missable")))
}

/// RetroAchievements writes counts as numbers or as strings, depending on the route.
fn number(value: &Value) -> Option<f64> {
    value.as_f64().or_else(|| value.as_str()?.trim().parse().ok()).filter(|n: &f64| n.is_finite() && *n >= 0.0)
}

/// Called by Aster's reader with the answer it just read for `game` (Aster's game id).
pub fn remember(game: &str, data: &Value) {
    let extras = read(data);
    let mut kept = KEPT.lock().unwrap();
    let map = kept.get_or_insert_with(HashMap::new);
    if map.len() > 500 { map.clear(); }
    map.insert(game.to_owned(), extras);
}

pub fn extras(game: &str) -> Option<Extras> {
    KEPT.lock().unwrap().as_ref()?.get(game).cloned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_hardcore_unlocks_and_shares_of_players() {
        let data = json!({ "ID": 1, "NumDistinctPlayers": "200", "Achievements": {
            "1": { "Title": "First", "NumAwarded": 150, "DateEarnedHardcore": "2026-12-01 10:00:00", "DateEarned": "2026-12-01 10:00:00" },
            "2": { "Title": "Second", "NumAwarded": "5", "DateEarned": "2026-12-02 10:00:00", "type": "missable" },
        }});
        remember("custom:emu-1", &data);
        let extras = extras("custom:emu-1").unwrap();
        let first = extras.items.iter().find(|item| item.title == "First").unwrap();
        assert!(first.hardcore);
        assert_eq!(first.rarity, Some(75.0));
        let second = extras.items.iter().find(|item| item.title == "Second").unwrap();
        assert!(!second.hardcore);
        assert_eq!(second.rarity, Some(2.5));
        assert!(second.missable && !first.missable, "Core 4.0.0: the missable mark is read");
    }
}
