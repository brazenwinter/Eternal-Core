//! Eternal's own Rust layer. Wired into Aster with two lines in lib.rs (`mod eternal;` and
//! `.plugin(eternal::init())`), so upstream merges stay clean. See docs/eternal/LAYOUT.md.
//!
//! New features go in their own modules under this folder, and their commands go on the plugin
//! below, not in lib.rs's `generate_handler!` list. A new command is also listed in build.rs
//! (the "eternal" InlinedPlugin) and called from the frontend as `invoke("plugin:eternal|<name>")`.

use tauri::{plugin::TauriPlugin, AppHandle, Wry};

pub mod hltb;
pub(crate) mod store;
pub mod steam_controller;
pub mod itad;
pub mod romm;
pub mod livetv;
pub mod direct_download;
pub mod store_window;
pub mod ggdeals;
pub mod buy;
pub mod storefront;
pub mod vault;
pub mod wishlist;
pub mod performance;
pub mod mixer;
pub mod tools;

pub mod club;
pub mod club_api;
pub mod club_pages;

pub(crate) mod procs;
pub mod wiimote;
pub mod steam_tools;
pub mod lossless;
pub mod amd_driver;
pub mod hold;

// Core 1.3.0: Steam downloads, VR, RetroAchievements extras.
pub mod steam_install;
pub mod vr;
pub mod retro;
pub mod shell_takeover;
pub mod power;

// Core 1.4.0 (Eternal): the MCP server and its tools (docs/eternal/MCP-DESIGN.md).
pub mod mcp;
pub mod mcp_tools;

/// GitHub repository the in-app updater (aster_update.rs) reads releases from.
pub const UPDATE_REPOSITORY: &str = "M2Eternity/Eternal-Core";


#[tauri::command]
async fn hltb_lookup(name: String, app_id: Option<u32>) -> Result<Option<hltb::HltbTimes>, String> {
    if name.trim().is_empty() || name.len() > 200 { return Ok(None); }
    hltb::lookup(&name, app_id).await
}

#[tauri::command]
async fn steam_controller_state() -> steam_controller::ControllerState {
    tauri::async_runtime::spawn_blocking(steam_controller::state).await
        .unwrap_or(steam_controller::ControllerState { present: false, steam_running: false })
}

#[tauri::command]
async fn steam_controller_start_steam() -> Result<(), String> {
    steam_controller::start_steam()
}

/// The player's Steam wishlist as store entries, in their order.
#[tauri::command]
async fn steam_wishlist(language: String) -> Result<Vec<crate::model::Game>, String> {
    let language: String = language.chars().filter(|ch| ch.is_ascii_alphanumeric() || *ch == '_').take(24).collect();
    wishlist::games(&language).await
}

/// Steam's store page for a game inside Core (signed in), optionally at its wishlist button.
#[tauri::command]
async fn steam_store_open(app: AppHandle, appid: u32, wishlist: Option<bool>) -> Result<(), String> {
    if appid == 0 { return Err("Not a Steam game".into()); }
    // An async command, so building the window doesn't block the main thread (WebView2 on Windows).
    store_window::open(&app, appid, wishlist.unwrap_or(false))
}

// Core 1.3.0, the Steam store: every price, DLC, sorted lists, Buy (storefront.rs, buy.rs).

/// IsThereAnyDeal and gg.deals for one game, each only with its key.
#[tauri::command]
async fn store_prices(appid: u32, country: Option<String>) -> storefront::AllPrices {
    storefront::prices(appid, country.as_deref().unwrap_or("US")).await
}

#[tauri::command]
async fn store_dlc(appid: u32) -> Result<storefront::DlcInfo, String> {
    if appid == 0 { return Err("Not a Steam game".into()); }
    storefront::dlc(appid).await
}

#[tauri::command]
fn store_dlc_known(ids: Vec<u32>) -> std::collections::HashMap<u32, storefront::DlcInfo> {
    storefront::dlc_known(&ids.into_iter().take(500).collect::<Vec<_>>())
}

/// A page of a store list in Steam's own sort ("price", "reviews", "newest", "name"; anything else keeps the list's order).
#[tauri::command]
async fn store_list(list: String, tag: Option<u32>, start: u32, sort: String, deck: bool, language: String) -> Result<storefront::Page, String> {
    let language: String = language.chars().filter(|ch| ch.is_ascii_alphanumeric() || *ch == '_').take(24).collect();
    storefront::list(&list, tag, start.min(10_000), &sort, deck, &language).await
}

/// Buy › Steam: the game's page in Steam's own store, in Big Picture.
#[tauri::command]
async fn buy_on_steam(app: AppHandle, appid: u32) -> Result<(), String> {
    if appid == 0 { return Err("Not a Steam game".into()); }
    buy::steam_store(app, appid).await
}

/// Buy › the cheapest store ("store") or the key site ("keys"), in an Edge app window.
#[tauri::command]
async fn buy_at_shop(app: AppHandle, appid: u32, shop: String) -> Result<(), String> {
    let shop = buy::Shop::parse(&shop).ok_or("Unknown shop")?;
    buy::open_shop(app, appid, shop).await
}

/// Steam's "Activate a product", after a key-site purchase.
#[tauri::command]
async fn steam_activate_product(app: AppHandle) -> Result<(), String> {
    buy::activate(app).await
}

/// The frontend's reason for falling back from Core's store window to Steam (logged).
#[tauri::command]
fn store_window_fallback(reason: String) { store_window::note_fallback(&reason); }

#[tauri::command]
async fn itad_prices(appid: u32, country: Option<String>) -> Result<Option<itad::Prices>, String> {
    itad::prices(appid, country.as_deref().unwrap_or("US")).await
}

/// Saves (or, with an empty value, removes) one of Core's secrets. Values never come back out.
#[tauri::command]
async fn secret_set(name: String, value: String) -> Result<(), String> {
    let value = value.trim();
    if !vault::valid(value) { return Err("That doesn't look right".into()); }
    vault::set(&name, value)?;
    if name.starts_with("livetv-") { livetv::forget(); } // Core 1.2.0: a new channel list or guide is read afresh
    Ok(())
}

/// Which of Core's secrets are set.
#[tauri::command]
async fn secret_status() -> Vec<String> {
    vault::NAMES.iter().filter(|name| vault::get(name).is_some()).map(|name| name.to_string()).collect()
}

#[tauri::command]
async fn romm_platforms(address: String) -> Result<Vec<romm::Platform>, String> {
    romm::platforms(&address).await
}

#[tauri::command]
async fn romm_download(app: AppHandle, address: String, platform: u64, console: String) -> Result<(), String> {
    romm::download_platform(app, address, platform, console).await
}

#[tauri::command]
fn romm_progress() -> romm::Progress { romm::progress() }

/// Core's RomM folder, for the emulation folder list.
#[tauri::command]
fn romm_folder() -> Option<String> {
    let folder = romm::folder()?;
    std::fs::create_dir_all(&folder).ok()?;
    Some(folder.to_string_lossy().into_owned())
}

/// Core 1.2.0: every game on the RomM server, for the Emulation tab.
#[tauri::command]
async fn romm_games(address: String, refresh: Option<bool>) -> Result<Vec<romm::ServerGame>, String> {
    romm::games(&address, refresh.unwrap_or(false)).await
}

/// Core 1.3.0: answers what's missing (an emulator, a format, a folder) instead of queueing, when the
/// console's emulator isn't ready for the game.
#[tauri::command]
async fn romm_install(app: AppHandle, address: String, rom: u64) -> Result<Option<romm::Missing>, String> {
    romm::install(app, address, rom).await
}

#[tauri::command]
fn romm_installs() -> Vec<romm::Install> { romm::installs() }

#[tauri::command]
fn romm_cancel(rom: u64) { romm::cancel(rom) }

#[tauri::command]
fn romm_clear_finished() { romm::clear_finished() }

/// Core 1.2.0 Live TV: the channels and the guide's state (src/eternal/livetv.rs).
#[tauri::command]
async fn livetv_load(refresh: Option<bool>) -> livetv::Status {
    livetv::load(refresh.unwrap_or(false)).await
}

#[tauri::command]
fn livetv_programmes(keys: Vec<String>, from: i64, to: i64) -> std::collections::HashMap<String, Vec<livetv::Programme>> {
    livetv::programmes(&keys, from, to)
}

/// Core 1.2.0 Live TV › Sports: the guide's programmes the Sports view may want (src/eternal/livetv.rs `find`).
#[tauri::command]
async fn livetv_find(keys: Vec<String>, words: Vec<String>, from: i64, to: i64) -> std::collections::HashMap<String, Vec<livetv::Programme>> {
    tauri::async_runtime::spawn_blocking(move || livetv::find(&keys, &words, from, to)).await.unwrap_or_default()
}

#[tauri::command]
fn direct_download_add(request: direct_download::Request) -> Result<direct_download::Job, String> {
    direct_download::enqueue(request)
}

#[tauri::command]
fn direct_download_jobs() -> Vec<direct_download::Job> { direct_download::jobs() }

#[tauri::command]
fn direct_download_action(id: String, action: String) -> Result<(), String> {
    direct_download::act(&id, &action)
}

/// Video memory in use and on the card, for the Performance widget.
#[tauri::command]
async fn performance_video_memory() -> performance::VideoMemory {
    tauri::async_runtime::spawn_blocking(performance::video_memory).await.unwrap_or_default()
}

/// The apps playing on the current output, for the Audio widget's mixer.
#[tauri::command]
async fn mixer_apps() -> Result<Vec<mixer::MixerApp>, String> {
    tauri::async_runtime::spawn_blocking(mixer::apps).await.map_err(|_| "The mixer isn't available".to_owned())?
}

#[tauri::command]
async fn mixer_set(pids: Vec<u32>, level: u8) -> Result<(), String> {
    if pids.is_empty() || pids.len() > 64 || level > 100 { return Err("The mixer isn't available".into()); }
    tauri::async_runtime::spawn_blocking(move || mixer::set_level(&pids, level)).await
        .map_err(|_| "The mixer isn't available".to_owned())?
}

/// The default microphone's mute and the apps using it, for the Microphone menu (1.3.0).
#[tauri::command]
async fn mic_state() -> mixer::MicState {
    tauri::async_runtime::spawn_blocking(mixer::mic_state).await.unwrap_or_default()
}

#[tauri::command]
async fn mic_mute(muted: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || mixer::set_mic_muted(muted)).await
        .map_err(|_| "Could not change the microphone".to_owned())?
}

/// Puts the PC to sleep: the power button's press (1.3.0). Settings are saved first by the caller.
#[tauri::command]
async fn power_sleep() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(power::sleep).await.map_err(|_| "Could not put the PC to sleep".to_owned())?
}

/// Opens one of the Tools widget's system tools, by id.
#[tauri::command]
async fn tool_open(app: AppHandle, tool: String) -> Result<(), String> {
    tools::open(app, &tool).await
}

/// Which of the given system tools this PC has.
#[tauri::command]
fn tools_installed(tools: Vec<String>) -> Vec<String> {
    tools.into_iter().take(16).filter(|tool| tools::installed(tool)).collect()
}

/// The Retro Games Club's picks, from its free API (read every 15 minutes at most, kept on disk).
#[tauri::command]
async fn club_feed(force: Option<bool>) -> club::Feed {
    club::feed(force.unwrap_or(false)).await
}

/// The club's public pages (leaderboard, Hall of Fame, reviews, nominations, the member's own page), hourly at most.
#[tauri::command]
async fn club_site(name: Option<String>, force: Option<bool>) -> club::Site {
    club::site(name, force.unwrap_or(false)).await
}

// Core 1.2.0, devices: the Wii Remote on a DolphinBar, Steam's switches, Lossless Scaling, the Radeon driver.

#[tauri::command]
fn wiimote_enable(app: AppHandle, enabled: bool) { wiimote::set_enabled(&app, enabled); }

#[tauri::command]
fn wiimote_status() -> wiimote::Status { wiimote::status() }

#[tauri::command]
async fn steam_tools_state() -> Result<steam_tools::SteamState, String> {
    tauri::async_runtime::spawn_blocking(steam_tools::state).await.map_err(|error| error.to_string())
}

/// Creates or deletes Steam's `.cef-enable-remote-debugging` marker (Vonn's switch only).
#[tauri::command]
async fn steam_remote_control_set(enabled: bool) -> Result<(), String> {
    steam_tools::set_remote_control(enabled)
}

/// Restarts Steam on Vonn's press; while it's closed, optionally adds or removes the Wii Remote ids
/// in its controller blacklist. Answers the ids that changed.
#[tauri::command]
async fn steam_restart(blacklist_add: Option<bool>, blacklist_ids: Option<Vec<String>>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut changed = Ok(Vec::new());
        steam_tools::restart(|| if let Some(add) = blacklist_add {
            let ids = blacklist_ids.unwrap_or_else(|| steam_tools::WIIMOTE_IDS.iter().map(|id| id.to_string()).collect());
            changed = steam_tools::set_blacklist(&ids, add);
        })?;
        changed
    }).await.map_err(|error| error.to_string())?
}

/// The blacklist change on its own, only while Steam is closed.
#[tauri::command]
async fn steam_blacklist_set(add: bool, ids: Vec<String>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || steam_tools::set_blacklist(&ids, add)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn lossless_state() -> Result<lossless::State, String> {
    tauri::async_runtime::spawn_blocking(lossless::state).await.map_err(|error| error.to_string())
}

/// Presses Lossless Scaling's scale key once `game`'s window is in front (never while Core is).
#[tauri::command]
async fn lossless_toggle(app: AppHandle, game: Option<String>, delay_ms: Option<u64>, wait_secs: Option<u64>, only_start: Option<bool>) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || lossless::toggle(&app, game, delay_ms.unwrap_or(1500), wait_secs.unwrap_or(15), only_start.unwrap_or(false)))
        .await.map_err(|error| error.to_string())?
}

#[tauri::command]
fn lossless_forget(game: String) { lossless::forget(&game); }

#[tauri::command]
async fn amd_driver_info() -> Option<amd_driver::Driver> {
    tauri::async_runtime::spawn_blocking(amd_driver::installed).await.ok().flatten()
}

#[tauri::command]
async fn amd_software_open() -> Result<(), String> { amd_driver::open_software() }

/// The program whose window is in front when Core's animations should rest (a tracked game), or None.
#[tauri::command]
async fn animation_hold() -> Option<String> {
    tauri::async_runtime::spawn_blocking(hold::game_in_front).await.unwrap_or(None)
}

// Core 1.3.0 (Steam, Library and game page).

/// A Steam download started out of sight (eternal/steam_install.rs).
#[tauri::command]
async fn steam_install_background(app: AppHandle, id: String, name: String) -> steam_install::Outcome {
    steam_install::install(&app, &id, &name.chars().take(120).collect::<String>()).await
}

/// Which of these Steam apps support VR, as Steam's store says (eternal/vr.rs).
#[tauri::command]
async fn steam_vr_support(ids: Vec<u32>) -> Result<Vec<u32>, String> {
    vr::supported(&ids).await
}

/// RetroAchievements' hardcore unlocks and shares of players for a game's last read list (eternal/retro.rs).
#[tauri::command]
fn retro_extras(id: String) -> Option<retro::Extras> { retro::extras(&id) }

pub fn init() -> TauriPlugin<Wry> {
    tauri::plugin::Builder::<Wry, ()>::new("eternal")
        .setup(|app, _api| {
            mcp::start(app);
            Ok::<(), Box<dyn std::error::Error>>(())
        })
        .invoke_handler(tauri::generate_handler![hltb_lookup, steam_controller_state, steam_controller_start_steam,
            steam_wishlist, steam_store_open, itad_prices, secret_set, secret_status,
            romm_platforms, romm_download, romm_progress, romm_folder,
            direct_download_add, direct_download_jobs, direct_download_action,
            performance_video_memory, mixer_apps, mixer_set, tool_open, tools_installed,
            club_feed, club_site,
            wiimote_enable, wiimote_status, steam_tools_state, steam_remote_control_set, steam_restart, steam_blacklist_set,
            lossless_state, lossless_toggle, lossless_forget, amd_driver_info, amd_software_open,
            romm_games, romm_install, romm_installs, romm_cancel, romm_clear_finished,
            livetv_load, livetv_programmes, livetv_find,
            animation_hold,
            steam_install_background, steam_vr_support, retro_extras,
            mic_state, mic_mute, power_sleep,
            store_prices, store_dlc, store_dlc_known, store_list, buy_on_steam, buy_at_shop, steam_activate_product, store_window_fallback])
        .build()
}
