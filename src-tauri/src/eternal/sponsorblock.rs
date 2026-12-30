//! Core 4.0.0 (drawing 45 M35Skip, its YouTube half): sponsor reads skipped on Core's YouTube page, through SponsorBlock.
//!
//! Privacy: SponsorBlock's hash-prefix lookup. Core sends only the first 4 hex characters of the SHA-256 of the video's
//! id, never the id itself; SponsorBlock answers with every video whose hash starts that way, and Core keeps the one whose
//! id is the video's, here on the PC. No video id, title or address is ever written to the log.
//!
//! Only "skip" segments of the categories he chose are kept (sponsors, then intros, outros and reminders if he adds them).
//! A segment is used only when its video length matches the video's own (SponsorBlock records the length each segment was
//! made on): another cut of the video stays quiet. The page itself does the skipping (yt_skip.js), as a seek in YouTube's
//! own player.
//!
//! Data: SponsorBlock, CC BY-NC-SA 4.0 (credited in the YouTube sheet and CREDITS.md). Answers are kept in memory for an
//! hour at most, never on disk.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

const API: &str = "https://sponsor.ajay.app/api/skipSegments/";
/// The categories Core knows; anything else SponsorBlock offers is never asked for.
pub const CATEGORIES: [&str; 5] = ["sponsor", "intro", "outro", "interaction", "selfpromo"];
/// How far apart the two lengths may be (seconds) and still be the same cut.
const LENGTH_SLACK: f64 = 2.0;
const KEEP: Duration = Duration::from_secs(3600);

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .timeout(Duration::from_secs(8)).user_agent(concat!("Core/", env!("CARGO_PKG_VERSION"))).build().unwrap_or_default());
/// Answers by hash prefix (so a later video with the same prefix costs nothing), this run only.
static CACHE: LazyLock<Mutex<HashMap<String, (Instant, serde_json::Value)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Segment {
    pub start: f64,
    pub end: f64,
    pub category: String,
    /// SponsorBlock's own id for the segment, so "Go back" gives back that one part only.
    pub uuid: String,
}

pub fn video_id(id: &str) -> bool {
    id.len() == 11 && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

/// The scrap of the video's code that is sent: the first 4 hex characters of the SHA-256 of its id.
pub fn hash_prefix(id: &str) -> String {
    let digest = Sha256::digest(id.as_bytes());
    digest.iter().take(2).map(|byte| format!("{byte:02x}")).collect()
}

/// The address asked: the prefix and the categories, nothing else about the video.
pub fn request_url(prefix: &str, categories: &[&str]) -> String {
    let list = serde_json::to_string(categories).unwrap_or_else(|_| "[\"sponsor\"]".into());
    let mut url = reqwest::Url::parse(API).expect("SponsorBlock's address");
    url.path_segments_mut().map(|mut path| { path.pop_if_empty().push(prefix); }).ok();
    url.query_pairs_mut().append_pair("categories", &list).append_pair("actionType", "skip");
    url.to_string()
}

/// Pure: the categories asked for, from the two settings (sponsors on unless he turned them off; the rest only if added).
pub fn categories(skip_sponsors: bool, also: bool) -> Vec<&'static str> {
    let mut out = Vec::new();
    if skip_sponsors { out.push("sponsor"); }
    if also { out.extend(["intro", "outro", "interaction"]); }
    out
}

/// Pure: the lengths agree. A segment made on an unknown length (SponsorBlock's 0) counts only when it ends inside the video.
pub fn lengths_match(segment_video: f64, video: f64, end: f64) -> bool {
    if !(video.is_finite() && video > 0.0) { return false; }
    if segment_video > 0.0 { return (segment_video - video).abs() <= LENGTH_SLACK; }
    end <= video
}

/// Pure: from SponsorBlock's answer for a prefix, the skip segments of this video (matched by its full id, here), in the
/// asked categories, with matching lengths, in time order, overlapping ones merged into the first.
pub fn pick(answer: &serde_json::Value, id: &str, wanted: &[&str], duration: f64) -> Vec<Segment> {
    let Some(entry) = answer.as_array().and_then(|list| list.iter().find(|item| item["videoID"].as_str() == Some(id))) else { return Vec::new() };
    let mut out: Vec<Segment> = entry["segments"].as_array().into_iter().flatten().filter_map(|segment| {
        let category = segment["category"].as_str()?;
        if !wanted.contains(&category) || !CATEGORIES.contains(&category) { return None; }
        if segment["actionType"].as_str().is_some_and(|action| action != "skip") { return None; }
        let span = segment["segment"].as_array()?;
        let (start, end) = (span.first()?.as_f64()?, span.get(1)?.as_f64()?);
        if !(start.is_finite() && end.is_finite()) || start < 0.0 || end - start < 1.0 { return None; }
        if !lengths_match(segment["videoDuration"].as_f64().unwrap_or(0.0), duration, end) { return None; }
        let uuid: String = segment["UUID"].as_str().unwrap_or_default().chars().filter(|ch| ch.is_ascii_alphanumeric()).take(80).collect();
        Some(Segment { start, end, category: category.to_owned(), uuid })
    }).collect();
    out.sort_by(|a, b| a.start.total_cmp(&b.start));
    let mut merged: Vec<Segment> = Vec::new();
    for segment in out {
        match merged.last_mut() {
            Some(last) if segment.start <= last.end => { if segment.end > last.end { last.end = segment.end; } }
            _ => merged.push(segment),
        }
    }
    merged
}

async fn answer_for(prefix: &str, wanted: &[&str]) -> Result<serde_json::Value, String> {
    let key = format!("{prefix}:{}", wanted.join(","));
    if let Some((at, value)) = CACHE.lock().ok().and_then(|cache| cache.get(&key).cloned()) {
        if at.elapsed() < KEEP { return Ok(value); }
    }
    let response = CLIENT.get(request_url(prefix, wanted)).send().await.map_err(|_| "unreachable".to_string())?;
    // 404 is SponsorBlock's "no segments for this prefix".
    let value = if response.status().as_u16() == 404 { serde_json::json!([]) }
        else if !response.status().is_success() { return Err(format!("status {}", response.status().as_u16())); }
        else { response.json::<serde_json::Value>().await.map_err(|_| "unreadable".to_string())? };
    if let Ok(mut cache) = CACHE.lock() {
        cache.retain(|_, (at, _)| at.elapsed() < KEEP);
        if cache.len() < 500 { cache.insert(key, (Instant::now(), value.clone())); }
    }
    Ok(value)
}

/// The skip segments for one video on Core's YouTube page. Logs counts only.
pub(crate) async fn segments(id: &str, duration: f64, skip_sponsors: bool, also: bool) -> Vec<Segment> {
    let wanted = categories(skip_sponsors, also);
    if wanted.is_empty() || !video_id(id) { return Vec::new(); }
    match answer_for(&hash_prefix(id), &wanted).await {
        Ok(answer) => {
            let found = pick(&answer, id, &wanted, duration);
            if !found.is_empty() { crate::log::info(&format!("[core:sponsorblock] {} part(s) to skip in this video", found.len())); }
            found
        }
        Err(why) => { crate::log::warn(&format!("[core:sponsorblock] no answer ({why}); nothing skipped")); Vec::new() }
    }
}

/// The two skip settings, as saved (aster.eternal.youtubeSkip, youtubeAlsoSkip). Sponsors are on unless turned off.
pub(crate) fn saved_choice(app: &tauri::AppHandle) -> (bool, bool) {
    use tauri::Manager;
    app.try_state::<crate::store::AppState>().and_then(|state| {
        let user = state.user.lock().ok()?;
        let eternal = user.settings.aster.as_ref()?.get("eternal")?.clone();
        Some((eternal.get("youtubeSkip").and_then(serde_json::Value::as_bool).unwrap_or(true),
            eternal.get("youtubeAlsoSkip").and_then(serde_json::Value::as_bool).unwrap_or(false)))
    }).unwrap_or((true, false))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_four_character_prefix_of_the_hash_is_sent() {
        let id = "dQw4w9WgXcQ";
        let prefix = hash_prefix(id);
        assert_eq!(prefix.len(), 4);
        assert!(prefix.chars().all(|ch| ch.is_ascii_hexdigit()));
        let url = request_url(&prefix, &categories(true, false));
        assert!(url.starts_with("https://sponsor.ajay.app/api/skipSegments/"));
        assert!(url.contains(&format!("/{prefix}?")));
        assert!(!url.contains(id), "the video's id never leaves the PC");
        assert!(url.contains("actionType=skip"));
    }

    #[test]
    fn segments_are_matched_by_the_full_id_here() {
        let answer = serde_json::json!([
            { "videoID": "aaaaaaaaaaa", "segments": [{ "category": "sponsor", "actionType": "skip", "segment": [10.0, 70.0], "UUID": "x1", "videoDuration": 600.0 }] },
            { "videoID": "bbbbbbbbbbb", "segments": [{ "category": "sponsor", "actionType": "skip", "segment": [20.0, 87.0], "UUID": "y1", "videoDuration": 600.5 }] },
        ]);
        let found = pick(&answer, "bbbbbbbbbbb", &["sponsor"], 601.0);
        assert_eq!(found, vec![Segment { start: 20.0, end: 87.0, category: "sponsor".into(), uuid: "y1".into() }]);
        assert!(pick(&answer, "ccccccccccc", &["sponsor"], 600.0).is_empty());
    }

    #[test]
    fn lengths_must_match_or_it_stays_quiet() {
        assert!(lengths_match(600.0, 601.5, 100.0));
        assert!(!lengths_match(600.0, 640.0, 100.0));
        assert!(lengths_match(0.0, 640.0, 100.0));
        assert!(!lengths_match(0.0, 90.0, 100.0));
        assert!(!lengths_match(600.0, 0.0, 10.0));
        let answer = serde_json::json!([{ "videoID": "aaaaaaaaaaa", "segments": [
            { "category": "sponsor", "actionType": "skip", "segment": [10.0, 70.0], "UUID": "a", "videoDuration": 900.0 }] }]);
        assert!(pick(&answer, "aaaaaaaaaaa", &["sponsor"], 600.0).is_empty());
    }

    #[test]
    fn only_sponsors_by_default_and_the_rest_when_added() {
        assert_eq!(categories(true, false), vec!["sponsor"]);
        assert_eq!(categories(true, true), vec!["sponsor", "intro", "outro", "interaction"]);
        assert!(categories(false, false).is_empty());
        let answer = serde_json::json!([{ "videoID": "aaaaaaaaaaa", "segments": [
            { "category": "intro", "actionType": "skip", "segment": [0.0, 12.0], "UUID": "i", "videoDuration": 600.0 },
            { "category": "sponsor", "actionType": "mute", "segment": [30.0, 40.0], "UUID": "m", "videoDuration": 600.0 },
            { "category": "sponsor", "actionType": "skip", "segment": [100.0, 160.0], "UUID": "s", "videoDuration": 600.0 },
            { "category": "sponsor", "actionType": "skip", "segment": [150.0, 170.0], "UUID": "t", "videoDuration": 600.0 }] }]);
        let found = pick(&answer, "aaaaaaaaaaa", &["sponsor"], 600.0);
        assert_eq!(found.len(), 1, "intro left out, the mute one left out, the two overlapping ones become one");
        assert_eq!((found[0].start, found[0].end), (100.0, 170.0));
    }
}
