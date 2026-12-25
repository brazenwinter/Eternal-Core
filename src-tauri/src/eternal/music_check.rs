//! Core 2.4.0: Settings › Health › Music, the self-check (review 2.3.0: "signed in, the count in each list, one song
//! and one upload played silently, a Next, with times; a red line names the broken step").
//!
//! With YouTube Music's own player in Core's page as the one player (ytm_player.rs), the check plays in that page with
//! its volume muted: a song, a Next, the gap as one song runs into the next, an upload, and whether the song kept
//! playing while the page's window stays hidden. Then the backup player's state (amber while it is in use) and a
//! song decoded silently on it, with no account. The page plays only when nothing else plays in Core; what was
//! paused in it is put back, paused, afterwards. These plays count in your YouTube Music history like any other.
//!
//! Each step is one line with a tick or a cross and its time, and the same line goes to the log under
//! `[core:music] self-check`. Nothing from the account is read or logged.

use serde::Serialize;
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tauri::AppHandle;

#[derive(Serialize, Clone)]
struct Step { id: &'static str, state: &'static str, title: String, detail: String, ms: Option<u128> }

fn step(steps: &mut Vec<Step>, id: &'static str, state: &'static str, title: &str, detail: String, ms: Option<u128>) {
    let mark = match state { "ok" => "ok", "bad" => "FAILED", "warn" => "needs a look", _ => "skipped" };
    crate::log::info(&format!("[core:music] self-check: {title}: {mark}{}{}", if detail.is_empty() { String::new() } else { format!(" ({detail})") },
        ms.map(|ms| format!(", {ms} ms")).unwrap_or_default()));
    steps.push(Step { id, state, title: title.to_owned(), detail, ms });
}

/// The first song of a saved list that isn't an upload (`uploads`: the first upload).
fn first_song(lists: &Value, uploads: bool) -> Option<(String, String)> {
    let names: &[&str] = if uploads { &["uploads"] } else { &["songs"] };
    names.iter().flat_map(|name| lists[*name]["items"].as_array().cloned().unwrap_or_default()).find_map(|item| {
        let id = item["id"].as_str()?;
        let upload = item["upload"].as_bool() == Some(true);
        (item["kind"].as_str() == Some("song") && id.len() == 11 && upload == uploads).then(|| (id.to_owned(), item["title"].as_str().unwrap_or("").to_owned()))
    })
}

/// Runs every step. `quiet`: nothing is playing anywhere in Core (the page player's steps need it to themselves).
#[tauri::command]
pub(crate) async fn music_self_check(app: AppHandle, quiet: bool) -> Result<Value, String> {
    let mut steps = Vec::new();
    crate::log::info("[core:music] self-check: started");
    // 1. Signed in, through Core's own YouTube Music page.
    let began = Instant::now();
    match crate::eternal::ytm_page::call(&app, "ready", json!({}), Duration::from_secs(40)).await {
        Ok(answer) if answer["signedIn"].as_bool() == Some(true) =>
            step(&mut steps, "signin", "ok", "Signed in to YouTube Music", String::new(), Some(began.elapsed().as_millis())),
        Ok(_) => {
            step(&mut steps, "signin", "bad", "Signed in to YouTube Music", "YouTube Music says you're signed out".into(), Some(began.elapsed().as_millis()));
            return Ok(json!({ "steps": steps }));
        }
        Err(error) => {
            step(&mut steps, "signin", "bad", "Signed in to YouTube Music", format!("Core's YouTube Music page didn't start ({})", error.chars().take(80).collect::<String>()), None);
            return Ok(json!({ "steps": steps }));
        }
    }
    // 2. The count in each list (the saved library; a list half read says so).
    let lists = crate::eternal::music_library::music_library_saved().await.unwrap_or(Value::Null);
    for (name, title, unit) in [("uploads", "Uploads", "songs"), ("songs", "Songs", "songs"), ("albums", "Albums", "albums"), ("uploadAlbums", "Upload albums", "albums"),
        ("artists", "Artists", "artists"), ("playlists", "Playlists", "playlists")] {
        let list = &lists[name];
        let count = list["items"].as_array().map_or(0, Vec::len);
        let pages = list["pages"].as_u64().unwrap_or(0);
        let (state, detail) = if list.is_null() { ("warn", "not read yet".to_owned()) }
            else if list["complete"].as_bool() == Some(true) { ("ok", format!("{count} {unit} in {pages} pages")) }
            else { ("warn", format!("{count} {unit} so far, stopped after {pages} pages")) };
        step(&mut steps, "count", state, title, detail, None);
    }
    // 2.5.0 (2.4.0 tour: the page never answered Core): the page's driver, and whether its messages reach Core. Neither
    // plays anything, so both run while music plays too.
    match crate::eternal::ytm_player::check_driver(&app).await {
        Ok(detail) => step(&mut steps, "driver", "ok", "Page driver installed", detail, None),
        Err(reason) => step(&mut steps, "driver", "bad", "Page driver installed", reason, None),
    }
    match crate::eternal::ytm_player::check_messages(&app).await {
        Ok(ms) => step(&mut steps, "messages", "ok", "Page messages reach Core", format!("a message from the page arrived after {ms} ms"), Some(ms)),
        // Core reads the page either way, so music still plays: red names the broken half for the log.
        Err(reason) => step(&mut steps, "messages", "bad", "Page messages reach Core", reason, None),
    }
    // 3 to 7: YouTube Music's own player, silently, when nothing else plays in Core.
    let songs: Vec<Value> = ["songs", "uploads"].iter().flat_map(|name| lists[*name]["items"].as_array().cloned().unwrap_or_default())
        .filter(|item| item["kind"].as_str() == Some("song") && item["upload"].as_bool() != Some(true) && item["id"].as_str().is_some_and(|id| id.len() == 11))
        .take(3).map(|item| json!({ "id": item["id"], "title": item["title"], "upload": false })).collect();
    let upload = first_song(&lists, true);
    if !quiet {
        for (id, title) in [("song", "A song plays"), ("gap", "Gap between songs"), ("hidden", "Plays while hidden"), ("upload", "An upload plays")] {
            step(&mut steps, id, "skip", title, "skipped while music plays; run it again when it's quiet".into(), None);
        }
        // 3.2.0 (M1): Next was skipped on every tour, the one button that never worked. It now runs on the music
        // playing, silently: to the next song and back to the same moment.
        if !crate::eternal::ytm_player::page_plays() {
            step(&mut steps, "next", "skip", "Next", "skipped: the music playing isn't on YouTube Music's own player; run it again when it's quiet".into(), None);
        } else { match crate::eternal::ytm_player::check_next_live(&app).await {
            Ok((ms, back)) => step(&mut steps, "next", if ms < 1000 && back { "ok" } else { "warn" }, "Next",
                format!("press to sound {ms} ms (target under 1 s), on the music playing{}", if back { ", then back to it" } else { "; it didn't get back to the song" }), Some(ms)),
            Err(reason) => step(&mut steps, "next", "bad", "Next", format!("on the music playing: {reason}"), None),
        } }
    } else {
        let saved = crate::eternal::ytm_player::check_begin(&app);
        match songs.len() {
            0 => step(&mut steps, "song", "warn", "A song plays", "no songs in your library to try".into(), None),
            _ => match crate::eternal::ytm_player::check_play(&app, &songs, 0).await {
                Ok(ms) => {
                    step(&mut steps, "song", if ms < 2000 { "ok" } else { "warn" }, "A song plays", format!("YouTube Music's own player, silently, sound after {ms} ms"), Some(ms));
                    let (moved, hidden) = crate::eternal::ytm_player::check_hidden(5).await;
                    let state = if moved >= 4.5 { "ok" } else if moved >= 2. { "warn" } else { "bad" };
                    step(&mut steps, "hidden", state, "Plays while hidden", format!("{moved:.1} s of 5 s played with Core's page out of sight{}",
                        if hidden { "; the page said it was hidden, so WebView2 may slow it" } else { "" }), None);
                    if songs.len() < 2 {
                        step(&mut steps, "next", "skip", "Next", "your library has one song".into(), None);
                    } else {
                        match crate::eternal::ytm_player::check_next(&app).await {
                            Ok(ms) => step(&mut steps, "next", if ms < 1000 { "ok" } else { "warn" }, "Next", format!("press to sound {ms} ms (target under 1 s)"), Some(ms)),
                            Err(reason) => step(&mut steps, "next", "bad", "Next", reason, None),
                        }
                        match crate::eternal::ytm_player::check_gap(&app).await {
                            Ok(ms) => step(&mut steps, "gap", if ms < 1500 { "ok" } else { "warn" }, "Gap between songs",
                                format!("{ms} ms of quiet as one song ran into the next (YouTube Music's own player decides it)"), Some(ms as u128)),
                            Err(reason) => step(&mut steps, "gap", "warn", "Gap between songs", reason, None),
                        }
                    }
                }
                Err(reason) => step(&mut steps, "song", "bad", "A song plays", format!("YouTube Music's own player didn't start it ({reason})"), None),
            },
        }
        match &upload {
            None => step(&mut steps, "upload", "warn", "An upload plays", "no uploads in your library to try".into(), None),
            Some((id, title)) => {
                let one = [json!({ "id": id, "title": title, "upload": true })];
                match crate::eternal::ytm_player::check_play(&app, &one, 0).await {
                    Ok(ms) => step(&mut steps, "upload", if ms < 3000 { "ok" } else { "warn" }, "An upload plays", format!("YouTube Music's own player, silently, sound after {ms} ms"), Some(ms)),
                    Err(reason) => step(&mut steps, "upload", "bad", "An upload plays", format!("YouTube Music's own player didn't start it ({reason})"), None),
                }
            }
        }
        crate::eternal::ytm_player::check_end(&app, saved).await;
    }
    // 8. The backup player: whether it's in use (amber), then (2.5.0: checked on its own, whatever the page does) a
    // song decoded on it silently, with no account.
    let (in_use, why) = crate::eternal::ytm_player::backup_state();
    match (in_use, why) {
        (true, Some((reason, since))) => step(&mut steps, "backupUse", "warn", "Backup player in use",
            format!("for ordinary songs for {} min ({reason}); uploads have no backup", since.as_secs() / 60), None),
        (true, None) => step(&mut steps, "backupUse", "warn", "Backup player in use", "for ordinary songs; uploads have no backup".into(), None),
        _ if crate::eternal::ytm_player::backup_refused_lately() => step(&mut steps, "backupUse", "warn", "Backup player in use",
            "no: its song addresses were refused in the last 10 minutes, so songs stay on YouTube Music's own player".into(), None),
        _ => {}
    }
    let id = songs.first().and_then(|song| song["id"].as_str()).map(str::to_owned);
    match id {
        None => step(&mut steps, "backup", "skip", "Backup player", "standing by (no song to try it with)".into(), None),
        Some(id) => {
            let began = Instant::now();
            match crate::eternal::ytm_prefetch::source(app.clone(), id).await {
                Ok(crate::eternal::ytm_prefetch::Source::Stream(media)) => {
                    let host = app.clone();
                    let decoded = tauri::async_runtime::spawn_blocking(move || crate::eternal::ytm_native::decode_silently(&host, &media, 3.)).await
                        .map_err(|_| "decoder").and_then(|result| result);
                    match decoded {
                        Ok((_, seconds)) if seconds >= 2.5 => step(&mut steps, "backup", "ok", "Backup player",
                            format!("standing by; a song decoded silently with no account ({seconds:.1} s)"), Some(began.elapsed().as_millis())),
                        // 3.3.0 (N10): the reason, in the step and the log, where 3.2.0 said only that it didn't.
                        other => {
                            let why = crate::eternal::ytm_native::decode_problem(&other);
                            crate::log::warn(&format!("[core:music] self-check: the backup player didn't decode a song ({why})"));
                            step(&mut steps, "backup", "warn", "Backup player", format!("standing by, but a song didn't decode on it just now: {why}"), Some(began.elapsed().as_millis()))
                        }
                    }
                }
                Err(reason) => step(&mut steps, "backup", "warn", "Backup player",
                    format!("standing by, but it found no address for a song ({})", reason.chars().take(100).collect::<String>()), Some(began.elapsed().as_millis())),
            }
        }
    }
    let gaps = crate::eternal::ytm_player::gaps();
    if !gaps.is_empty() && !steps.iter().any(|step| step.id == "gap" && step.ms.is_some()) {
        let last = gaps[gaps.len() - 1];
        step(&mut steps, "gap", if last < 1500 { "ok" } else { "warn" }, "Gap between songs", format!("{last} ms the last time one song ran into the next"), Some(last as u128));
    }
    crate::log::info("[core:music] self-check: done");
    Ok(json!({ "steps": steps }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_check_tries_a_song_and_an_upload_from_the_right_lists() {
        let lists = json!({
            "songs": { "items": [{ "kind": "album", "id": "MPREb_x" }, { "kind": "song", "id": "aaaaaaaaaaa", "title": "A" }] },
            "uploads": { "items": [{ "kind": "song", "id": "bbbbbbbbbbb", "title": "B", "upload": true }] },
        });
        assert_eq!(first_song(&lists, false), Some(("aaaaaaaaaaa".into(), "A".into())));
        assert_eq!(first_song(&lists, true), Some(("bbbbbbbbbbb".into(), "B".into())));
        assert_eq!(first_song(&json!({}), true), None);
    }
}
