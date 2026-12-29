use tauri::{AppHandle, Emitter};
#[cfg(windows)]
use tauri::Manager;

pub(crate) static SWITCH: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// A transient multiplier for an Aster player. The listener's saved volume stays independent.
#[tauri::command]
pub fn music_preview_gain(app: AppHandle, player: String, gain: f32) -> Result<(), &'static str> {
    if !gain.is_finite() || !(0.0..=1.0).contains(&gain) { return Err("Invalid value"); }
    #[cfg(windows)]
    match player.as_str() {
        "spotify" => {
            if let Some(spotify) = app.try_state::<crate::spotify_connect::SpotifyConnect>() { spotify.set_preview_gain(gain); }
        }
        "youtubeMusic" => {
            crate::eternal::ytm_player::page_gain(&app, f64::from(gain)); // Core 3.3.0 (P5): the page player fades too
            if let Some(youtube) = app.try_state::<crate::youtube_music::YouTubeMusic>() { youtube.set_preview_gain(gain)?; }
        }
        _ => return Err("Invalid value"),
    }
    #[cfg(not(windows))]
    let _ = (app, player);
    Ok(())
}

/// Core 3.4.0 (code check 45): async, the switch lock and the pauses off the main thread.
#[tauri::command]
pub async fn music_local_started(app: AppHandle) {
    let _ = tauri::async_runtime::spawn_blocking(move || music_local_started_now(app)).await;
}

fn music_local_started_now(app: AppHandle) {
    #[cfg(windows)]
    {
        let _switch = SWITCH.lock().unwrap();
        crate::youtube_music::pause_if_open(&app);
        pause_spotify(&app);
    }
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(windows)]
fn pause_spotify(app: &AppHandle) {
    if let Some(spotify) = app.try_state::<crate::spotify_connect::SpotifyConnect>() {
        spotify.yield_output();
    }
}

// Callers commit the transport transition while holding SWITCH.
#[cfg(windows)]
pub(crate) fn youtube_started(app: &AppHandle) {
    pause_spotify(app);
    let _ = app.emit_to("main", "aster:external-music-playing", "youtubeMusic");
}

#[cfg(all(windows, feature = "spotify"))]
pub(crate) fn spotify_started(app: &AppHandle) {
    crate::youtube_music::pause_if_open(app);
    let _ = app.emit_to("main", "aster:external-music-playing", "spotify");
}
