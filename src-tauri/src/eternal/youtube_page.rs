//! Core 4.0.0 (drawings 43 and 45): Core's own scripts in its YouTube page (site_viewer.rs, YouTube's TV page).
//!
//! - `scripts`: the list of scripts the page gets, one line each, so other parts of Core add theirs with one line (room's
//!   night mode adds one here).
//! - SponsorBlock (yt_skip.js + sponsorblock.rs): the page says which video plays and how long it is; Core asks
//!   SponsorBlock with a scrap of the id's hash and hands the page the parts to skip. The page skips them by moving YouTube's
//!   own player on (a seek), shows a small notice of Core's own in a corner (A goes back, and that part then plays), and
//!   tells Core what it skipped. The player itself is never changed, hidden or separated from its sound.
//! - Where you left off: a video opened from Keep watching or Continue watching starts where he stopped. YouTube's own
//!   place wins when it is further on (the same rule as picture in picture's, pip_youtube.rs).
//!
//! Nothing here logs or forwards a video id or title: the front end hears only what was skipped and for how long, the
//! video's height and its length.

use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

const VIEW: &str = "youtube-site";
/// The next video to start at a place: (id, seconds), taken when that video starts.
static RESUME: Mutex<Option<(String, u32)>> = Mutex::new(None);

/// Core's scripts in its YouTube page, in order. One line per script, each owned by the part of Core that adds it.
pub(crate) fn scripts(app: &AppHandle) -> Vec<String> {
    vec![
        crate::eternal::sharper::yt_script(app), // Core 3.4.0 (M34Sharper): HDR and Sharper (now in the page's X sheet)
        skip_script(app), // Core 4.0.0 (M35Skip): sponsors skipped, Go back, where you left off
        crate::eternal::monitor_room::yt_night_script(app), // Core 4.0.0 (room, M40Night): night mode's compressor (only this visible page, never the hidden lists window)
    ]
}

fn skip_script(app: &AppHandle) -> String {
    let (skip, also) = crate::eternal::sponsorblock::saved_choice(app);
    format!("({})({})", include_str!("yt_skip.js"), serde_json::json!({ "on": skip || also }))
}

/// Hooks the page's messages (the HDR trial's reports and the skip messages).
pub(crate) fn attach(view: &tauri::Webview) {
    crate::eternal::sharper::yt_attach(view);
    attach_skip(view);
}

/// Pure: a message from the page, kept only when it is one of ours and only with plain numbers and short words.
#[derive(Debug, PartialEq)]
pub enum PageMessage { Video { id: String, duration: f64, height: u32 }, Skipped { category: String, seconds: f64 }, Back }

pub fn read_message(text: &str) -> Option<PageMessage> {
    let body = text.strip_prefix("core-skip:")?;
    if body.len() > 500 { return None; }
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    match value["event"].as_str()? {
        "video" => {
            let id = value["id"].as_str().filter(|id| crate::eternal::sponsorblock::video_id(id))?.to_owned();
            let duration = value["duration"].as_f64().filter(|d| d.is_finite() && *d > 0.0 && *d < 86_400.0)?;
            Some(PageMessage::Video { id, duration, height: value["height"].as_u64().unwrap_or(0).min(10_000) as u32 })
        }
        "skipped" => {
            let category = value["category"].as_str().filter(|c| crate::eternal::sponsorblock::CATEGORIES.contains(c))?.to_owned();
            let seconds = value["seconds"].as_f64().filter(|s| s.is_finite() && *s > 0.0 && *s < 86_400.0)?;
            Some(PageMessage::Skipped { category, seconds })
        }
        "back" => Some(PageMessage::Back),
        _ => None,
    }
}

fn handle(app: &AppHandle, message: PageMessage) {
    match message {
        PageMessage::Video { id, duration, height } => {
            let _ = app.emit_to("main", "core-youtube-page", serde_json::json!({ "event": "video", "height": height, "duration": duration }));
            let resume = RESUME.lock().ok().and_then(|mut slot| if slot.as_ref().is_some_and(|(want, _)| *want == id) { slot.take() } else { None });
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Some((_, at)) = resume {
                    if let Some(view) = app.get_webview(VIEW) { let _ = view.eval(format!("window.__coreSkip && window.__coreSkip.resume({at})")); }
                }
                let (skip, also) = crate::eternal::sponsorblock::saved_choice(&app);
                let found = crate::eternal::sponsorblock::segments(&id, duration, skip, also).await;
                let list = serde_json::to_string(&found).unwrap_or_else(|_| "[]".into());
                if let Some(view) = app.get_webview(VIEW) {
                    let _ = view.eval(format!("window.__coreSkip && window.__coreSkip.segments({}, {list})", serde_json::json!(id)));
                }
            });
        }
        PageMessage::Skipped { category, seconds } => {
            crate::log::info(&format!("[core:sponsorblock] skipped a {category} part ({} s)", seconds.round()));
            let _ = app.emit_to("main", "core-youtube-page", serde_json::json!({ "event": "skipped", "category": category, "seconds": seconds }));
        }
        PageMessage::Back => {
            crate::log::info("[core:sponsorblock] went back to a skipped part");
            let _ = app.emit_to("main", "core-youtube-page", serde_json::json!({ "event": "back" }));
        }
    }
}

#[cfg(windows)]
fn attach_skip(view: &tauri::Webview) {
    use webview2_com::{take_pwstr, WebMessageReceivedEventHandler};
    use windows::core::PWSTR;
    let app = view.app_handle().clone();
    let _ = view.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return; };
        let mut token = 0;
        let _ = core.add_WebMessageReceived(&WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()); };
            let mut source = PWSTR::null();
            if args.Source(&mut source).is_err() { return Ok(()); }
            let from_youtube = tauri::Url::parse(&take_pwstr(source)).is_ok_and(|url| url.scheme() == "https"
                && matches!(url.host_str(), Some("www.youtube.com" | "youtube.com")));
            if !from_youtube { return Ok(()); }
            let mut raw = PWSTR::null();
            if args.TryGetWebMessageAsString(&mut raw).is_err() { return Ok(()); }
            if let Some(message) = read_message(&take_pwstr(raw)) { handle(&app, message); }
            Ok(())
        })), &mut token);
    });
}

#[cfg(not(windows))]
fn attach_skip(_view: &tauri::Webview) {}

/// The next time this video starts on Core's YouTube page, it starts at `at` seconds (unless YouTube's own place is further).
#[tauri::command]
pub fn youtube_resume_next(id: String, at: u32) -> bool {
    if !crate::eternal::sponsorblock::video_id(&id) || at < 10 { return false; }
    RESUME.lock().map(|mut slot| *slot = Some((id, at))).is_ok()
}

/// The skip settings changed: the open page asks again for the video it shows (a page that isn't open reads them when
/// its next video starts).
#[tauri::command]
pub fn youtube_skip_refresh(app: AppHandle, on: bool) -> bool {
    let Some(view) = app.get_webview(VIEW) else { return false; };
    view.eval(format!("window.__coreSkip && window.__coreSkip.set({{ on: {on} }})")).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_messages_keep_only_plain_values() {
        assert_eq!(read_message(r#"core-skip:{"event":"video","id":"AAAAAAAAAAA","duration":600.5,"height":1080}"#),
            Some(PageMessage::Video { id: "AAAAAAAAAAA".into(), duration: 600.5, height: 1080 }));
        assert_eq!(read_message(r#"core-skip:{"event":"skipped","category":"sponsor","seconds":67}"#),
            Some(PageMessage::Skipped { category: "sponsor".into(), seconds: 67.0 }));
        assert_eq!(read_message(r#"core-skip:{"event":"back"}"#), Some(PageMessage::Back));
        assert!(read_message(r#"core-skip:{"event":"video","id":"../etc","duration":10}"#).is_none());
        assert!(read_message(r#"core-skip:{"event":"skipped","category":"<b>","seconds":3}"#).is_none());
        assert!(read_message(r#"core-picture:{"event":"cost"}"#).is_none());
    }

    #[test]
    fn the_skip_message_never_forwards_the_video() {
        let code = include_str!("youtube_page.rs");
        let code = code.split("#[cfg(test)]").next().unwrap();
        let emits: Vec<&str> = code.lines().filter(|line| line.contains("emit_to(")).collect();
        assert_eq!(emits.len(), 3);
        assert!(emits.iter().all(|line| !line.contains("\"id\"") && !line.contains("title")));
        assert!(!code.contains("{id}"), "no id in a log line");
    }

    #[test]
    fn resume_only_for_real_ids_and_real_places() {
        assert!(!youtube_resume_next("nope".into(), 120));
        assert!(!youtube_resume_next("AAAAAAAAAAA".into(), 3));
        assert!(youtube_resume_next("AAAAAAAAAAA".into(), 420));
    }
}
