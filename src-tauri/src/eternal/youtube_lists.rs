//! Core 4.0.0 (drawing 43 M35YouTube): the lists on Core's own YouTube page, read from YouTube's own signed-in pages.
//!
//! Where they come from: a hidden window ("youtube-lists-core") in the browser profile Core's YouTube page and YouTube
//! Music already share (youtube_tv.rs SHARED_PROFILE), so it is signed in exactly as Core is today. It opens YouTube's
//! own pages, one at a time (your history for Keep watching, the subscriptions feed, Watch later, and a search page when
//! Search asks), and reads what each page itself was given to show (`ytInitialData`). Nothing reads, copies, logs or
//! passes on a cookie or token: the sign-in never leaves the browser profile, and no request is made outside YouTube's
//! own page. Every video in the window is paused and muted the moment it could play, so there is never a hidden player.
//! The window is closed again as soon as a read is done.
//!
//! What is kept: the trimmed lists (id, title, channel, length, when, how far watched, picture), in memory only, for this
//! run, refreshed at most every five minutes; nothing is written to disk (YouTube's terms allow 30 days at most, Core
//! keeps none). The log gets counts only, never a title, an id or anything from his history.
//!
//! X on a video saves it to Watch later or tells YouTube it isn't of interest, through YouTube's own page in the same
//! window, with the command YouTube's own menu for that video carries (kept in memory only, never logged).

use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const LABEL: &str = "youtube-lists-core";
const KEEP: Duration = Duration::from_secs(300);
const MAX_ITEMS: usize = 40;

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Video {
    pub id: String,
    pub title: String,
    pub channel: String,
    /// Length in seconds (0 when the page didn't say, as for a live stream).
    pub seconds: u32,
    /// "5 hours ago", as YouTube's page words it.
    pub published: String,
    /// How far he got, 0..1, when YouTube shows it.
    pub progress: Option<f64>,
    pub thumb: Option<String>,
    /// The history page's day heading ("Today", "Yesterday", "Monday"), for Keep watching's order.
    pub section: String,
}

/// The two commands YouTube's own menu carries for a video (never sent to the front end, never logged).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Commands { pub later: Option<Value>, pub not_interested: Option<Value> }

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind { History, Subscriptions, Later, Search }

pub fn page_for(kind: Kind, query: &str) -> String {
    match kind {
        Kind::History => "https://www.youtube.com/feed/history".into(),
        Kind::Subscriptions => "https://www.youtube.com/feed/subscriptions".into(),
        Kind::Later => "https://www.youtube.com/playlist?list=WL".into(),
        Kind::Search => {
            let mut url = reqwest::Url::parse("https://www.youtube.com/results").expect("YouTube's search page");
            url.query_pairs_mut().append_pair("search_query", query.trim());
            url.to_string()
        }
    }
}

// ---- Pure: reading a page's data ----

fn text(value: &Value) -> String {
    if let Some(simple) = value.get("simpleText").and_then(Value::as_str) { return simple.trim().to_owned(); }
    if let Some(content) = value.get("content").and_then(Value::as_str) { return content.trim().to_owned(); }
    if let Some(runs) = value.get("runs").and_then(Value::as_array) {
        return runs.iter().filter_map(|run| run.get("text").and_then(Value::as_str)).collect::<String>().trim().to_owned();
    }
    value.as_str().map(|text| text.trim().to_owned()).unwrap_or_default()
}

fn clip(text: String, size: usize) -> String { text.chars().take(size).collect() }

/// "12:36" or "1:02:03" in seconds.
pub fn clock_seconds(text: &str) -> u32 {
    let parts: Vec<&str> = text.trim().split(':').collect();
    if parts.len() < 2 || parts.len() > 3 { return 0; }
    parts.iter().try_fold(0u32, |sum, part| part.trim().parse::<u32>().ok().map(|n| sum * 60 + n)).unwrap_or(0)
}

fn id_ok(id: &str) -> bool { crate::eternal::sponsorblock::video_id(id) }

/// The sharpest picture, kept only from YouTube's own picture server.
fn best_picture(list: Option<&Value>) -> Option<String> {
    let list = list?.as_array()?;
    list.iter().filter_map(|item| {
        let url = item.get("url")?.as_str()?;
        let ok = reqwest::Url::parse(url).ok().is_some_and(|parsed| parsed.scheme() == "https"
            && parsed.host_str().is_some_and(|host| host == "i.ytimg.com" || host.ends_with(".ytimg.com")));
        ok.then(|| (item.get("width").and_then(Value::as_u64).unwrap_or(0), url))
    }).max_by_key(|(width, _)| *width).map(|(_, url)| clip(url.to_owned(), 600))
}

/// Depth-first search for the first object holding `key`.
fn find<'a>(value: &'a Value, key: &str) -> Option<&'a Value> {
    match value {
        Value::Object(map) => map.get(key).or_else(|| map.values().find_map(|item| find(item, key))),
        Value::Array(list) => list.iter().find_map(|item| find(item, key)),
        _ => None,
    }
}

/// The command YouTube's menu uses to add this video to Watch later (the object holding `playlistEditEndpoint`).
fn later_command(value: &Value, id: &str) -> Option<Value> {
    match value {
        Value::Object(map) => {
            if let Some(edit) = map.get("playlistEditEndpoint") {
                let adds = edit["actions"].as_array().is_some_and(|actions| actions.iter().any(|action|
                    action["addedVideoId"].as_str() == Some(id) && action["action"].as_str() == Some("ACTION_ADD_VIDEO")));
                if edit["playlistId"].as_str() == Some("WL") && adds { return Some(value.clone()); }
            }
            map.values().find_map(|item| later_command(item, id))
        }
        Value::Array(list) => list.iter().find_map(|item| later_command(item, id)),
        _ => None,
    }
}

/// The command under YouTube's own "Not interested" item (a menu entry whose words are those, holding a feedback endpoint).
fn not_interested_command(value: &Value) -> Option<Value> {
    fn holder(value: &Value) -> Option<Value> {
        match value {
            Value::Object(map) => if map.contains_key("feedbackEndpoint") { Some(value.clone()) } else { map.values().find_map(holder) },
            Value::Array(list) => list.iter().find_map(holder),
            _ => None,
        }
    }
    match value {
        Value::Object(map) => {
            let words = ["text", "title"].iter().filter_map(|key| map.get(*key)).map(text).find(|words| !words.is_empty());
            if words.is_some_and(|words| words.eq_ignore_ascii_case("not interested")) {
                if let Some(command) = holder(value) { return Some(command); }
            }
            map.values().find_map(not_interested_command)
        }
        Value::Array(list) => list.iter().find_map(not_interested_command),
        _ => None,
    }
}

fn published_of(parts: &[String]) -> String {
    parts.iter().rev().find(|part| part.contains("ago") || part.starts_with("Streamed") || part.starts_with("Premiered"))
        .or_else(|| parts.last()).cloned().unwrap_or_default()
}

/// A classic renderer (videoRenderer, gridVideoRenderer, playlistVideoRenderer, compactVideoRenderer).
fn classic(r: &Value, section: &str) -> Option<(Video, Commands)> {
    let id = r["videoId"].as_str().filter(|id| id_ok(id))?.to_owned();
    if r.get("upcomingEventData").is_some() { return None; }
    let title = clip(text(&r["title"]), 200);
    if title.is_empty() { return None; }
    let channel = [&r["ownerText"], &r["shortBylineText"], &r["longBylineText"]].iter().map(|value| text(value)).find(|words| !words.is_empty()).unwrap_or_default();
    let mut seconds = r["lengthSeconds"].as_str().and_then(|n| n.parse().ok()).or_else(|| r["lengthSeconds"].as_u64().map(|n| n as u32)).unwrap_or(0);
    if seconds == 0 { seconds = clock_seconds(&text(&r["lengthText"])); }
    let overlays = r["thumbnailOverlays"].as_array().cloned().unwrap_or_default();
    if seconds == 0 {
        seconds = overlays.iter().map(|overlay| clock_seconds(&text(&overlay["thumbnailOverlayTimeStatusRenderer"]["text"]))).find(|n| *n > 0).unwrap_or(0);
    }
    let progress = overlays.iter().find_map(|overlay| overlay["thumbnailOverlayResumePlaybackRenderer"]["percentDurationWatched"].as_f64())
        .map(|percent| (percent / 100.0).clamp(0.0, 1.0));
    let mut published = text(&r["publishedTimeText"]);
    if published.is_empty() {
        let parts: Vec<String> = r["videoInfo"]["runs"].as_array().into_iter().flatten().map(text).filter(|part| !part.is_empty() && part != "•").collect();
        published = published_of(&parts);
    }
    let commands = Commands { later: later_command(&r["menu"], &id), not_interested: not_interested_command(&r["menu"]) };
    Some((Video { id, title, channel: clip(channel, 120), seconds, published: clip(published, 60), progress, thumb: best_picture(r["thumbnail"].get("thumbnails")), section: section.to_owned() }, commands))
}

/// YouTube's newer card (lockupViewModel).
fn lockup(l: &Value, section: &str) -> Option<(Video, Commands)> {
    if l["contentType"].as_str().is_some_and(|kind| kind != "LOCKUP_CONTENT_TYPE_VIDEO") { return None; }
    let id = l["contentId"].as_str().filter(|id| id_ok(id))?.to_owned();
    let meta = &l["metadata"]["lockupMetadataViewModel"];
    let title = clip(text(&meta["title"]), 200);
    if title.is_empty() { return None; }
    let rows: Vec<Vec<String>> = meta["metadata"]["contentMetadataViewModel"]["metadataRows"].as_array().into_iter().flatten()
        .map(|row| row["metadataParts"].as_array().into_iter().flatten().map(|part| text(&part["text"])).filter(|part| !part.is_empty()).collect()).collect();
    let channel = rows.first().and_then(|row| row.first()).cloned().unwrap_or_default();
    let rest: Vec<String> = rows.iter().skip(1).flatten().cloned().collect();
    let image = &l["contentImage"];
    let seconds = find(image, "thumbnailBadgeViewModel").map(|badge| clock_seconds(&text(&badge["text"]))).unwrap_or(0);
    let progress = find(image, "thumbnailOverlayProgressBarViewModel").and_then(|bar| bar["startPercent"].as_f64()).map(|percent| (percent / 100.0).clamp(0.0, 1.0));
    let thumb = find(image, "thumbnailViewModel").and_then(|view| best_picture(view["image"].get("sources")));
    let commands = Commands { later: later_command(l, &id), not_interested: not_interested_command(l) };
    Some((Video { id, title, channel: clip(channel, 120), seconds, published: clip(published_of(&rest), 60), progress, thumb, section: section.to_owned() }, commands))
}

/// Every video a page's data shows, in page order, once each; Shorts, ads, playlists and channels left out.
pub fn videos(data: &Value) -> Vec<(Video, Commands)> {
    fn walk(value: &Value, section: &str, out: &mut Vec<(Video, Commands)>) {
        match value {
            Value::Object(map) => {
                for (key, item) in map {
                    match key.as_str() {
                        "videoRenderer" | "gridVideoRenderer" | "playlistVideoRenderer" | "compactVideoRenderer" => { if let Some(found) = classic(item, section) { out.push(found); } }
                        "lockupViewModel" => { if let Some(found) = lockup(item, section) { out.push(found); } }
                        "reelItemRenderer" | "shortsLockupViewModel" | "reelShelfRenderer" | "adSlotRenderer" | "promotedSparklesWebRenderer" | "searchPyvRenderer" => {}
                        "itemSectionRenderer" => {
                            let heading = text(&item["header"]["itemSectionHeaderRenderer"]["title"]);
                            walk(item, if heading.is_empty() { section } else { &heading }, out);
                        }
                        _ => walk(item, section, out),
                    }
                }
            }
            Value::Array(list) => for item in list { walk(item, section, out) },
            _ => {}
        }
    }
    let mut out = Vec::new();
    walk(data, "", &mut out);
    let mut seen = std::collections::HashSet::new();
    out.retain(|(video, _)| seen.insert(video.id.clone()));
    out
}

/// Keep watching: what he started and didn't finish (a minute long at least), in the history's own order.
pub fn keep_watching(history: Vec<(Video, Commands)>) -> Vec<(Video, Commands)> {
    history.into_iter().filter(|(video, _)| video.seconds >= 60 && video.progress.is_some_and(|p| p > 0.02 && p < 0.95)).take(MAX_ITEMS).collect()
}

// ---- The hidden window ----

static LOCK: Mutex<()> = Mutex::new(());
static COMMANDS: LazyLock<Mutex<HashMap<String, Commands>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static READ: LazyLock<Mutex<HashMap<String, (Instant, Value)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// Only YouTube's own pages (and Google's consent and passive sign-in check) ever load in the window.
fn allowed(url: &tauri::Url) -> bool {
    url.scheme() == "https" && matches!(url.host_str(), Some("www.youtube.com" | "youtube.com" | "consent.youtube.com" | "consent.google.com" | "accounts.youtube.com"))
        || url.as_str() == "about:blank"
}

/// Pauses and mutes any video the moment it could play: this window never plays anything.
const QUIET: &str = "(()=>{const q=(v)=>{try{v.muted=true;v.pause();}catch{}};document.addEventListener('play',(e)=>q(e.target),true);\
document.addEventListener('loadeddata',(e)=>{if(e.target&&e.target.tagName==='VIDEO')q(e.target);},true);})()";

fn window(app: &AppHandle, first: &str) -> Option<WebviewWindow> {
    if let Some(window) = app.get_webview_window(LABEL) { return Some(window); }
    crate::eternal::window_lookup::main_window(app)?;
    let profile = crate::paths::get().webview(crate::eternal::youtube_tv::SHARED_PROFILE);
    std::fs::create_dir_all(&profile).ok()?;
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(first.parse().ok()?));
    // The same process options as the other windows on this profile, or WebView2 refuses a second environment.
    let builder = match crate::login_window::browser_args(app) { Some(args) => builder.additional_browser_args(args), None => builder };
    let window = builder.title("YouTube · Core").data_directory(profile).inner_size(1280.0, 800.0)
        .visible(false).focused(false).skip_taskbar(true).decorations(false).shadow(false).position(-32000.0, -32000.0).devtools(false)
        .initialization_script(QUIET)
        .on_navigation(allowed)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build().map_err(|error| crate::log::warn(&format!("[core:youtube] list window: {error}"))).ok()?;
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW};
        unsafe {
            let style = GetWindowLongPtrW(hwnd.0, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd.0, GWL_EXSTYLE, (style & !(WS_EX_APPWINDOW as isize)) | (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) as isize);
        }
    }
    Some(window)
}

/// What the page at `url` was given to show, once it has loaded (20 s at most). Blocking.
fn read_page(window: &WebviewWindow, url: &str) -> Result<(bool, Value), String> {
    let target = reqwest::Url::parse(url).map_err(|_| "address")?;
    if window.url().ok().as_ref().map(|now| now.as_str()) != Some(url) { window.navigate(target.clone()).map_err(|_| "navigate")?; }
    let want = format!("{}{}", target.path(), target.query().map(|query| format!("?{query}")).unwrap_or_default());
    let probe = format!("(()=>{{const here=location.pathname+location.search;if(here!=={}||document.readyState==='loading')return null;\
const d=window.ytInitialData;if(!d)return null;let s=0;try{{s=JSON.stringify(d).length;}}catch{{return {{bad:true}};}}\
return s>8000000?{{bad:true}}:{{signedIn:window.ytcfg?.get?.('LOGGED_IN')===true,data:d}};}})()", serde_json::to_string(&want).map_err(|_| "address")?);
    let until = Instant::now() + Duration::from_secs(20);
    std::thread::sleep(Duration::from_millis(600));
    while Instant::now() < until {
        if let Some(answer) = crate::eternal::ytm_page::evaluate(window, &probe).filter(|value| !value.is_null()) {
            if answer.get("bad").is_some() { return Err("page too large".into()); }
            return Ok((answer["signedIn"].as_bool().unwrap_or(false), answer["data"].clone()));
        }
        std::thread::sleep(Duration::from_millis(400));
    }
    Err("page didn't load".into())
}

fn remember(found: &[(Video, Commands)]) {
    if let Ok(mut map) = COMMANDS.lock() {
        if map.len() > 3000 { map.clear(); }
        for (video, commands) in found { map.insert(video.id.clone(), commands.clone()); }
    }
}

fn trimmed(found: Vec<(Video, Commands)>) -> Vec<Video> {
    remember(&found);
    found.into_iter().take(MAX_ITEMS).map(|(video, _)| video).collect()
}

fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) { let _ = window.close(); }
}

fn read_lists(app: &AppHandle, fresh: bool) -> Value {
    let Ok(_one) = LOCK.lock() else { return json!({ "error": "busy" }); };
    if !fresh {
        if let Some((at, value)) = READ.lock().ok().and_then(|read| read.get("lists").cloned()) { if at.elapsed() < KEEP { return value; } }
    }
    let began = Instant::now();
    let Some(window) = window(app, &page_for(Kind::History, "")) else { return json!({ "error": "window" }); };
    let mut signed_in = false;
    let mut missing = Vec::new();
    let mut lists = serde_json::Map::new();
    for (name, kind) in [("keep", Kind::History), ("subscriptions", Kind::Subscriptions), ("later", Kind::Later)] {
        match read_page(&window, &page_for(kind, "")) {
            Ok((signed, data)) => {
                signed_in |= signed;
                let found = videos(&data);
                let found = if kind == Kind::History { keep_watching(found) } else { found };
                lists.insert(name.into(), json!(trimmed(found)));
            }
            Err(why) => { missing.push(name); crate::log::warn(&format!("[core:youtube] {name} couldn't be read ({why})")); }
        }
    }
    close(app);
    let count = |name: &str| lists.get(name).and_then(Value::as_array).map_or(0, Vec::len);
    crate::log::info(&format!("[core:youtube] lists read in {} ms: keep watching {}, subscriptions {}, watch later {}{}", began.elapsed().as_millis(),
        count("keep"), count("subscriptions"), count("later"), if signed_in { "" } else { " (not signed in)" }));
    let value = json!({ "signedIn": signed_in, "lists": lists, "missing": missing });
    if missing.len() < 3 { if let Ok(mut read) = READ.lock() { read.insert("lists".into(), (Instant::now(), value.clone())); } }
    value
}

/// Keep watching, New from your subscriptions and Watch later, read from YouTube's own pages (see the top of this file).
#[tauri::command]
pub async fn youtube_lists(app: AppHandle, fresh: Option<bool>) -> Value {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || read_lists(&app2, fresh.unwrap_or(false))).await.unwrap_or_else(|_| json!({ "error": "stopped" }))
}

/// Videos YouTube's own search page finds for `query` (Core's search, its YouTube tab and row).
#[tauri::command]
pub async fn youtube_search(app: AppHandle, query: String) -> Result<Vec<Video>, String> {
    let query: String = query.trim().chars().take(100).collect();
    if query.chars().count() < 2 { return Ok(Vec::new()); }
    tauri::async_runtime::spawn_blocking(move || {
        let _one = LOCK.lock().map_err(|_| "busy")?;
        let window = window(&app, &page_for(Kind::Search, &query)).ok_or("window")?;
        let result = read_page(&window, &page_for(Kind::Search, &query));
        close(&app);
        let (_, data) = result?;
        let found = trimmed(videos(&data));
        crate::log::info(&format!("[core:youtube] search found {} video(s)", found.len()));
        Ok(found.into_iter().take(24).collect())
    }).await.map_err(|_| "stopped".to_string())?
}

/// Pure: the command to send for `action` on `id`: YouTube's own when its menu gave one; for Watch later, the same
/// request YouTube's menu makes when none was given.
pub fn command_for(action: &str, id: &str, known: Option<&Commands>) -> Option<Value> {
    match action {
        "later" => known.and_then(|commands| commands.later.clone()).or_else(|| Some(json!({
            "commandMetadata": { "webCommandMetadata": { "sendPost": true, "apiUrl": "/youtubei/v1/browse/edit_playlist" } },
            "playlistEditEndpoint": { "playlistId": "WL", "actions": [{ "addedVideoId": id, "action": "ACTION_ADD_VIDEO" }] } }))),
        "notInterested" => known.and_then(|commands| commands.not_interested.clone()),
        _ => None,
    }
}

const SEND: &str = "((cmd)=>{const app=document.querySelector('ytd-app');if(!app)return 'no-app';\
try{if(typeof app.resolveCommand==='function'){app.resolveCommand(cmd);return 'sent';}}catch{}\
app.dispatchEvent(new CustomEvent('yt-action',{bubbles:true,composed:true,detail:{actionName:'yt-service-request',optionalAction:false,args:[app,cmd],returnValue:[]}}));return 'sent';})";

/// X on a video: "later" (save to Watch later) or "notInterested". Answers "saved", "sent", "kept" (Core only hides it:
/// YouTube's menu offered no "Not interested" for it) or an error.
#[tauri::command]
pub async fn youtube_list_act(app: AppHandle, id: String, action: String) -> Result<String, String> {
    if !id_ok(&id) || !matches!(action.as_str(), "later" | "notInterested") { return Err("not a video".into()); }
    let known = COMMANDS.lock().ok().and_then(|map| map.get(&id).cloned());
    let Some(command) = command_for(&action, &id, known.as_ref()) else { return Ok("kept".into()); };
    tauri::async_runtime::spawn_blocking(move || {
        let _one = LOCK.lock().map_err(|_| "busy")?;
        let later_page = page_for(Kind::Later, "");
        let window = window(&app, &later_page).ok_or("window")?;
        let outcome = (|| {
            read_page(&window, &later_page)?;
            let sent = crate::eternal::ytm_page::evaluate(&window, &format!("{SEND}({command})")).and_then(|value| value.as_str().map(str::to_owned));
            if sent.as_deref() != Some("sent") { return Err("YouTube's page didn't take it".to_string()); }
            if action != "later" { return Ok("sent".to_string()); }
            std::thread::sleep(Duration::from_millis(2500));
            let _ = window.navigate("about:blank".parse().map_err(|_| "address")?);
            std::thread::sleep(Duration::from_millis(300));
            let (_, data) = read_page(&window, &later_page)?;
            Ok(if videos(&data).iter().any(|(video, _)| video.id == id) { "saved" } else { "unconfirmed" }.to_string())
        })();
        close(&app);
        if let Ok(mut read) = READ.lock() { read.clear(); }
        crate::log::info(&format!("[core:youtube] {} {}", if action == "later" { "watch later" } else { "not interested" },
            outcome.as_deref().unwrap_or("failed")));
        outcome
    }).await.map_err(|_| "stopped".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A page's data built here, in the shapes YouTube uses (nothing from anyone's account).
    fn sample() -> Value {
        // Parsed from text: the json! macro runs out of recursion this deep.
        serde_json::from_str(r#"{ "contents": { "twoColumnBrowseResultsRenderer": { "tabs": [{ "tabRenderer": { "content": { "sectionListRenderer": { "contents": [
            { "itemSectionRenderer": { "header": { "itemSectionHeaderRenderer": { "title": { "simpleText": "Today" } } }, "contents": [
                { "videoRenderer": { "videoId": "AAAAAAAAAAA", "title": { "runs": [{ "text": "Three days by tram" }] },
                    "ownerText": { "runs": [{ "text": "Slow Miles" }] }, "lengthText": { "simpleText": "31:05" },
                    "publishedTimeText": { "simpleText": "Yesterday" },
                    "thumbnail": { "thumbnails": [{ "url": "https://i.ytimg.com/vi/AAAAAAAAAAA/default.jpg", "width": 120 }, { "url": "https://i.ytimg.com/vi/AAAAAAAAAAA/hq720.jpg", "width": 720 }, { "url": "https://evil.example/x.jpg", "width": 9999 }] },
                    "thumbnailOverlays": [{ "thumbnailOverlayResumePlaybackRenderer": { "percentDurationWatched": 75 } }],
                    "menu": { "menuRenderer": { "items": [
                        { "menuServiceItemRenderer": { "text": { "runs": [{ "text": "Save to Watch later" }] }, "serviceEndpoint": { "clickTrackingParams": "c1",
                            "playlistEditEndpoint": { "playlistId": "WL", "actions": [{ "addedVideoId": "AAAAAAAAAAA", "action": "ACTION_ADD_VIDEO" }] } } } },
                        { "menuServiceItemRenderer": { "text": { "runs": [{ "text": "Not interested" }] }, "serviceEndpoint": { "clickTrackingParams": "c2",
                            "feedbackEndpoint": { "feedbackToken": "tok" } } } }] } } } },
                { "reelItemRenderer": { "videoId": "SSSSSSSSSSS", "headline": { "simpleText": "A short" } } },
                { "videoRenderer": { "videoId": "BBBBBBBBBBB", "title": { "simpleText": "Finished one" }, "lengthText": { "simpleText": "10:00" },
                    "thumbnailOverlays": [{ "thumbnailOverlayResumePlaybackRenderer": { "percentDurationWatched": 100 } }] } }
            ] } },
            { "itemSectionRenderer": { "header": { "itemSectionHeaderRenderer": { "title": { "simpleText": "Monday" } } }, "contents": [
                { "lockupViewModel": { "contentId": "CCCCCCCCCCC", "contentType": "LOCKUP_CONTENT_TYPE_VIDEO",
                    "contentImage": { "thumbnailViewModel": { "image": { "sources": [{ "url": "https://i.ytimg.com/vi/CCCCCCCCCCC/hqdefault.jpg", "width": 480 }] },
                        "overlays": [{ "thumbnailOverlayBadgeViewModel": { "thumbnailBadges": [{ "thumbnailBadgeViewModel": { "text": "1:02:03" } }] } },
                            { "thumbnailBottomOverlayViewModel": { "progressBar": { "thumbnailOverlayProgressBarViewModel": { "startPercent": 40 } } } }] } },
                    "metadata": { "lockupMetadataViewModel": { "title": { "content": "Night train to the north" },
                        "metadata": { "contentMetadataViewModel": { "metadataRows": [
                            { "metadataParts": [{ "text": { "content": "Slow Miles" } }] },
                            { "metadataParts": [{ "text": { "content": "1.2M views" } }, { "text": { "content": "3 days ago" } }] }] } } } } } },
                { "lockupViewModel": { "contentId": "PLAYLIST123", "contentType": "LOCKUP_CONTENT_TYPE_PLAYLIST" } },
                { "adSlotRenderer": { "videoRenderer": { "videoId": "DDDDDDDDDDD", "title": { "simpleText": "An ad" } } } }
            ] } }
        ] } } } }] } } }"#).expect("sample")
    }

    #[test]
    fn reads_both_card_shapes_and_leaves_out_shorts_ads_and_playlists() {
        let found = videos(&sample());
        let ids: Vec<&str> = found.iter().map(|(video, _)| video.id.as_str()).collect();
        assert_eq!(ids, vec!["AAAAAAAAAAA", "BBBBBBBBBBB", "CCCCCCCCCCC"]);
        let (first, commands) = &found[0];
        assert_eq!(first.title, "Three days by tram");
        assert_eq!(first.channel, "Slow Miles");
        assert_eq!(first.seconds, 31 * 60 + 5);
        assert_eq!(first.progress, Some(0.75));
        assert_eq!(first.section, "Today");
        assert_eq!(first.thumb.as_deref(), Some("https://i.ytimg.com/vi/AAAAAAAAAAA/hq720.jpg"), "only YouTube's picture server");
        assert!(commands.later.as_ref().is_some_and(|command| command["clickTrackingParams"] == "c1"));
        assert!(commands.not_interested.as_ref().is_some_and(|command| command["feedbackEndpoint"]["feedbackToken"] == "tok"));
        let (third, _) = &found[2];
        assert_eq!((third.title.as_str(), third.channel.as_str(), third.published.as_str()), ("Night train to the north", "Slow Miles", "3 days ago"));
        assert_eq!(third.seconds, 3723);
        assert_eq!(third.progress, Some(0.4));
        assert_eq!(third.section, "Monday");
    }

    #[test]
    fn keep_watching_is_what_he_started_and_did_not_finish() {
        let kept = keep_watching(videos(&sample()));
        let ids: Vec<&str> = kept.iter().map(|(video, _)| video.id.as_str()).collect();
        assert_eq!(ids, vec!["AAAAAAAAAAA", "CCCCCCCCCCC"]);
    }

    #[test]
    fn pages_and_commands() {
        assert_eq!(page_for(Kind::Later, ""), "https://www.youtube.com/playlist?list=WL");
        assert_eq!(page_for(Kind::Search, "deep sea"), "https://www.youtube.com/results?search_query=deep+sea");
        assert_eq!(clock_seconds("12:36"), 756);
        assert_eq!(clock_seconds("LIVE"), 0);
        let made = command_for("later", "EEEEEEEEEEE", None).unwrap();
        assert_eq!(made["playlistEditEndpoint"]["actions"][0]["addedVideoId"], "EEEEEEEEEEE");
        assert!(command_for("notInterested", "EEEEEEEEEEE", None).is_none());
        assert!(command_for("delete", "EEEEEEEEEEE", None).is_none());
        assert!(allowed(&"https://www.youtube.com/feed/history".parse().unwrap()));
        assert!(!allowed(&"https://accounts.google.com/ServiceLogin".parse().unwrap()));
        assert!(!allowed(&"https://www.youtube.com.evil.example/".parse().unwrap()));
    }

    #[test]
    fn nothing_here_reads_or_logs_a_sign_in() {
        let source = include_str!("youtube_lists.rs");
        let code = source.split("#[cfg(test)]").next().unwrap();
        for word in ["document.cookie", "SAPISID", "Authorization", "cookies("] { assert!(!code.contains(word), "{word}"); }
    }
}
