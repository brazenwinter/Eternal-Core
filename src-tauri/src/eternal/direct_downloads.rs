//! Core 3.3.0: his switch per store for Aster 1.2's direct downloads (Steam, Ubisoft), both OFF until he turns them on.
//!
//! - Steam: Aster's own Steam session (aurelia_steam.rs, a QR sign-in) downloads without the Steam app. Off, Core's silent
//!   route through the Steam app stays in charge (steam_install.rs, steam_remote.rs); it is also the backup.
//! - Ubisoft: Aster's own Ubisoft installs (ubisoft_direct/). Off, or not signed in, Ubisoft Connect installs as before.
//!
//! "One game first" (direct_rules.rs): turning a store on tries it on one game he picks; every other game goes today's way
//! until that one installed, shows in the store's app, started, and started again after Windows restarted, and he pressed
//! "make it the usual way". The state is this file's alone (`Data\core-direct.json`), not a setting, so restoring settings
//! never turns a store on. Nothing of a sign-in is in it.
//!
//! The switch says which game may go the direct way; signing in is separate, so turning it off never signs him out. The gates
//! are asked in the few functions everything else goes through: `aurelia_steam::linked*` and `ubisoft_direct::signed_in`.
//! Ubisoft also needs its store switched on (store_switch.rs); this switch isn't on the page until then.

use std::path::PathBuf;
#[cfg(windows)]
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use super::direct_rules::{Facts, Mode, StoreState, Trial};
use crate::store::AppState;

const FILE: &str = "core-direct.json";
const LOG: &str = "[core:direct]";

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Stores { steam: StoreState, ubisoft: StoreState }

static STORES: Mutex<Option<Stores>> = Mutex::new(None);

fn path() -> PathBuf { crate::paths::get().data().join(FILE) }

/// Asked from places that hold Aster's own locks, so nothing here takes another lock.
fn with<T>(work: impl FnOnce(&mut Stores) -> T) -> T {
    let mut stores = STORES.lock().unwrap_or_else(|error| error.into_inner());
    let stores = stores.get_or_insert_with(|| std::fs::read(path()).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default());
    let before = stores.clone();
    let answer = work(stores);
    if *stores != before { crate::store::write_json(&path(), stores); }
    answer
}

fn store_of<'a>(stores: &'a mut Stores, name: &str) -> Option<&'a mut StoreState> {
    match name { "steam" => Some(&mut stores.steam), "ubisoft" => Some(&mut stores.ubisoft), _ => None }
}

fn source(id: &str) -> &str { id.split(':').next().unwrap_or_default() }

// ---- The gates ----

/// Direct is the usual way for every Steam game.
pub fn steam_usual() -> bool { with(|stores| stores.steam.mode == Mode::Usual) }

/// The switch is on at all, the trial included.
pub fn steam_any() -> bool { with(|stores| stores.steam.mode != Mode::Off) }

/// aurelia_library.rs `start`, at Core's start and whenever he turns the switch on: whether its worker (updates, file
/// checks, languages and DLC through the direct session) starts now. Once per run, and never with the switch off: nothing can
/// be queued for it then. Turned off again, it stays until Core closes, asleep, so a job already queued still ends.
#[cfg(windows)]
pub fn library_worker_starts() -> bool {
    static STARTED: AtomicBool = AtomicBool::new(false);
    steam_any() && !STARTED.swap(true, Ordering::AcqRel)
}

/// This Steam game may go the direct way.
pub fn steam_for(appid: u32) -> bool { with(|stores| stores.steam.allows(&format!("steam:{appid}"))) }

/// This Steam game goes the direct way now: allowed and signed in.
pub fn steam_goes_direct(id: &str) -> bool {
    #[cfg(windows)]
    { id.strip_prefix("steam:").and_then(|id| id.parse().ok()).is_some_and(crate::aurelia_steam::linked_app_now) }
    #[cfg(not(windows))]
    { let _ = id; false }
}

/// This Ubisoft game (its Aster id) may go the direct way.
pub fn ubisoft_for(id: &str) -> bool { super::store_switch::shows("ubisoft") && with(|stores| stores.ubisoft.allows(id)) }

// ---- What happened to the trial's game ----

fn changed(app: &AppHandle) { let _ = app.emit("core-direct", serde_json::json!({ "kind": "state" })); }

/// Core's own download of this game ended with the game installed.
pub fn installed(app: &AppHandle, id: &str) {
    let now = crate::model::now();
    if with(|stores| store_of(stores, source(id)).is_some_and(|store| store.installed(id, now))) {
        crate::log::info(&format!("{LOG} trial: {id} installed directly"));
    }
    changed(app);
}

/// Core's own download of this game failed or was refused.
pub fn refused(app: &AppHandle, id: &str) {
    if with(|stores| store_of(stores, source(id)).is_some_and(|store| store.refused(id))) {
        crate::log::info(&format!("{LOG} trial: {id} couldn't be downloaded directly"));
    }
    changed(app);
}

/// The store's own app has the game on record.
fn seen(id: &str) -> bool {
    #[cfg(windows)]
    {
        use winreg::{enums::*, RegKey};
        let Some((source, number)) = id.split_once(':') else { return false };
        return match source {
            "steam" => number.parse().is_ok_and(crate::aurelia_steam::steam_lists),
            // Connect's own list of installed games, with the game's folder in it.
            "ubisoft" => number.bytes().all(|byte| byte.is_ascii_digit())
                && RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(format!(r"SOFTWARE\WOW6432Node\Ubisoft\Launcher\Installs\{number}")).ok()
                    .and_then(|key| key.get_value::<String, _>("InstallDir").ok())
                    .is_some_and(|dir| crate::client_lifecycle::ubisoft_state_installed(std::path::Path::new(&dir)) == Some(true)),
            _ => false,
        };
    }
    #[cfg(not(windows))]
    { let _ = id; false }
}

fn boot() -> i64 { sysinfo::System::boot_time() as i64 }

/// Whether the trial's watch runs.
static WATCHING: Mutex<bool> = Mutex::new(false);

impl Stores {
    /// A store is being tried on one game: only then is there anything to watch.
    fn trying(&self) -> bool { self.steam.mode == Mode::Trying || self.ubisoft.mode == Mode::Trying }
}

/// His switch, and direct_jobs.rs once the settings are there (the plugin's setup runs before Core knows its folders, so
/// reading the state there would read the wrong ones): watches the trial's game while a store is being tried, and ends with it.
pub fn start(app: &AppHandle) {
    let mut watching = WATCHING.lock().unwrap_or_else(|error| error.into_inner());
    if *watching || !with(|stores| stores.trying()) { return; }
    let app = app.clone();
    *watching = std::thread::Builder::new().name("core-direct-trial".into()).spawn(move || loop {
        std::thread::sleep(Duration::from_secs(10));
        {
            // Under the same lock as the start, so a switch turned on just now finds it either running or gone.
            let mut watching = WATCHING.lock().unwrap_or_else(|error| error.into_inner());
            if !with(|stores| stores.trying()) { *watching = false; return; }
        }
        let Some(state) = app.try_state::<AppState>() else { continue };
        for name in ["steam", "ubisoft"] {
            if !super::store_switch::shows(name) { continue; }
            let Some(trial) = with(|stores| store_of(stores, name).and_then(|store| store.trial.clone())) else { continue };
            if trial.installed == 0 || !trial.failed.is_empty() || trial.again > 0 { continue; }
            let facts = Facts {
                installed: crate::find_game(&state, &trial.id).is_some_and(|game| game.installed),
                seen: trial.seen > 0 || seen(&trial.id),
                running: state.running.lock().unwrap_or_else(|error| error.into_inner()).iter().any(|run| run.id == trial.id && run.detected),
                boot: boot(),
            };
            if with(|stores| store_of(stores, name).is_some_and(|store| store.look(facts, crate::model::now()))) {
                let step = with(|stores| store_of(stores, name).map(|store| store.step()));
                crate::log::info(&format!("{LOG} trial: {} now {step:?}", trial.id));
                changed(&app);
            }
        }
    }).is_ok();
}

// ---- For the page (src/eternal/devices/directStores.ts) ----

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreView {
    mode: Mode,
    signed_in: bool,
    trial: Option<Trial>,
    step: Option<super::direct_rules::Step>,
    proven: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    steam: StoreView,
    ubisoft: StoreView,
    /// Direct Steam downloads under way or paused.
    jobs: Vec<String>,
}

async fn signed_in(app: &AppHandle, store: &str) -> bool {
    match store {
        "ubisoft" => super::store_switch::shows("ubisoft") && crate::ubisoft_direct::has_session(&app.state::<AppState>()),
        #[cfg(windows)]
        "steam" => crate::aurelia_steam::signed_in_here(app).await,
        _ => false,
    }
}

async fn view(app: &AppHandle) -> View {
    let (steam_in, ubisoft_in) = (signed_in(app, "steam").await, signed_in(app, "ubisoft").await);
    let one = |store: StoreState, signed_in: bool| StoreView {
        mode: store.mode, signed_in,
        step: (store.mode == Mode::Trying).then(|| store.step_now(boot())),
        trial: store.trial, proven: store.proven,
    };
    let mut stores = with(|stores| stores.clone());
    // The store is switched off whole: its own state stays in the file, and comes back with it.
    if !super::store_switch::shows("ubisoft") { stores.ubisoft = StoreState::default(); }
    View { steam: one(stores.steam, steam_in), ubisoft: one(stores.ubisoft, ubisoft_in), jobs: super::direct_jobs::ids() }
}

#[tauri::command]
pub async fn direct_downloads_state(app: AppHandle) -> View { view(&app).await }

#[tauri::command]
pub async fn direct_downloads_set(app: AppHandle, store: String, on: bool) -> Result<View, String> {
    let signed_in = !on || signed_in(&app, &store).await;
    with(|stores| store_of(stores, &store).ok_or("Unknown store")?.switch(on, signed_in))?;
    crate::log::info(&format!("{LOG} {store}: {}", if on { "on" } else { "off" }));
    if on {
        // Neither runs while the switches are off.
        start(&app);
        #[cfg(windows)]
        if crate::isolated_data_dir().is_none() { crate::aurelia_library::start(app.clone()); } // lib.rs: an isolated copy never touches Steam
    }
    changed(&app);
    Ok(view(&app).await)
}

/// The one game a store is tried on: his, from that store, not installed yet.
#[tauri::command]
pub async fn direct_downloads_try(app: AppHandle, store: String, id: String) -> Result<View, String> {
    let game = crate::find_game(&app.state::<AppState>(), &id).filter(|game| game.source == store && source(&id) == store)
        .ok_or("That game isn't in your library")?;
    if game.installed { return Err("Pick a game that isn't installed yet".into()); }
    with(|stores| store_of(stores, &store).ok_or("Unknown store")?.pick(&id, &game.name))?;
    crate::log::info(&format!("{LOG} {store}: trying {id} first"));
    changed(&app);
    Ok(view(&app).await)
}

/// His press on "Make it the usual way", once the trial is through.
#[tauri::command]
pub async fn direct_downloads_usual(app: AppHandle, store: String) -> Result<View, String> {
    with(|stores| store_of(stores, &store).ok_or("Unknown store")?.make_usual())?;
    crate::log::info(&format!("{LOG} {store}: direct is the usual way now"));
    changed(&app);
    Ok(view(&app).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_or_strange_file_means_both_are_off() {
        assert_eq!(serde_json::from_str::<Stores>("{}").unwrap(), Stores::default());
        assert!(serde_json::from_str::<Stores>(r#"{"steam":{"mode":"on"}}"#).is_err());
        assert_eq!(Stores::default().steam.mode, Mode::Off);
    }

    #[test]
    fn the_trial_is_watched_only_while_a_store_is_tried() {
        let mut stores = Stores::default();
        assert!(!stores.trying());
        stores.steam.switch(true, true).unwrap();
        assert!(stores.trying());
        stores.steam.mode = Mode::Usual;
        assert!(!stores.trying());
        stores.ubisoft.switch(true, true).unwrap();
        assert!(stores.trying());
        stores.ubisoft.switch(false, true).unwrap();
        assert!(!stores.trying());
    }

    #[test]
    fn the_state_survives_a_restart_of_core() {
        let mut stores = Stores::default();
        stores.steam.switch(true, true).unwrap();
        stores.steam.pick("steam:1", "Celeste").unwrap();
        stores.steam.installed("steam:1", 100);
        let text = serde_json::to_string(&stores).unwrap();
        assert_eq!(serde_json::from_str::<Stores>(&text).unwrap(), stores);
        assert_eq!(stores.ubisoft.mode, Mode::Off);
    }
}
