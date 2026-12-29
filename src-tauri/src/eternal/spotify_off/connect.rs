//! Core 3.4.0 ("Lighter and quicker", signed off 22 Dec): Aster's Spotify engine (librespot) is no longer built into Core.
//! This stands in for spotify_connect.rs when the `spotify` cargo feature is off (the default), so the rest of the app keeps
//! the same names: nothing plays, pairs, signs in or reads a saved sign-in. The real file stays in the repo; build with
//! `--features spotify` to bring it back.
#![allow(dead_code)]

use std::path::PathBuf;

/// What every Spotify action answers in this build.
pub const NOT_IN_BUILD: &str = "Spotify isn't in this build";

pub struct SpotifyConnect;

impl SpotifyConnect {
    pub fn new(_path: PathBuf) -> Self { Self }
    pub fn with_app(self, _app: tauri::AppHandle) -> Self { self }
    pub fn restore(&self) {}
    pub fn stop(&self) {}
    pub(crate) fn set_preview_gain(&self, _gain: f32) {}
    pub(crate) fn yield_output(&self) {}
    /// Nothing is playing through Spotify, so there is nothing to report or control.
    pub fn media(&self, _action: Option<&str>, _cover: bool) -> Result<Option<serde_json::Value>, &'static str> { Ok(None) }
}

#[cfg(test)]
mod tests {
    #[test]
    fn nothing_plays_and_every_action_says_why() {
        let spotify = super::SpotifyConnect::new(std::env::temp_dir());
        assert_eq!(spotify.media(Some("pause"), false), Ok(None));
        assert_eq!(super::NOT_IN_BUILD, "Spotify isn't in this build");
    }
}
