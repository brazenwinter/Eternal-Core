//! Core 1.3.0: a Steam download started from Core without Steam's own Install window on screen.
//!
//! Aster opens `steam://install/<appid>`, which brings Steam's Install window up over the TV. With
//! Gaming Mode › Steam › "Let Core run Steam updates" on (Steam's `.cef-enable-remote-debugging`
//! marker, eternal/steam_tools.rs), Core asks Steam's own install wizard through the same UI connection
//! Aster uses for updates (steam_update_client.rs): it opens the wizard for the game, keeps its window
//! out of sight, and presses on through the folder step with Steam's own choice of folder, as the
//! window's Install button does. Steps that are the player's to answer (a licence agreement, a CD key,
//! a password, a free licence, a sign-up) are never answered by Core: the window comes back on screen
//! for them. Once Steam lists the download, Aster's own follower (steam_install.rs) tracks it, so it
//! shows in Activities like any download.
//!
//! Core 2.1.0 (2.0.0 tour: "downloads now just say queued in Steam… seamless, high priority"). The wizard never
//! completed when Steam answered before it had signed in, or when one Continue left it on the folder step, and Core
//! called that "queued". Now: Core waits until Steam is signed in and knows the game (Steam's window comes forward if
//! it wants a sign-in), picks the folder before Continue, counts Complete as done, retries once, and then puts the
//! game at the front of Steam's queue and starts it. "Queued" is said only while Steam's own queue lists others
//! ahead of it. A wizard that still stalls is the player's: Steam's window comes to the front ("Answer in Steam").

use serde::Serialize;

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// started (Core follows it), needs_you (Steam's window is in front), off, unreachable (Steam didn't answer),
    /// failed, unsupported.
    pub state: &'static str,
    /// Steam's own words for a failure, when it gave any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl Outcome {
    fn of(state: &'static str) -> Self { Self { state, detail: None } }
}

/// Steam's own page, and nothing else, answers these expressions.
const PAGE_GUARD: &str = "(location.origin + location.pathname) === 'https://steamloopback.host/index.html' && document.title === 'SharedJSContext'";

/// Core 2.1.0: whether Steam is signed in and knows the game yet. Steam answers its UI connection a while before it
/// has signed in and loaded the library; a wizard opened then never completes (2.0.0 tour: "queued in Steam" for ever).
/// Each signal is null when this Steam doesn't have it, so an unknown shape never blocks the download.
#[cfg_attr(not(windows), allow(dead_code))]
fn ready_expression(appid: u32) -> String {
    format!(
        "{PAGE_GUARD} && (async () => {{
            const app = globalThis.App, store = globalThis.appStore;
            let signed = null;
            if (app && typeof app === 'object') {{
                if (app.m_CurrentUser) signed = true;
                else if (typeof app.BFinishedInitStageOne === 'function') signed = !!app.BFinishedInitStageOne() && !!app.m_CurrentUser;
                else if ('m_CurrentUser' in app) signed = false;
            }}
            let known = null;
            if (typeof store?.GetAppOverviewByAppID === 'function') {{ try {{ known = !!store.GetAppOverviewByAppID({appid}); }} catch {{ known = null; }} }}
            const wizard = typeof globalThis.SteamClient?.Installs?.OpenInstallWizard === 'function';
            return {{ signed, known, wizard }};
        }})()"
    )
}

/// Steam's install wizard, in its SharedJSContext. EInstallMgrState as Steam's client defines it:
/// 1 setup, 2 waiting for a licence, 3 free licence, 4 CD key, 5 waiting for app info, 6 password, 7 folder (ShowConfig),
/// 8 licence agreements, 9 creating the app, 10 reading media, 11 change media, 12 legacy CD keys, 13 sign-up,
/// 14 complete, 15 failed, 16 cancelled.
///
/// Core 2.1.0 (2.0.0 tour, "seamless"): the folder step gets Steam's own folder (or its default library) before
/// Continue, pressed again if Steam didn't move on; Complete counts as done; while Steam is still working (1, 2, 5,
/// 9, 10) the wizard gets up to 45 s. Once Steam lists the download it goes to the front of Steam's queue and starts
/// unless another download is running, which Steam's own queue then shows ahead of it ("2nd in line").
#[cfg_attr(not(windows), allow(dead_code))]
fn install_expression(appid: u32) -> String {
    format!(
        "{PAGE_GUARD} && (async () => {{
            const installs = globalThis.SteamClient?.Installs;
            const downloads = globalThis.SteamClient?.Downloads;
            if (['OpenInstallWizard', 'RegisterForShowInstallWizard', 'ContinueInstall'].some((name) => typeof installs?.[name] !== 'function')
                || typeof downloads?.RegisterForDownloadItems !== 'function') return {{ state: 'unsupported' }};
            let info, queue = [];
            const wizard = installs.RegisterForShowInstallWizard((value) => {{ info = value; }});
            const items = downloads.RegisterForDownloadItems((_, lists) => {{
                const device = (Array.isArray(lists) ? lists : []).find((list) => String(list?.remote_client_id) === '0');
                queue = Array.isArray(device?.item_data) ? device.item_data : [];
            }});
            const pause = (ms) => new Promise((done) => setTimeout(done, ms));
            const until = async (test, ms) => {{
                const end = Date.now() + ms;
                while (Date.now() < end) {{ if (test()) return true; await pause(150); }}
                return test();
            }};
            const mine = () => queue.find((entry) => entry?.appid === {appid});
            const running = (entry) => entry?.active === true && entry?.paused !== true;
            const ahead = () => {{
                const me = mine();
                if (!me || running(me)) return 0;
                const at = Number(me.queue_index);
                return queue.filter((entry) => entry?.appid !== {appid} && (running(entry)
                    || (entry?.active !== true && Number(entry?.queue_index) >= 0 && at >= 0 && Number(entry.queue_index) < at))).length;
            }};
            const folderOf = (value) => {{
                for (const key of ['iInstallFolder', 'nInstallFolder']) {{ const n = Number(value?.[key]); if (Number.isInteger(n) && n >= 0) return n; }}
                return -1;
            }};
            const defaultFolder = async () => {{
                try {{
                    const folders = await globalThis.SteamClient?.InstallFolder?.GetInstallFolders?.();
                    const list = Array.isArray(folders) ? folders : [];
                    const chosen = list.find((folder) => folder?.bIsDefaultFolder) ?? list[0];
                    const n = Number(chosen?.nFolderIndex);
                    return Number.isInteger(n) && n >= 0 ? n : 0;
                }} catch {{ return 0; }}
            }};
            const refresh = async () => {{
                if (typeof installs.GetInstallManagerInfo !== 'function') return;
                try {{ const now = await installs.GetInstallManagerInfo(); if (now && typeof now === 'object') info = now; }} catch {{}}
            }};
            try {{
                await installs.OpenInstallWizard([{appid}]);
                let presses = 0, pressed = 0, complete = false, step = -1;
                const hard = Date.now() + 45000;
                let end = Date.now() + 20000;
                while (Date.now() < end) {{
                    if (mine()) break;
                    await refresh();
                    step = Number(info?.eInstallState);
                    if ([3, 4, 6, 8, 11, 12, 13].includes(step)) return {{ state: 'needs_you', step }};
                    if (step === 15) return {{ state: 'failed', step, detail: String(info?.errorDetail || '') }};
                    if (step === 16) return {{ state: 'failed', step, detail: '' }};
                    if (step === 14) {{ complete = true; break; }}
                    if ([1, 2, 5, 9, 10].includes(step)) end = Math.max(end, Math.min(hard, Date.now() + 5000));
                    if (step === 7 && presses < 3 && Date.now() - pressed > 1500) {{
                        presses += 1; pressed = Date.now();
                        const folder = folderOf(info) >= 0 ? folderOf(info) : await defaultFolder();
                        if (typeof installs.SetInstallFolder === 'function') {{ try {{ await installs.SetInstallFolder(folder); }} catch {{}} }}
                        await installs.ContinueInstall();
                        end = Math.max(end, Math.min(hard, Date.now() + 8000));
                    }}
                    await pause(150);
                }}
                if (!mine() && !complete) return {{ state: 'slow', step, presses }};
                // Steam lists the download a moment after Complete.
                await until(() => !!mine(), 6000);
                if (!mine()) return {{ state: 'started', listed: false, ahead: 0, step }};
                try {{ if (typeof downloads.SetQueueIndex === 'function') await downloads.SetQueueIndex({appid}, 0, '0'); }} catch {{}}
                if (!queue.some((entry) => entry?.appid !== {appid} && running(entry)) && typeof downloads.ResumeAppUpdate === 'function') {{
                    try {{ await downloads.ResumeAppUpdate({appid}, '0'); }} catch {{}}
                }}
                await until(() => running(mine()) || ahead() > 0, 4000);
                return {{ state: 'started', listed: true, ahead: ahead(), active: running(mine()), step }};
            }} finally {{
                try {{ wizard?.unregister?.(); items?.unregister?.(); }} catch {{}}
            }}
        }})()"
    )
}

/// Core 2.1.0: where the download stands in Steam's own Downloads list: listed, running, paused, and how many are
/// ahead of it. Reads only.
#[cfg_attr(not(windows), allow(dead_code))]
fn queue_expression(appid: u32) -> String {
    format!(
        "{PAGE_GUARD} && (async () => {{
            const downloads = globalThis.SteamClient?.Downloads;
            if (typeof downloads?.RegisterForDownloadItems !== 'function') return null;
            let queue;
            const items = downloads.RegisterForDownloadItems((_, lists) => {{
                const device = (Array.isArray(lists) ? lists : []).find((list) => String(list?.remote_client_id) === '0');
                queue = Array.isArray(device?.item_data) ? device.item_data : [];
            }});
            try {{
                const end = Date.now() + 2000;
                while (!queue && Date.now() < end) await new Promise((done) => setTimeout(done, 100));
                if (!queue) return null;
                const running = (entry) => entry?.active === true && entry?.paused !== true;
                const me = queue.find((entry) => entry?.appid === {appid});
                if (!me) return {{ listed: false, active: false, paused: false, ahead: 0 }};
                const at = Number(me.queue_index);
                const ahead = running(me) ? 0 : queue.filter((entry) => entry?.appid !== {appid} && (running(entry)
                    || (entry?.active !== true && Number(entry?.queue_index) >= 0 && at >= 0 && Number(entry.queue_index) < at))).length;
                return {{ listed: true, active: running(me), paused: me.paused === true, ahead }};
            }} finally {{
                try {{ items?.unregister?.(); }} catch {{}}
            }}
        }})()"
    )
}

#[cfg(windows)]
mod window {
    //! Steam's Install window for this game, kept out of sight while Core presses on, and brought back
    //! when a step is the player's. Only visible top-level windows of Steam's own processes are touched.
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};
    use windows_sys::Win32::Foundation::{HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
        SetForegroundWindow, ShowWindowAsync, SW_HIDE, SW_SHOW};

    #[derive(Clone, Default)]
    pub struct Hidden(Arc<Mutex<Vec<usize>>>, Arc<AtomicBool>);

    struct Search { pids: Vec<u32>, name: String, found: Vec<HWND> }

    unsafe extern "system" fn visit(hwnd: HWND, search: LPARAM) -> i32 {
        let search = unsafe { &mut *(search as *mut Search) };
        if unsafe { IsWindowVisible(hwnd) } == 0 { return 1; }
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        if !search.pids.contains(&pid) { return 1; }
        let mut text = [0u16; 256];
        let length = unsafe { GetWindowTextW(hwnd, text.as_mut_ptr(), text.len() as i32) };
        if length <= 0 { return 1; }
        let title = String::from_utf16_lossy(&text[..length as usize]).to_lowercase();
        // Steam's window reads «Install - <game>»; another language keeps the game's name in it.
        if title.starts_with("install") || (!search.name.is_empty() && title.contains(&search.name) && title != "steam") {
            search.found.push(hwnd);
        }
        1
    }

    fn steam_windows(name: &str) -> Vec<HWND> {
        let mut pids = crate::eternal::procs::pids_named("steamwebhelper.exe");
        pids.extend(crate::eternal::procs::pids_named("steam.exe"));
        if pids.is_empty() { return Vec::new(); }
        let mut search = Search { pids, name: name.to_lowercase(), found: Vec::new() };
        unsafe { EnumWindows(Some(visit), &mut search as *mut Search as LPARAM) };
        search.found
    }

    impl Hidden {
        /// Hides the game's Install window whenever it shows, for up to `limit` or until stopped.
        pub fn watch(name: String, limit: Duration) -> Self {
            let hidden = Self::default();
            let keep = hidden.clone();
            std::thread::spawn(move || {
                let end = Instant::now() + limit;
                while Instant::now() < end && !keep.1.load(Ordering::Relaxed) {
                    for hwnd in steam_windows(&name) {
                        if unsafe { ShowWindowAsync(hwnd, SW_HIDE) } != 0 {
                            let mut list = keep.0.lock().unwrap();
                            if !list.contains(&(hwnd as usize)) {
                                list.push(hwnd as usize);
                                crate::log::info("steam install: Steam's Install window kept out of sight");
                            }
                        }
                    }
                    std::thread::sleep(Duration::from_millis(60));
                }
            });
            hidden
        }

        pub fn stop(&self) { self.1.store(true, Ordering::Relaxed); }

        /// The player's step: the window comes back, in front. Core 2.1.0: also a window Steam opened for the game that
        /// Core never hid (it showed after the watch ended). Answers how many came forward.
        pub fn show(&self, name: &str) -> usize {
            self.stop();
            std::thread::sleep(Duration::from_millis(80));
            let mut windows: Vec<usize> = self.0.lock().unwrap().drain(..).collect();
            for hwnd in steam_windows(name) { if !windows.contains(&(hwnd as usize)) { windows.push(hwnd as usize); } }
            for &hwnd in &windows {
                let hwnd = hwnd as HWND;
                unsafe { ShowWindowAsync(hwnd, SW_SHOW); SetForegroundWindow(hwnd); }
            }
            windows.len()
        }
    }
}

#[cfg(windows)]
fn manifest_started(appid: u32) -> bool {
    crate::library::steam::manifest_path(appid).as_deref().and_then(crate::library::steam::read_manifest)
        .is_some_and(|manifest| manifest.transfer_phase().is_some())
}

#[cfg(windows)]
fn manifest_installed(appid: u32) -> bool {
    crate::library::steam::manifest_path(appid).as_deref().and_then(crate::library::steam::read_manifest)
        .is_some_and(|manifest| manifest.installed())
}

/// Core 2.0.0: Steam is making room on the disk for the game (its manifest's preallocating bit).
#[cfg(windows)]
fn manifest_preallocating(appid: u32) -> bool {
    const PREALLOCATING: u32 = 524_288;
    crate::library::steam::manifest_path(appid).as_deref().and_then(crate::library::steam::read_manifest)
        .is_some_and(|manifest| manifest.flags & PREALLOCATING != 0)
}

/// Core 2.0.0: one step of a Steam download Core started, for the Library's row and the game page
/// (`core-steam-install`). 2.1.0: steam (Steam is starting), starting, disk, needs_you (Steam's window is in front for
/// the player), queued (only when Steam's own queue has others ahead: `ahead`), running (Steam is on it: Core's words
/// give way to its progress), started (Aster's follower has it), and the endings off, unreachable (Steam didn't
/// answer), unsupported, failed and gave_up.
#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub id: String,
    pub phase: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ahead: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

fn say(app: &tauri::AppHandle, id: &str, phase: &'static str, ahead: Option<u32>, detail: Option<String>) {
    use tauri::Emitter;
    let _ = app.emit("core-steam-install", Step { id: id.to_owned(), phase, ahead, detail });
}

/// Core 2.1.0: one start per game at a time (a second press, or Retry while the first is still at work, does nothing).
static STARTING: std::sync::Mutex<Vec<u32>> = std::sync::Mutex::new(Vec::new());
/// Games whose place in Steam's queue Core is watching (one watcher each).
#[cfg_attr(not(windows), allow(dead_code))]
static WATCHED: std::sync::Mutex<Vec<u32>> = std::sync::Mutex::new(Vec::new());

struct Claim(u32, &'static std::sync::Mutex<Vec<u32>>);
impl Claim {
    fn take(appid: u32, list: &'static std::sync::Mutex<Vec<u32>>) -> Option<Self> {
        let mut held = list.lock().ok()?;
        if held.contains(&appid) { return None; }
        held.push(appid);
        Some(Self(appid, list))
    }
}
impl Drop for Claim {
    fn drop(&mut self) { if let Ok(mut held) = self.1.lock() { held.retain(|n| *n != self.0); } }
}

/// Core 2.0.0 ("Waiting for Steam is unacceptable", 1.4.0 tour): starts the download in its own task and returns at
/// once. The row stays in the Library and follows each step as Core's own words (`core-steam-install`).
pub fn begin(app: &tauri::AppHandle, id: &str, name: &str) -> &'static str {
    let Some(appid) = id.strip_prefix("steam:").and_then(|n| n.parse::<u32>().ok()).filter(|n| *n > 0) else { return "failed" };
    if !super::steam_tools::state().remote_control { return "off"; }
    let Some(claim) = Claim::take(appid, &STARTING) else { return "accepted" };
    let (app, id, name) = (app.clone(), id.to_owned(), name.to_owned());
    tauri::async_runtime::spawn(async move {
        let _claim = claim;
        say(&app, &id, "starting", None, None);
        let outcome = install_with(&app, &id, &name, true).await;
        // started, queued and needs_you report their own steps as they go; the rest end the row.
        if !matches!(outcome.state, "started" | "queued" | "needs_you") {
            say(&app, &id, outcome.state, None, outcome.detail.clone());
        }
    });
    "accepted"
}

/// Starts the download of a Steam game that isn't installed, out of sight. Never opens Steam's window
/// unless a step is the player's own.
#[cfg(windows)]
pub async fn install(app: &tauri::AppHandle, id: &str, name: &str) -> Outcome { install_with(app, id, name, false).await }

/// What Steam answered to one of Core's questions, within `limit`; None when it didn't (no connection, no answer).
#[cfg(windows)]
async fn ask(expression: &str, limit: std::time::Duration) -> Option<serde_json::Value> {
    let owner = crate::steam_update_client::owner_or_start().await.ok()?;
    let ask = async {
        let socket = crate::steam_update_client::connect(owner).await?;
        crate::steam_update_client::evaluate_value(socket, expression).await
    };
    tokio::time::timeout(limit, ask).await.ok().flatten()
}

/// Core 2.1.0: Steam's state of readiness. Some(true) ready, Some(false) waiting on the player (signed out), None not
/// yet (or no answer).
#[cfg(windows)]
async fn ready(appid: u32) -> Option<bool> {
    let answer = ask(&ready_expression(appid), std::time::Duration::from_secs(4)).await?;
    if answer["wizard"].as_bool() != Some(true) { return None; }
    match (answer["signed"].as_bool(), answer["known"].as_bool()) {
        (Some(false), _) => Some(false),
        (_, Some(false)) => None,
        _ => Some(true),
    }
}

/// Core 2.1.0: brings Steam's own window to the front, for a step that is the player's (signing in, a dialog Core
/// couldn't find). Steam's URL opens its window; nothing else is pressed.
#[cfg(windows)]
fn bring_steam_forward(target: &str) {
    if let Err(error) = crate::launcher::open_external(target) { crate::log::warn(&format!("steam install: couldn't bring Steam forward: {error}")); }
}

#[cfg(windows)]
async fn install_with(app: &tauri::AppHandle, id: &str, name: &str, steps: bool) -> Outcome {
    use std::time::{Duration, Instant};
    let step = |phase: &'static str, ahead: Option<u32>| if steps { say(app, id, phase, ahead, None) };
    let Some(appid) = id.strip_prefix("steam:").and_then(|n| n.parse::<u32>().ok()).filter(|n| *n > 0) else {
        return Outcome { state: "failed", detail: Some("Not a Steam game".into()) };
    };
    if !super::steam_tools::state().remote_control { return Outcome::of("off"); }
    // Already on its way (a press while Steam lists it, or Steam started it by itself): follow it.
    if manifest_started(appid) {
        return hand_over(app, id, appid, steps).await;
    }
    // Steam closed: started in the background, as for updates ("Starting Steam…" only then).
    if !crate::steam_update_client::available() { step("steam", None); }
    if crate::steam_update_client::owner_or_start().await.is_err() { return Outcome::of("unreachable"); }

    // Signed in and ready, not just running: the wizard opened earlier never completes.
    let mut asked_player = false;
    let started_wait = Instant::now();
    loop {
        match ready(appid).await {
            Some(true) => break,
            Some(false) => {
                // Signed out: Steam's own sign-in is the player's. Its window comes forward, and Core waits for it.
                if !asked_player {
                    asked_player = true;
                    bring_steam_forward("steam://open/main");
                    step("needs_you", None);
                    crate::log::info(&format!("steam install {id}: Steam isn't signed in yet; its window is in front"));
                }
                if started_wait.elapsed() > Duration::from_secs(5 * 60) { return Outcome::of("unreachable"); }
            }
            None if !asked_player && started_wait.elapsed() > Duration::from_secs(45) => {
                crate::log::info(&format!("steam install {id}: Steam didn't say it was ready in 45 s; asking anyway"));
                break;
            }
            None if started_wait.elapsed() > Duration::from_secs(5 * 60) => return Outcome::of("unreachable"),
            None => {}
        }
        tokio::time::sleep(Duration::from_millis(1500)).await;
    }
    if asked_player { step("starting", None); }

    // The wizard, out of sight; once more if Steam didn't answer or stalled.
    let mut answer = None;
    // One watch for both tries, so a window hidden on the first comes back if the second needs the player.
    let hidden = window::Hidden::watch(name.to_owned(), Duration::from_secs(130));
    for attempt in 1..=2 {
        answer = ask(&install_expression(appid), Duration::from_secs(60)).await;
        let state = answer.as_ref().and_then(|value| value["state"].as_str()).unwrap_or("unreachable");
        crate::log::info(&format!("steam install {id}: wizard {state} (step {}, try {attempt})",
            answer.as_ref().and_then(|value| value["step"].as_i64()).unwrap_or(-1)));
        if !matches!(state, "slow" | "unreachable") || manifest_started(appid) { break; }
        if attempt == 1 { tokio::time::sleep(Duration::from_secs(2)).await; }
    }
    let state = answer.as_ref().and_then(|value| value["state"].as_str()).unwrap_or("unreachable");
    let outcome = match state {
        _ if manifest_started(appid) => { hidden.stop(); hand_over(app, id, appid, steps).await }
        "started" => {
            hidden.stop();
            let ahead = answer.as_ref().and_then(|value| value["ahead"].as_u64()).map(|n| n as u32).filter(|n| *n > 0);
            if ahead.is_some() { step("queued", ahead); }
            hand_over(app, id, appid, steps).await
        }
        "needs_you" => {
            // Steam's dialog is the player's to answer: it comes to the front, and Core follows once Steam lists it.
            if hidden.show(name) == 0 { bring_steam_forward(&format!("steam://install/{appid}")); }
            step("needs_you", None);
            follow_when_listed(app.clone(), id.to_owned(), appid, Duration::from_secs(10 * 60), steps);
            Outcome::of("needs_you")
        }
        "failed" => {
            hidden.show(name);
            let detail = answer.as_ref().and_then(|value| value["detail"].as_str()).map(str::trim).filter(|text| !text.is_empty())
                .map(|text| text.chars().take(200).collect());
            Outcome { state: "failed", detail }
        }
        "unsupported" => { hidden.stop(); Outcome::of("unsupported") }
        // Stalled twice in Steam's wizard: whatever it waits on is shown to the player, never called "queued".
        "slow" => {
            if hidden.show(name) == 0 { bring_steam_forward(&format!("steam://install/{appid}")); }
            step("needs_you", None);
            follow_when_listed(app.clone(), id.to_owned(), appid, Duration::from_secs(10 * 60), steps);
            Outcome::of("needs_you")
        }
        // No answer twice: Steam didn't answer (the row says so, with Retry).
        _ => { hidden.stop(); Outcome::of("unreachable") }
    };
    crate::log::info(&format!("steam install {id}: {}", outcome.state));
    outcome
}

/// Core 2.1.0: Steam took the download. Waits for its record (Steam writes it as it creates the app), hands the row to
/// Aster's follower, which reads Steam's Downloads page every 2 s, and watches Steam's queue for the row's place in
/// line.
#[cfg(windows)]
async fn hand_over(app: &tauri::AppHandle, id: &str, appid: u32, steps: bool) -> Outcome {
    use std::time::Duration;
    let mut disk = false;
    for _ in 0..120 {
        if manifest_started(appid) { break; }
        if steps && !disk && manifest_preallocating(appid) { disk = true; say(app, id, "disk", None, None); }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    if !manifest_started(appid) {
        // Listed but not written yet: followed as soon as it is.
        follow_when_listed(app.clone(), id.to_owned(), appid, Duration::from_secs(30 * 60), steps);
        return Outcome::of("started");
    }
    match crate::steam_install::start(app, id, false) {
        Ok(()) => {
            if steps { say(app, id, "started", None, None); }
            watch_queue(app.clone(), id.to_owned(), appid, steps);
        }
        Err(error) => crate::log::warn(&format!("steam install {id}: couldn't follow the download: {error}")),
    }
    Outcome::of("started")
}

/// Follows a download once Steam lists it (after the player's own step, or a slow write). 2.0.0: with `steps`, says
/// "disk" and "started" as they happen. 2.1.0: "gave_up" only when Steam never took it, and Steam's queue is read for
/// the row's place in line meanwhile.
#[cfg(windows)]
fn follow_when_listed(app: tauri::AppHandle, id: String, appid: u32, limit: std::time::Duration, steps: bool) {
    tauri::async_runtime::spawn(async move {
        let end = std::time::Instant::now() + limit;
        let mut disk = false;
        let mut said: Option<Option<u32>> = None;
        let mut checks = 0u32;
        while std::time::Instant::now() < end {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            if steps && !disk && manifest_preallocating(appid) { disk = true; say(&app, &id, "disk", None, None); }
            if manifest_started(appid) {
                match crate::steam_install::start(&app, &id, false) {
                    Ok(()) => {
                        if steps { say(&app, &id, "started", None, None); }
                        watch_queue(app.clone(), id.clone(), appid, steps);
                    }
                    Err(error) => crate::log::warn(&format!("steam install {id}: couldn't follow the download: {error}")),
                }
                return;
            }
            if manifest_installed(appid) { return; }
            // Every 6 s, where Steam's queue has it: "queued" only when Steam itself lists others ahead.
            checks += 1;
            if steps && checks % 3 == 0 {
                // Once Steam lists it, the row leaves "Answer in Steam": queued with its place, or Steam's own progress.
                if let Some(place) = ask(&queue_expression(appid), std::time::Duration::from_secs(4)).await.filter(|place| place["listed"].as_bool() == Some(true)) {
                    let ahead = place["ahead"].as_u64().map(|n| n as u32).filter(|n| *n > 0);
                    if said != Some(ahead) {
                        say(&app, &id, if ahead.is_some() { "queued" } else { "running" }, ahead, None);
                        said = Some(ahead);
                    }
                }
            }
        }
        if steps { say(&app, &id, "gave_up", None, None); }
    });
}

/// Core 2.1.0: while Aster's follower shows the download, Core reads Steam's own queue every few seconds so the row
/// says "Queued in Steam · 2nd in line" only while Steam lists others ahead of it, and Steam's progress otherwise.
/// Stops once the game is installed, or Steam no longer lists it.
#[cfg(windows)]
fn watch_queue(app: tauri::AppHandle, id: String, appid: u32, steps: bool) {
    if !steps { return; }
    let Some(claim) = Claim::take(appid, &WATCHED) else { return };
    tauri::async_runtime::spawn(async move {
        let _claim = claim;
        let end = std::time::Instant::now() + std::time::Duration::from_secs(12 * 60 * 60);
        let mut said: Option<Option<u32>> = None;
        let mut missing = 0;
        while std::time::Instant::now() < end {
            tokio::time::sleep(std::time::Duration::from_secs(3)).await;
            if manifest_installed(appid) { break; }
            let Some(place) = ask(&queue_expression(appid), std::time::Duration::from_secs(4)).await else { continue };
            if place["listed"].as_bool() != Some(true) {
                missing += 1;
                if missing >= 5 && !manifest_started(appid) { break; }
                continue;
            }
            missing = 0;
            let ahead = place["ahead"].as_u64().map(|n| n as u32).filter(|n| *n > 0);
            // The first read always speaks, so a "queued" said before the hand-over is put right.
            if said != Some(ahead) {
                say(&app, &id, if ahead.is_some() { "queued" } else { "running" }, ahead, None);
                said = Some(ahead);
            }
        }
        if matches!(said, Some(Some(_))) { say(&app, &id, "running", None, None); }
    });
}

#[cfg(not(windows))]
pub async fn install(_app: &tauri::AppHandle, _id: &str, _name: &str) -> Outcome { Outcome::of("unreachable") }

#[cfg(not(windows))]
async fn install_with(_app: &tauri::AppHandle, _id: &str, _name: &str, _steps: bool) -> Outcome { Outcome::of("unreachable") }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_wizard_is_asked_only_on_steams_own_page_and_never_answers_the_players_steps() {
        for text in [install_expression(570), ready_expression(570), queue_expression(570)] {
            assert!(text.starts_with(PAGE_GUARD));
        }
        let text = install_expression(570);
        assert!(text.contains("OpenInstallWizard([570])"));
        assert!(text.contains("[3, 4, 6, 8, 11, 12, 13].includes(step)"));
        // Continue only on the folder step, at most three times.
        assert_eq!(text.matches("ContinueInstall()").count(), 1);
        assert!(text.contains("step === 7 && presses < 3"));
        assert!(text.contains("SetQueueIndex(570, 0, '0')"));
    }

    #[test]
    fn one_start_per_game() {
        let first = Claim::take(u32::MAX, &STARTING).unwrap();
        assert!(Claim::take(u32::MAX, &STARTING).is_none());
        drop(first);
        assert!(Claim::take(u32::MAX, &STARTING).is_some());
    }
}
