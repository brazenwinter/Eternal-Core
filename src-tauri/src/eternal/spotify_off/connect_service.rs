//! Core 3.4.0: the Spotify Connect commands when the engine isn't built in (see spotify_off/connect.rs). The front end
//! doesn't offer Spotify (src/eternal/services.ts `SPOTIFY_HIDDEN`); anything that still asks gets a calm answer: the
//! status reads idle, nothing is playing, and every action answers that Spotify isn't in this build.
#![allow(dead_code)]

use serde::Serialize;
use serde_json::Value;

/// What every Spotify action answers in this build.
const NOT_IN_BUILD: &str = "Spotify isn't in this build";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyStatus {
    state: &'static str,
    registering: bool,
    saved: bool,
    error: Option<&'static str>,
}

fn idle() -> SpotifyStatus { SpotifyStatus { state: "idle", registering: false, saved: false, error: None } }

/// The levels a quiet player reports (the same fields as spotify_pcm.rs `PlaybackLevels`).
#[derive(Clone, Copy, Default, Serialize)]
pub struct QuietLevels { energy: f32, bass: f32, mid: f32, treble: f32 }

#[tauri::command]
pub fn spotify_connect_status() -> SpotifyStatus { idle() }

#[tauri::command]
pub fn spotify_connect_prepare() -> SpotifyStatus { idle() }

#[tauri::command]
pub async fn spotify_connect_quality(quality: Option<Value>) -> Result<Value, &'static str> {
    let _ = quality;
    Err(NOT_IN_BUILD)
}

#[tauri::command]
pub fn spotify_connect_pair() -> SpotifyStatus { SpotifyStatus { error: Some(NOT_IN_BUILD), ..idle() } }

#[tauri::command]
pub fn spotify_connect_network_settings() -> Result<(), &'static str> { Err(NOT_IN_BUILD) }

#[tauri::command]
pub fn spotify_connect_cancel() {}

#[tauri::command]
pub fn spotify_connect_disconnect() -> Result<SpotifyStatus, &'static str> { Ok(idle()) }

#[tauri::command]
pub fn spotify_connect_media(action: Option<String>, include_cover: Option<bool>) -> Result<Option<Value>, &'static str> {
    let _ = (action, include_cover);
    Ok(None)
}

#[tauri::command]
pub async fn spotify_connect_beats(known: Option<String>) -> Result<Option<Value>, ()> {
    let _ = known;
    Ok(None)
}

#[tauri::command]
pub fn spotify_connect_levels() -> QuietLevels { QuietLevels::default() }

#[tauri::command]
pub fn spotify_connect_recent() -> Vec<Value> { Vec::new() }

#[tauri::command]
pub async fn spotify_connect_replay(uri: String) -> Result<(), &'static str> {
    let _ = uri;
    Err(NOT_IN_BUILD)
}

#[tauri::command]
pub async fn spotify_connect_play_catalog(uris: Vec<String>, start_index: Option<usize>, shuffle: Option<bool>) -> Result<(), &'static str> {
    let _ = (uris, start_index, shuffle);
    Err(NOT_IN_BUILD)
}

#[tauri::command]
pub async fn spotify_connect_player(change: Option<Value>) -> Result<Option<Value>, &'static str> {
    if change.is_some() { Err(NOT_IN_BUILD) } else { Ok(None) }
}

#[tauri::command]
pub async fn spotify_connect_queue(change: Option<Value>) -> Result<Option<Value>, &'static str> {
    if change.is_some() { Err(NOT_IN_BUILD) } else { Ok(None) }
}

#[cfg(test)]
mod tests {
    #[test]
    fn status_reads_idle_and_pairing_says_why() {
        let status = serde_json::to_value(super::spotify_connect_status()).unwrap();
        assert_eq!(status["state"], "idle");
        assert!(status["error"].is_null());
        let paired = serde_json::to_value(super::spotify_connect_pair()).unwrap();
        assert_eq!(paired["error"], super::NOT_IN_BUILD);
        assert_eq!(super::spotify_connect_network_settings(), Err(super::NOT_IN_BUILD));
        assert!(super::spotify_connect_media(Some("pause".into()), None).unwrap().is_none());
        assert!(super::spotify_connect_recent().is_empty());
    }
}
