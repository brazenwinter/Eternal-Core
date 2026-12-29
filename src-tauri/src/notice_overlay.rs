//! Aster's notices above a running game.
//!
//! The main window is behind the game while one is played, so a banner drawn there is never seen.
//! This window is transparent, never takes focus and lets every click through: it only appears
//! for the seconds a notice stays on screen, on the monitor of the game in front.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, Webview};

const LABEL: &str = "notice-overlay";
#[cfg(windows)]
const EVENT: &str = "aster-notice-overlay";
/// A notice is a title, a line of detail and an icon address.
const LARGEST: usize = 4096;
const LONGEST: u64 = 12_000;
static QUEUE: Mutex<Vec<Value>> = Mutex::new(Vec::new());
static SHOWN: AtomicU64 = AtomicU64::new(0);
#[cfg(windows)]
static VISIBLE_UNTIL: Mutex<Option<std::time::Instant>> = Mutex::new(None);

#[derive(Serialize)]
pub struct Pending {
    #[serde(rename="callRevision")]
    call_revision: u64,
    call: Option<Call>,
    notices: Vec<Value>,
    language: String,
    theme: &'static str,
    accent: Option<String>,
    /// «Read notifications aloud to screen readers» in Settings; on unless turned off.
    #[serde(rename="readAloud")]
    read_aloud: bool,
    /// Core 3.3.0 (his 3.2.0 tour P4): Core's look is on (Aster mode off, notices from the clock on), so the overlay
    /// draws Core's own volume pill over a game, the same one that hangs under the clock out of a game.
    #[serde(rename="coreLook")]
    core_look: bool,
}

/// Core 3.3.0 (P4): Core's look for notices, from Core's own settings (settings.aster.eternal); on unless Aster mode is
/// on or notices from the clock are off.
fn core_look(aster: Option<&Value>) -> bool {
    let eternal = aster.and_then(|settings| settings.get("eternal"));
    let flag = |name: &str| eternal.and_then(|value| value.get(name)).and_then(Value::as_bool);
    flag("asterMode") != Some(true) && flag("noticesFromClock") != Some(false)
}

fn read_aloud(aster: Option<&Value>) -> bool {
    aster.and_then(|settings| settings.get("readNoticesAloud")).and_then(Value::as_bool) != Some(false)
}

fn accent(value: &str) -> bool {
    value.len() == 7 && value.starts_with('#') && value[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

/// The notices waiting for the overlay page, with the look of the interface they belong to.
#[tauri::command]
pub fn notice_overlay_pending(app: AppHandle, webview: Webview) -> Result<Pending, &'static str> {
    if webview.label() != LABEL { return Err("Unavailable"); }
    let state = app.state::<crate::store::AppState>();
    let user = state.user.lock().unwrap();
    let appearance = user.settings.aster.as_ref();
    let ring = RING.lock().unwrap();
    Ok(Pending {
        call_revision: ring.revision,
        call: ring.visible.clone(),
        notices: std::mem::take(&mut *QUEUE.lock().unwrap()),
        // Any of Aster's languages, not only the ones built in: the page loads the others and ignores what it doesn't know.
        language: Some(user.settings.language.as_str())
            .filter(|id| id.len() <= 16 && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-'))
            .unwrap_or_default().to_owned(),
        theme: if appearance.and_then(|settings| settings.get("theme")).and_then(|value| value.as_str()) == Some("light") { "light" } else { "dark" },
        accent: appearance.and_then(|settings| settings.get("accent")).and_then(|value| value.as_str())
            .filter(|value| accent(value)).map(str::to_owned),
        read_aloud: read_aloud(appearance),
        core_look: core_look(appearance),
    })
}

/// Shows a notice above the game in front. `false` when Aster itself is in front or no game is
/// running: the main window's own banner is the one to see then.
// Off the main thread: a window created from inside a command that runs there never finishes opening.
#[tauri::command(async)]
pub fn notice_overlay_show(app: AppHandle, webview: Webview, notice: Value, stay: u64) -> bool {
    if webview.label() != "main" || !notice.is_object() { return false; }
    let Some(notice) = bounded_notice(notice) else { return false; };
    // The volume is shown above whatever is in front in Gaming Mode, a game or an app.
    // So is the answer to the pad's mouse and keyboard shortcut, which works over any program.
    let volume = notice.pointer("/media/volume").is_some() || notice.pointer("/media/padControl").is_some();

    present(&app, notice, stay.min(LONGEST), volume)
}

#[cfg(any(windows, test))]
fn renew(deadline: &mut Option<std::time::Instant>, now: std::time::Instant, stay: u64) {
    if let Some(until) = deadline.as_mut().filter(|until| **until > now) {
        *until = (*until).max(now + Duration::from_millis(stay.min(LONGEST) + 2500));
    }
}

/// Renew only an existing presentation while a measured banner is waiting for
/// room. This cannot create, show, refocus or reopen a window.
#[tauri::command]
pub fn notice_overlay_extend(webview: Webview, stay: u64) {
    if webview.label() != LABEL { return; }
    #[cfg(windows)]
    renew(&mut VISIBLE_UNTIL.lock().unwrap_or_else(|e| e.into_inner()), std::time::Instant::now(), stay);
    #[cfg(not(windows))]
    let _ = stay;
}

#[cfg(windows)]
fn current_deadline(shown: u64) -> Option<std::time::Instant> {
    let deadline = VISIBLE_UNTIL.lock().unwrap_or_else(|e| e.into_inner());
    if SHOWN.load(Ordering::Relaxed) == shown { *deadline } else { None }
}

/// An isolated test profile can ask for the window without a game, to check how it looks.
fn rehearsal() -> bool {
    crate::isolated_data_dir().is_some()
        && std::env::args_os().any(|arg| arg == "--isolated-qa")
        && std::env::var_os("ASTER_NOTICE_REHEARSAL").is_some_and(|value| value == "1")
}

#[cfg(not(windows))]
fn present(_: &AppHandle, _: Value, _: u64, _: bool) -> bool { false }

/// `quiet`: a notice that comes many times a second (the volume while a key is held) leaves no log line.
#[cfg(windows)]
fn present(app: &AppHandle, notice: Value, stay: u64, quiet: bool) -> bool {
    use tauri::Emitter;
    if destination(quiet).is_none() {
        // A game that is starting has lost the front to Aster for a moment.
        if !quiet && crate::in_game_turn::busy() && patience(&notice).is_some() { defer(app, notice, stay); return true; }
        if !quiet { crate::log::info("notice overlay: foreground is not a verified game"); }
        return false;
    }
    // Positioning a window does not guarantee visibility in exclusive fullscreen.
    // Keep this diagnostic out of the rapid volume path.
    let mut screen = 0;
    if !quiet { screen = screen_now(); }
    // Andrea, 21 Dec (Need for Speed Heat): an achievement unlocked while the game held the screen in
    // exclusive fullscreen was placed above it and never seen. Such a game draws over every window, so the
    // achievement waits and is shown as soon as something else can be seen: the game leaving exclusive
    // fullscreen, the player switching to Aster, or the game ending. Windows reports state 3 only for a
    // Direct3D game in exclusive mode (a game with fullscreen optimizations reports 2 and shows this window,
    // as the earlier sessions in the log do); Windows' own toasts wait in the same state. In that session the
    // Control Center showed only by taking the front, and the TV changed mode each time, the mark of a real
    // exclusive screen. The unlock is still felt at once: its sound plays from the main window's banner
    // (notifications.ts), with the notification sound settings.
    let kind = notice["category"].as_str().unwrap_or("other").chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(24).collect::<String>();
    if !quiet && screen == EXCLUSIVE_FULLSCREEN { crate::screen_truth::note("notice", unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() }); }
    if !quiet && wait_for_screen(screen, &notice) {
        // Unless Aster draws in this game: an achievement alone.
        if kind == "achievements" && crate::in_game::achievement(app, &notice, stay) {
            crate::log::info(&format!("notice: route=frame category={kind}"));
            return true;
        }
        crate::log::info(&format!("notice: route=wait category={kind}"));
        defer(app, notice, stay);
        return true;
    }
    // «hidden-exclusive»: placed, but the game covers every window until it leaves exclusive fullscreen.
    if !quiet {
        crate::log::info(&format!("notice: route={} category={kind}",
            if screen == EXCLUSIVE_FULLSCREEN { "hidden-exclusive" } else { "window" }));
    }
    let asked = std::time::Instant::now();

    // Do not let a short volume popup dismiss a longer achievement that is still visible.
    let shown = {
        let mut deadline = VISIBLE_UNTIL.lock().unwrap_or_else(|e| e.into_inner());
        let next = std::time::Instant::now() + Duration::from_millis(stay + 2500);
        let until = deadline.unwrap_or(next).max(next);
        *deadline = Some(until);
        SHOWN.fetch_add(1, Ordering::Relaxed) + 1
    };
    // For the log: whether the page will also announce this notice to a screen reader.
    let aloud = !quiet && app.state::<crate::store::AppState>().user.try_lock()
        .is_ok_and(|user| read_aloud(user.settings.aster.as_ref()));
    let handle = app.clone();
    let queued = app.run_on_main_thread(move || {
        // Core 3.5.0 (code check N0845): a notice the overlay can't show goes to the main window's waiting notices
        // instead of being lost (the rapid volume popups excepted).
        let hand_back = |handle: &AppHandle, notice: Value, why: &str| {
            if quiet { return; }
            crate::log::info(&format!("[core:notice] overlay {why}; the notice waits in the main window"));
            let _ = handle.emit_to("main", "notice-overlay-deferred", notice);
        };
        let Some(window) = overlay(&handle) else { return hand_back(&handle, notice, "window unavailable"); };
        let Some(bounds) = destination(quiet) else { return hand_back(&handle, notice, "game no longer in front"); };
        if !choosing_in_game(bounds.front as HWND) && !position(&window, bounds) {
            crate::log::warn("notice overlay: could not be placed above the game");
            return hand_back(&handle, notice, "not placed");
        }
        QUEUE.lock().unwrap().push(notice);
        if !quiet {
            crate::log::info(&format!("notice overlay: placement requested screen_state={screen} position_ms={} read_aloud={aloud}",
                asked.elapsed().as_millis()));
        }
        // A page still loading asks for the queue by itself when it is ready.
        let _ = window.emit_to(LABEL, EVENT, ());
        // A game may reclaim the topmost band while the WebView paints. Re-check
        // the latest timed notice only, never reactivate a dismissed surface.
        let app = handle.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_millis(250)).await;
                if !current_deadline(shown).is_some_and(|until| std::time::Instant::now() < until) { break; }
                let handle = app.clone();
                if app.run_on_main_thread(move || {
                    if current_deadline(shown).is_some_and(|until| std::time::Instant::now() < until) {
                        check_surface(&handle, bounds, false);
                    }
                }).is_err() { break; }
            }
        });
    });
    if queued.is_err() { return false; }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        // The page plays the notice's exit before the window leaves.
        while let Some(until) = current_deadline(shown) {
            if std::time::Instant::now() >= until { break; }
            tokio::time::sleep_until(until.into()).await;
        }
        if SHOWN.load(Ordering::Relaxed) != shown { return; }
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            if SHOWN.load(Ordering::Relaxed) == shown { hide_idle(&app); }
        });
    });
    true
}

/// Windows' own answer when a Direct3D game owns the screen in exclusive fullscreen.
const EXCLUSIVE_FULLSCREEN: i32 = 3;

/// Windows' word on the screen. It says the same of the games it shows our windows over: for those, a busy screen (2).
#[cfg(windows)]
fn screen_now() -> i32 {
    let mut screen = 0;
    unsafe { windows_sys::Win32::UI::Shell::SHQueryUserNotificationState(&mut screen) };
    if screen == EXCLUSIVE_FULLSCREEN && !crate::screen_truth::hides_others(unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() }) { return 2; }
    screen
}

/// How long a notice waits for a screen it can be seen on. Later it is dropped: it stays in the history. A call on
/// Discord is news only while it rings.
fn patience(notice: &Value) -> Option<Duration> {
    if notice["category"] == "achievements" { return Some(Duration::from_secs(30 * 60)); }
    (notice["category"] != "discord").then_some(Duration::from_secs(5 * 60))
}

fn wait_for_screen(screen: i32, notice: &Value) -> bool {
    screen == EXCLUSIVE_FULLSCREEN && patience(notice).is_some()
}

#[derive(Debug, PartialEq)]
enum Release { Wait, Overlay, Main }

/// Where a waiting notice can be seen now: above the game once it no longer holds the screen
/// alone, or in Aster's own window once the player is back there (not under a panel).
fn release_now(exclusive: bool, game_in_front: bool, aster_in_front: bool, panel: bool) -> Release {
    if game_in_front && !exclusive { Release::Overlay }
    else if aster_in_front && !panel { Release::Main }
    else { Release::Wait }
}

#[test]
fn a_notice_waits_while_the_game_owns_the_screen() {
    let achievement = serde_json::json!({ "category": "achievements" });
    assert!(wait_for_screen(EXCLUSIVE_FULLSCREEN, &achievement));
    assert!(!wait_for_screen(2, &achievement));
    assert!(wait_for_screen(EXCLUSIVE_FULLSCREEN, &serde_json::json!({ "category": "system" })));
    assert!(!wait_for_screen(EXCLUSIVE_FULLSCREEN, &serde_json::json!({ "category": "discord" })));
    assert_eq!(release_now(true, true, false, false), Release::Wait);
    assert_eq!(release_now(false, true, false, false), Release::Overlay);
    assert_eq!(release_now(true, false, true, false), Release::Main);
    assert_eq!(release_now(false, false, true, true), Release::Wait);
    assert_eq!(release_now(false, false, false, false), Release::Wait);
}

#[cfg(windows)]
static DEFERRED: Mutex<Vec<(Value, u64, std::time::Instant)>> = Mutex::new(Vec::new());
#[cfg(windows)]
static DEFERRING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[cfg(windows)]
pub(crate) fn defer(app: &AppHandle, notice: Value, stay: u64) {
    {
        let mut waiting = DEFERRED.lock().unwrap_or_else(|e| e.into_inner());
        // The same sign, changed meanwhile: only how it is now is news.
        waiting.retain(|(old, _, _)| old["id"].is_null() || old["id"] != notice["id"]);
        if waiting.len() >= 20 { waiting.remove(0); }
        waiting.push((notice, stay, std::time::Instant::now()));
    }
    crate::log::info("notice overlay: the game holds the screen in exclusive fullscreen, the notice waits until it can be seen");
    if DEFERRING.swap(true, Ordering::AcqRel) { return; }
    let app = app.clone();
    let _ = std::thread::Builder::new().name("Aster waiting notices".into()).spawn(move || loop {
        std::thread::sleep(Duration::from_millis(500));
        let screen = screen_now();
        let aster_in_front = !crate::in_game_turn::busy() && foreground_target().is_some_and(|target| target.pid == std::process::id());
        let decision = release_now(screen == EXCLUSIVE_FULLSCREEN, destination(false).is_some(), aster_in_front,
            crate::guide::presented());
        // One at a time: where it can be seen is asked again for each.
        let (notice, stay, since) = {
            let mut waiting = DEFERRED.lock().unwrap_or_else(|e| e.into_inner());
            waiting.retain(|(notice, _, since)| patience(notice).is_some_and(|limit| since.elapsed() < limit));
            if waiting.is_empty() {
                DEFERRING.store(false, Ordering::Release);
                return;
            }
            if decision == Release::Wait { continue; }
            // Core 3.4.0 (code check N0842): one notice per pass, and the place to show it is decided again for the next one.
            // Taking the whole list at once lost the rest when he moved between the game and Core while they were shown.
            waiting.remove(0)
        };
        let shown = if decision == Release::Overlay {
            present(&app, notice.clone(), stay, false)
        } else {
            use tauri::Emitter;
            app.emit_to("main", "notice-overlay-deferred", notice.clone()).is_ok()
        };
        if !shown {
            // The game left the front between the decision and the notice: it goes back first in line, with its own time.
            DEFERRED.lock().unwrap_or_else(|e| e.into_inner()).insert(0, (notice, stay, since));
            crate::log::info("notice overlay: a waiting achievement couldn't be shown just now; it stays first in line");
            continue;
        }
        crate::log::info(&format!("notice overlay: a waiting achievement shown {}",
            if decision == Release::Overlay { "above the game" } else { "in Aster" }));
        // One after the other, as the unlock queue does.
        std::thread::sleep(Duration::from_millis(stay.min(LONGEST) + 600));
    });
}

fn bounded_notice(mut notice: Value) -> Option<Value> {
    let fits = |item: &Value| serde_json::to_vec(item).is_ok_and(|bytes| bytes.len() <= LARGEST);
    if fits(&notice) { return Some(notice); }
    // A provider can give us a long data URL. Keep the unlock and use the built-in trophy.
    if notice["category"] == "achievements" {
        if let Some(media) = notice.get_mut("media").and_then(Value::as_object_mut) {
            media.remove("squareCovers");
            media.remove("icon");
        }
        if fits(&notice) { return Some(notice); }
    }
    None
}

#[cfg(windows)]
fn overlay(handle: &AppHandle) -> Option<tauri::WebviewWindow> {
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    let window = handle.get_webview_window(LABEL).or_else(|| {
            let mut builder = WebviewWindowBuilder::new(handle, LABEL, WebviewUrl::App("index.html?overlay=notice".into()))
                .title("Aster").visible(false).focused(false).focusable(false).decorations(false)
                .transparent(true).resizable(false).skip_taskbar(true).shadow(false)
                .data_directory(crate::paths::get().main_webview().to_path_buf());
            // Windows requires matching environment options for windows sharing a WebView2 profile.
            if let Some(args) = handle.config().app.windows.iter().find(|window| window.label == "main")
                .and_then(|window| window.additional_browser_args.as_deref()) {
                builder = builder.additional_browser_args(args);
            }
            builder.build().map_err(|error| crate::log::warn(&format!("notice overlay: window unavailable ({error})"))).ok()
        })?;
    Some(window)
}

// The ring is a live snapshot, not another timed toast. Never expose a channel or an RPC to the overlay.
#[derive(Clone, serde::Deserialize, Serialize)]
pub struct Call {
    id: u64,
    caller: Option<String>,
    avatar: Option<String>,
    theme: String,
    position: String,
    profile: Option<Value>,
    device: Option<String>,
    pending: Option<String>,
    error: Option<String>,
    #[serde(skip_deserializing)]
    options: bool,
    #[serde(skip_deserializing)]
    gaming: bool,
}

#[derive(Default)]
struct Ring {
    request: u64,
    revision: u64,
    target: Option<Target>,
    visible: Option<Call>,
    ready: bool,
    choice: Option<Choice>,
    awaiting: Option<std::time::Instant>,
}

#[derive(PartialEq, Eq, Clone, Copy, Debug)]
struct Target { front: isize, pid: u32, left: i32, top: i32, right: i32, bottom: i32 }

impl Target {
    // A monitor can move or change resolution while the same game stays in front.
    fn follow(self, current: Option<Self>) -> Option<Self> {
        current.filter(|now| now.front == self.front && now.pid == self.pid)
    }

    fn check_placement(self, rect: (i32, i32, i32, i32), foreground: impl FnOnce() -> Option<Self>,
        resize: impl FnOnce(Self)) -> bool {
        let fits = |screen: Self| (screen.left, screen.top, screen.right, screen.bottom) == rect;
        if fits(self) { return true; }
        let Some(current) = self.follow(foreground()) else { return false; };
        if !fits(current) { resize(current); }
        true
    }
}

impl Ring {
    fn request(&mut self, version: u64) -> bool {
        if version <= self.request { return false; }
        self.request = version;
        self.ready = false;
        true
    }
    fn display(&mut self, version: u64, call: Option<Call>, target: Option<Target>) -> bool {
        if version != self.request { return false; }
        self.revision += 1;
        self.target = target;
        self.visible = call.filter(|_| target.is_some());
        self.ready = false;
        true
    }
    fn rendered(&mut self, revision: u64) -> bool {
        if self.revision != revision || !self.visible.as_ref().is_some_and(|c| c.pending.is_none()) { return false; }
        self.awaiting = None;
        self.ready = true;
        true
    }
    fn options(&self, foreground: isize) -> Option<u64> {
        let choice = self.choice?;
        let call = self.visible.as_ref()?;
        (self.ready && call.options && choice.id == call.id && choice.surface == foreground).then_some(choice.id)
    }
    fn active(&self, front: isize) -> Option<u64> {
        (self.ready && self.target?.front == front).then_some(self.visible.as_ref()?.id)
    }
}

static RING: std::sync::LazyLock<Mutex<Ring>> = std::sync::LazyLock::new(|| Mutex::new(Ring::default()));
static ARMED: AtomicU64 = AtomicU64::new(0);
/// The game in front holds the screen alone, so the call drawn above it cannot be seen: Home must open the
/// Control Center as always, not the answers of a banner nobody sees.
#[cfg(windows)]
static UNSEEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Core 3.4.0 (code check N0844): async, so it no longer runs on the main thread inside the overlay's own message callback;
/// the window check that can move, raise and show the overlay is handed to the main thread, as notice_overlay_call does.
#[tauri::command(async)]
pub fn notice_overlay_rendered(webview: Webview, revision: u64) {
    if webview.label() != LABEL { return; }
    let mut ring = RING.lock().unwrap();
    if ring.rendered(revision) {
        ARMED.store(ring.visible.as_ref().unwrap().id, Ordering::Release);
        #[cfg(windows)]
        let passive = ring.target.filter(|_| ring.choice.is_none());
        drop(ring);
        crate::log::info("notice overlay: call rendered by WebView");
        #[cfg(windows)]
        if let Some(bounds) = passive {
            let app = webview.app_handle().clone();
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || check_surface(&handle, bounds, true));
        }
    }
}

#[tauri::command]
pub fn notice_overlay_call(app: AppHandle, webview: Webview, revision: u64, call: Option<Call>) {
    if webview.label() != "main" { return; }
    let call = call.filter(|c| c.id > 0 && serde_json::to_vec(c).is_ok_and(|bytes| bytes.len() <= LARGEST));
    {
        let mut ring = RING.lock().unwrap();
        if !ring.request(revision) { return; }
        ARMED.store(0, Ordering::Release);
        ring.revision += 1; // invalidate an acknowledgement still in flight
        ring.visible = None;
    }
    #[cfg(windows)]
    tauri::async_runtime::spawn(async move {
        let until = std::time::Instant::now() + Duration::from_secs(180);
        let mut previous = None;
        let mut retry_at = std::time::Instant::now();
        loop {
            if RING.lock().unwrap().request != revision { return; }
            let active = call.is_some() && std::time::Instant::now() < until;
            let (choice, expired, missing) = {
                let state = RING.lock().unwrap();
                (state.choice, state.awaiting.is_some_and(|at| at.elapsed() > Duration::from_secs(3)), state.visible.is_none())
            };
            let target = if active {
                destination(false)
            } else { None };
            let screen = if target.is_some() { screen_now() } else { 0 };
            let unseen = screen == EXCLUSIVE_FULLSCREEN;
            if UNSEEN.swap(unseen, Ordering::AcqRel) != unseen {
                crate::log::info(&format!("notice overlay: call route={}", if unseen { "hidden-exclusive" } else { "window" }));
            }
            let dismissed = choice.is_some_and(|c| !c.focused() || !c.valid());
            if previous != Some(target) || dismissed || expired || (missing && target.is_some() && std::time::Instant::now() >= retry_at) {
                retry_at = std::time::Instant::now() + Duration::from_millis(480);
                previous = Some(target);
                let handle = app.clone();
                let snapshot = if active { call.clone() } else { None };
                let _ = app.run_on_main_thread(move || sync_ring(&handle, revision, snapshot, target));
            } else if active && choice.is_none() && !missing && std::time::Instant::now() >= retry_at {
                if let Some(bounds) = target {
                    retry_at = std::time::Instant::now() + Duration::from_millis(480);
                    let handle = app.clone();
                    let _ = app.run_on_main_thread(move || {
                        let current = RING.lock().unwrap().request == revision;
                        if current { check_surface(&handle, bounds, false); }
                    });
                }
            }
            if !active { return; }
            tokio::time::sleep(Duration::from_millis(120)).await;
        }
    });
}

#[cfg(windows)]
fn sync_ring(app: &AppHandle, version: u64, mut call: Option<Call>, target: Option<Target>) {
    use tauri::Emitter;
    let (choice, expired) = {
        let ring = RING.lock().unwrap();
        if ring.request != version { return; }
        (ring.choice, ring.awaiting.is_some_and(|at| at.elapsed() > Duration::from_secs(3)))
    };
    let mut choosing = false;
    let destination = target;
    if let Some(old) = choice {
        if !expired && old.focused() && old.game.follow(target).is_some()
            && call.as_ref().is_some_and(|c| c.id == old.id) && old.valid() {
            choosing = true;
            if target != Some(old.game) {
                let Some(bounds) = target else { return; };
                if !app.get_webview_window(LABEL).is_some_and(|w| position(&w, bounds)
                    && w.hwnd().is_ok_and(|h| configure(h.0, true))) { return; }
                let mut ring = RING.lock().unwrap();
                if ring.request != version { return; }
                if let Some(selected) = ring.choice.as_mut() { selected.game = bounds; }
            }
        } else {
            { let mut ring = RING.lock().unwrap(); ring.choice = None; ring.awaiting = None; }
            if expired { crate::log::warn("notice overlay: releasing unanswered presentation"); }
            release_options(app, old);
        }
    }
    let window = if destination.is_some() { overlay(app) } else { app.get_webview_window(LABEL) };
    let placed = destination.filter(|&dest| choosing || window.as_ref().is_some_and(|w| position(w, dest)));
    if let Some(current) = &mut call {
        current.options = choosing;
        current.gaming = crate::gaming_mode::active();
    }
    {
        let mut ring = RING.lock().unwrap();
        if choosing { ring.awaiting = Some(std::time::Instant::now()); }
        if !ring.display(version, call, placed) { return; }
        ARMED.store(0, Ordering::Release);
    }
    if let Some(window) = window {
        let _ = window.emit_to(LABEL, EVENT, ());
        if placed.is_none() { hide_idle(app); }
        else { crate::log::info("notice overlay: call placement requested"); }
    }
}

#[derive(Clone, Copy)]
struct Choice {
    id: u64,
    surface: isize,
    game: Target,
    owner: u32,
    created: Option<u64>,
}

#[cfg(windows)]
use windows_sys::Win32::{Foundation::HWND, UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId}};

#[cfg(windows)]
impl Choice {
    fn focused(self) -> bool { unsafe { GetForegroundWindow() as isize == self.surface } }
    fn valid(self) -> bool {
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(self.game.front as HWND, &mut pid); }
        pid != 0 && pid == self.owner && pid == self.game.pid && crate::launch_curtain::live_process_creation(pid) == self.created
    }
}

#[cfg(windows)]
pub(crate) fn ring_in_front(foreground: HWND) -> Option<u64> {
    if ARMED.load(Ordering::Acquire) == 0 || UNSEEN.load(Ordering::Acquire) { return None; }
    let ring = RING.lock().unwrap();
    if ring.choice.is_some() { return None; }
    ring.active(foreground as isize)
}

#[cfg(windows)]
pub(crate) fn choosing_in_game(foreground: HWND) -> bool {
    RING.lock().unwrap().choice.is_some_and(|choice| choice.game.front == foreground as isize)
}

#[cfg(windows)]
pub(crate) fn options_in_front(foreground: HWND) -> Option<u64> {
    if ARMED.load(Ordering::Acquire) == 0 { return None; }
    RING.lock().unwrap().options(foreground as isize)
}

#[cfg(windows)]
fn overlay_style(style: isize, choosing: bool) -> isize {
    use windows_sys::Win32::UI::WindowsAndMessaging::{WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT};
    let style = style | (WS_EX_LAYERED | WS_EX_TOOLWINDOW) as isize;
    let passive = (WS_EX_NOACTIVATE | WS_EX_TRANSPARENT) as isize;
    if choosing { (style | WS_EX_NOACTIVATE as isize) & !(WS_EX_TRANSPARENT as isize) } else { style | passive }
}

// Keep visibility and input styles in the same API. Tao still considers the
// window hidden after a native SWP_SHOWWINDOW; changing its focusable or
// ignore-cursor flags can therefore hide it right as the player presses Home.
#[cfg(windows)]
fn configure(hwnd: HWND, choosing: bool) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW,
        SetLayeredWindowAttributes, GWL_EXSTYLE, LWA_ALPHA};
    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let desired = overlay_style(style, choosing);
        if style != desired { SetWindowLongPtrW(hwnd, GWL_EXSTYLE, desired); }
        // WS_EX_LAYERED alone is not a painted window. Initialise its global
        // opacity at full strength, leaving the WebView's per-pixel alpha intact.
        GetWindowLongPtrW(hwnd, GWL_EXSTYLE) == desired
            && SetLayeredWindowAttributes(hwnd, 0, 255, LWA_ALPHA) != 0
    }
}

#[cfg(windows)]
fn release_options(app: &AppHandle, _choice: Choice) {
    // The game retained focus. Only restore click-through on the same layer.
    if let Some(window) = app.get_webview_window(LABEL) {
        if let Ok(hwnd) = window.hwnd() { make_passive(hwnd.0); }
    }
}

#[cfg(windows)]
fn make_passive(hwnd: HWND) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
    if !configure(hwnd, false) {
        // An invisible window must never trap the next click.
        unsafe { ShowWindow(hwnd, SW_HIDE); }
        crate::log::warn("notice overlay: failed to restore click-through");
    }
}

/// A short Home changes only the call column. The main window and the Control Center stay behind the game.
#[cfg(windows)]
pub(crate) fn request_options(app: &AppHandle, foreground: HWND) -> bool {
    use tauri::Emitter;
    let (id, game, revision) = {
        let ring = RING.lock().unwrap();
        if let Some(choice) = ring.choice { return choice.surface == foreground as isize; }
        let Some(id) = ring.active(foreground as isize) else { return false; };
        (id, ring.target.unwrap(), ring.revision)
    };
    if destination(false) != Some(game) { return true; }
    let Some(window) = app.get_webview_window(LABEL) else { return true; };
    let Ok(hwnd) = window.hwnd() else { return true; };
    let mut owner = 0;
    unsafe { GetWindowThreadProcessId(foreground, &mut owner); }
    let choice = Choice { id, game, surface: game.front, owner, created: crate::launch_curtain::live_process_creation(owner) };
    // SDL and the keyboard sampler already read the actions. Activating the
    // notification here would minimize the exclusive game and reset the mode.
    if choice.created.is_none() || !choice.valid() || surface_issue(hwnd.0, game).is_some() { return true; }
    if !configure(hwnd.0, true) {
        make_passive(hwnd.0);
        return true;
    }
    if !choice.focused() || !choice.valid() {
        make_passive(hwnd.0);
        crate::log::warn("notice overlay: game changed while opening options");
        return true;
    }
    let mut ring = RING.lock().unwrap();
    if ring.revision != revision || ring.active(game.front) != Some(id) {
        drop(ring);
        release_options(app, choice);
        return true;
    }
    crate::log::info("notice overlay: options shown without activating the window");
    ring.choice = Some(choice);
    ring.awaiting = Some(std::time::Instant::now());
    ring.visible.as_mut().unwrap().options = true;
    ring.ready = false;
    ring.revision += 1;
    ARMED.store(0, Ordering::Release);
    drop(ring);
    let _ = window.emit_to(LABEL, EVENT, ());
    true
}

#[cfg(windows)]
pub(crate) fn respond(app: &AppHandle, foreground: HWND, id: u64, accept: bool) -> bool {
    respond_checked(app, foreground, id, accept, None)
}

#[cfg(windows)]
fn respond_checked(app: &AppHandle, foreground: HWND, id: u64, accept: bool, revision: Option<u64>) -> bool {
    use tauri::Emitter;
    if unsafe { GetForegroundWindow() } != foreground { return false; }
    {
        let mut ring = RING.lock().unwrap();
        // A refresh can repaint the same call between the click and this lock.
        if revision.is_some_and(|expected| expected != ring.revision) { return false; }
        if ring.options(foreground as isize) != Some(id) || ARMED.swap(0, Ordering::AcqRel) != id { return false; }
        if let Some(shown) = &mut ring.visible {
            shown.pending = Some((if accept { "accept" } else { "decline" }).to_owned());
        }
        ring.ready = false;
        ring.awaiting = Some(std::time::Instant::now());
        ring.revision += 1;
    }
    app.emit_to("main", "aster-call-response", serde_json::json!({"id":id, "accept":accept})).is_ok()
}

#[tauri::command]
pub fn notice_overlay_choose(app: AppHandle, webview: Webview, revision: u64, accept: bool) -> bool {
    if webview.label() != LABEL { return false; }
    #[cfg(windows)] {
        let front = unsafe { GetForegroundWindow() };
        let id = {
            let ring = RING.lock().unwrap();
            if ring.revision != revision { return false; }
            ring.options(front as isize)
        };
        return id.is_some_and(|id| respond_checked(&app, front, id, accept, Some(revision)));
    }
    #[cfg(not(windows))] false
}

#[cfg(windows)]
fn hide_idle(app: &AppHandle) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
    let ring = RING.lock().unwrap();
    if ring.visible.is_some() || ring.choice.is_some()
        || VISIBLE_UNTIL.lock().unwrap().is_some_and(|until| until > std::time::Instant::now()) { return; }
    drop(ring);
    if let Some(window) = app.get_webview_window(LABEL) {
        if let Ok(hwnd) = window.hwnd() { unsafe { ShowWindow(hwnd.0, SW_HIDE) }; }
    }
}

#[cfg(windows)]
fn destination(volume: bool) -> Option<Target> {
    let target = foreground_target()?;
    let front = target.front as HWND;
    // A question or a splash of the game itself is still the game.
    let of_game = || crate::launcher::window_game_id(target.pid).is_some_and(|id| !id.starts_with("app:"));
    if !rehearsal() && (target.pid == std::process::id() || (!volume && !crate::launcher::foreground_is_tracked_game(front) && !of_game()
        && crate::launch_curtain::launching_renderer(front, std::time::Instant::now()).is_none())) { return None; }
    Some(target)
}

#[cfg(windows)]
fn foreground_target() -> Option<Target> {
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFO};
    unsafe {
        let front = GetForegroundWindow();
        if front.is_null() { return None; }
        let mut pid = 0;
        if GetWindowThreadProcessId(front, &mut pid) == 0 || pid == 0 { return None; }
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..MONITORINFO::default() };
        if GetMonitorInfoW(crate::eternal::screen_choice::monitor_for(front), &mut info) == 0 { return None; } // Core: the chosen screen (T25Screen)
        let b = info.rcMonitor;
        if b.right <= b.left || b.bottom <= b.top { return None; }
        Some(Target { front: front as isize, pid, left: b.left, top: b.top, right: b.right, bottom: b.bottom })
    }
}

/// Over a game that lowered the monitor's resolution the page is reduced with it: a notice keeps its share of the screen.
#[cfg(windows)]
fn fit_lowered(window: &tauri::WebviewWindow) {
    static APPLIED: AtomicU64 = AtomicU64::new(100);
    let Ok(hwnd) = window.hwnd() else { return; };
    let zoom = crate::fullscreen_layout::zoom_over_game(hwnd.0, None).unwrap_or(1.0);
    let percent = (zoom * 100.0).round() as u64;
    if APPLIED.load(Ordering::Relaxed) == percent { return; }
    match window.set_zoom(zoom) {
        Ok(()) => {
            APPLIED.store(percent, Ordering::Relaxed);
            crate::log::info(&format!("notice overlay: page at {percent}% for the resolution of the game"));
        }
        Err(error) => crate::log::warn(&format!("notice overlay: page size not set: {error}")),
    }
}

#[cfg(windows)]
fn position(window: &tauri::WebviewWindow, bounds: Target) -> bool {
    let placed = place(window, bounds);
    if placed { fit_lowered(window); }
    placed
}

#[cfg(windows)]
fn place(window: &tauri::WebviewWindow, bounds: Target) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowRect, SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE,
        SWP_NOZORDER, SWP_SHOWWINDOW};
    window.hwnd().is_ok_and(|hwnd| unsafe {
        let Some(bounds) = bounds.follow(foreground_target()) else { return false; };
        if !configure(hwnd.0, false) { return false; }
        if SetWindowPos(hwnd.0, HWND_TOPMOST, bounds.left, bounds.top, bounds.right - bounds.left,
            bounds.bottom - bounds.top, SWP_NOACTIVATE | SWP_SHOWWINDOW) == 0 { return false; }
        // A DPI change during the move can leave the overlay at a different logical size.
        // Correct its bounds without raising it again. The periodic surface check can retry.
        let mut now = windows_sys::Win32::Foundation::RECT::default();
        if GetWindowRect(hwnd.0, &mut now) == 0 { return true; }
        bounds.check_placement((now.left, now.top, now.right, now.bottom), foreground_target, |screen| {
            SetWindowPos(hwnd.0, std::ptr::null_mut(), screen.left, screen.top, screen.right - screen.left,
                screen.bottom - screen.top, SWP_NOACTIVATE | SWP_NOZORDER);
        })
    })
}

// Neither a successful SetWindowPos nor a WebView animation frame reports
// whether this window is actually stacked above the active game's frame.
#[cfg(windows)]
fn surface_issue(hwnd: HWND, bounds: Target) -> Option<&'static str> {
    use windows_sys::Win32::{Foundation::RECT, Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
        UI::WindowsAndMessaging::{GetLayeredWindowAttributes, GetWindow, GetWindowLongPtrW, GetWindowRect,
            IsIconic, IsWindowVisible, GWL_EXSTYLE, GW_HWNDPREV, LWA_ALPHA, WS_EX_TOPMOST}};
    unsafe {
        if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 { return Some("hidden"); }
        let mut cloak = 0u32;
        if DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED as u32, (&mut cloak as *mut u32).cast(), 4) >= 0
            && cloak != 0 { return Some("cloaked"); }
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if style != overlay_style(style, false) { return Some("passive-style"); }
        let (mut alpha, mut flags) = (0, 0);
        if GetLayeredWindowAttributes(hwnd, std::ptr::null_mut(), &mut alpha, &mut flags) == 0
            || flags & LWA_ALPHA == 0 || alpha != 255 { return Some("alpha"); }
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect) == 0 || (rect.left, rect.top, rect.right, rect.bottom)
            != (bounds.left, bounds.top, bounds.right, bounds.bottom) { return Some("bounds"); }
        if style & WS_EX_TOPMOST as isize == 0 { return Some("demoted"); }
        let mut above = hwnd;
        for _ in 0..128 {
            above = GetWindow(above, GW_HWNDPREV);
            if above.is_null() { return None; }
            if above as isize == bounds.front { return Some("behind-game"); }
        }
        Some("order-unknown")
    }
}

#[cfg(windows)]
fn check_surface(app: &AppHandle, bounds: Target, report: bool) {
    // This runs on the window thread. Never re-show on a different foreground
    // or change the interaction flags during explicit answer selection.
    if RING.lock().unwrap().choice.is_some() { return; }
    let Some(bounds) = bounds.follow(foreground_target()) else { return; };
    let Some(window) = app.get_webview_window(LABEL) else { return; };
    let Ok(hwnd) = window.hwnd() else { return; };
    // The scale of a new resolution can arrive after the window was placed.
    fit_lowered(&window);
    let issue = surface_issue(hwnd.0, bounds);
    if let Some(reason) = issue {
        if !matches!(reason, "cloaked" | "order-unknown") && position(&window, bounds) {
            let after = surface_issue(hwnd.0, bounds).unwrap_or("ok");
            if report || after == "ok" {
                crate::log::info(&format!("notice overlay: passive layer repaired reason={reason} after={after}"));
            }
        } else if report {
            crate::log::warn(&format!("notice overlay: passive layer unavailable reason={reason}"));
        }
    } else if report {
        crate::log::info("notice overlay: passive layer alpha=255 monitor=ok above_game=true");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn call(id: u64) -> Call {
        serde_json::from_value(serde_json::json!({"id":id,"position":"top-right","theme":"glass","options":true})).unwrap()
    }
    const GAME: Target = Target { front: 5, pid: 82, left: -1920, top: 0, right: 0, bottom: 1080 };

    #[test]
    fn core_look_follows_aster_mode_and_notices_from_the_clock() {
        // Core 3.3.0 (P4): Core's pill over games unless Aster mode is on or notices from the clock are off.
        assert!(core_look(None));
        assert!(core_look(Some(&serde_json::json!({}))));
        assert!(core_look(Some(&serde_json::json!({"eternal": {"asterMode": false}}))));
        assert!(!core_look(Some(&serde_json::json!({"eternal": {"asterMode": true}}))));
        assert!(!core_look(Some(&serde_json::json!({"eternal": {"noticesFromClock": false}}))));
    }

    #[test]
    fn overlay_corrects_only_the_current_game_monitor_after_a_dpi_change() {
        let stream = Target { left: 0, right: 3840, bottom: 2160, ..GAME };
        let twin = Target { left: 0, right: 1920, ..GAME };
        let smaller = (0, 0, 1536, 864);
        assert!(stream.check_placement((0, 0, 3840, 2160), || panic!(), |_| panic!()));
        for (requested, actual, current) in [
            (stream, smaller, stream),
            (stream, smaller, GAME),
            (GAME, (0, 0, 1920, 1080), GAME),
            (GAME, (0, 0, 3840, 2160), twin),
        ] {
            let mut placed = None;
            assert!(requested.check_placement(actual, || Some(current), |target| placed = Some(target)));
            assert_eq!(placed, Some(current));
        }
        assert!(stream.check_placement((0, 0, 1920, 1080), || Some(twin), |_| panic!()));
        for other in [None, Some(Target { pid: 90, ..GAME }), Some(Target { front: 6, ..GAME })] {
            assert!(!stream.check_placement(smaller, || other, |_| panic!()));
        }
    }

    #[test]
    fn passive_notice_follows_display_changes_only_for_the_original_window_and_process() {
        let moved = Target { left: 0, right: 3840, bottom: 2160, ..GAME };
        let resized = Target { right: 1280, bottom: 720, ..moved };
        for current in [GAME, moved, resized] {
            assert_eq!(GAME.follow(Some(current)), Some(current));
        }
        assert_eq!(GAME.follow(None), None);
        assert_eq!(GAME.follow(Some(Target { front: 8, ..moved })), None);
        assert_eq!(GAME.follow(Some(Target { pid: 83, ..moved })), None);
    }

    #[cfg(windows)]
    #[test]
    fn answer_options_toggle_only_input_and_keep_the_same_layer() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
            WS_EX_TOPMOST, WS_EX_TRANSPARENT};
        let blocked = (WS_EX_NOACTIVATE | WS_EX_TRANSPARENT) as isize;
        let layer = (WS_EX_LAYERED | WS_EX_TOOLWINDOW) as isize;
        for initial in [0, WS_EX_TOPMOST as isize, layer, blocked, layer | blocked] {
            let passive = overlay_style(initial, false);
            assert_eq!(passive, initial | blocked | layer);
            assert_eq!(overlay_style(passive, false), passive);
            let choosing = overlay_style(passive, true);
            assert_eq!(choosing, (initial | layer | WS_EX_NOACTIVATE as isize) & !(WS_EX_TRANSPARENT as isize));
            assert_eq!(overlay_style(choosing, false), passive);
        }
    }

    #[test]
    fn only_a_painted_choice_accepts_actions_on_the_correct_surface() {
        let mut ring = Ring::default();
        assert!(ring.request(81));
        assert!(ring.display(81, Some(call(12)), Some(GAME)));
        assert_eq!(ring.active(5), None);
        assert!(ring.rendered(1));
        assert_eq!(ring.active(5), Some(12));
        assert_eq!(ring.active(8), None);
        assert_eq!(ring.options(5), None);
        ring.choice = Some(Choice { id: 12, surface: 7, game: GAME, owner: 25, created: Some(72) });
        assert_eq!(ring.options(7), None);
        ring.visible.as_mut().unwrap().options = true;
        ring.ready = false;
        ring.revision += 1;
        assert!(!ring.rendered(1));
        assert_eq!(ring.options(7), None);
        assert!(ring.rendered(2));
        assert_eq!(ring.options(5), None);
        assert_eq!(ring.options(7), Some(12));
        // A passive game banner keeps the renderer as its input owner.
        ring.choice.as_mut().unwrap().surface = GAME.front;
        assert_eq!(ring.options(GAME.front), Some(12));
        assert_eq!(ring.options(7), None);
        ring.visible.as_mut().unwrap().pending = Some("accept".into());
        assert!(!ring.rendered(2));
        assert!(ring.request(82));
        assert!(ring.display(82, None, None));
        assert!(!ring.request(81));
        assert!(!ring.display(81, Some(call(12)), Some(GAME)));
        assert_eq!(ring.options(7), None);
        assert!(!ring.rendered(2));
    }

    #[test]
    fn delayed_ack_and_pending_reply_cannot_rearm_or_cross_calls() {
        let mut ring = Ring::default();
        assert!(ring.request(32));
        let mut answer = call(3);
        answer.pending = Some("decline".into());
        assert!(ring.display(32, Some(answer), Some(GAME)));
        assert!(!ring.rendered(1));
        assert!(ring.request(33));
        assert!(ring.display(33, Some(call(4)), Some(GAME)));
        assert!(!ring.rendered(1));
        assert!(ring.rendered(2));
        assert_eq!(ring.active(5), Some(4));
        assert!(ring.display(33, Some(call(4)), None));
        assert!(ring.visible.is_none());
        assert!(ring.display(33, Some(call(4)), Some(GAME)));
        assert!(!ring.rendered(2));
        assert!(ring.rendered(4));
    }

    #[test]
    fn delayed_notices_can_extend_only_a_live_deadline() {
        let now = std::time::Instant::now();
        let mut deadline = None;
        renew(&mut deadline, now, 3000);
        assert_eq!(deadline, None);
        deadline = Some(now);
        renew(&mut deadline, now, 3000);
        assert_eq!(deadline, Some(now));
        deadline = Some(now + Duration::from_secs(8));
        renew(&mut deadline, now, 1000);
        assert_eq!(deadline, Some(now + Duration::from_secs(8)));
        renew(&mut deadline, now, u64::MAX);
        assert_eq!(deadline, Some(now + Duration::from_millis(14500)));
    }

    #[test]
    fn oversized_artwork_falls_back_to_the_trophy_without_discarding_an_unlock() {
        for provider in ["steam", "epic", "ea", "gog", "xbox"] {
            let item = serde_json::json!({"category":"achievements","text":"First","media":{"provider":provider,"icon":"x".repeat(4096)}});
            let shown = bounded_notice(item).unwrap();
            assert_eq!(shown["media"]["provider"],provider);
            assert!(shown["media"].get("icon").is_none());
        }
        assert!(bounded_notice(serde_json::json!({"category":"system","text":"y".repeat(4096)})).is_none());
    }
}
