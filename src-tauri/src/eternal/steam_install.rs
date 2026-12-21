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

use serde::Serialize;

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// started (Core follows it), queued (Steam has it, not on disk yet), off, unreachable, needs_you, failed,
    /// unsupported.
    pub state: &'static str,
    /// Steam's own words for a failure, when it gave any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl Outcome {
    fn of(state: &'static str) -> Self { Self { state, detail: None } }
}

/// Steam's install wizard, in its SharedJSContext. EInstallMgrState as Steam's client defines it:
/// 3 free licence, 4 CD key, 6 password, 7 folder (ShowConfig), 8 licence agreements, 9 creating the
/// app, 11 change media, 12 legacy CD keys, 13 sign-up, 14 complete, 15 failed, 16 cancelled. The
/// download counts as started only once Steam's Downloads list has the game, whatever the numbers say.
#[cfg_attr(not(windows), allow(dead_code))]
fn install_expression(appid: u32) -> String {
    format!(
        "(location.origin + location.pathname) === 'https://steamloopback.host/index.html' && document.title === 'SharedJSContext' && (async () => {{
            const installs = globalThis.SteamClient?.Installs;
            const downloads = globalThis.SteamClient?.Downloads;
            if (['OpenInstallWizard', 'RegisterForShowInstallWizard', 'ContinueInstall'].some((name) => typeof installs?.[name] !== 'function')
                || typeof downloads?.RegisterForDownloadItems !== 'function') return {{ state: 'unsupported' }};
            let info, listed = false, ahead = -1;
            const wizard = installs.RegisterForShowInstallWizard((value) => {{ info = value; }});
            const items = downloads.RegisterForDownloadItems((_, lists) => {{
                const device = (Array.isArray(lists) ? lists : []).find((list) => String(list?.remote_client_id) === '0');
                const queue = Array.isArray(device?.item_data) ? device.item_data : [];
                listed = queue.some((entry) => entry?.appid === {appid});
                const at = queue.findIndex((entry) => entry?.appid === {appid});
                ahead = at >= 0 ? at : queue.length;
            }});
            const pause = (ms) => new Promise((done) => setTimeout(done, ms));
            try {{
                await installs.OpenInstallWizard([{appid}]);
                let pressed = -1;
                const end = Date.now() + 20000;
                while (Date.now() < end) {{
                    if (listed) return {{ state: 'started' }};
                    const step = Number(info?.eInstallState);
                    if ([3, 4, 6, 8, 11, 12, 13].includes(step)) return {{ state: 'needs_you', step }};
                    if (step === 15) return {{ state: 'failed', detail: String(info?.errorDetail || '') }};
                    if (step === 16) return {{ state: 'failed', detail: '' }};
                    if (step === 7 && pressed !== 7) {{ pressed = 7; await installs.ContinueInstall(); }}
                    await pause(150);
                }}
                // Core 1.4.0: slow is not a step of the player's: Core checks Steam's Downloads list a while longer.
                return {{ state: listed ? 'started' : 'slow', step: Number(info?.eInstallState), ahead }};
            }} finally {{
                try {{ wizard?.unregister?.(); items?.unregister?.(); }} catch {{}}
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

        /// The player's step: the window comes back, in front.
        pub fn show(&self) {
            self.stop();
            std::thread::sleep(Duration::from_millis(80));
            for hwnd in self.0.lock().unwrap().drain(..) {
                let hwnd = hwnd as HWND;
                unsafe { ShowWindowAsync(hwnd, SW_SHOW); SetForegroundWindow(hwnd); }
            }
        }
    }
}

#[cfg(windows)]
fn manifest_started(appid: u32) -> bool {
    crate::library::steam::manifest_path(appid).as_deref().and_then(crate::library::steam::read_manifest)
        .is_some_and(|manifest| manifest.transfer_phase().is_some())
}

/// Core 2.0.0: Steam is making room on the disk for the game (its manifest's preallocating bit).
#[cfg(windows)]
fn manifest_preallocating(appid: u32) -> bool {
    const PREALLOCATING: u32 = 524_288;
    crate::library::steam::manifest_path(appid).as_deref().and_then(crate::library::steam::read_manifest)
        .is_some_and(|manifest| manifest.flags & PREALLOCATING != 0)
}

/// Core 2.0.0: one step of a Steam download Core started, for the Library's row and the game page
/// (`core-steam-install`). starting, disk, queued (with how many are ahead), needs_you, started, gave_up, and the
/// endings off, unreachable, unsupported, failed.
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

/// Core 2.0.0 ("Waiting for Steam is unacceptable", 1.4.0 tour): starts the download in its own task and returns at
/// once. The row stays in the Library and follows each step as Core's own words (`core-steam-install`).
pub fn begin(app: &tauri::AppHandle, id: &str, name: &str) -> &'static str {
    if !id.strip_prefix("steam:").and_then(|n| n.parse::<u32>().ok()).is_some_and(|n| n > 0) { return "failed"; }
    if !super::steam_tools::state().remote_control { return "off"; }
    let (app, id, name) = (app.clone(), id.to_owned(), name.to_owned());
    tauri::async_runtime::spawn(async move {
        say(&app, &id, "starting", None, None);
        let outcome = install_with(&app, &id, &name, true).await;
        // started and queued/needs_you report their own steps as they go; the rest end the row.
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

#[cfg(windows)]
async fn install_with(app: &tauri::AppHandle, id: &str, name: &str, steps: bool) -> Outcome {
    use std::time::Duration;
    let step = |phase: &'static str, ahead: Option<u32>| if steps { say(app, id, phase, ahead, None) };
    let Some(appid) = id.strip_prefix("steam:").and_then(|n| n.parse::<u32>().ok()).filter(|n| *n > 0) else {
        return Outcome { state: "failed", detail: Some("Not a Steam game".into()) };
    };
    if !super::steam_tools::state().remote_control { return Outcome::of("off"); }
    // Steam closed: started in the background, as for updates. Steam open since before the switch: its
    // UI connection isn't there until it restarts.
    let Ok(owner) = crate::steam_update_client::owner_or_start().await else { return Outcome::of("unreachable") };
    let hidden = window::Hidden::watch(name.to_owned(), Duration::from_secs(25));
    let ask = async {
        let socket = crate::steam_update_client::connect(owner).await?;
        crate::steam_update_client::evaluate_value(socket, &install_expression(appid)).await
    };
    let answer = tokio::time::timeout(Duration::from_secs(30), ask).await.ok().flatten();
    let state = answer.as_ref().and_then(|value| value["state"].as_str()).unwrap_or("unreachable");
    let ahead = answer.as_ref().and_then(|value| value["ahead"].as_i64()).filter(|n| *n >= 0).map(|n| n as u32);
    let outcome = match state {
        "started" => {
            hidden.stop();
            // Steam writes the game's record as it creates the app; Aster's follower reads it from there.
            let mut waited = 0;
            let mut disk = false;
            while !manifest_started(appid) && waited < 60 {
                if !disk && manifest_preallocating(appid) { disk = true; step("disk", None); }
                tokio::time::sleep(Duration::from_millis(250)).await;
                waited += 1;
            }
            match manifest_started(appid).then(|| crate::steam_install::start(app, id, false)) {
                Some(Ok(())) => { step("started", None); Outcome::of("started") }
                Some(Err(error)) => {
                    crate::log::warn(&format!("steam install {id}: couldn't follow the download: {error}"));
                    step("queued", ahead);
                    follow_when_listed(app.clone(), id.to_owned(), appid, Duration::from_secs(10 * 60), steps);
                    Outcome::of("queued")
                }
                None => {
                    step("queued", ahead);
                    follow_when_listed(app.clone(), id.to_owned(), appid, Duration::from_secs(10 * 60), steps);
                    Outcome::of("queued")
                }
            }
        }
        "needs_you" => {
            // Steam's small dialog is the player's to answer; once Steam lists the download, Core follows it in
            // Activities without opening anything else (1.4.0: never Aster's install, which brought Steam up).
            hidden.show();
            step("needs_you", None);
            follow_when_listed(app.clone(), id.to_owned(), appid, Duration::from_secs(10 * 60), steps);
            Outcome::of("needs_you")
        }
        "failed" => {
            hidden.show();
            let detail = answer.as_ref().and_then(|value| value["detail"].as_str()).map(str::trim).filter(|text| !text.is_empty())
                .map(|text| text.chars().take(200).collect());
            Outcome { state: "failed", detail }
        }
        "unsupported" => { hidden.stop(); Outcome::of("unsupported") }
        // 1.4.0: a slow answer (or none in time) counts as queued, never as a reason to show Steam's window: Core
        // keeps the wizard out of sight and checks Steam's Downloads list for up to two minutes, then follows it.
        // 2.0.0: the row says so meanwhile (Queued in Steam), and stays.
        _ => {
            step("queued", ahead);
            let keep = window::Hidden::watch(name.to_owned(), Duration::from_secs(120));
            hidden.stop();
            let mut waited = 0;
            let mut disk = false;
            while !manifest_started(appid) && waited < 480 {
                if !disk && manifest_preallocating(appid) { disk = true; step("disk", None); }
                tokio::time::sleep(Duration::from_millis(250)).await;
                waited += 1;
            }
            keep.stop();
            match manifest_started(appid).then(|| crate::steam_install::start(app, id, false)) {
                Some(Ok(())) => { step("started", None); Outcome::of("started") }
                _ => {
                    crate::log::info(&format!("steam install {id}: slow, left in Steam's hands as queued"));
                    follow_when_listed(app.clone(), id.to_owned(), appid, Duration::from_secs(10 * 60), steps);
                    Outcome::of("queued")
                }
            }
        }
    };
    crate::log::info(&format!("steam install {id}: {}", outcome.state));
    outcome
}

/// Follows a download in Activities once Steam lists it (after the player's own step, or a slow start). 2.0.0: with
/// `steps`, says "disk" and "started" as they happen, and "gave_up" if Steam never starts it in the time.
#[cfg(windows)]
fn follow_when_listed(app: tauri::AppHandle, id: String, appid: u32, limit: std::time::Duration, steps: bool) {
    tauri::async_runtime::spawn(async move {
        let end = std::time::Instant::now() + limit;
        let mut disk = false;
        while std::time::Instant::now() < end {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            if steps && !disk && manifest_preallocating(appid) { disk = true; say(&app, &id, "disk", None, None); }
            if manifest_started(appid) {
                match crate::steam_install::start(&app, &id, false) {
                    Ok(()) => if steps { say(&app, &id, "started", None, None) },
                    Err(error) => crate::log::warn(&format!("steam install {id}: couldn't follow the download: {error}")),
                }
                return;
            }
        }
        if steps { say(&app, &id, "gave_up", None, None); }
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
        let text = install_expression(570);
        assert!(text.starts_with("(location.origin + location.pathname) === 'https://steamloopback.host/index.html'"));
        assert!(text.contains("OpenInstallWizard([570])"));
        assert!(text.contains("[3, 4, 6, 8, 11, 12, 13].includes(step)"));
        assert_eq!(text.matches("ContinueInstall()").count(), 1);
    }
}
