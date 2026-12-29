//! The chat with Steam closed: Steam's own web chat (steamcommunity.com/chat) in a hidden page, with the web
//! session Aster's friends list already uses. It runs the same friends code as the Steam client, so
//! steam_chat.js reads and writes in both. No cookie or token leaves the page, and the page never
//! announces a presence: friends see nobody come online because a chat was opened here.
use super::{BASE, SCRIPT};
use crate::aurelia_steam::{renew_web_session, Renewal};
use serde_json::Value;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const LABEL: &str = "steam-chat-page";
const PAGE: &str = "https://steamcommunity.com/chat/";
const UNANNOUNCED: &str = include_str!("steam_chat_web.js");
const LOAD: Duration = Duration::from_secs(40);
/// Steam renews its own web session by going through the login address and back.
const LOGIN_GRACE: Duration = Duration::from_secs(10);
/// How long the page stays after its last use: the next friend's chat opens at once.
const KEEP: Duration = Duration::from_secs(90);
/// The widget asks again by itself every few seconds: a page that did not open is not opened again at once.
const REST: Duration = Duration::from_secs(30);

const STATE: &str = r##"(self => {
    try {
        const login = location.origin === "https://login.steampowered.com"
            || location.origin === "https://steamcommunity.com" && location.pathname.startsWith("/login");
        if (login) return "login";
        const app = location.origin === "https://steamcommunity.com" ? window.g_FriendsUIApp : undefined;
        if (!app) return "loading";
        if (window.__asterUnannounced === false) return "presence";
        const account = app.CMInterface?.steamid?.GetAccountID?.() ?? 0;
        if (account && account !== self) return "another-account";
        return window.__asterUnannounced === true && account === self && app.CMInterface.BIsConnected() === true
            && app.ready_to_render === true && app.FriendStore.friends_list_ready === true ? "ready" : "signing-in";
    } catch { return "loading"; }
})"##;

struct Page {
    account: u32,
    opened: Instant,
    used: Instant,
}

/// Held for a whole question: one at a time, and the page can't be put away under it.
static OPEN: tokio::sync::Mutex<Option<Page>> = tokio::sync::Mutex::const_new(None);
static QUESTIONS: AtomicU64 = AtomicU64::new(0);
static FAILED: std::sync::Mutex<Option<(u32, Instant, String)>> = std::sync::Mutex::new(None);

enum Stop {
    SignIn,
    Failed(String),
}

fn allowed(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some_and(|host| host == "steamcommunity.com"
        || host == "steampowered.com" || host.ends_with(".steampowered.com"))
}

/// Also called when Aster closes and when the player signs out of Steam.
pub(crate) fn close_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) { let _ = window.destroy(); }
}

/// Never shown, never focused, never heard and in no window list, like the hidden page of the news reader.
fn build(app: &AppHandle) -> Option<WebviewWindow> {
    let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(Url::parse(PAGE).ok()?))
        .title("Aster").visible(false).focused(false).skip_taskbar(true).decorations(false).shadow(false)
        .position(-32000.0, -32000.0).inner_size(800.0, 600.0).devtools(false)
        // Core: Steam's own profile, where Core's Steam sign-in lives, never the main window's (eternal/web_profiles.rs).
        .data_directory(crate::eternal::web_profiles::profile(crate::eternal::web_profiles::STEAM))
        .initialization_script(UNANNOUNCED)
        .on_navigation(allowed).on_new_window(|_, _| NewWindowResponse::Deny);
    if let Some(args) = crate::login_window::browser_args(app) { builder = builder.additional_browser_args(args); }
    let window = builder.build().ok()?;
    if let Ok(hwnd) = window.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE,
            WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW};
        unsafe {
            let style = GetWindowLongPtrW(hwnd.0, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd.0, GWL_EXSTYLE,
                (style & !(WS_EX_APPWINDOW as isize)) | (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) as isize);
        }
    }
    let _ = window.with_webview(|view| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_8;
        use windows::core::Interface;
        // Hidden pages are slowed down by the browser: a chat has to answer now.
        let _ = view.controller().SetIsVisible(true);
        if let Ok(audio) = view.controller().CoreWebView2().and_then(|core| core.cast::<ICoreWebView2_8>()) {
            let _ = audio.SetIsMuted(true);
        }
    });
    Some(window)
}

async fn value(window: &WebviewWindow, script: String) -> Option<Value> {
    let (send, mut recv) = tokio::sync::mpsc::channel(1);
    window.eval_with_callback(script, move |answer| {
        let _ = send.try_send(serde_json::from_str::<Value>(&answer).ok());
    }).ok()?;
    tokio::time::timeout(Duration::from_secs(3), recv.recv()).await.ok()??
}

async fn state(window: &WebviewWindow, account: u32) -> Option<String> {
    value(window, format!("{STATE}({account})")).await?.as_str().map(str::to_owned)
}

async fn load(app: &AppHandle, account: u32) -> Result<WebviewWindow, Stop> {
    close_window(app);
    // Closing a window is not immediate.
    for _ in 0..60 {
        if app.get_webview_window(LABEL).is_none() { break; }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let started = Instant::now();
    let window = build(app).ok_or_else(|| Stop::Failed("the hidden page could not be created".into()))?;
    let mut login: Option<Instant> = None;
    let mut last = String::from("loading");
    while started.elapsed() < LOAD {
        tokio::time::sleep(Duration::from_millis(250)).await;
        if app.get_webview_window(LABEL).is_none() { return Err(Stop::Failed("the page was closed while loading".into())); }
        let Some(now) = state(&window, account).await else { continue };
        match now.as_str() {
            "ready" => {
                crate::log::info(&format!("Steam web chat: ready in {} ms", started.elapsed().as_millis()));
                return Ok(window);
            }
            "login" => {
                if login.get_or_insert_with(Instant::now).elapsed() > LOGIN_GRACE { return Err(Stop::SignIn); }
            }
            "presence" => return Err(Stop::Failed("the page would show the player online".into())),
            "another-account" => return Err(Stop::Failed("the web session belongs to another account than Aster's".into())),
            _ => login = None,
        }
        last = now;
    }
    Err(Stop::Failed(format!("the page was not ready within {} seconds (last state: {last})", LOAD.as_secs())))
}

/// The page, ready for this account. A QR sign-in's web session is renewed once when it has expired.
async fn ready(app: &AppHandle, account: u32) -> Result<WebviewWindow, String> {
    const EXPIRED: &str = "the web session has expired";
    let first = load(app, account).await;
    let last = match first {
        Err(Stop::SignIn) => {
            if !matches!(renew_web_session(app, BASE + u64::from(account)).await, Renewal::Renewed) {
                close_window(app);
                return Err(EXPIRED.into());
            }
            load(app, account).await
        }
        other => other,
    };
    last.map_err(|stop| {
        close_window(app);
        match stop {
            Stop::SignIn => EXPIRED.into(),
            Stop::Failed(why) => why,
        }
    })
}

/// Puts the page away once nobody has used it for a while.
fn put_away_later(app: AppHandle, opened: Instant) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(KEEP / 3).await;
            let mut open = OPEN.lock().await;
            match open.as_ref() {
                Some(page) if page.opened == opened => {
                    if page.used.elapsed() < KEEP { continue; }
                }
                _ => return,
            }
            *open = None;
            close_window(&app);
            return;
        }
    });
}

/// Runs steam_chat.js in the page. The question is handed over once and never repeated: for a message a
/// missing answer means «not confirmed», not «send it again».
pub(super) async fn ask(app: &AppHandle, account: u32, args: &Value, seconds: u64) -> Result<Value, String> {
    let mut open = OPEN.lock().await;
    let mut kept = None;
    if open.as_ref().is_some_and(|page| page.account == account) {
        if let Some(window) = app.get_webview_window(LABEL) {
            if state(&window, account).await.as_deref() == Some("ready") { kept = Some(window); }
        }
    }
    let window = match kept {
        Some(window) => window,
        None => {
            *open = None;
            if let Some((who, at, why)) = FAILED.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
                if *who == account && at.elapsed() < REST { return Err(why.clone()); }
            }
            let window = match ready(app, account).await {
                Ok(window) => window,
                Err(why) => {
                    *FAILED.lock().unwrap_or_else(|e| e.into_inner()) = Some((account, Instant::now(), why.clone()));
                    return Err(why);
                }
            };
            let now = Instant::now();
            *open = Some(Page { account, opened: now, used: now });
            put_away_later(app.clone(), now);
            window
        }
    };
    let number = QUESTIONS.fetch_add(1, Ordering::Relaxed);
    let question = format!("(() => {{ const replies = window.__asterReplies ??= {{}}; \
        ({SCRIPT})({args}).then(reply => {{ replies[{number}] = reply; }}); return true; }})()");
    let look = format!("(() => {{ const replies = window.__asterReplies; if (!replies) return {{ gone: true }}; \
        if (!({number} in replies)) return null; const reply = replies[{number}]; delete replies[{number}]; return {{ reply }}; }})()");
    if value(&window, question).await != Some(Value::Bool(true)) { return Err("Steam's web chat did not take the question".into()); }
    let deadline = Instant::now() + Duration::from_secs(seconds);
    let answer = loop {
        tokio::time::sleep(Duration::from_millis(120)).await;
        if let Some(mut found) = value(&window, look.clone()).await.filter(Value::is_object) {
            break if found["gone"] == true { Err("Steam's web chat page was reloaded meanwhile".to_owned()) } else { Ok(found["reply"].take()) };
        }
        if Instant::now() >= deadline { break Err(format!("Steam's web chat gave no reply within {seconds} seconds")); }
    };
    if let Some(page) = open.as_mut() { page.used = Instant::now(); }
    answer
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_hidden_page_stays_on_steam() {
        for good in [PAGE, "https://login.steampowered.com/jwt/refresh", "https://store.steampowered.com/login/"] {
            assert!(allowed(&Url::parse(good).unwrap()), "{good}");
        }
        for bad in ["http://steamcommunity.com/chat/", "https://steamcommunity.com.example.org/", "https://evilsteampowered.com/",
            "steam://open/friends", "https://example.org/"] {
            assert!(!allowed(&Url::parse(bad).unwrap()), "{bad}");
        }
    }
}
