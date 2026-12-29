//! Core 3.4.0: spotify_web.rs's commands and hooks when the Spotify engine isn't built in (see spotify_off/connect.rs).
//! No Spotify page is ever opened, so there is nothing to close and no web player making sound.
#![allow(dead_code)]

use std::collections::HashMap;

use serde_json::Value;
use tauri::AppHandle;

/// What every Spotify action answers in this build.
const NOT_IN_BUILD: &str = "Spotify isn't in this build";

pub fn close_windows(_app: &AppHandle) {}

pub(crate) fn player_active() -> bool { false }

#[tauri::command]
pub async fn spotify_web_status() -> Result<bool, String> { Ok(false) }

#[tauri::command]
pub async fn spotify_web_disconnect() -> Result<(), String> { Ok(()) }

#[tauri::command]
pub async fn spotify_card_art(cards: Vec<(String, String)>) -> HashMap<String, (Option<String>, Option<String>)> {
    let _ = cards;
    HashMap::new()
}

#[tauri::command]
pub async fn spotify_web_catalog() -> Result<Value, String> { Err(NOT_IN_BUILD.into()) }

#[cfg(test)]
mod tests {
    #[test]
    fn no_web_player_runs() {
        assert!(!super::player_active());
    }
}
