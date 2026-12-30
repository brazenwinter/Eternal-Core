//! Core 1.4.0: How long to beat, read from HowLongToBeat's own search page the way a person does.
//!
//! The site's hidden search call (hltb.rs) moves or gets refused every few months. Its own search page
//! keeps working for people, so Core opens `howlongtobeat.com/?q=<name>` in a hidden, muted WebView2
//! window (the same way news_article.rs reads publisher pages) and reads the answer back: the search
//! answer the page itself fetched (a small script notes it as it arrives), or else the result cards as
//! they are drawn. Nothing is typed, clicked or signed in; only howlongtobeat.com may load in the
//! window; it is never shown, focused or listed, and it closes as soon as the times are read, or after
//! 15 seconds. One page at a time.

use std::time::Duration;
use serde_json::Value;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};

use super::hltb::{fallback_names, normalize, pick_row, times_from_row, HltbTimes};

/// Each page gets a label of its own (Core 2.4.0): a closed window keeps its label until Windows has torn it down, and
/// the next lookup right after used to fail with "a webview with label core-hltb-page already exists", every time.
const LABEL: &str = "core-hltb-page";
static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

fn ours(label: &str) -> bool { label == LABEL || label.strip_prefix(LABEL).is_some_and(|rest| rest.starts_with('-')) }
const HOST: &str = "howlongtobeat.com";
const LIMIT: Duration = Duration::from_secs(15);
static GATE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Notes the page's own search answer (fetch or XHR, any path) as it arrives: rows with `comp_main`.
const CAPTURE: &str = r#"(() => {
  if (window.__coreHltb) return;
  const box = window.__coreHltb = { rows: null };
  const keep = (json) => {
    try {
      // 3.4.0 (tour 34): the rows wherever the answer keeps them, up to three levels down.
      const isRow = (row) => row && typeof row === "object" && ("comp_main" in row || "game_name" in row);
      const find = (value, depth) => {
        if (Array.isArray(value)) { if (value.some(isRow)) return value; if (!depth) return null; for (const item of value.slice(0, 8)) { const got = find(item, depth - 1); if (got) return got; } return null; }
        if (!value || typeof value !== "object" || !depth) return null;
        for (const key of Object.keys(value)) { const got = find(value[key], depth - 1); if (got) return got; }
        return null;
      };
      const rows = find(json, 3);
      if (rows && rows.some((row) => row && typeof row === "object" && "comp_main" in row)) box.rows = rows.slice(0, 40);
    } catch {}
  };
  const original = window.fetch;
  if (typeof original === "function") {
    window.fetch = function (...args) {
      const answer = original.apply(this, args);
      answer.then((response) => { try { response.clone().json().then(keep, () => {}); } catch {} }, () => {});
      return answer;
    };
  }
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener("load", () => { try { keep(JSON.parse(this.responseText)); } catch {} });
    return send.apply(this, args);
  };
})();"#;

/// The page's state: still a bot check, the captured answer, the drawn result cards, or "no results".
const READ: &str = r##"(() => {
  const title = document.title || "";
  const waiting = /^(just a moment|attention required|checking your browser|please wait|verifying)/i.test(title)
    || !!document.querySelector("#challenge-form, #cf-challenge-running, .cf-turnstile");
  const ready = document.readyState === "complete" && !waiting;
  const secs = (text) => {
    const found = String(text || "").replace("½", ".5").match(/([\d.]+)\s*(hours?|hrs?|mins?|minutes?)/i);
    return found ? Math.round(parseFloat(found[1]) * (/^h/i.test(found[2]) ? 3600 : 60)) : 0;
  };
  const cards = [];
  if (ready) {
    const seen = new Set();
    for (const link of document.querySelectorAll('a[href*="/game/"], a[href*="/game?id="]')) {
      const href = link.getAttribute("href") || "";
      const id = Number((href.match(/\/game\/(\d+)/) || href.match(/\/game\/[^/?#]*?-(\d+)(?:[/?#]|$)/) || href.match(/[?&]id=(\d+)/) || [])[1]);
      if (!id || seen.has(id)) continue;
      const card = link.closest("li") || link.parentElement?.parentElement?.parentElement;
      if (!card) continue;
      const name = ((card.querySelector("h2, h3") || link).textContent || "").trim();
      if (!name) continue;
      const lines = String(card.innerText || "").split("\n").map((line) => line.trim()).filter(Boolean);
      const row = { game_id: id, game_name: name };
      for (let i = 0; i < lines.length - 1; i++) {
        const label = lines[i].toLowerCase();
        const key = label === "main story" || label === "main" ? "comp_main"
          : /^main \+ (extras|sides)$/.test(label) ? "comp_plus" : label === "completionist" ? "comp_100" : null;
        if (key && !(key in row)) row[key] = secs(lines[i + 1]);
      }
      if ("comp_main" in row || "comp_plus" in row || "comp_100" in row) { seen.add(id); cards.push(row); }
      if (cards.length >= 20) break;
    }
  }
  const text = ready && !cards.length ? String(document.body?.innerText || "").slice(0, 6000) : "";
  const rows = window.__coreHltb && Array.isArray(window.__coreHltb.rows) ? window.__coreHltb.rows : null;
  return { ready, waiting, rows, cards, empty: /\bno results\b|\bfound 0 games\b|\b0 results\b/i.test(text), url: location.href };
})()"##;

fn allowed(url: &Url) -> bool {
    url.scheme() == "https" && url.username().is_empty() && url.password().is_none()
        && url.host_str().is_some_and(|host| host == HOST || host.ends_with(".howlongtobeat.com"))
        || url.as_str() == "about:blank"
}

fn search_url(name: &str) -> Option<Url> {
    let terms = normalize(name);
    if terms.is_empty() { return None; }
    let mut url = Url::parse(&format!("https://{HOST}/")).ok()?;
    url.query_pairs_mut().append_pair("q", &terms);
    Some(url)
}

/// Never shown, focused or listed: Core keeps the screen and the pad (see news_article.rs).
fn hidden_window(app: &AppHandle, url: Url) -> Result<tauri::WebviewWindow, String> {
    // A page a lookup left behind (it shouldn't, but one stuck page used to stop every lookup after it) is closed.
    close_window(app);
    let label = format!("{LABEL}-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url))
        .title("Core").visible(false).focused(false).skip_taskbar(true).decorations(false).shadow(false)
        .resizable(false).minimizable(false).maximizable(false).closable(false).always_on_bottom(true)
        .position(-32000.0, -32000.0).inner_size(1280.0, 900.0).devtools(false)
        .data_directory(crate::paths::get().webview("core-hltb-webview"))
        .initialization_script(CAPTURE)
        .on_navigation(allowed).on_new_window(|_, _| NewWindowResponse::Deny);
    if let Some(args) = crate::login_window::browser_args(app) { builder = builder.additional_browser_args(args); }
    let window = builder.build().map_err(|error| format!("couldn't open the page ({error})"))?;
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = window.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW};
        unsafe {
            let style = GetWindowLongPtrW(hwnd.0, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd.0, GWL_EXSTYLE, (style & !(WS_EX_APPWINDOW as isize)) | (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) as isize);
        }
    }
    #[cfg(target_os = "windows")]
    {
        use windows::core::Interface;
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_8;
        let _ = window.with_webview(|view| unsafe {
            // The cards need layout to be drawn; nothing is ever heard.
            let _ = view.controller().SetIsVisible(true);
            if let Ok(audio) = view.controller().CoreWebView2().and_then(|core| core.cast::<ICoreWebView2_8>()) {
                let _ = audio.SetIsMuted(true);
            }
        });
    }
    Ok(window)
}

struct Closing(tauri::WebviewWindow);
impl Drop for Closing {
    fn drop(&mut self) { let _ = self.0.destroy(); }
}

async fn read(window: &tauri::WebviewWindow) -> Option<Value> {
    let (send, mut recv) = tokio::sync::mpsc::channel(1);
    window.eval_with_callback(READ, move |answer| { let _ = send.try_send(serde_json::from_str::<Value>(&answer).ok()); }).ok()?;
    tokio::time::timeout(Duration::from_secs(3), recv.recv()).await.ok()??.filter(Value::is_object)
}

/// One search on the open page: its rows (the captured answer, else the cards), or `Ok(empty)` for "no results".
async fn rows_for(window: &tauri::WebviewWindow, previous: Option<&str>) -> Result<(Vec<Value>, Option<String>), String> {
    let started = tokio::time::Instant::now();
    let mut last_cards = 0usize;
    let mut steady = 0;
    let mut ready_since: Option<tokio::time::Instant> = None;
    while started.elapsed() < LIMIT {
        tokio::time::sleep(Duration::from_millis(400)).await;
        let Some(state) = read(window).await else { continue };
        // 3.4.0 (N0107): after a navigate the old page stays live until the new one commits; nothing it says counts.
        let url = state["url"].as_str().map(str::to_owned);
        if previous.is_some() && url.as_deref() == previous { continue; }
        if let Some(rows) = state["rows"].as_array().filter(|rows| !rows.is_empty()) { return Ok((rows.clone(), url)); }
        if state["ready"].as_bool() != Some(true) { continue; }
        let at = *ready_since.get_or_insert_with(tokio::time::Instant::now);
        let cards = state["cards"].as_array().cloned().unwrap_or_default();
        // The cards are drawn a few at a time: two reads with the same count and they're all there.
        if !cards.is_empty() {
            if cards.len() == last_cards { steady += 1; } else { steady = 0; last_cards = cards.len(); }
            if steady >= 1 { return Ok((cards, url)); }
            continue;
        }
        if state["empty"].as_bool() == Some(true) && at.elapsed() > Duration::from_millis(1200) { return Ok((Vec::new(), url)); }
        // Core 3.3.0 (3.2.0 tour N11, "the site changed"): a page that neither drew a result card nor said "no results" isn't
        // a miss: its cards may be drawn another way now. Say so, so nothing is remembered as "no times".
        if at.elapsed() > Duration::from_secs(8) { return Err("the page drew no result cards it could read".into()); }
    }
    Err("the page didn't answer in time".into())
}

/// Times for a game from HowLongToBeat's search page: `Ok(None)` when it lists none for the game,
/// `Err` when the page couldn't be read (so nothing is remembered as a miss).
pub async fn lookup(app: &AppHandle, name: &str, app_id: Option<u32>) -> Result<Option<HltbTimes>, String> {
    let first = search_url(name).ok_or("no name to search")?;
    let _gate = GATE.lock().await;
    let closing = Closing(hidden_window(app, first)?);
    let window = &closing.0;
    let (rows, mut last_url) = rows_for(window, None).await?;
    if let Some(times) = pick_row(&rows, name, app_id).and_then(times_from_row) {
        // Core 4.0.0 (his 3.5.0 tour 28): a find is logged too, so a tour shows the page answering where the call couldn't.
        crate::log::info(&format!("[core] hltb page: {name} found ({} results read)", rows.len()));
        return Ok(Some(times));
    }
    for shorter in fallback_names(name) {
        let Some(url) = search_url(&shorter) else { continue };
        // 3.4.0 (N0108): a shorter search that can't be read is an error, never "no times".
        window.navigate(url).map_err(|error| format!("couldn't open the shorter search ({error})"))?;
        let (rows, url) = rows_for(window, last_url.as_deref()).await?;
        last_url = url;
        if let Some(times) = pick_row(&rows, &shorter, app_id).and_then(times_from_row) {
            crate::log::info(&format!("[core] hltb page: {name} found as {shorter}"));
            return Ok(Some(times));
        }
    }
    crate::log::info(&format!("[core] hltb page miss: {name}: {} results, none matched", rows.len()));
    Ok(None)
}

/// Called when the main window goes, and before each page: no hidden page outlives its lookup or Core.
pub fn close_window(app: &AppHandle) {
    for (label, window) in app.webview_windows() {
        if ours(&label) { let _ = window.destroy(); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn every_page_has_a_label_of_its_own_and_only_ours_are_closed() {
        assert!(ours("core-hltb-page") && ours("core-hltb-page-0") && ours("core-hltb-page-41"));
        assert!(!ours("core-hltb-pages") && !ours("main") && !ours("core-hltb-webview"));
    }

    #[test]
    fn only_howlongtobeat_loads() {
        assert!(allowed(&Url::parse("https://howlongtobeat.com/?q=hades").unwrap()));
        assert!(allowed(&Url::parse("https://www.howlongtobeat.com/game/1").unwrap()));
        assert!(!allowed(&Url::parse("https://example.com/").unwrap()));
        assert!(!allowed(&Url::parse("http://howlongtobeat.com/").unwrap()));
        assert!(!allowed(&Url::parse("https://howlongtobeat.com.evil.example/").unwrap()));
    }

    #[test]
    fn the_search_page_is_asked_with_the_clean_name() {
        assert_eq!(search_url("Half-Life: Alyx™").unwrap().as_str(), "https://howlongtobeat.com/?q=half+life+alyx");
        assert!(search_url("™").is_none());
    }

    #[test]
    fn drawn_cards_read_like_the_search_answer() {
        let rows = vec![json!({ "game_id": 7, "game_name": "Hades", "comp_main": 79200, "comp_plus": 0, "comp_100": 345600 })];
        let times = pick_row(&rows, "Hades", None).and_then(times_from_row).unwrap();
        assert_eq!((times.main, times.completionist), (22.0, 96.0));
    }
}
