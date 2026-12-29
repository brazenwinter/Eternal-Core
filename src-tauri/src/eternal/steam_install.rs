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
//!
//! Core 2.2.0 (2.1.0 tour, his rule: "Steam should be in silent mode.it should almost never come forward and all of its
//! processes should work in the background"). Steam never comes forward unasked: a still-starting Steam reads "Starting
//! Steam…", not signed out; Core first asks Steam to queue the game with no window at all (`QueueAppUpdate`), and only
//! if Steam doesn't start it that way drives the wizard hidden, with no desktop or Start menu shortcut. Steam's windows
//! for the game are hidden the moment they show (steam_silent.rs, a window event hook). When a step is really the
//! player's (Steam's sign-in, a licence, a CD key) the row says "Steam needs you · A to open Steam", and Steam comes
//! forward only on that press (`open_for_player`).

use serde::Serialize;
use super::steam_remote::{self as remote, LOG};

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// started (Core follows it), needs_you (Steam's window is in front), off, unreachable (Steam didn't answer),
    /// failed, unsupported.
    pub state: &'static str,
    /// Steam's own words for a failure, when it gave any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// Core 2.4.0: why Core couldn't start it, for the row (steamPhase.ts `stopped`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
}

impl Outcome {
    fn of(state: &'static str) -> Self { Self { state, detail: None, reason: None } }
    fn stopped(reason: &'static str, detail: Option<String>) -> Self { Self { state: "stopped", detail, reason: Some(reason) } }
}

/// Steam's own page, and nothing else, answers these expressions.
const PAGE_GUARD: &str = "(location.origin + location.pathname) === 'https://steamloopback.host/index.html' && document.title === 'SharedJSContext'";

/// Core 2.1.0: whether Steam is signed in and knows the game yet. Steam answers its UI connection a while before it
/// has signed in and loaded the library; a wizard opened then never completes (2.0.0 tour: "queued in Steam" for ever).
/// Each signal is null when this Steam doesn't have it, so an unknown shape never blocks the download.
///
/// Core 2.2.0 (2.1.0 tour): an empty `m_CurrentUser` is "still starting", never "signed out". Signed out only when Steam
/// itself says so: its login state is the welcome or credentials screen (ELoginState 1-3), or it has no saved account.
#[cfg_attr(not(windows), allow(dead_code))]
pub(super) fn ready_expression(appid: u32) -> String {
    format!(
        "{PAGE_GUARD} && (async () => {{
            const app = globalThis.App, store = globalThis.appStore, user = globalThis.SteamClient?.User;
            let signed = null, login = null, saved = null;
            if (app && typeof app === 'object' && app.m_CurrentUser) signed = true;
            if (signed !== true && typeof user?.RegisterForLoginStateChange === 'function') {{
                let handle;
                try {{
                    handle = user.RegisterForLoginStateChange((_, state) => {{ login = Number(state); }});
                    const end = Date.now() + 1200;
                    while (login === null && Date.now() < end) await new Promise((done) => setTimeout(done, 100));
                }} catch {{}} finally {{ try {{ handle?.unregister?.(); }} catch {{}} }}
            }}
            if (signed !== true && typeof user?.GetLoginUsers === 'function') {{
                try {{ const users = await user.GetLoginUsers(); if (Array.isArray(users)) saved = users.length; }} catch {{}}
            }}
            if (signed !== true && login === 7) signed = true;
            if (signed !== true && ([1, 2, 3].includes(login) || saved === 0)) signed = false;
            let known = null;
            if (typeof store?.GetAppOverviewByAppID === 'function') {{ try {{ known = !!store.GetAppOverviewByAppID({appid}); }} catch {{ known = null; }} }}
            const wizard = typeof globalThis.SteamClient?.Installs?.OpenInstallWizard === 'function';
            return {{ signed, known, wizard, login, saved }};
        }})()"
    )
}

/// Core 2.2.0 (2.1.0 tour: "is there no way for it to all work with steam in the background?"): first, one call that
/// puts the game in Steam's download queue with no window at all (`Downloads.QueueAppUpdate`, which Steam's own
/// Downloads page uses). Counted only if Steam lists the game in its queue within 3 s; otherwise Core goes on to the
/// hidden wizard. Once listed it goes to the front of Steam's queue and starts unless another download is running.
#[cfg_attr(not(windows), allow(dead_code))]
fn queue_first_expression(appid: u32) -> String {
    format!(
        "{PAGE_GUARD} && (async () => {{
            const downloads = globalThis.SteamClient?.Downloads;
            if (typeof downloads?.QueueAppUpdate !== 'function' || typeof downloads?.RegisterForDownloadItems !== 'function') return {{ state: 'unsupported' }};
            let queue = null;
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
            const mine = () => (queue ?? []).find((entry) => entry?.appid === {appid});
            const running = (entry) => entry?.active === true && entry?.paused !== true;
            try {{
                await until(() => queue !== null, 2000);
                const before = !!mine();
                try {{ await downloads.QueueAppUpdate({appid}, '0'); }} catch (error) {{ return {{ state: 'declined', detail: String(error?.message || error || '') }}; }}
                if (!(await until(() => !!mine(), 3000))) return {{ state: 'declined', before }};
                try {{ if (typeof downloads.SetQueueIndex === 'function') await downloads.SetQueueIndex({appid}, 0, '0'); }} catch {{}}
                if (!queue.some((entry) => entry?.appid !== {appid} && running(entry)) && typeof downloads.ResumeAppUpdate === 'function') {{
                    try {{ await downloads.ResumeAppUpdate({appid}, '0'); }} catch {{}}
                }}
                await until(() => running(mine()), 3000);
                const me = mine(), at = Number(me?.queue_index);
                const ahead = !me || running(me) ? 0 : queue.filter((entry) => entry?.appid !== {appid} && (running(entry)
                    || (entry?.active !== true && Number(entry?.queue_index) >= 0 && at >= 0 && Number(entry.queue_index) < at))).length;
                return {{ state: 'started', listed: true, ahead, active: running(me), before }};
            }} finally {{
                try {{ items?.unregister?.(); }} catch {{}}
            }}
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
fn install_expression(appid: u32, place: Option<&str>) -> String {
    // Core 3.3.0: the library he picked on the install sheet, as JSON text (null: Steam's own choice, as before).
    let place = serde_json::to_string(&place).unwrap_or_else(|_| "null".into());
    format!(
        "{PAGE_GUARD} && (async () => {{
            const place = {place};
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
            const same = (a, b) => String(a ?? '').replace(/\\//g, '\\\\').replace(/\\\\+$/, '').toLowerCase() === String(b ?? '').replace(/\\//g, '\\\\').replace(/\\\\+$/, '').toLowerCase();
            const placeFolder = async () => {{
                try {{
                    const folders = await globalThis.SteamClient?.InstallFolder?.GetInstallFolders?.();
                    const n = Number((Array.isArray(folders) ? folders : []).find((folder) => same(folder?.strFolderPath, place))?.nFolderIndex);
                    return Number.isInteger(n) && n >= 0 ? n : -1;
                }} catch {{ return -1; }}
            }};
            const refresh = async () => {{
                if (typeof installs.GetInstallManagerInfo !== 'function') return;
                try {{ const now = await installs.GetInstallManagerInfo(); if (now && typeof now === 'object') info = now; }} catch {{}}
            }};
            // Core 2.2.0: no desktop or Start menu shortcut (his photo: both boxes ticked). Steam's own setter, whatever
            // this Steam calls it (SetCreateShortcuts today); the names found are reported for the log.
            const shortcutSetters = Object.keys(installs).filter((name) => /^set.*shortcut/i.test(name) && typeof installs[name] === 'function');
            const noShortcuts = async () => {{ for (const name of shortcutSetters) {{ try {{ await installs[name](false, false); }} catch {{}} }} }};
            const cancel = async () => {{ try {{ if (typeof installs.CancelInstall === 'function') await installs.CancelInstall(); }} catch {{}} }};
            // Core 2.4.0 (his log: wizard started 6 s after it opened, three times, with nothing in Steam list): the
            // install manager's state before the wizard opens. A Complete (14) left from an earlier install isn't this one.
            let before = -1;
            try {{ if (typeof installs.GetInstallManagerInfo === 'function') before = Number((await installs.GetInstallManagerInfo())?.eInstallState); }} catch {{}}
            try {{
                await installs.OpenInstallWizard([{appid}]);
                await noShortcuts();
                let presses = 0, pressed = 0, complete = false, step = -1, moved = false;
                const hard = Date.now() + 45000;
                let end = Date.now() + 20000;
                while (Date.now() < end) {{
                    if (mine()) break;
                    await refresh();
                    step = Number(info?.eInstallState);
                    if (step !== before) moved = true;
                    // Core 3.3.0: the licence step says which install it is, so Core can show the text itself.
                    if (step === 8) {{
                        const folder = folderOf(info);
                        let location = '';
                        try {{
                            const folders = await globalThis.SteamClient.InstallFolder.GetInstallFolders();
                            location = String((Array.isArray(folders) ? folders : []).find((entry) => entry?.nFolderIndex === folder)?.strFolderPath || '');
                        }} catch {{}}
                        return {{ state: 'needs_you', step, before, folder, location, page: Math.trunc(globalThis.performance?.timeOrigin), shortcuts: shortcutSetters }};
                    }}
                    if ([3, 4, 6, 11, 12, 13].includes(step)) return {{ state: 'needs_you', step, before, shortcuts: shortcutSetters }};
                    if (step === 15) {{ const detail = String(info?.errorDetail || ''); await cancel(); return {{ state: 'failed', step, before, detail }}; }}
                    if (step === 16 && moved) return {{ state: 'failed', step, before, detail: '' }};
                    if (step === 14 && (moved || presses > 0)) {{ complete = true; break; }}
                    if ([1, 2, 5, 9, 10].includes(step)) end = Math.max(end, Math.min(hard, Date.now() + 5000));
                    if (step === 7 && presses < 3 && Date.now() - pressed > 1500) {{
                        presses += 1; pressed = Date.now();
                        const folder = place !== null ? await placeFolder() : folderOf(info) >= 0 ? folderOf(info) : await defaultFolder();
                        // 3.3.0: never on another drive than the one he picked.
                        if (folder < 0 || (place !== null && typeof installs.SetInstallFolder !== 'function')) {{ await cancel(); return {{ state: 'no_place', step, before }}; }}
                        if (typeof installs.SetInstallFolder === 'function') {{ try {{ await installs.SetInstallFolder(folder); }} catch {{}} }}
                        await noShortcuts();
                        await installs.ContinueInstall();
                        end = Math.max(end, Math.min(hard, Date.now() + 8000));
                    }}
                    await pause(150);
                }}
                if (!mine() && !complete) return {{ state: 'slow', step, before, presses, shortcuts: shortcutSetters }};
                // Steam lists the download a moment after Complete. Core 2.4.0: not listed is not started.
                await until(() => !!mine(), 6000);
                if (!mine()) return {{ state: 'not_listed', listed: false, ahead: 0, step, before, presses, shortcuts: shortcutSetters }};
                try {{ if (typeof downloads.SetQueueIndex === 'function') await downloads.SetQueueIndex({appid}, 0, '0'); }} catch {{}}
                if (!queue.some((entry) => entry?.appid !== {appid} && running(entry)) && typeof downloads.ResumeAppUpdate === 'function') {{
                    try {{ await downloads.ResumeAppUpdate({appid}, '0'); }} catch {{}}
                }}
                await until(() => running(mine()) || ahead() > 0, 4000);
                return {{ state: 'started', listed: true, ahead: ahead(), active: running(mine()), step, before, presses, shortcuts: shortcutSetters }};
            }} finally {{
                try {{ wizard?.unregister?.(); items?.unregister?.(); }} catch {{}}
            }}
        }})()"
    )
}

/// Core 3.3.0: puts away the hidden install wizard once its licence was answered in Core, if it is still this game's.
#[cfg_attr(not(windows), allow(dead_code))]
fn put_away_expression(appid: u32) -> String {
    format!(
        "{PAGE_GUARD} && (async () => {{
            const installs = globalThis.SteamClient?.Installs;
            try {{
                const info = await installs.GetInstallManagerInfo();
                if (info?.currentAppID === {appid} && info.eInstallState === 8) await installs.CancelInstall();
            }} catch {{}}
            return true;
        }})()"
    )
}

/// Core 2.1.0: where the download stands in Steam's own Downloads list: listed, running, paused, and how many are
/// ahead of it. Reads only. Core 2.3.0 (2.2.0 tour): also Steam's own reasons for holding it, which 2.2.0 never read:
/// the item's pause and error (`update_error`, `update_result`) and the Downloads page's own pause.
#[cfg_attr(not(windows), allow(dead_code))]
pub(super) fn queue_expression(appid: u32) -> String {
    format!(
        "{PAGE_GUARD} && (async () => {{
            const downloads = globalThis.SteamClient?.Downloads;
            if (typeof downloads?.RegisterForDownloadItems !== 'function') return null;
            let queue, overview = null;
            const items = downloads.RegisterForDownloadItems((_, lists) => {{
                const device = (Array.isArray(lists) ? lists : []).find((list) => String(list?.remote_client_id) === '0');
                queue = Array.isArray(device?.item_data) ? device.item_data : [];
            }});
            let summary;
            try {{ if (typeof downloads.RegisterForDownloadOverview === 'function') summary = downloads.RegisterForDownloadOverview((value) => {{ overview = value; }}); }} catch {{}}
            try {{
                const end = Date.now() + 2000;
                while (!queue && Date.now() < end) await new Promise((done) => setTimeout(done, 100));
                if (!queue) return null;
                const running = (entry) => entry?.active === true && entry?.paused !== true;
                const me = queue.find((entry) => entry?.appid === {appid});
                const overviewPaused = overview?.paused === true;
                if (!me) return {{ listed: false, active: false, paused: false, ahead: 0, overviewPaused }};
                const at = Number(me.queue_index);
                const ahead = running(me) ? 0 : queue.filter((entry) => entry?.appid !== {appid} && (running(entry)
                    || (entry?.active !== true && Number(entry?.queue_index) >= 0 && at >= 0 && Number(entry.queue_index) < at))).length;
                return {{ listed: true, active: running(me), paused: me.paused === true, ahead, overviewPaused,
                    error: String(me.update_error || ''), result: Number(me.update_result) || 0 }};
            }} finally {{
                try {{ items?.unregister?.(); summary?.unregister?.(); }} catch {{}}
            }}
        }})()"
    )
}

/// Core 2.3.0 (2.2.0 tour: the leftover record): a game Steam already has a record for goes back into Steam's own queue
/// and starts, with no window: listed and running, followed; listed, to the front and resumed; not listed, queued
/// (`QueueAppUpdate`, right for a game with a record), to the front and resumed. Then up to 8 s for Steam to run it,
/// and the queue's reading (queue_expression's fields) either way. `unpause` (no game running or suspended): Steam's
/// Downloads page paused as a whole is resumed too.
#[cfg_attr(not(windows), allow(dead_code))]
fn resume_expression(appid: u32, unpause: bool) -> String {
    format!(
        "{PAGE_GUARD} && (async () => {{
            const downloads = globalThis.SteamClient?.Downloads;
            if (typeof downloads?.RegisterForDownloadItems !== 'function' || typeof downloads?.ResumeAppUpdate !== 'function') return {{ state: 'unsupported' }};
            let queue = null, overview = null;
            const items = downloads.RegisterForDownloadItems((_, lists) => {{
                const device = (Array.isArray(lists) ? lists : []).find((list) => String(list?.remote_client_id) === '0');
                queue = Array.isArray(device?.item_data) ? device.item_data : [];
            }});
            let summary;
            try {{ if (typeof downloads.RegisterForDownloadOverview === 'function') summary = downloads.RegisterForDownloadOverview((value) => {{ overview = value; }}); }} catch {{}}
            const pause = (ms) => new Promise((done) => setTimeout(done, ms));
            const until = async (test, ms) => {{
                const end = Date.now() + ms;
                while (Date.now() < end) {{ if (test()) return true; await pause(150); }}
                return test();
            }};
            const mine = () => (queue ?? []).find((entry) => entry?.appid === {appid});
            const running = (entry) => entry?.active === true && entry?.paused !== true;
            try {{
                await until(() => queue !== null, 2000);
                const before = mine() ? (running(mine()) ? 'running' : 'listed') : 'not listed';
                if (!mine() && typeof downloads.QueueAppUpdate === 'function') {{
                    try {{ await downloads.QueueAppUpdate({appid}, '0'); }} catch {{}}
                    await until(() => !!mine(), 3000);
                }}
                if (mine() && !running(mine())) {{
                    try {{ if (typeof downloads.SetQueueIndex === 'function') await downloads.SetQueueIndex({appid}, 0, '0'); }} catch {{}}
                    try {{ await downloads.ResumeAppUpdate({appid}, '0'); }} catch {{}}
                }}
                // Steam's whole Downloads page paused, and no game in the way: the press of Download means go on.
                if ({unpause} && overview?.paused === true && typeof downloads.SuspendDownloads === 'function') {{
                    try {{ await downloads.SuspendDownloads(false); }} catch {{}}
                }}
                await until(() => running(mine()), 8000);
                const me = mine(), at = Number(me?.queue_index);
                const ahead = !me || running(me) ? 0 : queue.filter((entry) => entry?.appid !== {appid} && (running(entry)
                    || (entry?.active !== true && Number(entry?.queue_index) >= 0 && at >= 0 && Number(entry.queue_index) < at))).length;
                return {{ state: 'asked', before, listed: !!me, active: running(me), paused: me?.paused === true, ahead,
                    overviewPaused: overview?.paused === true, error: String(me?.update_error || ''), result: Number(me?.update_result) || 0 }};
            }} finally {{
                try {{ items?.unregister?.(); summary?.unregister?.(); }} catch {{}}
            }}
        }})()"
    )
}

/// Core 2.2.0: what a download that waits on the player waits for, so A on "Steam needs you" opens the right thing.
#[derive(Clone, Copy, PartialEq, Debug)]
#[cfg_attr(not(windows), allow(dead_code))]
pub(super) enum Needs { SignIn, Wizard }
static NEEDS: std::sync::Mutex<Vec<(u32, Needs)>> = std::sync::Mutex::new(Vec::new());

#[cfg_attr(not(windows), allow(dead_code))]
fn set_needs(appid: u32, needs: Option<Needs>) {
    if let Ok(mut list) = NEEDS.lock() {
        list.retain(|(id, _)| *id != appid);
        if let Some(needs) = needs { list.push((appid, needs)); }
    }
}

fn needs_of(appid: u32) -> Option<Needs> {
    NEEDS.lock().ok().and_then(|list| list.iter().find(|(id, _)| *id == appid).map(|(_, needs)| *needs))
}

#[cfg(windows)]
pub(super) fn manifest_started(appid: u32) -> bool {
    crate::library::steam::manifest_path(appid).as_deref().and_then(crate::library::steam::read_manifest)
        .is_some_and(|manifest| manifest.transfer_phase().is_some())
}

#[cfg(windows)]
pub(super) fn manifest_installed(appid: u32) -> bool {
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
/// (`core-steam-install`). 2.1.0: steam (Steam is starting), starting, disk, needs_you (2.2.0: Steam waits on the
/// player, hidden until A), queued (only when Steam's own queue has others ahead: `ahead`), running (Steam is on it: Core's words
/// give way to its progress), started (Aster's follower has it). Core 2.3.0: held (Steam holds it: `reason` game,
/// paused, disk or error, with the game's name or Steam's words in `detail`), restarting (the last resort, said first),
/// and sign_in (Core's Steam web sign-in is needed: the row offers Settings' own sign-in).
/// Core 2.4.0 (plan item 6: the row always says what's happening): asking (Steam's Remote Downloads), accepted (Steam's
/// server took the request, this PC's Steam hasn't listed it yet), app (the one try in Steam's app), taken (Steam lists
/// it, no bytes yet), blocked (the quiet restart waits on a game: `detail` its name, `game` Core's id for it, so A closes
/// it on his press), stopped (Core couldn't start it: `reason` why, `detail` Steam's words; the row stays with A to try
/// again and X to check why) and cancelled.
#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub id: String,
    pub phase: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ahead: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub game: Option<String>,
}

pub(super) fn say(app: &tauri::AppHandle, id: &str, phase: &'static str, ahead: Option<u32>, detail: Option<String>) {
    use tauri::Emitter;
    let _ = app.emit("core-steam-install", Step { id: id.to_owned(), phase, ahead, detail, reason: None, game: None });
}

/// Core 2.3.0: the row says why Steam holds the download ("Waiting for Elden Ring to close", "Disk full"), A to retry.
/// Core 2.5.0: with Core's id for the game in the way (a suspended game), so A offers "Close <game> and finish installing".
fn say_held(app: &tauri::AppHandle, id: &str, hold: &super::steam_remote::Hold, game: Option<String>) {
    use tauri::Emitter;
    super::download_queue::leave(id); // Core 3.3.0: the next in line goes on while Steam holds this one
    let _ = app.emit("core-steam-install", Step { id: id.to_owned(), phase: "held", ahead: None, detail: hold.detail(), reason: Some(hold.reason()), game });
}

/// Core 2.4.0: the quiet restart waits on a game; the row offers "Close <game> and start the download".
#[cfg_attr(not(windows), allow(dead_code))]
fn say_blocked(app: &tauri::AppHandle, id: &str, game: Option<String>, name: &str) {
    use tauri::Emitter;
    let _ = app.emit("core-steam-install", Step { id: id.to_owned(), phase: "blocked", ahead: None, detail: Some(name.to_owned()), reason: None, game });
}

/// Core 2.4.0: Core couldn't start it; the row stays and says why.
pub(super) fn say_stopped(app: &tauri::AppHandle, id: &str, reason: &'static str, detail: Option<String>) {
    use tauri::Emitter;
    let _ = app.emit("core-steam-install", Step { id: id.to_owned(), phase: "stopped", ahead: None, detail, reason: Some(reason), game: None });
}

/// Core 2.1.0: one start per game at a time (a second press, or Retry while the first is still at work, does nothing).
static STARTING: std::sync::Mutex<Vec<u32>> = std::sync::Mutex::new(Vec::new());
/// Core 2.3.0: a press while the start was under way: it says its step again.
static POKED: std::sync::Mutex<Vec<u32>> = std::sync::Mutex::new(Vec::new());
#[cfg_attr(not(windows), allow(dead_code))]
fn poked(appid: u32) -> bool {
    POKED.lock().map(|mut list| { let was = list.contains(&appid); list.retain(|id| *id != appid); was }).unwrap_or(false)
}
/// Games whose place in Steam's queue Core is watching (one watcher each).
#[cfg_attr(not(windows), allow(dead_code))]
static WATCHED: std::sync::Mutex<Vec<u32>> = std::sync::Mutex::new(Vec::new());

pub(super) struct Claim(u32, &'static std::sync::Mutex<Vec<u32>>);
impl Claim {
    fn take(appid: u32, list: &'static std::sync::Mutex<Vec<u32>>) -> Option<Self> {
        let mut held = list.lock().ok()?;
        if held.contains(&appid) { return None; }
        held.push(appid);
        Some(Self(appid, list))
    }
    /// Core 2.4.0: the start of a game, for a Try button of the Downloads check (one start per game, as for a press).
    pub(super) fn start(appid: u32) -> Option<Self> { Self::take(appid, &STARTING) }
    /// Core 2.4.0: after a Cancel the old start winds down within seconds; a new press waits for it, up to 30 s.
    async fn start_after_cancel(appid: u32) -> Option<Self> {
        for _ in 0..60 {
            if let Some(claim) = Self::take(appid, &STARTING) { return Some(claim); }
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        }
        None
    }
}
impl Drop for Claim {
    fn drop(&mut self) { if let Ok(mut held) = self.1.lock() { held.retain(|n| *n != self.0); } }
}

/// Core 2.0.0 ("Waiting for Steam is unacceptable", 1.4.0 tour): starts the download in its own task and returns at
/// once. The row stays in the Library and follows each step as Core's own words (`core-steam-install`).
/// Core 2.3.0: no longer refused when "Let Core run Steam updates" is off: the remote route and the last resort don't
/// need Steam's UI connection. Core 2.4.0: a press after Cancel waits for the cancelled start to stop, then starts fresh.
pub fn begin(app: &tauri::AppHandle, id: &str, name: &str) -> &'static str { begin_kept(app, id, name) }

/// Core 3.3.0 (board T25Install, "Steam does it out of sight, on that same drive"): the same, into the Steam library he picked
/// on the install sheet. Kept for this run, so trying again goes to the same drive.
pub fn begin_in(app: &tauri::AppHandle, id: &str, name: &str, place: Option<&str>) -> &'static str {
    keep_place(id, place);
    begin_kept(app, id, name)
}

/// Core 3.3.0: the library a game goes to, kept for this run (direct_jobs.rs too: Steam takes over on the same drive).
pub(super) fn keep_place(id: &str, place: Option<&str>) {
    let Some(appid) = id.strip_prefix("steam:").and_then(|n| n.parse::<u32>().ok()) else { return };
    if let Ok(mut places) = PLACES.lock() {
        places.retain(|(game, _)| *game != appid);
        if let Some(place) = place.filter(|place| !place.trim().is_empty()) { places.push((appid, place.to_owned())); }
    }
}

static PLACES: std::sync::Mutex<Vec<(u32, String)>> = std::sync::Mutex::new(Vec::new());

/// The library he picked, when it isn't the one Steam uses by itself: only then a route that can't choose a drive is passed over.
#[cfg(windows)]
async fn other_place(appid: u32) -> Option<String> {
    let place = PLACES.lock().ok()?.iter().find(|(game, _)| *game == appid).map(|(_, place)| place.clone())?;
    let plain = |text: &str| text.replace('/', "\\").trim_end_matches('\\').to_lowercase();
    // Core 3.4.0 (code check N0231): a drive he picked that can't be checked against Steam's list is kept, never dropped
    // for Steam's default.
    let Ok(libraries) = crate::steam_install::libraries().await else {
        crate::log::warn(&format!("{LOG} steam:{appid}: Steam's library list couldn't be read; keeping the drive he picked"));
        return Some(place);
    };
    let Some(default) = libraries.iter().find(|library| library.is_default) else { return Some(place) };
    (libraries.len() > 1 && plain(&default.location) != plain(&place)).then_some(place)
}

fn begin_kept(app: &tauri::AppHandle, id: &str, name: &str) -> &'static str {
    let Some(appid) = id.strip_prefix("steam:").and_then(|n| n.parse::<u32>().ok()).filter(|n| *n > 0) else { return "failed" };
    // Core 3.3.0: whoever asked, this download is Steam's from here (one the direct way has in the line stays that way's).
    if super::download_queue::route(id) != Some(super::download_queue::Route::SteamDirect) { super::direct_jobs::left_to_steam(id); }
    let after_cancel = super::steam_remote::cancelled(appid);
    let claim = Claim::take(appid, &STARTING);
    if claim.is_none() && !after_cancel {
        // The start under way says its step again (the last resort waiting on a game), so the row isn't left silent.
        if let Ok(mut poked) = POKED.lock() { if !poked.contains(&appid) { poked.push(appid); } }
        crate::log::info(&format!("{LOG} {id}: already starting; this press waits on that one"));
        return "accepted";
    }
    let (app, id, name) = (app.clone(), id.to_owned(), name.to_owned());
    tauri::async_runtime::spawn(async move {
        let claim = match claim { Some(claim) => Some(claim), None => Claim::start_after_cancel(appid).await };
        let Some(_claim) = claim else {
            crate::log::info(&format!("{LOG} {id}: the cancelled start didn't stop in 30 s; this press does nothing"));
            say_stopped(&app, &id, "busy", None);
            return;
        };
        super::steam_remote::clear_cancelled(appid);
        // Core 3.3.0 (T25Queue): Steam is asked once its turn comes in Core's one line for every store. One Steam already
        // has going (Core restarted meanwhile) isn't held back.
        let in_line = !under_way(appid);
        if in_line && !wait_in_line(&app, &id, appid, false).await {
            super::download_queue::leave(&id);
            crate::log::info(&format!("{LOG} {id}: stopped while it waited in line"));
            return;
        }
        say(&app, &id, "starting", None, None);
        let outcome = install_with(&app, &id, &name, true).await;
        // Its turn lasts while Steam downloads it; one Steam doesn't take lets the next go on.
        if matches!(outcome.state, "started" | "queued") { super::download_queue::follow_steam(&id); } else { super::download_queue::leave(&id); }
        finish(&app, &id, &outcome);
    });
    "accepted"
}

#[cfg(windows)]
fn under_way(appid: u32) -> bool { manifest_started(appid) }
#[cfg(not(windows))]
fn under_way(_appid: u32) -> bool { false }

/// Core 3.3.0: waits for the game's turn in Core's line, the row saying so. `first`: before the others (it stood aside
/// for a game). False when he canceled it, or took it out of the line.
async fn wait_in_line(app: &tauri::AppHandle, id: &str, appid: u32, first: bool) -> bool {
    use super::download_queue as line;
    line::join(id, line::Route::SteamApp);
    if first { line::front(id); }
    if line::turn(id) == line::Turn::Go { return true; }
    say(app, id, "line", None, None);
    line::wait(id, || super::steam_remote::cancelled(appid)).await
}

/// The row's last word for a start: the ones that report their own steps say nothing more; the rest leave the row
/// with why (2.4.0: the row stays, with A to try again and X to check why), except Cancel's.
fn finish(app: &tauri::AppHandle, id: &str, outcome: &Outcome) {
    match outcome.state {
        "started" | "queued" | "needs_you" | "held" | "cancelled" => {}
        "sign_in" => say(app, id, "sign_in", None, None),
        state => say_stopped(app, id, outcome.reason.unwrap_or(match state { "unreachable" => "unreachable", "failed" => "failed", _ => "gave_up" }), outcome.detail.clone()),
    }
}

/// Starts the download of a Steam game that isn't installed, out of sight. Never opens Steam's window
/// unless a step is the player's own.
#[cfg(windows)]
pub async fn install(app: &tauri::AppHandle, id: &str, name: &str) -> Outcome { install_with(app, id, name, false).await }

/// What Steam answered to one of Core's questions, within `limit`; None when it didn't (no connection, no answer).
#[cfg(windows)]
pub(super) async fn ask(expression: &str, limit: std::time::Duration) -> Option<serde_json::Value> {
    let owner = crate::steam_update_client::owner_or_start().await.ok()?;
    let ask = async {
        let socket = crate::steam_update_client::connect(owner).await?;
        crate::steam_update_client::evaluate_value(socket, expression).await
    };
    tokio::time::timeout(limit, ask).await.ok().flatten()
}

/// Core 2.1.0: Steam's state of readiness. Some(true) ready, Some(false) waiting on the player (signed out), None not
/// yet (or no answer). Core 2.2.0: Some(false) only when Steam itself says it is signed out (ready_expression).
#[cfg(windows)]
async fn ready(appid: u32) -> Option<bool> {
    let answer = ask(&ready_expression(appid), std::time::Duration::from_secs(5)).await?;
    if answer["wizard"].as_bool() != Some(true) { return None; }
    match (answer["signed"].as_bool(), answer["known"].as_bool()) {
        (Some(false), _) => {
            crate::log::info(&format!("{LOG} steam:{appid}: Steam says it is signed out (login state {}, saved accounts {})",
                answer["login"].as_i64().unwrap_or(-1), answer["saved"].as_i64().unwrap_or(-1)));
            Some(false)
        }
        (Some(true), Some(true)) | (Some(true), None) => Some(true),
        // A Steam without these signals (no current user, no login state) that knows the game: as 2.1.0 did, ready.
        (None, Some(true)) if answer["login"].is_null() => Some(true),
        _ => None,
    }
}

/// Core 2.2.0: A on "Steam needs you". Steam comes forward only now, for this press: the windows Core kept out of
/// sight for this download, else Steam's own page for what it waits on (its sign-in, or the game's install).
/// Answers "shown", "opened" or "failed".
pub fn open_for_player(id: &str) -> &'static str {
    let Some(appid) = id.strip_prefix("steam:").and_then(|n| n.parse::<u32>().ok()).filter(|n| *n > 0) else { return "failed" };
    let shown = super::steam_silent::bring_back(appid);
    crate::log::info(&format!("{LOG} {id}: the player asked for Steam ({shown} window(s) brought back)"));
    if shown > 0 { return "shown"; }
    let target = match needs_of(appid) {
        Some(Needs::SignIn) | None => "steam://open/main".to_owned(),
        Some(Needs::Wizard) => format!("steam://install/{appid}"),
    };
    match crate::launcher::open_external(&target) {
        Ok(()) => "opened",
        Err(error) => { crate::log::warn(&format!("{LOG} {id}: couldn't open Steam: {error}")); "failed" }
    }
}

/// Core 2.3.0: the game's record in Steam's library, as Aster reads it.
#[cfg(windows)]
pub(super) fn record(appid: u32) -> Option<crate::library::steam::Manifest> {
    crate::library::steam::manifest_path(appid).as_deref().and_then(crate::library::steam::read_manifest)
}

#[cfg(windows)]
pub(super) fn record_text(appid: u32) -> Option<String> {
    std::fs::read_to_string(crate::library::steam::manifest_path(appid)?).ok()
}

/// Core 2.3.0: the record in one line for the log ("no record", "StateFlags 1026, 0 of 0 bytes").
#[cfg(windows)]
pub(super) fn describe_record(appid: u32) -> String {
    let Some(text) = record_text(appid) else { return "no record".into() };
    let fields = remote::record_fields(&text);
    let get = |key: &str| fields.iter().find(|(name, _)| name == key).map(|(_, value)| value.as_str()).unwrap_or("?");
    let gave_up = remote::steam_gave_up(&text).map(|result| format!(", Steam gave up with result {result}")).unwrap_or_default();
    // Core 2.5.0: the record's own words for the log (cause list, line 2): its bits, staged bytes, result and schedule.
    let bits = get("stateflags").parse::<u32>().map(remote::describe_flags).unwrap_or_default();
    format!("record StateFlags {} ({bits}), {} of {} bytes, staged {} of {}, UpdateResult {}, ScheduledAutoUpdate {}, AutoUpdateBehavior {}, TargetBuildID {}; installed per its files {}{gave_up}",
        get("stateflags"), get("bytesdownloaded"), get("bytestodownload"), get("bytesstaged"), get("bytestostage"), get("updateresult"),
        get("scheduledautoupdate"), get("autoupdatebehavior"), get("targetbuildid"), if remote::record_says_installed(&text) { "yes" } else { "no" })
}

/// Core 2.3.0: why Steam's own Downloads page holds the game (queue_expression's or resume_expression's answer).
#[cfg(windows)]
pub(super) fn client_hold(app: &tauri::AppHandle, appid: u32, answer: &serde_json::Value) -> Option<remote::Hold> {
    let gave_up = record_text(appid).as_deref().and_then(remote::steam_gave_up);
    let game = remote::games_in_the_way(app).filter(|_| answer["active"].as_bool() != Some(true));
    remote::hold_client(answer, gave_up, game)
}

/// Core 2.3.0 (2.2.0 tour, "high priority"): three routes, each logged with why it stopped ([core:downloads]).
/// Core 2.4.0 (2.3.0 tour, plan item 5): one clear order. 1. Steam's Remote Downloads (Scarlett's way): no window, no
/// restart. 2. One 60-second try in Steam's app through its UI connection ("Let Core run Steam updates"), silent (his
/// rule): never Steam's window. 3. The quiet restart (a fresh record and Steam restarted in the background), only with
/// no game running or suspended; while one is, the row offers "Close <game> and start the download". Cancel stops every
/// step. "Started" only when Steam lists the game; "needs you" only when Steam itself asks.
#[cfg(windows)]
async fn install_with(app: &tauri::AppHandle, id: &str, name: &str, steps: bool) -> Outcome {
    let Some(appid) = id.strip_prefix("steam:").and_then(|n| n.parse::<u32>().ok()).filter(|n| *n > 0) else {
        return Outcome { state: "failed", detail: Some("Not a Steam game".into()), reason: None };
    };
    set_needs(appid, None);
    let control = super::steam_tools::state().remote_control;
    crate::log::info(&format!("{LOG} {id}: begin ({}; Steam {}; Let Core run Steam updates {})", describe_record(appid),
        if super::steam_tools::steam_running() { "running" } else { "closed" }, if control { "on" } else { "off" }));
    if remote::record_of(record(appid)) == remote::Record::Installed {
        // Core 2.5.0: also how a row left over from a finished download clears at Core's start (followInstalls).
        crate::log::info(&format!("{LOG} {id}: Steam says it's installed (from its files); nothing to download"));
        let _ = crate::steam_install::start(app, id, false, None, None);
        return Outcome::of("started");
    }

    // 1. Steam's Remote Downloads. Core 3.3.0: they can't be told a drive, so one he picked other than Steam's own skips them.
    let place = other_place(appid).await;
    let speak = |phase: &'static str| if steps { say(app, id, phase, None, None) };
    let asked = if place.is_some() { remote::Asked::Fallback(remote::Fallback::InstallFailed, "another drive was picked".into()) }
        else { remote::install(app, id, appid, &speak).await };
    let remote_why = match asked {
        remote::Asked::Taken(instance) => {
            crate::log::info(&format!("{LOG} {id}: route: Remote Downloads"));
            if steps { watch_remote(app.clone(), id.to_owned(), appid, instance); }
            return hand_over(app, id, appid, steps).await;
        }
        remote::Asked::Fallback(why, _) => why,
        remote::Asked::Gave(_) => remote::Fallback::InstallFailed,
        remote::Asked::Cancelled => return cancelled_here(id),
    };
    if remote::cancelled(appid) { return cancelled_here(id); }
    crate::log::info(&format!("{LOG} {id}: Remote Downloads unavailable ({}); next: {}", remote_why.word(),
        if control { "one 60 s try in Steam's app" } else { "the quiet restart (Let Core run Steam updates is off)" }));

    // 2. One 60-second try in Steam's app.
    if control {
        speak("app");
        let mut tried = tokio::time::timeout(APP_TRY, in_client(app, id, appid, name)).await;
        // Core 3.3.0: a licence is his to answer, in Core; then Steam is asked once more.
        if let Ok(Client::Licence(licence)) = tried {
            match read_licence(app, id, appid, licence, steps).await {
                Some(true) => {
                    if steps && !wait_in_line(app, id, appid, true).await { return cancelled_here(id); }
                    speak("app");
                    tried = tokio::time::timeout(APP_TRY, in_client(app, id, appid, name)).await;
                }
                Some(false) => return Outcome::stopped("licence_declined", None),
                None => tried = Ok(Client::NeedsYou(Needs::Wizard)),
            }
        }
        match tried {
            Ok(Client::Took { ahead, hold }) => {
                crate::log::info(&format!("{LOG} {id}: route: Steam's app"));
                remote::note_started(appid, remote::Started { route: "client", instance: None, fresh: true, stub: None });
                if steps && ahead.is_some() { say(app, id, "queued", ahead, None); }
                let outcome = hand_over(app, id, appid, steps).await;
                if let Some(hold) = hold { if steps { say_held(app, id, &hold, None); } return Outcome::of("held"); }
                return outcome;
            }
            Ok(Client::NeedsYou(needs)) => {
                set_needs(appid, Some(needs));
                if steps { say(app, id, "needs_you", None, None); }
                if needs == Needs::Wizard { follow_when_listed(app.clone(), id.to_owned(), appid, std::time::Duration::from_secs(10 * 60), steps); }
                if needs == Needs::SignIn && steps { follow_sign_in(app.clone(), id.to_owned(), name.to_owned(), appid); }
                crate::log::info(&format!("{LOG} {id}: Steam itself asks for him ({needs:?}); Steam stays hidden until A"));
                return Outcome::of("needs_you");
            }
            Ok(Client::Failed(detail)) => {
                crate::log::info(&format!("{LOG} {id}: Steam's app turned it down{}", detail.as_deref().map(|d| format!(": {d}")).unwrap_or_default()));
                return Outcome { state: "failed", detail, reason: Some("steam_failed") };
            }
            Ok(Client::Cancelled) => return cancelled_here(id),
            Ok(Client::Licence(_)) => return Outcome::stopped("licence_again", None), // answered, and asked for again
            Ok(Client::No(why)) => crate::log::info(&format!("{LOG} {id}: Steam's app didn't start it ({why})")),
            Err(_) => crate::log::info(&format!("{LOG} {id}: Steam's app didn't start it in {} s", APP_TRY.as_secs())),
        }
    }
    if remote::cancelled(appid) { return cancelled_here(id); }

    // 3. The quiet restart.
    last_resort(app, id, appid, name, steps).await
}

/// The one try in Steam's app: 60 seconds, then the quiet restart.
#[cfg(windows)]
const APP_TRY: std::time::Duration = std::time::Duration::from_secs(60);

#[cfg(windows)]
fn cancelled_here(id: &str) -> Outcome {
    crate::log::info(&format!("{LOG} {id}: stopped: cancelled"));
    Outcome::of("cancelled")
}

/// Core 3.3.0: the install that asks for a licence, as Steam's wizard has it (its folder and the page it runs in).
#[cfg(windows)]
pub(super) struct Licence { folder: u64, location: String, page: u64 }

/// Core 3.3.0 (his rule: Steam stays silent): the licence is read and answered in Core, in Aster's own reader
/// (steam_licenses.rs, components/SteamLicense.tsx), instead of waiting in a window nobody sees. Nothing is accepted
/// without his press. Accepted, the hidden wizard goes and the download starts afresh, now without the question;
/// declined, the row says so. A text Core can't show stays "Steam needs you", as before.
#[cfg(windows)]
async fn read_licence(app: &tauri::AppHandle, id: &str, appid: u32, licence: Licence, steps: bool) -> Option<bool> {
    use std::time::Duration;
    if steps { say(app, id, "licence", None, None); }
    super::download_queue::leave(id); // the next in line goes on while he reads
    let answer = crate::steam_update_client::read_install_licence(app, appid, licence.folder, licence.location, licence.page).await;
    match &answer {
        Ok(accepted) => crate::log::info(&format!("{LOG} {id}: licence read in Core: {}", if *accepted { "accepted" } else { "declined" })),
        Err(error) => crate::log::info(&format!("{LOG} {id}: licence not shown in Core ({error}); Steam shows it on his press")),
    }
    let accepted = answer.ok()?;
    let _ = ask(&put_away_expression(appid), Duration::from_secs(8)).await;
    super::steam_silent::release(appid);
    Some(accepted)
}

/// Core 2.4.0: what one try in Steam's app came to. Took: Steam lists the game (in line behind `ahead`, or held).
#[cfg(windows)]
pub(super) enum Client {
    /// Core 3.3.0: Steam's wizard waits, hidden, on the game's licence agreement.
    Licence(Licence), Took { ahead: Option<u32>, hold: Option<remote::Hold> }, NeedsYou(Needs), Failed(Option<String>), No(String), Cancelled }

/// Core 2.3.0: route 2. Core 2.4.0: one try within 60 s (the caller's limit), and only what Steam really did: "took"
/// only when Steam lists the game, "needs you" only for Steam's own sign-in or a step of the wizard that is his.
#[cfg(windows)]
pub(super) async fn in_client(app: &tauri::AppHandle, id: &str, appid: u32, name: &str) -> Client {
    use std::time::{Duration, Instant};
    let end = Instant::now() + APP_TRY;
    let left = || end.saturating_duration_since(Instant::now()).max(Duration::from_secs(5));
    // Core 2.2.0: from here on Steam's windows for this game (and its sign-in) are kept out of sight the moment they
    // show (a window event, not a poll), until Core hands the download on or the player asks for Steam.
    let watch = super::steam_silent::watch_install(appid, name);
    if crate::steam_update_client::owner_or_start().await.is_err() { return Client::No("Steam's UI connection didn't open".into()); }

    // Signed in and ready, not just running. Signed out is Steam asking for him; still starting is not.
    loop {
        if remote::cancelled(appid) { return Client::Cancelled; }
        match ready(appid).await {
            Some(true) => break,
            Some(false) => { std::mem::forget(watch); return Client::NeedsYou(Needs::SignIn); }
            None if Instant::now() + Duration::from_secs(20) > end => {
                crate::log::info(&format!("{LOG} {id}: Steam didn't say it was ready; asking anyway"));
                break;
            }
            None => {}
        }
        tokio::time::sleep(Duration::from_millis(1500)).await;
    }

    let place = other_place(appid).await; // Core 3.3.0
    // Core 2.3.0: a leftover record (an earlier try, Steam's own Install window, a Cancel) goes back into Steam's queue
    // and starts, with no window.
    if remote::record_of(record(appid)) == remote::Record::Leftover {
        let unpause = remote::games_in_the_way(app).is_none();
        let answer = ask(&resume_expression(appid, unpause), left().min(Duration::from_secs(20))).await;
        let hold = answer.as_ref().and_then(|answer| client_hold(app, appid, answer));
        let result = remote::resumed(answer.as_ref(), hold);
        let fact = |key: &str| answer.as_ref().map(|value| value[key].to_string()).unwrap_or_else(|| "?".into());
        crate::log::info(&format!("{LOG} {id}: leftover record put back in Steam's queue: {result:?} (was {}; listed {}, active {}, paused {}, page paused {}, error {}, result {})",
            answer.as_ref().and_then(|value| value["before"].as_str()).unwrap_or("no answer"), fact("listed"), fact("active"), fact("paused"),
            fact("overviewPaused"), fact("error"), fact("result")));
        drop(watch);
        return match result {
            remote::Resumed::Running => Client::Took { ahead: None, hold: None },
            remote::Resumed::Queued(ahead) => Client::Took { ahead: Some(ahead), hold: None },
            remote::Resumed::Held(hold) => Client::Took { ahead: None, hold: Some(hold) },
            remote::Resumed::Idle | remote::Resumed::Unsupported => Client::No(format!("leftover record {result:?}")),
        };
    }
    if remote::cancelled(appid) { return Client::Cancelled; }

    // First: one call that queues the download with no window at all. Kept only if Steam really lists it and makes
    // its record.
    // Core 3.3.0: not when he picked another drive than Steam's own; this call can't say which.
    let quiet = if place.is_some() { None } else { ask(&queue_first_expression(appid), left().min(Duration::from_secs(15))).await };
    if let Some(quiet) = quiet {
        let state = quiet["state"].as_str().unwrap_or("unreachable");
        crate::log::info(&format!("{LOG} {id}: queue with no window: {state}{}", quiet["detail"].as_str().filter(|d| !d.is_empty()).map(|d| format!(" ({d})")).unwrap_or_default()));
        if state == "started" && quiet["listed"].as_bool() == Some(true) {
            let ahead = quiet["ahead"].as_u64().map(|n| n as u32).filter(|n| *n > 0);
            if wait_for_record(appid, left().min(Duration::from_secs(20))).await {
                drop(watch);
                crate::log::info(&format!("{LOG} {id}: Steam lists it, started with no window"));
                return Client::Took { ahead, hold: None };
            }
            // Listed but Steam never made the game's record: taken back out, and on through the hidden wizard.
            let back = super::steam_dlc::dequeue(appid).await;
            crate::log::info(&format!("{LOG} {id}: queued but never started; taken back out ({back}), using the wizard"));
        }
    }
    if remote::cancelled(appid) { return Client::Cancelled; }

    // The wizard, out of sight, once, in what is left of the minute.
    let answer = ask(&install_expression(appid, place.as_deref()), left()).await;
    let state = answer.as_ref().and_then(|value| value["state"].as_str()).unwrap_or("unreachable");
    let number = |key: &str| answer.as_ref().and_then(|value| value[key].as_i64()).unwrap_or(-1);
    let shortcuts = answer.as_ref().and_then(|value| value["shortcuts"].as_array())
        .map(|names| names.iter().filter_map(|name| name.as_str()).collect::<Vec<_>>().join(", ")).unwrap_or_default();
    crate::log::info(&format!("{LOG} {id}: wizard {state} (state before it opened {}, step {}, presses {}; shortcut switches: {})",
        number("before"), number("step"), number("presses"), if shortcuts.is_empty() { "none found" } else { &shortcuts }));
    let listed = answer.as_ref().and_then(|value| value["listed"].as_bool()) == Some(true);
    match state {
        // Only a game Steam lists counts as started (2.3.0 called a leftover "complete" started).
        "started" if listed => {
            drop(watch);
            let ahead = answer.as_ref().and_then(|value| value["ahead"].as_u64()).map(|n| n as u32).filter(|n| *n > 0);
            Client::Took { ahead, hold: None }
        }
        // A step that is his (a licence, a CD key): Steam stays hidden until he presses A.
        "needs_you" => {
            std::mem::forget(watch);
            // Core 3.3.0: a licence Core can show itself.
            let text = |key: &str| answer.as_ref().and_then(|value| value[key].as_str()).filter(|text| !text.is_empty()).map(str::to_owned);
            let whole = |key: &str| answer.as_ref().and_then(|value| value[key].as_u64());
            match (number("step"), whole("folder"), text("location"), whole("page").filter(|page| *page > 0)) {
                (8, Some(folder), Some(location), Some(page)) => Client::Licence(Licence { folder, location, page }),
                _ => Client::NeedsYou(Needs::Wizard),
            }
        }
        "failed" => {
            drop(watch);
            Client::Failed(answer.as_ref().and_then(|value| value["detail"].as_str()).map(str::trim).filter(|text| !text.is_empty())
                .map(|text| text.chars().take(200).collect()))
        }
        // Stalled, not listed, no answer, an unknown Steam: never "needs you", never "started". The restart is next.
        other => { drop(watch); Client::No(format!("wizard {other}")) }
    }
}

/// Core 2.3.0: route 3, as Scarlett does it: a record saying "needs download" (StateFlags 1026) where Steam has none,
/// then Steam restarted quietly (`-shutdown`, then `-silent`), since Steam reads new records only as it starts. His rule
/// (22 Dec): never with a game running or suspended. Core 2.4.0: while one is, the row says which and offers "Close
/// <game> and start the download" (his press closes it; the restart follows by itself). An hour at most, then the row
/// says it's still in the way.
#[cfg(windows)]
pub(super) async fn last_resort(app: &tauri::AppHandle, id: &str, appid: u32, name: &str, steps: bool) -> Outcome {
    use std::time::{Duration, Instant};
    if crate::library::steam::steam_client().is_none() { return Outcome::stopped("no_steam", None); }
    let start = Instant::now();
    let mut said: Option<String> = None;
    let mut aside = false; // Core 3.3.0: another download goes on while a game keeps this one waiting
    // Core 3.4.0: the checks run again after the wait in line, which can be long: a game started meanwhile still holds the
    // restart back.
    'clear: loop {
    loop {
        if super::aster_guards::steam_must_stay().is_some() { aside |= super::download_queue::leave(id); }
        let Some((game_id, game)) = remote::game_blocking_restart(app) else {
            // Core 3.3.0: also not for two minutes after a game closed (aster_guards.rs `steam_must_stay`).
            if super::aster_guards::steam_must_stay().is_none() || start.elapsed() > Duration::from_secs(60 * 60) { break; }
            if remote::cancelled(appid) { return cancelled_here(id); }
            tokio::time::sleep(Duration::from_secs(3)).await;
            continue;
        };
        if remote::cancelled(appid) { return cancelled_here(id); }
        if said.as_deref() != Some(game.as_str()) || poked(appid) {
            crate::log::info(&format!("{LOG} {id}: quiet restart waits: {game} is running or suspended; Steam restarts only with nothing in the way"));
            if steps { say_blocked(app, id, game_id, &game); }
            said = Some(game.clone());
        }
        if start.elapsed() > Duration::from_secs(60 * 60) {
            crate::log::info(&format!("{LOG} {id}: quiet restart: {game} was in the way for an hour; stopped"));
            return Outcome::stopped("in_the_way", Some(game));
        }
        tokio::time::sleep(Duration::from_secs(3)).await;
    }
    if aside && !wait_in_line(app, id, appid, true).await { return cancelled_here(id); }
    if remote::cancelled(appid) { return cancelled_here(id); }
    if aside && (remote::game_blocking_restart(app).is_some() || super::aster_guards::steam_must_stay().is_some()) {
        aside = false;
        continue 'clear;
    }
    break 'clear;
    }
    if steps { say(app, id, "restarting", None, None); }
    let had_record = crate::library::steam::manifest_path(appid).is_some();
    let stub = if had_record { None } else {
        match remote::write_stub(appid, name, other_place(appid).await.as_deref()) {
            Ok(path) => { crate::log::info(&format!("{LOG} {id}: wrote a fresh install record (StateFlags 1026) in {}", path.parent().map(|p| p.display().to_string()).unwrap_or_default())); Some(path) }
            Err(error) => { crate::log::warn(&format!("{LOG} {id}: quiet restart: {error}")); return Outcome::stopped("no_record", Some(error)); }
        }
    };
    let before = record_text(appid);
    remote::note_started(appid, remote::Started { route: "restart", instance: None, fresh: true, stub });
    crate::log::info(&format!("{LOG} {id}: route: quiet restart, restarting Steam in the background with {}", if had_record { "its existing record" } else { "the fresh record" }));
    match tauri::async_runtime::spawn_blocking(|| super::steam_tools::restart(|| {})).await {
        Ok(Ok(())) => {}
        Ok(Err(error)) => { crate::log::warn(&format!("{LOG} {id}: Steam restart: {error}")); return Outcome::stopped("restart_failed", Some(error)); }
        Err(_) => return Outcome::stopped("restart_failed", None),
    }
    // Steam reads records as it starts: up to 3 minutes for it to take this one on.
    let end = Instant::now() + Duration::from_secs(180);
    while Instant::now() < end {
        tokio::time::sleep(Duration::from_secs(3)).await;
        if remote::cancelled(appid) { return cancelled_here(id); }
        if remote::steam_has_it(record_text(appid).as_deref(), before.as_deref(), appid, None) {
            crate::log::info(&format!("{LOG} {id}: Steam took it on after the restart ({})", describe_record(appid)));
            return hand_over(app, id, appid, steps).await;
        }
    }
    if manifest_started(appid) && !record_text(appid).is_some_and(|text| remote::is_untouched_stub(&text, appid)) {
        crate::log::info(&format!("{LOG} {id}: Steam kept the record after the restart; following it ({})", describe_record(appid)));
        return hand_over(app, id, appid, steps).await;
    }
    crate::log::info(&format!("{LOG} {id}: Steam didn't take it on after the restart ({})", describe_record(appid)));
    Outcome::stopped("restart_no_take", None)
}

/// Core 2.3.0: the remote route's watcher speaks to the row: why Steam holds it, its place in line, or Steam's progress.
/// Core 2.5.0: also "downloaded" (every byte down, Steam asked to finish installing), "steam_closed", Steam being started
/// quietly ("steam"), and "installed" (the row's words go; its progress says done).
#[cfg(windows)]
pub(super) fn watch_remote(app: tauri::AppHandle, id: String, appid: u32, instance: u64) {
    use remote::Said;
    remote::watch(app, id, appid, instance, |app, id, said| match said {
        Said::Held(hold, game) => say_held(app, id, &hold, game),
        Said::Queued(ahead) => say(app, id, "queued", Some(ahead), None),
        Said::Running => say(app, id, "running", None, None),
        Said::Downloaded => say(app, id, "downloaded", None, None),
        Said::SteamClosed => say(app, id, "steam_closed", None, None),
        Said::StartingSteam => say(app, id, "steam", None, None),
        Said::Installed => say(app, id, "installed", None, None),
    });
}

/// Core 2.5.0 (Among Us, 2.4.0 log: every byte down, outside Steam's queue for 29 minutes): Steam's own resume in its
/// app for a download that sits idle after Core asked through Remote Downloads (resume_expression: back in Steam's queue,
/// to the front, resumed). Only with "Let Core run Steam updates" on (Steam's UI connection); never a window. Answers
/// what Steam's Downloads list said, for the log.
#[cfg(windows)]
pub(super) async fn nudge_in_client(app: &tauri::AppHandle, id: &str, appid: u32) -> String {
    if !super::steam_tools::state().remote_control { return "not available (Let Core run Steam updates is off)".into(); }
    let unpause = remote::games_in_the_way(app).is_none();
    let Some(answer) = ask(&resume_expression(appid, unpause), std::time::Duration::from_secs(20)).await else {
        return "Steam's app didn't answer".into();
    };
    let hold = client_hold(app, appid, &answer);
    let fact = |key: &str| answer[key].to_string();
    let _ = id;
    format!("{:?} (was {}; listed {}, active {}, paused {}, page paused {}, error {}, result {})", remote::resumed(Some(&answer), hold),
        answer["before"].as_str().unwrap_or("?"), fact("listed"), fact("active"), fact("paused"), fact("overviewPaused"), fact("error"), fact("result"))
}

/// Core 2.3.0 (his sign-off): Cancel pauses and removes only a download Core started for a game that wasn't installed
/// (Steam's Remote Downloads remove its partial files); anything installed or updating only leaves Steam's queue, as
/// in 1.4.0. A stub record of Core's own that Steam never loaded goes too.
/// Core 2.4.0 (plan item 7): Cancel first stops every step of Core's (the start, its waits, the followers), then says
/// what Steam really did: "never" (Steam never had it), "removed" (Removed from Steam's downloads), "kept" (Steam
/// wouldn't let go) or "unknown" (Steam couldn't be asked and left a record of its own).
#[cfg(windows)]
pub async fn cancel(app: &tauri::AppHandle, id: &str) -> &'static str {
    let Some(appid) = id.strip_prefix("steam:").and_then(|n| n.parse::<u32>().ok()).filter(|n| *n > 0) else { return "unknown" };
    // Core 3.3.0: one Cancel for both ways Steam games download. The direct ones end their own row ("asked").
    use super::download_queue::Route;
    match super::download_queue::route(id) {
        // Paused before Core last restarted: it has no place in the line yet.
        None if super::direct_jobs::cancel(app, id) => return "asked",
        Some(Route::SteamDirect) => { crate::steam_install::cancel_direct(id); return "asked"; }
        Some(Route::SteamLibrary) if crate::aurelia_library::cancel_job(app, id) => return "asked",
        // Steam wasn't asked yet: it only leaves the line.
        Some(Route::SteamUpdate) if !super::download_queue::running(id) => { super::download_queue::leave(id); return "never"; }
        _ => {}
    }
    super::download_queue::leave(id);
    remote::mark_cancelled(appid);
    let started = remote::started(appid);
    let installed = manifest_installed(appid);
    let instance = started.as_ref().and_then(|started| started.instance);
    let step = remote::cancel_step(started.as_ref().is_some_and(|started| started.fresh), instance.is_some(), installed);
    let removed = match (step, instance) {
        (remote::Cancel::RemoveRemote, Some(instance)) => Some(remote::remove(app, id, appid, instance).await),
        _ => None,
    };
    let dequeue = if removed == Some(true) { None } else { Some(super::steam_dlc::dequeue_listed(appid).await) };
    if let Some(stub) = started.and_then(|started| started.stub) {
        if std::fs::read_to_string(&stub).is_ok_and(|text| remote::is_untouched_stub(&text, appid)) && std::fs::remove_file(&stub).is_ok() {
            crate::log::info(&format!("{LOG} {id}: cancel: removed Core's install record that Steam never loaded"));
        }
    }
    let steam_record = !installed && record_text(appid).is_some_and(|text| !remote::is_untouched_stub(&text, appid));
    let said = remote::cancel_said(removed, dequeue.map(|(state, listed)| (state, listed)), steam_record);
    if said != remote::Cancelled::Kept {
        remote::forget(appid);
        crate::steam_install::detach(id);
        set_needs(appid, None);
        super::steam_silent::release(appid);
    }
    crate::log::info(&format!("{LOG} {id}: cancel ({step:?}, installed {installed}; Remote Downloads {}, Steam's list {}): {}",
        removed.map(|ok| if ok { "removed" } else { "refused" }).unwrap_or("not asked"),
        dequeue.map(|(state, listed)| format!("{state}, listed {}", listed.map(|l| l.to_string()).unwrap_or_else(|| "?".into()))).unwrap_or_else(|| "not asked".into()),
        said.word()));
    said.word()
}

#[cfg(not(windows))]
pub async fn cancel(_app: &tauri::AppHandle, _id: &str) -> &'static str { "unknown" }

/// Core 2.2.0: whether Steam writes the game's record within `limit` (it has really taken the download).
#[cfg(windows)]
async fn wait_for_record(appid: u32, limit: std::time::Duration) -> bool {
    let end = std::time::Instant::now() + limit;
    while std::time::Instant::now() < end {
        if manifest_started(appid) || manifest_preallocating(appid) || manifest_installed(appid) { return true; }
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
    false
}

/// Core 2.1.0: Steam took the download. Waits for its record (Steam writes it as it creates the app), hands the row to
/// Aster's follower, which reads Steam's Downloads page every 2 s, and watches Steam's queue for the row's place in
/// line. Core 2.4.0: called only once Steam lists the game; the row says "Steam has it" until bytes come.
#[cfg(windows)]
pub(super) async fn hand_over(app: &tauri::AppHandle, id: &str, appid: u32, steps: bool) -> Outcome {
    use std::time::Duration;
    if steps { say(app, id, "taken", None, None); }
    let mut disk = false;
    for _ in 0..120 {
        if manifest_started(appid) || remote::cancelled(appid) { break; }
        if steps && !disk && manifest_preallocating(appid) { disk = true; say(app, id, "disk", None, None); }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    if remote::cancelled(appid) { return cancelled_here(id); }
    if !manifest_started(appid) {
        // Listed but not written yet: followed as soon as it is (the remote watcher shows Steam's figures meanwhile).
        crate::log::info(&format!("{LOG} {id}: Steam lists it, no record yet; following once it writes one"));
        follow_when_listed(app.clone(), id.to_owned(), appid, std::time::Duration::from_secs(30 * 60), steps);
        return Outcome::of("started");
    }
    match crate::steam_install::start(app, id, false, None, None) {
        Ok(()) => {
            if steps { say(app, id, "started", None, None); }
            watch_queue(app.clone(), id.to_owned(), appid, steps);
        }
        Err(error) => crate::log::warn(&format!("{LOG} {id}: couldn't follow the download: {error}")),
    }
    Outcome::of("started")
}

/// Core 3.4.0 (code check N0229): "Steam needs you" because Steam was signed out: once he has signed in (up to
/// 15 minutes), the windows kept out of sight for it are let go and the download starts again by itself. Cancel stops
/// it; so does the time running out, which lets the windows go too.
#[cfg(windows)]
fn follow_sign_in(app: tauri::AppHandle, id: String, name: String, appid: u32) {
    tauri::async_runtime::spawn(async move {
        let end = std::time::Instant::now() + std::time::Duration::from_secs(15 * 60);
        while std::time::Instant::now() < end {
            tokio::time::sleep(std::time::Duration::from_secs(5)).await;
            if remote::cancelled(appid) || needs_of(appid) != Some(Needs::SignIn) {
                super::steam_silent::release(appid);
                return;
            }
            if ready(appid).await == Some(true) {
                super::steam_silent::release(appid);
                set_needs(appid, None);
                crate::log::info(&format!("{LOG} {id}: Steam is signed in now; starting the download again"));
                begin_kept(&app, &id, &name);
                return;
            }
        }
        super::steam_silent::release(appid);
        crate::log::info(&format!("{LOG} {id}: Steam still wasn't signed in after 15 minutes; the row stays on Steam needs you"));
    });
}

/// Follows a download once Steam lists it (after the player's own step, or a slow write). 2.0.0: with `steps`, says
/// "disk" and "started" as they happen. 2.1.0: "gave_up" only when Steam never took it, and Steam's queue is read for
/// the row's place in line meanwhile. 2.3.0: "running" only while Steam really runs it; otherwise why it holds it.
/// 2.4.0: stops the moment he cancels (2.3.0's kept following for 22 minutes after Cancel).
#[cfg(windows)]
fn follow_when_listed(app: tauri::AppHandle, id: String, appid: u32, limit: std::time::Duration, steps: bool) {
    tauri::async_runtime::spawn(async move {
        let end = std::time::Instant::now() + limit;
        let mut disk = false;
        let mut said: Option<String> = None;
        let mut checks = 0u32;
        while std::time::Instant::now() < end {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            if remote::cancelled(appid) {
                crate::log::info(&format!("{LOG} {id}: following stopped (cancelled)"));
                super::steam_silent::release(appid);
                return;
            }
            if steps && !disk && manifest_preallocating(appid) { disk = true; say(&app, &id, "disk", None, None); }
            if manifest_started(appid) {
                super::steam_silent::release(appid);
                set_needs(appid, None);
                match crate::steam_install::start(&app, &id, false, None, None) {
                    Ok(()) => {
                        if steps { say(&app, &id, "started", None, None); }
                        watch_queue(app.clone(), id.clone(), appid, steps);
                    }
                    Err(error) => crate::log::warn(&format!("{LOG} {id}: couldn't follow the download: {error}")),
                }
                return;
            }
            if manifest_installed(appid) { super::steam_silent::release(appid); set_needs(appid, None); return; }
            // Every 6 s, where Steam's queue has it ("queued" only when Steam itself lists others ahead). The remote
            // watcher speaks for a remote download.
            checks += 1;
            if steps && checks % 3 == 0 && !remote::followed(appid) {
                if let Some(place) = ask(&queue_expression(appid), std::time::Duration::from_secs(4)).await.filter(|place| place["listed"].as_bool() == Some(true)) {
                    speak_place(&app, &id, appid, &place, &mut said);
                }
            }
        }
        super::steam_silent::release(appid);
        set_needs(appid, None);
        crate::log::info(&format!("{LOG} {id}: Steam never wrote a record for it; stopped following"));
        if steps { say_stopped(&app, &id, "no_record_from_steam", None); }
    });
}

/// Core 2.3.0: one reading of Steam's own queue on the row: why it holds the game, its place in line, or running.
/// Says it only when it changed (`said`), and logs it.
#[cfg(windows)]
fn speak_place(app: &tauri::AppHandle, id: &str, appid: u32, place: &serde_json::Value, said: &mut Option<String>) {
    let hold = client_hold(app, appid, place);
    let ahead = place["ahead"].as_u64().map(|n| n as u32).filter(|n| *n > 0 && hold.is_none());
    let now = format!("{hold:?}/{ahead:?}");
    if said.as_deref() == Some(now.as_str()) { return; }
    crate::log::info(&format!("{LOG} {id}: Steam's queue: active {}, paused {}, page paused {}, error {}, result {}, ahead {}{}",
        place["active"], place["paused"], place["overviewPaused"], place["error"], place["result"], place["ahead"],
        hold.as_ref().map(|hold| format!("; held: {}", hold.reason())).unwrap_or_default()));
    match &hold {
        Some(hold) => say_held(app, id, hold, None),
        None => say(app, id, if ahead.is_some() { "queued" } else { "running" }, ahead, None),
    }
    *said = Some(now);
}

/// Core 2.1.0: while Aster's follower shows the download, Core reads Steam's own queue every few seconds so the row
/// says "Queued in Steam · 2nd in line" only while Steam lists others ahead of it, and Steam's progress otherwise.
/// Stops once the game is installed, Steam no longer lists it, or he cancels. Core 2.3.0: also why Steam holds it
/// ("Waiting for Elden Ring to close", "Steam paused downloads", "Disk full", Steam's error), logged every minute while
/// it waits. The remote watcher speaks for a remote download.
#[cfg(windows)]
fn watch_queue(app: tauri::AppHandle, id: String, appid: u32, steps: bool) {
    if !steps || remote::followed(appid) || !super::steam_tools::state().remote_control { return; }
    let Some(claim) = Claim::take(appid, &WATCHED) else { return };
    tauri::async_runtime::spawn(async move {
        let _claim = claim;
        let end = std::time::Instant::now() + std::time::Duration::from_secs(12 * 60 * 60);
        let mut said: Option<String> = None;
        let mut missing = 0;
        let mut logged = std::time::Instant::now();
        let mut told = false;
        while std::time::Instant::now() < end && !remote::cancelled(appid) {
            tokio::time::sleep(std::time::Duration::from_secs(3)).await;
            if manifest_installed(appid) { break; }
            let Some(place) = ask(&queue_expression(appid), std::time::Duration::from_secs(4)).await else { continue };
            if place["listed"].as_bool() != Some(true) {
                missing += 1;
                if missing >= 5 && !manifest_started(appid) { break; }
                continue;
            }
            missing = 0;
            if !told && remote::steam_is_downloading(None, Some(place["active"].as_bool() == Some(true)), None, None) {
                told = true;
                crate::log::info(&format!("{LOG} {id}: Steam is downloading it (Steam's own Downloads list says active)"));
            }
            if logged.elapsed() > std::time::Duration::from_secs(60) && place["active"].as_bool() != Some(true) {
                logged = std::time::Instant::now();
                said = None; // logged again while it waits
            }
            // The first read always speaks, so a "queued" said before the hand-over is put right.
            speak_place(&app, &id, appid, &place, &mut said);
        }
        // Left on "queued" or a hold: the row goes back to Steam's own progress.
        if !remote::cancelled(appid) && said.as_deref().is_some_and(|said| said != "None/None") { say(&app, &id, "running", None, None); }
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
        for text in [install_expression(570, None), ready_expression(570), queue_expression(570), queue_first_expression(570)] {
            assert!(text.starts_with(PAGE_GUARD));
        }
        let text = install_expression(570, None);
        assert!(text.contains("OpenInstallWizard([570])"));
        assert!(text.contains("[3, 4, 6, 11, 12, 13].includes(step)) return { state: 'needs_you'"));
        // 3.3.0: the licence step (8) is still the player's: it leaves the wizard on its own, before any Continue, with the
        // install it belongs to, so Core can show the text itself.
        let licence = text.find("if (step === 8)").expect("the licence step");
        let left = licence + text[licence..].find("return { state: 'needs_you', step, before, folder, location, page:").expect("handed over");
        assert!(left < text.find("ContinueInstall()").unwrap() && left < text.find("step === 7 && presses < 3").unwrap());
        // Continue only on the folder step, at most three times.
        assert_eq!(text.matches("ContinueInstall()").count(), 1);
        assert!(text.contains("step === 7 && presses < 3"));
        assert!(text.contains("SetQueueIndex(570, 0, '0')"));
        // 2.2.0: no desktop or Start menu shortcut, and a failed wizard is closed, never shown.
        assert!(text.contains("installs[name](false, false)"));
        assert!(text.contains("CancelInstall()"));
    }

    /// 2.4.0, his log: "wizard started (step 14, try 1)" 6 s after it opened, three times, and Steam never listed
    /// the game. A Complete left from an earlier install isn't this one, and a wizard Steam doesn't list isn't started.
    #[test]
    fn the_wizard_never_calls_a_leftover_complete_started() {
        let text = install_expression(570, None);
        assert!(text.contains("before = Number((await installs.GetInstallManagerInfo())?.eInstallState)"));
        assert!(text.contains("if (step !== before) moved = true;"));
        assert!(text.contains("step === 14 && (moved || presses > 0)"));
        assert!(text.contains("state: 'not_listed', listed: false"));
        assert!(!text.contains("state: 'started', listed: false"));
        // "started" is only ever said with the game in Steam's list.
        assert_eq!(text.matches("state: 'started'").count(), 1);
        assert!(text.contains("state: 'started', listed: true"));
    }

    #[test]
    fn a_starting_steam_is_not_signed_out() {
        let text = ready_expression(570);
        // Signed out only on Steam's own word: its login screen, or no saved account.
        assert!(text.contains("[1, 2, 3].includes(login) || saved === 0"));
        assert!(!text.contains("'m_CurrentUser' in app) signed = false"));
    }

    #[test]
    fn the_quiet_queue_counts_only_when_steam_lists_the_game() {
        let text = queue_first_expression(570);
        assert!(text.contains("QueueAppUpdate(570, '0')"));
        assert!(text.contains("state: 'declined'"));
        assert!(!text.contains("OpenInstallWizard"));
    }

    #[test]
    fn a_leftover_record_goes_back_into_steams_queue_with_no_window() {
        // 2.2.0 handed a game with a record straight to "following" and never asked Steam (steam_install.rs:418-421).
        let text = resume_expression(570, false);
        assert!(text.starts_with(PAGE_GUARD));
        assert!(text.contains("QueueAppUpdate(570, '0')"));
        assert!(text.contains("SetQueueIndex(570, 0, '0')"));
        assert!(text.contains("ResumeAppUpdate(570, '0')"));
        assert!(!text.contains("OpenInstallWizard"));
        // Steam's whole Downloads page is resumed only with no game in the way.
        assert!(text.contains("if (false && overview?.paused === true"));
        assert!(resume_expression(570, true).contains("if (true && overview?.paused === true"));
        // Steam's own reasons come back for the row: the item's error and result, its pause, the page's pause.
        for text in [resume_expression(570, false), queue_expression(570)] {
            for field in ["update_error", "update_result", "overviewPaused", "paused: "] { assert!(text.contains(field), "{field}"); }
        }
    }

    #[test]
    fn one_start_per_game() {
        let first = Claim::take(u32::MAX, &STARTING).unwrap();
        assert!(Claim::take(u32::MAX, &STARTING).is_none());
        drop(first);
        assert!(Claim::take(u32::MAX, &STARTING).is_some());
    }
}
