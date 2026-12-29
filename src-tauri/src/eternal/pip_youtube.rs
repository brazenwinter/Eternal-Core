//! Core 3.4.0 (his 3.3.0 tour, item 6): a podcast's video that YouTube wouldn't give to Core's own player (the no-account
//! look-up, `ytm_watch_stream`) used to open Core's YouTube page full screen, where neither B nor Home + Start did
//! anything. Now it plays in Core's signed-in YouTube page (the same profile as YouTube Music and Core's YouTube page,
//! youtube_tv.rs SHARED_PROFILE) drawn inside the small picture-in-picture window itself, as a webview of that window.
//!
//! The window stays picture in picture's: it never takes the focus, the controller stays with Core or the game, and B,
//! holding B, Home + Start and the big view work exactly as for any video (pipPlayer.ts / pip.rs), because the pad never
//! reaches this page. Play, pause, the 10 s skips and the volume are set on the page's own video. Full screen only when
//! he asks for it (the Player's Full screen, which opens Core's YouTube page as before). Core never reads the page's
//! sign-in; it only plays a video there. Every step runs on picture in picture's own worker (pip.rs `serial`).

use tauri::{AppHandle, Manager};

const CHILD: &str = "core-pip-youtube";
const TV_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Cobalt/27.lts.3.1040976-gold (unlike Gecko) v8/13.8.258.54-jit gles Starboard/18, Aster_TV_x8664_2026/1.0 (Aster, Windows) Aster/1.0";

pub(crate) fn video_id(id: &str) -> bool {
    id.len() == 11 && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

/// The TV page for one video.
pub(crate) fn page_for(id: &str) -> Option<String> {
    video_id(id).then(|| format!("https://www.youtube.com/tv#/watch?v={id}"))
}

/// The script that moves the page's video to `at` seconds once it plays (YouTube's own place wins when it is further).
pub(crate) fn seek_script(at: u32) -> String {
    format!("(()=>{{let n=0;const t=setInterval(()=>{{const v=document.querySelector('video');if(v&&v.readyState>0){{clearInterval(t);if(v.currentTime<{at}-5)v.currentTime={at};}}else if(++n>80)clearInterval(t);}},250)}})()")
}

/// A command for the page's video, as a script (None: not one of ours).
pub(crate) fn action_script(action: &str, by: Option<f64>, level: Option<f64>) -> Option<String> {
    let video = "const v=document.querySelector('video');if(!v)return;";
    match action {
        "play-pause" => Some(format!("(()=>{{{video}if(v.paused)v.play().catch(()=>{{}});else v.pause();}})()")),
        "pause" => Some(format!("(()=>{{{video}v.pause();}})()")),
        "seek" => {
            let by = by.filter(|value| value.is_finite() && value.abs() <= 3600.0)?;
            Some(format!("(()=>{{{video}v.currentTime=Math.max(0,v.currentTime+({by}));}})()"))
        }
        "volume" => {
            let level = level.filter(|value| value.is_finite())?.clamp(0.0, 100.0) / 100.0;
            Some(format!("(()=>{{{video}v.muted=false;v.volume={level:.2};}})()"))
        }
        _ => None,
    }
}

/// Opens the video in the picture-in-picture window (which must be open).
pub(crate) fn open(app: &AppHandle, id: &str, at: u32) -> Result<(), String> {
    use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
    use tauri::{WebviewUrl, Url};
    let url = page_for(id).and_then(|page| Url::parse(&page).ok()).ok_or("That isn't a YouTube video")?;
    let window = app.get_window(super::pip::LABEL).ok_or("The window isn't open")?;
    if let Some(view) = app.get_webview(CHILD) {
        view.navigate(url).map_err(|error| error.to_string())?;
        crate::log::info("[core:pip] YouTube page: the next video in the same window");
        return Ok(());
    }
    let size = window.inner_size().map_err(|error| error.to_string())?;
    let script = seek_script(at);
    let mut builder = WebviewBuilder::new(CHILD, WebviewUrl::External(url))
        .auto_resize()
        .focused(false)
        .user_agent(TV_AGENT)
        .data_directory(crate::paths::get().webview(super::youtube_tv::SHARED_PROFILE))
        .disable_drag_drop_handler()
        .devtools(false)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_page_load(move |view, page| {
            if page.event() != PageLoadEvent::Finished { return; }
            let host = page.url().host_str().unwrap_or_default().to_owned();
            if host != "www.youtube.com" && host != "youtube.com" { return; }
            if at > 5 { let _ = view.eval(&script); }
            let app = view.app_handle().clone();
            super::pip::reveal(&app, "Core's YouTube page is ready");
        });
    if let Some(args) = crate::login_window::browser_args(app) { builder = builder.additional_browser_args(args); }
    window.add_child(builder, tauri::PhysicalPosition::new(0, 0), size).map_err(|error| error.to_string())?;
    crate::log::info("[core:pip] a podcast's video plays in Core's signed-in YouTube page inside the small window");
    Ok(())
}

/// A command from the Player or the big view.
pub(crate) fn act(app: &AppHandle, action: &str, by: Option<f64>, level: Option<f64>) -> Result<(), String> {
    let script = action_script(action, by, level).ok_or("Not a video command")?;
    let Some(view) = app.get_webview(CHILD) else { return Ok(()) };
    view.eval(&script).map_err(|error| error.to_string())
}

/// Core 3.5.0 (his 3.4.0 tour 20: "its line stays at the start for YouTube"): where the page's video is, read from the page
/// itself. Only the video's time, length and whether it plays are read; nothing else of the page.
const TIME_SCRIPT: &str = "(()=>{const v=document.querySelector('video');return v?[v.currentTime||0,isFinite(v.duration)?v.duration:0,!v.paused]:null})()";

/// Pure: the page's answer as seconds in, length and playing (None: no video yet, or not an answer).
pub(crate) fn parse_time(answer: &str) -> Option<(f64, f64, bool)> {
    serde_json::from_str::<Option<(f64, f64, bool)>>(answer).ok().flatten()
        .filter(|(at, length, _)| at.is_finite() && length.is_finite() && *at >= 0.0 && *length >= 0.0)
}

/// The video's time in the page (seconds in, length, playing), within a second and a half.
pub(crate) async fn time(app: &AppHandle) -> Option<(f64, f64, bool)> {
    let view = app.get_webview(CHILD)?;
    let (send, mut answer) = tokio::sync::mpsc::channel::<String>(1);
    view.eval_with_callback(TIME_SCRIPT, move |text| { let _ = send.try_send(text); }).ok()?;
    let text = tokio::time::timeout(std::time::Duration::from_millis(1500), answer.recv()).await.ok()??;
    parse_time(&text)
}

/// The big view draws its row under the page: the page leaves `bottom` CSS pixels free at the window's foot (None: it
/// fills the window again).
pub(crate) fn fit(app: &AppHandle, bottom: Option<f64>) -> Result<(), String> {
    let (Some(window), Some(view)) = (app.get_window(super::pip::LABEL), app.get_webview(CHILD)) else { return Ok(()) };
    let size = window.inner_size().map_err(|error| error.to_string())?;
    let scale = window.scale_factor().unwrap_or(1.0);
    let free = bottom.filter(|value| value.is_finite() && *value > 0.0).map_or(0, |css| (css * scale).round() as u32);
    let height = size.height.saturating_sub(free.min(size.height / 2)).max(1);
    view.set_bounds(tauri::Rect { position: tauri::PhysicalPosition::new(0, 0).into(), size: tauri::PhysicalSize::new(size.width, height).into() })
        .map_err(|error| error.to_string())
}

/// Ends the page with the window (pip.rs `close`).
pub(crate) fn close(app: &AppHandle) {
    if let Some(view) = app.get_webview(CHILD) {
        let _ = view.close();
        crate::log::info("[core:pip] YouTube page closed with the window");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_real_video_id_makes_a_page_and_commands_stay_in_range() {
        assert_eq!(page_for("dQw4w9WgXcQ").as_deref(), Some("https://www.youtube.com/tv#/watch?v=dQw4w9WgXcQ"));
        assert!(page_for("dQw4w9WgXc").is_none());
        assert!(page_for("dQw4w9WgX\"Q").is_none());
        assert!(action_script("seek", Some(10.0), None).unwrap().contains("+(10)"));
        assert!(action_script("seek", Some(f64::NAN), None).is_none());
        assert!(action_script("volume", None, Some(250.0)).unwrap().contains("v.volume=1.00"));
        assert!(action_script("navigate", None, None).is_none());
        assert!(seek_script(120).contains("v.currentTime=120"));
    }

    #[test]
    fn the_page_time_reads_only_numbers() {
        assert_eq!(parse_time("[12.5,600,true]"), Some((12.5, 600.0, true)));
        assert_eq!(parse_time("null"), None);
        assert_eq!(parse_time("[-1,600,true]"), None);
        assert_eq!(parse_time("\"x\""), None);
        assert!(TIME_SCRIPT.contains("currentTime") && !TIME_SCRIPT.contains("cookie"));
    }
}
