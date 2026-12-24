//! Core 3.1.0 (U3, 3.0.0 tour: "Lyrics should scroll and show each highlighted word"; his choice 23 Dec: LRCLIB only,
//! no YouTube Music phone-app request): line-timed lyrics from LRCLIB (lrclib.net), free and open, no key, no account.
//!
//! API (lrclib.net/docs, checked 23 Dec 2026):
//! - GET https://lrclib.net/api/get?track_name=&artist_name=&album_name=&duration=  → one record, or 404
//!   (`duration` in seconds; LRCLIB matches within about 2 s).
//! - GET https://lrclib.net/api/search?track_name=&artist_name=  → a list of records.
//! - A record: { id, trackName, artistName, albumName, duration, instrumental, plainLyrics, syncedLyrics }.
//!   `syncedLyrics` is LRC text ("[01:02.34] a line"). LRCLIB asks apps to send a User-Agent naming the app: Core sends
//!   its own name and nothing about the person.
//!
//! No source times each word for free, so the screen sweeps across the current line over the line's own length (an
//! estimate, said so in the release notes). Answers are kept on disk, one small file per song under
//! `core-lyrics\` in Core's data folder (written through a temporary file and a rename; a "none" answer is asked again
//! after a week). Only the song's title, artist, album and length leave the PC.

use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::LazyLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const API: &str = "https://lrclib.net/api";
/// A song LRCLIB had nothing for is asked again after this long.
const RETRY_NONE: Duration = Duration::from_secs(7 * 24 * 3600);
/// One line of lyrics: its words and when it starts and ends (ms from the song's start).
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Line { pub text: String, pub start_ms: u64, pub end_ms: u64 }

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .timeout(Duration::from_secs(10)).user_agent("Core (Eternal game shell)").build().unwrap_or_default());

/// LRC text as timed lines, in time order. A line with several stamps counts once per stamp; tags such as [ar:…] and
/// [offset:…] are read (the offset moves every line). Each line ends where the next begins; the last at `length_ms`
/// (or five seconds on when the length isn't known). Pure.
pub(crate) fn parse_lrc(text: &str, length_ms: Option<u64>) -> Vec<Line> {
    let mut offset: i64 = 0;
    let mut stamped: Vec<(u64, String)> = Vec::new();
    for raw in text.lines() {
        let mut rest = raw.trim();
        let mut stamps: Vec<u64> = Vec::new();
        while let Some(inner) = rest.strip_prefix('[') {
            let Some(close) = inner.find(']') else { break };
            let tag = &inner[..close];
            if let Some(value) = tag.strip_prefix("offset:") { offset = value.trim().parse().unwrap_or(0); }
            else if let Some(ms) = stamp(tag) { stamps.push(ms); }
            rest = inner[close + 1..].trim_start();
        }
        let words: String = rest.trim().chars().filter(|c| !c.is_control()).take(300).collect();
        for at in stamps { stamped.push(((at as i64 - offset).max(0) as u64, words.clone())); }
    }
    stamped.sort_by_key(|(at, _)| *at);
    let mut lines: Vec<Line> = Vec::with_capacity(stamped.len());
    for (index, (start, words)) in stamped.iter().enumerate() {
        let end = stamped.get(index + 1).map(|(next, _)| *next)
            .unwrap_or_else(|| length_ms.filter(|length| *length > *start).unwrap_or(start + 5_000));
        lines.push(Line { text: words.clone(), start_ms: *start, end_ms: end.max(*start) });
    }
    lines.truncate(600);
    lines
}

/// "mm:ss", "mm:ss.xx" or "mm:ss.xxx" as ms. Pure.
fn stamp(tag: &str) -> Option<u64> {
    let (minutes, seconds) = tag.split_once(':')?;
    let minutes: u64 = minutes.trim().parse().ok()?;
    let (whole, part) = seconds.split_once(|c: char| c == '.' || c == ':').unwrap_or((seconds, ""));
    let whole: u64 = whole.trim().parse().ok()?;
    if whole >= 60 { return None; }
    let part = part.trim();
    let fraction = if part.is_empty() { 0 } else {
        let digits: String = part.chars().take(3).collect();
        let value: u64 = digits.parse().ok()?;
        match digits.len() { 1 => value * 100, 2 => value * 10, _ => value }
    };
    Some(minutes * 60_000 + whole * 1000 + fraction)
}

/// A title without the bits YouTube adds that LRCLIB's records don't have: "(Official Video)", "[Lyrics]",
/// "(Remastered 2011)", " - Topic". Pure.
pub(crate) fn plain_title(title: &str) -> String {
    let noise = |inner: &str| {
        let lower = inner.to_lowercase();
        ["official", "video", "audio", "lyric", "visuali", "remaster", "hd", "4k", "mv", "explicit", "clean"].iter().any(|word| lower.contains(word))
    };
    let mut out = String::new();
    let mut rest = title;
    while let Some(open) = rest.find(|c: char| c == '(' || c == '[') {
        let close_char = if rest[open..].starts_with('(') { ')' } else { ']' };
        let Some(close) = rest[open..].find(close_char).map(|at| open + at) else { break };
        out.push_str(&rest[..open]);
        if !noise(&rest[open + 1..close]) { out.push_str(&rest[open..=close]); }
        rest = &rest[close + 1..];
    }
    out.push_str(rest);
    out.split_whitespace().collect::<Vec<_>>().join(" ").trim_end_matches(" - Topic").trim().to_owned()
}

/// The first artist of "A, B & C" / "A feat. B". Pure.
pub(crate) fn first_artist(artist: &str) -> String {
    let lower = artist.to_ascii_lowercase();
    let mut end = artist.len();
    for cut in [",", " & ", " feat.", " ft.", " featuring ", " x "] {
        if let Some(at) = lower.find(cut) { end = end.min(at); }
    }
    artist[..end].trim().trim_end_matches(" - Topic").to_owned()
}

/// Of LRCLIB's search answers, the one to use: timed lyrics first, then the closest length (within 4 s when the
/// length is known). Pure.
pub(crate) fn best_record(records: &[Value], length: Option<f64>) -> Option<Value> {
    let gap = |record: &Value| match (length, record["duration"].as_f64()) { (Some(want), Some(have)) => (want - have).abs(), _ => 0. };
    let fits = |record: &Value| length.is_none() || gap(record) <= 4.;
    let has = |record: &Value, key: &str| record[key].as_str().is_some_and(|text| !text.trim().is_empty());
    records.iter().filter(|record| fits(record) && has(record, "syncedLyrics"))
        .min_by(|a, b| gap(a).total_cmp(&gap(b)))
        .or_else(|| records.iter().filter(|record| fits(record) && has(record, "plainLyrics")).min_by(|a, b| gap(a).total_cmp(&gap(b))))
        .cloned()
}

/// What Core's screens get: timed lines when LRCLIB has them, else its plain lines, else nothing. Pure.
pub(crate) fn answer_of(record: Option<&Value>, length_ms: Option<u64>) -> Value {
    let Some(record) = record else { return json!({ "source": null, "synced": false, "lines": [], "plain": [] }) };
    if record["instrumental"].as_bool() == Some(true) {
        return json!({ "source": "LRCLIB", "synced": false, "instrumental": true, "lines": [], "plain": [] });
    }
    let timed = record["syncedLyrics"].as_str().map(|text| parse_lrc(text, length_ms)).unwrap_or_default();
    let plain: Vec<String> = record["plainLyrics"].as_str().unwrap_or_default().lines()
        .map(|line| line.chars().filter(|c| !c.is_control()).take(300).collect::<String>()).take(600).collect();
    let plain: Vec<String> = if timed.is_empty() { plain } else { Vec::new() };
    let synced = !timed.is_empty();
    json!({ "source": "LRCLIB", "synced": synced, "lines": timed, "plain": plain })
}

/// The cache file's name: the song's id when it has one, else a hash of what was asked. Pure.
pub(crate) fn cache_key(id: Option<&str>, title: &str, artist: &str, length: Option<f64>) -> String {
    if let Some(id) = id.filter(|id| id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')) {
        return format!("v-{id}");
    }
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in format!("{}|{}|{}", title.to_lowercase(), artist.to_lowercase(), length.map(|l| l.round() as i64).unwrap_or(-1)).bytes() {
        hash ^= byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("h-{hash:016x}")
}

fn folder() -> PathBuf { crate::paths::get().data().join("core-lyrics") }
fn now_secs() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() }

fn cached(key: &str) -> Option<Value> {
    let saved: Value = serde_json::from_slice(&std::fs::read(folder().join(format!("{key}.json"))).ok()?).ok()?;
    let found = saved["answer"]["source"].is_string();
    if !found && now_secs().saturating_sub(saved["at"].as_u64().unwrap_or(0)) > RETRY_NONE.as_secs() { return None; }
    Some(saved["answer"].clone())
}

fn keep(key: &str, answer: &Value) {
    let dir = folder();
    if std::fs::create_dir_all(&dir).is_err() { return; }
    let body = json!({ "at": now_secs(), "answer": answer });
    let path = dir.join(format!("{key}.json"));
    let temp = dir.join(format!("{key}.json.tmp"));
    if std::fs::write(&temp, body.to_string()).is_ok() && std::fs::rename(&temp, &path).is_err() { let _ = std::fs::remove_file(&temp); }
}

async fn get(path: &str, query: &[(&str, String)]) -> Result<Option<Value>, String> {
    let response = CLIENT.get(format!("{API}/{path}")).query(query).send().await.map_err(|_| "couldn't reach LRCLIB".to_string())?;
    if response.status().as_u16() == 404 { return Ok(None); }
    let response = response.error_for_status().map_err(|error| format!("LRCLIB answered {}", error.status().map(|s| s.as_u16()).unwrap_or(0)))?;
    response.json::<Value>().await.map(Some).map_err(|_| "LRCLIB's answer couldn't be read".to_string())
}

/// LRCLIB's record for a song: the exact lookup (title, artist, album, length), then a search by the plain title and
/// first artist.
async fn lookup(title: &str, artist: &str, album: Option<&str>, length: Option<f64>) -> Result<Option<Value>, String> {
    let track = plain_title(title);
    let lead = first_artist(artist);
    if track.is_empty() { return Ok(None); }
    if let Some(seconds) = length.filter(|seconds| *seconds > 0.) {
        // The whole artist line first ("Earth, Wind & Fire" is one name), then its first name alone.
        let whole = artist.trim().trim_end_matches(" - Topic").to_owned();
        let mut names = vec![whole];
        if !names.contains(&lead) { names.push(lead.clone()); }
        for name in names.into_iter().filter(|name| !name.is_empty()) {
            let mut query = vec![("track_name", track.clone()), ("artist_name", name), ("duration", format!("{}", seconds.round() as u64))];
            if let Some(album) = album.filter(|album| !album.trim().is_empty()) { query.push(("album_name", album.to_owned())); }
            if let Some(record) = get("get", &query).await? {
                if record["syncedLyrics"].as_str().is_some_and(|text| !text.trim().is_empty()) || record["instrumental"].as_bool() == Some(true) {
                    return Ok(Some(record));
                }
            }
        }
    }
    let mut query = vec![("track_name", track)];
    if !lead.is_empty() { query.push(("artist_name", lead)); }
    let found = get("search", &query).await?.unwrap_or(Value::Null);
    Ok(best_record(found.as_array().map(Vec::as_slice).unwrap_or_default(), length))
}

/// Line-timed lyrics for a song from LRCLIB (cached on disk). `id`: its YouTube Music id when it has one (the cache's
/// name). Answers { source, synced, lines: [{ text, startMs, endMs }], plain: [..] }; source is null when LRCLIB has
/// nothing (the screen then shows YouTube Music's own plain lyrics). Runs off the main thread.
#[tauri::command]
pub(crate) async fn music_lyrics_timed(id: Option<String>, title: String, artist: Option<String>, album: Option<String>, duration: Option<f64>)
    -> Result<Value, String> {
    let title: String = title.chars().filter(|c| !c.is_control()).take(200).collect();
    let artist: String = artist.unwrap_or_default().chars().filter(|c| !c.is_control()).take(200).collect();
    let album = album.map(|album| album.chars().filter(|c| !c.is_control()).take(200).collect::<String>());
    let length = duration.filter(|seconds| seconds.is_finite() && *seconds > 0. && *seconds < 6. * 3600.);
    if title.trim().is_empty() { return Ok(answer_of(None, None)); }
    let key = cache_key(id.as_deref(), &title, &artist, length);
    let label = id.clone().filter(|id| id.len() == 11).unwrap_or_else(|| key.clone());
    let cache_key_owned = key.clone();
    if let Some(answer) = tauri::async_runtime::spawn_blocking(move || cached(&cache_key_owned)).await.ok().flatten() {
        crate::log::info(&format!("[core:music] lyrics: {} (LRCLIB, kept on disk, {label})", kind_of(&answer)));
        return Ok(answer);
    }
    let length_ms = length.map(|seconds| (seconds * 1000.) as u64);
    match lookup(&title, &artist, album.as_deref(), length).await {
        Ok(record) => {
            let answer = answer_of(record.as_ref(), length_ms);
            crate::log::info(&format!("[core:music] lyrics: {} (LRCLIB, {} lines, {label})", kind_of(&answer),
                answer["lines"].as_array().map(Vec::len).unwrap_or(0).max(answer["plain"].as_array().map(Vec::len).unwrap_or(0))));
            let to_keep = answer.clone();
            let _ = tauri::async_runtime::spawn_blocking(move || keep(&key, &to_keep)).await;
            Ok(answer)
        }
        Err(error) => {
            crate::log::warn(&format!("[core:music] lyrics: LRCLIB didn't answer ({error}); YouTube Music's plain lyrics stand in ({label})"));
            Err(error)
        }
    }
}

fn kind_of(answer: &Value) -> &'static str {
    if answer["synced"].as_bool() == Some(true) { "timed" }
    else if answer["instrumental"].as_bool() == Some(true) { "instrumental" }
    else if answer["plain"].as_array().is_some_and(|plain| !plain.is_empty()) { "plain" }
    else { "none" }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lrc_becomes_timed_lines_in_order_each_ending_where_the_next_begins() {
        let text = "[ar:Someone]\n[00:12.30]First line\n[00:15.5] Second\n[00:20.123][01:00.00]Twice\n[00:18.00]\nnot a line";
        let lines = parse_lrc(text, Some(70_000));
        let starts: Vec<u64> = lines.iter().map(|line| line.start_ms).collect();
        assert_eq!(starts, vec![12_300, 15_500, 18_000, 20_123, 60_000]);
        assert_eq!(lines[0].end_ms, 15_500);
        assert_eq!(lines[1].text, "Second");
        assert_eq!(lines[2].text, "");
        assert_eq!(lines[4].end_ms, 70_000);
        // An offset moves every line; with no length the last line runs five seconds.
        let moved = parse_lrc("[offset:500]\n[00:01.00]a", None);
        assert_eq!((moved[0].start_ms, moved[0].end_ms), (500, 5_500));
        assert!(parse_lrc("[61:99.00]bad\n[xx]no", None).is_empty());
    }

    #[test]
    fn titles_and_artists_lose_what_youtube_adds() {
        assert_eq!(plain_title("Song Name (Official Video)"), "Song Name");
        assert_eq!(plain_title("Song [Lyrics] (Remastered 2011)"), "Song");
        assert_eq!(plain_title("Song (Live at Wembley)"), "Song (Live at Wembley)");
        assert_eq!(first_artist("A, B & C"), "A");
        assert_eq!(first_artist("Someone feat. Other"), "Someone");
        assert_eq!(first_artist("Band - Topic"), "Band");
    }

    #[test]
    fn the_best_search_answer_has_timed_lyrics_and_the_closest_length() {
        let records = vec![
            json!({ "duration": 200.0, "plainLyrics": "p", "syncedLyrics": null }),
            json!({ "duration": 230.0, "syncedLyrics": "[00:01.00]far" }),
            json!({ "duration": 201.0, "syncedLyrics": "[00:01.00]near" }),
        ];
        assert_eq!(best_record(&records, Some(200.)).unwrap()["syncedLyrics"].as_str(), Some("[00:01.00]near"));
        assert_eq!(best_record(&records[..1], Some(200.)).unwrap()["plainLyrics"].as_str(), Some("p"));
        assert!(best_record(&records[1..2], Some(200.)).is_none());
    }

    #[test]
    fn answers_say_timed_plain_or_none_and_keys_are_safe_file_names() {
        let timed = answer_of(Some(&json!({ "syncedLyrics": "[00:01.00]a\n[00:02.00]b", "plainLyrics": "a\nb" })), Some(3000));
        assert_eq!((kind_of(&timed), timed["lines"][1]["endMs"].as_u64()), ("timed", Some(3000)));
        let plain = answer_of(Some(&json!({ "plainLyrics": "a\nb" })), None);
        assert_eq!((kind_of(&plain), plain["plain"].as_array().map(Vec::len)), ("plain", Some(2)));
        assert_eq!(kind_of(&answer_of(None, None)), "none");
        assert_eq!(cache_key(Some("abcdefghijk"), "t", "a", None), "v-abcdefghijk");
        let hashed = cache_key(Some("../../etc"), "Title", "Artist", Some(200.));
        assert!(hashed.starts_with("h-") && hashed.chars().skip(2).all(|c| c.is_ascii_hexdigit()));
    }
}
