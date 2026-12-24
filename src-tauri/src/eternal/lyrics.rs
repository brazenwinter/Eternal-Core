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
//!
//! Core 3.2.0 (3.1.0 tour M3: his fan upload "Lil Uzi Vert - No Script (Cannon) (2017)" from a channel found nothing,
//! because Core asked LRCLIB with the whole video title and the channel's name): Core now tries a few readings of a
//! title, the way a person would type it: "Artist - Song" split (and the other way round), brackets and years dropped,
//! upload noise ("prod.", "leak", "HQ", "| …") cut, then LRCLIB's free-text search. A record with word stamps
//! ("<mm:ss.xx>", enhanced LRC) keeps them, so those lines light each word on time; the stamps never show as text. A
//! "none" answer is asked again after six hours, not a week, and answers kept before 3.2.0 that said "none" are asked
//! afresh. The User-Agent names Core's version and its page, as LRCLIB asks.

use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::LazyLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const API: &str = "https://lrclib.net/api";
/// A song LRCLIB had nothing for is asked again after this long (3.2.0: six hours, was a week).
const RETRY_NONE: Duration = Duration::from_secs(6 * 3600);
/// 3.2.0: the cache's version; a "none" kept by an older version is asked again (its search was poorer).
const CACHE_VERSION: u64 = 2;
/// At most this many LRCLIB requests for one song (the readings of its title, then the free-text search).
const MAX_ASKS: usize = 7;
/// One line of lyrics: its words and when it starts and ends (ms from the song's start). `words`: each word's own
/// start, when the record stamps them (enhanced LRC); empty otherwise.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Line { pub text: String, pub start_ms: u64, pub end_ms: u64,
    #[serde(skip_serializing_if = "Vec::is_empty")] pub words: Vec<Word> }
/// 3.2.0: one stamped word of a line.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Word { pub text: String, pub start_ms: u64 }

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .timeout(Duration::from_secs(10))
    .user_agent(concat!("Core/", env!("CARGO_PKG_VERSION"), " (Eternal game shell; https://github.com/M2Eternity/Eternal-Core)"))
    .build().unwrap_or_default());

/// 3.2.0: a line's words with their own stamps ("<00:12.50>word"), the stamps taken out of the text. Words before
/// the first stamp start with the line. Pure.
pub(crate) fn stamped_words(text: &str, line_start: u64, offset: i64) -> (String, Vec<Word>) {
    if !text.contains('<') { return (text.to_owned(), Vec::new()); }
    let mut words: Vec<Word> = Vec::new();
    let mut at = line_start;
    let mut rest = text;
    let mut stamped = false;
    loop {
        let (before, after) = match rest.find('<') { Some(open) => (&rest[..open], Some(&rest[open + 1..])), None => (rest, None) };
        for word in before.split_whitespace() { words.push(Word { text: word.chars().take(60).collect(), start_ms: at }); }
        let Some(after) = after else { break };
        let Some(close) = after.find('>') else { break };
        if let Some(ms) = stamp(&after[..close]) { at = (ms as i64 - offset).max(0) as u64; stamped = true; }
        rest = &after[close + 1..];
    }
    let text = words.iter().map(|word| word.text.as_str()).collect::<Vec<_>>().join(" ");
    if !stamped { return (text, Vec::new()); }
    (text, words)
}

/// LRC text as timed lines, in time order. A line with several stamps counts once per stamp; tags such as [ar:…] and
/// [offset:…] are read (the offset moves every line). Each line ends where the next begins; the last at `length_ms`
/// (or five seconds on when the length isn't known). Pure.
pub(crate) fn parse_lrc(text: &str, length_ms: Option<u64>) -> Vec<Line> {
    let mut offset: i64 = 0;
    let mut stamped: Vec<(u64, String, Vec<Word>)> = Vec::new();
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
        for at in stamps {
            let start = (at as i64 - offset).max(0) as u64;
            let (text, timed) = stamped_words(&words, start, offset);
            stamped.push((start, text, timed));
        }
    }
    stamped.sort_by_key(|(at, _, _)| *at);
    let mut lines: Vec<Line> = Vec::with_capacity(stamped.len());
    for (index, (start, words, timed)) in stamped.iter().enumerate() {
        let end = stamped.get(index + 1).map(|(next, _, _)| *next)
            .unwrap_or_else(|| length_ms.filter(|length| *length > *start).unwrap_or(start + 5_000));
        lines.push(Line { text: words.clone(), start_ms: *start, end_ms: end.max(*start), words: timed.clone() });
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

/// 3.2.0 (M3): a title without anything in brackets, a year, or what fan uploads add ("prod. by …", "leak", "HQ",
/// "unreleased", "| more text", "ft. …"). Pure.
pub(crate) fn bare_title(title: &str) -> String {
    let mut out = String::new();
    let mut depth = 0i32;
    for c in title.chars() {
        match c { '(' | '[' | '{' => depth += 1, ')' | ']' | '}' => depth = (depth - 1).max(0), _ if depth == 0 => out.push(c), _ => {} }
    }
    let cut = |text: &str, marks: &[&str]| -> String {
        let lower = text.to_lowercase();
        // Byte places line up only when lower-casing kept every letter's length.
        if lower.len() != text.len() { return text.to_owned(); }
        let end = marks.iter().filter_map(|mark| lower.find(mark)).min().unwrap_or(text.len());
        text[..end].to_owned()
    };
    let out = cut(&out, &["|", " prod.", " prod ", " produced by", " ft.", " ft ", " feat.", " feat ", " featuring ", " lyrics", " lyric video", " official"]);
    let noise = ["leak", "leaked", "unreleased", "hq", "hd", "cdq", "snippet"];
    let words: Vec<&str> = out.split_whitespace()
        .filter(|word| {
            let plain = word.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
            !(plain.len() == 4 && plain.chars().all(|c| c.is_ascii_digit()) && (plain.starts_with("19") || plain.starts_with("20")))
                && !noise.contains(&plain.as_str())
        })
        .collect();
    words.join(" ").trim_matches(|c: char| c == '-' || c == '–' || c == '—' || c == ':' || c.is_whitespace()).to_owned()
}

/// 3.2.0 (M3): the (song, artist) pairs to ask LRCLIB for, best first and without repeats: the title as it is with
/// the artist line; "Artist - Song" split both ways; the bare title with the artist line. A channel name that the
/// title already names isn't used as the artist. Pure.
pub(crate) fn readings(title: &str, artist: &str) -> Vec<(String, String)> {
    let artist = artist.trim().trim_end_matches(" - Topic").trim().to_owned();
    let lead = first_artist(&artist);
    let plain = plain_title(title);
    let mut out: Vec<(String, String)> = Vec::new();
    let mut add = |song: String, by: String| {
        let song = song.trim().to_owned();
        if song.is_empty() { return; }
        let key = (song.to_lowercase(), by.to_lowercase());
        if !out.iter().any(|(s, a)| (s.to_lowercase(), a.to_lowercase()) == key) { out.push((song, by)); }
    };
    let split = [" - ", " – ", " — ", " -- "].iter().find_map(|dash| plain.split_once(dash));
    match split {
        Some((left, right)) => {
            let (left, right) = (left.trim(), right.trim());
            // "Artist - Song", the common shape, first; its artist may be several ("A x B", "A & B").
            add(bare_title(right), first_artist(&bare_title(left)));
            add(plain.clone(), lead.clone());
            add(bare_title(left), first_artist(&bare_title(right)));
            add(bare_title(right), lead.clone());
        }
        None => {
            add(plain.clone(), lead.clone());
            if lead != artist { add(plain.clone(), artist.clone()); }
            add(bare_title(&plain), lead.clone());
        }
    }
    out.truncate(4);
    out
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

/// Whether a kept answer still stands: a found one always; a "none" for six hours, and only if this version kept it.
/// Pure.
pub(crate) fn still_good(saved: &Value, now: u64) -> bool {
    if saved["answer"]["source"].is_string() { return true; }
    saved["v"].as_u64().unwrap_or(1) >= CACHE_VERSION && now.saturating_sub(saved["at"].as_u64().unwrap_or(0)) <= RETRY_NONE.as_secs()
}

fn cached(key: &str) -> Option<Value> {
    let saved: Value = serde_json::from_slice(&std::fs::read(folder().join(format!("{key}.json"))).ok()?).ok()?;
    if !still_good(&saved, now_secs()) { return None; }
    Some(saved["answer"].clone())
}

fn keep(key: &str, answer: &Value) {
    let dir = folder();
    if std::fs::create_dir_all(&dir).is_err() { return; }
    let body = json!({ "v": CACHE_VERSION, "at": now_secs(), "answer": answer });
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

/// LRCLIB's record for a song: the exact lookup (title, artist, album, length) for the first reading of its title,
/// then a search for each reading ([`readings`]), then LRCLIB's free-text search with the bare title. A search answer
/// with timed lyrics ends it; a plain-only one is kept in case nothing timed turns up. At most [`MAX_ASKS`] requests.
/// Returns the record and which reading found it (for the log).
async fn lookup(title: &str, artist: &str, album: Option<&str>, length: Option<f64>) -> Result<(Option<Value>, String), String> {
    let readings = readings(title, artist);
    let Some((first, first_by)) = readings.first().cloned() else { return Ok((None, String::new())) };
    let timed = |record: &Value| record["syncedLyrics"].as_str().is_some_and(|text| !text.trim().is_empty());
    let mut asks = 0usize;
    if let Some(seconds) = length.filter(|seconds| *seconds > 0.) {
        // The whole artist line first ("Earth, Wind & Fire" is one name), then the first reading's artist.
        let whole = artist.trim().trim_end_matches(" - Topic").to_owned();
        let mut names = vec![whole];
        if !names.contains(&first_by) { names.push(first_by.clone()); }
        for name in names.into_iter().filter(|name| !name.is_empty()).take(2) {
            let mut query = vec![("track_name", first.clone()), ("artist_name", name), ("duration", format!("{}", seconds.round() as u64))];
            if let Some(album) = album.filter(|album| !album.trim().is_empty()) { query.push(("album_name", album.to_owned())); }
            asks += 1;
            if let Some(record) = get("get", &query).await? {
                if timed(&record) || record["instrumental"].as_bool() == Some(true) { return Ok((Some(record), "exact".into())); }
            }
        }
    }
    let mut plain_only: Option<(Value, String)> = None;
    for (index, (song, by)) in readings.iter().enumerate() {
        if asks >= MAX_ASKS - 1 { break; }
        let mut query = vec![("track_name", song.clone())];
        if !by.is_empty() { query.push(("artist_name", by.clone())); }
        asks += 1;
        let found = get("search", &query).await?.unwrap_or(Value::Null);
        if let Some(record) = best_record(found.as_array().map(Vec::as_slice).unwrap_or_default(), length) {
            if timed(&record) { return Ok((Some(record), format!("reading {}", index + 1))); }
            if plain_only.is_none() { plain_only = Some((record, format!("reading {}", index + 1))); }
        }
    }
    // LRCLIB's free-text search: the bare title with the artist the first reading found.
    let words = format!("{} {}", bare_title(&first), first_by).trim().to_owned();
    if asks < MAX_ASKS && !words.is_empty() {
        let found = get("search", &[("q", words)]).await?.unwrap_or(Value::Null);
        if let Some(record) = best_record(found.as_array().map(Vec::as_slice).unwrap_or_default(), length) {
            if timed(&record) || plain_only.is_none() { return Ok((Some(record), "free text".into())); }
        }
    }
    Ok(plain_only.map_or((None, String::new()), |(record, how)| (Some(record), how)))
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
        Ok((record, how)) => {
            let answer = answer_of(record.as_ref(), length_ms);
            let stamped = answer["lines"].as_array().is_some_and(|lines| lines.iter().any(|line| line["words"].is_array()));
            crate::log::info(&format!("[core:music] lyrics: {} (LRCLIB, {} lines{}{}, {label})", kind_of(&answer),
                answer["lines"].as_array().map(Vec::len).unwrap_or(0).max(answer["plain"].as_array().map(Vec::len).unwrap_or(0)),
                if how.is_empty() { String::new() } else { format!(", by {how}") }, if stamped { ", word stamps" } else { "" }));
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
    fn fan_uploads_are_read_the_way_a_person_would_type_them() {
        // His 3.1.0 tour: "Lil Uzi Vert - No Script (Cannon) (2017)" from the channel "backwoods1600".
        let found = readings("Lil Uzi Vert - No Script (Cannon) (2017)", "backwoods1600");
        assert_eq!(found[0], ("No Script".to_owned(), "Lil Uzi Vert".to_owned()));
        assert!(found.len() <= 4);
        assert_eq!(bare_title("No Script (Cannon) (2017)"), "No Script");
        assert_eq!(bare_title("Song Name [HQ] prod. by Someone | 2019 leak"), "Song Name");
        assert_eq!(bare_title("Track 2016 Leak"), "Track");
        // A catalogue song stays as it is first, with its first artist.
        let catalogue = readings("Paper Wings (Official Video)", "Mira Vale & Kai");
        assert_eq!(catalogue[0], ("Paper Wings".to_owned(), "Mira Vale".to_owned()));
        assert!(readings("", "x").is_empty());
    }

    #[test]
    fn word_stamps_light_words_on_time_and_never_show_as_text() {
        let lines = parse_lrc("[00:10.00]<00:10.00>Hello <00:10.80>bright <00:11.50>world\n[00:13.00]plain line", Some(20_000));
        assert_eq!(lines[0].text, "Hello bright world");
        assert_eq!(lines[0].words.iter().map(|word| word.start_ms).collect::<Vec<_>>(), vec![10_000, 10_800, 11_500]);
        assert!(lines[1].words.is_empty());
        assert_eq!(stamped_words("no stamps here", 0, 0), ("no stamps here".to_owned(), Vec::new()));
        let json = serde_json::to_value(&lines[1]).unwrap();
        assert!(json.get("words").is_none());
    }

    #[test]
    fn a_none_is_asked_again_after_six_hours_and_old_nones_at_once() {
        let none = json!({ "source": null });
        assert!(still_good(&json!({ "v": 2, "at": 1000, "answer": none }), 1000 + 3600));
        assert!(!still_good(&json!({ "v": 2, "at": 1000, "answer": none }), 1000 + 7 * 3600));
        assert!(!still_good(&json!({ "at": 1000, "answer": none }), 1000 + 60));
        assert!(still_good(&json!({ "at": 1000, "answer": { "source": "LRCLIB" } }), 1000 + 400 * 24 * 3600));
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
