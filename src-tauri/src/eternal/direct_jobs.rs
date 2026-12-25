//! Core 3.3.0: the direct Steam downloads under way (aurelia_steam.rs), written down so a restart of Core still knows them.
//!
//! Aster keeps such a download only in memory: after a restart its row was gone, and Pause, Resume and Cancel went to Steam,
//! which has never heard of it. Here each one has an entry in `Data\core-direct-jobs.json` (the game, its library, its
//! progress; nothing of his sign-in). One that was running goes on by itself, one he paused comes back paused, and the
//! buttons act on this download (lib.rs asks here first). The files already down are checked and kept by Aurelia.
//!
//! In a session the line (download_queue.rs) decides who downloads, pauses and goes next; this file writes it down, from the
//! moment one is asked for, so one that only waited its turn isn't lost either.
//! An entry goes only when the game is installed, Steam's app takes the download, or he cancels: one that breaks off with
//! files on the disk stays, paused (direct_rules.rs `after_trouble`).
//! Cancel removes what the download wrote: its own folder in `steamapps\common`, only when this download made it and no game
//! on Steam's record uses it (direct_rules.rs `may_clear`). That runs before its row says "canceled", never beside a new
//! install into the same folder, and is finished at the next start if Core ends halfway.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use super::direct_downloads as switches;
use super::direct_rules::{after_start, folder_shared, may_clear, AfterStart};
use crate::install::{self, Progress};

const FILE: &str = "core-direct-jobs.json";
const LOG: &str = "[core:direct]";

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Job {
    /// The Steam library it goes to, and the Steam user it was asked for (as in userdata).
    root: String,
    player: u32,
    paused: bool,
    /// The folder it writes to, and whether this download made it.
    dir: String,
    made_here: bool,
    downloaded: u64,
    total: u64,
    /// When it first ran, and when it was asked for (their order after a restart).
    begun: i64,
    queued: i64,
    /// He pressed Cancel: what it wrote goes, and it never goes on.
    cancelled: bool,
}

static JOBS: Mutex<Option<BTreeMap<String, Job>>> = Mutex::new(None);
/// Held while a cancelled download's folder goes: a new install of the game waits for it.
static CLEARING: Mutex<()> = Mutex::new(());
fn clearing() -> MutexGuard<'static, ()> { CLEARING.lock().unwrap_or_else(|error| error.into_inner()) }
/// Installed games Steam may still have to read, for the line that says why its quiet restart waits.
static UNREAD: Mutex<Vec<String>> = Mutex::new(Vec::new());
static SAVED: Mutex<Option<Instant>> = Mutex::new(None);

fn path() -> PathBuf { crate::paths::get().data().join(FILE) }

fn with<T>(work: impl FnOnce(&mut BTreeMap<String, Job>) -> T) -> T {
    let mut jobs = JOBS.lock().unwrap_or_else(|error| error.into_inner());
    work(jobs.get_or_insert_with(|| std::fs::read(path()).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()))
}

fn save() {
    with(|jobs| crate::store::write_json(&path(), jobs));
    *SAVED.lock().unwrap_or_else(|error| error.into_inner()) = Some(Instant::now());
}

#[cfg_attr(not(windows), allow(dead_code))]
fn appid(id: &str) -> Option<u32> { id.strip_prefix("steam:")?.parse().ok().filter(|appid| *appid > 0) }

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Said<'a> {
    /// "handed": Steam's app takes this download from here. "waits": Steam's quiet restart waits (`reason`).
    kind: &'static str,
    ids: Vec<String>,
    reason: Option<&'a str>,
}

/// Every direct download on record, running, waiting or paused, in the order they were asked for.
pub fn ids() -> Vec<String> {
    let mut ids: Vec<(i64, String)> = with(|jobs| jobs.iter().filter(|(_, job)| !job.cancelled).map(|(id, job)| (job.queued, id.clone())).collect());
    ids.sort();
    ids.into_iter().map(|(_, id)| id).collect()
}

fn job(id: &str) -> Option<Job> { with(|jobs| jobs.get(id).filter(|job| !job.cancelled).cloned()) }

pub fn known(id: &str) -> bool { job(id).is_some() }

fn is_paused(id: &str) -> bool { job(id).is_some_and(|job| job.paused) }

/// Changes its entry, if it has one, and writes it down.
fn change(id: &str, work: impl FnOnce(&mut Job)) {
    let there = with(|jobs| match jobs.get_mut(id) { Some(job) => { work(job); true } None => false });
    if there { save(); }
}

/// The line paused it, or lets it go on (download_queue.rs): written down at once, so a restart of Core keeps to it.
pub fn set_paused(id: &str, paused: bool) { change(id, |job| job.paused = paused); }

/// Whether a press asked it to stop, one that came before its download could hear of it too.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn stop_wanted(id: &str) -> bool {
    with(|jobs| jobs.get(id).is_some_and(|job| job.cancelled)) || super::download_queue::stopping(id).is_some()
}

/// It wrote into its folder already.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn has_files(id: &str) -> bool { job(id).is_some_and(|job| !job.dir.is_empty()) }

/// Its folder, and how many bytes that holds now. Reads the disk.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn on_disk(id: &str) -> (Option<PathBuf>, u64) {
    let Some(job) = job(id).filter(|job| !job.dir.is_empty()) else { return (None, 0) };
    let dir = PathBuf::from(&job.dir);
    if !dir.is_dir() { return (Some(dir), 0); }
    // A compressed folder says nothing of its room: what was downloaded counts then.
    let held = match crate::store_game_operations::disk_space::occupied(&dir) { 0 => job.downloaded, held => held };
    (Some(dir), held)
}

// ---- Told by steam_install.rs and aurelia_steam.rs ----

/// A direct download was asked for: written down before it has a place in the line. On its worker: it waits for a cancelled
/// one's folder to be gone.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn queued(id: &str, root: &str, player: u32) {
    let _one = clearing();
    // A cancelled one, or one for another library: what that wrote goes first.
    let old = with(|jobs| jobs.get(id).filter(|job| job.cancelled || job.root != root).cloned());
    if let Some(old) = old {
        clear(id, &old);
        with(|jobs| jobs.remove(id));
    }
    with(|jobs| {
        let job = jobs.entry(id.to_owned()).or_insert_with(|| Job { queued: crate::model::now(), root: root.to_owned(), ..Job::default() });
        job.player = player;
        job.paused = false;
    });
    super::steam_install::keep_place(id, Some(root)); // Steam takes over on the same drive if this fails
    save();
}

/// Its turn: it starts, or goes on.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn begun(id: &str) {
    change(id, |job| {
        if job.dir.is_empty() { job.begun = crate::model::now(); }
        if !job.cancelled { job.paused = false; }
    });
}

/// The folder it writes to, once that is known.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn folder(id: &str, dir: &Path) {
    if !with(|jobs| jobs.get(id).is_some_and(|job| job.dir.is_empty())) { return; }
    // Made by this download: not there before it began.
    let made = std::fs::metadata(dir).and_then(|meta| meta.created()).ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok()).map(|time| time.as_secs() as i64);
    change(id, |job| {
        job.made_here = made.is_some_and(|made| made + 5 >= job.begun);
        job.dir = dir.to_string_lossy().into_owned();
    });
}

/// How far it is, written down at most every ten seconds.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn reached(id: &str, downloaded: u64, total: u64) {
    if downloaded == 0 { return; }
    with(|jobs| if let Some(job) = jobs.get_mut(id) { (job.downloaded, job.total) = (downloaded, total); });
    let due = SAVED.lock().unwrap_or_else(|error| error.into_inner()).is_none_or(|at| at.elapsed() >= Duration::from_secs(10));
    if due { save(); }
}

/// One run ended. A cancelled one stays until `gone`, one Steam takes until `left_to_steam`.
#[cfg(windows)]
pub fn ended(app: &AppHandle, id: &str, outcome: &crate::aurelia_steam::Outcome, refused: bool) {
    use crate::aurelia_steam::Outcome;
    match outcome {
        // The line stopped it: paused, or another goes first and it waits for its turn again.
        Outcome::Canceled => if let Some(paused) = super::download_queue::stopping(id) {
            set_paused(id, paused);
            crate::log::info(&format!("{LOG} {id}: {}", if paused { "paused" } else { "another goes first" }));
        },
        Outcome::Installed(_) => {
            with(|jobs| jobs.remove(id));
            save();
            UNREAD.lock().unwrap_or_else(|error| error.into_inner()).push(id.to_owned());
            switches::installed(app, id);
        }
        // Steam didn't answer: it goes on by itself when Core starts again.
        Outcome::Kept { by_itself, .. } => set_paused(id, !by_itself),
        Outcome::Failed(_) => { with(|jobs| jobs.remove(id)); save(); }
        Outcome::Unavailable(_) => {}
    }
    if refused { switches::refused(app, id); }
}

/// Steam's app takes this game from here, however that came about: Cancel must never touch what Steam downloads.
pub fn left_to_steam(id: &str) {
    let mine = with(|jobs| if jobs.get(id).is_some_and(|job| !job.cancelled) { jobs.remove(id) } else { None });
    if mine.is_some() { save(); }
}

/// Steam's app takes this download now: the page says so in one line and follows Core's own steps.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn handed_to_steam(app: &AppHandle, id: &str) {
    left_to_steam(id);
    crate::log::info(&format!("{LOG} {id}: Steam downloads it instead"));
    let _ = app.emit("core-direct", Said { kind: "handed", ids: vec![id.to_owned()], reason: None });
}

/// aurelia_library.rs `let_steam_read_new_installs`: the quiet restart after an install waits, and why.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn restart_waits(app: &AppHandle, reason: &'static str) {
    let ids = UNREAD.lock().unwrap_or_else(|error| error.into_inner()).clone();
    if !ids.is_empty() { let _ = app.emit("core-direct", Said { kind: "waits", ids, reason: Some(reason) }); }
}

// ---- His presses ----

/// Its row, with the bytes it had.
pub fn show(app: &AppHandle, id: &str, state: &str) {
    let Some(job) = job(id) else { return };
    let percent = if job.total > 0 { (100.0 * job.downloaded as f64 / job.total as f64) as f32 } else { 0.0 };
    install::publish_steam(app, Progress { id: id.to_owned(), state: state.to_owned(), percent, downloaded: job.downloaded.min(job.total),
        total: job.total, error: None, error_code: None }, true, 0);
}

/// Pause. False when this isn't a direct download: Steam's own way answers then.
pub fn pause(app: &AppHandle, id: &str) -> bool {
    if !known(id) { return false; }
    // In the line, that writes it down (`set_paused`) and stops it when it runs.
    if super::download_queue::route(id).is_some() { return super::download_queue::pause(id); }
    set_paused(id, true);
    show(app, id, "paused");
    true
}

/// Cancel was pressed: written down before anything stops, so nothing takes that stop for a pause and a restart of Core
/// doesn't go on with it.
pub fn cancel_asked(id: &str) { change(id, |job| job.cancelled = true); }

/// Cancelled for good: what it wrote goes, then its entry. Its row says "canceled" only after this. Files go only where
/// Cancel was pressed: a stop that came from anywhere else leaves it paused.
pub fn gone(id: &str) {
    let _one = clearing();
    let Some(job) = with(|jobs| jobs.get(id).cloned()) else { return };
    if !job.cancelled && !job.dir.is_empty() { return set_paused(id, true); }
    clear(id, &job);
    with(|jobs| jobs.remove(id));
    save();
}

/// Cancel on one without a place in the line (Core restarted since), and what it wrote goes. False when this isn't a
/// direct download.
pub fn cancel(app: &AppHandle, id: &str) -> bool {
    let Some(before) = with(|jobs| jobs.get(id).cloned()) else { return false };
    if before.cancelled { return true; } // on its way already
    cancel_asked(id);
    // Its worker is just starting it again: that one ends it.
    #[cfg(windows)]
    if appid(id).is_some_and(crate::steam_install::following) { crate::steam_install::cancel_direct(id); return true; }
    let (app, id) = (app.clone(), id.to_owned());
    std::thread::spawn(move || {
        gone(&id);
        install::publish(&app, Progress { id: id.clone(), state: "canceled".into(), ..Default::default() });
    });
    true
}

/// Resume: the same download goes on in the same library. Without the switch or the sign-in, Steam takes it.
pub async fn resume(app: &AppHandle, id: &str) -> Result<(), String> {
    let Some(job) = job(id) else { return Ok(()) };
    if super::download_queue::resume(id) { return Ok(()); }
    if super::download_queue::route(id).is_some() { return Ok(()); } // it waits its turn, or runs
    #[cfg(windows)]
    {
        if appid(id).is_some_and(switches::steam_for) {
            if crate::aurelia_steam::signed_in_here(app).await {
                return crate::steam_install::start(app, id, false, Some(job.root), Some(job.player));
            }
            // Windows didn't hand the sign-in over just now: that isn't being signed out.
            if crate::aurelia_steam::sign_in_unread() { return Err("Core couldn't read its Steam sign-in just now. Try again in a moment".into()); }
        }
    }
    let name = { use tauri::Manager; crate::find_game(&app.state::<crate::store::AppState>(), id).map(|game| game.name).unwrap_or_default() };
    handed_to_steam(app, id);
    super::steam_install::begin_in(app, id, &name, Some(&job.root));
    Ok(())
}

/// The folders Steam's records in this library name, `except` one game's own. None when one couldn't be read: then nothing
/// is certain, and no folder may go.
fn recorded_dirs(apps: &Path, except: Option<u32>) -> Option<Vec<String>> {
    let own = except.map(|appid| format!("appmanifest_{appid}.acf"));
    let mut dirs = Vec::new();
    for entry in std::fs::read_dir(apps).ok()? {
        let entry = entry.ok()?;
        let name = entry.file_name().to_string_lossy().to_lowercase();
        if !name.starts_with("appmanifest_") || !name.ends_with(".acf") || own.as_ref() == Some(&name) { continue; }
        let text = std::fs::read_to_string(entry.path()).ok()?;
        let dir = crate::vdf::parse(text.trim_start_matches('\u{feff}')).get("AppState").and_then(|state| state.str("installdir").map(str::to_owned));
        dirs.extend(dir);
    }
    Some(dirs)
}

/// aurelia_library.rs `uninstall`: no other game on Steam's record in this library uses this game's folder (Half-Life and
/// its add-ons share one). Aurelia removes the folder without looking.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn folder_is_its_own(appid: u32, manifest: &Path) -> bool {
    let Some(apps) = manifest.parent() else { return false };
    let Ok(text) = std::fs::read_to_string(manifest) else { return false };
    let dir = crate::vdf::parse(text.trim_start_matches('\u{feff}')).get("AppState").and_then(|state| state.str("installdir").map(str::to_owned))
        .unwrap_or_else(|| appid.to_string());
    recorded_dirs(apps, Some(appid)).is_some_and(|others| !folder_shared(&dir, &others))
}

/// Removes the folder a cancelled download made. Aurelia writes Steam's record only at the very end, so a record of this game
/// that names the folder is Steam's own: it stays then, like any other game's.
fn clear(id: &str, job: &Job) {
    if job.dir.is_empty() { return; }
    let dir = PathBuf::from(&job.dir);
    if !dir.exists() { return; }
    let plain = std::fs::symlink_metadata(&dir).is_ok_and(|meta| meta.is_dir() && !crate::replaced_media::reparse_point(&meta));
    let recorded = recorded_dirs(&PathBuf::from(&job.root).join("steamapps"), None);
    if !plain || !recorded.is_some_and(|recorded| may_clear(&job.root, &job.dir, job.made_here, &recorded)) {
        crate::log::info(&format!("{LOG} {id}: cancelled; its folder was left in place"));
        return;
    }
    match std::fs::remove_dir_all(&dir) {
        Ok(()) => crate::log::info(&format!("{LOG} {id}: cancelled; what it downloaded was removed")),
        Err(error) => crate::log::warn(&format!("{LOG} {id}: cancelled; some of its files couldn't be removed ({})", error.kind())),
    }
}

// ---- When Core starts ----

/// mod.rs setup: shows what a restart interrupted, carries on with what was running, and watches a trial.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    let _ = std::thread::Builder::new().name("core-direct".into()).spawn(move || {
        use tauri::Manager;
        // The settings and the library first.
        while app.try_state::<crate::store::AppState>().is_none() { std::thread::sleep(Duration::from_secs(1)); }
        std::thread::sleep(Duration::from_secs(3));
        switches::start(&app);
        // Cancelled, and Core ended before what it wrote was gone.
        for id in with(|jobs| jobs.iter().filter(|(_, job)| job.cancelled).map(|(id, _)| id.clone()).collect::<Vec<_>>()) { gone(&id); }
        for id in ids() {
            let there = appid(&id).is_none_or(installed_by_steam);
            // One he pressed in these first seconds has its own row already.
            if there { with(|jobs| jobs.remove(&id)); } else if super::download_queue::route(&id).is_none() { show(&app, &id, "paused"); }
        }
        save_if_any();
        std::thread::sleep(Duration::from_secs(12));
        #[cfg(windows)]
        {
            for id in ids() {
                let Some(number) = appid(&id) else { continue };
                let allowed = switches::steam_for(number);
                if after_start(is_paused(&id), allowed, allowed && crate::aurelia_steam::linked_app(number)) != AfterStart::Resume { continue; }
                let Some(job) = job(&id) else { continue };
                crate::log::info(&format!("{LOG} {id}: going on after Core restarted"));
                if let Err(error) = crate::steam_install::start(&app, &id, false, Some(job.root), Some(job.player)) {
                    crate::log::warn(&format!("{LOG} {id}: couldn't go on: {error}"));
                }
                // The next one only once this one has its place, so they keep their order.
                for _ in 0..50 {
                    if super::download_queue::route(&id).is_some() { break; }
                    std::thread::sleep(Duration::from_millis(100));
                }
            }
            // A game installed beside a Steam that still hasn't read it.
            if switches::steam_any() && crate::aurelia_steam::any_waiting() { crate::aurelia_library::let_steam_read_new_installs(&app); }
        }
        #[cfg(not(windows))]
        { let _ = (after_start(true, false, false), AfterStart::Resume); }
    });
}

/// Steam's record says it's installed: nothing left to download.
fn installed_by_steam(appid: u32) -> bool {
    #[cfg(windows)]
    { super::steam_install::manifest_installed(appid) }
    #[cfg(not(windows))]
    { let _ = appid; false }
}

fn save_if_any() {
    if path().is_file() { save(); }
}
