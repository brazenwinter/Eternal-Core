//! Core 3.4.0 (board M34Sharper): the picture in Core's players.
//!
//! Stremio: Anime4K's shaders (MIT, bloc97, mode A, six GLSL files in the installed folder Anime4K) for 1080p anime in
//! Core's mpv player; the front end picks what each film gets (src/eternal/streams/sharper.ts) and only asks here for
//! the files' full paths, which libmpv needs for glsl-shaders.
//!
//! YouTube (a trial, both switches off at first): HDR for ordinary video and a sharper picture, one WebGPU pass inside
//! Core's YouTube page (yt_picture.js, injected by site_viewer.rs). The page reports what the pass costs once a minute;
//! that report goes to the front end (event "core-yt-picture"), which logs it beside the game that is running.

use tauri::{AppHandle, Emitter, Manager};

/// Core's YouTube page (site_viewer.rs).
const YT_VIEW: &str = "youtube-site";

/// Only these names are ever looked up: nothing the page sends becomes a path of its own.
pub const ANIME4K: [&str; 6] = ["Anime4K_Clamp_Highlights.glsl", "Anime4K_Restore_CNN_VL.glsl", "Anime4K_Upscale_CNN_x2_VL.glsl",
    "Anime4K_AutoDownscalePre_x2.glsl", "Anime4K_AutoDownscalePre_x4.glsl", "Anime4K_Upscale_CNN_x2_M.glsl"];

/// Pure: the files asked for, in the asked order, kept only when they are Anime4K's own six.
pub fn known(files: &[String]) -> Vec<&'static str> {
    files.iter().filter_map(|file| ANIME4K.iter().copied().find(|name| *name == file)).collect()
}

/// Full paths of the asked shaders in Core's folder, in order. An error when any is missing, so the player falls back
/// to High instead of running half of Anime4K's chain.
#[tauri::command]
pub async fn sharper_shaders(app: AppHandle, files: Vec<String>) -> Result<Vec<String>, String> {
    let names = known(&files);
    if names.is_empty() || names.len() != files.len() { return Err("Not Anime4K's files".into()); }
    let folder = app.path().resource_dir().map_err(|error| error.to_string())?.join("Anime4K");
    tauri::async_runtime::spawn_blocking(move || {
        let mut paths = Vec::with_capacity(names.len());
        for name in names {
            let path = folder.join(name);
            if !path.is_file() { return Err(format!("{name} is missing")); }
            paths.push(path.to_string_lossy().into_owned());
        }
        crate::log::info(&format!("[core:picture] Anime4K's {} shaders are ready", paths.len()));
        Ok(paths)
    }).await.map_err(|error| error.to_string())?
}

/// Pure: the two YouTube switches from the settings value (absent or wrong: both off).
pub fn yt_switches(value: Option<&serde_json::Value>) -> (bool, bool) {
    let on = |key: &str| value.and_then(|value| value.get(key)).and_then(serde_json::Value::as_bool).unwrap_or(false);
    (on("hdr"), on("sharper"))
}

/// The page script with the switches as they are saved, so a page that loads with them on starts the pass at once.
pub(crate) fn yt_script(app: &AppHandle) -> String {
    let (hdr, sharper) = app.try_state::<crate::store::AppState>().and_then(|state| {
        let user = state.user.lock().ok()?;
        Some(yt_switches(user.settings.aster.as_ref().and_then(|aster| aster.get("coreYouTubePicture"))))
    }).unwrap_or((false, false));
    format!("({})({})", include_str!("yt_picture.js"), serde_json::json!({ "hdr": hdr, "sharper": sharper }))
}

/// Pure: a report from the page, kept only as plain numbers, flags and short words (nothing else from the page is passed on).
pub fn yt_report(text: &str) -> Option<serde_json::Value> {
    let body = text.strip_prefix("core-picture:")?;
    if body.len() > 2000 { return None; }
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    let mut out = serde_json::Map::new();
    for (key, item) in value.as_object()? {
        if !matches!(key.as_str(), "event" | "reason" | "frames" | "cpuMs" | "doneMs" | "dropped" | "size" | "out" | "hdr" | "sharper" | "source" | "timing") { continue; }
        let keep = match item {
            serde_json::Value::Bool(_) | serde_json::Value::Number(_) | serde_json::Value::Null => item.clone(),
            serde_json::Value::String(text) => serde_json::Value::String(text.chars().filter(|ch| ch.is_ascii_alphanumeric() || " -_.x:".contains(*ch)).take(100).collect()),
            _ => continue,
        };
        out.insert(key.clone(), keep);
    }
    out.contains_key("event").then_some(serde_json::Value::Object(out))
}

/// Listens for the page's reports and hands them to the front end.
#[cfg(windows)]
pub(crate) fn yt_attach(view: &tauri::Webview) {
    use webview2_com::{take_pwstr, WebMessageReceivedEventHandler};
    use windows::core::PWSTR;
    let app = view.app_handle().clone();
    let _ = view.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return; };
        let mut token = 0;
        let _ = core.add_WebMessageReceived(&WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()); };
            let mut raw = PWSTR::null();
            if args.TryGetWebMessageAsString(&mut raw).is_err() { return Ok(()); }
            if let Some(report) = yt_report(&take_pwstr(raw)) {
                let _ = app.emit_to("main", "core-yt-picture", report);
            }
            Ok(())
        })), &mut token);
    });
}

#[cfg(not(windows))]
pub(crate) fn yt_attach(_view: &tauri::Webview) {}

/// A switch changed in Settings: the open page follows at once (a page that isn't open reads it when it loads).
#[tauri::command]
pub async fn yt_picture_set(app: AppHandle, hdr: bool, sharper: bool) -> bool {
    let Some(view) = app.get_webview(YT_VIEW) else { return false; };
    crate::log::info(&format!("[core:yt-picture] HDR {}, Sharper {} (trial)", if hdr { "on" } else { "off" }, if sharper { "on" } else { "off" }));
    view.eval(format!("window.__corePicture && window.__corePicture.set({})", serde_json::json!({ "hdr": hdr, "sharper": sharper }))).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_anime4k_names_become_paths() {
        let asked = vec!["Anime4K_Clamp_Highlights.glsl".to_string(), "..\\..\\secret.txt".to_string()];
        assert_eq!(known(&asked), vec!["Anime4K_Clamp_Highlights.glsl"]);
        let all: Vec<String> = ANIME4K.iter().map(|name| name.to_string()).collect();
        assert_eq!(known(&all).len(), 6);
    }

    #[test]
    fn youtube_switches_start_off_and_reports_keep_only_numbers_and_words() {
        assert_eq!(yt_switches(None), (false, false));
        assert_eq!(yt_switches(Some(&serde_json::json!({ "hdr": true }))), (true, false));
        assert!(yt_report("other").is_none());
        let report = yt_report(r#"core-picture:{"event":"cost","cpuMs":0.4,"size":"1920x1080","url":"https://x","nested":{"a":1},"reason":"<b>bad</b>"}"#).unwrap();
        assert_eq!(report["event"], "cost");
        assert_eq!(report["cpuMs"], 0.4);
        assert!(report.get("url").is_none() && report.get("nested").is_none());
        assert_eq!(report["reason"], "bbadb");
        assert!(yt_report(r#"core-picture:{"cpuMs":1}"#).is_none());
    }
}
