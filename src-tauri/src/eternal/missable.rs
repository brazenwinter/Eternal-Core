//! Core 4.0.0 (play slice, board M40Missable): which achievements can be missed, and when most players get them.
//!
//! RetroAchievements marks an achievement you can miss with its type "missable", and its game progression route
//! (API_GetGameProgression) gives each achievement's median play time to unlock it and how many players that median was
//! taken from. Read through Aster's own RetroAchievements client and his existing sign-in (achievement_links.rs,
//! `core_game_progression`): no new key, nothing of his kept here, the key never logged. At most once a minute for a game;
//! the main window asks only while that game runs (src/eternal/achievements/dockFeeder.ts).

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const EVERY: Duration = Duration::from_secs(60);

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub title: String,
    pub missable: bool,
    /// The median play time to unlock it, in seconds (RetroAchievements' MedianTimeToUnlock), if it gives one.
    pub median_seconds: Option<u32>,
    /// How many players that median was taken from (TimesUsedInUnlockMedian).
    pub samples: u32,
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Progression { pub items: Vec<Item> }

fn number(value: Option<&Value>) -> Option<f64> {
    let value = value?;
    value.as_f64().or_else(|| value.as_str()?.trim().parse().ok()).filter(|n: &f64| n.is_finite() && *n >= 0.0)
}

/// Pure: RetroAchievements' answer in the page's words. Achievements come as an array (or, on older routes, an object).
pub fn read(data: &Value) -> Progression {
    let rows: Vec<&Value> = match data.get("Achievements") {
        Some(Value::Array(rows)) => rows.iter().collect(),
        Some(Value::Object(rows)) => rows.values().collect(),
        _ => Vec::new(),
    };
    let items = rows.into_iter().take(3000).filter_map(|row| {
        let title = row.get("Title").and_then(Value::as_str).filter(|t| !t.trim().is_empty())?.chars().take(120).collect();
        let median = number(row.get("MedianTimeToUnlock")).filter(|n| *n > 0.0).map(|n| n.min(u32::MAX as f64) as u32);
        let samples = number(row.get("TimesUsedInUnlockMedian")).map_or(0, |n| n.min(u32::MAX as f64) as u32);
        Some(Item { title, missable: super::retro::is_missable(row), median_seconds: median, samples })
    }).collect();
    Progression { items }
}

static KEPT: Mutex<Option<HashMap<String, (Instant, Progression)>>> = Mutex::new(None);

/// Pure: whether a kept answer is still fresh (asked less than a minute ago).
pub fn fresh(asked: Instant, now: Instant) -> bool { now.saturating_duration_since(asked) < EVERY }

/// A RetroAchievements game's missable marks and median unlock times. At most one request a minute per game; within the
/// minute the last answer comes back as it was.
#[tauri::command]
pub async fn core_missable_progression(app: AppHandle, id: String) -> Result<Progression, String> {
    if let Some((asked, kept)) = KEPT.lock().unwrap_or_else(|e| e.into_inner()).as_ref().and_then(|map| map.get(&id).cloned()) {
        if fresh(asked, Instant::now()) { return Ok(kept); }
    }
    // Remember the ask first, so a failing request is also tried at most once a minute.
    {
        let mut kept = KEPT.lock().unwrap_or_else(|e| e.into_inner());
        let map = kept.get_or_insert_with(HashMap::new);
        if map.len() > 200 { map.clear(); }
        let last = map.get(&id).map(|(_, progression)| progression.clone()).unwrap_or_default();
        map.insert(id.clone(), (Instant::now(), last));
    }
    let state = app.state::<crate::store::AppState>();
    let game = crate::find_game(&state, &id).ok_or("Game not found")?;
    let data = crate::achievement_links::core_game_progression(&state, &game).await.map_err(|error| {
        crate::log::warn(&format!("[core:missable] RetroAchievements' progression wasn't read: {error}"));
        error
    })?;
    let progression = read(&data);
    let timed = progression.items.iter().filter(|item| item.median_seconds.is_some()).count();
    let missable = progression.items.iter().filter(|item| item.missable).count();
    crate::log::info(&format!("[core:missable] {} achievements, {missable} you can miss, {timed} with a median time", progression.items.len()));
    if let Some(map) = KEPT.lock().unwrap_or_else(|e| e.into_inner()).as_mut() { map.insert(id, (Instant::now(), progression.clone())); }
    Ok(progression)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_types_medians_and_samples() {
        let data = json!({ "ID": 228, "Achievements": [
            { "ID": 342, "Title": "Giddy Up!", "Type": null, "MedianTimeToUnlock": 274, "TimesUsedInUnlockMedian": 63 },
            { "ID": 343, "Title": "Nine Lanterns", "Type": "missable", "MedianTimeToUnlock": "21600", "TimesUsedInUnlockMedian": "140" },
            { "ID": 344, "Title": "Never Done", "Type": "progression", "MedianTimeToUnlock": 0, "TimesUsedInUnlockMedian": 0 },
        ]});
        let progression = read(&data);
        assert_eq!(progression.items.len(), 3);
        assert_eq!(progression.items[0], Item { title: "Giddy Up!".into(), missable: false, median_seconds: Some(274), samples: 63 });
        assert!(progression.items[1].missable);
        assert_eq!(progression.items[1].median_seconds, Some(21_600));
        assert_eq!(progression.items[2].median_seconds, None, "no median: the time stays hidden");
    }

    #[test]
    fn asks_at_most_once_a_minute() {
        let asked = Instant::now();
        assert!(fresh(asked, asked + Duration::from_secs(59)));
        assert!(!fresh(asked, asked + Duration::from_secs(60)));
        assert_eq!(read(&json!({})), Progression::default());
    }
}
