//! Core 3.4.0: spotify_profile.rs's commands when the Spotify engine isn't built in (see spotify_off/connect.rs). The
//! saved Spotify sign-in file of an Aster install is never read or touched.
#![allow(dead_code)]

use std::path::Path;

use serde::Serialize;
use serde_json::Value;

/// What every Spotify action answers in this build.
const NOT_IN_BUILD: &str = "Spotify isn't in this build";

pub struct SpotifyProfile;

impl SpotifyProfile {
    pub fn new(_dir: &Path) -> Self { Self }
}

#[derive(Serialize)]
pub struct ProfileStatus { configured: bool, linked: bool, pending: bool, error: Option<&'static str> }

#[tauri::command]
pub fn spotify_profile_status() -> ProfileStatus { ProfileStatus { configured: false, linked: false, pending: false, error: None } }

#[tauri::command]
pub async fn spotify_profile_link(client_id: String, playback: Option<bool>) -> Result<(), &'static str> {
    let _ = (client_id, playback);
    Err(NOT_IN_BUILD)
}

#[tauri::command]
pub fn spotify_profile_unlink() -> Result<(), &'static str> { Err(NOT_IN_BUILD) }

#[tauri::command]
pub async fn spotify_profile_browse(request: Value) -> Result<Value, &'static str> {
    let _ = request;
    Err(NOT_IN_BUILD)
}

#[tauri::command]
pub async fn spotify_profile_home(timezone: String) -> Result<Value, &'static str> {
    let _ = timezone;
    Err(NOT_IN_BUILD)
}

#[cfg(test)]
mod tests {
    #[test]
    fn nothing_is_linked() {
        let status = serde_json::to_value(super::spotify_profile_status()).unwrap();
        assert_eq!(status["linked"], false);
        assert_eq!(super::spotify_profile_unlink(), Err(super::NOT_IN_BUILD));
    }
}
